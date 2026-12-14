// The search box: forgiving matching across claims, orders and (for Spares) supplier prices.
import assert from "node:assert/strict";
import { fill } from "./fill.mjs";
import { emptyState, apply, partsOf } from "../public/core.js";
import { globalSearch, distance } from "../public/search.js";

let n = 0; const t0 = Date.UTC(2026, 10, 18, 5, 0, 0);
const cmd = (...a) => fill(cmd0(...a)); const cmd0 = (by, role, type, p, min = 0, branch) => { n++; const at = t0 + min * 60000; return { id: "c" + n, type, p, by, role, at, sat: at, branch: role === "service" ? (branch || "delhi") : null }; };
const ok = (s, c) => assert.equal(apply(s, c, true), "", c.type + " by " + c.by);
const ticket = (s, tid, claimNo, cust, mach, part, branch) => ok(s, cmd("hamid", "service", "ticket.request", { ticketId: tid, claimNo, customer: cust,
  machines: [{ mid: "mach_" + tid.replace(/\W/g, "").slice(-8), model: mach.model, serial: mach.serial, brand: mach.brand || "", installedOn: t0, parts: [{ pid: "pid_" + tid.replace(/\W/g, "").slice(-8), name: part.name, number: part.number, qty: 1, img: ["img_default", "img_default2"] }] }], notes: part.notes || "" }, 0, branch));

const s = emptyState();
ticket(s, "2026-NOV-TKT-53541", "183", { name: "Bharat", phone: "9000000011", company: "Sunrise exports unit 23", address: "Tech park" }, { model: "Benky DE8833/SJ", serial: "SB4957001" }, { name: "Laser light", number: "LL-100", notes: "Laser light is not working" }, "bangalore");
ticket(s, "2026-MAY-TKT-48584", "18", { name: "Sanjay", phone: "9876500000", company: "Acme Group", address: "Phase-2 Industrial Area" }, { model: "Juita JTK8T-8037ASJ", serial: "NA" }, { name: "Suction motor", number: "SM-22" }, "chennai");
ticket(s, "2026-OCT-TKT-53183", "175", { name: "Lokesh", phone: "9000011111", company: "Bay Textile Private Limited", address: "Industrial Estate" }, { model: "Juita JTK6-60AK-20", serial: "SB4961001" }, { name: "Thread Trimmer Lever Spring", number: "K-41" }, "bangalore");
ok(s, cmd("hamid", "service", "ticket.msg", { ticketId: "2026-NOV-TKT-53541", text: "Engineer will visit on Monday with the gearbox" }, 5, "bangalore"));

// an order (Delhi to Arjun) and a supplier price
ok(s, cmd("delhi", "service", "ord.create", { oid: "ord_aaaaaa", kind: "po", poNo: "KA-4521", customer: { name: "Acme Foods", company: "Acme Foods Pvt" }, lines: [{ lid: "ln_aaaaaa", number: "CMP-77", name: "Compressor", qty: 4, stock: 0, machine: "Benky BK-200" }] }, 1));
ok(s, cmd("arjun", "spares", "ord.sourcing", { oid: "ord_aaaaaa", supplier: "Shenzhen Tools Co" }, 2));
ok(s, cmd("arjun", "spares", "pl.add", { supplier: "Taipei Gears", number: "GB-9", name: "Gearbox 9", qty: 1, price: 300, cur: "TWD" }, 3));

const arjun = { role: "spares" }, delhi = { role: "service", branch: "delhi" }, bangalore = { role: "service", branch: "bangalore", legacy: true };
const ids = (r) => r.claims.map((x) => x.id);
const find = (q, me) => globalSearch(s, me || arjun, q);

// ---- distance ----
assert.equal(distance("bharat", "bharatt"), 1); assert.equal(distance("chand", "chnad"), 1, "swapped letters are one slip"); assert.equal(distance("abc", "xyz"), 3);

// ---- claims: by every kind of handle ----
assert.deepEqual(ids(find("183")).slice(0, 1), ["2026-NOV-TKT-53541"], "claim number");
assert.equal(ids(find("183")).length >= 1, true);
assert.deepEqual(ids(find("18")).slice(0, 1), ["2026-MAY-TKT-48584"], "an exact claim number ranks first (18, not 183)");
for (const q of ["53541", "tkt 53541", "TKT-53541", "2026-nov-tkt-53541", "2026novtkt53541", "tkt53541"]) assert.deepEqual(ids(find(q)), ["2026-NOV-TKT-53541"], "ticket number typed as: " + q);
assert.ok(!ids(find("53542")).length, "numbers must match exactly");
for (const q of ["bharat", "BHARAT", "bharatt", "bharot"]) assert.ok(ids(find(q)).includes("2026-NOV-TKT-53541"), "customer typed as: " + q);
for (const q of ["acme group", "acmegroup", "acme gruop", "acmee group", "phase-2 industrial"]) assert.ok(ids(find(q)).includes("2026-MAY-TKT-48584"), "company typed as: " + q);
for (const q of ["sunrise", "sunrise exports", "sunrse exports"]) assert.ok(ids(find(q)).includes("2026-NOV-TKT-53541"), "company typed as: " + q);
for (const q of ["de8833", "benky de8833/sj", "jtk8", "jtk8t 8037", "sb4957001", "juita"]) assert.ok(ids(find(q)).length > 0, "machine typed as: " + q);
assert.deepEqual(ids(find("sb4957001")), ["2026-NOV-TKT-53541"], "serial number");
assert.ok(ids(find("9000000011")).includes("2026-NOV-TKT-53541"), "phone number");
assert.ok(ids(find("suction motr")).includes("2026-MAY-TKT-48584"), "part name with a typo");
assert.ok(ids(find("trimer lever")).includes("2026-OCT-TKT-53183"), "part name with a typo, two words");
assert.ok(ids(find("gearbox")).includes("2026-NOV-TKT-53541"), "words from the chat are searchable");
assert.ok(ids(find("laser not working")).includes("2026-NOV-TKT-53541"), "words from the notes");
assert.deepEqual(ids(find("bharat laser")), ["2026-NOV-TKT-53541"], "every word must match in the same claim");
assert.deepEqual(ids(find("bharat textile")), [], "words from two different claims do not match");
assert.ok(ids(find("chennai")).includes("2026-MAY-TKT-48584"), "branch name");
assert.deepEqual(ids(find("")), []); assert.deepEqual(ids(find("   ")), []); assert.deepEqual(ids(find("zzzqqq")), [], "nonsense finds nothing");
assert.deepEqual(ids(find("qz")), [], "two letters that appear nowhere find nothing (no wild guesses)");
assert.ok(find("bharat").claims[0].matched.length > 0 && find("bharat").claims[0].matched[0].label === "Customer", "it says why it matched");

// ---- what each role may search ----
assert.deepEqual(ids(find("bharat", bangalore)).length, 1);
assert.ok(find("order kitchen").claims.length === 0);

// ---- orders ----
const ord = (q, me) => find(q, me).orders.map((x) => x.id);
for (const q of ["KA-4521", "ka4521", "4521", "acme", "acmee foods", "compresor", "cmp 77", "BK-200", "ord aaaaa", "po"]) assert.deepEqual(ord(q, arjun), ["ord_aaaaaa"], "order typed as: " + q);
assert.deepEqual(ord("shenzhen", arjun), ["ord_aaaaaa"], "Spares can search the supplier of an order");
assert.deepEqual(ord("acme", delhi), ["ord_aaaaaa"]);
assert.deepEqual(ord("shenzhen", delhi), [], "Delhi never gets supplier names, so the search cannot find them either");

// ---- supplier prices: Spares only ----
assert.deepEqual(find("taipei", arjun).prices.map((x) => x.row.supplier), ["Taipei Gears"]);
assert.deepEqual(find("twd gearbox", arjun).prices.map((x) => x.row.number), ["GB-9"], "currency and part together");
assert.deepEqual(find("taipei", delhi).prices, [], "no price list for anyone but Spares"); assert.deepEqual(find("taipei", bangalore).prices, []);
console.log("SEARCH PASSED");
