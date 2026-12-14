// North and South Spares desks: each answers its own region; South can ask Delhi for help; price lists and views are separate.
import assert from "node:assert/strict";
import { fill } from "./fill.mjs";
import { emptyState, apply, validate, fold, branchOf, deskView, regionOf, deskRegion } from "../public/core.js";
import * as O from "../public/orders.js";
let n = 0; const t0 = Date.UTC(2026, 11, 3, 5, 0, 0);
const cmd = (by, role, type, p, min, branch) => { n++; const at = t0 + min * 60000; return fill({ id: "r" + n, type, p, by, role, at, sat: at, branch: role === "service" || role === "spares" ? branch || null : null }); };
const s = emptyState(), cs = [];
const ok = (c) => { assert.equal(apply(s, c, true), "", c.type + " by " + c.by); cs.push(Object.assign({}, c, { branch: branchOf(s, c) })); };
const no = (c, re) => assert.match(validate(s, c, true), re, c.type + " by " + c.by);
const claim = (tid, pid) => ({ ticketId: tid, claimNo: "CL-" + tid, customer: { name: "Rakesh", phone: "9876543210", company: "R Ltd", address: "Town" }, machines: [{ mid: "mc_" + pid, model: "BK-200", serial: "S1", installedOn: t0 - 86400e3 * 30, parts: [{ pid, name: "Belt", number: "B-1", qty: 1, img: [] }] }] });
const assess = (pid) => ({ pid, consumable: false, warranty: "in", ready: false, source: "supplier", note: "" });

assert.equal(regionOf("delhi"), "north"); assert.equal(regionOf("ludhiana"), "north"); assert.equal(regionOf("bangalore"), "south"); assert.equal(regionOf(null), "north");
// a Bangalore claim goes straight to the South desk (Rohan answering); Arjun (north) cannot act on it
ok(cmd("rohan", "service", "ticket.request", claim("B-1", "pt_ban001"), 0, "bangalore"));
no(cmd("arjun", "spares", "part.assess", assess("pt_ban001"), 1, null), /South desk/);
ok(cmd("rohan", "spares", "part.assess", assess("pt_ban001"), 1, "bangalore"));
// a Delhi claim: Rohan answering cannot act, Arjun can
ok(cmd("nikhil", "service", "ticket.request", claim("D-1", "pt_del001"), 2, "delhi"));
no(cmd("rohan", "spares", "part.assess", assess("pt_del001"), 3, "bangalore"), /North desk/);
ok(cmd("arjun", "spares", "part.assess", assess("pt_del001"), 3, null));
// Chennai -> Bangalore hub forwards -> South desk; South asks Delhi for help
ok(cmd("chn", "service", "ticket.request", claim("C-1", "pt_chn001"), 4, "chennai"));
ok(cmd("rohan", "service", "part.forward", { pid: "pt_chn001", reason: "no stock" }, 5, "bangalore"));
no(cmd("arjun", "spares", "part.assess", assess("pt_chn001"), 6, null), /South desk/);
no(cmd("rohan", "spares", "part.escalate", { pid: "pt_chn001", reason: "" }, 6, "bangalore"), /Say why/);
no(cmd("arjun", "spares", "part.escalate", { pid: "pt_chn001", reason: "x need help" }, 6, null), /South desk/);
no(cmd("rohan", "spares", "part.escalate", { pid: "pt_del001", reason: "need help" }, 6, "bangalore"), /Only South claims|North desk/);
ok(cmd("rohan", "spares", "part.escalate", { pid: "pt_chn001", reason: "Not in Bangalore, no local supplier" }, 6, "bangalore"));
assert.equal(deskRegion(s, s.parts.pt_chn001), "north");
no(cmd("rohan", "spares", "part.escalate", { pid: "pt_chn001", reason: "again again" }, 7, "bangalore"), /North desk|Already/);
no(cmd("rohan", "spares", "part.assess", assess("pt_chn001"), 7, "bangalore"), /North desk/);
ok(cmd("arjun", "spares", "part.assess", assess("pt_chn001"), 7, null));
// a Tirupur claim stays South
ok(cmd("tir", "service", "ticket.request", claim("T-1", "pt_tir001"), 8, "tirupur"));
ok(cmd("rohan", "service", "part.forward", { pid: "pt_tir001", reason: "no stock" }, 9, "bangalore"));

// what each desk's screens show
const view = (me) => deskView(JSON.parse(JSON.stringify(fold(cs.map((c) => Object.assign({}, c))).state)), me);
const ids = (v) => Object.keys(v.tickets).sort().join(",");
assert.equal(ids(view({ role: "spares", branch: null })), "C-1,D-1", "North: its own and what South forwarded");
assert.equal(ids(view({ role: "spares", branch: "bangalore" })), "B-1,C-1,T-1", "South: its own region (the device only receives these)");
assert.equal(ids(view({ role: "manager" })), "B-1,C-1,D-1,T-1", "Management sees all");

// price lists are kept apart and tagged by the server
ok(cmd("arjun", "spares", "pl.add", { supplier: "Acme", number: "B-1", name: "Belt", qty: 1, price: 100, cur: "INR" }, 10, null));
ok(cmd("rohan", "spares", "pl.add", { supplier: "Acme", number: "B-1", name: "Belt", qty: 1, price: 100, cur: "INR" }, 11, "bangalore"));
assert.deepEqual(s.prices.map((r) => r.region).sort(), ["north", "south"], "the same price is two rows, one per desk");
assert.equal(branchOf(s, { type: "pl.add", p: { region: "south" } }), "*south"); assert.equal(branchOf(s, { type: "pl.add", p: { region: "north" } }), null);
assert.equal(view({ role: "spares", branch: null }).prices.length, 1); assert.equal(view({ role: "spares", branch: "bangalore" }).prices.length, 1);
// a device cannot claim another region for its price
const forged = cmd("arjun", "spares", "pl.add", { supplier: "Zed", number: "Z-1", name: "Z", qty: 1, price: 5, cur: "INR", region: "south" }, 12, null);
ok(forged); assert.equal(forged.p.region, "north");

// replay of everything stored: nothing skipped
const r = fold(cs.map((c) => Object.assign({}, c))); assert.equal(r.bad.length, 0, JSON.stringify(r.bad));
console.log("REGIONS OK");
