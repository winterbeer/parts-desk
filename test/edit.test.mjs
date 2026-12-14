// Anyone involved can add to or fix an order or a claim later; every edit is on the timeline.
import assert from "node:assert/strict";
import { fill } from "./fill.mjs";
import { emptyState, apply, validate, fold, redactFor, alertRoles } from "../public/core.js";
import * as O from "../public/orders.js";
O.setSpares("Arjun");
let n = 0; const t0 = Date.UTC(2026, 10, 25, 5, 0, 0);
const cmd = (...a) => fill(cmd0(...a)); const cmd0 = (by, role, type, p, min = 0, branch) => { n++; const at = t0 + min * 60000; return { id: "c" + n, type, p, by, role, at, sat: at, branch: role === "service" ? (branch || "delhi") : null }; };
const s = emptyState(), cs = [];
const ok = (c) => { assert.equal(apply(s, c, true), "", c.type + " by " + c.by); cs.push(c); };
const no = (c, re) => assert.match(validate(s, c, true), re, c.type + " by " + c.by);
const ln = (lid, no2, q, stock) => ({ lid, number: no2, name: "Part " + no2, qty: q, stock: stock || 0, machine: "" });

// ---- Delhi's order for Arjun ----
ok(cmd("delhi", "service", "ord.create", { oid: "ord_aaaaaa", kind: "po", poNo: "P1", customer: { name: "Acme" }, lines: [ln("ln_aaaaaa", "A-1", 2), ln("ln_bbbbbb", "B-2", 1)] }, 0));
const O1 = () => s.orders.ord_aaaaaa, L = (id) => O1().lines.find((l) => l.id === id);
no(cmd("tirupur", "service", "ord.edit", { oid: "ord_aaaaaa", notes: "x" }, 1, "tirupur"), /cannot edit/);
no(cmd("delhi", "service", "ord.edit", { oid: "ord_aaaaaa" }, 1), /Nothing was changed/);
no(cmd("delhi", "service", "ord.edit", { oid: "ord_aaaaaa", poNo: "" }, 1), /PO number/);
no(cmd("delhi", "service", "ord.edit", { oid: "ord_aaaaaa", lines: [{ lid: "ln_aaaaaa", number: "", name: "", qty: 2 }] }, 1), /part number or a part name/);
no(cmd("delhi", "service", "ord.edit", { oid: "ord_aaaaaa", add: [ln("ln_aaaaaa", "dup", 1)] }, 1), /Invalid part id/);
ok(cmd("delhi", "service", "ord.edit", { oid: "ord_aaaaaa", poNo: "P1-REV", customer: { phone: "9999999999" }, notes: "urgent", lines: [{ lid: "ln_aaaaaa", number: "A-1X", name: "Belt", qty: 3, stock: 1 }], add: [ln("ln_cccccc", "C-3", 4)] }, 2));
assert.equal(O1().poNo, "P1-REV"); assert.equal(O1().customer.phone, "9999999999"); assert.equal(O1().customer.name, "Acme"); assert.equal(O1().notes, "urgent");
assert.equal(L("ln_aaaaaa").qty, 3); assert.equal(L("ln_aaaaaa").ask, 2); assert.equal(L("ln_cccccc").bstatus, "asked"); assert.equal(O1().lines.length, 3);
assert.match(O1().log.slice(-1)[0].text, /^Edited: PO number P1 to P1-REV/);
// Arjun can edit a Delhi order too; Management too
no(cmd("arjun", "spares", "ord.edit", { oid: "ord_aaaaaa", notes: "urgent, customer waiting" }, 3), /Only Delhi, or the branch/); // Spares does not edit what Delhi filled in
no(cmd("dev", "spares", "ord.edit", { oid: "ord_aaaaaa", notes: "x" }, 3), /Only Delhi, or the branch/); // Dev is Spares too: same rules as Arjun
ok(cmd("boss", "manager", "ord.edit", { oid: "ord_aaaaaa", notes: "urgent, checked by Management" }, 4));
// once quoted a part is locked, but new parts and the header stay open
ok(cmd("arjun", "spares", "ord.sourcing", { oid: "ord_aaaaaa", suppliers: ["S"], lids: ["ln_aaaaaa"] }, 5));
no(cmd("delhi", "service", "ord.edit", { oid: "ord_aaaaaa", lines: [{ lid: "ln_aaaaaa", number: "A", name: "Belt", qty: 9 }] }, 6), /already quoted or supplied/);
ok(cmd("delhi", "service", "ord.edit", { oid: "ord_aaaaaa", lines: [{ lid: "ln_bbbbbb", number: "B-2", name: "Motor", qty: 5 }], add: [ln("ln_dddddd", "D-4", 1)] }, 7));
assert.equal(L("ln_bbbbbb").qty, 5); assert.equal(L("ln_dddddd").bstatus, "asked");

// ---- a branch's request ----
ok(cmd("tirupur", "service", "ord.create", { oid: "req_aaaaaa", kind: "po", poNo: "T9", customer: { name: "Sunil" }, lines: [ln("ln_aaaaaa", "N-1", 3)] }, 10, "tirupur"));
no(cmd("bangalore", "service", "ord.edit", { oid: "req_aaaaaa", notes: "x" }, 11, "bangalore"), /cannot edit/);
no(cmd("arjun", "spares", "ord.edit", { oid: "req_aaaaaa", notes: "x" }, 11), /Only Delhi, or the branch/);
ok(cmd("tirupur", "service", "ord.edit", { oid: "req_aaaaaa", add: [ln("ln_bbbbbb", "N-2", 2)], lines: [{ lid: "ln_aaaaaa", number: "N-1", name: "Needle", qty: 4 }] }, 12, "tirupur"));
assert.equal(s.orders.req_aaaaaa.lines.length, 2);
ok(cmd("delhi", "service", "ord.answer", { oid: "req_aaaaaa", cur: "INR", lines: [{ lid: "ln_aaaaaa", avail: 0, later: 4, price: 5 }, { lid: "ln_bbbbbb", avail: 0, later: 2, price: 7 }] }, 13));
no(cmd("tirupur", "service", "ord.edit", { oid: "req_aaaaaa", lines: [{ lid: "ln_aaaaaa", number: "N", name: "Needle", qty: 9 }] }, 14, "tirupur"), /Delhi has answered/);
no(cmd("tirupur", "service", "ord.edit", { oid: "req_aaaaaa", add: [ln("ln_cccccc", "N-3", 1)] }, 14, "tirupur"), /Delhi has answered/);
ok(cmd("tirupur", "service", "ord.edit", { oid: "req_aaaaaa", notes: "ship by Friday" }, 14, "tirupur")); // header stays open
ok(cmd("delhi", "service", "ord.edit", { oid: "req_aaaaaa", customer: { company: "Sunil Textiles" } }, 15));
assert.equal(s.orders.req_aaaaaa.customer.company, "Sunil Textiles");
const E = cmd("tirupur", "service", "ord.edit", { oid: "req_aaaaaa", notes: "z" }, 16, "tirupur");
assert.equal(O.branchOf(s, E), "tirupur");
assert.equal(O.skipSpares(s, E), true, "Spares is not bothered about a branch request");
assert.deepEqual(Object.keys(redactFor(E, "service").p).sort(), ["notes", "oid"]);
assert.ok(alertRoles("ord.edit").includes("service") && alertRoles("ord.edit").includes("spares"));

// ---- claims ----
const claim = { ticketId: "TK-1", claimNo: "CL-1", customer: { name: "Rakesh", phone: "9876543210", company: "R Ltd", address: "Tirupur" }, machines: [{ mid: "mc_aaaaaa", model: "BK-200", serial: "S1", installedOn: t0 - 86400e3 * 30, parts: [{ pid: "pt_aaaaaa", name: "Belt", number: "B-1", qty: 1, img: ["im_aaaaaa", "im_bbbbbb"] }] }] };
ok(cmd("tirupur", "service", "ticket.request", claim, 20, "tirupur"));
const T = () => s.tickets["TK-1"], X = () => s.parts.pt_aaaaaa;
no(cmd("chennai", "service", "ticket.edit", { ticketId: "TK-1", notes: "x" }, 21, "chennai"), /belongs to the/);
no(cmd("tirupur", "service", "ticket.edit", { ticketId: "TK-1" }, 21, "tirupur"), /Nothing was changed/);
no(cmd("tirupur", "service", "ticket.edit", { ticketId: "TK-1", claimNo: "" }, 21, "tirupur"), /claim number/);
no(cmd("tirupur", "service", "ticket.edit", { ticketId: "TK-1", customer: { phone: "12" } }, 21, "tirupur"), /valid customer phone/);
ok(cmd("tirupur", "service", "ticket.edit", { ticketId: "TK-1", claimNo: "CL-1B", customer: { phone: "9000000001", address: "Tirupur, Gandhi Rd" }, notes: "customer is waiting" }, 22, "tirupur"));
assert.equal(T().claimNo, "CL-1B"); assert.equal(T().customer.phone, "9000000001"); assert.equal(T().customer.name, "Rakesh"); assert.equal(T().notes, "customer is waiting");
no(cmd("arjun", "spares", "ticket.edit", { ticketId: "TK-1", notes: "customer is waiting; call first" }, 23), /Only the branch that raised the claim/);
no(cmd("dev", "spares", "part.edit", { pid: "pt_aaaaaa", name: "Belt X", number: "B-1", qty: 1 }, 23), /Only the branch that raised the claim/);
ok(cmd("boss", "manager", "ticket.edit", { ticketId: "TK-1", notes: "waiting" }, 24));
// parts
no(cmd("tirupur", "service", "part.edit", { pid: "pt_aaaaaa", name: "", number: "B-1", qty: 1 }, 25, "tirupur"), /needs a name/);
no(cmd("tirupur", "service", "part.edit", { pid: "pt_aaaaaa", name: "Belt", number: "B-1", qty: 0 }, 25, "tirupur"), /quantity/);
no(cmd("tirupur", "service", "part.edit", { pid: "pt_aaaaaa", name: "Belt", number: "B-1", qty: 1 }, 25, "tirupur"), /Nothing was changed/);
ok(cmd("arjun", "spares", "part.confirm", { pid: "pt_aaaaaa", note: "" }, 25));
ok(cmd("tirupur", "service", "part.edit", { pid: "pt_aaaaaa", name: "Drive belt", number: "B-1A", qty: 2 }, 26, "tirupur"));
assert.equal(X().name, "Drive belt"); assert.equal(X().qty, 2); assert.equal(X().confirmedAt, null, "Spares has to confirm the changed part again");
assert.match(s.log.slice(-1)[0].text, /^Part edited: name Belt to Drive belt/);
// more parts on the same claim: already possible with a new request on the same ticket
ok(cmd("tirupur", "service", "ticket.request", { ticketId: "TK-1", machines: [{ mid: "mc_aaaaaa", parts: [{ pid: "pt_bbbbbb", name: "Fan", number: "F-1", qty: 1, img: ["im_cccccc", "im_dddddd"] }] }] }, 27, "tirupur"));
assert.equal(Object.values(s.parts).filter((x) => x.ticketId === "TK-1").length, 2);
// once Spares has started, the part is locked
ok(cmd("arjun", "spares", "part.in_stock", { pid: "pt_bbbbbb" }, 28));
no(cmd("tirupur", "service", "part.edit", { pid: "pt_bbbbbb", name: "Fan 2", number: "F-1", qty: 1 }, 29, "tirupur"), /Not possible/);
assert.ok(alertRoles("ticket.edit").includes("spares") && alertRoles("part.edit").includes("service"));
assert.equal(fold(cs).bad.length, 0, "the whole history replays");
// ---- chat with photos on an order ----
no(cmd("tirupur", "service", "ord.msg", { oid: "ord_aaaaaa", text: "hi" }, 40, "tirupur"), /cannot write/);
no(cmd("arjun", "spares", "ord.msg", { oid: "req_aaaaaa", text: "hi" }, 40), /cannot write/);
no(cmd("boss", "manager", "ord.msg", { oid: "ord_aaaaaa", text: "hi" }, 40), /cannot write/);
no(cmd("delhi", "service", "ord.msg", { oid: "ord_aaaaaa", text: "" }, 40), /Write a message/);
no(cmd("delhi", "service", "ord.msg", { oid: "ord_aaaaaa", text: "x", img: ["a","b","c","d"] }, 40), /Invalid photo/);
ok(cmd("delhi", "service", "ord.msg", { oid: "ord_aaaaaa", text: "Is the belt the right size?", img: ["im_aaaaaa"] }, 41));
ok(cmd("arjun", "spares", "ord.msg", { oid: "ord_aaaaaa", text: "", img: ["im_bbbbbb", "im_cccccc"] }, 42));
assert.equal(s.orders.ord_aaaaaa.chat.length, 2); assert.equal(s.orders.ord_aaaaaa.chat[1].img.length, 2);
ok(cmd("tirupur", "service", "ord.msg", { oid: "req_aaaaaa", text: "any news?" }, 43, "tirupur"));
ok(cmd("delhi", "service", "ord.msg", { oid: "req_aaaaaa", text: "tomorrow" }, 44));
assert.deepEqual(Object.keys(redactFor(cmd("arjun", "spares", "ord.msg", { oid: "ord_aaaaaa", text: "x", secret: 1 }), "service").p).sort(), ["oid", "text"]);
assert.ok(alertRoles("ord.msg").includes("service") && alertRoles("ord.msg").includes("spares"));
assert.equal(fold(cs).bad.length, 0, "history replays with chat");
// ---- every new part needs a brand, a recommended quantity and how it sells ----
const raw = (l, extra) => cmd0("delhi", "service", "ord.create", Object.assign({ oid: "ord_zzzzzz", kind: "po", poNo: "D-1", receivedAt: t0, customer: { name: "D" }, lines: [l] }, extra || {}), 60);
const base = { lid: "ln_zzzzzz", number: "Z-1", name: "Zed", qty: 2, stock: 0, machine: "" };
no(raw(base), /enter the brand/);
no(raw(Object.assign({}, base, { brand: "Benky" })), /recommended quantity/);
no(raw(Object.assign({}, base, { brand: "Benky", recQty: 0 })), /recommended quantity/);
no(raw(Object.assign({}, base, { brand: "Benky", recQty: 10 })), /Low, Moderate or High/);
no(raw(Object.assign({}, base, { brand: "Benky", recQty: 10, sells: "huge" })), /Low, Moderate or High/);
const good = raw(Object.assign({}, base, { brand: "Benky", recQty: 10, sells: "high" }));
ok(good);
assert.equal(s.orders.ord_zzzzzz.lines[0].recQty, 10); assert.equal(s.orders.ord_zzzzzz.lines[0].sells, "high"); assert.equal(s.orders.ord_zzzzzz.lines[0].brand, "Benky");
no(cmd0("delhi", "service", "ord.edit", { oid: "ord_zzzzzz", add: [{ lid: "ln_yyyyyy", number: "Y", name: "Why", qty: 1, stock: 0 }] }, 61), /enter the brand/);
ok(cmd0("delhi", "service", "ord.edit", { oid: "ord_zzzzzz", add: [{ lid: "ln_yyyyyy", number: "Y", name: "Why", qty: 1, stock: 0, brand: "Juita", recQty: 3, sells: "low" }] }, 62));
// only the person who raised the order fills the recommended quantity: Spares and Management cannot
no(cmd0("arjun", "spares", "ord.edit", { oid: "ord_zzzzzz", lines: [{ lid: "ln_zzzzzz", number: "Z-1", name: "Zed", qty: 2, brand: "Benky", recQty: 99, sells: "high" }] }, 63), /Only Delhi, or the branch/);
no(cmd0("arjun", "spares", "ord.edit", { oid: "ord_zzzzzz", add: [{ lid: "ln_xxxxxx", number: "X", name: "Ex", qty: 1, brand: "B", recQty: 1, sells: "low" }] }, 63), /Only Delhi, or the branch/);
no(cmd0("boss", "manager", "ord.edit", { oid: "ord_zzzzzz", lines: [{ lid: "ln_zzzzzz", number: "Z-1", name: "Zed", qty: 2, brand: "Benky", recQty: 99, sells: "high" }] }, 63), /only Delhi or the branch/);
no(cmd0("arjun", "spares", "ord.edit", { oid: "ord_zzzzzz", lines: [{ lid: "ln_zzzzzz", number: "Z-1", name: "Zed 2", qty: 2, brand: "Benky", recQty: 10, sells: "high" }] }, 64), /Only Delhi, or the branch/); // Arjun and Dev do not fix details at all
// history written before this rule still replays
const old = fold([raw(base)]); assert.equal(old.bad.length, 0, "an old order without these details still replays"); assert.equal(old.state.orders.ord_zzzzzz.lines[0].sells, "");
// older history, where Spares did edit a claim, still replays
{
  const s3 = emptyState(), mk = (by, role, type, p, branch) => ({ id: "o" + Math.random(), type, p, by, role, at: t0, sat: t0, branch });
  assert.equal(apply(s3, mk("tirupur", "service", "ticket.request", claim, "tirupur"), false), "");
  assert.equal(apply(s3, mk("arjun", "spares", "ticket.edit", { ticketId: "TK-1", notes: "old edit by Spares" }, null), false), "", "an old edit by Spares still replays");
  assert.equal(s3.tickets["TK-1"].notes, "old edit by Spares");
}
console.log("EDIT PASSED");
