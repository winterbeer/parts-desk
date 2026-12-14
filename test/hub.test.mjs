// Claims from Ludhiana go to Delhi first, from Chennai and Tirupur to Bangalore first. The hub supplies from its own stock or forwards to Spares.
import assert from "node:assert/strict";
import { fill } from "./fill.mjs";
import { emptyState, apply, validate, fold, branchOf, ownCmd, hubOf, downstream, partStage, alertRoles } from "../public/core.js";
let n = 0; const t0 = Date.UTC(2026, 11, 3, 5, 0, 0);
const cmd = (by, role, type, p, min, branch) => { n++; const at = t0 + min * 60000; return fill({ id: "h" + n, type, p, by, role, at, sat: at, branch: role === "service" ? branch : null }); };
const s = emptyState(), cs = [];
const ok = (c) => { assert.equal(apply(s, c, true), "", c.type + " by " + c.by); const stored = Object.assign({}, c, { branch: branchOf(s, c) }); cs.push(stored); };
const no = (c, re) => assert.match(validate(s, c, true), re, c.type + " by " + c.by);
const claim = (tid, pid) => ({ ticketId: tid, claimNo: "CL-" + tid, customer: { name: "Rakesh", phone: "9876543210", company: "R Ltd", address: "Town" }, machines: [{ mid: "mc_" + pid, model: "BK-200", serial: "S1", installedOn: t0 - 86400e3 * 30, parts: [{ pid, name: "Belt", number: "B-1", qty: 1, img: [] }] }] });

assert.equal(hubOf("ludhiana"), "delhi"); assert.equal(hubOf("chennai"), "bangalore"); assert.equal(hubOf("tirupur"), "bangalore"); assert.equal(hubOf("delhi"), null); assert.equal(hubOf("bangalore"), null);
assert.deepEqual(downstream("bangalore"), ["tirupur", "chennai"].sort((a, b) => ["bangalore", "delhi", "tirupur", "chennai", "ludhiana"].indexOf(a) - ["bangalore", "delhi", "tirupur", "chennai", "ludhiana"].indexOf(b)));

// Ludhiana raises: the part waits at the Delhi desk, Spares has no clock and cannot act
const raise = cmd("lud", "service", "ticket.request", claim("L-1", "pt_lud001"), 0, "ludhiana"); ok(raise);
let x = s.parts.pt_lud001; assert.equal(x.hub, "delhi"); assert.equal(x.dueAt, null); assert.equal(x.sentAt, null);
assert.equal(partStage(x, t0 + 1e6, {}).label, "With the Delhi desk");
assert.ok(ownCmd(s, raise), "Spares is not alerted for it");
no(cmd("arjun", "spares", "part.assess", { pid: "pt_lud001", consumable: false, warranty: "in", source: "supplier" }, 1), /Delhi desk/);
no(cmd("arjun", "spares", "part.delegate", { pid: "pt_lud001" }, 1), /Delhi desk/);
// only Delhi (the hub) can forward or ship; another branch cannot
no(cmd("chn", "service", "part.forward", { pid: "pt_lud001", reason: "not here" }, 2, "chennai"), /belongs to the|Only the Delhi/);
no(cmd("lud", "service", "part.forward", { pid: "pt_lud001", reason: "not here" }, 2, "ludhiana"), /Only the Delhi desk/);
no(cmd("nikhil", "service", "part.forward", { pid: "pt_lud001", reason: "" }, 2, "delhi"), /Say why/);
// Delhi's people can chat on it
ok(cmd("nikhil", "service", "ticket.msg", { ticketId: "L-1", text: "checking stock" }, 2, "delhi"));
// Delhi forwards with a remark: Spares now has 24 h
ok(cmd("vivek", "service", "part.forward", { pid: "pt_lud001", reason: "Not in Delhi stock" }, 3, "delhi"));
x = s.parts.pt_lud001; assert.equal(x.hub, null); assert.equal(x.fwd.reason, "Not in Delhi stock"); assert.equal(x.dueAt, t0 + 3 * 60000 + 24 * 3600e3);
assert.ok(alertRoles("part.forward").includes("spares") && alertRoles("part.forward").includes("service"));
ok(cmd("arjun", "spares", "part.assess", { pid: "pt_lud001", consumable: false, warranty: "in", ready: false, source: "supplier", note: "" }, 4));
no(cmd("vivek", "service", "part.forward", { pid: "pt_lud001", reason: "again" }, 5, "delhi"), /not waiting/);

// Delhi supplies from its own stock: dispatched, the branch receives and fits, Spares never involved
ok(cmd("lud", "service", "ticket.request", claim("L-2", "pt_lud002"), 10, "ludhiana"));
ok(cmd("nikhil", "service", "part.hubship", { pid: "pt_lud002", courier: "DTDC", tracking: "123" }, 11, "delhi"));
x = s.parts.pt_lud002; assert.equal(x.status, "dispatched"); assert.equal(x.hub, null); assert.equal(x.hubShip.hub, "delhi"); assert.match(x.dispatchNote, /DTDC/);
assert.equal(x.sentAt, null, "never counted against Spares");
ok(cmd("lud", "service", "part.received", { pid: "pt_lud002" }, 12, "ludhiana"));
ok(cmd("lud", "service", "part.fitted", { pid: "pt_lud002" }, 13, "ludhiana"));

// South: Chennai and Tirupur go to Bangalore first
ok(cmd("chn", "service", "ticket.request", claim("C-1", "pt_chn001"), 20, "chennai")); assert.equal(s.parts.pt_chn001.hub, "bangalore");
ok(cmd("tir", "service", "ticket.request", claim("T-1", "pt_tir001"), 21, "tirupur")); assert.equal(s.parts.pt_tir001.hub, "bangalore");
no(cmd("nikhil", "service", "part.hubship", { pid: "pt_chn001" }, 22, "delhi"), /belongs to the|Only the Bangalore/);
ok(cmd("rohan", "service", "part.forward", { pid: "pt_chn001", reason: "No stock in Bangalore" }, 23, "bangalore"));

// Delhi's and Bangalore's own claims go straight to Spares, as before
ok(cmd("nikhil", "service", "ticket.request", claim("D-1", "pt_del001"), 30, "delhi")); assert.equal(s.parts.pt_del001.hub, null); assert.ok(s.parts.pt_del001.dueAt);
ok(cmd("rohan", "service", "ticket.request", claim("B-1", "pt_ban001"), 31, "bangalore")); assert.equal(s.parts.pt_ban001.hub, null);

// a device that replays the stored history (ticket branch on every action) reaches the same state with nothing skipped
const r = fold(cs.map((c) => Object.assign({}, c)));
assert.equal(r.bad.length, 0, JSON.stringify(r.bad));
assert.equal(r.state.parts.pt_lud001.fwd.reason, "Not in Delhi stock"); assert.equal(r.state.parts.pt_lud002.status, "fitted");

// claims raised before the cut-over keep the old route
const old = emptyState(); const at = Date.UTC(2026, 10, 25);
assert.equal(apply(old, fill({ id: "old00001", type: "ticket.request", p: claim("O-1", "pt_old001"), by: "lud", role: "service", at, sat: at, branch: "ludhiana" }), true), "");
assert.equal(old.parts.pt_old001.hub, null); assert.ok(old.parts.pt_old001.dueAt);
console.log("HUB OK");
