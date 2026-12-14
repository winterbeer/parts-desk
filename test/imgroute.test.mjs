// Image requests from 2 Dec 2026: each side asks its own Image desk; a special request (with a reason) goes to the fallback desk.
import assert from "node:assert/strict";
import { fill } from "./fill.mjs";
import { emptyState, apply, validate, fold, branchOf, imageSnap, deskView } from "../public/core.js";
let n = 0; const t0 = Date.UTC(2026, 11, 3, 5, 0, 0);
const cmd = (by, role, type, p, min, branch) => { n++; const at = t0 + min * 60000; return fill({ id: "ir" + n, type, p, by, role, at, sat: at, branch: role === "manager" ? null : branch || null }); };
const s = emptyState(), cs = [];
const ok = (c) => { assert.equal(apply(s, c, true), "", c.type + " by " + c.by + " " + validate(s, c, true)); cs.push(Object.assign({}, c, { branch: branchOf(s, c) })); return cs[cs.length - 1]; };
const no = (c, re) => assert.match(validate(s, c, true), re, c.type + " by " + c.by);
const ln = (lid) => ({ lid, number: "A-" + lid, name: "Part " + lid, qty: 2, stock: 0, machine: "BK-200", brand: "Benky", recQty: 5, sells: "high" });
const ask = (rq, text, extra) => { const ref = Object.assign({ oid: "ord_aaaaaa", lid: "ln_aaaaaa" }, extra && extra.ref); return Object.assign({ rq, text }, ref, imageSnap(s, ref), extra ? { special: extra.special } : {}); };
ok(cmd("nikhil", "service", "ord.create", { oid: "ord_aaaaaa", kind: "po", poNo: "P1", customer: { name: "Acme" }, lines: [ln("ln_aaaaaa")] }, 0, "delhi"));

ok(cmd("chn1", "service", "ord.create", { oid: "req_chn001", kind: "po", poNo: "PC", customer: { name: "Zed" }, lines: [ln("ln_ccccc1")] }, 0, "chennai")); ok(cmd("rohan", "service", "ord.create", { oid: "ord_bg0001", kind: "stock", lines: [Object.assign(ln("ln_bbbbb1"), { stock: 1 })] }, 0, "bangalore"));
const CH = { oid: "req_chn001", lid: "ln_ccccc1" }, BG = { oid: "ord_bg0001", lid: "ln_bbbbb1" };
no(cmd("chn1", "service", "img.ask", ask("rq_ch9999", "x"), 1, "chennai"), /belongs to another branch/);
// each side asks its own desk
let e = ok(cmd("nikhil", "service", "img.ask", ask("rq_dl0001", "I need a photo"), 1, "delhi")); assert.equal(e.p.branch, "delhi"); assert.equal(s.imgReq.rq_dl0001.from, "delhi");
no(cmd("arjun", "spares", "img.ask", ask("rq_dl0002", "again"), 2, null), /already asked/);
no(cmd("boss", "manager", "img.ask", ask("rq_dl0003", "x"), 2), /Only Spares or Claims/);
ok(cmd("nikhil", "service", "img.close", { rq: "rq_dl0001" }, 2, "delhi"));
e = ok(cmd("arjun", "spares", "img.ask", ask("rq_dl0004", "north spares asks"), 3, null)); assert.equal(e.p.branch, "delhi");
ok(cmd("arjun", "spares", "img.close", { rq: "rq_dl0004" }, 3, null));
e = ok(cmd("rohan", "spares", "img.ask", ask("rq_bg0001", "south spares asks", { ref: BG }), 4, "bangalore")); assert.equal(e.p.branch, "bangalore"); assert.equal(e.p.from, "bangalore");
ok(cmd("rohan", "spares", "img.close", { rq: "rq_bg0001" }, 5, "bangalore"));

// special requests: only with a reason, only where a fallback exists
no(cmd("nikhil", "service", "img.ask", ask("rq_dl0005", "need it", { special: true }), 6, "delhi"), /no other desk/);
no(cmd("chn1", "service", "img.ask", ask("rq_ch0001", "", { special: true, ref: CH }), 6, "chennai"), /Say why/);
e = ok(cmd("chn1", "service", "img.ask", ask("rq_ch0002", "Chennai desk has no one today", { special: true, ref: CH }), 6, "chennai"));
assert.equal(e.p.branch, "bangalore", "the special request lands on Bangalore's desk"); assert.equal(e.p.from, "chennai"); assert.equal(s.imgReq.rq_ch0002.special, true);
// the asker (Chennai) can chat, another branch cannot; Bangalore's Image desk answers; only its own desk's person
no(cmd("tir1", "service", "img.msg", { rq: "rq_ch0002", text: "hi" }, 7, "tirupur"), /asked by the Chennai side/);
ok(cmd("chn1", "service", "img.msg", { rq: "rq_ch0002", text: "please" }, 7, "chennai"));
no(cmd("pic_dl", "photo", "img.give", { rq: "rq_ch0002", img: ["im_aaaaaa"] }, 8, "delhi"), /belongs to the Bangalore/);
const g = ok(cmd("pic_bg", "photo", "img.give", { rq: "rq_ch0002", img: ["im_aaaaaa"] }, 8, "bangalore")); assert.equal(g.p.from, "chennai", "the server tags the answer so Chennai receives it");
assert.equal(s.imgReq.rq_ch0002.status, "sent");
// Bangalore itself, special: goes to Delhi
ok(cmd("chn1", "service", "img.close", { rq: "rq_ch0002" }, 8, "chennai"));
e = ok(cmd("rohan", "service", "img.ask", ask("rq_bg0002", "Bangalore desk cannot", { special: true, ref: BG }), 9, "bangalore")); assert.equal(e.p.branch, "delhi"); assert.equal(e.p.from, "bangalore");

// a device replays everything stored, nothing skipped; the South Spares view keeps only what its side asked
const r = fold(cs.map((c) => Object.assign({}, c))); assert.equal(r.bad.length, 0, JSON.stringify(r.bad));
const v = deskView(JSON.parse(JSON.stringify(r.state)), { role: "spares", branch: "bangalore" });
assert.ok(v.imgReq.rq_bg0001 && v.imgReq.rq_bg0002 && !v.imgReq.rq_dl0004);
console.log("IMGROUTE OK");
