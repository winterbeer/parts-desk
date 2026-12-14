// A Ludhiana claim now goes straight to North Spares (no Delhi step), and the reply time is measured from raised to the first reply.
import assert from "node:assert/strict";
import { fill } from "./fill.mjs";
import { emptyState, apply, validate } from "../public/core.js";
import { replyItems, summarize, byPerson, fmtDur, stepSamples, stepSummary, stepHeadline } from "../public/replytime.js";
let n = 0; const t0 = Date.UTC(2026, 11, 10, 5, 0, 0), M = 60000;
const cmd = (by, role, type, p, min, branch) => { n++; const at = t0 + min * M; return fill({ id: "rp" + n, type, p, by, role, at, sat: at, branch: role === "service" || role === "spares" ? branch || null : null }); };
const s = emptyState(), people = { lud: { role: "service", branch: "ludhiana" }, arjun: { role: "spares", name: "Arjun" }, dev: { role: "spares", name: "Dev" } };
const ok = (c) => assert.equal(apply(s, c, true), "", c.type + " " + validate(s, c, true));
const claim = (tid, pid) => ({ ticketId: tid, claimNo: "CL-" + tid, customer: { name: "Rakesh", phone: "9876543210", company: "R Ltd", address: "Town" }, machines: [{ mid: "mc_" + pid, model: "BK-200", serial: "S1", installedOn: t0 - 86400e3 * 30, parts: [{ pid, name: "Belt", number: "B-1", qty: 1, img: [] }] }] });
ok(cmd("lud", "service", "ticket.request", claim("L-9", "pt_lud009"), 0, "ludhiana"));
assert.equal(s.parts.pt_lud009.hub, null, "no Delhi step any more"); assert.ok(s.parts.pt_lud009.dueAt, "Spares' 24 h clock runs from the start");
let it = replyItems(s, people); assert.equal(it.length, 1); assert.equal(it[0].ms, null); assert.equal(summarize(it).waiting, 1);
ok(cmd("arjun", "spares", "part.assess", { pid: "pt_lud009", consumable: false, warranty: "in", ready: false, source: "supplier", note: "" }, 95, "ludhiana"));
it = replyItems(s, people); assert.equal(it[0].by, "arjun"); assert.equal(it[0].ms, 95 * M);
assert.equal(fmtDur(it[0].ms), "1 h 35 min"); assert.equal(fmtDur(30 * M), "30 min"); assert.equal(fmtDur(26 * 3600e3), "1 d 2 h"); assert.equal(fmtDur(null), "-");
const sm = summarize(it); assert.equal(sm.avg, 95 * M); assert.equal(sm.replied, 1);
assert.equal(byPerson(it, people)[0].name, "Arjun");
// an order raised by Delhi: the first reply is Spares' first action on it
people.nee = { role: "service", branch: "delhi" };
const ln = { lid: "ln_rply001", number: "A-1", name: "Part", qty: 2, stock: 0, machine: "BK-200", brand: "Benky", recQty: 5, sells: "high" };
ok(cmd("nee", "service", "ord.create", { oid: "po_rply001", kind: "po", poNo: "P7", customer: { name: "Acme" }, lines: [ln], receivedAt: t0 }, 200, "delhi"));
assert.equal(replyItems(s, people).find((x) => x.id === "po_rply001").ms, null);
ok(cmd("arjun", "spares", "ord.update", { oid: "po_rply001", text: "asking suppliers" }, 215, "delhi"));
const od = replyItems(s, people).find((x) => x.id === "po_rply001"); assert.equal(od.ms, 15 * M); assert.equal(od.kind, "order");
// steps: the claim has been answered (assessed) and is not dispatched yet; the order is waiting for the suppliers
let ss = stepSamples(s, t0 + 600 * M);
const first = ss.find((x) => x.step === "Spares gives its first answer" && x.ref === "L-9"); assert.equal(first.ms, 95 * M);
assert.ok(ss.some((x) => x.step === "Getting the part ready and dispatched" && x.ms == null && x.age > 0), "claim is still waiting for dispatch");
assert.ok(ss.some((x) => x.step === "Spares asks the suppliers" && x.ms == null), "order waits for Spares to ask suppliers");
ok(cmd("arjun", "spares", "ord.sourcing", { oid: "po_rply001", lids: ["ln_rply001"], suppliers: ["Acme"] }, 230, "delhi"));
ss = stepSamples(s, t0 + 600 * M); assert.equal(ss.find((x) => x.step === "Spares asks the suppliers" && x.ms != null).ms, 30 * M);
const rows = stepSummary(ss); assert.ok(rows.length >= 3); assert.match(stepHeadline(rows), /Slowest step on average/);
console.log("REPLY OK");
