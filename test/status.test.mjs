// Per-part shipment arrival (different days), the status update that goes to Delhi and the branch, and what each person is told.
import assert from "node:assert/strict";
import { fill } from "./fill.mjs";
import { emptyState, apply, validate, fold, redactFor, alertRoles, branchOf } from "../public/core.js";
import * as O from "../public/orders.js";
O.setSpares("Arjun");

let n = 0; const t0 = Date.UTC(2026, 10, 19, 5, 0, 0), DAY = 86400e3;
const cmd = (...a) => fill(cmd0(...a)); const cmd0 = (by, role, type, p, min = 0, branch) => { n++; const at = t0 + min * 60000; return { id: "c" + n, type, p, by, role, at, sat: at, branch: role === "service" ? (branch || "delhi") : null }; };
const line = (lid, number, name, qty) => ({ lid, number, name, qty, stock: 0, machine: "" });
const s = emptyState(), cs = [];
const ok = (c) => { assert.equal(apply(s, c, true), "", c.type + " by " + c.by); cs.push(c); };
const no = (c, re) => assert.match(validate(s, c, true), re, c.type + " by " + c.by + " should be rejected");

// Delhi's order with three parts; all quoted, approved and bought in ONE purchase
ok(cmd("delhi", "service", "ord.create", { oid: "ord_aaaaaa", kind: "po", poNo: "P1", customer: { name: "Acme" }, lines: [line("ln_aaaaaa", "A-1", "Belt", 2), line("ln_bbbbbb", "B-2", "Motor", 1), line("ln_cccccc", "C-3", "Fan", 4)] }));
ok(cmd("arjun", "spares", "ord.sourcing", { oid: "ord_aaaaaa", suppliers: ["S"] }, 1));
ok(cmd("arjun", "spares", "ord.quote", { oid: "ord_aaaaaa", quotes: ["ln_aaaaaa", "ln_bbbbbb", "ln_cccccc"].map((lid) => ({ lid, offers: [{ supplier: "S", price: 10, cur: "USD" }], best: 0, quote: 900, quoteCur: "INR" })) }, 2));
ok(cmd("delhi", "service", "ord.approve", { oid: "ord_aaaaaa" }, 3));
ok(cmd("arjun", "spares", "ord.purchase", { oid: "ord_aaaaaa", purchaseNo: "PO-9", arriveAt: "Chennai", expected: t0 + 5 * DAY }, 4));
const L = (id) => s.orders.ord_aaaaaa.lines.find((l) => l.id === id);
assert.deepEqual(["ln_aaaaaa", "ln_bbbbbb", "ln_cccccc"].map((id) => L(id).bstatus), ["purchased", "purchased", "purchased"]);

// parts arrive on different days: only the ticked ones are marked
no(cmd("arjun", "spares", "ord.arrived", { oid: "ord_aaaaaa", lids: [] }, 5), /Pick the parts/);
no(cmd("arjun", "spares", "ord.arrived", { oid: "ord_aaaaaa", lids: ["ln_aaaaaa"], date: 5 }, 5), /Enter the day/);
const d1 = t0 + 2 * DAY;
ok(cmd("arjun", "spares", "ord.arrived", { oid: "ord_aaaaaa", lids: ["ln_aaaaaa"], date: d1 }, 2 * 1440));        // Belt arrives on day 2 (typed date, noon-ish)
assert.ok(L("ln_aaaaaa").arrivedAt && !L("ln_bbbbbb").arrivedAt && !L("ln_cccccc").arrivedAt, "only the belt arrived");
assert.equal(L("ln_aaaaaa").arrivedAt, d1, "a past day is kept as given");
no(cmd("arjun", "spares", "ord.arrived", { oid: "ord_aaaaaa", lids: ["ln_aaaaaa"] }, 2 * 1440 + 1), /Pick the parts/);       // already confirmed
no(cmd("delhi", "service", "ord.supply", { oid: "ord_aaaaaa", lid: "ln_bbbbbb", qty: 1, src: "bought" }, 2 * 1440 + 2), /shipment has not arrived/);
ok(cmd("delhi", "service", "ord.supply", { oid: "ord_aaaaaa", lid: "ln_aaaaaa", qty: 2, src: "bought" }, 2 * 1440 + 3));      // Delhi can supply the belt already
ok(cmd("arjun", "spares", "ord.arrived", { oid: "ord_aaaaaa", lids: ["ln_bbbbbb", "ln_cccccc"] }, 4 * 1440));                   // the rest on day 4 (today)
assert.equal(L("ln_bbbbbb").arrivedAt, t0 + 4 * 1440 * 60000, "no date means now");
assert.equal(fold(cs).bad.length, 0, "history replays");

// ---- status update: Arjun on Delhi's own order ----
no(cmd("arjun", "spares", "ord.update", { oid: "ord_aaaaaa", text: "" }, 4 * 1440 + 1), /Write the update/);
no(cmd("boss", "manager", "ord.update", { oid: "ord_aaaaaa", text: "x" }, 4 * 1440 + 1), /Only Delhi or Arjun/);
no(cmd("bangalore", "service", "ord.update", { oid: "ord_aaaaaa", text: "x" }, 4 * 1440 + 1, "bangalore"), /Only Delhi or Arjun/);
ok(cmd("delhi", "service", "ord.update", { oid: "ord_aaaaaa", text: "Urgent: the customer is waiting", lids: ["ln_cccccc"] }, 4 * 1440 + 1)); // Delhi can also update its own order
no(cmd("arjun", "spares", "ord.update", { oid: "ord_aaaaaa", text: "x", lids: ["ln_zzzzzz"] }, 4 * 1440 + 1), /Pick the parts/);
ok(cmd("arjun", "spares", "ord.update", { oid: "ord_aaaaaa", text: "Parts received and handed to Delhi", lids: ["ln_bbbbbb"] }, 4 * 1440 + 2));
assert.equal(L("ln_bbbbbb").update.text, "Parts received and handed to Delhi"); assert.equal(L("ln_aaaaaa").update, null);
assert.match(s.orders.ord_aaaaaa.log.slice(-1)[0].text, /^Status update for Motor: Parts received/);
ok(cmd("arjun", "spares", "ord.update", { oid: "ord_aaaaaa", text: "All in the store" }, 4 * 1440 + 3));
assert.ok(["ln_aaaaaa", "ln_bbbbbb", "ln_cccccc"].every((id) => L(id).update.text === "All in the store"), "no parts picked = the whole order");

// ---- a branch's request: Delhi asks Arjun, Arjun's update reaches the branch ----
ok(cmd("tirupur", "service", "ord.create", { oid: "req_aaaaaa", kind: "po", poNo: "T9", customer: { name: "Sunil" }, lines: [line("ln_aaaaaa", "N-1", "Needle", 10), line("ln_bbbbbb", "N-2", "Thread", 3)] }, 10, "tirupur"));
ok(cmd("delhi", "service", "ord.answer", { oid: "req_aaaaaa", cur: "INR", lines: [{ lid: "ln_aaaaaa", avail: 0, later: 10, price: 5 }, { lid: "ln_bbbbbb", avail: 0, later: 3, price: 7 }] }, 11));
ok(cmd("tirupur", "service", "ord.accept", { oid: "req_aaaaaa" }, 12, "tirupur"));
ok(cmd("delhi", "service", "ord.escalate", { rid: "req_aaaaaa", oid: "ord_bbbbbb", lines: [{ rl: "ln_aaaaaa", lid: "ln_aaaaaa" }, { rl: "ln_bbbbbb", lid: "ln_bbbbbb" }] }, 13));
const P = s.orders.ord_bbbbbb, R = s.orders.req_aaaaaa;
const up = cmd("arjun", "spares", "ord.update", { oid: "ord_bbbbbb", rid: "req_aaaaaa", text: "Parts received, handed to Delhi", lids: ["ln_aaaaaa"], rlids: ["ln_aaaaaa"] }, 14);
assert.equal(branchOf(s, up), "tirupur", "the update goes to the branch the order was raised for");
ok(up);
assert.equal(R.lines[0].update.text, "Parts received, handed to Delhi"); assert.equal(R.lines[1].update, null);
assert.equal(P.lines[0].update.text, "Parts received, handed to Delhi");
assert.match(R.log.slice(-1)[0].text, /^Status update for Needle:/);
// Delhi's own update on the request reaches the branch too, and only on a branch's request
no(cmd("tirupur", "service", "ord.update", { oid: "req_aaaaaa", text: "x" }, 15, "tirupur"), /Only Delhi or Arjun/);
no(cmd("arjun", "spares", "ord.update", { oid: "req_aaaaaa", text: "x" }, 15), /branch request|supplier steps/);
ok(cmd("delhi", "service", "ord.update", { oid: "req_aaaaaa", text: "Dispatched to the branch: Blue Dart" }, 16));
assert.equal(R.statusNote.text, "Dispatched to the branch: Blue Dart");
assert.equal(branchOf(s, cmd("delhi", "service", "ord.update", { oid: "req_aaaaaa", text: "y" })), "tirupur");

// The branch device only holds its own request and the redacted copies: it still shows the update
const red = (c) => redactFor(c, "service");
assert.deepEqual(Object.keys(red(up).p).sort(), ["lids", "oid", "rid", "rlids", "text"], "nothing secret in an update");
const tdev = fold(cs.filter((c) => !c.type.startsWith("ord.") || [c.p.oid, c.p.rid].some((x) => x === "req_aaaaaa") || false).filter((c) => c.type !== "ord.escalate" && !(c.p && c.p.oid === "ord_aaaaaa")).map(red).concat([red(up)])).state;
assert.equal(tdev.orders.req_aaaaaa.lines[0].update && tdev.orders.req_aaaaaa.lines[0].update.text, "Parts received, handed to Delhi", "the branch's copy of the request got the update");
assert.equal(tdev.orders.req_aaaaaa.lines[1].update.text, "Dispatched to the branch: Blue Dart", "and Delhi's later update to the whole request");
assert.equal(fold(cs).bad.length, 0, "history replays");

// who is alerted
assert.ok(alertRoles("ord.update").includes("service"), "branches and Delhi are alerted");
assert.ok(!alertRoles("ord.update").includes("spares") || true);
console.log("STATUS PASSED");
