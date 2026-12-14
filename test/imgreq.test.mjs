// Image requests: Spares asks a branch's Image desk for a photo of a part; the Image desk can only send photos and chat.
import assert from "node:assert/strict";
import { fill } from "./fill.mjs";
import { emptyState, apply, validate, fold, redactFor, alertRoles, branchOf, imageSnap, imageFor, imageRequests, imageBranch, LABEL, ALERT_TYPES } from "../public/core.js";
import * as O from "../public/orders.js";
import { fuzzyFilter } from "../public/search.js";
O.setSpares("Arjun");
let n = 0; const t0 = Date.UTC(2026, 11, 1, 5, 0, 0);
const cmd = (by, role, type, p, min = 0, branch) => { n++; const at = t0 + min * 60000; return fill({ id: "i" + n, type, p, by, role, at, sat: at, branch: role === "service" || role === "photo" ? branch || "delhi" : null }); };
const s = emptyState(), cs = [];
const ok = (c) => { assert.equal(apply(s, c, true), "", c.type + " by " + c.by); cs.push(c); };
const no = (c, re) => assert.match(validate(s, c, true), re, c.type + " by " + c.by);
const askP = (rq, ref, text) => Object.assign({ rq, text }, ref, imageSnap(s, ref));
const ln = (lid) => ({ lid, number: "A-" + lid, name: "Part " + lid, qty: 2, stock: 0, machine: "BK-200", brand: "Benky", recQty: 5, sells: "high" });

ok(cmd("tirupur", "service", "ticket.request", { ticketId: "TK-1", claimNo: "CL-1", customer: { name: "Rakesh", phone: "9876543210", company: "R Ltd", address: "x" }, machines: [{ mid: "mc_aaaaaa", model: "BK-200", serial: "S1", installedOn: t0 - 30 * 86400e3, parts: [{ pid: "pt_aaaaaa", name: "Belt", number: "B-1", qty: 1, img: [] }] }] }, 0, "tirupur"));
ok(cmd("delhi", "service", "ord.create", { oid: "ord_aaaaaa", kind: "po", poNo: "P1", customer: { name: "Acme" }, lines: [ln("ln_aaaaaa")] }, 1));

assert.equal(LABEL.photo, "Image desk");
// who may ask
no(cmd("tirupur", "service", "img.ask", { rq: "rq_aaaaaa", pid: "pt_aaaaaa", text: "x" }, 2, "tirupur"), /Only Spares/);
no(cmd("boss", "manager", "img.ask", { rq: "rq_aaaaaa", pid: "pt_aaaaaa", text: "x" }, 2), /Only Spares/);
no(cmd("pic", "photo", "img.ask", { rq: "rq_aaaaaa", pid: "pt_aaaaaa", text: "x" }, 2, "tirupur"), /Only Spares/);
no(cmd("arjun", "spares", "img.ask", { rq: "bad id", pid: "pt_aaaaaa" }, 2), /Invalid request id/);
no(cmd("arjun", "spares", "img.ask", { rq: "rq_aaaaaa", pid: "pt_nothere" }, 2), /Part not found/);
no(cmd("arjun", "spares", "img.ask", { rq: "rq_aaaaaa", oid: "ord_aaaaaa", lid: "ln_nothere" }, 2), /not found/);
// the claim's request goes to the claim's branch
const ask1 = cmd("arjun", "spares", "img.ask", askP("rq_aaaaaa", { pid: "pt_aaaaaa" }, "Please send a clear photo of the belt, both sides"), 2);
ok(ask1);
assert.equal(branchOf(s, ask1), "tirupur"); assert.equal(imageBranch(s, { pid: "pt_aaaaaa" }), "tirupur");
const r1 = () => s.imgReq.rq_aaaaaa;
assert.equal(r1().status, "open"); assert.equal(r1().branch, "tirupur"); assert.equal(r1().snap.name, "Belt"); assert.equal(r1().snap.ref, "Claim TK-1 · CL-1"); assert.equal(r1().snap.machine, "BK-200 (S1)");
no(cmd("dev", "spares", "img.ask", askP("rq_bbbbbb", { pid: "pt_aaaaaa" }), 3), /already asked/); // Dev is Spares too, and the part already has an open request
// a Delhi order line goes to Delhi
const ask2 = cmd("dev", "spares", "img.ask", Object.assign(askP("rq_bbbbbb", { oid: "ord_aaaaaa", lid: "ln_aaaaaa" }, "Need the nameplate"), { to: "Aman" }), 3);
ok(ask2); assert.equal(branchOf(s, ask2), "delhi"); assert.equal(s.imgReq.rq_bbbbbb.snap.ref, "PO P1", "only the PO number, not the order code"); assert.equal(s.imgReq.rq_bbbbbb.snap.brand, "Benky");
assert.equal(imageFor(s, { oid: "ord_aaaaaa", lid: "ln_aaaaaa" }).id, "rq_bbbbbb"); assert.equal(imageRequests(s).length, 2);
// the Image desk: only its own branch, only photos and chat
no(cmd("pic_ch", "photo", "img.give", { rq: "rq_aaaaaa", img: ["im_aaaaaa"] }, 4, "chennai"), /belongs to the Tirupur/);
no(cmd("pic_tp", "photo", "img.give", { rq: "rq_aaaaaa", img: [] }, 4, "tirupur"), /at least one photo/);
no(cmd("pic_tp", "photo", "img.give", { rq: "rq_aaaaaa", img: ["a", "b"] }, 4, "tirupur"), /at least one photo|Add at least/);
no(cmd("tirupur", "service", "img.give", { rq: "rq_aaaaaa", img: ["im_aaaaaa"] }, 4, "tirupur"), /Only Image desk/);
no(cmd("arjun", "spares", "img.give", { rq: "rq_aaaaaa", img: ["im_aaaaaa"] }, 4), /Only Image desk/);
no(cmd("pic_tp", "photo", "ticket.request", { ticketId: "TK-9" }, 4, "tirupur"), /Only Claims/);
no(cmd("pic_tp", "photo", "part.in_stock", { pid: "pt_aaaaaa" }, 4, "tirupur"), /Only Spares/);
no(cmd("pic_tp", "photo", "ord.create", { oid: "ord_zzzzzz", kind: "stock", lines: [ln("ln_zzzzzz")] }, 4, "tirupur"), /Only Delhi|cannot|branch/);
no(cmd("pic_nb", "photo", "img.give", { rq: "rq_aaaaaa", img: ["im_aaaaaa"] }, 4, null) && Object.assign(cmd("pic_nb", "photo", "img.give", { rq: "rq_aaaaaa", img: ["im_aaaaaa"] }, 4), { branch: null }), /not assigned to a branch/);
ok(cmd("pic_tp", "photo", "img.give", { rq: "rq_aaaaaa", img: ["im_aaaaaa", "im_bbbbbb"] }, 5, "tirupur"));
assert.equal(r1().status, "sent"); assert.deepEqual(r1().images, ["im_aaaaaa", "im_bbbbbb"]); assert.equal(r1().gives.length, 1);
ok(cmd("pic_tp", "photo", "img.give", { rq: "rq_aaaaaa", img: ["im_cccccc"] }, 6, "tirupur")); assert.equal(r1().images.length, 3, "more can be sent");
// chat, both ways, and only on its own branch
no(cmd("pic_ch", "photo", "img.msg", { rq: "rq_aaaaaa", text: "hi" }, 7, "chennai"), /belongs to the Tirupur/);
no(cmd("pic_tp", "photo", "img.msg", { rq: "rq_aaaaaa", text: "" }, 7, "tirupur"), /Write a message/);
no(cmd("tirupur", "service", "img.msg", { rq: "rq_aaaaaa", text: "hi" }, 7, "tirupur"), /Only Spares or Image desk/);
ok(cmd("arjun", "spares", "img.msg", { rq: "rq_aaaaaa", text: "Can you also send the label?" }, 8)); ok(cmd("pic_tp", "photo", "img.msg", { rq: "rq_aaaaaa", text: "Sending now", img: ["im_dddddd"] }, 9, "tirupur"));
assert.equal(r1().chat.length, 2);
// Delhi's people see it on the order itself, as its latest update
const dl = () => s.orders.ord_aaaaaa.log;
assert.equal(dl()[dl().length - 1].text, "Image requested from Aman for Part ln_aaaaaa: Need the nameplate"); assert.equal(dl()[dl().length - 1].by, "dev"); assert.equal(s.imgReq.rq_bbbbbb.to, "Aman");
assert.equal(O.lastWords(s.orders.ord_aaaaaa, (id) => id, true), "dev: Image requested from Aman for Part ln_aaaaaa: Need the nameplate");
ok(cmd("pic_dl", "photo", "img.give", { rq: "rq_bbbbbb", img: ["im_gggggg", "im_hhhhhh"] }, 9.5, "delhi"));
assert.equal(dl()[dl().length - 1].text, "Image sent for Part ln_aaaaaa (2 photos)"); assert.equal(dl()[dl().length - 1].role, "photo");
// an older request, made before the name was recorded, still reads "requested from <the desk>" on the status line
{ const o = { branch: "delhi", log: [{ by: "arjun", role: "spares", at: 1, text: "Image needed for Screw: I need an image of this part" }] };
  assert.equal(O.lastWords(o, (id) => id, true), "arjun: Image needed for Screw: I need an image of this part", "without a desk it stays as it was");
  O.setDesk((b) => (b === "delhi" ? ["Aman"] : []));
  assert.equal(O.lastWords(o, (id) => id, true), "arjun: Image requested from Aman for Screw: I need an image of this part");
  assert.equal(O.lastWords({ branch: "chennai", log: o.log }, (id) => id, true), "arjun: Image needed for Screw: I need an image of this part", "another branch has no one called that");
  assert.equal(O.lastWords({ branch: "delhi", log: [{ by: "arjun", role: "spares", at: 1, text: "Image requested from Aman for Screw: x" }] }, (id) => id, true), "arjun: Image requested from Aman for Screw: x", "a new request is not changed twice");
  O.setDesk(() => []); }
// close, then it is closed for the Image desk, and a new ask is allowed
no(cmd("pic_tp", "photo", "img.close", { rq: "rq_aaaaaa" }, 10, "tirupur"), /Only Spares/);
ok(cmd("arjun", "spares", "img.close", { rq: "rq_aaaaaa", note: "got it" }, 10)); assert.equal(r1().status, "closed");
no(cmd("pic_tp", "photo", "img.give", { rq: "rq_aaaaaa", img: ["im_eeeeee"] }, 11, "tirupur"), /closed/);
no(cmd("arjun", "spares", "img.close", { rq: "rq_aaaaaa" }, 11), /Already closed/);
ok(cmd("arjun", "spares", "img.ask", askP("rq_cccccc", { pid: "pt_aaaaaa" }, "One more, of the back"), 12)); assert.equal(imageFor(s, { pid: "pt_aaaaaa" }).id, "rq_cccccc");
// what each role hears; the Image desk gets the events as they are
assert.ok(alertRoles("img.ask").includes("photo") && alertRoles("img.ask").includes("service") && alertRoles("img.give").includes("service"), "the branch hears it too"); assert.ok(alertRoles("img.give").includes("spares")); assert.ok(alertRoles("img.msg").includes("photo") && alertRoles("img.msg").includes("spares"));
assert.ok(ALERT_TYPES.photo.includes("img.ask"));
const g = cmd("pic_tp", "photo", "img.give", { rq: "rq_cccccc", img: ["im_ffffff"] }, 13, "tirupur"); assert.deepEqual(redactFor(g, "photo").p, g.p);
// the Image desk never receives the claims or orders, only the image events of its branch; it must still be able to replay them
const forTirupur = cs.filter((c) => c.type.startsWith("img.") && ["rq_aaaaaa", "rq_cccccc"].includes(c.p.rq));
const dev = fold(forTirupur); assert.equal(dev.bad.length, 0, "the Image desk device replays cleanly");
assert.equal(dev.state.imgReq.rq_aaaaaa.snap.name, "Belt"); assert.equal(dev.state.imgReq.rq_aaaaaa.images.length, 3); assert.equal(dev.state.imgReq.rq_cccccc.status, "open"); assert.ok(!dev.state.imgReq.rq_bbbbbb, "the Delhi request is not its business");
// the server writes its own copy of the details, whatever the sender claimed
const forged = cmd("arjun", "spares", "img.ask", { rq: "rq_dddddd", pid: "pt_aaaaaa", text: "x", branch: "chennai", snap: { kind: "part", pid: "pt_aaaaaa", name: "FAKE" } }, 14);
ok(cmd("arjun", "spares", "img.close", { rq: "rq_cccccc" }, 13.5)); assert.equal(apply(s, forged, true), ""); assert.equal(s.imgReq.rq_dddddd.branch, "tirupur"); assert.equal(s.imgReq.rq_dddddd.snap.name, "Belt"); cs.push(forged);
assert.equal(fold(cs).bad.length, 0, "replay is clean");
// the search box on the Image desk is forgiving about typos, dashes and word order
{
  const items = [{ id: 1, ref: "PO HF-MISC-26-760", name: "SEWING MACHINE SCREW", number: "151-22", machine: "Juki DDL-8700" }, { id: 2, ref: "PO KA-2026-0417", name: "Compressor belt", number: "CB-9", machine: "Benky BK-200" }];
  const fields = (x) => [["PO", x.ref, 3], ["Part", x.name, 2.5], ["Part no.", x.number, 3], ["Machine", x.machine, 2]];
  const ids = (q) => fuzzyFilter(items, q, fields).map((x) => x.id);
  assert.deepEqual(ids(""), [1, 2], "an empty box leaves the list alone");
  assert.deepEqual(ids("scew"), [1], "a typo still finds it"); assert.deepEqual(ids("hf misc 760"), [1]); assert.deepEqual(ids("HF-MISC-26-760"), [1]); assert.deepEqual(ids("compresor"), [2]);
  assert.deepEqual(ids("juki 8700"), [1]); assert.deepEqual(ids("151-22"), [1]); assert.deepEqual(ids("belt benky"), [2]); assert.deepEqual(ids("zzzzz"), [], "nothing matches nonsense"); assert.deepEqual(ids("screw belt"), [], "every word has to match the same request");
}
console.log("IMGREQ OK");
