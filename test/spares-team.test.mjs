// Two people in Spares: Arjun first priority, Dev second. Wording follows whoever handled it; nothing says "Arjun" by itself.
import assert from "node:assert/strict";
import { fill } from "./fill.mjs";
import { emptyState, apply, partsOf, partStage, ticketStage, SYSTEM } from "../public/core.js";
import * as O from "../public/orders.js";

let n = 0; const t0 = Date.UTC(2026, 10, 18, 5, 0, 0);
const cmd = (...a) => fill(cmd0(...a)); const cmd0 = (by, role, type, p, min = 0) => { n++; const at = t0 + min * 60000; return { id: "c" + n, type, p, by, role, at, sat: at, branch: role === "service" ? "bangalore" : null }; };
const ok = (s, c) => assert.equal(apply(s, c, true), "", c.type);
const s = emptyState();
ok(s, cmd("hamid", "service", "ticket.request", { ticketId: "T9", claimNo: "C", customer: { name: "A", phone: "9876543210", company: "B", address: "C" },
  machines: [{ mid: "mach_t9", model: "M", serial: "1", installedOn: t0, parts: [{ pid: "pid_aaaaaa", name: "Belt", number: "P1", qty: 1, img: ["img_default", "img_default2"] }] }] }));
const p = partsOf(s, "T9")[0];

// people: Arjun was added first, Dev second (the app derives this from the order they were created)
const people = { arjun: { name: "Arjun Mehta", role: "spares", created: 1 }, dev: { name: "Dev Rao", role: "spares", created: 2 } };
const first = (x) => x.trim().split(/\s+/)[0];
const prim = Object.values(people).sort((a, b) => a.created - b.created)[0];
const handler = (log, part) => { let id = null; for (const l of log) if (l.role === "spares" && l.by !== SYSTEM && l.partId === part.id && people[l.by]) id = l.by; return id ? first(people[id].name) : first(prim.name); };
const opts = () => ({ sp: first(prim.name), spFor: (x) => handler(s.log, x), viewer: "claims" });

assert.equal(partStage(p, t0, opts()).label, "Pending with Arjun", "nobody has touched it: the first-priority person is named");
ok(s, cmd("dev", "spares", "part.in_progress", { pid: p.id }, 5));
assert.equal(partStage(p, t0 + 6 * 60000, opts()).label, "In progress · acknowledged by Dev", "Dev handled it, so his name is shown");
ok(s, cmd("arjun", "spares", "part.assess", { pid: p.id, consumable: false, warranty: "out", source: "stock", ready: true, cost: null, machine: "", note: "" }, 10));
assert.match(partStage(p, t0 + 11 * 60000, opts()).label, /Arjun/, "Arjun handled the next step, so his name is shown");
assert.equal(ticketStage(s.tickets.T9, partsOf(s, "T9"), t0 + 12 * 60000, opts()).label.includes("Dev"), false);

// orders: wording follows the name the app sets, and the history lines never hard-code a name
O.setSpares("Dev");
assert.equal(O.LINE_ST.asked, "Waiting for Dev to ask the supplier");
O.setSpares("");
assert.equal(O.SP(), "Spares", "no name set: plain Spares");
const o = emptyState();
const oc = (...a) => fill(oc0(...a)); const oc0 = (by, role, type, pp, min) => { n++; const at = t0 + min * 60000; return { id: "o" + n, type, p: pp, by, role, at, sat: at, branch: "delhi" }; };
ok(o, oc("delhidesk", "service", "ord.create", { oid: "ord_aaaaaa", kind: "po", poNo: "P1", customer: { name: "X" }, lines: [{ lid: "ln_aaaaaa", number: "N", name: "Part", qty: 2, stock: 0, machine: "" }] }, 0));
ok(o, oc("dev", "spares", "ord.sourcing", { oid: "ord_aaaaaa", supplier: "S" }, 3));
ok(o, oc("dev", "spares", "ord.quote", { oid: "ord_aaaaaa", quotes: [{ lid: "ln_aaaaaa", supplier: "S", supply: 5, quote: 9 }] }, 5));
const hist = o.orders.ord_aaaaaa.log.map((e) => e.text).join(" | ");
assert.ok(!/Arjun/.test(hist), "history lines name nobody: the screen prints who did it: " + hist);
console.log("SPARES-TEAM PASSED");
