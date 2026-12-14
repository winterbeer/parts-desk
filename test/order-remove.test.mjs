// Management deletes test or wrong orders: closed ones at once, open ones after Delhi (or the branch) agrees; restore brings everything back.
import assert from "node:assert/strict";
import { fill } from "./fill.mjs";
import { emptyState, apply, validate, fold, redactFor, branchOf, alertRoles } from "../public/core.js";
import * as O from "../public/orders.js";
O.setSpares("Arjun");
let n = 0; const t0 = Date.UTC(2026, 10, 24, 5, 0, 0);
const cmd = (...a) => fill(cmd0(...a)); const cmd0 = (by, role, type, p, min = 0, branch) => { n++; const at = t0 + min * 60000; return { id: "c" + n, type, p, by, role, at, sat: at, branch: role === "service" ? (branch || "delhi") : null }; };
const s = emptyState(), cs = [];
const ok = (c) => { assert.equal(apply(s, c, true), "", c.type + " by " + c.by); cs.push(c); };
const no = (c, re) => assert.match(validate(s, c, true), re, c.type + " by " + c.by);
const ln = (lid, no2, q) => ({ lid, number: no2, name: "Part " + no2, qty: q, stock: 0, machine: "" });
const mgr = (type, p, m) => cmd("boss", "manager", type, p, m);

// a test order that Delhi cancelled: Management deletes it at once
ok(cmd("delhi", "service", "ord.create", { oid: "ord_aaaaaa", kind: "po", poNo: "TEST-1", customer: { name: "Test" }, lines: [ln("ln_aaaaaa", "T-1", 1)] }, 0));
no(cmd("delhi", "service", "ord.remove", { oid: "ord_aaaaaa", reason: "x" }, 1), /Only Management/);
no(cmd("arjun", "spares", "ord.remove", { oid: "ord_aaaaaa", reason: "x" }, 1), /Only Management/);
no(mgr("ord.remove", { oid: "ord_aaaaaa", reason: "" }, 1), /why/);
no(mgr("ord.remove", { oid: "ord_nope00", reason: "x" }, 1), /not found/);
ok(cmd("delhi", "service", "ord.cancel", { oid: "ord_aaaaaa" }, 2));
ok(mgr("ord.remove", { oid: "ord_aaaaaa", reason: "test order" }, 3));
assert.equal(s.orders.ord_aaaaaa, undefined); assert.equal(s.removedOrders.ord_aaaaaa.reason, "test order");
// restore
no(cmd("delhi", "service", "ord.restore", { oid: "ord_aaaaaa" }, 4), /Only Management/);
ok(mgr("ord.restore", { oid: "ord_aaaaaa" }, 4));
assert.equal(s.orders.ord_aaaaaa.poNo, "TEST-1"); assert.equal(s.removedOrders.ord_aaaaaa, undefined);
no(mgr("ord.restore", { oid: "ord_aaaaaa" }, 5), /not in the removed list/);

// an open order with a quote and a price in the list: Management asks, Delhi decides
ok(cmd("delhi", "service", "ord.create", { oid: "ord_bbbbbb", kind: "po", poNo: "TEST-2", customer: { name: "Test" }, lines: [ln("ln_aaaaaa", "T-2", 2)] }, 10));
ok(cmd("arjun", "spares", "ord.sourcing", { oid: "ord_bbbbbb", suppliers: ["S"] }, 11));
ok(cmd("arjun", "spares", "ord.quote", { oid: "ord_bbbbbb", quotes: [{ lid: "ln_aaaaaa", offers: [{ supplier: "S", price: 5, cur: "USD" }], best: 0, quote: 500, quoteCur: "INR" }] }, 12));
assert.equal(s.prices.length, 1);
ok(mgr("ord.remove", { oid: "ord_bbbbbb", reason: "test" }, 13));
assert.ok(s.orders.ord_bbbbbb && s.orders.ord_bbbbbb.removeAsk, "still there, waiting");
assert.equal(O.needsMe(s.orders.ord_bbbbbb, { role: "service", branch: "delhi" }, s), true, "Delhi has to answer");
no(mgr("ord.remove", { oid: "ord_bbbbbb", reason: "again" }, 14), /Already waiting/);
no(cmd("tirupur", "service", "ord.remove_answer", { oid: "ord_bbbbbb", answer: "approve" }, 14, "tirupur"), /Only Delhi/);
no(cmd("arjun", "spares", "ord.remove_answer", { oid: "ord_bbbbbb", answer: "approve" }, 14), /Only Delhi or the branch/);
no(cmd("delhi", "service", "ord.remove_answer", { oid: "ord_bbbbbb", answer: "maybe" }, 14), /Choose/);
ok(cmd("delhi", "service", "ord.remove_answer", { oid: "ord_bbbbbb", answer: "decline", note: "still needed" }, 15));
assert.equal(s.orders.ord_bbbbbb.removeAsk, null); assert.equal(s.orders.ord_bbbbbb.removeKept.note, "still needed");
ok(mgr("ord.remove", { oid: "ord_bbbbbb", reason: "test, really" }, 16));
ok(cmd("delhi", "service", "ord.remove_answer", { oid: "ord_bbbbbb", answer: "approve" }, 17));
assert.equal(s.orders.ord_bbbbbb, undefined); assert.equal(s.prices.length, 0, "its supplier price goes with it");
ok(mgr("ord.restore", { oid: "ord_bbbbbb" }, 18));
assert.equal(s.prices.length, 1, "and comes back"); assert.equal(s.orders.ord_bbbbbb.lines[0].bstatus, "quoted");

// a branch request with an order asked of Arjun: both go; the branch approves; the branch hears about it
ok(cmd("tirupur", "service", "ord.create", { oid: "req_aaaaaa", kind: "po", poNo: "T9", customer: { name: "Sunil" }, lines: [ln("ln_aaaaaa", "N-1", 3)] }, 20, "tirupur"));
ok(cmd("delhi", "service", "ord.answer", { oid: "req_aaaaaa", cur: "INR", lines: [{ lid: "ln_aaaaaa", avail: 0, later: 3, price: 9 }] }, 21));
ok(cmd("delhi", "service", "ord.escalate", { rid: "req_aaaaaa", oid: "ord_cccccc", lines: [{ rl: "ln_aaaaaa", lid: "ln_aaaaaa" }] }, 22));
no(mgr("ord.remove", { oid: "ord_cccccc", reason: "x" }, 23), /branch's request instead/);
const ask = mgr("ord.remove", { oid: "req_aaaaaa", reason: "test" }, 23);
ok(ask);
assert.equal(branchOf(s, ask), "tirupur");
no(cmd("delhi", "service", "ord.remove_answer", { oid: "req_aaaaaa", answer: "approve" }, 24), /Only the branch that asked/);
const yes = cmd("tirupur", "service", "ord.remove_answer", { oid: "req_aaaaaa", answer: "approve" }, 24, "tirupur");
ok(yes);
assert.equal(s.orders.req_aaaaaa, undefined); assert.equal(s.orders.ord_cccccc, undefined, "the order asked of Arjun goes with it");
assert.equal(branchOf(s, yes), "tirupur", "the branch still receives the deletion");
ok(mgr("ord.restore", { oid: "req_aaaaaa" }, 25));
assert.ok(s.orders.req_aaaaaa && s.orders.ord_cccccc, "both come back");

// redaction, alerts and replay
assert.deepEqual(Object.keys(redactFor(ask, "service").p).sort(), ["oid", "reason"]);
assert.ok(alertRoles("ord.remove").includes("service") && alertRoles("ord.remove_answer").includes("manager"));
assert.equal(fold(cs).bad.length, 0, "the whole history replays");
const dev = fold(cs.filter((c) => !c.type.startsWith("ord.") || c.type === "ord.remove" || c.type === "ord.remove_answer" || c.type === "ord.restore" || c.p.oid === "req_aaaaaa" || c.p.rid === "req_aaaaaa" ? true : false).map((c) => redactFor(c, "service"))).state;
assert.ok(dev.orders.req_aaaaaa, "a device that replays the redacted copies ends in the same place");
console.log("ORDER-REMOVE PASSED");
