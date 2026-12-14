// Orders: Chennai and Tirupur ask Bangalore, Ludhiana asks Delhi. A hub answers its own branches and asks its own region's Spares; South can ask the North desk for help.
import assert from "node:assert/strict";
import { fill } from "./fill.mjs";
import { emptyState, apply, validate, fold, branchOf, deskView } from "../public/core.js";
import * as O from "../public/orders.js";
O.setSpares("Arjun");
let n = 0; const t0 = Date.UTC(2026, 11, 3, 5, 0, 0);
const cmd = (by, role, type, p, min, branch) => { n++; const at = t0 + min * 60000; return fill({ id: "oh" + n, type, p, by, role, at, sat: at, branch: role === "manager" ? null : branch || null }); };
const s = emptyState(), cs = [];
const ok = (c) => { assert.equal(apply(s, c, true), "", c.type + " by " + c.by); cs.push(Object.assign({}, c, { branch: branchOf(s, c) })); };
const no = (c, re) => assert.match(validate(s, c, true), re, c.type + " by " + c.by);
const ln = (lid, q, name = "Belt") => ({ lid, number: "A-" + lid, name, qty: q, machine: "BK" });
const req = (oid, lid, br, min) => cmd(br + "1", "service", "ord.create", { oid, kind: "po", poNo: "PO-" + oid, customer: { name: "Zed" }, lines: [ln(lid, 4)] }, min, br);
const ans = (oid, lid) => ({ oid, note: "ok", lines: [{ lid, avail: 1, later: 3, price: 100 }] });

// a Chennai request belongs to Bangalore; Delhi cannot answer it
ok(req("req_chn001", "ln_aaaaa1", "chennai", 0));
assert.equal(O.hubOfOrder(s.orders.req_chn001), "bangalore");
no(cmd("nikhil", "service", "ord.answer", ans("req_chn001", "ln_aaaaa1"), 1, "delhi"), /Bangalore desk/);
ok(cmd("rohan", "service", "ord.answer", ans("req_chn001", "ln_aaaaa1"), 1, "bangalore"));
ok(cmd("chn1", "service", "ord.accept", { oid: "req_chn001" }, 2, "chennai"));
// Bangalore asks its own Spares for the rest: the order for Spares is Bangalore's, in the south
no(cmd("nikhil", "service", "ord.escalate", { rid: "req_chn001", oid: "po_chn0001", lines: [{ rl: "ln_aaaaa1", lid: "pl_aaaaa1" }] }, 3, "delhi"), /Bangalore desk/);
const esc = cmd("rohan", "service", "ord.escalate", { rid: "req_chn001", oid: "po_chn0001", lines: [{ rl: "ln_aaaaa1", lid: "pl_aaaaa1" }] }, 3, "bangalore"); ok(esc);
assert.equal(s.orders.po_chn0001.branch, "bangalore"); assert.equal(cs[cs.length - 1].branch, "bangalore", "branch Chennai never receives it");
assert.equal(O.orderRegion(s.orders.po_chn0001), "south");
// only the South desk answers it; Arjun (north) cannot
no(cmd("arjun", "spares", "ord.update", { oid: "po_chn0001", text: "checking" }, 4, null), /South Spares desk/);
ok(cmd("rohan", "spares", "ord.update", { oid: "po_chn0001", text: "asking suppliers" }, 4, "bangalore"));
// South asks the North desk for help; then Arjun can act and South cannot
no(cmd("rohan", "spares", "ord.forward", { oid: "po_chn0001", reason: "" }, 5, "bangalore"), /Say why/);
no(cmd("arjun", "spares", "ord.forward", { oid: "po_chn0001", reason: "need help" }, 5, null), /South Spares desk|Only the South/);
ok(cmd("rohan", "spares", "ord.forward", { oid: "po_chn0001", reason: "No southern supplier" }, 5, "bangalore"));
assert.equal(O.orderRegion(s.orders.po_chn0001), "north");
ok(cmd("arjun", "spares", "ord.update", { oid: "po_chn0001", text: "Delhi will quote" }, 6, null));
no(cmd("rohan", "spares", "ord.update", { oid: "po_chn0001", text: "again" }, 7, "bangalore"), /North Spares desk/);
no(cmd("rohan", "spares", "ord.forward", { oid: "po_chn0001", reason: "again again" }, 7, "bangalore"), /Already|North Spares desk/);
assert.match(s.orders.po_chn0001.log.map((e) => e.text).join("|"), /asked the North desk for help: No southern supplier/);

// a Ludhiana request belongs to Delhi; Bangalore cannot answer it
ok(req("req_lud001", "ln_bbbbb1", "ludhiana", 10));
assert.equal(O.hubOfOrder(s.orders.req_lud001), "delhi");
no(cmd("rohan", "service", "ord.answer", ans("req_lud001", "ln_bbbbb1"), 11, "bangalore"), /Delhi desk/);
ok(cmd("nikhil", "service", "ord.answer", ans("req_lud001", "ln_bbbbb1"), 11, "delhi"));
// Bangalore raising its own order (it is its own head office), and Delhi likewise
ok(cmd("rohan", "service", "ord.create", { oid: "ord_ban001", kind: "stock", lines: [Object.assign(ln("ln_ccccc1", 5), { stock: 1 })] }, 12, "bangalore"));
assert.equal(s.orders.ord_ban001.origin, "ho"); assert.equal(s.orders.ord_ban001.branch, "bangalore"); assert.equal(O.hubOfOrder(s.orders.ord_ban001), "bangalore");
ok(cmd("nikhil", "service", "ord.create", { oid: "ord_del001", kind: "stock", lines: [Object.assign(ln("ln_ddddd1", 5), { stock: 1 })] }, 12, "delhi"));
assert.equal(s.orders.ord_del001.branch, "delhi");

// price rows follow the desk that quotes
assert.equal(O.orderRegion(s.orders.ord_ban001), "south"); assert.equal(O.orderRegion(s.orders.ord_del001), "north");
// the north desk's screens: its own and the forwarded; the south desk's: its region
const view = (me) => Object.keys(deskView(JSON.parse(JSON.stringify(fold(cs.map((c) => Object.assign({}, c))).state)), me).orders).sort();
assert.deepEqual(view({ role: "spares", branch: null }), ["ord_del001", "po_chn0001", "req_lud001"].sort());
assert.deepEqual(view({ role: "spares", branch: "bangalore" }), ["ord_ban001", "po_chn0001", "req_chn001"].sort());
// replay of everything stored: nothing skipped
const r = fold(cs.map((c) => Object.assign({}, c))); assert.equal(r.bad.length, 0, JSON.stringify(r.bad));
console.log("ORDERS-HUB OK");
