// Every login that works on an order, inquiry or claim can close it; the other side hears of it once.
import assert from "node:assert/strict";
import { fill } from "./fill.mjs";
import { emptyState, apply, validate, fold, branchOf, alertRoles } from "../public/core.js";
import * as O from "../public/orders.js";
let n = 0; const t0 = Date.UTC(2026, 11, 13, 5, 0, 0);
const cmd = (by, role, type, p, min, branch, plain) => { n++; const at = t0 + min * 60000; const c = fill({ id: "ca" + n, type, p, by, role, at, sat: at, branch: role === "manager" ? null : branch || null }); if (plain) c.plain = true; return c; };
const s = emptyState(), cs = [];
const ok = (c) => { assert.equal(apply(s, c, true), "", c.type + " by " + c.by + " " + validate(s, c, true)); const st = Object.assign({}, c, { branch: branchOf(s, c) }); if (c.plain) { st.p = Object.assign({}, st.p, { pl: 1 }); delete st.plain; } cs.push(st); };
const no = (c, re) => assert.match(validate(s, c, true), re, c.type + " by " + c.by);
const ln = (lid) => ({ lid, number: "A-" + lid, name: "Part " + lid, qty: 2, machine: "BK-200", brand: "Benky", recQty: 5, sells: "high" });
const inq = (oid, min, by, branch, plain) => cmd(by, "service", "ord.create", { oid, intent: "inquiry", kind: "po", poNo: "P" + oid, customer: { name: "Acme" }, lines: [ln("ln_" + oid.slice(4))], receivedAt: t0 }, min, branch, plain);

// the plain Bangalore login closes its own inquiry
ok(inq("ord_inq001", 0, "bangalore", "bangalore", true));
ok(cmd("bangalore", "service", "ord.close", { oid: "ord_inq001", on: true, note: "not needed" }, 1, "bangalore", true));
assert.ok(s.orders.ord_inq001.closed);
assert.equal(O.orderStage(s.orders.ord_inq001, Date.now(), s, "").label, "Closed");
// another branch cannot
ok(inq("ord_inq002", 2, "bangalore", "bangalore", true));
no(cmd("chn1", "service", "ord.close", { oid: "ord_inq002", on: true }, 3, "chennai"), /Only|belongs/);
// the South Spares desk, Rohan's Request side and Management can
ok(cmd("rohan", "spares", "ord.close", { oid: "ord_inq002", on: true }, 3, "bangalore"));
ok(inq("ord_inq003", 4, "bangalore", "bangalore", true)); ok(cmd("rohan", "service", "ord.close", { oid: "ord_inq003", on: true }, 5, "bangalore"));
ok(inq("ord_inq004", 6, "bangalore", "bangalore", true)); ok(cmd("boss", "manager", "ord.close", { oid: "ord_inq004", on: true }, 7));
// North Spares cannot close a South order
ok(inq("ord_inq005", 8, "bangalore", "bangalore", true)); no(cmd("arjun", "spares", "ord.close", { oid: "ord_inq005", on: true }, 9, null), /South|belongs/);
// the other side is told (spares and service both have it in their alert lists)
assert.ok(alertRoles("ord.close").includes("spares") && alertRoles("ord.close").includes("service"));
assert.ok(alertRoles("ticket.close").includes("spares") && alertRoles("ticket.close").includes("service") && alertRoles("ticket.close_remark").includes("service"));
// claims: Spares and Management close with a remark
const claim = (tid, pid) => ({ ticketId: tid, claimNo: "CL-" + tid, customer: { name: "Rakesh", phone: "9876543210", company: "R Ltd", address: "Town" }, machines: [{ mid: "mc_" + pid, model: "BK-200", serial: "S1", installedOn: t0 - 86400e3 * 30, parts: [{ pid, name: "Belt", number: "B-1", qty: 1, img: [] }] }] });
ok(cmd("blr", "service", "ticket.request", claim("B-1", "pt_blr001"), 10, "bangalore", true));
ok(cmd("rohan", "spares", "ticket.close_remark", { ticketId: "B-1", remark: "customer cancelled" }, 11, "bangalore"));
assert.ok(s.tickets["B-1"].closedAt);
ok(cmd("blr", "service", "ticket.request", claim("B-2", "pt_blr002"), 12, "bangalore", true));
ok(cmd("boss", "manager", "ticket.close_remark", { ticketId: "B-2", remark: "duplicate" }, 13));
ok(cmd("blr", "service", "ticket.request", claim("B-3", "pt_blr003"), 14, "bangalore", true));
ok(cmd("blr", "service", "ticket.close_remark", { ticketId: "B-3", remark: "done by phone" }, 15, "bangalore", true));
const r = fold(cs); assert.equal(r.bad.length, 0, JSON.stringify(r.bad)); assert.ok(r.state.orders.ord_inq001.closed && r.state.tickets["B-3"].closedAt);
console.log("CLOSE ANY OK");
