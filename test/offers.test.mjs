// Several suppliers for one part, and one PO bought from several suppliers (each purchase and each shipment on its own).
import assert from "node:assert/strict";
import { fill } from "./fill.mjs";
import { emptyState, apply, validate, fold, redactFor } from "../public/core.js";
import * as O from "../public/orders.js";
O.setSpares("Arjun");

let n = 0; const t0 = Date.UTC(2026, 10, 19, 5, 0, 0), DAY = 86400e3;
const cmd = (...a) => fill(cmd0(...a)); const cmd0 = (by, role, type, p, min = 0, branch) => { n++; const at = t0 + min * 60000; return { id: "c" + n, type, p, by, role, at, sat: at, branch: role === "service" ? (branch || "delhi") : null }; };
const line = (lid, number, name, qty) => ({ lid, number, name, qty, stock: 0, machine: "" });
const s = emptyState(), cs = [];
const ok = (c) => { assert.equal(apply(s, c, true), "", c.type + " by " + c.by); cs.push(c); };
const no = (c, re) => assert.match(validate(s, c, true), re, c.type + " by " + c.by + " should be rejected");
const L = (id) => s.orders.ord_aaaaaa.lines.find((l) => l.id === id), o = () => s.orders.ord_aaaaaa;

ok(cmd("delhi", "service", "ord.create", { oid: "ord_aaaaaa", kind: "po", poNo: "P-100", customer: { name: "Acme" }, lines: [line("ln_aaaaaa", "CMP-77", "Compressor", 4), line("ln_bbbbbb", "FM-12", "Fan motor", 2), line("ln_cccccc", "BT-5", "Belt", 10)] }));
// Arjun asks several suppliers at once
no(cmd("arjun", "spares", "ord.sourcing", { oid: "ord_aaaaaa", suppliers: [] }), /supplier you asked/);
ok(cmd("arjun", "spares", "ord.sourcing", { oid: "ord_aaaaaa", suppliers: ["Shenzhen Co", "Taipei Gears", "Moscow Parts", "Texas Supply"] }, 1));
assert.deepEqual(L("ln_aaaaaa").asked, ["Shenzhen Co", "Taipei Gears", "Moscow Parts", "Texas Supply"]); assert.equal(L("ln_aaaaaa").bstatus, "sourcing");
assert.match(o().log.at(-1).text, /^Asked the suppliers for 3 parts/);

// the quote carries every supplier's price; the best one builds the quote
const offers = (...x) => x.map(([supplier, price, cur, note]) => ({ supplier, price, cur, note }));
no(cmd("arjun", "spares", "ord.quote", { oid: "ord_aaaaaa", quotes: [{ lid: "ln_aaaaaa", offers: [], quote: 20, quoteCur: "USD" }] }), /1 to 12/);
no(cmd("arjun", "spares", "ord.quote", { oid: "ord_aaaaaa", quotes: [{ lid: "ln_aaaaaa", offers: offers(["", 100, "RMB"]), quote: 20 }] }), /needs the supplier/);
no(cmd("arjun", "spares", "ord.quote", { oid: "ord_aaaaaa", quotes: [{ lid: "ln_aaaaaa", offers: offers(["A", 0, "RMB"]), quote: 20 }] }), /needs a price/);
no(cmd("arjun", "spares", "ord.quote", { oid: "ord_aaaaaa", quotes: [{ lid: "ln_aaaaaa", offers: offers(["A", 5, "9"]), quote: 20 }] }), /currency/);
no(cmd("arjun", "spares", "ord.quote", { oid: "ord_aaaaaa", quotes: [{ lid: "ln_aaaaaa", offers: offers(["A", 5, "RMB"]), best: 3, quote: 20 }] }), /best offer/);
no(cmd("arjun", "spares", "ord.quote", { oid: "ord_aaaaaa", quotes: [{ lid: "ln_aaaaaa", offers: offers(["A", 5, "RMB"]), quote: 0 }] }), /quote price/);
ok(cmd("arjun", "spares", "ord.quote", { oid: "ord_aaaaaa", quotes: [
  { lid: "ln_aaaaaa", offers: offers(["Shenzhen Co", 1200, "RMB", "3 weeks"], ["Taipei Gears", 190, "USD"], ["Moscow Parts", 9000, "RUB"], ["Texas Supply", 210, "USD"]), best: 1, quote: 230, quoteCur: "USD" },
  { lid: "ln_bbbbbb", offers: offers(["Shenzhen Co", 800, "RMB"], ["Delhi Local", 9500, "INR"]), best: 0, quote: 1400, quoteCur: "INR" },
  { lid: "ln_cccccc", offers: offers(["Taipei Gears", 30, "USD"]), quote: 3000, quoteCur: "INR" }] }, 2));
assert.equal(L("ln_aaaaaa").offers.length, 4); assert.equal(L("ln_aaaaaa").best, 1);
assert.deepEqual([L("ln_aaaaaa").supplier, L("ln_aaaaaa").supply, L("ln_aaaaaa").supplyCur], ["Taipei Gears", 190, "USD"], "the best offer is the supplier of the quote");
assert.deepEqual([L("ln_aaaaaa").quote, L("ln_aaaaaa").quoteCur], [230, "USD"], "the quote is Arjun's own number, never converted");
assert.deepEqual([L("ln_bbbbbb").supplier, L("ln_bbbbbb").supplyCur], ["Shenzhen Co", "RMB"]);
// every offer, not only the best, is in the price list, each in its own currency
const rows = O.priceRows(s).filter((r) => r.number === "CMP-77");
assert.deepEqual(rows.map((r) => r.supplier + " " + r.cur + " " + r.price).sort(), ["Moscow Parts RUB 9000", "Shenzhen Co RMB 1200", "Taipei Gears USD 190", "Texas Supply USD 210"]);
assert.equal(O.priceMap(s).filter((r) => r.supplier === "Shenzhen Co").length, 2, "one line per part for the same supplier");
// nobody but Arjun receives the offers, the suppliers asked or the best one
for (const role of ["service"]) {
  const wire = JSON.stringify(cs.map((c) => redactFor(c, role)));
  assert.ok(!/Shenzhen|Taipei|Moscow|Texas|3 weeks|Delhi Local|1200|9000|190|offers|suppliers/.test(wire), role + " never receives any supplier information: " + (wire.match(/Shenzhen|Taipei|Moscow|Texas|offers|suppliers/) || ""));
  const f = fold(cs.map((c) => redactFor(c, role))); assert.equal(f.bad.length, 0, role + " can replay what it was sent");
  assert.deepEqual([f.state.orders.ord_aaaaaa.lines[0].quote, f.state.orders.ord_aaaaaa.lines[0].quoteCur], [230, "USD"]);
}
assert.equal(fold(cs).bad.length, 0);
// a new quote replaces the offers
ok(cmd("arjun", "spares", "ord.quote", { oid: "ord_aaaaaa", quotes: [{ lid: "ln_cccccc", offers: offers(["Taipei Gears", 28, "USD"], ["Moscow Parts", 2500, "RUB"]), best: 0, quote: 2900, quoteCur: "INR" }] }, 3));
assert.equal(L("ln_cccccc").offers.length, 2); assert.equal(L("ln_cccccc").supply, 28);

// Delhi approves; one PO, three suppliers: each purchase and shipment is separate
ok(cmd("delhi", "service", "ord.approve", { oid: "ord_aaaaaa" }, 4));
no(cmd("arjun", "spares", "ord.purchase", { oid: "ord_aaaaaa", lids: [], purchaseNo: "T-1", arriveAt: "Delhi", expected: t0 + 5 * DAY }), /Pick the parts/);
no(cmd("arjun", "spares", "ord.purchase", { oid: "ord_aaaaaa", lids: ["ln_zzzzzz"], purchaseNo: "T-1", arriveAt: "Delhi", expected: t0 + 5 * DAY }), /Pick the parts/);
ok(cmd("arjun", "spares", "ord.purchase", { oid: "ord_aaaaaa", lids: ["ln_aaaaaa", "ln_cccccc"], purchaseNo: "TAIPEI-1", arriveAt: "Chennai", expected: t0 + 5 * DAY, note: "by sea" }, 5));
assert.deepEqual(o().lines.map((l) => l.bstatus), ["purchased", "approved", "purchased"], "only the Taipei parts were bought; the fan motor still waits");
assert.equal(O.orderStage(o()).kind, "buy", "Arjun still has a purchase to make");
ok(cmd("arjun", "spares", "ord.purchase", { oid: "ord_aaaaaa", lids: ["ln_bbbbbb"], purchaseNo: "SHENZHEN-1", arriveAt: "Delhi", expected: t0 + 9 * DAY }, 6));
assert.deepEqual(o().lines.map((l) => l.purchaseNo), ["TAIPEI-1", "SHENZHEN-1", "TAIPEI-1"]); assert.deepEqual(o().lines.map((l) => l.arriveAt), ["Chennai", "Delhi", "Chennai"]);
// shipments arrive one at a time, and only the arrived one can be supplied
no(cmd("arjun", "spares", "ord.arrived", { oid: "ord_aaaaaa", lids: ["ln_bbbbbb", "ln_zzzzzz"] }), /Pick the parts that arrived/);
ok(cmd("arjun", "spares", "ord.arrived", { oid: "ord_aaaaaa", lids: ["ln_aaaaaa", "ln_cccccc"], note: "Taipei box" }, 7));
assert.deepEqual(o().lines.map((l) => !!l.arrivedAt), [true, false, true]);
no(cmd("delhi", "service", "ord.arrived", { oid: "ord_aaaaaa", lids: ["ln_bbbbbb"] }), /Only Spares/);
no(cmd("arjun", "spares", "ord.arrived", { oid: "ord_aaaaaa", lids: ["ln_aaaaaa"] }), /Pick the parts that arrived/);
no(cmd("delhi", "service", "ord.supply", { oid: "ord_aaaaaa", lid: "ln_bbbbbb", qty: 1, src: "bought" }), /shipment has not arrived/);
ok(cmd("delhi", "service", "ord.supply", { oid: "ord_aaaaaa", lid: "ln_aaaaaa", qty: 4, src: "bought" }, 8));
assert.equal(O.orderStage(o()).label, "Shipment arrived: Delhi to supply");
ok(cmd("arjun", "spares", "ord.arrived", { oid: "ord_aaaaaa" }, 9));                       // no lids: whatever is still on its way (legacy way)
assert.ok(o().lines.every((l) => l.arrivedAt));
ok(cmd("delhi", "service", "ord.supply", { oid: "ord_aaaaaa", lid: "ln_bbbbbb", qty: 2, src: "bought" }, 10));
ok(cmd("delhi", "service", "ord.supply", { oid: "ord_aaaaaa", lid: "ln_cccccc", qty: 10, src: "bought" }, 10));
assert.equal(O.orderStage(o()).kind, "done");
assert.equal(fold(cs).bad.length, 0, "the whole history replays");
// the old way (no lids) still buys everything approved in one go
{
  const t = emptyState(), cc = [];
  const go = (c) => { assert.equal(apply(t, c, true), "", c.type); cc.push(c); };
  go(cmd("delhi", "service", "ord.create", { oid: "ord_bbbbbb", kind: "stock", lines: [line("ln_aaaaaa", "A", "Belt", 2), line("ln_bbbbbb", "B", "Gear", 1)] }));
  go(cmd("arjun", "spares", "ord.sourcing", { oid: "ord_bbbbbb", supplier: "Single Co" }));          // one supplier, the old payload
  go(cmd("arjun", "spares", "ord.quote", { oid: "ord_bbbbbb", quotes: [{ lid: "ln_aaaaaa", supplier: "Single Co", supply: 10, quote: 12 }, { lid: "ln_bbbbbb", supplier: "Single Co", supply: 20, quote: 25 }] }));
  go(cmd("delhi", "service", "ord.approve", { oid: "ord_bbbbbb" }));
  go(cmd("arjun", "spares", "ord.purchase", { oid: "ord_bbbbbb", purchaseNo: "ONE", arriveAt: "Delhi", expected: t0 + DAY }));
  assert.ok(t.orders.ord_bbbbbb.lines.every((l) => l.bstatus === "purchased" && l.purchaseNo === "ONE"));
  assert.equal(t.orders.ord_bbbbbb.lines[0].supplier, "Single Co");
}
console.log("OFFERS PASSED");
