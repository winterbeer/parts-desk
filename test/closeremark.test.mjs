import assert from "node:assert/strict";
import { emptyState, apply, validate, partsOf, ticketStage, ticketStatus, alertRoles } from "../public/core.js";

let n = 0; const t0 = Date.UTC(2026, 10, 18, 5, 0, 0);
const cmd = (role, type, p, minutes = 0, branch = "bangalore") => { n++; const at = t0 + minutes * 60000; return { id: "c" + n, type, p, by: role === "service" ? "hamid" : "arjun", role, at, sat: at, branch: role === "service" ? branch : null }; };
const ok = (s, c) => assert.equal(apply(s, c, true), "", c.type);
const no = (s, c, re) => assert.match(validate(s, c, true), re, c.type + " should be rejected");
const req = (tid, parts) => cmd("service", "ticket.request", { ticketId: tid, claimNo: "C1", customer: { name: "Cust", phone: "9876543210", company: "Co", address: "Road" },
  machines: [{ mid: "mach_" + tid, model: "M-1", serial: "S-1", installedOn: t0, parts: parts.map((p) => Object.assign({ number: "P-1", qty: 1, img: ["img_default", "img_default2"] }, p)) }] });

// two parts, nothing fitted: close with remark works, parts are cancelled and kept
{
  const s = emptyState();
  ok(s, req("T1", [{ pid: "pid_aaaaaa", name: "Looper" }, { pid: "pid_bbbbbb", name: "Fan" }]));
  const [a, b] = partsOf(s, "T1");
  no(s, cmd("service", "ticket.close_remark", { ticketId: "T1", remark: "" }), /remark/i);
  no(s, cmd("service", "ticket.close_remark", { ticketId: "T1", remark: "   " }), /remark/i);
  assert.equal(validate(s, cmd("spares", "ticket.close_remark", { ticketId: "T1", remark: "x" }), true), "", "Spares may close a claim with a remark too (every login can)");
  no(s, cmd("service", "ticket.close_remark", { ticketId: "NOPE", remark: "x" }), /not found/i);
  ok(s, cmd("spares", "part.in_stock", { pid: b.id, loc: "A1" }, 5));
  ok(s, cmd("service", "ticket.close_remark", { ticketId: " t1 ", remark: "Customer fixed it with the engineer" }, 10));
  const t = s.tickets["T1"];
  assert.ok(t.closedAt && t.closeRemark.text === "Customer fixed it with the engineer");
  assert.equal(partsOf(s, "T1").length, 2, "parts are kept");
  for (const x of partsOf(s, "T1")) { assert.equal(x.status, "cancelled"); assert.match(x.cancelReason, /Customer fixed it/); }
  assert.equal(ticketStage(t, partsOf(s, "T1"), t0).label, "Closed with remark");
  assert.equal(ticketStatus(t, partsOf(s, "T1"), t0).label, "Closed with remark");
  assert.ok(s.log.some((l) => /closed with remark: Customer fixed/i.test(l.text)));
  no(s, cmd("service", "ticket.close_remark", { ticketId: "T1", remark: "again" }), /already closed/);
  assert.ok(alertRoles("ticket.close_remark").includes("spares"), "Arjun is alerted");
  // adding a part later reopens it and clears the remark, as for any closed ticket
  ok(s, req("T1", [{ pid: "pid_cccccc", name: "Belt" }]));
  assert.equal(s.tickets["T1"].closedAt, null); assert.equal(s.tickets["T1"].closeRemark, null);
}

// a part on its way / in the branch's hands blocks it; fitted parts stay fitted
{
  const s = emptyState();
  ok(s, req("T2", [{ pid: "pid_dddddd", name: "Motor" }, { pid: "pid_eeeeee", name: "Cable" }]));
  const [a, b] = partsOf(s, "T2");
  ok(s, cmd("spares", "part.in_stock", { pid: a.id, loc: "A" }, 5));
  ok(s, cmd("spares", "part.dispatch", { pid: a.id, courier: "DHL", tracking: "111" }, 10));
  no(s, cmd("service", "ticket.close_remark", { ticketId: "T2", remark: "not needed" }), /on its way|with you/);
  ok(s, cmd("service", "part.received", { pid: a.id }, 20));
  no(s, cmd("service", "ticket.close_remark", { ticketId: "T2", remark: "not needed" }), /on its way|with you/);
  ok(s, cmd("service", "part.fitted", { pid: a.id }, 30));
  ok(s, cmd("service", "ticket.close_remark", { ticketId: "T2", remark: "Second part no longer needed" }, 40));
  assert.equal(s.parts[a.id].status, "fitted", "fitted part untouched");
  assert.equal(s.parts[b.id].status, "cancelled");
  assert.ok(s.tickets["T2"].closedAt);
}

// normal close is unchanged
{
  const s = emptyState();
  ok(s, req("T3", [{ pid: "pid_ffffff", name: "Belt" }]));
  no(s, cmd("service", "ticket.close", { ticketId: "T3" }), /every part is fitted/);
}
console.log("CLOSE-REMARK PASSED");
