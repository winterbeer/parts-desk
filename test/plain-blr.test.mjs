// The plain Bangalore login only raises requests (like Chennai and Tirupur); Rohan (Request|Answer login) is the Bangalore hub.
import assert from "node:assert/strict";
import { fill } from "./fill.mjs";
import { emptyState, apply, validate, fold, branchOf, isPlain } from "../public/core.js";
import * as O from "../public/orders.js";
const { isHO, isBranchUser } = O;
let n = 0; const t0 = Date.UTC(2026, 11, 3, 5, 0, 0);
const cmd = (by, role, type, p, min, branch, plain) => { n++; const at = t0 + min * 60000; const c = fill({ id: "pb" + n, type, p, by, role, at, sat: at, branch: role === "service" || role === "spares" ? branch || null : null }); if (plain) { c.plain = true; } return c; };
const s = emptyState(), cs = [];
const ok = (c) => { assert.equal(apply(s, c, true), "", c.type + " by " + c.by + " " + validate(s, c, true)); const st = Object.assign({}, c, { branch: branchOf(s, c) }); if (c.plain) { st.p = Object.assign({}, st.p, { pl: 1 }); delete st.plain; } cs.push(st); };
const no = (c, re) => assert.match(validate(s, c, true), re, c.type + " by " + c.by);
const claim = (tid, pid) => ({ ticketId: tid, claimNo: "CL-" + tid, customer: { name: "Rakesh", phone: "9876543210", company: "R Ltd", address: "Town" }, machines: [{ mid: "mc_" + pid, model: "BK-200", serial: "S1", installedOn: t0 - 86400e3 * 30, parts: [{ pid, name: "Belt", number: "B-1", qty: 1, img: [] }] }] });

assert.ok(isPlain({ role: "service", branch: "bangalore", dual: false }) && !isPlain({ role: "service", branch: "bangalore", dual: true }) && !isPlain({ role: "service", branch: "delhi", dual: false }) && !isPlain({ role: "service", branch: "bangalore" }));
// who is a hub desk for orders
assert.ok(!isHO({ role: "service", branch: "bangalore", dual: false }) && isBranchUser({ role: "service", branch: "bangalore", dual: false }));
assert.ok(isHO({ role: "service", branch: "bangalore", dual: true }) && isHO({ role: "service", branch: "delhi", dual: false }));
// Chennai asks Bangalore first; the plain login can neither forward nor ship it; Rohan can
ok(cmd("chn", "service", "ticket.request", claim("C-1", "pt_chn001"), 0, "chennai"));
no(cmd("bangalore", "service", "part.forward", { pid: "pt_chn001", reason: "none" }, 1, "bangalore", true), /Only the Bangalore desk|belongs to the Chennai/);
no(cmd("bangalore", "service", "part.hubship", { pid: "pt_chn001" }, 1, "bangalore", true), /Only the Bangalore desk|belongs to the Chennai/);
no(cmd("bangalore", "service", "ticket.msg", { ticketId: "C-1", text: "hi" }, 1, "bangalore", true), /belongs to the Chennai/);
ok(cmd("rohan", "service", "ticket.msg", { ticketId: "C-1", text: "checking" }, 1, "bangalore"));
ok(cmd("rohan", "service", "part.forward", { pid: "pt_chn001", reason: "Not in stock" }, 2, "bangalore"));
// a claim from the plain Bangalore login goes straight to South Spares (no hub step), Rohan's Answer side
ok(cmd("bangalore", "service", "ticket.request", claim("B-1", "pt_blr001"), 3, "bangalore", true));
assert.equal(s.parts.pt_blr001.hub, null); assert.ok(s.parts.pt_blr001.dueAt, "24 h clock runs for the South desk");
ok(cmd("rohan", "spares", "part.assess", { pid: "pt_blr001", consumable: false, warranty: "in", ready: false, source: "supplier", note: "" }, 4, "bangalore"));
// the stored record replays the same way (marker in the payload)
const r = fold(cs); assert.equal(r.bad.length, 0, JSON.stringify(r.bad));
assert.ok(r.state.tickets["B-1"] && r.state.parts.pt_blr001.status);
// an order from the plain login is a request to Rohan (the Bangalore hub desk)
const ln = { lid: "ln_plain01", number: "A-1", name: "Part", qty: 2, stock: 0, machine: "BK-200", brand: "Benky", recQty: 5, sells: "high" };
ok(cmd("bangalore", "service", "ord.create", { oid: "ord_plain01", kind: "po", poNo: "P9", customer: { name: "Acme" }, lines: [ln], receivedAt: t0 }, 5, "bangalore", true));
assert.equal(s.orders.ord_plain01.origin, "ho", "goes straight to the South Spares desk");
assert.equal(O.visibleOrders(s, { role: "spares", branch: "bangalore", by: "rohan" }).some((o) => o.id === "ord_plain01"), true, "visible on the Answer side");
assert.equal(O.visibleOrders(s, { role: "spares", branch: null, by: "arjun" }).some((o) => o.id === "ord_plain01"), true, "and the North desk lists it too (its screens filter by region)");
const rr = fold(cs); assert.equal(rr.bad.length, 0, JSON.stringify(rr.bad)); assert.equal(rr.state.orders.ord_plain01.origin, "ho");
console.log("PLAIN BLR OK");
