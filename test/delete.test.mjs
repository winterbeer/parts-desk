// Permanent deletion: whoever filled it in asks, Management approves, the server removes the record and everything attached to it.
import assert from "node:assert/strict";
import { fill } from "./fill.mjs";
import { emptyState, apply, validate, fold, branchOf, delPending } from "../public/core.js";
import { purgeIds, allIds, imageIdsOf } from "../src/purge.js";
let n = 0; const t0 = Date.UTC(2026, 11, 3, 5, 0, 0);
const cmd = (by, role, type, p, min, branch) => { n++; const at = t0 + min * 60000; return fill({ id: "d" + n, type, p, by, role, at, sat: at, branch: role === "manager" ? null : branch || null }); };
const s = emptyState(), cs = [];
const ok = (c) => { assert.equal(apply(s, c, true), "", c.type + " by " + c.by + " " + validate(s, c, true)); cs.push(Object.assign({}, c, { branch: branchOf(s, c) })); return cs[cs.length - 1]; };
const no = (c, re) => assert.match(validate(s, c, true), re, c.type + " by " + c.by);
const claim = (tid, pid, img) => ({ ticketId: tid, claimNo: "CL-" + tid, customer: { name: "Rakesh", phone: "9876543210", company: "R Ltd", address: "Town" }, machines: [{ mid: "mc_" + pid, model: "BK-200", serial: "S1", installedOn: t0 - 86400e3 * 30, parts: [{ pid, name: "Belt", number: "B-1", qty: 1, img: img || [] }] }] });
const ln = (lid) => ({ lid, number: "A-" + lid, name: "Part " + lid, qty: 2, stock: 0, machine: "BK-200", brand: "Benky", recQty: 5, sells: "high" });

// two Delhi claims, one Chennai claim; a Delhi PO; a manual price; an image request on the first claim
ok(cmd("nikhil", "service", "ticket.request", claim("D-1", "pt_del001", ["im_photo01"]), 0, "delhi"));
ok(cmd("nikhil", "service", "ticket.request", claim("D-2", "pt_del002"), 1, "delhi"));
ok(cmd("chn1", "service", "ticket.request", claim("C-1", "pt_chn001"), 2, "chennai"));
ok(cmd("nikhil", "service", "ord.create", { oid: "ord_aaaaaa", kind: "po", poNo: "P1", customer: { name: "Acme" }, lines: [ln("ln_aaaaaa")] }, 3, "delhi"));
ok(cmd("nikhil", "service", "ord.create", { oid: "ord_bbbbbb", kind: "po", poNo: "P2", customer: { name: "Acme" }, lines: [ln("ln_bbbbbb")] }, 4, "delhi"));
ok(cmd("arjun", "spares", "pl.add", { supplier: "Acme", number: "B-1", name: "Belt", qty: 1, price: 100, cur: "INR" }, 5, null));
ok(cmd("arjun", "spares", "pl.add", { supplier: "Zed", number: "Z-1", name: "Zed", qty: 1, price: 7, cur: "INR" }, 5, null));
ok(cmd("arjun", "spares", "img.ask", Object.assign({ rq: "rq_img001", text: "photo", pid: "pt_del001" }, { snap: { kind: "part", pid: "pt_del001", name: "Belt" } }), 6, null));
ok(cmd("pic_dl", "photo", "img.give", { rq: "rq_img001", img: ["im_give001"] }, 7, "delhi"));
ok(cmd("arjun", "spares", "part.assess", { pid: "pt_del001", consumable: false, warranty: "in", ready: false, source: "supplier", note: "" }, 8, null));

const req = (by, role, p, min, branch) => cmd(by, role, "del.request", Object.assign({ rid: "rd_" + String(n + 1).padStart(6, "0") }, p), min, branch);
// who may ask
no(req("chn1", "service", { kind: "ticket", ref: "D-1" }, 10, "chennai"), /another desk/);
no(req("rohan", "spares", { kind: "ticket", ref: "D-1" }, 10, "bangalore"), /another desk/);
no(req("nikhil", "service", { kind: "order", ref: "ord_nothere" }, 10, "delhi"), /not found/);
no(req("nikhil", "service", { kind: "price", ref: "x" }, 10, "delhi"), /not found/);
const key = s.prices[0].key;
no(req("nikhil", "service", { kind: "price", ref: key }, 10, "delhi"), /belongs to the other desk/);
no(req("rohan", "spares", { kind: "price", ref: key }, 10, "bangalore"), /other desk/);
// Delhi asks for D-1 (with its photos, image request and supplier steps), the PO P1, and Arjun asks for one price
const r1 = ok(req("nikhil", "service", { kind: "ticket", ref: "D-1", reason: "demo" }, 11, "delhi")); assert.equal(r1.p.label, "Claim D-1 (CL-D-1)");
ok(req("nikhil", "service", { kind: "order", ref: "ord_aaaaaa", reason: "test PO" }, 11, "delhi"));
ok(req("arjun", "spares", { kind: "price", ref: key }, 11, null));
assert.ok(delPending(s, "ticket", "d-1"), "pending shows");
no(req("nikhil", "service", { kind: "ticket", ref: "D-1" }, 12, "delhi"), /already requested/);
no(cmd("nikhil", "service", "del.answer", { rid: r1.p.rid, answer: "approve" }, 12, "delhi"), /Only Management/);
no(cmd("boss", "manager", "del.answer", { rid: r1.p.rid, answer: "maybe" }, 12), /approve or reject/);
no(cmd("boss", "manager", "del.all", { confirm: "yes" }, 12), /DELETE ALL DEMO DATA/);
// Management rejects one, approves the rest
const pend = Object.values(s.delReq);
ok(cmd("boss", "manager", "del.answer", { rid: pend[2].id, answer: "reject" }, 13));
for (const r of pend.slice(0, 2)) ok(cmd("boss", "manager", "del.answer", { rid: r.id, answer: "approve" }, 13));
const approved = Object.values(s.delReq).filter((r) => r.status === "approved");
assert.equal(approved.length, 2);

// what the server would remove
const stored = cs.map((c) => Object.assign({}, c));
const ids = new Set(purgeIds(stored, s, approved));
const gone = stored.filter((c) => ids.has(c.id)), kept = stored.filter((c) => !ids.has(c.id));
assert.ok(gone.some((c) => c.type === "ticket.request" && c.p.ticketId === "D-1") && gone.some((c) => c.type === "part.assess") && gone.some((c) => c.type === "img.ask") && gone.some((c) => c.type === "img.give"), "the claim, its steps and its image request go");
assert.ok(gone.some((c) => c.type === "ord.create" && c.p.oid === "ord_aaaaaa"), "the PO goes");
assert.equal(gone.filter((c) => c.type === "pl.add").length, 0, "the price request was rejected, so the price stays");
assert.ok(kept.some((c) => c.p.ticketId === "D-2") && kept.some((c) => c.p.ticketId === "C-1") && kept.some((c) => c.p.oid === "ord_bbbbbb") && kept.filter((c) => c.type === "pl.add").length === 2, "everything else stays");
assert.ok(kept.every((c) => !/^ord\./.test(c.type) || c.p.oid !== "ord_aaaaaa"));
// photos: ids in the deleted actions (not used elsewhere) are found
assert.deepEqual([...imageIdsOf(gone)].sort(), ["im_give001", "im_photo01"]);
// what is left replays cleanly and no longer has the deleted records
const r = fold(kept); assert.equal(r.bad.length, 0, JSON.stringify(r.bad));
assert.ok(!r.state.tickets["D-1"] && r.state.tickets["D-2"] && r.state.tickets["C-1"]); assert.ok(!r.state.orders.ord_aaaaaa && r.state.orders.ord_bbbbbb); assert.ok(!Object.keys(r.state.imgReq || {}).length);
// a manual price on its own
ok(cmd("arjun", "spares", "del.request", { rid: "rd_price1", kind: "price", ref: key }, 20, null)); ok(cmd("boss", "manager", "del.answer", { rid: "rd_price1", answer: "approve" }, 21));
const pk = purgeIds(cs.map((c) => Object.assign({}, c)), s, [{ kind: "price", ref: key }]);
assert.equal(pk.length, 1); assert.equal(cs.find((c) => c.id === pk[0]).p.supplier, "Acme");
// everything: all but the system actions
assert.equal(allIds([{ id: "a", type: "sys.hide_test" }, { id: "b", type: "ticket.request" }, { id: "c", type: "del.all" }]).join(), "b,c");
console.log("DELETE OK");
