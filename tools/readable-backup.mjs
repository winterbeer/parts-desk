// Turns a database backup (.sql) into a folder you can open and read: web pages for every claim, order and inquiry (details, what was sent,
// the full history, the chats) with the photos as ordinary picture files next to them. It only reads the backup file; it never touches the live system.
//
//   node tools/readable-backup.mjs ../backups/before-deploy.sql
//   -> ../backups/before-deploy-readable/index.html   (open this in a browser)
//
// Needs Node 22 or newer (it uses the built-in sqlite).
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { fold, allTickets, partsOf } from "../public/core.js";
import * as O from "../public/orders.js";

const file = process.argv[2];
if (!file || !fs.existsSync(file)) { console.error("Usage: node tools/readable-backup.mjs <backup.sql>"); process.exit(2); }
const out = file.replace(/\.sql$/i, "") + "-readable";
fs.mkdirSync(path.join(out, "photos"), { recursive: true });

const db = new DatabaseSync(":memory:");
db.exec(fs.readFileSync(file, "utf8"));
const cmds = db.prepare("SELECT * FROM events ORDER BY seq").all().map((r) => ({ id: r.id, type: r.type, by: r.actor, role: r.role, at: r.at, sat: r.sat, branch: r.branch || null, p: JSON.parse(r.payload) }));
const names = Object.fromEntries(db.prepare("SELECT id, name FROM users").all().map((u) => [u.id, u.name]));
const { state: S } = fold(cmds);

// photos -> files
const have = new Set(); let nPhotos = 0;
for (const r of db.prepare("SELECT id, data FROM images").all()) {
  const m = /^data:image\/(\w+);base64,(.*)$/s.exec(r.data); if (!m) continue;
  fs.writeFileSync(path.join(out, "photos", r.id + "." + (m[1] === "jpeg" ? "jpg" : m[1])), Buffer.from(m[2], "base64"));
  have.add(r.id); nPhotos++;
}
const ext = new Map(fs.readdirSync(path.join(out, "photos")).map((f) => [f.replace(/\.\w+$/, ""), f]));

const esc = (v) => String(v == null ? "" : v).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const when = (t) => (t ? new Date(t).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "");
const who = (id, role) => esc(names[id] || id || "") + (role ? " (" + esc(role) + ")" : "");
const money = (v) => esc(v);
/** every photo id found anywhere inside a value */
function photoIds(v, acc = []) {
  if (typeof v === "string") { if (have.has(v)) acc.push(v); } else if (Array.isArray(v)) v.forEach((x) => photoIds(x, acc)); else if (v && typeof v === "object") Object.values(v).forEach((x) => photoIds(x, acc));
  return acc;
}
const gallery = (ids, cap) => { ids = [...new Set(ids)]; return ids.length ? '<div class="ph">' + ids.map((i) => '<a href="photos/' + ext.get(i) + '"><img loading="lazy" src="photos/' + ext.get(i) + '" alt="photo"></a>').join("") + "</div>" : ""; };
const kv = (rows) => '<table class="kv">' + rows.filter((r) => r[1] != null && r[1] !== "").map((r) => "<tr><th>" + esc(r[0]) + "</th><td>" + (r[2] ? r[1] : esc(r[1])) + "</td></tr>").join("") + "</table>";
const cust = (c) => kv([["Customer", c && c.name], ["Phone", c && c.phone], ["Company", c && c.company], ["Address", c && c.address]]);
const chatHtml = (chat) => (chat || []).length ? "<h3>Chat</h3>" + chat.map((m) => '<div class="msg"><b>' + who(m.by, m.role) + "</b> <span class=\"t\">" + when(m.at) + "</span><div>" + esc(m.text) + "</div>" + gallery(m.img || []) + "</div>").join("") : "";
const logHtml = (rows) => rows.length ? "<h3>History</h3><table class=\"log\">" + rows.map((e) => "<tr><td class=\"t\">" + when(e.at) + "</td><td>" + who(e.by, e.role) + "</td><td>" + esc(e.text) + "</td></tr>").join("") + "</table>" : "";

const page = (title, body) => '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(title) + "</title><style>"
  + "body{font:15px/1.45 system-ui,Segoe UI,Arial;margin:0;background:#f4f5f7;color:#1c2330}main{max-width:1000px;margin:0 auto;padding:16px}h1{margin:.2em 0}h2{margin:0 0 6px}h3{margin:14px 0 6px}"
  + ".card{background:#fff;border:1px solid #d9dde4;border-radius:10px;padding:14px;margin:14px 0}.sub,.t{color:#667}table{border-collapse:collapse;width:100%}td,th{padding:4px 8px;vertical-align:top;text-align:left}"
  + ".kv th{width:140px;color:#667;font-weight:600}.log td{border-top:1px solid #eef0f3}.msg{border-top:1px solid #eef0f3;padding:6px 0}.ph{display:flex;flex-wrap:wrap;gap:8px;margin:6px 0}.ph img{height:140px;border-radius:6px;border:1px solid #ccd}"
  + ".part{border:1px solid #e3e6ec;border-radius:8px;padding:8px;margin:8px 0}.chip{display:inline-block;background:#e8eefc;border-radius:99px;padding:1px 9px;font-size:12px;margin-left:6px}.urgent{background:#fde2e2;color:#a11}"
  + "a{color:#1a56c4}input{padding:8px;width:100%;box-sizing:border-box;font-size:15px;margin:8px 0}@media print{.card{break-inside:avoid}}</style></head><body><main>" + body + "</main></body></html>";

// ---- claims ----
const tickets = allTickets(S).sort((a, b) => b.createdAt - a.createdAt);
const claimCards = tickets.map((t) => {
  const ps = partsOf(S, t.ticketId), log = S.log.filter((l) => l.ticketId === t.ticketId).sort((a, b) => a.at - b.at);
  const machines = (t.machines || []).map((m) => '<div class="part"><b>' + esc(m.model) + "</b> · serial " + esc(m.serial) + (m.installedOn ? " · installed " + when(m.installedOn).slice(0, 11) : "") + (m.warrantyYears ? " · warranty " + m.warrantyYears + " yr" : "") + (m.brand ? " · " + esc(m.brand) : "") + gallery(photoIds(m.img)) + "</div>").join("");
  const parts = ps.map((p) => '<div class="part"><b>' + esc(p.name) + "</b> " + esc(p.number) + " × " + p.qty + '<span class="chip">' + esc(p.status) + "</span>" + gallery(photoIds(p.images))
    + (p.thread || []).map((x) => '<div class="sub">' + esc(x.kind) + " · " + who(x.by, x.role) + " · " + when(x.at) + ": " + esc(x.text || "") + gallery(photoIds(x)) + "</div>").join("") + "</div>").join("");
  return '<section class="card" id="' + esc(t.ticketId) + '"><h2>Claim ' + esc(t.ticketId) + (t.urgent ? '<span class="chip urgent">URGENT</span>' : "") + (t.closedAt ? '<span class="chip">closed</span>' : "") + '</h2><div class="sub">' + esc(t.branch) + " · opened " + when(t.createdAt) + " by " + who(t.createdBy) + "</div>"
    + kv([["Claim number", t.claimNo], ["Notes", t.notes]]) + cust(t.customer) + "<h3>Machines</h3>" + machines + "<h3>Parts</h3>" + parts + chatHtml(t.chat) + logHtml(log) + "</section>";
});
fs.writeFileSync(path.join(out, "claims.html"), page("Claims", "<p><a href=\"index.html\">Back</a></p><h1>Claims (" + tickets.length + ")</h1><input id=q placeholder=\"Search this page (or press Ctrl+F)\" oninput=\"for(const c of document.querySelectorAll('section'))c.hidden=!c.textContent.toLowerCase().includes(this.value.toLowerCase())\">" + claimCards.join("")));

// ---- orders and inquiries ----
const orders = Object.values(S.orders || {}).sort((a, b) => b.createdAt - a.createdAt);
const orderCards = orders.map((o) => {
  const lines = o.lines.map((l) => '<div class="part"><b>' + esc(l.name || l.number) + "</b> " + esc(l.number) + " × " + l.qty + (l.brand ? " · " + esc(l.brand) : "") + (l.machine ? " · " + esc(l.machine) : "") + (l.recQty ? " · recommended " + l.recQty : "") + (l.sells ? " · " + esc(l.sells) + " selling" : "")
    + '<span class="chip">' + esc(l.cancelled ? "cancelled" : l.bstatus || "") + "</span>" + gallery(photoIds(l)) + "</div>").join("");
  return '<section class="card" id="' + esc(o.id) + '"><h2>' + (o.intent === "inquiry" ? "Inquiry " : "Order ") + esc(o.code) + (o.kind === "po" ? " · PO " + esc(o.poNo) : " · stock") + (o.urgent ? '<span class="chip urgent">URGENT</span>' : "") + '</h2><div class="sub">'
    + (o.origin === "branch" ? "Request from " + esc(o.branch) : "Delhi's order") + " · " + when(o.createdAt) + " by " + who(o.createdBy) + "</div>" + kv([["Notes", o.notes]]) + cust(o.customer) + "<h3>Parts</h3>" + lines + chatHtml(o.chat) + logHtml(o.log || []) + "</section>";
});
fs.writeFileSync(path.join(out, "orders.html"), page("Orders and inquiries", "<p><a href=\"index.html\">Back</a></p><h1>Orders and inquiries (" + orders.length + ")</h1><input id=q placeholder=\"Search this page (or press Ctrl+F)\" oninput=\"for(const c of document.querySelectorAll('section'))c.hidden=!c.textContent.toLowerCase().includes(this.value.toLowerCase())\">" + orderCards.join("")));

// ---- people ----
const people = db.prepare("SELECT id, name, role, admin FROM users ORDER BY name").all();
fs.writeFileSync(path.join(out, "index.html"), page("Parts Desk backup", "<h1>Parts Desk backup</h1><div class=\"sub\">Made from " + esc(path.basename(file)) + " on " + when(Date.now()) + "</div><div class=\"card\"><h2><a href=\"claims.html\">Claims (" + tickets.length + ")</a></h2><p>Every claim with its machines, parts, photos, chat and full history.</p></div>"
  + "<div class=\"card\"><h2><a href=\"orders.html\">Orders and inquiries (" + orders.length + ")</a></h2><p>Every PO, stock order and inquiry with its parts, chat and full history.</p></div>"
  + "<div class=\"card\"><h2>People (" + people.length + ")</h2><p>" + people.map((u) => esc(u.name) + " (" + esc(u.role) + ")").join(" · ") + "</p></div><p class=\"sub\">" + nPhotos + " photos are in the photos folder. Passwords are not included here.</p>"));
console.log("Readable backup: " + path.resolve(out, "index.html") + "\n  claims " + tickets.length + " · orders and inquiries " + orders.length + " · photos " + nPhotos);
