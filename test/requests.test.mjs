// A branch asks Delhi for parts; Delhi answers (partly from stock, the rest from Arjun); the branch accepts and receives.
import assert from "node:assert/strict";
import { fill } from "./fill.mjs";
import { fold, apply, validate, emptyState, redactFor, branchOf, ownCmd } from "../public/core.js";
import * as O from "../public/orders.js";
O.setSpares("Arjun"); // the app sets the first-priority Spares name; these tests read the wording with it

let n = 0, t0 = Date.UTC(2026, 10, 20, 5, 0, 0);
const WHO = {
  delhi: { role: "service", by: "delhi", branch: "delhi" }, arjun: { role: "spares", by: "arjun", branch: null },
  bangalore: { role: "service", by: "bangalore", branch: "bangalore", legacy: true }, chennai: { role: "service", by: "chennai", branch: "chennai" }, manager: { role: "manager", by: "manager", branch: null },
};
const cmd = (...a) => fill(cmd0(...a)); const cmd0 = (who, type, p, minutes = 0) => { n++; const at = t0 + minutes * 60000; return Object.assign({ id: "c" + n, type, p, at, sat: at }, WHO[who]); };
const DAY = 86400e3;
// A tiny server: judges an action from a person the strict way, and stores it with the branch the order concerns.
const server = () => {
  const s = emptyState(), log = [];
  return { s, log,
    ok(c) { assert.equal(apply(s, c, true), "", c.type + " by " + c.by); c.branch = branchOf(s, c); log.push(c); },
    no(c, re) { const e = validate(s, c, true); assert.match(e, re, c.type + " by " + c.by + " should be rejected"); } };
};
// What the real worker sends each person (scope in worker.js), and what their device then makes of it.
const scoped = (u, log) => log.filter((c) => (u.role === "service" ? c.branch === u.branch || (u.branch === "delhi" && c.type.startsWith("ord.")) : u.role === "manager" ? true : true)).map((c) => redactFor(c, u.role));
const device = (user, log) => { const r = fold(scoped(WHO[user], log)); assert.equal(r.bad.length, 0, user + " replays cleanly: " + JSON.stringify(r.bad)); return r.state; };
const line = (lid, number, name, q, machine = "") => ({ lid, number, name, qty: q, machine });
const raise = (S, oid, lines, who = "bangalore", extra) => S.ok(cmd(who, "ord.create", Object.assign({ oid, kind: "po", poNo: "KA-9001", customer: { name: "Zed Foods", company: "Zed Pvt" }, lines }, extra || {})));
const SUP = "ZetaSupplyCo", SPRICE = 7391.27, DPRICE = 8500, QPRICE = 6123;

// ---- a branch raises a request ----
{
  const S = server();
  const base = { oid: "req_aaaaaa", kind: "po", poNo: "P", customer: { name: "X" }, lines: [line("ln_aaaaaa", "A-1", "Belt", 2)] };
  S.no(cmd("arjun", "ord.create", base), /Delhi or a branch/);
  S.no(cmd("manager", "ord.create", base), /Delhi or a branch/);
  S.no(cmd("bangalore", "ord.create", Object.assign({}, base, { poNo: "" })), /PO number/);
  S.no(cmd("bangalore", "ord.create", Object.assign({}, base, { customer: {} })), /customer name/);
  S.no(cmd("bangalore", "ord.create", Object.assign({}, base, { lines: [line("ln_aaaaaa", "", "", 2)] })), /part number or a part name/);
  raise(S, "req_aaaaaa", [line("ln_aaaaaa", "CMP-77", "Compressor", 20, "Benky BK-200"), line("ln_bbbbbb", "FM-12", "Fan motor", 2)]);
  const R = S.s.orders.req_aaaaaa, sum = O.orderSummary(R);
  assert.equal(R.origin, "branch"); assert.equal(R.branch, "bangalore"); assert.equal(R.answered, false);
  assert.equal(sum.text, "22 parts requested"); assert.equal(sum.progress, "Waiting for Delhi");
  assert.equal(O.orderStage(R).label, "Waiting for Delhi to answer");
  assert.equal(S.log[0].branch, "bangalore", "stored under the branch that asked, so that branch receives it");
  // a branch only asks for what it lacks: its stock field is ignored
  raise(S, "req_stockaa", [Object.assign(line("ln_aaaaaa", "A-1", "Belt", 3), { stock: 3 })], "chennai", { kind: "stock" });
  assert.equal(S.s.orders.req_stockaa.lines[0].stock, 0); assert.equal(S.s.orders.req_stockaa.poNo, "");
  // Spares is not part of a branch's request
  assert.equal(ownCmd(S.s, S.log[0]), true, "Arjun is not alerted about it");
  assert.deepEqual(O.visibleOrders(S.s, WHO.arjun).map((o) => o.id), [], "Arjun does not see requests in his list");
  assert.equal(O.visibleOrders(S.s, WHO.delhi).length, 2); assert.equal(O.visibleOrders(S.s, WHO.manager).length, 2);
  assert.equal(O.attention(S.s, WHO.delhi), 2, "Delhi has two requests to answer");
  assert.equal(O.attention(S.s, WHO.bangalore), 0); assert.equal(O.attention(S.s, WHO.arjun), 0);
  // Chennai never sees Bangalore's request, and Bangalore never sees Chennai's
  assert.deepEqual(Object.keys(device("chennai", S.log).orders || {}), ["req_stockaa"]);
  assert.deepEqual(Object.keys(device("bangalore", S.log).orders || {}), ["req_aaaaaa"]);
}

// ---- the whole story ----
// 20 compressors asked: Delhi has 15 now, 5 will come from Arjun. The fan motors are not available.
function story() {
  const S = server(), g = (u, t, p, m) => S.ok(cmd(u, t, p, m)), R = () => S.s.orders.req_cccccc, P = () => S.s.orders.po_cccccc;
  raise(S, "req_cccccc", [line("ln_aaaaaa", "CMP-77", "Compressor", 20), line("ln_bbbbbb", "FM-12", "Fan motor", 2)]);
  const ans = (price) => ({ oid: "req_cccccc", note: "Dispatch Monday by Blue Dart", lines: [{ lid: "ln_aaaaaa", avail: 15, later: 5, price }, { lid: "ln_bbbbbb", avail: 0, later: 0 }] });
  return { S, g, R, P, ans };
}
{
  const { S, g, R, P, ans } = story();
  S.no(cmd("bangalore", "ord.answer", ans(DPRICE)), /Only the Delhi/);
  S.no(cmd("arjun", "ord.answer", ans(DPRICE)), /Only the Delhi/);
  S.no(cmd("delhi", "ord.answer", { oid: "req_cccccc", lines: [{ lid: "ln_aaaaaa", avail: 15, later: 5, price: DPRICE }] }), /Answer every part/);
  S.no(cmd("delhi", "ord.answer", { oid: "req_cccccc", lines: [{ lid: "ln_aaaaaa", avail: 15, later: 6, price: DPRICE }, { lid: "ln_bbbbbb", avail: 0, later: 0 }] }), /cannot be more than the quantity/);
  S.no(cmd("delhi", "ord.answer", { oid: "req_cccccc", lines: [{ lid: "ln_aaaaaa", avail: 15, later: 5 }, { lid: "ln_bbbbbb", avail: 0, later: 0 }] }), /Enter a price/);
  S.no(cmd("delhi", "ord.answer", { oid: "req_cccccc", lines: [{ lid: "ln_aaaaaa", avail: 15.5, later: 5, price: 1 }, { lid: "ln_bbbbbb", avail: 0, later: 0 }] }), /cannot be more than/);
  S.no(cmd("delhi", "ord.answer", { oid: "req_cccccc", lines: [{ lid: "ln_aaaaaa", avail: 1, later: 0, price: 1 }, { lid: "ln_aaaaaa", avail: 1, later: 0, price: 1 }] }), /Part not found|Answer every part/);
  S.no(cmd("bangalore", "ord.accept", { oid: "req_cccccc" }), /Delhi has not answered/);
  g("delhi", "ord.answer", ans(DPRICE), 10);
  let sum = O.orderSummary(R());
  assert.equal(sum.text, "22 parts · 15 from Delhi stock · 5 asked of Arjun · 2 not available", "Delhi's wording");
  assert.equal(sum.branchText, "22 parts · 15 in stock now · 5 coming later · 2 not available", "the branch never reads 'Arjun'");
  assert.equal(R().lines[0].price, DPRICE); assert.equal(R().lines[1].price, null); assert.equal(R().answerNote, "Dispatch Monday by Blue Dart");
  assert.equal(O.orderStage(R()).label, "Answer sent: branch to accept");
  assert.equal(O.needsMe(R(), WHO.bangalore, S.s), true, "the branch must accept"); assert.equal(O.needsMe(R(), WHO.chennai, S.s), false);
  assert.equal(O.needsMe(R(), WHO.delhi, S.s), true, "Delhi still has to ask Arjun for the 5");
  // nothing goes out before the branch accepts
  S.no(cmd("delhi", "ord.supply", { oid: "req_cccccc", lid: "ln_aaaaaa", qty: 1, src: "stock" }), /not accepted/);
  S.no(cmd("chennai", "ord.accept", { oid: "req_cccccc" }), /Only the branch that asked/);
  S.no(cmd("delhi", "ord.accept", { oid: "req_cccccc" }), /Only the branch that asked|Only the branch that asked can do this/);
  // Delhi may revise the answer until the branch accepts
  S.no(cmd("chennai", "ord.decline", { oid: "req_cccccc" }), /Only the branch that asked/);
  g("delhi", "ord.answer", ans(8000), 12);
  assert.equal(R().lines[0].price, 8000);
  g("bangalore", "ord.accept", { oid: "req_cccccc" }, 13);
  assert.equal(R().accepted, true); assert.equal(O.orderStage(R(), null, S.s).label, "Accepted: Delhi to dispatch", "15 are in stock, so Delhi can dispatch now");
  S.no(cmd("delhi", "ord.answer", ans(7000)), /already accepted/);
  S.no(cmd("bangalore", "ord.accept", { oid: "req_cccccc" }), /Already accepted/);
  S.no(cmd("bangalore", "ord.decline", { oid: "req_cccccc" }), /Already accepted/);

  // Delhi asks Arjun for the 5
  const esc = (extra) => cmd("delhi", "ord.escalate", Object.assign({ rid: "req_cccccc", oid: "po_cccccc", lines: [{ rl: "ln_aaaaaa", lid: "pl_aaaaaa" }] }, extra || {}), 14);
  S.no(cmd("bangalore", "ord.escalate", { rid: "req_cccccc", oid: "po_cccccc", lines: [{ rl: "ln_aaaaaa", lid: "pl_aaaaaa" }] }), /Only the Delhi/);
  S.no(cmd("arjun", "ord.escalate", { rid: "req_cccccc", oid: "po_cccccc", lines: [{ rl: "ln_aaaaaa", lid: "pl_aaaaaa" }] }), /Only the Delhi/);
  S.no(esc({ lines: [{ rl: "ln_bbbbbb", lid: "pl_bbbbbb" }] }), /nothing is marked as coming later/);
  S.no(esc({ lines: [{ rl: "ln_zzzzzz", lid: "pl_bbbbbb" }] }), /not found/);
  S.no(esc({ lines: [] }), /Choose the parts/);
  S.no(esc({ rid: "req_nope00" }), /Request not found/);
  g("delhi", "ord.escalate", { rid: "req_cccccc", oid: "po_cccccc", lines: [{ rl: "ln_aaaaaa", lid: "pl_aaaaaa" }] }, 14);
  assert.equal(S.log[S.log.length - 1].branch, "delhi", "the order for Arjun is stored under Delhi, so no branch ever receives it");
  assert.equal(P().origin, "ho"); assert.deepEqual(P().parent, { oid: "req_cccccc", code: "ORD-CCCCC", branch: "bangalore" });
  assert.equal(P().poNo, "KA-9001"); assert.equal(P().customer.name, "Zed Foods");
  assert.deepEqual([P().lines[0].qty, P().lines[0].ask, P().lines[0].stock, P().lines[0].bstatus, P().lines[0].parentLine], [5, 5, 0, "asked", "ln_aaaaaa"]);
  assert.deepEqual(R().lines[0].link, { oid: "po_cccccc", lid: "pl_aaaaaa" });
  S.no(esc(), /already passed on|Duplicate order id/);
  S.no(esc({ oid: "po_dddddd" }), /already passed on/);
  assert.deepEqual(O.visibleOrders(S.s, WHO.arjun).map((o) => o.id), ["po_cccccc"], "Arjun sees only his order");
  assert.equal(O.attention(S.s, WHO.arjun), 1); assert.equal(O.attention(S.s, WHO.manager), 0);
  assert.equal(ownCmd(S.s, S.log[S.log.length - 1]), false, "Arjun is alerted to the new order");

  // Arjun prices it; Delhi approves; Arjun buys. All of this is on Delhi's side of the wall.
  g("arjun", "ord.sourcing", { oid: "po_cccccc", supplier: SUP }, 20);
  g("arjun", "ord.quote", { oid: "po_cccccc", quotes: [{ lid: "pl_aaaaaa", supplier: SUP, supply: SPRICE, quote: QPRICE }] }, 20);
  S.no(cmd("delhi", "ord.supply", { oid: "req_cccccc", lid: "ln_aaaaaa", qty: 1, src: "bought" }), /Arjun has not purchased/);
  g("delhi", "ord.approve", { oid: "po_cccccc" }, 21);
  S.no(cmd("delhi", "ord.approve", { oid: "req_cccccc" }), /request from a branch/);
  S.no(cmd("arjun", "ord.quote", { oid: "req_cccccc", quotes: [{ lid: "ln_aaaaaa", supplier: "S", supply: 1, quote: 1 }] }), /request from a branch/);
  S.no(cmd("delhi", "ord.supply", { oid: "po_cccccc", lid: "pl_aaaaaa", qty: 1, src: "bought" }), /supplied on the branch's request ORD-CCCCC/);
  S.no(cmd("delhi", "ord.cancel", { oid: "po_cccccc" }), /on behalf of the branch request ORD-CCCCC/);
  g("arjun", "ord.purchase", { oid: "po_cccccc", purchaseNo: "PUR-77", arriveAt: "Chennai", expected: t0 + 6 * DAY, note: "by sea" }, 30);
  assert.match(O.orderStage(P(), (ms) => new Date(ms).toISOString().slice(5, 10), S.s).label, /^Purchased · arriving Chennai by 11-26$/);

  // Delhi dispatches the 15 from stock (in two steps), the branch confirms what it received
  S.no(cmd("bangalore", "ord.supply", { oid: "req_cccccc", lid: "ln_aaaaaa", qty: 1, src: "stock" }), /Only the Delhi/);
  g("delhi", "ord.supply", { oid: "req_cccccc", lid: "ln_aaaaaa", qty: 10, src: "stock", note: "Blue Dart AWB 1" }, 40);
  S.no(cmd("delhi", "ord.supply", { oid: "req_cccccc", lid: "ln_aaaaaa", qty: 6, src: "stock" }), /Only 5 left/);
  g("delhi", "ord.supply", { oid: "req_cccccc", lid: "ln_aaaaaa", qty: 5, src: "stock" }, 41);
  assert.equal(O.orderStage(R(), null, S.s).kind, "arriving", "the stock has gone out; the rest is Arjun's, on its way");
  assert.match(O.orderStage(R(), (ms) => new Date(ms).toISOString().slice(5, 10), S.s).label, /^Rest arriving Chennai by 11-26$/);
  assert.equal(O.needsMe(R(), WHO.bangalore, S.s), true, "the branch has 15 to confirm"); assert.equal(O.needsMe(R(), WHO.delhi, S.s), false, "Delhi has nothing to do until the parts arrive");
  S.no(cmd("delhi", "ord.receive", { oid: "req_cccccc", lid: "ln_aaaaaa", qty: 1 }), /Only the branch that asked/);
  S.no(cmd("chennai", "ord.receive", { oid: "req_cccccc", lid: "ln_aaaaaa", qty: 1 }), /Only the branch that asked/);
  S.no(cmd("bangalore", "ord.receive", { oid: "req_cccccc", lid: "ln_aaaaaa", qty: 16 }), /Only 15 were sent/);
  S.no(cmd("bangalore", "ord.receive", { oid: "req_cccccc", lid: "ln_aaaaaa", qty: 0 }), /quantity/);
  g("bangalore", "ord.receive", { oid: "req_cccccc", lid: "ln_aaaaaa", qty: 10 }, 50);
  assert.equal(O.orderSummary(R()).progress, "15 of 20 supplied · 10 received");
  // the bought parts arrive and go out
  g("arjun", "ord.arrived", { oid: "po_cccccc" }, 59);
  S.no(cmd("delhi", "ord.supply", { oid: "req_cccccc", lid: "ln_aaaaaa", qty: 6, src: "bought" }), /Only 5 bought/);
  g("delhi", "ord.supply", { oid: "req_cccccc", lid: "ln_aaaaaa", qty: 5, src: "bought" }, 60);
  S.no(cmd("delhi", "ord.supply", { oid: "req_cccccc", lid: "ln_aaaaaa", qty: 1, src: "bought" }), /Only 0 bought/);
  assert.equal(O.orderStage(P(), null, S.s).kind, "done", "Arjun's order is finished once Delhi has passed the parts on");
  assert.equal(O.orderStage(R(), null, S.s).kind, "receive", "all sent, the branch still has 5 to confirm");
  g("bangalore", "ord.receive", { oid: "req_cccccc", lid: "ln_aaaaaa", qty: 10 }, 70);
  assert.equal(O.orderStage(R(), null, S.s).kind, "done"); assert.equal(O.orderStage(R(), null, S.s).label, "Complete");
  assert.equal(O.orderSummary(R()).progress, "20 of 20 supplied · 20 received");
  assert.equal(O.attention(S.s, WHO.bangalore), 0); assert.equal(O.attention(S.s, WHO.delhi), 0);
  assert.ok(R().log.length >= 9, "every step is in the timeline");
}

// ---- privacy: what each person's device ever receives ----
{
  const { S, g, R } = story();
  g("delhi", "ord.answer", { oid: "req_cccccc", note: "Dispatch Monday", lines: [{ lid: "ln_aaaaaa", avail: 15, later: 5, price: DPRICE }, { lid: "ln_bbbbbb", avail: 0, later: 0 }] }, 10);
  g("bangalore", "ord.accept", { oid: "req_cccccc" }, 11);
  g("delhi", "ord.escalate", { rid: "req_cccccc", oid: "po_cccccc", lines: [{ rl: "ln_aaaaaa", lid: "pl_aaaaaa" }] }, 12);
  g("arjun", "ord.sourcing", { oid: "po_cccccc", supplier: SUP }, 13);
  g("arjun", "ord.quote", { oid: "po_cccccc", quotes: [{ lid: "pl_aaaaaa", supplier: SUP, supply: SPRICE, quote: QPRICE }] }, 13);
  g("delhi", "ord.approve", { oid: "po_cccccc" }, 14);
  g("arjun", "ord.purchase", { oid: "po_cccccc", purchaseNo: "PUR-77", arriveAt: "Chennai", expected: t0 + 6 * DAY, note: "by sea" }, 15);
  g("arjun", "pl.add", { supplier: SUP, number: "X-1", name: "Thing", qty: 1, price: SPRICE }, 16);
  g("delhi", "ord.supply", { oid: "req_cccccc", lid: "ln_aaaaaa", qty: 15, src: "stock", note: "AWB 1" }, 17);
  g("arjun", "ord.arrived", { oid: "po_cccccc" }, 18);
  g("delhi", "ord.supply", { oid: "req_cccccc", lid: "ln_aaaaaa", qty: 5, src: "bought" }, 18);
  g("bangalore", "ord.receive", { oid: "req_cccccc", lid: "ln_aaaaaa", qty: 20 }, 19);
  assert.equal(S.log.length, 13, "thirteen accepted actions (asked the supplier, and the shipment arrived, are two of them)");

  // the branch: its request and Delhi's answers, nothing of Arjun's side
  const wireB = JSON.stringify(scoped(WHO.bangalore, S.log)), b = device("bangalore", S.log);
  assert.deepEqual(Object.keys(b.orders), ["req_cccccc"], "no order for Arjun reaches a branch");
  for (const secret of [SUP, "7391", String(QPRICE), "PUR-77", "Chennai", "by sea", "po_cccccc", "pl_aaaaaa", '"quote"', '"supply"', "ord.quote", "ord.escalate", "ord.purchase", "ord.approve"]) assert.ok(!wireB.includes(secret), "Bangalore's data must not contain " + secret);
  assert.equal(b.orders.req_cccccc.lines[0].price, DPRICE, "the branch sees Delhi's price");
  assert.equal(O.orderStage(b.orders.req_cccccc, null, b).kind, "done", "and its request completes on its own device");
  assert.equal(O.orderSummary(b.orders.req_cccccc).progress, "20 of 20 supplied · 20 received");
  const chips = O.lineChips(b.orders.req_cccccc.lines[0], null, b.orders.req_cccccc, b, "branch").map((c) => c.text).join(" | ");
  assert.ok(!/Arjun|Chennai|purchas/i.test(chips), "the branch's chips never mention Arjun's side: " + chips);
  // another branch sees nothing at all
  assert.equal(Object.keys(device("chennai", S.log).orders || {}).length, 0);
  // Delhi: both orders, linked, with the quote price but not the supplier or supply price
  const d = device("delhi", S.log), wireD = JSON.stringify(scoped(WHO.delhi, S.log));
  assert.deepEqual(Object.keys(d.orders).sort(), ["po_cccccc", "req_cccccc"]);
  for (const secret of [SUP, "7391", "X-1"]) assert.ok(!wireD.includes(secret), "Delhi must not receive " + secret);
  assert.equal(d.orders.po_cccccc.lines[0].quote, QPRICE); assert.equal(d.orders.po_cccccc.lines[0].supply, null);
  assert.equal(O.linkedLine(d, d.orders.req_cccccc.lines[0]).purchaseNo, "PUR-77", "Delhi can follow the link to Arjun's purchase");
  // Management: everything except Arjun's secrets and price list
  const m = device("manager", S.log), wireM = JSON.stringify(scoped(WHO.manager, S.log));
  assert.deepEqual(Object.keys(m.orders).sort(), ["po_cccccc", "req_cccccc"]);
  for (const secret of [SUP, "7391"]) assert.ok(wireM.includes(secret), "Management (the owner) receives " + secret); assert.ok(m.prices.length >= 2, "and the price list");
  // Arjun: his order with everything, and he can see the request's data too but it is not listed for him
  const a = device("arjun", S.log);
  assert.equal(a.orders.po_cccccc.lines[0].supply, SPRICE); assert.ok(a.prices.length >= 2);
  assert.deepEqual(O.visibleOrders(a, WHO.arjun).map((o) => o.id), ["po_cccccc"]);
  // the same completed story reads the same everywhere
  for (const st of [d, m, a]) assert.equal(O.orderStage(st.orders.req_cccccc, null, st).kind, "done");
}

// ---- cancelling, withdrawing from Arjun, revising ----
{
  const { S, g, R, P } = story();
  // the branch cancels its own request before Delhi has answered
  S.no(cmd("chennai", "ord.cancel", { oid: "req_cccccc" }), /Only Delhi can cancel/);
  S.no(cmd("bangalore", "ord.cancel", { oid: "req_cccccc", lid: "ln_aaaaaa" }), /Only Delhi can cancel a single part/);
  const s2 = server(); raise(s2, "req_eeeeee", [line("ln_aaaaaa", "A-1", "Belt", 4)]);
  s2.ok(cmd("bangalore", "ord.cancel", { oid: "req_eeeeee" })); assert.equal(O.orderStage(s2.s.orders.req_eeeeee).kind, "cancelled");
  // answer, escalate, then Delhi withdraws from Arjun (later = 0) before the branch accepts
  g("delhi", "ord.answer", { oid: "req_cccccc", lines: [{ lid: "ln_aaaaaa", avail: 15, later: 5, price: DPRICE }, { lid: "ln_bbbbbb", avail: 0, later: 0 }] }, 10);
  g("delhi", "ord.escalate", { rid: "req_cccccc", oid: "po_cccccc", lines: [{ rl: "ln_aaaaaa", lid: "pl_aaaaaa" }] }, 11);
  S.no(cmd("delhi", "ord.answer", { oid: "req_cccccc", lines: [{ lid: "ln_aaaaaa", avail: 15, later: 3, price: DPRICE }, { lid: "ln_bbbbbb", avail: 0, later: 0 }] }), /keep it, or set coming later to 0/);
  g("delhi", "ord.answer", { oid: "req_cccccc", lines: [{ lid: "ln_aaaaaa", avail: 15, later: 5, price: 7900 }, { lid: "ln_bbbbbb", avail: 0, later: 0 }] }, 12); // keeping it is fine: a new price only
  assert.equal(R().lines[0].price, 7900); assert.ok(R().lines[0].link, "the link survives a new price");
  g("arjun", "ord.sourcing", { oid: "po_cccccc", supplier: SUP }, 13);
  g("arjun", "ord.quote", { oid: "po_cccccc", quotes: [{ lid: "pl_aaaaaa", supplier: SUP, supply: SPRICE, quote: QPRICE }] }, 13);
  g("delhi", "ord.approve", { oid: "po_cccccc" }, 14);
  g("delhi", "ord.answer", { oid: "req_cccccc", lines: [{ lid: "ln_aaaaaa", avail: 15, later: 0, price: 7900 }, { lid: "ln_bbbbbb", avail: 0, later: 0 }] }, 15);
  assert.equal(R().lines[0].link, null); assert.equal(R().lines[0].ask, 0); assert.equal(P().lines[0].cancelled, true, "Arjun's order for those 5 is withdrawn");
  assert.equal(O.orderStage(P(), null, S.s).kind, "cancelled"); assert.equal(O.attention(S.s, WHO.arjun), 0);
  assert.equal(O.orderSummary(R()).text, "22 parts · 15 from Delhi stock · 7 not available");
  // the branch accepts; later Delhi asks Arjun again is no longer possible (nothing marked as coming later), cancel still works before dispatch
  g("bangalore", "ord.accept", { oid: "req_cccccc" }, 16);
  g("delhi", "ord.cancel", { oid: "req_cccccc", lid: "ln_aaaaaa" }, 17);
  assert.equal(O.orderStage(R()).label, "Delhi cannot supply this", "only the unavailable fan motors are left once the compressors go");
}
{
  // once Arjun has purchased, neither side can withdraw it
  const { S, g, R } = story();
  g("delhi", "ord.answer", { oid: "req_cccccc", lines: [{ lid: "ln_aaaaaa", avail: 15, later: 5, price: DPRICE }, { lid: "ln_bbbbbb", avail: 0, later: 0 }] }, 10);
  g("delhi", "ord.escalate", { rid: "req_cccccc", oid: "po_cccccc", lines: [{ rl: "ln_aaaaaa", lid: "pl_aaaaaa" }] }, 11);
  g("arjun", "ord.sourcing", { oid: "po_cccccc", supplier: SUP }, 12);
  g("arjun", "ord.quote", { oid: "po_cccccc", quotes: [{ lid: "pl_aaaaaa", supplier: SUP, supply: SPRICE, quote: QPRICE }] }, 12);
  g("delhi", "ord.approve", { oid: "po_cccccc" }, 13);
  g("arjun", "ord.purchase", { oid: "po_cccccc", purchaseNo: "PUR-1", arriveAt: "Delhi", expected: t0 + 3 * DAY }, 14);
  S.no(cmd("delhi", "ord.answer", { oid: "req_cccccc", lines: [{ lid: "ln_aaaaaa", avail: 15, later: 0, price: DPRICE }, { lid: "ln_bbbbbb", avail: 0, later: 0 }] }), /already purchased/);
  S.no(cmd("delhi", "ord.cancel", { oid: "req_cccccc" }), /already purchased/);
  S.no(cmd("bangalore", "ord.cancel", { oid: "req_cccccc" }), /already on its way/);
  // a request nobody can supply closes by itself, and the branch cannot accept it
  const t = server(); raise(t, "req_ffffff", [line("ln_aaaaaa", "A-1", "Belt", 4)]);
  t.ok(cmd("delhi", "ord.answer", { oid: "req_ffffff", note: "Out of stock everywhere", lines: [{ lid: "ln_aaaaaa", avail: 0, later: 0 }] }));
  assert.equal(O.orderStage(t.s.orders.req_ffffff).label, "Delhi cannot supply this");
  t.no(cmd("bangalore", "ord.accept", { oid: "req_ffffff" }), /cannot supply any/);
}

// ---- a request with several lines, answered in full, supplied in parts across both sources ----
{
  const S = server(), g = (u, t, p, m) => S.ok(cmd(u, t, p, m));
  raise(S, "req_gggggg", [line("ln_aaaaaa", "A-1", "Belt", 10), line("ln_bbbbbb", "B-1", "Valve", 4), line("ln_cccccc", "C-1", "Gasket", 6)]);
  g("delhi", "ord.answer", { oid: "req_gggggg", lines: [{ lid: "ln_aaaaaa", avail: 10, later: 0, price: 100 }, { lid: "ln_bbbbbb", avail: 1, later: 3, price: 500 }, { lid: "ln_cccccc", avail: 0, later: 6, price: 50 }] }, 5);
  g("bangalore", "ord.accept", { oid: "req_gggggg" }, 6);
  g("delhi", "ord.escalate", { rid: "req_gggggg", oid: "po_gggggg", lines: [{ rl: "ln_bbbbbb", lid: "pl_bbbbbb" }, { rl: "ln_cccccc", lid: "pl_cccccc" }] }, 7);
  assert.deepEqual(S.s.orders.po_gggggg.lines.map((l) => l.qty), [3, 6]);
  const R = S.s.orders.req_gggggg;
  assert.equal(O.orderSummary(R).text, "20 parts · 11 from Delhi stock · 9 asked of Arjun");
  g("delhi", "ord.supply", { oid: "req_gggggg", lid: "ln_aaaaaa", qty: 10, src: "stock" }, 8);
  g("delhi", "ord.supply", { oid: "req_gggggg", lid: "ln_bbbbbb", qty: 1, src: "stock" }, 8);
  g("arjun", "ord.sourcing", { oid: "po_gggggg", supplier: SUP }, 9);
  g("arjun", "ord.quote", { oid: "po_gggggg", quotes: [{ lid: "pl_bbbbbb", supplier: SUP, supply: 400, quote: 450 }, { lid: "pl_cccccc", supplier: SUP, supply: 30, quote: 35 }] }, 9);
  g("delhi", "ord.approve", { oid: "po_gggggg" }, 10);
  g("arjun", "ord.purchase", { oid: "po_gggggg", purchaseNo: "PUR-9", arriveAt: "Bangalore", expected: t0 + 4 * DAY }, 11);
  g("arjun", "ord.arrived", { oid: "po_gggggg" }, 11);
  g("delhi", "ord.supply", { oid: "req_gggggg", lid: "ln_bbbbbb", qty: 3, src: "bought" }, 12);
  assert.equal(O.orderStage(S.s.orders.po_gggggg, null, S.s).kind, "supply", "the shipment arrived and one line of Arjun's order is still to be passed on");
  g("delhi", "ord.supply", { oid: "req_gggggg", lid: "ln_cccccc", qty: 6, src: "bought" }, 13);
  assert.equal(O.orderStage(S.s.orders.po_gggggg, null, S.s).kind, "done");
  for (const lid of ["ln_aaaaaa", "ln_bbbbbb", "ln_cccccc"]) g("bangalore", "ord.receive", { oid: "req_gggggg", lid, qty: R.lines.find((l) => l.id === lid).stock + R.lines.find((l) => l.id === lid).ask }, 14);
  assert.equal(O.orderStage(R, null, S.s).kind, "done");
  // Management overview
  const ov = O.overview(S.s, t0 + 20 * DAY);
  assert.equal(ov.total, 2); assert.equal(ov.req.count, 1); assert.equal(ov.child.count, 1); assert.equal(ov.ho.count, 0);
  assert.deepEqual(ov.byBranch, { bangalore: { total: 1, open: 0 } }); assert.equal(ov.open, 0);
}

// ---- replay is deterministic: any person's device reaches the same state from the same history ----
{
  const { S, g } = story();
  g("delhi", "ord.answer", { oid: "req_cccccc", lines: [{ lid: "ln_aaaaaa", avail: 15, later: 5, price: DPRICE }, { lid: "ln_bbbbbb", avail: 0, later: 0 }] }, 10);
  g("bangalore", "ord.accept", { oid: "req_cccccc" }, 11);
  const a = JSON.stringify(fold(S.log).state), b = JSON.stringify(fold(S.log.slice()).state);
  assert.equal(a, b);
  // offline actions folded on top (not yet sent: no server time) do not break the state
  const pending = Object.assign(cmd("bangalore", "ord.receive", { oid: "req_cccccc", lid: "ln_aaaaaa", qty: 1 }), { sat: null });
  const r = fold([pending], fold(S.log).state); assert.equal(r.bad.length, 1, "nothing was sent yet, so there is nothing to receive");
}

// ---- found by the independent review ----
{
  const { S, g } = story();
  g("delhi", "ord.answer", { oid: "req_cccccc", lines: [{ lid: "ln_aaaaaa", avail: 15, later: 5, price: DPRICE }, { lid: "ln_bbbbbb", avail: 0, later: 0 }] }, 10);
  g("bangalore", "ord.accept", { oid: "req_cccccc" }, 11);
  g("delhi", "ord.escalate", { rid: "req_cccccc", oid: "po_cccccc", lines: [{ rl: "ln_aaaaaa", lid: "pl_aaaaaa" }] }, 12);
  // object-key names as ids must be refused, never crash the server
  for (const bad of ["constructor", "__proto__", "prototype"]) {
    S.no(cmd("bangalore", "ord.create", { oid: bad, kind: "stock", lines: [line("ln_aaaaaa", "A-1", "Belt", 1)] }), /Invalid order id/);
    S.no(cmd("delhi", "ord.escalate", { rid: "req_cccccc", oid: bad, lines: [{ rl: "ln_aaaaaa", lid: "pl_bbbbbb" }] }), /Invalid order id|already passed/);
    S.no(cmd("delhi", "ord.cancel", { oid: bad }), /Order not found/); S.no(cmd("delhi", "ord.supply", { oid: bad, lid: "x", qty: 1, src: "stock" }), /Order not found/);
    S.no(cmd("bangalore", "ord.receive", { oid: bad, lid: "x", qty: 1 }), /Order not found/); S.no(cmd("arjun", "ord.quote", { oid: bad, quotes: [] }), /Order not found/);
  }
  S.no(cmd("delhi", "ord.escalate", { rid: "req_cccccc", oid: "po_dddddd", lines: [{ rl: "ln_aaaaaa", lid: "__proto__" }] }), /already passed|Invalid part id/);
  assert.equal(branchOf(S.s, cmd("delhi", "ord.cancel", { oid: "constructor" })), "delhi", "no crash on a stray id");
  g("arjun", "ord.sourcing", { oid: "po_cccccc", supplier: SUP }, 13);
  g("arjun", "ord.quote", { oid: "po_cccccc", quotes: [{ lid: "pl_aaaaaa", supplier: SUP, supply: SPRICE, quote: QPRICE }] }, 13);
  g("delhi", "ord.approve", { oid: "po_cccccc" }, 14);
  g("arjun", "ord.purchase", { oid: "po_cccccc", purchaseNo: "PUR-5", arriveAt: "Chennai", expected: t0 + 4 * DAY }, 15);
  // a branch that cancels after Arjun bought is told nothing about Arjun
  const e = validate(S.s, cmd("bangalore", "ord.cancel", { oid: "req_cccccc" }), true);
  assert.match(e, /already on its way/); assert.doesNotMatch(e, /Arjun|purchas/i, "a branch is never told about Arjun's side");
  assert.match(validate(S.s, cmd("delhi", "ord.cancel", { oid: "req_cccccc" }), true), /Arjun has already purchased/, "Delhi may be told");
  // a branch device (which never receives Arjun's order or the link) reads the right stage as the request moves on
  g("delhi", "ord.supply", { oid: "req_cccccc", lid: "ln_aaaaaa", qty: 15, src: "stock" }, 20);
  const b1 = device("bangalore", S.log), st1 = O.orderStage(b1.orders.req_cccccc, null, b1, "branch");
  assert.notEqual(st1.kind, "escalate", "the branch is not told 'Delhi to arrange the rest' just because it cannot see the link");
  assert.equal(st1.kind, "arriving"); assert.equal(st1.label, "Waiting for the rest of the parts");
  g("arjun", "ord.arrived", { oid: "po_cccccc" }, 21);
  g("delhi", "ord.supply", { oid: "req_cccccc", lid: "ln_aaaaaa", qty: 5, src: "bought" }, 21);
  const b2 = device("bangalore", S.log); assert.equal(O.orderStage(b2.orders.req_cccccc, null, b2, "branch").kind, "receive", "all dispatched: the branch confirms receipt");
  g("bangalore", "ord.receive", { oid: "req_cccccc", lid: "ln_aaaaaa", qty: 20 }, 22);
  const b3 = device("bangalore", S.log); assert.equal(O.orderStage(b3.orders.req_cccccc, null, b3, "branch").kind, "done");
}

console.log("REQUESTS PASSED");
