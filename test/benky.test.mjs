// Benky and Juita claims become ordinary claims (one recorded switch), and Spares can hand any claim to the branch.
import assert from "node:assert/strict";
import { fold, apply, validate, emptyState, partsOf, ownCmd, SYSTEM, SLA_MS, isOverdue, ticketAllOwn, alertRoles } from "../public/core.js";

let n = 0, t0 = Date.UTC(2026, 10, 20, 5, 0, 0);
const cmd = (role, type, p, minutes = 0, synced = true, branch = "bangalore") => {
  n++;
  const at = t0 + minutes * 60000;
  if (type === "ticket.request") {
    p = Object.assign({}, p);
    if (p.claimNo === undefined) p.claimNo = "CLM-1";
    if (p.customer === undefined) p.customer = { name: "Test Customer", phone: "9876543210", company: "Test Co", address: "1 Test Road" };
    if (p.machines === undefined) {
      const parts = (p.parts || []).map((r) => Object.assign({ number: "P-1", img: ["img_default", "img_default2"] }, r));
      p.machines = [Object.assign({ mid: "mach_" + n, model: "M-1", serial: "S-1", installedOn: t0 }, p.machine || {}, { parts })];
      delete p.parts; delete p.machine;
    }
  }
  return { id: "c" + n, type, p, by: role === "service" ? "hamid" : "arjun", role, at, sat: synced ? at : null, branch: role === "service" ? branch : null };
};
const release = (minutes) => ({ id: "sys-benky-release-1", type: "sys.benky_release", p: {}, by: SYSTEM, role: "spares", at: t0 + minutes * 60000, sat: t0 + minutes * 60000, branch: "*" });
const ok = (s, c) => assert.equal(apply(s, c, true), "", c.type);
const no = (s, c, re) => { const e = validate(s, c, true); assert.match(e, re, c.type + " should be rejected"); };
const benky = { machine: { model: "Benky BK-200" } };

// ---- before the switch nothing changes: Benky is branch-handled exactly as it always was ----
{
  const s = emptyState();
  ok(s, cmd("service", "ticket.request", Object.assign({ ticketId: "TKT-1", parts: [{ pid: "pid_aaaaaa", name: "Belt", qty: 1 }] }, benky)));
  assert.equal(s.parts.pid_aaaaaa.own, true); assert.equal(s.parts.pid_aaaaaa.dueAt, null);
  no(s, cmd("spares", "part.in_stock", { pid: "pid_aaaaaa" }), /handled by the branch/);
  ok(s, cmd("service", "part.received", { pid: "pid_aaaaaa" }));
}

// ---- the switch: every kind of existing Benky/Juita part ----
const old = [
  // TKT-1: three Benky parts at different stages, TKT-2: a Juita claim with a fitted and a cancelled part, TKT-3: an ordinary claim
  cmd("service", "ticket.request", Object.assign({ ticketId: "TKT-1", parts: [{ pid: "pid_waiting", name: "Waiting", qty: 1 }, { pid: "pid_received", name: "Received", qty: 1 }, { pid: "pid_cancel1", name: "Cancel1", qty: 1 }] }, benky), 0),
  cmd("service", "part.received", { pid: "pid_received" }, 5),
  cmd("service", "part.cancel", { pid: "pid_cancel1" }, 6),
  cmd("service", "ticket.request", { ticketId: "TKT-2", parts: [{ pid: "pid_fitted1", name: "Fitted1", qty: 1 }, { pid: "pid_cancel2", name: "Cancel2", qty: 1 }], machine: { model: "X", brand: "juita" } }, 10),
  cmd("service", "part.fitted", { pid: "pid_fitted1" }, 11),
  cmd("service", "part.cancel", { pid: "pid_cancel2" }, 12),
  cmd("service", "ticket.request", { ticketId: "TKT-3", parts: [{ pid: "pid_normal1", name: "Normal", qty: 1 }] }, 20),
  cmd("spares", "part.in_stock", { pid: "pid_normal1" }, 25),
];
{
  const before = fold(old).state;
  assert.equal(before.parts.pid_waiting.own && before.parts.pid_received.own && before.parts.pid_fitted1.own, true);
  assert.equal(before.parts.pid_normal1.own, false);

  // nobody can write the switch themselves
  const s = fold(old).state;
  no(s, Object.assign(release(100), { by: "arjun" }), /Only the system/);
  no(s, Object.assign(release(100), { role: "service", by: "hamid", branch: "bangalore" }), /Only Spares|Only the system/);
  // the switch
  const R = release(100), { state: a, bad } = fold(old.concat([R]));
  assert.equal(bad.length, 0, "nothing in the old history is skipped");
  const P = a.parts;
  assert.equal(P.pid_waiting.own, false, "waiting Benky part is now an ordinary claim");
  assert.equal(P.pid_waiting.status, "requested"); assert.equal(P.pid_waiting.dueAt, t0 + 100 * 60000 + SLA_MS, "with a fresh 24 h clock");
  assert.equal(isOverdue(P.pid_waiting, t0 + 100 * 60000 + SLA_MS - 1), false); assert.equal(isOverdue(P.pid_waiting, t0 + 100 * 60000 + SLA_MS + 1), true);
  for (const id of ["pid_received", "pid_fitted1", "pid_cancel1", "pid_cancel2"]) assert.equal(P[id].own, true, id + " keeps its history untouched");
  assert.deepEqual(["pid_waiting", "pid_received", "pid_cancel1", "pid_fitted1", "pid_cancel2", "pid_normal1"].map((id) => P[id].status), ["requested", "received", "cancelled", "fitted", "cancelled", "in_stock"], "statuses are exactly as before");
  assert.equal(Object.keys(P).length, 6); assert.equal(Object.keys(a.tickets).length, 3, "every part and ticket is still there");
  assert.equal(a.log.filter((l) => /Now handled by Spares/.test(l.text)).length, 1, "the change is in the timeline");
  assert.equal(P.pid_normal1.status, "in_stock"); assert.equal(P.pid_normal1.dueAt, before.parts.pid_normal1.dueAt, "ordinary claims are untouched");
  assert.equal(a.legacyOwn, false);
  no(a, release(101), /Already done/);
  // Arjun can now work the converted part, and the branch can no longer skip him
  ok(a, cmd("spares", "part.in_stock", { pid: "pid_waiting" }, 110));
  no(fold(old.concat([R])).state, cmd("service", "part.received", { pid: "pid_waiting" }, 105), /Not possible while the part is/);
  // a Benky claim raised after the switch is an ordinary claim
  ok(a, cmd("service", "ticket.request", Object.assign({ ticketId: "TKT-4", parts: [{ pid: "pid_after01", name: "After", qty: 1 }] }, benky), 120));
  assert.equal(a.parts.pid_after01.own, false); assert.ok(a.parts.pid_after01.dueAt, "the 24 h clock is running for it");
  assert.equal(ownCmd(a, cmd("spares", "part.in_stock", { pid: "pid_after01" })), false);
  ok(a, cmd("spares", "part.in_stock", { pid: "pid_after01" }, 121));
  // the ticket that was all branch-handled now has Arjun's chat (it is not all branch-handled any more)
  assert.equal(ticketAllOwn(a, "TKT-1"), false);
  // replay gives the same state however it is folded, and a device that has not got the switch yet still folds the old way
  const full = old.concat([R, cmd("spares", "part.in_stock", { pid: "pid_waiting" }, 110)]);
  assert.equal(JSON.stringify(fold(full).state), JSON.stringify(fold(full.slice()).state));
  const half = fold(old.slice(0, 5)).state; fold(old.slice(5).concat([R]), half);
  assert.equal(JSON.stringify(half.parts), JSON.stringify(fold(old.concat([R])).state.parts), "incremental folding (a device catching up) reaches the same parts");
  // an old device that does not know the switch skips it without breaking
  assert.equal(alertRoles("sys.benky_release").length, 0);
}

// ---- Spares decides: hand one claim to the branch, or take it back ----
{
  const s = emptyState();
  ok(s, release(0));
  ok(s, cmd("service", "ticket.request", { ticketId: "TKT-5", parts: [{ pid: "pid_aaaaaa", name: "Belt", qty: 1 }, { pid: "pid_bbbbbb", name: "Fan", qty: 1 }] }, 1));
  assert.equal(s.parts.pid_aaaaaa.own, false);
  no(s, cmd("service", "part.delegate", { pid: "pid_aaaaaa" }), /Only Spares/);
  no(s, cmd("spares", "part.delegate", { pid: "pid_nope00" }), /not found/);
  no(s, cmd("spares", "part.reclaim", { pid: "pid_aaaaaa" }), /already handled by Spares/i);
  ok(s, cmd("spares", "part.delegate", { pid: "pid_aaaaaa", reason: "Please buy it locally" }, 5));
  const x = s.parts.pid_aaaaaa;
  assert.equal(x.own, true); assert.equal(x.dueAt, null);
  assert.ok(s.log.some((l) => /asked the branch to handle Belt itself: Please buy it locally/.test(l.text)));
  assert.equal(partsOf(s, "TKT-5").find((p) => p.id === "pid_bbbbbb").own, false, "only that one part is handed over");
  no(s, cmd("spares", "part.delegate", { pid: "pid_aaaaaa" }), /handled by the branch/);
  no(s, cmd("spares", "part.in_stock", { pid: "pid_aaaaaa" }), /handled by the branch/);
  no(s, cmd("spares", "part.query", { pid: "pid_aaaaaa", text: "x" }), /handled by the branch/);
  assert.equal(ownCmd(s, cmd("spares", "part.in_stock", { pid: "pid_aaaaaa" })), true);
  // the branch handles it the way it always did: no dispatch, straight to received / fitted
  const t = JSON.parse(JSON.stringify(s));
  ok(s, cmd("service", "part.received", { pid: "pid_aaaaaa" }, 6));
  no(s, cmd("spares", "part.reclaim", { pid: "pid_aaaaaa" }), /Not possible while the part is/);
  ok(s, cmd("service", "part.fitted", { pid: "pid_aaaaaa" }, 7));
  assert.equal(s.parts.pid_aaaaaa.status, "fitted");
  // or Arjun takes it back before the branch has acted
  ok(t, cmd("spares", "part.reclaim", { pid: "pid_aaaaaa" }, 8));
  assert.equal(t.parts.pid_aaaaaa.own, false); assert.equal(t.parts.pid_aaaaaa.dueAt, t0 + 8 * 60000 + SLA_MS, "a fresh 24 h clock");
  ok(t, cmd("spares", "part.in_stock", { pid: "pid_aaaaaa" }, 9));
  // it cannot be handed over once Arjun has answered, and a replacement for a wrong part can never be handed over
  no(t, cmd("spares", "part.delegate", { pid: "pid_aaaaaa" }), /Not possible while the part is/);
  ok(t, cmd("spares", "part.sanswer", { pid: "pid_aaaaaa", answer: "agree", supplier: "Acme" }, 9.5));
  ok(t, cmd("service", "part.dispatch_request", { pid: "pid_aaaaaa" }, 10)); ok(t, cmd("spares", "part.dispatch", { pid: "pid_aaaaaa" }, 11));
  ok(t, cmd("service", "part.received", { pid: "pid_aaaaaa" }, 12));
  ok(t, cmd("service", "part.wrong", { pid: "pid_aaaaaa", reason: "wrong one", replacement: { pid: "pid_repl01", name: "Belt", number: "P-1", qty: 1, img: ["img_default", "img_default2"] } }, 13));
  const rep = Object.values(t.parts).find((p) => p.replacesPartId);
  assert.ok(rep, "the replacement exists");
  no(t, cmd("spares", "part.delegate", { pid: rep.id }), /replacement for a wrong part/);
  // the branch hears about it
  assert.deepEqual(alertRoles("part.delegate"), ["service"]);
}

// ---- the one-time clock restart: every claim still waiting for Arjun is treated as new ----
{
  const renew = (minutes) => ({ id: "sys-renew-clock-1", type: "sys.renew_clock", p: {}, by: SYSTEM, role: "spares", at: t0 + minutes * 60000, sat: t0 + minutes * 60000, branch: "*" });
  const hist = [
    cmd("service", "ticket.request", { ticketId: "TKT-R1", parts: [{ pid: "pid_wait01", name: "Waiting", qty: 1 }, { pid: "pid_ansrd1", name: "Answered", qty: 1 }, { pid: "pid_ownn01", name: "Branch", qty: 1 }] }, 0),
    cmd("spares", "part.in_stock", { pid: "pid_ansrd1" }, 5),
  ];
  const later = 3 * 24 * 60; // three days on: the waiting part is long overdue
  const before = fold(hist).state;
  assert.equal(isOverdue(before.parts.pid_wait01, t0 + later * 60000), true, "overdue before the restart");
  const s = fold(hist.concat([release(later - 10)])).state;
  no(s, Object.assign(renew(later), { by: "arjun" }), /Only the system/);
  no(s, Object.assign(renew(later), { role: "service", by: "hamid", branch: "bangalore" }), /Only Spares|Only the system/);
  const { state: a, bad } = fold(hist.concat([renew(later)]));
  assert.equal(bad.length, 0);
  assert.equal(a.parts.pid_wait01.dueAt, t0 + later * 60000 + SLA_MS, "a fresh 24 h from the moment the server recorded it");
  assert.equal(isOverdue(a.parts.pid_wait01, t0 + later * 60000 + 3600e3), false, "no longer overdue");
  assert.equal(isOverdue(a.parts.pid_wait01, t0 + later * 60000 + SLA_MS + 1), true, "but it will be if Arjun still does nothing for 24 h");
  assert.equal(a.parts.pid_ansrd1.status, "in_stock"); assert.equal(JSON.stringify(a.parts.pid_ansrd1), JSON.stringify(before.parts.pid_ansrd1), "a claim Arjun already answered is untouched");
  assert.equal(a.log.filter((l) => /starts again now/.test(l.text)).length, 2, "one timeline line per waiting part (the unanswered ones)");
  no(a, renew(later + 1), /Already done/);
  // an old device that does not know the event skips it harmlessly; without the event nothing changes
  assert.equal(fold(hist).state.parts.pid_wait01.dueAt, before.parts.pid_wait01.dueAt);
  // both one-time events together (the order the server writes them) fold cleanly
  const both = fold(hist.concat([release(later), renew(later + 1)])); assert.equal(both.bad.length, 0);
}

console.log("BENKY PASSED");
