// The parts board (every part of every order, by branch and brand) and the company list (type one name, the rest fills in).
import assert from "node:assert/strict";
import { fill } from "./fill.mjs";
import { emptyState, apply, validate, fold, redactFor, branchOf } from "../public/core.js";
import * as O from "../public/orders.js";
O.setSpares("Arjun");

let n = 0; const t0 = Date.UTC(2026, 10, 19, 5, 0, 0), DAY = 86400e3;
const cmd = (...a) => fill(cmd0(...a)); const cmd0 = (by, role, type, p, min = 0, branch) => { n++; const at = t0 + min * 60000; return { id: "c" + n, type, p, by, role, at, sat: at, branch: role === "service" ? (branch || "delhi") : null }; };
const line = (lid, number, name, qty, extra) => Object.assign({ lid, number, name, qty, stock: 0, machine: "" }, extra || {});
const s = emptyState(), cs = [];
const ok = (c) => { assert.equal(apply(s, c, true), "", c.type + " by " + c.by); cs.push(c); };
const no = (c, re) => assert.match(validate(s, c, true), re, c.type + " by " + c.by + " should be rejected");

// Delhi raises POs for different branches; a branch asks Delhi; one part's brand comes from its machine
ok(cmd("delhi", "service", "ord.create", { oid: "ord_aaaaaa", forBranch: "bangalore", kind: "po", poNo: "PO-1", customer: { name: "Bharat", company: "Sunrise Exports", phone: "9000000011", address: "Tech park" },
  lines: [line("ln_aaaaaa", "CMP-1", "Compressor", 2, { brand: "Benky" }), line("ln_bbbbbb", "FM-2", "Fan motor", 1, { machine: "Juita JTK6-60", brand: "" }), line("ln_cccccc", "BT-3", "Belt", 5, { machine: "benky BK-200" })] }, 0));
ok(cmd("delhi", "service", "ord.create", { oid: "ord_bbbbbb", forBranch: "chennai", intent: "inquiry", kind: "po", poNo: "PO-2", customer: { name: "Sanjay", company: "Acme Group & Co" }, lines: [line("ln_aaaaaa", "SM-9", "Suction motor", 3, { brand: "Juita" })] }, 1));
ok(cmd("delhi", "service", "ord.create", { oid: "ord_cccccc", kind: "stock", lines: [line("ln_aaaaaa", "ST-1", "Stock belt", 4)] }, 2));      // no branch given: Delhi's own
ok(cmd("tirupur", "service", "ord.create", { oid: "req_aaaaaa", kind: "po", poNo: "T-7", customer: { name: "Sunil", company: "Coastal Knits" }, lines: [line("ln_aaaaaa", "NE-4", "Needle", 20, { brand: "Benky" })] }, 3, "tirupur"));
assert.equal(s.orders.ord_aaaaaa.forBranch, "bangalore"); assert.equal(s.orders.ord_cccccc.forBranch, "delhi"); assert.equal(s.orders.req_aaaaaa.forBranch, "tirupur");
no(cmd("delhi", "service", "ord.create", { oid: "ord_dddddd", kind: "stock", forBranch: "Bangalore!", lines: [line("ln_aaaaaa", "X", "Y", 1)] }), /^$/);   // a junk branch falls back to Delhi, never breaks
assert.equal(s.orders.ord_aaaaaa.lines[0].brand, "Benky");
// brand falls back to the first word of the machine
assert.deepEqual(s.orders.ord_aaaaaa.lines.map((l) => O.brandOf(l)), ["Benky", "Juita", "benky"]);

// the board: one row per part, for what each person may see
const rowsFor = (me) => O.boardRows(s, me);
const delhi = { role: "service", branch: "delhi" }, arjun = { role: "spares" }, tirupur = { role: "service", branch: "tirupur" }, manager = { role: "manager" };
assert.equal(rowsFor(delhi).length, 3 + 1 + 1 + 1, "Delhi sees every part of every order and request");
assert.equal(rowsFor(arjun).filter((r) => r.o.origin === "branch").length, 0, "Spares only works on Delhi's orders");
assert.equal(rowsFor(manager).length, 6, "Management sees all");
const branches = (me) => [...new Set(rowsFor(me).map((r) => r.branch))].sort();
assert.deepEqual(branches(delhi), ["bangalore", "chennai", "delhi", "tirupur"]);
// brand filter across every PO (case does not matter once grouped by the screen)
const benky = rowsFor(delhi).filter((r) => r.brand.toLowerCase() === "benky").map((r) => r.o.poNo + ":" + r.l.number).sort();
assert.deepEqual(benky, ["PO-1:BT-3", "PO-1:CMP-1", "T-7:NE-4"], "all Benky parts across POs and requests");
// status of each part
const prog = (poNo, no) => O.lineProgress(...(() => { const r = rowsFor(delhi).find((x) => x.o.poNo === poNo && x.l.number === no); return [r.o, r.l, s]; })());
assert.deepEqual([prog("PO-1", "CMP-1").key, prog("PO-1", "CMP-1").who], ["price", "Arjun"]);
ok(cmd("arjun", "spares", "ord.sourcing", { oid: "ord_aaaaaa", suppliers: ["A", "B"] }, 4));
assert.equal(prog("PO-1", "CMP-1").label, "With the suppliers");
ok(cmd("arjun", "spares", "ord.quote", { oid: "ord_aaaaaa", quotes: [{ lid: "ln_aaaaaa", offers: [{ supplier: "A", price: 5, cur: "USD" }, { supplier: "B", price: 6, cur: "USD" }], best: 0, quote: 700, quoteCur: "INR" }] }, 5));
assert.deepEqual([prog("PO-1", "CMP-1").key, prog("PO-1", "CMP-1").who], ["quoted", "Delhi"]);
assert.deepEqual([prog("PO-2", "SM-9").key, prog("PO-2", "SM-9").who], ["price", "Arjun"]);
ok(cmd("delhi", "service", "ord.answer", { oid: "req_aaaaaa", cur: "INR", lines: [{ lid: "ln_aaaaaa", avail: 20, later: 0, price: 3 }] }, 6));
assert.equal(prog("T-7", "NE-4").key, "quoted"); assert.match(prog("T-7", "NE-4").label, /branch to accept/);
ok(cmd("delhi", "service", "ord.convert", { oid: "ord_bbbbbb" }, 7));
assert.equal(O.boardRows(s, delhi).find((r) => r.o.poNo === "PO-2").o.intent, "order");
// the statuses used by the filter are all known
const keys = new Set(rowsFor(delhi).map((r) => r.prog.key)); for (const k of keys) assert.ok(O.BOARD_STATUS.some((x) => x[0] === k), "status " + k + " is in the filter");
assert.equal(fold(cs).bad.length, 0);
// a branch device (redacted copies) still builds the board for its own request
const tdev = fold(cs.filter((c) => !c.type.startsWith("ord.") || c.p.oid === "req_aaaaaa").map((c) => redactFor(c, "service"))).state;
assert.deepEqual(O.boardRows(tdev, tirupur).map((r) => r.l.number), ["NE-4"]);

// ---- the company list ----
let list = O.companies(s);
const co = (t) => list.find((e) => O.matchCompany([e], t));
assert.ok(list.some((e) => e.company === "Sunrise Exports" && e.contact === "Bharat" && e.phone === "9000000011" && e.address === "Tech park"), "learnt from the first order");
assert.ok(O.matchCompany(list, "sunrise exports"), "capitals do not matter"); assert.ok(O.matchCompany(list, "SUNRISE-EXPORTS")); assert.ok(O.matchCompany(list, "bharat"), "or the contact person");
assert.equal(O.matchCompany(list, "nobody at all"), null); assert.equal(O.matchCompany(list, "a"), null);
// a ticket's customer is learnt too, and the newest details win field by field
const tk = emptyState(); tk.tickets = { T1: { ticketId: "T1", createdAt: t0, customer: { name: "Bharat", phone: "1111111111", company: "Sunrise Exports", address: "Old road" } }, T2: { ticketId: "T2", createdAt: t0 + DAY, customer: { name: "Bharat K", phone: "", company: "Sunrise Exports", address: "New road" } } };
const e1 = O.companies(tk)[0]; assert.deepEqual([e1.company, e1.contact, e1.phone, e1.address, e1.uses], ["Sunrise Exports", "Bharat K", "1111111111", "New road", 2], "newest wins, blanks keep the older value");
// editing one: a saved entry replaces what was learnt
no(cmd("boss", "manager", "cm.save", { company: "X" }), /Only Delhi, a branch or Spares/);
no(cmd("delhi", "service", "cm.save", { company: "", name: "" }), /company name/);
no(cmd("delhi", "service", "cm.save", { company: "X", phone: "12" }), /valid phone/);
const save = cmd("delhi", "service", "cm.save", { company: "Sunrise Exports", name: "Bharat Kumar", phone: "9000000022", address: "Plot 5, Tech Park" }, 10);
ok(save);
list = O.companies(s); const sh = list.find((e) => e.key === "sunriseexports");
assert.deepEqual([sh.contact, sh.phone, sh.address, sh.saved], ["Bharat Kumar", "9000000022", "Plot 5, Tech Park", true]);
ok(cmd("arjun", "spares", "cm.save", { company: "New Customer Ltd", name: "Raj", phone: "9876543210", address: "Pune" }, 11));   // pre-registered before any order
assert.ok(O.matchCompany(O.companies(s), "new customer ltd"));
assert.equal(branchOf(s, Object.assign({}, save, { branch: "delhi" })), "delhi", "a saved company belongs to the branch that saved it");
assert.equal(branchOf(s, cmd("arjun", "spares", "cm.save", { company: "Z" })), null);
assert.deepEqual(redactFor(save, "service").p, save.p, "the fields survive for the people who receive it");
assert.equal(fold(cs).bad.length, 0, "the whole history replays");
console.log("BOARD PASSED");
