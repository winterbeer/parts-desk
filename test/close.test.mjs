// Closing an order by hand, and the queue order (urgent first, oldest first).
import assert from "node:assert/strict";
import { fill } from "./fill.mjs";
import { emptyState, apply, validate, fold, redactFor, alertRoles } from "../public/core.js";
import * as O from "../public/orders.js";
O.setSpares("Arjun");
let n = 0; const t0 = Date.UTC(2026, 10, 25, 5, 0, 0);
const cmd = (by, role, type, p, min = 0, branch) => { n++; const at = t0 + min * 60000; return fill({ id: "k" + n, type, p, by, role, at, sat: at, branch: role === "service" ? (branch || "delhi") : null }); };
const s = emptyState(), cs = [];
const ok = (c) => { assert.equal(apply(s, c, true), "", c.type + " by " + c.by); cs.push(c); };
const no = (c, re) => assert.match(validate(s, c, true), re, c.type + " by " + c.by);
const ln = (lid, q) => ({ lid, number: "A-" + lid, name: "Part", qty: q, stock: 0, machine: "" });
const me = { id: "delhi", role: "service", branch: "delhi" };

ok(cmd("delhi", "service", "ord.create", { oid: "ord_aaaaaa", kind: "po", poNo: "P1", customer: { name: "Acme" }, lines: [ln("ln_aaaaaa", 2)] }, 0));
const o = () => s.orders.ord_aaaaaa;
assert.notEqual(O.orderStage(o(), null, s).kind, "done");
assert.equal(O.needsMe(o(), { id: "arjun", role: "spares" }, s), true);
assert.equal(validate(s, cmd("arjun", "spares", "ord.close", { oid: "ord_aaaaaa", on: true }, 1), true), "", "Spares can close too (every login can)");
assert.equal(validate(s, cmd("boss", "manager", "ord.close", { oid: "ord_aaaaaa", on: true }, 1), true), "", "so can Management");
no(cmd("tirupur", "service", "ord.close", { oid: "ord_aaaaaa", on: true }, 1, "tirupur"), /Only Delhi/);
no(cmd("delhi", "service", "ord.close", { oid: "ord_aaaaaa", on: "x" }, 1), /Choose/);
no(cmd("delhi", "service", "ord.close", { oid: "ord_aaaaaa", on: false }, 1), /Not closed/);
ok(cmd("delhi", "service", "ord.close", { oid: "ord_aaaaaa", on: true, note: "all delivered" }, 2));
assert.equal(O.orderStage(o(), null, s).kind, "done"); assert.equal(O.orderStage(o(), null, s).label, "Closed");
assert.equal(O.needsMe(o(), { id: "arjun", role: "spares" }, s), false);
assert.match(o().log.slice(-1)[0].text, /^Closed: all delivered/);
no(cmd("delhi", "service", "ord.close", { oid: "ord_aaaaaa", on: true }, 3), /Already closed/);
ok(cmd("delhi", "service", "ord.close", { oid: "ord_aaaaaa", on: false }, 3));
assert.equal(o().closed, null); assert.notEqual(O.orderStage(o(), null, s).kind, "done");
// a branch can close its own request but not someone else's
ok(cmd("tirupur", "service", "ord.create", { oid: "req_aaaaaa", kind: "stock", lines: [ln("ln_aaaaaa", 1)] }, 4, "tirupur"));
no(cmd("chennai", "service", "ord.close", { oid: "req_aaaaaa", on: true }, 5, "chennai"), /Only Delhi, or the branch|cannot|belongs/);
ok(cmd("tirupur", "service", "ord.close", { oid: "req_aaaaaa", on: true }, 5, "tirupur"));
assert.equal(O.orderStage(s.orders.req_aaaaaa, null, s).kind, "done");
// redaction and alerts
const C = cmd("delhi", "service", "ord.close", { oid: "ord_aaaaaa", on: true, note: "x", secret: "y" }, 6);
assert.deepEqual(Object.keys(redactFor(C, "service").p).sort(), ["note", "oid", "on"]);
assert.ok(alertRoles("ord.close").includes("spares") && alertRoles("ord.close").includes("service"));
assert.equal(fold(cs).bad.length, 0, "replay is clean");

// queue order: open urgent (newest first), open normal (newest first), closed (newest first)
const r = (id, open, urgent, at) => ({ id, open, urgent, at });
const list = [r("new", true, false, 5), r("old", true, false, 1), r("urgNew", true, true, 4), r("urgOld", true, true, 2), r("doneOld", false, false, 0), r("doneNew", false, true, 9)];
assert.deepEqual(list.slice().sort(O.queueCmp).map((x) => x.id), ["urgNew", "urgOld", "new", "old", "doneNew", "doneOld"]);
assert.equal(O.ageDays(t0, t0 + 3.5 * 86400e3), 3); assert.equal(O.ageInfo(t0, t0 + 8 * 86400e3).tone, "bad"); assert.equal(O.ageInfo(t0, t0 + 4 * 86400e3).tone, "warn"); assert.equal(O.ageInfo(t0, t0).text, "today");
console.log("close: ok");
