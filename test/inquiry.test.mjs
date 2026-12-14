// Inquiry (price only) versus order (Arjun must buy), and converting an inquiry into an order without refilling anything.
import assert from "node:assert/strict";
import { fill } from "./fill.mjs";
import { emptyState, apply, validate, fold, redactFor, alertRoles } from "../public/core.js";
import * as O from "../public/orders.js";
O.setSpares("Arjun");

let n = 0; const t0 = Date.UTC(2026, 10, 19, 5, 0, 0);
const cmd = (...a) => fill(cmd0(...a)); const cmd0 = (by, role, type, p, min = 0, branch) => { n++; const at = t0 + min * 60000; return { id: "c" + n, type, p, by, role, at, sat: at, branch: role === "service" ? (branch || "delhi") : null }; };
const line = (lid, number, name, qty, stock) => ({ lid, number, name, qty, stock: stock || 0, machine: "" });
const mk = () => { const s = emptyState(), cs = []; return { s, cs, ok: (c) => { assert.equal(apply(s, c, true), "", c.type + " by " + c.by); cs.push(c); }, no: (c, re) => assert.match(validate(s, c, true), re, c.type + " by " + c.by + " should be rejected") }; };

// ---- Delhi's inquiry to Arjun ----
{
  const { s, cs, ok, no } = mk();
  no(cmd("delhi", "service", "ord.create", { oid: "ord_aaaaaa", intent: "maybe", kind: "po", poNo: "P1", customer: { name: "A" }, lines: [line("ln_aaaaaa", "X-1", "Belt", 2)] }), /inquiry or order/);
  ok(cmd("delhi", "service", "ord.create", { oid: "ord_aaaaaa", intent: "inquiry", kind: "po", poNo: "P1", customer: { name: "Acme", company: "Acme Pvt", phone: "9876543210", address: "Pune" }, lines: [line("ln_aaaaaa", "X-1", "Belt", 2), line("ln_bbbbbb", "Y-2", "Motor", 1)] }));
  const o = () => s.orders.ord_aaaaaa;
  assert.equal(o().intent, "inquiry"); assert.match(O.orderStage(o()).label, /^Inquiry · Waiting for Arjun to ask the supplier/);
  assert.ok(o().log[0].text.startsWith("Inquiry raised (price only)"));
  ok(cmd("arjun", "spares", "ord.sourcing", { oid: "ord_aaaaaa", supplier: "S" }, 1));
  ok(cmd("arjun", "spares", "ord.quote", { oid: "ord_aaaaaa", quotes: [{ lid: "ln_aaaaaa", supplier: "S", supply: 10, quote: 14 }, { lid: "ln_bbbbbb", supplier: "S", supply: 100, quote: 140 }] }, 2));
  assert.equal(O.orderStage(o()).label, "Inquiry · quote ready: tell the customer, then convert or close");
  assert.equal(O.needsMe(o(), { role: "service", branch: "delhi" }, s), true, "Delhi has to tell the customer");
  // nothing can be approved or supplied on an inquiry
  no(cmd("delhi", "service", "ord.approve", { oid: "ord_aaaaaa" }), /only an inquiry/);
  no(cmd("delhi", "service", "ord.supply", { oid: "ord_aaaaaa", lid: "ln_aaaaaa", qty: 1, src: "bought" }), /only an inquiry/);
  no(cmd("arjun", "spares", "ord.purchase", { oid: "ord_aaaaaa", purchaseNo: "P", arriveAt: "Delhi", expected: t0 + 86400e3 }), /Nothing approved/);
  no(cmd("arjun", "spares", "ord.convert", { oid: "ord_aaaaaa" }), /Only Delhi or the branch/);
  no(cmd("bangalore", "service", "ord.convert", { oid: "ord_aaaaaa" }, 0, "bangalore"), /Only Delhi can convert/);
  // the customer agrees: Delhi converts it, nothing is refilled, the quotes count as approved
  const cv = cmd("delhi", "service", "ord.convert", { oid: "ord_aaaaaa" }, 5);
  ok(cv);
  assert.equal(o().intent, "order"); assert.deepEqual(o().lines.map((l) => l.bstatus), ["approved", "approved"]); assert.equal(o().customer.company, "Acme Pvt", "customer details carried over");
  assert.deepEqual(o().lines.map((l) => l.quote), [14, 140], "the quoted prices are kept");
  assert.equal(O.orderStage(o()).kind, "buy"); assert.equal(O.needsMe(o(), { role: "spares" }, s), true, "Arjun now has to buy");
  no(cmd("delhi", "service", "ord.convert", { oid: "ord_aaaaaa" }), /already an order/);
  ok(cmd("arjun", "spares", "ord.purchase", { oid: "ord_aaaaaa", purchaseNo: "PUR-1", arriveAt: "Delhi", expected: t0 + 3 * 86400e3 }, 6));
  assert.equal(o().lines[0].bstatus, "purchased");
  assert.ok(alertRoles("ord.convert").includes("spares") && alertRoles("ord.convert").includes("service"));
  assert.deepEqual(redactFor(cv, "service").p, { oid: "ord_aaaaaa" });
  assert.equal(redactFor(cs[0], "service").p.intent, "inquiry", "everyone is told it is an inquiry");
  const f = fold(cs); assert.equal(f.bad.length, 0); assert.equal(f.state.orders.ord_aaaaaa.intent, "order");
}
// an inquiry that is closed instead
{
  const { s, ok, no } = mk();
  ok(cmd("delhi", "service", "ord.create", { oid: "ord_bbbbbb", intent: "inquiry", kind: "stock", lines: [line("ln_aaaaaa", "X-1", "Belt", 2)] }));
  ok(cmd("delhi", "service", "ord.cancel", { oid: "ord_bbbbbb" }));
  assert.equal(O.orderStage(s.orders.ord_bbbbbb).label, "Cancelled");
  no(cmd("delhi", "service", "ord.convert", { oid: "ord_bbbbbb" }), /cancelled/);
}
// an order raised the old way (no intent) is an order
{
  const { s, ok } = mk();
  ok(cmd("delhi", "service", "ord.create", { oid: "ord_cccccc", kind: "stock", lines: [line("ln_aaaaaa", "X-1", "Belt", 2)] }));
  assert.equal(s.orders.ord_cccccc.intent, "order"); assert.match(O.orderStage(s.orders.ord_cccccc).label, /^Waiting for Arjun/);
}

// ---- a branch's inquiry to Delhi ----
{
  const { s, cs, ok, no } = mk(), R = () => s.orders.req_aaaaaa;
  ok(cmd("bangalore", "service", "ord.create", { oid: "req_aaaaaa", intent: "inquiry", kind: "po", poNo: "B1", customer: { name: "Cust" }, lines: [line("ln_aaaaaa", "A-1", "Belt", 5), line("ln_bbbbbb", "B-2", "Gear", 2)] }, 0, "bangalore"));
  assert.equal(R().intent, "inquiry"); assert.match(R().log[0].text, /^Inquiry sent to Delhi/);
  assert.equal(O.orderStage(R(), null, s, "branch").label, "Inquiry · Waiting for Delhi to answer");
  ok(cmd("delhi", "service", "ord.answer", { oid: "req_aaaaaa", cur: "INR", lines: [{ lid: "ln_aaaaaa", avail: 3, later: 2, price: 100 }, { lid: "ln_bbbbbb", avail: 2, later: 0, price: 300 }] }, 1));
  assert.match(O.orderStage(R(), null, s, "branch").label, /^Inquiry · price sent: convert it to an order/);
  assert.equal(O.needsMe(R(), { role: "service", branch: "bangalore", legacy: true }, s), false, "an inquiry gives the branch nothing to accept");
  no(cmd("bangalore", "service", "ord.accept", { oid: "req_aaaaaa" }, 0, "bangalore"), /only an inquiry/);
  no(cmd("delhi", "service", "ord.supply", { oid: "req_aaaaaa", lid: "ln_bbbbbb", qty: 1, src: "stock" }), /only an inquiry|not accepted/);
  // Delhi wants Spares' price for the 2 that are not in stock: that is an inquiry to Spares too
  ok(cmd("delhi", "service", "ord.escalate", { rid: "req_aaaaaa", oid: "po_aaaaaa", lines: [{ rl: "ln_aaaaaa", lid: "pl_aaaaaa" }] }, 2));
  assert.equal(s.orders.po_aaaaaa.intent, "inquiry", "the order for Spares is only an inquiry too");
  ok(cmd("arjun", "spares", "ord.sourcing", { oid: "po_aaaaaa", supplier: "S" }, 3));
  ok(cmd("arjun", "spares", "ord.quote", { oid: "po_aaaaaa", quotes: [{ lid: "pl_aaaaaa", supplier: "S", supply: 50, quote: 80 }] }, 4));
  no(cmd("delhi", "service", "ord.approve", { oid: "po_aaaaaa" }), /only an inquiry/);
  no(cmd("delhi", "service", "ord.convert", { oid: "po_aaaaaa" }), /Convert the branch's request/);
  no(cmd("chennai", "service", "ord.convert", { oid: "req_aaaaaa" }, 0, "chennai"), /Only Delhi or the branch/);
  // the customer agrees: the branch converts it itself
  ok(cmd("bangalore", "service", "ord.convert", { oid: "req_aaaaaa" }, 6, "bangalore"));
  assert.equal(R().intent, "order"); assert.equal(R().accepted, true, "converting also accepts Delhi's price");
  assert.equal(s.orders.po_aaaaaa.intent, "order"); assert.equal(s.orders.po_aaaaaa.lines[0].bstatus, "approved", "and Spares' quote is approved");
  assert.equal(O.needsMe(s.orders.po_aaaaaa, { role: "spares" }, s), true, "Arjun has to buy");
  ok(cmd("delhi", "service", "ord.supply", { oid: "req_aaaaaa", lid: "ln_bbbbbb", qty: 2, src: "stock" }, 7));
  const f = fold(cs); assert.equal(f.bad.length, 0);
  // what a branch device (which never holds Arjun's order) sees
  const b = fold(cs.filter((c) => c.type.startsWith("ord.") ? (c.branch === "bangalore" || c.p.oid === "req_aaaaaa") : true).map((c) => redactFor(c, "service")));
  assert.equal(b.state.orders.req_aaaaaa.intent, "order"); assert.equal(b.state.orders.req_aaaaaa.accepted, true);
}
// Delhi converts a branch inquiry for the branch
{
  const { s, ok } = mk();
  ok(cmd("bangalore", "service", "ord.create", { oid: "req_bbbbbb", intent: "inquiry", kind: "stock", lines: [line("ln_aaaaaa", "A-1", "Belt", 2)] }, 0, "bangalore"));
  ok(cmd("delhi", "service", "ord.convert", { oid: "req_bbbbbb" }, 1));   // not answered yet: it simply becomes an order request
  assert.equal(s.orders.req_bbbbbb.intent, "order"); assert.equal(s.orders.req_bbbbbb.accepted, false, "Delhi still has to answer, then the branch accepts as usual");
  assert.equal(O.needsMe(s.orders.req_bbbbbb, { role: "service", branch: "delhi" }, s), true);
}
console.log("INQUIRY PASSED");
