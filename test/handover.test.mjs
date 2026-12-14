// A claim handed to the branch keeps its chat; Spares' own sourcing never shows in the branch's timeline.
import assert from "node:assert/strict";
import { emptyState, apply, validate, redactFor, chatOpen, ownCmd, alertRoles } from "../public/core.js";
let n = 0; const t0 = Date.UTC(2026, 10, 18, 5, 0, 0);
const cmd = (role, type, p, m = 0) => { n++; const at = t0 + m * 60000; return { id: "c" + n, type, p, by: role === "service" ? "hamid" : "arjun", role, at, sat: at, branch: role === "service" ? "bangalore" : null }; };
const ok = (s, c) => assert.equal(apply(s, c, true), "", c.type);
const s = emptyState();
ok(s, cmd("service", "ticket.request", { ticketId: "T1", claimNo: "C1", customer: { name: "Cust", phone: "9876543210", company: "Co", address: "Road" }, machines: [{ mid: "mach_1", model: "M-1", serial: "S-1", installedOn: t0, parts: [{ pid: "pid_aaaaaa", name: "Pin", number: "P-1", qty: 1, img: ["img_default", "img_default2"] }] }] }));
assert.equal(chatOpen(s, "T1"), true);
ok(s, cmd("spares", "part.delegate", { pid: "pid_aaaaaa", reason: "buy locally" }, 1));
assert.equal(chatOpen(s, "T1"), true, "chat stays open after handing over");
assert.equal(validate(s, cmd("spares", "ticket.msg", { ticketId: "T1", text: "ok?" }, 2), true), "", "Spares can still write");
assert.equal(ownCmd(s, cmd("service", "ticket.msg", { ticketId: "T1", text: "yes" })), false, "and is alerted");
assert.match(validate(s, cmd("spares", "part.in_progress", { pid: "pid_aaaaaa" }, 2), true), /handled by the branch/);
assert.ok(alertRoles("part.cancel").includes("spares") && alertRoles("part.reclaim").includes("service"));
ok(s, cmd("spares", "part.reclaim", { pid: "pid_aaaaaa" }, 3));
assert.equal(s.parts.pid_aaaaaa.delegated, false);
// a cost keeps its currency and never reaches the branch
ok(s, cmd("service", "ticket.request", { ticketId: "T2", claimNo: "C2", customer: { name: "C", phone: "9876543210", company: "Co", address: "Road" }, machines: [{ mid: "mach_2", model: "M-2", serial: "S-2", installedOn: t0, parts: [{ pid: "pid_bbbbbb", name: "Fan", number: "F-1", qty: 1, img: ["img_default", "img_default2"] }] }] }, 5));
const as = cmd("spares", "part.assess", { pid: "pid_bbbbbb", consumable: false, warranty: "in", ready: false, source: "supplier", cost: 120, costCur: "USD" }, 6);
ok(s, as);
assert.deepEqual([s.parts.pid_bbbbbb.costs[0].amount, s.parts.pid_bbbbbb.costs[0].cur], [120, "USD"]);
assert.equal(redactFor(as, "service").p.costCur, "");
assert.equal(redactFor(as, "manager").p.costCur, as.p.costCur, "Management sees it");
console.log("HANDOVER PASSED");
