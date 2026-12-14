// The urgent flag on orders, inquiries and claims.
import assert from "node:assert/strict";
import { fill } from "./fill.mjs";
import { emptyState, apply, validate, fold, redactFor, alertRoles } from "../public/core.js";
import * as O from "../public/orders.js";
O.setSpares("Arjun");
let n = 0; const t0 = Date.UTC(2026, 10, 25, 5, 0, 0);
const cmd = (by, role, type, p, min = 0, branch) => { n++; const at = t0 + min * 60000; return fill({ id: "u" + n, type, p, by, role, at, sat: at, branch: role === "service" ? (branch || "delhi") : null }); };
const s = emptyState(), cs = [];
const ok = (c) => { assert.equal(apply(s, c, true), "", c.type + " by " + c.by); cs.push(c); };
const no = (c, re) => assert.match(validate(s, c, true), re, c.type + " by " + c.by);
const ln = (lid, q) => ({ lid, number: "A-" + lid, name: "Part", qty: q, stock: 0, machine: "" });

// raised urgent from the start
ok(cmd("delhi", "service", "ord.create", { oid: "ord_aaaaaa", kind: "stock", urgent: true, lines: [ln("ln_aaaaaa", 2)] }, 0));
assert.ok(s.orders.ord_aaaaaa.urgent); assert.equal(s.orders.ord_aaaaaa.log[0].text, "Marked URGENT");
ok(cmd("delhi", "service", "ord.create", { oid: "ord_bbbbbb", kind: "stock", lines: [ln("ln_aaaaaa", 2)] }, 1));
assert.equal(s.orders.ord_bbbbbb.urgent, null);
// toggle later
no(cmd("arjun", "spares", "ord.urgent", { oid: "ord_bbbbbb", on: "yes" }, 2), /Choose urgent/);
no(cmd("arjun", "spares", "ord.urgent", { oid: "ord_bbbbbb", on: false }, 2), /Not marked/);
ok(cmd("arjun", "spares", "ord.urgent", { oid: "ord_bbbbbb", on: true }, 2));
assert.ok(s.orders.ord_bbbbbb.urgent);
no(cmd("arjun", "spares", "ord.urgent", { oid: "ord_bbbbbb", on: true }, 3), /Already/);
ok(cmd("delhi", "service", "ord.urgent", { oid: "ord_bbbbbb", on: false }, 3));
assert.equal(s.orders.ord_bbbbbb.urgent, null);
// a branch can flag only its own request; another branch cannot
ok(cmd("tirupur", "service", "ord.create", { oid: "req_aaaaaa", kind: "stock", urgent: true, lines: [ln("ln_aaaaaa", 1)] }, 4, "tirupur"));
assert.ok(s.orders.req_aaaaaa.urgent);
no(cmd("chennai", "service", "ord.urgent", { oid: "req_aaaaaa", on: false }, 5, "chennai"), /cannot|belongs/);
ok(cmd("tirupur", "service", "ord.urgent", { oid: "req_aaaaaa", on: false }, 5, "tirupur"));
// redaction keeps the flag for branches
assert.deepEqual(Object.keys(redactFor(cmd("delhi", "service", "ord.urgent", { oid: "ord_bbbbbb", on: true }, 6), "service").p).sort(), ["oid", "on"]);
assert.ok(redactFor(cmd("delhi", "service", "ord.create", { oid: "ord_cccccc", kind: "stock", urgent: true, lines: [ln("ln_aaaaaa", 1)] }, 6), "service").p.urgent);

// claims
const claim = (u) => ({ ticketId: "TK-1", claimNo: "CL-1", urgent: u, customer: { name: "Rakesh", phone: "9876543210", company: "R Ltd", address: "Tirupur" }, machines: [{ mid: "mc_aaaaaa", model: "BK-200", serial: "S1", installedOn: t0 - 86400e3 * 30, parts: [{ pid: "pt_aaaaaa", name: "Belt", number: "B-1", qty: 1, img: [] }] }] });
ok(cmd("tirupur", "service", "ticket.request", claim(false), 10, "tirupur"));
assert.ok(!s.tickets["TK-1"].urgent);
no(cmd("chennai", "service", "ticket.urgent", { ticketId: "TK-1", on: true }, 11, "chennai"), /belongs to the/);
ok(cmd("arjun", "spares", "ticket.urgent", { ticketId: "TK-1", on: true }, 11));
assert.ok(s.tickets["TK-1"].urgent);
no(cmd("tirupur", "service", "ticket.urgent", { ticketId: "TK-1", on: true }, 12, "tirupur"), /Already/);
ok(cmd("tirupur", "service", "ticket.urgent", { ticketId: "TK-1", on: false }, 12, "tirupur"));
assert.equal(s.tickets["TK-1"].urgent, null);
ok(cmd("tirupur", "service", "ticket.request", Object.assign(claim(true), { ticketId: "TK-2", machines: [Object.assign({}, claim().machines[0], { mid: "mc_bbbbbb", parts: [{ pid: "pt_bbbbbb", name: "Belt", number: "B-1", qty: 1, img: [] }] })] }), 13, "tirupur"));
assert.ok(s.tickets["TK-2"].urgent);
assert.ok(alertRoles("ticket.urgent").includes("spares") && alertRoles("ticket.urgent").includes("service"));
assert.ok(alertRoles("ord.urgent").includes("spares") && alertRoles("ord.urgent").includes("service"));
// replay gives the same flags
const r = fold(cs); assert.equal(r.bad.length, 0, "replay is clean");
assert.ok(r.state.tickets["TK-2"].urgent && r.state.orders.ord_aaaaaa.urgent && !r.state.orders.ord_bbbbbb.urgent);
console.log("urgent: ok");
