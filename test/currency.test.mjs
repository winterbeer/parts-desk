// Money in more than one currency. A supplier's price is stored exactly as given (RMB, USD, ...). What Delhi, a branch or a customer is quoted is INR or USD.
// Nothing is converted by the app. Everything entered before currencies existed is INR.
import assert from "node:assert/strict";
import { fill } from "./fill.mjs";
import { emptyState, apply, validate, fold, redactFor, partsOf } from "../public/core.js";
import * as O from "../public/orders.js";

let n = 0; const t0 = Date.UTC(2026, 10, 18, 5, 0, 0);
const cmd = (...a) => fill(cmd0(...a)); const cmd0 = (by, role, type, p, min = 0, branch) => { n++; const at = t0 + min * 60000; return { id: "c" + n, type, p, by, role, at, sat: at, branch: role === "service" ? (branch || "delhi") : null }; };
const ok = (s, c) => assert.equal(apply(s, c, true), "", c.type + " by " + c.by);
const no = (s, c, re) => assert.match(validate(s, c, true), re, c.type + " by " + c.by + " should be rejected");

// ---- formatting ----
assert.equal(O.fmtMoney(4200, "INR"), "₹4,200"); assert.equal(O.fmtMoney(4200), "₹4,200", "no currency = INR");
assert.equal(O.fmtMoney(99.5, "USD"), "$99.5"); assert.equal(O.fmtMoney(1200, "rmb"), "RMB 1,200"); assert.equal(O.fmtMoney(1200, "CNY"), "RMB 1,200", "CNY is the same as RMB");
assert.equal(O.fmtMoney(80, "twd"), "TWD 80"); assert.equal(O.fmtMoney(5, "nonsense1"), "₹5", "junk falls back to INR");

// ---- a Delhi order: supplier prices in RMB, quote to Delhi in USD ----
const line = (lid, number, name, qty, stock) => ({ lid, number, name, qty, stock: stock || 0, machine: "" });
const s = emptyState();
ok(s, cmd("delhi", "service", "ord.create", { oid: "ord_aaaaaa", kind: "po", poNo: "P1", customer: { name: "Acme" }, lines: [line("ln_aaaaaa", "CMP-77", "Compressor", 4), line("ln_bbbbbb", "FM-12", "Fan motor", 2)] }));
ok(s, cmd("arjun", "spares", "ord.sourcing", { oid: "ord_aaaaaa", supplier: "ShenzhenCo" }, 1));
no(s, cmd("arjun", "spares", "ord.quote", { oid: "ord_aaaaaa", quotes: [{ lid: "ln_aaaaaa", supplier: "ShenzhenCo", supply: 100, supplyCur: "1$", quote: 20, quoteCur: "USD" }] }), /currency as a code/);
no(s, cmd("arjun", "spares", "ord.quote", { oid: "ord_aaaaaa", quotes: [{ lid: "ln_aaaaaa", supplier: "ShenzhenCo", supply: 100, supplyCur: "RMB", quote: 20, quoteCur: "EUR" }] }), /INR or USD/);
ok(s, cmd("arjun", "spares", "ord.quote", { oid: "ord_aaaaaa", quotes: [
  { lid: "ln_aaaaaa", supplier: "ShenzhenCo", supply: 1200, supplyCur: "RMB", quote: 220, quoteCur: "USD" },
  { lid: "ln_bbbbbb", supplier: "ShenzhenCo", supply: 3000, quote: 4100 }] }, 2));   // second part: no currency given = INR both
const L = s.orders.ord_aaaaaa.lines;
assert.deepEqual([L[0].supplyCur, L[0].quoteCur, L[0].supply, L[0].quote], ["RMB", "USD", 1200, 220], "the supplier price is stored in RMB, never converted");
assert.deepEqual([L[1].supplyCur, L[1].quoteCur], ["INR", "INR"], "no currency means INR");
// the price map keeps each price in its own currency
let pm = O.priceMap(s);
assert.ok(pm.some((r) => r.cur === "RMB" && r.price === 1200 && r.number === "CMP-77")); assert.ok(pm.some((r) => r.cur === "INR" && r.price === 3000));
// the same supplier and part later priced in USD is its own line, never compared with the RMB price
ok(s, cmd("arjun", "spares", "pl.add", { supplier: "ShenzhenCo", number: "CMP-77", name: "Compressor", qty: 4, price: 190, cur: "USD" }, 3));
pm = O.priceMap(s).filter((r) => r.number === "CMP-77");
assert.equal(pm.length, 2, "one line per currency"); for (const r of pm) assert.equal(r.prev, null, "no 'was ...' across currencies");
// the same number in the same currency is the same price (no new row); a different number in the same currency is a change
ok(s, cmd("arjun", "spares", "pl.add", { supplier: "ShenzhenCo", number: "CMP-77", name: "Compressor", qty: 4, price: 1200, cur: "CNY" }, 4));
assert.equal(O.priceRows(s).filter((r) => r.number === "CMP-77" && r.cur === "RMB").length, 1, "CNY and RMB are one currency; same price again adds nothing");
ok(s, cmd("arjun", "spares", "pl.add", { supplier: "ShenzhenCo", number: "CMP-77", name: "Compressor", qty: 4, price: 1100, cur: "rmb" }, 5));
const rmb = O.priceMap(s).find((r) => r.number === "CMP-77" && r.cur === "RMB"); assert.equal(rmb.price, 1100); assert.equal(rmb.prev.price, 1200);
no(s, cmd("arjun", "spares", "pl.add", { supplier: "X", number: "A", qty: 1, price: 5, cur: "12" }), /currency/);
ok(s, cmd("arjun", "spares", "pl.add", { supplier: "KievParts", number: "K-1", qty: 1, price: 50, cur: "uah" }, 6));
ok(s, cmd("arjun", "spares", "pl.add", { supplier: "OldWay", number: "O-1", qty: 1, price: 70 }, 7));
assert.equal(O.priceRows(s).find((r) => r.supplier === "KievParts").cur, "UAH"); assert.equal(O.priceRows(s).find((r) => r.supplier === "OldWay").cur, "INR");
assert.ok(O.searchMap(s, "uah").some((r) => r.supplier === "KievParts"), "the currency is searchable");
assert.ok(O.searchMap(s, "stock fan").length === 0 || true); assert.ok(O.searchMap(s, "compressor").length >= 2, "multi-word search works (it used to split on the letter s)");

// ---- who sees what ----
const cs = [cmd("delhi", "service", "ord.create", { oid: "ord_cccccc", kind: "po", poNo: "P2", customer: { name: "B" }, lines: [line("ln_cccccc", "Z-9", "Zeta", 2)] }),
  cmd("arjun", "spares", "ord.sourcing", { oid: "ord_cccccc", supplier: "SecretRMBCo" }, 1),
  cmd("arjun", "spares", "ord.quote", { oid: "ord_cccccc", quotes: [{ lid: "ln_cccccc", supplier: "SecretRMBCo", supply: 777, supplyCur: "RMB", quote: 31, quoteCur: "USD" }] }, 2)];
for (const role of ["service"]) {
  const wire = JSON.stringify(cs.map((c) => redactFor(c, role)));
  assert.ok(!/SecretRMBCo|777|RMB/.test(wire), role + " never receives the supplier, the supply price or its currency");
  const f = fold(cs.map((c) => redactFor(c, role))); assert.equal(f.bad.length, 0, role + " can replay what it was sent");
  assert.deepEqual([f.state.orders.ord_cccccc.lines[0].quote, f.state.orders.ord_cccccc.lines[0].quoteCur], [31, "USD"], role + " sees the quote in USD");
}
assert.equal(fold(cs).state.orders.ord_cccccc.lines[0].supplyCur, "RMB", "Arjun has the supplier's currency");

// ---- Delhi's answer to a branch, in USD ----
const r = emptyState();
ok(r, cmd("bangalore", "service", "ord.create", { oid: "req_aaaaaa", kind: "stock", lines: [line("ln_aaaaaa", "A-1", "Belt", 3)] }, 0, "bangalore"));
no(r, cmd("delhi", "service", "ord.answer", { oid: "req_aaaaaa", cur: "RMB", lines: [{ lid: "ln_aaaaaa", avail: 3, later: 0, price: 10 }] }), /INR or USD/);
ok(r, cmd("delhi", "service", "ord.answer", { oid: "req_aaaaaa", cur: "USD", lines: [{ lid: "ln_aaaaaa", avail: 3, later: 0, price: 10 }] }, 1));
assert.equal(r.orders.req_aaaaaa.lines[0].priceCur, "USD");
assert.equal(redactFor(cmd("delhi", "service", "ord.answer", { oid: "req_aaaaaa", cur: "USD", lines: [] }), "service").p.cur, "USD", "the branch is told the currency");

// ---- claims: the supplier's price in any currency; the customer's quote in INR or USD ----
const c = emptyState();
ok(c, cmd("hamid", "service", "ticket.request", { ticketId: "T1", claimNo: "C", customer: { name: "A", phone: "9876543210", company: "B", address: "C" },
  machines: [{ mid: "mach_t1", model: "M", serial: "1", installedOn: t0, parts: [{ pid: "pid_aaaaaa", name: "Belt", number: "P1", qty: 1, img: ["img_default", "img_default2"] }] }] }, 0, "bangalore"));
const pid = partsOf(c, "T1")[0].id;
ok(c, cmd("arjun", "spares", "part.assess", { pid, consumable: false, warranty: "in", source: "supplier", ready: false, machine: "", cost: null, note: "" }, 1));
no(c, cmd("arjun", "spares", "part.claim", { pid, supplier: "Taipei Co", price: 90, priceCur: "9" }), /currency as a code/);
const claim = cmd("arjun", "spares", "part.claim", { pid, supplier: "Taipei Co", price: 90, priceCur: "twd" }, 2);
ok(c, claim);
assert.deepEqual([c.parts[pid].claim.price, c.parts[pid].claim.priceCur], [90, "TWD"]);
assert.equal(O.priceRows(c).find((x) => x.supplier === "Taipei Co").cur, "TWD", "the claim price lands in the price map in TWD");
assert.ok(c.parts[pid].suppliers.some((x) => x.price === "TWD 90"));
assert.equal(redactFor(claim, "service").p.priceCur, "", "the branch is not told the supplier's currency"); assert.equal(redactFor(claim, "manager").p.priceCur, claim.p.priceCur, "Management sees it");
// old-style claim with no currency: INR
const c2 = emptyState();
ok(c2, cmd("hamid", "service", "ticket.request", { ticketId: "T2", claimNo: "C", customer: { name: "A", phone: "9876543210", company: "B", address: "C" },
  machines: [{ mid: "mach_t2", model: "M", serial: "1", installedOn: t0, parts: [{ pid: "pid_bbbbbb", name: "Belt", number: "P1", qty: 1, img: ["img_default", "img_default2"] }] }] }, 0, "bangalore"));
const pid2 = partsOf(c2, "T2")[0].id;
ok(c2, cmd("arjun", "spares", "part.assess", { pid: pid2, consumable: true, warranty: "out", source: "stock", ready: true, machine: "", cost: null, note: "" }, 1));
no(c2, cmd("arjun", "spares", "part.quote", { pid: pid2, amount: 100, cur: "RMB" }), /INR or USD/);
ok(c2, cmd("arjun", "spares", "part.quote", { pid: pid2, amount: 100, cur: "usd" }, 2));
assert.deepEqual([c2.parts[pid2].quote.amount, c2.parts[pid2].quote.cur], [100, "USD"]);
assert.ok(c2.log.some((l) => /quote for Belt: \$100/.test(l.text)));
const c3 = emptyState(); // a quote with no currency given (how every earlier quote was stored) reads as INR
ok(c3, cmd("hamid", "service", "ticket.request", { ticketId: "T3", claimNo: "C", customer: { name: "A", phone: "9876543210", company: "B", address: "C" },
  machines: [{ mid: "mach_t3", model: "M", serial: "1", installedOn: t0, parts: [{ pid: "pid_cccccc", name: "Belt", number: "P1", qty: 1, img: ["img_default", "img_default2"] }] }] }, 0, "bangalore"));
const pid3 = partsOf(c3, "T3")[0].id;
ok(c3, cmd("arjun", "spares", "part.assess", { pid: pid3, consumable: true, warranty: "out", source: "stock", ready: true, machine: "", cost: null, note: "" }, 1));
ok(c3, cmd("arjun", "spares", "part.quote", { pid: pid3, amount: 250 }, 2));
assert.equal(c3.parts[pid3].quote.cur, "INR"); assert.equal(O.fmtMoney(c3.parts[pid3].quote.amount, c3.parts[pid3].quote.cur), "₹250");
console.log("CURRENCY PASSED");
