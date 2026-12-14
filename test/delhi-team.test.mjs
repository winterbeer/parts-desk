// Delhi has two people. Screens say "Delhi" until one of them acts, then they name the person who last did.
import assert from "node:assert/strict";
import { fill } from "./fill.mjs";
import { emptyState, apply, fold } from "../public/core.js";
import * as O from "../public/orders.js";
O.setSpares("Arjun");
O.setDelhi((id) => ({ nikhil: "Nikhil", vivek: "Vivek" }[id] || ""));
let n = 0; const t0 = Date.UTC(2026, 10, 21, 5, 0, 0);
const cmd = (...a) => fill(cmd0(...a)); const cmd0 = (by, role, type, p, min = 0, branch) => { n++; const at = t0 + min * 60000; return { id: "c" + n, type, p, by, role, at, sat: at, branch: role === "service" ? (branch || "delhi") : null }; };
const s = emptyState(), cs = [];
const ok = (c) => { assert.equal(apply(s, c, true), "", c.type + " by " + c.by); cs.push(c); };
const ln = (lid, no, q) => ({ lid, number: no, name: "Part " + no, qty: q, stock: 0, machine: "" });

// a branch request: nobody at Delhi has acted, so it says Delhi; after Vivek answers it names Vivek
ok(cmd("tirupur", "service", "ord.create", { oid: "req_aaaaaa", kind: "po", poNo: "T1", customer: { name: "Sunil" }, lines: [ln("ln_aaaaaa", "N-1", 4)] }, 0, "tirupur"));
const R = () => s.orders.req_aaaaaa, label = () => O.orderStage(R(), null, s).label;
assert.equal(label(), "Waiting for Delhi to answer");
assert.equal(O.orderSummary(R()).progress, "Waiting for Delhi");
ok(cmd("vivek", "service", "ord.answer", { oid: "req_aaaaaa", cur: "INR", lines: [{ lid: "ln_aaaaaa", avail: 4, later: 0, price: 10 }] }, 1));
ok(cmd("tirupur", "service", "ord.accept", { oid: "req_aaaaaa" }, 2, "tirupur"));
assert.equal(label(), "Accepted: Vivek to dispatch");
assert.equal(O.lineProgress(R(), R().lines[0], s).who, "Vivek");
ok(cmd("nikhil", "service", "ord.supply", { oid: "req_aaaaaa", lid: "ln_aaaaaa", qty: 2, src: "stock" }, 3));
assert.equal(label(), "Accepted: Nikhil to dispatch", "the last person to act is named");
// the branch's own actions never count as Delhi
assert.equal(O.DLN({ log: [{ by: "tirupur", role: "service" }] }, s), "Delhi");

// Delhi's own order for Arjun: raised by Nikhil, so it names him; Vivek approving moves it to Vivek
ok(cmd("nikhil", "service", "ord.create", { oid: "ord_bbbbbb", kind: "po", poNo: "P1", customer: { name: "Acme" }, lines: [ln("ln_aaaaaa", "X-1", 2)] }, 10));
ok(cmd("arjun", "spares", "ord.sourcing", { oid: "ord_bbbbbb", suppliers: ["S"] }, 11));
ok(cmd("arjun", "spares", "ord.quote", { oid: "ord_bbbbbb", quotes: [{ lid: "ln_aaaaaa", offers: [{ supplier: "S", price: 5, cur: "USD" }], best: 0, quote: 500, quoteCur: "INR" }] }, 12));
assert.equal(O.orderStage(s.orders.ord_bbbbbb, null, s).label, "Quote ready: Nikhil to approve");
ok(cmd("vivek", "service", "ord.approve", { oid: "ord_bbbbbb" }, 13));
assert.match(s.orders.ord_bbbbbb.log.at(-1).text, /^Delhi approved/);
ok(cmd("arjun", "spares", "ord.purchase", { oid: "ord_bbbbbb", purchaseNo: "B1", arriveAt: "Delhi", expected: t0 + 5 * 86400e3 }, 14));
ok(cmd("arjun", "spares", "ord.arrived", { oid: "ord_bbbbbb" }, 15));
assert.equal(O.orderStage(s.orders.ord_bbbbbb, null, s).label, "Shipment arrived: Vivek to supply");
assert.equal(fold(cs).bad.length, 0);

// with no names known (the server, old devices) everything still says Delhi
O.setDelhi(null);
assert.equal(O.orderStage(s.orders.ord_bbbbbb, null, s).label, "Shipment arrived: Delhi to supply");
console.log("DELHI-TEAM PASSED");
