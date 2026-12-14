import assert from "node:assert/strict";
import { fill } from "./fill.mjs";
import { fold, apply, validate, emptyState, redactFor, branchOf, alertRoles } from "../public/core.js";
import * as O from "../public/orders.js";
O.setSpares("Arjun"); // the app sets the first-priority Spares name; these tests read the wording with it

let n = 0, t0 = Date.UTC(2026, 10, 20, 5, 0, 0);
// who: "delhi" (Head Office), "arjun" (Spares), "bangalore" (another branch), "manager"
const WHO = {
  delhi: { role: "service", by: "delhi", branch: "delhi" }, arjun: { role: "spares", by: "arjun", branch: null },
  bangalore: { role: "service", by: "bangalore", branch: "bangalore", legacy: true }, manager: { role: "manager", by: "manager", branch: null },
};
const cmd = (...a) => fill(cmd0(...a)); const cmd0 = (who, type, p, minutes = 0, synced = true) => { n++; const at = t0 + minutes * 60000; return Object.assign({ id: "c" + n, type, p, at, sat: synced ? at : null }, WHO[who]); };
const ok = (s, c) => assert.equal(apply(s, c, true), "", c.type); // strict: how the server judges an action from a person
const no = (s, c, re) => { const e = validate(s, c, true); assert.match(e, re, c.type + " should be rejected"); };
const DAY = 86400e3;

const line = (lid, number, name, q, stock = 0, machine = "") => ({ lid, number, name, qty: q, stock, machine });
const newOrder = (oid, lines, extra) => cmd("delhi", "ord.create", Object.assign({ oid, kind: "po", poNo: "KA-4521", customer: { name: "Acme Foods" }, lines }, extra || {}));

// ---- raising an order: 20 parts, 15 from Delhi stock, 5 from Arjun ----
{
  const s = emptyState();
  ok(s, newOrder("ord_aaaaaa", [line("ln_aaaaaa", "CMP-77", "Compressor", 20, 15, "Benky BK-200"), line("ln_bbbbbb", "FM-12", "Fan motor", 2)]));
  const o = s.orders.ord_aaaaaa, sum = O.orderSummary(o);
  assert.equal(o.code, "ORD-AAAAA", "a short code made from the id, since orders have no ticket or claim number");
  assert.equal(sum.total, 22); assert.equal(sum.stock, 15); assert.equal(sum.ask, 7);
  assert.equal(sum.text, "22 parts · 15 from Delhi stock · 7 requested from Arjun");
  assert.equal(o.lines[0].ask, 5); assert.equal(o.lines[0].bstatus, "asked");
  assert.equal(O.orderStage(o).label, "Waiting for Arjun to ask the supplier");
  assert.equal(branchOf(s, cmd("delhi", "ord.create", {})), "delhi", "orders belong to Delhi's branch");
  assert.equal(branchOf(s, cmd("arjun", "pl.add", {})), null, "the price list belongs to no branch");
}

// ---- who may raise, and what a good order looks like ----
{
  const s = emptyState(), L = [line("ln_aaaaaa", "A-1", "Part", 2)];
  no(s, cmd("arjun", "ord.create", { oid: "ord_bbbbbb", kind: "po", poNo: "P1", customer: { name: "X" }, lines: L }), /Delhi/);
  no(s, cmd("manager", "ord.create", { oid: "ord_bbbbbb", kind: "po", poNo: "P1", customer: { name: "X" }, lines: L }), /Delhi/);
  no(s, newOrder("ord_bbbbbb", L, { poNo: "" }), /PO number/);
  no(s, newOrder("ord_bbbbbb", L, { customer: {} }), /customer name/);
  no(s, newOrder("ord_bbbbbb", L, { kind: "other" }), /PO or Stock/);
  no(s, newOrder("ord_bbbbbb", []), /at least one/);
  no(s, newOrder("ord_bbbbbb", [line("ln_aaaaaa", "", "", 1)]), /number or a part name/);
  no(s, newOrder("ord_bbbbbb", [line("ln_aaaaaa", "A", "B", 0)]), /quantity/);
  no(s, newOrder("ord_bbbbbb", [line("ln_aaaaaa", "A", "B", 1.5)]), /quantity/);
  no(s, newOrder("ord_bbbbbb", [line("ln_aaaaaa", "A", "B", 3, 4)]), /Delhi stock cannot be more/);
  no(s, newOrder("ord_bbbbbb", [line("ln_aaaaaa", "A", "B", 3, 3)]), /nothing to ask Arjun/);
  no(s, newOrder("ord_bbbbbb", [line("ln_aaaaaa", "A", "B", 1), line("ln_aaaaaa", "C", "D", 1)]), /Invalid part id/);
  no(s, newOrder("bad id", L), /Invalid order id/);
  no(s, newOrder("ord_bbbbbb", Array.from({ length: 31 }, (_, i) => line("ln_" + String(i).padStart(6, "0"), "A" + i, "B", 1))), /At most 30/);
  // a stock order needs no PO number and no customer; the PO number is dropped
  ok(s, cmd("delhi", "ord.create", { oid: "ord_stockaa", kind: "stock", poNo: "ignored", lines: L }));
  assert.equal(s.orders.ord_stockaa.poNo, ""); assert.equal(s.orders.ord_stockaa.kind, "stock");
  no(s, cmd("delhi", "ord.create", { oid: "ord_stockaa", kind: "stock", lines: L }), /Duplicate/);
  // a part number alone, or a name alone, is enough (people do not always know both)
  ok(s, cmd("delhi", "ord.create", { oid: "ord_stockbb", kind: "stock", lines: [line("ln_aaaaaa", "", "Some gasket", 1), line("ln_bbbbbb", "ZZ-9", "", 1)] }));
}

// ---- the full path: quote -> approve -> purchase -> supply, with partial quantities ----
const SECRET_SUP = "ZetaSupplyCo", SECRET_PRICE = 7391.27;
function fullPath() {
  const s = emptyState(), cs = [];
  const go = (c) => { ok(s, c); cs.push(c); };
  go(newOrder("ord_cccccc", [line("ln_aaaaaa", "CMP-77", "Compressor", 20, 15), line("ln_bbbbbb", "FM-12", "Fan motor", 2)]));
  // Delhi has the first 15 compressors: supply them straight away
  go(cmd("delhi", "ord.supply", { oid: "ord_cccccc", lid: "ln_aaaaaa", qty: 10, src: "stock" }, 5));
  go(cmd("delhi", "ord.supply", { oid: "ord_cccccc", lid: "ln_aaaaaa", qty: 5, src: "stock", note: "courier A" }, 6));
  // Arjun first asks the supplier (the quote cannot be sent before), then quotes: the supply price and supplier are his, the quote price is what Delhi sees
  no(s, cmd("arjun", "ord.quote", { oid: "ord_cccccc", quotes: [{ lid: "ln_aaaaaa", supplier: SECRET_SUP, supply: 1, quote: 2 }] }), /Ask the supplier first/);
  no(s, cmd("arjun", "ord.sourcing", { oid: "ord_cccccc", supplier: "" }), /supplier/i);
  no(s, cmd("delhi", "ord.sourcing", { oid: "ord_cccccc", supplier: SECRET_SUP }), /Only Spares/);
  go(cmd("arjun", "ord.sourcing", { oid: "ord_cccccc", supplier: SECRET_SUP }, 20));
  assert.equal(s.orders.ord_cccccc.lines[0].bstatus, "sourcing"); assert.equal(O.orderStage(s.orders.ord_cccccc).label, "With the supplier: Arjun to quote");
  no(s, cmd("arjun", "ord.sourcing", { oid: "ord_cccccc", supplier: SECRET_SUP }), /not waiting to be asked|Part not found/);
  go(cmd("arjun", "ord.quote", { oid: "ord_cccccc", quotes: [
    { lid: "ln_aaaaaa", supplier: SECRET_SUP, supply: SECRET_PRICE, quote: 4000 }, { lid: "ln_bbbbbb", supplier: SECRET_SUP, supply: 900, quote: 1100 }] }, 30));
  return { s, cs, go };
}
{
  const { s, go } = fullPath(), o = () => s.orders.ord_cccccc;
  assert.equal(O.orderStage(o()).kind, "quote");
  assert.equal(o().lines[0].quote, 4000); assert.equal(o().lines[0].supply, SECRET_PRICE);
  no(s, cmd("arjun", "ord.approve", { oid: "ord_cccccc" }), /Only the Delhi/);
  no(s, cmd("bangalore", "ord.approve", { oid: "ord_cccccc" }), /Only the Delhi/);
  no(s, cmd("arjun", "ord.purchase", { oid: "ord_cccccc", purchaseNo: "PO-1", arriveAt: "Chennai", expected: t0 + 5 * DAY }), /Nothing approved/);
  // Delhi can accept, not accept, or cancel: there is no way to send it back for a better price
  go(cmd("delhi", "ord.approve", { oid: "ord_cccccc" }, 60));
  assert.equal(O.orderStage(o()).kind, "buy");
  no(s, cmd("delhi", "ord.supply", { oid: "ord_cccccc", lid: "ln_aaaaaa", qty: 1, src: "bought" }), /not purchased/);
  no(s, cmd("arjun", "ord.quote", { oid: "ord_cccccc", quotes: [{ lid: "ln_aaaaaa", supplier: "X", supply: 1, quote: 1 }] }), /Approved: Arjun to purchase/);
  // Arjun buys: purchase details, arrival port and a tentative date
  no(s, cmd("arjun", "ord.purchase", { oid: "ord_cccccc", purchaseNo: "", arriveAt: "Chennai", expected: t0 + 5 * DAY }), /purchase number/);
  no(s, cmd("arjun", "ord.purchase", { oid: "ord_cccccc", purchaseNo: "P-1", arriveAt: "", expected: t0 + 5 * DAY }), /where it arrives/);
  no(s, cmd("arjun", "ord.purchase", { oid: "ord_cccccc", purchaseNo: "P-1", arriveAt: "Chennai", expected: "soon" }), /expected date/);
  no(s, cmd("delhi", "ord.purchase", { oid: "ord_cccccc", purchaseNo: "P-1", arriveAt: "Chennai", expected: t0 + 5 * DAY }), /Only Spares/);
  go(cmd("arjun", "ord.purchase", { oid: "ord_cccccc", purchaseNo: "P-1", arriveAt: "Chennai", expected: t0 + 5 * DAY, note: "by sea" }, 70));
  assert.match(O.orderStage(o(), (ms) => new Date(ms).toISOString().slice(5, 10)).label, /^Purchased · arriving Chennai by 11-2\d$/);
  // the date moves: Arjun sends the details again and they update
  go(cmd("arjun", "ord.purchase", { oid: "ord_cccccc", purchaseNo: "P-1", arriveAt: "Delhi", expected: t0 + 9 * DAY }, 80));
  assert.equal(o().lines[0].arriveAt, "Delhi"); assert.equal(o().lines[0].expected, t0 + 9 * DAY);
  // nobody can supply the bought parts until Arjun says the shipment arrived
  no(s, cmd("delhi", "ord.supply", { oid: "ord_cccccc", lid: "ln_aaaaaa", qty: 1, src: "bought" }), /shipment has not arrived/);
  no(s, cmd("delhi", "ord.arrived", { oid: "ord_cccccc" }), /Only Spares/);
  go(cmd("arjun", "ord.arrived", { oid: "ord_cccccc", note: "all boxes" }, 85));
  assert.ok(o().lines[0].arrivedAt && o().lines[1].arrivedAt); assert.equal(O.orderStage(o()).label, "Shipment arrived: Delhi to supply");
  no(s, cmd("arjun", "ord.arrived", { oid: "ord_cccccc" }), /no shipment waiting/);
  // supply the bought parts: partial first, never more than was bought
  no(s, cmd("delhi", "ord.supply", { oid: "ord_cccccc", lid: "ln_aaaaaa", qty: 6, src: "bought" }), /Only 5 bought/);
  no(s, cmd("delhi", "ord.supply", { oid: "ord_cccccc", lid: "ln_aaaaaa", qty: 1, src: "stock" }), /Only 0 left/);
  no(s, cmd("delhi", "ord.supply", { oid: "ord_cccccc", lid: "ln_aaaaaa", qty: 0, src: "bought" }), /quantity/);
  no(s, cmd("delhi", "ord.supply", { oid: "ord_cccccc", lid: "ln_aaaaaa", qty: 1, src: "elsewhere" }), /where the parts/);
  go(cmd("delhi", "ord.supply", { oid: "ord_cccccc", lid: "ln_aaaaaa", qty: 3, src: "bought" }, 90));
  let sum = O.orderSummary(o());
  assert.equal(sum.supplied, 18); assert.equal(sum.waiting, 4); // 20 compressors + 2 fan motors: 15 + 3 supplied; 2 + 2 still with Arjun
  assert.equal(sum.progress, "18 of 22 supplied");
  go(cmd("delhi", "ord.supply", { oid: "ord_cccccc", lid: "ln_aaaaaa", qty: 2, src: "bought" }, 91));
  go(cmd("delhi", "ord.supply", { oid: "ord_cccccc", lid: "ln_bbbbbb", qty: 2, src: "bought" }, 92));
  assert.equal(O.orderStage(o()).kind, "done");
  assert.equal(O.orderSummary(o()).progress, "22 of 22 supplied");
  no(s, cmd("delhi", "ord.cancel", { oid: "ord_cccccc" }), /already supplied/);
  assert.ok(o().log.length >= 9, "every step is in the timeline");
}

// ---- cancelling ----
{
  const s = emptyState();
  ok(s, newOrder("ord_dddddd", [line("ln_aaaaaa", "A-1", "Belt", 4), line("ln_bbbbbb", "B-1", "Valve", 4, 1)]));
  no(s, cmd("arjun", "ord.cancel", { oid: "ord_dddddd" }), /Only Delhi/);
  no(s, cmd("delhi", "ord.cancel", { oid: "ord_dddddd", lid: "ln_zzzzzz" }), /not found/);
  ok(s, cmd("delhi", "ord.cancel", { oid: "ord_dddddd", lid: "ln_aaaaaa" }));
  no(s, cmd("delhi", "ord.cancel", { oid: "ord_dddddd", lid: "ln_aaaaaa" }), /already cancelled/);
  assert.equal(O.orderSummary(s.orders.ord_dddddd).total, 4, "a cancelled part drops out of the totals");
  no(s, cmd("arjun", "ord.quote", { oid: "ord_dddddd", quotes: [{ lid: "ln_aaaaaa", supplier: "S", supply: 1, quote: 1 }] }), /cancelled|Nothing was asked/);
  ok(s, cmd("delhi", "ord.supply", { oid: "ord_dddddd", lid: "ln_bbbbbb", qty: 1, src: "stock" }));
  no(s, cmd("delhi", "ord.cancel", { oid: "ord_dddddd" }), /already supplied/); // part of it already went out
  // once Arjun has purchased, it cannot be cancelled
  ok(s, cmd("arjun", "ord.sourcing", { oid: "ord_dddddd", supplier: "S" }));
  ok(s, cmd("arjun", "ord.quote", { oid: "ord_dddddd", quotes: [{ lid: "ln_bbbbbb", supplier: "S", supply: 10, quote: 12 }] }));
  ok(s, cmd("delhi", "ord.approve", { oid: "ord_dddddd" }));
  ok(s, cmd("arjun", "ord.purchase", { oid: "ord_dddddd", purchaseNo: "P-9", arriveAt: "Bangalore", expected: t0 + DAY }));
  no(s, cmd("delhi", "ord.cancel", { oid: "ord_dddddd", lid: "ln_bbbbbb" }), /already supplied|already purchased/);
  // a fully cancelled order reads as cancelled
  const s2 = emptyState();
  ok(s2, newOrder("ord_eeeeee", [line("ln_aaaaaa", "A-1", "Belt", 4)]));
  ok(s2, cmd("delhi", "ord.cancel", { oid: "ord_eeeeee" }));
  assert.equal(O.orderStage(s2.orders.ord_eeeeee).kind, "cancelled");
}

// ---- Arjun's price list: fills itself from quotes, adds by hand, searches ----
{
  const { s } = fullPath();
  assert.equal(s.prices.length, 2, "both quoted lines are in the list");
  const row = O.priceRows(s).find((r) => r.number === "CMP-77");
  assert.deepEqual([row.supplier, row.qty, row.price], [SECRET_SUP, 5, SECRET_PRICE]);
  // the same price typed again (other capitals, "cmp 77" for "CMP-77") changes nothing, and keeps the date the supplier first quoted it; a different price is a new row
  ok(s, cmd("arjun", "pl.add", { supplier: "zetasupplyco", number: "cmp 77", name: "Compressor", qty: 5, price: SECRET_PRICE }, 500));
  assert.equal(s.prices.length, 2);
  assert.equal(O.priceRows(s).find((r) => r.number === "CMP-77").at, t0 + 30 * 60000, "a price keeps the date it was quoted: it does not look newer because it was used again");
  ok(s, cmd("arjun", "pl.add", { supplier: SECRET_SUP, number: "CMP-77", name: "Compressor", qty: 5, price: 2999 }, 600));
  assert.equal(s.prices.length, 3, "a new price for the same part is kept as history");
}
{
  const s = emptyState();
  ok(s, cmd("arjun", "pl.add", { supplier: "Acme", number: "CMP-77", name: "Compressor 2HP", qty: 5, price: 4200 }, 0));
  ok(s, cmd("arjun", "pl.add", { supplier: "Acme", number: "CMP-77", name: "Compressor 2HP", qty: 5, price: 4200 }, 60)); // same again
  ok(s, cmd("arjun", "pl.add", { supplier: "Cool Parts", number: "CMP 77", name: "Compressor 2HP", qty: 10, price: 3900 }, 120));
  ok(s, cmd("arjun", "pl.add", { supplier: "Acme", number: "", name: "Door gasket", qty: 1, price: 150.5 }, 180));
  assert.equal(s.prices.length, 3, "an identical price is not added twice");
  assert.equal(s.prices.find((r) => r.supplier === "Acme" && r.number).seen, 2);
  assert.equal(O.searchPrices(s, "cmd77").length, 0, "no such part");
  assert.equal(O.searchPrices(s, "cmp77").length, 2, "part number matches ignoring dashes and spaces");
  assert.equal(O.searchPrices(s, "CMP-77").length, 2);
  assert.equal(O.searchPrices(s, "gasket")[0].supplier, "Acme", "search by part name");
  assert.equal(O.searchPrices(s, "cool compressor").length, 1, "every word must match");
  assert.equal(O.searchPrices(s, "").length, 3);
  const last = O.lastPrices(s, { number: "cmp 77", name: "" }, 3);
  assert.deepEqual(last.map((r) => r.supplier), ["Cool Parts", "Acme"], "newest first, one per supplier");
  assert.equal(O.lastPrices(s, { number: "", name: "door GASKET" }, 3)[0].price, 150.5, "no part number: matched by name");
  assert.equal(O.lastPrices(s, { number: "NOPE-1", name: "" }, 3).length, 0);
  no(s, cmd("arjun", "pl.add", { supplier: "", number: "A", qty: 1, price: 1 }), /supplier/);
  no(s, cmd("arjun", "pl.add", { supplier: "A", number: "", name: "", qty: 1, price: 1 }), /part number or a part name/);
  no(s, cmd("arjun", "pl.add", { supplier: "A", number: "A", qty: 0, price: 1 }), /quantity/);
  no(s, cmd("arjun", "pl.add", { supplier: "A", number: "A", qty: 1, price: "4,200" }), /price/);
  no(s, cmd("arjun", "pl.add", { supplier: "A", number: "A", qty: 1, price: -5 }), /price/);
  no(s, cmd("delhi", "pl.add", { supplier: "A", number: "A", qty: 1, price: 1 }), /Only Spares/);
  no(s, cmd("manager", "pl.add", { supplier: "A", number: "A", qty: 1, price: 1 }), /Only Spares/);
}

// ---- searching orders ----
{
  const s = emptyState();
  ok(s, newOrder("ord_ffffff", [line("ln_aaaaaa", "CMP-77", "Compressor", 2, 0, "Benky BK-200")], { poNo: "KA-9001", customer: { name: "Zed Foods", company: "Zed Pvt" } }));
  ok(s, cmd("delhi", "ord.create", { oid: "ord_gggggg", kind: "stock", lines: [line("ln_aaaaaa", "BELT-1", "Belt", 5)] }));
  assert.equal(O.searchOrders(s, "ka-9001").length, 1, "by PO number");
  assert.equal(O.searchOrders(s, "zed").length, 1, "by customer");
  assert.equal(O.searchOrders(s, "cmp77").length, 1, "by part number, ignoring dashes");
  assert.equal(O.searchOrders(s, "belt").length, 1, "by part name");
  assert.equal(O.searchOrders(s, "bk-200").length, 1, "by machine");
  assert.equal(O.searchOrders(s, "").length, 2);
  assert.equal(O.searchOrders(s, "nothing like this").length, 0);
  assert.equal(O.attention(s, WHO.arjun), 2, "Arjun has two orders waiting for a price");
  assert.equal(O.attention(s, WHO.delhi), 0);
  assert.equal(O.attention(s, WHO.manager), 0);
  const sug = O.suggestions(s);
  assert.ok(sug.numbers.includes("CMP-77") && sug.machines.includes("Benky BK-200") && sug.names.includes("Belt"));
}

// ---- Delhi does not accept the quote: the parts are closed, nobody can ask for a new price ----
{
  const s = emptyState();
  ok(s, newOrder("ord_ffffff", [line("ln_aaaaaa", "A-1", "Belt", 4)]));
  ok(s, cmd("arjun", "ord.sourcing", { oid: "ord_ffffff", supplier: "S" }));
  ok(s, cmd("arjun", "ord.quote", { oid: "ord_ffffff", quotes: [{ lid: "ln_aaaaaa", supplier: "S", supply: 10, quote: 12 }] }));
  ok(s, cmd("delhi", "ord.reject", { oid: "ord_ffffff", reason: "too high" }));
  const l = s.orders.ord_ffffff.lines[0];
  assert.equal(l.bstatus, "declined"); assert.equal(l.cancelled, true); assert.equal(l.rejectReason, "too high");
  assert.equal(O.orderStage(s.orders.ord_ffffff).label, "Cancelled");
  no(s, cmd("arjun", "ord.quote", { oid: "ord_ffffff", quotes: [{ lid: "ln_aaaaaa", supplier: "S", supply: 10, quote: 9 }] }), /cancelled|Nothing was asked/);
  no(s, cmd("delhi", "ord.approve", { oid: "ord_ffffff" }), /no quote waiting/);
  assert.equal(O.attention(s, { role: "spares" }), 0, "Arjun has nothing left to do on it");
}

// ---- privacy: only Arjun may ever receive a supplier name or a supply price ----
{
  const { cs } = fullPath();
  cs.push(cmd("arjun", "pl.add", { supplier: SECRET_SUP, number: "X-1", name: "Thing", qty: 1, price: SECRET_PRICE }, 100));
  cs.push(cmd("delhi", "ord.approve", { oid: "ord_cccccc" }, 60));
  cs.push(cmd("arjun", "ord.purchase", { oid: "ord_cccccc", purchaseNo: "P-1", arriveAt: "Chennai", expected: t0 + 5 * DAY, note: "by sea" }, 70));
  cs.push(cmd("arjun", "ord.arrived", { oid: "ord_cccccc" }, 85));
  cs.push(cmd("delhi", "ord.supply", { oid: "ord_cccccc", lid: "ln_aaaaaa", qty: 5, src: "bought" }, 90));
  const arjunView = fold(cs);
  assert.equal(arjunView.bad.length, 0, "the whole history is accepted in order");

  // what each role is sent
  assert.equal(JSON.stringify(cs.map((c) => redactFor(c, "manager"))), JSON.stringify(cs), "Management (the owner) receives everything, supplier prices included");
  for (const role of ["service"]) {
    const sent = cs.map((c) => redactFor(c, role));
    const wire = JSON.stringify(sent);
    assert.ok(!wire.includes(SECRET_SUP), role + " must never receive the supplier name");
    assert.ok(!wire.includes(String(SECRET_PRICE)) && !wire.includes("7391"), role + " must never receive the supply price");
    assert.ok(!/"supply"/.test(wire), role + " gets no supply field at all");
    assert.equal(redactFor(cs.find((c) => c.type === "pl.add"), role).p.supplier, undefined, "price list rows are emptied");
    // the receiving device still reaches the right state from the stripped copy
    const { state, bad } = fold(sent.filter((c) => !c.type.startsWith("pl.")));
    assert.equal(bad.length, 0, role + " replays the stripped history without errors");
    const o = state.orders.ord_cccccc;
    assert.equal(o.lines[0].quote, 4000, role + " sees the quote price");
    assert.equal(o.lines[0].bstatus, "purchased"); assert.equal(o.lines[0].purchaseNo, "P-1"); assert.equal(o.lines[0].arriveAt, "Chennai");
    assert.equal(o.lines[0].supply, null); assert.equal(o.lines[0].supplier, "");
    assert.equal((state.prices || []).length, 0, role + " has no price list");
    assert.ok(!JSON.stringify(state).includes(SECRET_SUP) && !JSON.stringify(state).includes("7391"), role + " state holds no secrets");
    assert.equal(O.orderSummary(o).supplied, 20, role + " counts agree with Arjun's");
  }
  // Arjun gets everything
  assert.equal(JSON.stringify(cs.map((c) => redactFor(c, "spares"))), JSON.stringify(cs));
  assert.ok(arjunView.state.orders.ord_cccccc.lines[0].supply === SECRET_PRICE, "Arjun's own view keeps his prices");
  assert.ok(arjunView.state.prices.some((r) => r.supplier === SECRET_SUP && r.price === SECRET_PRICE));

  // anything not on the allow-list is dropped, including fields invented later
  const sneaky = redactFor(cmd("arjun", "ord.purchase", { oid: "ord_cccccc", purchaseNo: "P", arriveAt: "Delhi", expected: t0, note: "n", supplierName: "Leak", supply: 1 }), "service");
  assert.deepEqual(Object.keys(sneaky.p).sort(), ["arriveAt", "expected", "note", "oid", "purchaseNo"]);
  assert.deepEqual(redactFor(cmd("arjun", "ord.future_type", { supplier: "Leak" }), "service").p, {});
}

// ---- alerts: whose desk each step lands on ----
{
  assert.deepEqual(alertRoles("ord.create"), ["spares", "service"], "Arjun for Delhi's orders, Delhi for a branch's request");
  assert.deepEqual(alertRoles("ord.quote"), ["service"]);
  assert.deepEqual(alertRoles("ord.purchase"), ["service"]);
  assert.deepEqual(alertRoles("ord.approve"), ["spares"]);
  assert.deepEqual(alertRoles("ord.escalate"), ["spares"]);
  assert.deepEqual(alertRoles("ord.answer"), ["service"]);
  assert.deepEqual(alertRoles("ord.supply"), ["service"], "the branch hears when Delhi dispatches");
  assert.deepEqual(alertRoles("part.delegate"), ["service"], "the branch hears when Arjun hands it a claim");
  assert.deepEqual(alertRoles("part.in_stock"), ["service"], "claim alerts are unchanged");
}

// ---- the claim rules are untouched, and orders never leak into the claim state ----
{
  const s = emptyState();
  ok(s, newOrder("ord_hhhhhh", [line("ln_aaaaaa", "A-1", "Belt", 2)]));
  assert.deepEqual(Object.keys(s.tickets), []); assert.deepEqual(Object.keys(s.parts), []); assert.equal(s.log.length, 0);
  assert.match(validate(s, cmd("delhi", "ord.nope", { oid: "x" })), /Unknown action/);
  assert.match(validate(s, Object.assign(cmd("delhi", "ord.create", null), { p: null })), /Missing details/);
}

console.log("ORDERS PASSED");
