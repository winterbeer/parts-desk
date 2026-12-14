// Management deletes (hides) tickets. Closed or cancelled: at once. Open: only when its branch approves. Nothing is erased; Management can restore.
import assert from "node:assert/strict";
import { emptyState, apply, validate, fold, partsOf, branchOf, alertRoles, redactFor } from "../public/core.js";

let n = 0; const t0 = Date.UTC(2026, 10, 18, 5, 0, 0);
const cmd = (by, role, type, p, min = 0, branch) => { n++; const at = t0 + min * 60000; return { id: "c" + n, type, p, by, role, at, sat: at, branch: role === "service" ? (branch || "bangalore") : null }; };
const ok = (s, c) => assert.equal(apply(s, c, true), "", c.type + " by " + c.by);
const no = (s, c, re) => assert.match(validate(s, c, true), re, c.type + " by " + c.by + " should be rejected");
const req = (tid, branch, pid) => cmd("hamid", "service", "ticket.request", { ticketId: tid, claimNo: "C1", customer: { name: "Cust " + tid, phone: "9876543210", company: "Co", address: "Road" },
  machines: [{ mid: "mach_" + tid.toLowerCase(), model: "M-1", serial: "S-1", installedOn: t0, parts: [{ pid, name: "Belt", number: "P-1", qty: 1, img: ["img_default", "img_default2"] }] }] }, 0, branch);

// closed (cancelled) ticket: removed at once, only by Management
{
  const s = emptyState(), cs = [];
  const go = (c) => { ok(s, c); cs.push(c); };
  go(req("T1", "bangalore", "pid_aaaaaa")); go(req("T2", "bangalore", "pid_bbbbbb"));
  const pid = partsOf(s, "T1")[0].id;
  no(s, cmd("hamid", "service", "ticket.remove", { ticketId: "T1", reason: "test" }), /Only Management/);
  no(s, cmd("arjun", "spares", "ticket.remove", { ticketId: "T1", reason: "test" }), /Only Management/);
  no(s, cmd("boss", "manager", "ticket.remove", { ticketId: "T1", reason: "" }), /why/i);
  no(s, cmd("boss", "manager", "ticket.remove", { ticketId: "NOPE", reason: "x" }), /not found/i);
  go(cmd("hamid", "service", "part.cancel", { pid, reason: "mistake" }, 5)); // every part cancelled: the ticket closes itself as cancelled
  assert.ok(s.tickets.T1.closedAt);
  const rm = cmd("boss", "manager", "ticket.remove", { ticketId: "T1", reason: "training ticket" }, 10);
  go(rm);
  assert.equal(s.tickets.T1, undefined, "gone from the tickets"); assert.equal(Object.values(s.parts).some((x) => x.ticketId === "T1"), false, "its parts are gone too");
  assert.equal(s.log.some((l) => l.ticketId === "T1"), false, "and its timeline");
  assert.ok(s.tickets.T2, "other tickets untouched"); assert.equal(partsOf(s, "T2").length, 1);
  assert.equal(s.removed.T1.reason, "training ticket"); assert.equal(s.removed.T1.parts.length, 1);
  assert.equal(branchOf(s, rm), "bangalore", "the branch that owned it still receives the event");
  no(s, cmd("arjun", "spares", "part.in_progress", { pid }), /not found/i);
  // the whole history replays the same on every device
  const f = fold(cs); assert.equal(f.bad.length, 0); assert.equal(JSON.stringify(f.state.tickets), JSON.stringify(s.tickets)); assert.ok(f.state.removed.T1);
  // restore
  no(s, cmd("hamid", "service", "ticket.restore", { ticketId: "T1" }), /Only Management/);
  no(s, cmd("boss", "manager", "ticket.restore", { ticketId: "T2" }), /not in the removed list/);
  go(cmd("boss", "manager", "ticket.restore", { ticketId: "T1" }, 20));
  assert.ok(s.tickets.T1 && s.tickets.T1.closedAt && partsOf(s, "T1")[0].status === "cancelled" && !s.removed.T1);
  assert.ok(s.log.some((l) => l.ticketId === "T1" && /restored/i.test(l.text)));
}

// open ticket: Management asks, only its own branch can answer
{
  const s = emptyState();
  ok(s, req("T3", "chennai", "pid_cccccc")); ok(s, req("T4", "bangalore", "pid_dddddd"));
  const rq = cmd("boss", "manager", "ticket.remove", { ticketId: "T3", reason: "entered for training" }, 5);
  ok(s, rq);
  assert.ok(s.tickets.T3, "still there: the branch has not agreed"); assert.equal(s.tickets.T3.removeAsk.reason, "entered for training");
  assert.equal(branchOf(s, rq), "chennai", "the Chennai branch is told");
  assert.ok(alertRoles("ticket.remove").includes("service"), "the branch gets an alert");
  no(s, cmd("boss", "manager", "ticket.remove", { ticketId: "T3", reason: "again" }), /Already waiting/);
  no(s, cmd("boss", "manager", "ticket.remove_answer", { ticketId: "T3", answer: "approve" }), /Only Claims/);
  no(s, cmd("arjun", "spares", "ticket.remove_answer", { ticketId: "T3", answer: "approve" }), /Only Claims/);
  no(s, cmd("hamid", "service", "ticket.remove_answer", { ticketId: "T3", answer: "approve" }, 6, "bangalore"), /Chennai/);   // another branch cannot answer
  no(s, cmd("hamid", "service", "ticket.remove_answer", { ticketId: "T4", answer: "approve" }, 6, "bangalore"), /not asking/);
  no(s, cmd("hamid", "service", "ticket.remove_answer", { ticketId: "T3", answer: "maybe" }, 6, "chennai"), /approve or keep/);
  // the branch keeps it: Management is told, and may ask again later
  ok(s, cmd("hamid", "service", "ticket.remove_answer", { ticketId: "T3", answer: "decline", note: "customer still waiting" }, 7, "chennai"));
  assert.ok(s.tickets.T3 && !s.tickets.T3.removeAsk); assert.ok(s.log.some((l) => /branch kept this ticket: customer still waiting/.test(l.text)));
  ok(s, cmd("boss", "manager", "ticket.remove", { ticketId: "T3", reason: "second try" }, 8));
  const yes = cmd("hamid", "service", "ticket.remove_answer", { ticketId: "T3", answer: "approve" }, 9, "chennai");
  ok(s, yes);
  assert.equal(s.tickets.T3, undefined); assert.equal(s.removed.T3.approvedBy, "hamid"); assert.equal(s.removed.T3.reason, "second try");
  assert.equal(branchOf(s, yes), "chennai", "the approval still reaches the branch's devices");
  assert.ok(s.tickets.T4, "the other branch's ticket is untouched");
  // a new ticket may reuse the number; the old one cannot be restored over it
  ok(s, req("T3", "chennai", "pid_eeeeee"));
  no(s, cmd("boss", "manager", "ticket.restore", { ticketId: "T3" }), /already exists/);
  assert.equal(redactFor(rq, "service").p.reason, "entered for training", "the branch sees the reason");
}
console.log("REMOVE PASSED");
