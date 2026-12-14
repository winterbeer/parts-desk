// The simpler claim flow for Arjun: In stock / Not in stock / Dispatched (with courier + tracking), no supplier name needed.
import assert from "node:assert/strict";
import { fold, apply, validate, emptyState, redactFor, partStage, isOverdue, slaStats, SLA_MS, warrantyInfo } from "../public/core.js";
import * as O from "../public/orders.js";

let n = 0, t0 = Date.UTC(2026, 10, 20, 5, 0, 0);
const cmd = (role, type, p, minutes = 0, branch = "bangalore") => {
  n++;
  const at = t0 + minutes * 60000;
  if (type === "ticket.request") {
    p = Object.assign({ claimNo: "CLM-1", customer: { name: "Test Customer", phone: "9876543210", company: "Test Co", address: "1 Test Road" } }, p);
    const parts = (p.parts || []).map((r) => Object.assign({ number: "P-1", img: ["img_default", "img_default2"] }, r));
    if (!p.machines) p.machines = [{ mid: "mach_" + n, model: "M-1", serial: "S-1", installedOn: t0, parts }]; else p.machines[0].parts = parts; delete p.parts;
  }
  return { id: "c" + n, type, p, by: role === "service" ? "hamid" : "arjun", role, at, sat: at, branch: role === "service" ? branch : null };
};
const ok = (s, c) => assert.equal(apply(s, c, true), "", c.type);
const no = (s, c, re) => assert.match(validate(s, c, true), re, c.type + " should be rejected");
const req = (s, pid, name) => ok(s, cmd("service", "ticket.request", { ticketId: "TKT-" + pid, parts: [{ pid, name, qty: 1 }] }));

// ---- a part in Arjun's own stock: In stock -> Dispatched with courier details, no supplier anywhere ----
{
  const s = emptyState();
  req(s, "pid_aaaaaa", "Belt");
  ok(s, cmd("spares", "part.in_stock", { pid: "pid_aaaaaa", loc: "Shelf 2" }, 1));
  assert.equal(partStage(s.parts.pid_aaaaaa, t0, { viewer: "spares" }).label, "Ready to dispatch", "no 'supplier's answer needed' step any more");
  ok(s, cmd("spares", "part.dispatch", { pid: "pid_aaaaaa", courier: "DHL", tracking: "1234567890", po: "PO-77", note: "fragile" }, 2));
  const x = s.parts.pid_aaaaaa;
  assert.equal(x.status, "dispatched"); assert.equal(x.dispatchNote, "DHL · No. 1234567890 · PO PO-77");
  assert.deepEqual(x.dispatchInfo, { courier: "DHL", tracking: "1234567890", po: "PO-77" });
  assert.equal(x.sup, null, "no supplier was ever involved");
  // the branch is told the courier and number but not the PO
  const sent = redactFor(cmd("spares", "part.dispatch", { pid: "pid_aaaaaa", courier: "DHL", tracking: "123", po: "PO-77" }), "service");
  assert.equal(sent.p.po, ""); assert.equal(sent.p.courier, "DHL"); assert.equal(sent.p.tracking, "123");
  const b = emptyState(); req(b, "pid_bbbbbb", "Fan"); ok(b, cmd("spares", "part.in_stock", { pid: "pid_bbbbbb" }, 1));
  ok(b, redactFor(cmd("spares", "part.dispatch", { pid: "pid_bbbbbb", courier: "DHL", tracking: "123", po: "PO-77" }, 2), "service"));
  assert.equal(b.parts.pid_bbbbbb.dispatchNote, "DHL · No. 123", "on the branch's device the note has no PO");
  // the branch confirms as before
  ok(s, cmd("service", "part.received", { pid: "pid_aaaaaa" }, 3)); ok(s, cmd("service", "part.fitted", { pid: "pid_aaaaaa" }, 4));
  assert.equal(s.parts.pid_aaaaaa.status, "fitted");
  // an older style dispatch (one free-text note) still works and still replays
  const o = emptyState(); req(o, "pid_cccccc", "Valve"); ok(o, cmd("spares", "part.in_stock", { pid: "pid_cccccc" }, 1)); ok(o, cmd("spares", "part.dispatch", { pid: "pid_cccccc", trk: "Blue Dart 55" }, 2));
  assert.equal(o.parts.pid_cccccc.dispatchNote, "Blue Dart 55");
}

// ---- not in stock: it arrives later (bought locally, no name or number needed), then dispatched ----
{
  const s = emptyState();
  req(s, "pid_aaaaaa", "Motor");
  ok(s, cmd("spares", "part.not_in_stock", { pid: "pid_aaaaaa" }, 1));
  no(s, cmd("spares", "part.dispatch", { pid: "pid_aaaaaa", courier: "DHL", tracking: "1" }, 2), /Not possible while/); // nothing to dispatch until it is in stock
  ok(s, cmd("spares", "part.arrived", { pid: "pid_aaaaaa", loc: "bought locally" }, 3));
  assert.equal(s.parts.pid_aaaaaa.status, "in_stock");
  ok(s, cmd("spares", "part.dispatch", { pid: "pid_aaaaaa", tracking: "By hand" }, 4));
  assert.equal(s.parts.pid_aaaaaa.dispatchNote, "No. By hand");
}

// ---- the supplier will not cover it: one step for Arjun (no supplier name), the customer accepts, then it can go ----
{
  const s = emptyState();
  req(s, "pid_aaaaaa", "Compressor");
  ok(s, cmd("spares", "part.not_in_stock", { pid: "pid_aaaaaa" }, 1));
  // the "Customer pays: send a price" button does these two things
  ok(s, cmd("spares", "part.sanswer", { pid: "pid_aaaaaa", answer: "reject", supplier: "" }, 2));
  ok(s, cmd("spares", "part.quote", { pid: "pid_aaaaaa", amount: 4200, note: "incl. freight" }, 2));
  assert.equal(s.parts.pid_aaaaaa.sup.state, "rejected"); assert.equal(s.parts.pid_aaaaaa.sup.name, "the supplier");
  assert.equal(partStage(s.parts.pid_aaaaaa, t0, { viewer: "spares" }).label, "Quote ₹4,200 · waiting for the customer");
  ok(s, cmd("spares", "part.arrived", { pid: "pid_aaaaaa" }, 3)); // he got the part
  no(s, cmd("spares", "part.dispatch", { pid: "pid_aaaaaa", tracking: "1" }, 4), /customer has not accepted the price/); // but the customer has not agreed to pay yet
  ok(s, cmd("service", "part.quote_reply", { pid: "pid_aaaaaa", accept: true }, 5));
  ok(s, cmd("spares", "part.dispatch", { pid: "pid_aaaaaa", courier: "Blue Dart", tracking: "BD-1" }, 6));
  assert.equal(s.parts.pid_aaaaaa.status, "dispatched");
  // the customer declining ends it, as before
  const d = emptyState(); req(d, "pid_bbbbbb", "Pump"); ok(d, cmd("spares", "part.in_stock", { pid: "pid_bbbbbb" }, 1));
  ok(d, cmd("spares", "part.sanswer", { pid: "pid_bbbbbb", answer: "reject" }, 2)); ok(d, cmd("spares", "part.quote", { pid: "pid_bbbbbb", amount: 100 }, 2));
  ok(d, cmd("service", "part.quote_reply", { pid: "pid_bbbbbb", accept: false }, 3)); assert.equal(d.parts.pid_bbbbbb.status, "cancelled");
}

// ---- a replacement for a wrong part keeps its safeguard: the wrong part must come back first ----
{
  const s = emptyState();
  req(s, "pid_aaaaaa", "Belt"); ok(s, cmd("spares", "part.in_stock", { pid: "pid_aaaaaa" }, 1)); ok(s, cmd("spares", "part.dispatch", { pid: "pid_aaaaaa", tracking: "1" }, 2)); ok(s, cmd("service", "part.received", { pid: "pid_aaaaaa" }, 3));
  ok(s, cmd("service", "part.wrong", { pid: "pid_aaaaaa", reason: "wrong size", replacement: { pid: "pid_repl01", name: "Belt", number: "P-1", qty: 1, img: ["img_default", "img_default2"] } }, 4));
  ok(s, cmd("spares", "part.in_stock", { pid: "pid_repl01" }, 5));
  no(s, cmd("spares", "part.dispatch", { pid: "pid_repl01", tracking: "2" }, 6), /must be returned and confirmed/);
}

// ---- nothing that worked before is lost: the fuller flow (questions, supplier contacts, purchase order) still works ----
{
  const s = emptyState(); req(s, "pid_aaaaaa", "Belt");
  ok(s, cmd("spares", "part.in_progress", { pid: "pid_aaaaaa" }, 1)); ok(s, cmd("spares", "part.query", { pid: "pid_aaaaaa", text: "which one?" }, 1)); ok(s, cmd("service", "part.reply", { pid: "pid_aaaaaa", text: "this one" }, 2));
  ok(s, cmd("spares", "part.not_in_stock", { pid: "pid_aaaaaa", supplier: "Acme" }, 3)); ok(s, cmd("spares", "part.supplier", { pid: "pid_aaaaaa", supplier: "Acme", price: "100" }, 4));
  ok(s, cmd("spares", "part.sanswer", { pid: "pid_aaaaaa", answer: "reject", supplier: "Acme" }, 5)); ok(s, cmd("spares", "part.quote", { pid: "pid_aaaaaa", amount: 500 }, 5));
  ok(s, cmd("service", "part.quote_reply", { pid: "pid_aaaaaa", accept: true }, 6));
  ok(s, cmd("spares", "part.order", { pid: "pid_aaaaaa", supplier: "Acme", source: "supplier", po: "PO-1" }, 7)); ok(s, cmd("spares", "part.arrived", { pid: "pid_aaaaaa" }, 8));
  ok(s, cmd("service", "part.dispatch_request", { pid: "pid_aaaaaa" }, 9)); ok(s, cmd("spares", "part.dispatch", { pid: "pid_aaaaaa", trk: "old style" }, 10));
  assert.equal(s.parts.pid_aaaaaa.status, "dispatched");
}


// ---- Arjun's first decision: consumable? under warranty? how will he supply it? (this answers the 24 h clock) ----
const part = (pid, extra) => { const s = emptyState(); ok(s, cmd("service", "ticket.request", Object.assign({ ticketId: "TKT-" + pid.slice(4), parts: [{ pid, name: "Compressor", number: "CMP-77", qty: 1 }] }, extra || {}))); return s; };
const assess = (pid, p, min = 1) => cmd("spares", "part.assess", Object.assign({ pid, consumable: false, warranty: "in", source: "stock", ready: true }, p), min);
{
  const s = part("pid_aaaaaa");
  const x = () => s.parts.pid_aaaaaa;
  assert.equal(partStage(x(), t0, { viewer: "spares" }).label, "Check warranty and how to supply it");
  assert.equal(isOverdue(x(), t0 + SLA_MS + 1), true, "unchecked for 24 h = overdue");
  no(s, cmd("service", "part.assess", { pid: "pid_aaaaaa", consumable: false, warranty: "in", source: "stock", ready: true }, 1), /Only Spares/);
  no(s, assess("pid_aaaaaa", { consumable: "no" }), /consumable/);
  no(s, assess("pid_aaaaaa", { warranty: "maybe" }), /under warranty/);
  no(s, assess("pid_aaaaaa", { ready: undefined }), /have the part now/);
  no(s, assess("pid_aaaaaa", { source: "" }), /how you will supply/);
  no(s, assess("pid_aaaaaa", { source: "supplier", ready: true }), /Having the part now only fits stock/);
  no(s, assess("pid_aaaaaa", { source: "stock", ready: false }), /Having the part now only fits stock/);
  no(s, assess("pid_aaaaaa", { source: "machine", ready: true, machine: "" }), /which machine/);
  no(s, assess("pid_aaaaaa", { consumable: true, source: "machine", ready: true, machine: "Demo 2" }), /not taken from a stock machine/);
  no(s, assess("pid_aaaaaa", { cost: "cheap", source: "local", ready: false }), /cost as a number/);
  ok(s, assess("pid_aaaaaa", { source: "stock", ready: true }, 600)); // 10 h later
  assert.equal(x().status, "in_stock"); assert.equal(x().assess.billable, false);
  assert.equal(isOverdue(x(), t0 + SLA_MS + 1), false, "checked within 24 h: never late"); assert.deepEqual(slaStats(s, t0 + 2 * SLA_MS), { judged: 1, ontime: 1 });
  no(s, assess("pid_aaaaaa", {}, 601), /already checked/);
  // a replacement for a wrong part is our own fault: no warranty check
  const r = part("pid_rrrrrr"); ok(r, cmd("spares", "part.in_stock", { pid: "pid_rrrrrr" }, 1)); ok(r, cmd("spares", "part.dispatch", { pid: "pid_rrrrrr", tracking: "1" }, 2)); ok(r, cmd("service", "part.received", { pid: "pid_rrrrrr" }, 3));
  ok(r, cmd("service", "part.wrong", { pid: "pid_rrrrrr", reason: "wrong", replacement: { pid: "pid_repl01", name: "Belt", number: "P-1", qty: 1, img: ["img_default", "img_default2"] } }, 4));
  no(r, assess("pid_repl01", {}), /replacement for a wrong part/);
}

// ---- billed: a consumable (in or out of warranty), or anything out of warranty. The customer gets a price and must accept it. No supplier claim. ----
{
  for (const [id, p] of [["cons01", { consumable: true, warranty: "in" }], ["oow001", { consumable: false, warranty: "out" }]]) {
    const s = part("pid_" + id);
    ok(s, assess("pid_" + id, Object.assign({ source: "local", ready: false, cost: 700 }, p), 5));
    const x = s.parts["pid_" + id];
    assert.equal(x.assess.billable, true); assert.equal(x.status, "not_in_stock"); assert.equal(partStage(x, t0, { viewer: "spares" }).label, "Send the customer the price");
    no(s, cmd("spares", "part.claim", { pid: "pid_" + id, supplier: "Acme" }, 6), /Only a non-consumable part under warranty/);
    no(s, cmd("spares", "part.dispatch", { pid: "pid_" + id, tracking: "1" }, 6), /Not possible while/);
    ok(s, cmd("spares", "part.quote", { pid: "pid_" + id, amount: 1500 }, 6)); // allowed without any supplier answer
    ok(s, cmd("spares", "part.arrived", { pid: "pid_" + id, cost: 650 }, 7)); // he found it locally
    no(s, cmd("spares", "part.dispatch", { pid: "pid_" + id, tracking: "1" }, 8), /customer has not accepted the price/);
    ok(s, cmd("service", "part.quote_reply", { pid: "pid_" + id, accept: true }, 9));
    ok(s, cmd("spares", "part.dispatch", { pid: "pid_" + id, courier: "Blue Dart", tracking: "BD7" }, 10));
    assert.equal(x.status, "dispatched"); assert.deepEqual(x.costs.map((c) => c.amount), [700, 650], "what he paid is kept for him");
    assert.equal(x.quote.amount, 1500, "the customer's price and Arjun's cost are two different things");
  }
  // the customer says no: the request ends
  const d = part("pid_declin"); ok(d, assess("pid_declin", { consumable: true, source: "stock", ready: true }, 1)); ok(d, cmd("spares", "part.quote", { pid: "pid_declin", amount: 90 }, 2)); ok(d, cmd("service", "part.quote_reply", { pid: "pid_declin", accept: false }, 3));
  assert.equal(d.parts.pid_declin.status, "cancelled");
  // a claim (non-consumable, in warranty) is never given a customer price
  const c2 = part("pid_claim1"); ok(c2, assess("pid_claim1", {}, 1)); no(c2, cmd("spares", "part.quote", { pid: "pid_claim1", amount: 5 }, 2), /Only a billed part/);
}

// ---- a claim supplied from stock: the customer gets it first, the supplier is claimed afterwards and never blocks dispatch ----
{
  const s = part("pid_stock1");
  ok(s, assess("pid_stock1", { source: "stock", ready: true }, 1));
  ok(s, cmd("spares", "part.dispatch", { pid: "pid_stock1", courier: "DHL", tracking: "T1" }, 2)); // dispatched straight away
  const x = s.parts.pid_stock1;
  assert.equal(x.status, "dispatched"); no(s, cmd("spares", "part.claim_answer", { pid: "pid_stock1", answer: "agree" }, 3), /Raise the claim with a supplier first/);
  no(s, cmd("service", "part.claim", { pid: "pid_stock1", supplier: "Acme" }, 3), /Only Spares/);
  no(s, cmd("spares", "part.claim", { pid: "pid_stock1", supplier: "" }, 3), /Enter the supplier/);
  ok(s, cmd("spares", "part.claim", { pid: "pid_stock1", supplier: "Acme", ref: "CL-9", price: 4200 }, 600));
  assert.equal(x.claim.state, "raised"); assert.deepEqual([s.prices[0].supplier, s.prices[0].number, s.prices[0].price, s.prices[0].at], ["Acme", "CMP-77", 4200, t0 + 600 * 60000], "the supplier's price went into the price memory");
  no(s, cmd("spares", "part.claim", { pid: "pid_stock1", supplier: "Other" }, 601), /Already raised/);
  no(s, cmd("spares", "part.claim_done", { pid: "pid_stock1" }, 601), /Wait for the supplier's answer/);
  no(s, cmd("spares", "part.claim_answer", { pid: "pid_stock1", answer: "maybe" }, 601), /agrees or refuses/);
  ok(s, cmd("spares", "part.claim_answer", { pid: "pid_stock1", answer: "agree" }, 700));
  ok(s, cmd("spares", "part.claim_done", { pid: "pid_stock1" }, 5000)); // weeks later: the supplier's part is in his stock again
  assert.equal(x.claim.state, "received");
  no(s, cmd("spares", "part.claim_done", { pid: "pid_stock1" }, 5001), /already settled/);
  // the customer meanwhile received and fitted it as usual
  ok(s, cmd("service", "part.received", { pid: "pid_stock1" }, 3)); ok(s, cmd("service", "part.fitted", { pid: "pid_stock1" }, 4)); assert.equal(x.status, "fitted");

  // the supplier refuses: Arjun buys a part for his stock and absorbs the cost
  const r = part("pid_refuse"); ok(r, assess("pid_refuse", {}, 1)); ok(r, cmd("spares", "part.dispatch", { pid: "pid_refuse", tracking: "T2" }, 2));
  ok(r, cmd("spares", "part.claim", { pid: "pid_refuse", supplier: "Acme" }, 3)); ok(r, cmd("spares", "part.claim_answer", { pid: "pid_refuse", answer: "refuse" }, 4));
  ok(r, cmd("spares", "part.claim_done", { pid: "pid_refuse", cost: 3900 }, 5));
  assert.equal(r.parts.pid_refuse.claim.state, "absorbed"); assert.deepEqual(r.parts.pid_refuse.costs.map((c) => [c.amount, c.note]), [[3900, "Bought, absorbed"]]);
}

// ---- not in stock: from the supplier (claim first), or bought locally and given free of charge when the supplier refuses ----
{
  const a = part("pid_supp01"); ok(a, assess("pid_supp01", { source: "supplier", ready: false }, 1));
  assert.equal(a.parts.pid_supp01.status, "not_in_stock"); assert.equal(partStage(a.parts.pid_supp01, t0, { viewer: "spares" }).label, "Raise it with the supplier");
  ok(a, cmd("spares", "part.claim", { pid: "pid_supp01", supplier: "Acme" }, 2));
  assert.equal(partStage(a.parts.pid_supp01, t0, { viewer: "spares" }).label, "With Acme: agrees or refuses?");
  ok(a, cmd("spares", "part.claim_answer", { pid: "pid_supp01", answer: "agree" }, 3));
  assert.equal(partStage(a.parts.pid_supp01, t0, { viewer: "spares" }).label, "Supplier agrees: waiting for the part");
  ok(a, cmd("spares", "part.arrived", { pid: "pid_supp01" }, 9)); // the supplier's part reaches him
  assert.equal(a.parts.pid_supp01.claim.state, "received", "the supplier's own part settles the claim");
  ok(a, cmd("spares", "part.dispatch", { pid: "pid_supp01", tracking: "T3" }, 10)); assert.equal(a.parts.pid_supp01.status, "dispatched");

  const b = part("pid_supp02"); ok(b, assess("pid_supp02", { source: "supplier", ready: false }, 1));
  ok(b, cmd("spares", "part.claim", { pid: "pid_supp02", supplier: "Acme" }, 2)); ok(b, cmd("spares", "part.claim_answer", { pid: "pid_supp02", answer: "refuse" }, 3));
  assert.equal(partStage(b.parts.pid_supp02, t0, { viewer: "spares" }).label, "Supplier refused: buy it yourself, free of charge");
  ok(b, cmd("spares", "part.arrived", { pid: "pid_supp02", cost: 3100 }, 4)); // bought locally
  assert.equal(b.parts.pid_supp02.claim.state, "absorbed"); assert.equal(b.parts.pid_supp02.quote, null, "the customer is never billed for a warranty claim");
  ok(b, cmd("spares", "part.dispatch", { pid: "pid_supp02", tracking: "T4" }, 5)); // free of charge: nothing to accept
  assert.equal(b.parts.pid_supp02.status, "dispatched");

  const c = part("pid_loca01"); ok(c, assess("pid_loca01", { source: "local", ready: false, cost: 2500 }, 1));
  assert.equal(partStage(c.parts.pid_loca01, t0, { viewer: "spares" }).label, "Get it from the local market, then tap I have the part");
  ok(c, cmd("spares", "part.arrived", { pid: "pid_loca01" }, 2)); ok(c, cmd("spares", "part.dispatch", { pid: "pid_loca01", tracking: "T5" }, 3));
  ok(c, cmd("spares", "part.claim", { pid: "pid_loca01", supplier: "Acme" }, 4)); // the supplier is claimed afterwards
}

// ---- a part taken from a stock machine: the app remembers which machine, and will not let the refit be forgotten ----
{
  const s = part("pid_borrow");
  ok(s, assess("pid_borrow", { source: "machine", ready: true, machine: "Demo machine 2" }, 1));
  const x = s.parts.pid_borrow; assert.deepEqual([x.borrowed.machine, x.borrowed.refitted], ["Demo machine 2", false]);
  ok(s, cmd("spares", "part.dispatch", { pid: "pid_borrow", tracking: "T6" }, 2));
  no(s, cmd("spares", "part.refitted", { pid: "pid_borrow" }, 3), /Wait until the replacement part is in hand/);
  ok(s, cmd("spares", "part.claim", { pid: "pid_borrow", supplier: "Acme" }, 4)); ok(s, cmd("spares", "part.claim_answer", { pid: "pid_borrow", answer: "agree" }, 5));
  no(s, cmd("spares", "part.refitted", { pid: "pid_borrow" }, 6), /Wait until the replacement part is in hand/);
  ok(s, cmd("spares", "part.claim_done", { pid: "pid_borrow" }, 7));
  no(s, cmd("service", "part.refitted", { pid: "pid_borrow" }, 8), /Only Spares/);
  ok(s, cmd("spares", "part.refitted", { pid: "pid_borrow" }, 8)); assert.equal(x.borrowed.refitted, true);
  no(s, cmd("spares", "part.refitted", { pid: "pid_borrow" }, 9), /Already refitted/);
  no(part("pid_nobrw1"), cmd("spares", "part.refitted", { pid: "pid_nobrw1" }, 9), /No part was taken/);
}

// ---- who sees what: warranty is for everyone; how Arjun supplies, the supplier and what he paid are not ----
{
  const as = assess("pid_aaaaaa", { source: "machine", machine: "Demo machine 2", cost: 1234, ready: true });
  const svc = redactFor(as, "service"), mgr = redactFor(as, "manager");
  assert.deepEqual([svc.p.consumable, svc.p.warranty, svc.p.ready], [false, "in", true], "the branch sees consumable, warranty and whether it is ready");
  assert.deepEqual([svc.p.source, svc.p.machine, svc.p.cost], ["", "", ""], "but not how Arjun supplies it, which machine, or what it cost");
  assert.equal(mgr.p.cost, 1234, "Management (the owner) sees what Arjun paid"); assert.equal(mgr.p.source, "machine");
  // a branch's device still reaches the same status from what it receives
  const dev = part("pid_aaaaaa"); assert.equal(apply(dev, Object.assign({}, svc, { sat: svc.at })), "", "a branch device replays what it receives"); assert.equal(dev.parts.pid_aaaaaa.status, "in_stock"); assert.equal(dev.parts.pid_aaaaaa.assess.billable, false);
  assert.equal(partStage(dev.parts.pid_aaaaaa, t0, { sp: "Arjun" }).label, "Arjun has replied · In stock");
  const claim = cmd("spares", "part.claim", { pid: "pid_aaaaaa", supplier: "ZetaSupplyCo", ref: "REF-9", price: 7391.27 }, 2);
  const cs = redactFor(claim, "service"), cm = redactFor(claim, "manager");
  assert.deepEqual([cs.p.supplier, cs.p.ref, cs.p.price], ["a supplier", "", ""]); assert.deepEqual([cm.p.supplier, cm.p.price], ["ZetaSupplyCo", 7391.27]);
  for (const w of [svc, cs]) assert.ok(!JSON.stringify(w).includes("7391") && !JSON.stringify(w).includes("1234"), "no price or cost reaches a branch");
  for (const type of ["part.arrived", "part.claim_done"]) assert.equal(redactFor(cmd("spares", type, { pid: "pid_aaaaaa", cost: 999 }), "service").p.cost, "", type + " hides the cost from a branch");
  assert.equal(apply(dev, Object.assign({}, cs, { sat: cs.at })), ""); assert.equal((dev.prices || []).length, 0, "no price memory on a branch's device"); assert.equal(dev.parts.pid_aaaaaa.claim.state, "raised");
}

// ---- warranty: 1 year from installation unless more was agreed ----
{
  const day = 86400e3, inst = Date.UTC(2025, 5, 10);
  const s = emptyState();
  ok(s, cmd("service", "ticket.request", { ticketId: "TKT-W1", machines: [{ mid: "mach_w1", model: "M-1", serial: "S-1", installedOn: inst, warrantyYears: 3 }, ], parts: [{ pid: "pid_ww0001", name: "Belt", qty: 1 }] }));
  assert.equal(s.tickets["TKT-W1"].machines[0].warrantyYears, 3);
  const m = s.tickets["TKT-W1"].machines[0];
  assert.deepEqual([warrantyInfo(m, Date.UTC(2028, 5, 9)).inWarranty, warrantyInfo(m, Date.UTC(2028, 5, 11)).inWarranty], [true, false], "3 years from the installation date");
  assert.equal(new Date(warrantyInfo(m, 0).endsAt).getUTCFullYear(), 2028);
  const d = emptyState(); ok(d, cmd("service", "ticket.request", { ticketId: "TKT-W2", machines: [{ mid: "mach_w2", model: "M-1", serial: "S-1", installedOn: inst }], parts: [{ pid: "pid_ww0002", name: "Belt", qty: 1 }] }));
  assert.equal(d.tickets["TKT-W2"].machines[0].warrantyYears, 1, "1 year when nothing else was said");
  const bad = emptyState(); ok(bad, cmd("service", "ticket.request", { ticketId: "TKT-W3", machines: [{ mid: "mach_w3", model: "M-1", serial: "S-1", installedOn: inst, warrantyYears: 99 }], parts: [{ pid: "pid_ww0003", name: "Belt", qty: 1 }] }));
  assert.equal(bad.tickets["TKT-W3"].machines[0].warrantyYears, 1, "an impossible number falls back to 1");
  assert.equal(warrantyInfo({ installedOn: null }, Date.now()).inWarranty, null);
  assert.equal(warrantyInfo({ installedOn: inst }, inst + 365 * day - 1).inWarranty, true, "a machine without the field counts as 1 year");
}

// ---- older claims (answered before this check existed) can still be checked and dispatched ----
{
  const s = part("pid_legacy"); ok(s, cmd("spares", "part.in_stock", { pid: "pid_legacy" }, 1));
  assert.equal(validate(s, cmd("spares", "part.dispatch", { pid: "pid_legacy", tracking: "L1" }, 2), true), "", "an old in-stock claim can still be dispatched");
  ok(s, assess("pid_legacy", { consumable: true, source: "stock", ready: true }, 3)); assert.equal(s.parts.pid_legacy.assess.billable, true);
  no(s, cmd("spares", "part.dispatch", { pid: "pid_legacy", tracking: "L1" }, 4), /customer has not accepted the price/);
  const n = part("pid_legac2"); ok(n, cmd("spares", "part.not_in_stock", { pid: "pid_legac2" }, 1)); ok(n, assess("pid_legac2", { source: "local", ready: false }, 2)); assert.equal(n.parts.pid_legac2.status, "not_in_stock");
}

// ---- the supplier mapping: a price is dated when quoted and never expires ----
{
  const s = emptyState(), day = 86400e3, mo = 30 * day;
  const add = (min, p) => ok(s, cmd("spares", "pl.add", Object.assign({ supplier: "Acme", number: "CMP-77", name: "Compressor", qty: 1 }, p), min));
  add(0, { price: 5, date: t0 - 4 * 365 * day });                  // quoted four years ago
  assert.equal(s.prices[0].at, t0 - 4 * 365 * day, "the date the supplier quoted it, not the date it was typed in");
  add(1, { price: 5 });                                            // the same price entered again today: nothing changes, it is not made to look new
  assert.equal(s.prices.length, 1); assert.equal(s.prices[0].at, t0 - 4 * 365 * day, "an old price is still the price: it keeps its date");
  add(2, { price: 10, date: t0 + 2 * mo });                         // the supplier tells us it is now 10 (a date in the future is not believed)
  assert.equal(s.prices.length, 2); assert.equal(s.prices.find((r) => r.price === 10).at, t0 + 2 * 60000, "a date after today is cut back to today");
  const m = O.priceMap(s); assert.equal(m.length, 1, "one line per supplier and part");
  assert.deepEqual([m[0].price, m[0].prev.price, m[0].history.length], [10, 5, 2], "current price, what it was, and the history");
  add(3, { supplier: "Cool Parts", price: 9 });
  assert.equal(O.priceMap(s).length, 2); assert.equal(O.searchMap(s, "cmp77").length, 2); assert.equal(O.searchMap(s, "cool").length, 1); assert.equal(O.searchMap(s, "nothing").length, 0);
  assert.deepEqual(O.lastPrices(s, { number: "CMP 77", name: "" }, 3).map((r) => [r.supplier, r.price]), [["Cool Parts", 9], ["Acme", 10]], "the latest price per supplier is offered next time");
  // a price given in the afternoon, dated "today" (a date picker gives noon), is newer than one saved earlier that day
  const z = emptyState(), noon = Date.UTC(2026, 10, 20, 12);
  ok(z, cmd("spares", "pl.add", { supplier: "Zed", number: "Z-1", qty: 1, price: 4200 }, 600));                    // 15:00 that day
  ok(z, cmd("spares", "pl.add", { supplier: "Zed", number: "Z-1", qty: 1, price: 5000, date: noon }, 601));         // 15:01, dated today
  const zm = O.priceMap(z)[0]; assert.deepEqual([zm.price, zm.prev.price], [5000, 4200], "the newer price is the current one");
  no(s, cmd("spares", "pl.add", { supplier: "Acme", number: "X", qty: 1, price: 1, date: "yesterday" }), /date the supplier quoted/);
}

// ---- the brand is typed freely and is optional ----
{
  const brandOf = (brand) => { const s = emptyState(); ok(s, cmd("service", "ticket.request", { ticketId: "TKT-B" + n, machines: [Object.assign({ mid: "mach_b" + n, model: "M-1", serial: "S-1", installedOn: t0 }, brand === undefined ? {} : { brand })], parts: [{ pid: "pid_br" + String(n).padStart(4, "0"), name: "Belt", qty: 1 }] })); return Object.values(s.tickets)[0].machines[0].brand; };
  assert.equal(brandOf("Juki Corporation"), "Juki Corporation", "any brand the person types is kept");
  assert.equal(brandOf("  Brother  "), "Brother", "spaces are trimmed");
  assert.equal(brandOf(""), "", "optional: nothing is fine"); assert.equal(brandOf(undefined), "", "optional: not sent at all is fine");
  assert.equal(brandOf("benky"), "benky", "old values are kept exactly as they were"); assert.equal(brandOf("x".repeat(100)).length, 60, "a very long entry is cut to 60 characters");
}

console.log("SIMPLE PASSED");
