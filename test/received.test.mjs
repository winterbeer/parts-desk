// The date a PO or enquiry was received: required on new ones, and ageing counts from it.
import assert from "node:assert/strict";
import { fill } from "./fill.mjs";
import { emptyState, apply, validate, fold, redactFor } from "../public/core.js";
import * as O from "../public/orders.js";
O.setSpares("Arjun");
let n = 0; const day = 86400e3, t0 = Date.UTC(2026, 10, 28, 6, 0, 0);
const raw = (by, role, type, p, min = 0, branch) => { n++; const at = t0 + min * 60000; return { id: "r" + n, type, p, by, role, at, sat: at, branch: role === "service" ? (branch || "delhi") : null }; };
const cmd = (...a) => fill(raw(...a));
const s = emptyState(), cs = [];
const ok = (c) => { assert.equal(apply(s, c, true), "", c.type + " by " + c.by); cs.push(c); };
const no = (c, re) => assert.match(validate(s, c, true), re, c.type + " by " + c.by);
const ln = (lid) => ({ lid, number: "A-" + lid, name: "Part", qty: 2, stock: 0, machine: "", brand: "B", recQty: 5, sells: "moderate" });
const po = (extra) => Object.assign({ oid: "ord_aaaaaa", kind: "po", poNo: "P1", customer: { name: "Acme" }, lines: [ln("ln_aaaaaa")] }, extra || {});

no(raw("delhi", "service", "ord.create", po()), /Enter the date you received the PO/);
no(raw("delhi", "service", "ord.create", po({ intent: "inquiry" })), /received the enquiry/);
no(raw("delhi", "service", "ord.create", po({ receivedAt: t0 + 3 * day })), /future/);
no(raw("delhi", "service", "ord.create", po({ receivedAt: t0 - 800 * day })), /too far back/);
no(raw("delhi", "service", "ord.create", po({ receivedAt: "yesterday" })), /Enter the date/);
const rcv = t0 - 3 * day;
ok(raw("delhi", "service", "ord.create", po({ receivedAt: rcv })));
const o = () => s.orders.ord_aaaaaa;
assert.equal(O.openedAt(o()), rcv, "ageing counts from the date received");
assert.equal(O.ageDays(O.openedAt(o()), t0), 3);
// stock orders do not need it, and then age from when they were typed in
ok(raw("delhi", "service", "ord.create", { oid: "ord_bbbbbb", kind: "stock", lines: [ln("ln_bbbbbb")] }, 1));
assert.equal(O.openedAt(s.orders.ord_bbbbbb), s.orders.ord_bbbbbb.createdAt);
// a branch must give it too
no(raw("tirupur", "service", "ord.create", po({ oid: "req_aaaaaa" }), 2, "tirupur"), /Enter the date/);
ok(raw("tirupur", "service", "ord.create", po({ oid: "req_aaaaaa", receivedAt: t0 - day }), 2, "tirupur"));
// it can be corrected later, and the change is on the timeline
no(raw("delhi", "service", "ord.edit", { oid: "ord_aaaaaa", receivedAt: t0 + 9 * day }, 3), /future/);
no(raw("delhi", "service", "ord.edit", { oid: "ord_aaaaaa", receivedAt: rcv }, 3), /Nothing was changed/);
ok(raw("delhi", "service", "ord.edit", { oid: "ord_aaaaaa", receivedAt: t0 - 5 * day }, 3));
assert.equal(O.ageDays(O.openedAt(o()), t0), 5); assert.match(o().log.slice(-1)[0].text, /date received/);
// an order from before this existed has none: it ages from when it was created
const old = { createdAt: t0 - 10 * day, receivedAt: undefined };
assert.equal(O.openedAt(old), old.createdAt);
// the date is visible to a branch; the escalated order for Arjun inherits it
assert.ok("receivedAt" in redactFor(raw("delhi", "service", "ord.create", po({ receivedAt: rcv })), "service").p);
assert.equal(fold(cs).bad.length, 0, "replay is clean");
// old history (made before the date existed) still replays: not strict, no date
const s2 = emptyState(); assert.equal(apply(s2, raw("delhi", "service", "ord.create", po({ oid: "ord_cccccc" })), false), "");
assert.equal(O.openedAt(s2.orders.ord_cccccc), s2.orders.ord_cccccc.createdAt);
console.log("received: ok");
