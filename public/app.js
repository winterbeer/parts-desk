// Parts Desk screens. Works offline: everything is kept on this device (IndexedDB),
// actions wait in an outbox, and sync with the server whenever a connection exists.
import * as C from "./core.js";
import * as O from "./orders.js";
import { openOrderChat, unseenOrders, markOrderSeen } from "./orders-ui.js";
import { renderDelhiDesk } from "./delhi.js";
import { claimTable, claimCsv } from "./claims-table.js";
import { renderImageDesk, renderImageRequests, imageCount, deskNames } from "./imgdesk.js";
import { renderOrders, renderOrdersOverview, renderSupplierMaster, renderPriceList, focusOrder, setPriceQuery, attachCompanyFill, attentionCount } from "./orders-ui.js";
import * as Q from "./search.js";
import { replyIndex, summarize, byPerson, fmtDur, replyLine, stepSamples, stepSummary, stepHeadline } from "./replytime.js";
const { ST, LABEL, SLA_MS } = C;

/* ---------- local storage (IndexedDB) ---------- */
const dbp = new Promise((res, rej) => {
  const r = indexedDB.open("partsdesk", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("kv");
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});
async function kvGet(k) {
  const d = await dbp;
  return new Promise((res, rej) => { const q = d.transaction("kv").objectStore("kv").get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
}
async function kvSet(k, v) {
  const d = await dbp;
  return new Promise((res, rej) => { const t = d.transaction("kv", "readwrite"); t.objectStore("kv").put(v, k); t.oncomplete = () => res(); t.onerror = () => rej(t.error); });
}

/* ---------- photos ---------- */
// Photos are shrunk on the device, kept in IndexedDB, and uploaded (before the action that
// mentions them) whenever there is a connection. Viewers download each one once and keep it.
const imgMem = new Map();
function loadImage(file) {
  return new Promise((res, rej) => {
    const u = URL.createObjectURL(file), i = new Image();
    i.onload = () => { URL.revokeObjectURL(u); res(i); };
    i.onerror = () => { URL.revokeObjectURL(u); rej(new Error("Could not read that photo. Try a JPEG or PNG.")); };
    i.src = u;
  });
}
async function shrink(file) {
  const i = await loadImage(file), k = Math.min(1, 1280 / Math.max(i.naturalWidth, i.naturalHeight));
  const c = document.createElement("canvas"); c.width = Math.round(i.naturalWidth * k); c.height = Math.round(i.naturalHeight * k);
  c.getContext("2d").drawImage(i, 0, 0, c.width, c.height);
  for (let q = 0.72; q >= 0.3; q -= 0.14) { const d = c.toDataURL("image/jpeg", q); if (d.length <= 440000) return d; }
  throw new Error("That photo is too detailed. Take a closer shot.");
}
// The upload list is read, changed and written back. Several photos are saved at once (Promise.all),
// so those updates must take turns or they overwrite each other and photos are never uploaded.
let imgqLock = Promise.resolve();
function imgqUpdate(fn) {
  const run = imgqLock.then(async () => kvSet("imgq", fn((await kvGet("imgq")) || [])));
  imgqLock = run.catch(() => {});
  return run;
}
async function queuePhoto(file) {
  const id = crypto.randomUUID().replace(/-/g, "").slice(0, 24), data = await shrink(file);
  await kvSet("img:" + id, data); imgMem.set(id, data);
  await imgqUpdate((q) => q.concat(id));
  return id;
}
async function getImg(id) {
  if (imgMem.has(id)) return imgMem.get(id);
  let d = null; try { d = await kvGet("img:" + id); } catch (e) {}
  if (!d && key) {
    try { const r = await fetch("/api/image?id=" + encodeURIComponent(id), { headers: { "x-key": key } }); if (r.ok) { d = (await r.json()).data; await kvSet("img:" + id, d); } } catch (e) {}
  }
  if (d) imgMem.set(id, d);
  return d;
}
const imgTry = new Map();
function imgEl(id) {
  const el = h("img", { class: "ph", alt: "Loading photo", "data-id": id, onclick: () => openPhoto(id) });
  if (imgMem.has(id)) el.src = imgMem.get(id);
  else {
    el.classList.add("ph-load");
    fillImg(id);
  }
  return el;
}
// Keeps trying for a while: the photo may still be uploading from the sender's device.
function fillImg(id) {
  getImg(id).then((d) => {
    const els = document.querySelectorAll('img[data-id="' + id + '"]');
    if (d) { imgTry.delete(id); els.forEach((e) => { e.src = d; e.classList.remove("ph-load"); }); return; }
    const n = (imgTry.get(id) || 0) + 1; imgTry.set(id, n);
    if (n < 8) setTimeout(() => fillImg(id), Math.min(30000, 3000 * n));
    else { imgTry.delete(id); els.forEach((e) => { e.alt = "Photo not available yet"; }); }
  });
}
function openPhoto(id) {
  if (!imgMem.has(id)) return;
  let close; close = openModal(h("div", { class: "modal photo" }, h("img", { src: imgMem.get(id), alt: "Part photo" }), h("button", { class: "btn", type: "button", text: "Close", onclick: () => close() })));
}
async function uploadPhotos() {
  for (const id of (await kvGet("imgq")) || []) {
    const data = await kvGet("img:" + id);
    if (data) {
      const r = await fetch("/api/image", { method: "POST", headers: { "content-type": "application/json", "x-key": key }, body: JSON.stringify({ id, data }) });
      if (r.status === 401) return false;
      if (!r.ok && r.status !== 400 && r.status !== 403) throw new Error("photo upload " + r.status);
    }
    await imgqUpdate((q) => q.filter((x) => x !== id));
  }
  return true;
}

/* ---------- app state ---------- */
// One login that works at two desks (Bangalore): this device says which one, with a header on every call to the server.
const MODE_KEY = "pd_mode", getMode = () => { try { return localStorage.getItem(MODE_KEY) === "answer" ? "answer" : "request"; } catch (e) { return "request"; } };
{ const nativeFetch = window.fetch.bind(window);
  window.fetch = (u, o) => { if (getMode() === "answer" && typeof u === "string" && u.startsWith("/api/")) o = Object.assign({}, o, { headers: Object.assign({}, (o && o.headers) || {}, { "x-mode": "answer" }) }); return nativeFetch(u, o); }; }
let key = null, me = null, people = {}, events = [], outbox = [], cursor = 0, skew = 0, rejections = [], epoch = null, chatSeen = {};
let S = C.emptyState(), online = navigator.onLine, syncing = false, lastSync = 0, loaded = false;
const ui = { ov: "claims", bview: "claims", sup: "price", reg: "all", tab: null, filter: "open", age: 0, look: (() => { try { return localStorage.getItem("pd_clook") === "table" ? "table" : "tiles"; } catch (e) { return "tiles"; } })(), q: "", drawer: null, svcFilter: "open", branch: "all", gopen: {}, supplier: "all", sopen: {} };
const now = () => Date.now() + skew;
const uid = () => crypto.randomUUID().replace(/-/g, "").slice(0, 24);
const ACTION = {
  "ticket.request": "New request", "ticket.urgent": "Urgent flag", "ticket.msg": "New message", "part.in_progress": "In progress", "part.in_stock": "In stock", "part.not_in_stock": "Not in stock",
  "part.supplier": "Supplier contact", "part.order": "Ordered", "part.order_update": "Order update", "part.arrived": "Arrived",
  "part.dispatch": "Dispatched", "part.dispatch_request": "Dispatch request", "part.dispatch_date": "Dispatch date", "part.sanswer": "Supplier answer", "part.sreceive": "Supplier part", "part.quote": "Quote", "part.quote_reply": "Quote reply", "part.received": "Received", "part.fitted": "Fitted", "part.wrong": "Wrong part",
  "part.return_sent": "Sent back", "part.return_confirmed": "Return confirmed", "part.cancel": "Cancel request", "ticket.edit": "Edit claim", "part.edit": "Edit part", "ticket.close": "Close ticket", "ticket.close_remark": "Close with remark", "ticket.remove": "Delete ticket", "ticket.remove_answer": "Answer to delete", "ticket.restore": "Restore ticket", "part.delegate": "Hand to the branch", "part.escalate": "Asked Delhi Spares", "part.forward": "Forwarded to Spares", "part.hubship": "Sent from stock", "part.reclaim": "Take back", "part.assess": "Claim checked", "part.reply": "Reply", "part.query": "Question", "part.confirm": "Part confirmed", "part.claim": "Supplier claim", "part.claim_answer": "Supplier answer", "part.claim_done": "Supplier claim settled", "part.refitted": "Machine refitted", "part.sreceive": "Supplier part", "part.sanswer": "Supplier answer",
};
Object.assign(ACTION, O.ACTION); // Order master action names
Object.assign(ACTION, { "img.ask": "Image needed", "img.give": "Image sent", "img.msg": "New message", "img.close": "Image request closed" });

function rebuild() {
  O.setHubLabel(me && (me.role === "service" || me.role === "spares") && C.regionOf(me.branch) === "south" ? "Bangalore" : "Delhi"); // what screens call the hub desk
  const base = C.fold(events).state;
  C.fold(outbox.map((c) => Object.assign({}, c, { sat: null })), base);
  S = C.deskView(base, me);
}
const persist = () => Promise.all([kvSet("events", events), kvSet("outbox", outbox), kvSet("cursor", cursor), kvSet("rejections", rejections)]);

/* ---------- alerts: a ping when something new lands on your desk ---------- */
// Works while the app is open (a tab, or the installed app, even in the background).
// What counts as "for you": Spares hears about new requests, replies, wrong parts and returns sent
// back; Service hears about answers, orders, dispatches, questions and confirmed returns.
const ALERT = { spares: new Set(C.ALERT_TYPES.spares), service: new Set(C.ALERT_TYPES.service), manager: new Set(C.ALERT_TYPES.manager), photo: new Set(C.ALERT_TYPES.photo) };
let alertsOn = true, unread = 0, actx = null;
try { alertsOn = localStorage.getItem("pd_alerts") !== "off"; } catch (e) {}
function unlockAudio() {
  try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); if (actx.state === "suspended") actx.resume(); } catch (e) {}
}
["pointerdown", "keydown", "touchstart"].forEach((ev) => document.addEventListener(ev, unlockAudio, { passive: true }));
function ping() {
  if (!actx || actx.state !== "running") return;
  const t = actx.currentTime;
  [[880, 0], [1318, 0.15]].forEach(([f, d]) => {
    const o = actx.createOscillator(), g = actx.createGain();
    o.type = "sine"; o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t + d); g.gain.exponentialRampToValueAtTime(0.28, t + d + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.5);
    o.connect(g); g.connect(actx.destination); o.start(t + d); o.stop(t + d + 0.55);
  });
}
function setTitle() { document.title = (unread ? "(" + unread + ") " : "") + "Parts Desk"; }
function sysNotify(msg) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  const opt = { body: msg, icon: "/icon-192.png", tag: "parts-desk", renotify: true };
  if (navigator.serviceWorker) navigator.serviceWorker.ready.then((r) => r.showNotification("Parts Desk", opt)).catch(() => { try { new Notification("Parts Desk", opt); } catch (e) {} });
  else try { new Notification("Parts Desk", opt); } catch (e) {}
}
function alertNew(list, before) {
  const set = me && ALERT[me.role];
  if (!before || !set || !alertsOn) return; // before = 0 is a first download: nothing is "new"
  const mine = list.filter((e) => e.by !== me.id && (set.has(e.type) || (me.role === "service" && e.type === "ticket.request" && e.branch && e.branch !== me.branch)) && !(me.role === "spares" && C.ownCmd(S, e)));
  if (!mine.length) return;
  const msg = mine.length === 1 ? nameOf(mine[0].by, mine[0].role) + ": " + (ACTION[mine[0].type] || "update") + (mine[0].type === "ticket.msg" && mine[0].p && mine[0].p.ticketId ? " on " + mine[0].p.ticketId : "") : mine.length + " new updates on your desk";
  ping(); try { navigator.vibrate && navigator.vibrate([120, 60, 120]); } catch (e) {}
  if (document.hidden) { unread += mine.length; setTitle(); sysNotify(msg); } else toast(msg, "info");
}
// Push: lets the server wake this device when the app is closed. The browser keeps the address;
// we only tell the server where to knock.
const pushOK = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const keyBytes = (b64) => Uint8Array.from(atob(b64.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
async function ensurePush() {
  if (!pushOK() || !key || !me || me.role === "manager" || !alertsOn || Notification.permission !== "granted") return;
  try {
    const kr = await fetch("/api/push/key", { headers: { "x-key": key } });
    if (!kr.ok) return;
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes((await kr.json()).key) }));
    await fetch("/api/push/subscribe", { method: "POST", headers: { "content-type": "application/json", "x-key": key }, body: JSON.stringify({ endpoint: sub.endpoint }) });
  } catch (e) {}
}
async function dropPush() {
  if (!pushOK()) return;
  try {
    const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
    if (!sub) return;
    await fetch("/api/push/unsubscribe", { method: "POST", headers: { "content-type": "application/json", "x-key": key }, body: JSON.stringify({ endpoint: sub.endpoint }) });
    await sub.unsubscribe();
  } catch (e) {}
}
function toggleAlerts() {
  alertsOn = !alertsOn;
  try { localStorage.setItem("pd_alerts", alertsOn ? "on" : "off"); } catch (e) {}
  if (!alertsOn) dropPush();
  else {
    unlockAudio(); setTimeout(ping, 50);
    if (!("Notification" in window)) toast("This browser cannot show alerts. On iPhone, add the app to the Home Screen first.", "warn");
    else if (Notification.permission === "denied") toast("Alerts are blocked for this site. Allow notifications in the browser settings.", "warn");
    else if (Notification.permission === "default") Notification.requestPermission().then(ensurePush);
    else ensurePush();
  }
  render();
}

/* ---------- sync ---------- */
let again = false;
async function sync() {
  if (!key) return;
  if (syncing) { again = true; return; }
  syncing = true; renderStatus();
  try {
    do {
      again = false;
      // Photos go up before every batch, so an action never reaches the server ahead of its photo.
      if (!(await uploadPhotos())) { key = null; await kvSet("key", null); renderLogin("You were signed out. Sign in again."); return; }
      const batch = outbox.slice(0, 50);
      const r = await fetch("/api/sync", { method: "POST", headers: { "content-type": "application/json", "x-key": key }, body: JSON.stringify({ commands: batch, cursor }) });
      if (r.status === 401) { key = null; await kvSet("key", null); renderLogin("You were signed out. Sign in again."); return; }
      if (!r.ok) throw new Error("server " + r.status);
      const j = await r.json();
      skew = j.now - Date.now();
      // The shared record was reset (or this is the first time we see its marker): our saved copy may hold tickets the server no longer has. Drop it and download afresh. Unsent actions are kept.
      if (j.epoch && j.epoch !== epoch) {
        events = []; cursor = 0; rejections = []; epoch = j.epoch;
        await Promise.all([kvSet("epoch", epoch), persist()]); rebuild(); render(); again = true; continue;
      }
      if (j.me && JSON.stringify(j.me) !== JSON.stringify(me)) { me = j.me; await kvSet("me", me); } // an admin may have changed role or branch
      const seenUpTo = cursor, known = new Set(events.map((e) => e.seq));
      for (const e of j.events) if (!known.has(e.seq)) events.push(e);
      events.sort((a, b) => a.seq - b.seq);
      for (const e of j.events) cursor = Math.max(cursor, e.seq);
      if (j.events.some((e) => e.by && !people[e.by] && e.by !== C.SYSTEM) || Object.values(people).some((x) => !("branch" in x))) { try { const m = await fetch("/api/me", { headers: { "x-key": key } }); if (m.ok) { people = (await m.json()).people || people; await kvSet("people", people); } } catch (e) {} } // someone new acted: learn their name
      for (const rj of j.rejected) {
        const c = outbox.find((o) => o.id === rj.id);
        rejections.push({ id: rj.id, error: rj.error, type: c ? c.type : "", at: Date.now() });
      }
      const done = new Set([...j.dups, ...j.rejected.map((x) => x.id), ...j.events.map((e) => e.id)]);
      const before = outbox.length;
      outbox = outbox.filter((o) => !done.has(o.id));
      await persist(); rebuild(); render(); alertNew(j.events, seenUpTo);
      if (j.events.length >= 2000 || (outbox.length && outbox.length < before)) again = true;
    } while (again);
    online = true; lastSync = Date.now();
  } catch (e) { online = false; }
  finally { syncing = false; renderStatus(); }
}

async function send(type, p) {
  const c = { id: uid(), type, p, by: me.id, role: me.photo && type.startsWith("img.") ? "photo" : me.role, branch: me.branch || null, at: Date.now() };
  if (C.isPlain(me)) c.plain = true;
  const err = C.validate(S, Object.assign({}, c, { sat: null }), true);
  if (err) throw new Error(err);
  outbox.push(c);
  await kvSet("outbox", outbox);
  rebuild(); render(); sync();
}

/* ---------- small helpers ---------- */
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  if (props) for (const k in props) {
    const v = props[k]; if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.slice(0, 2) === "on") el.addEventListener(k.slice(2), v);
    else if (k === "text") el.textContent = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  add(el, kids); return el;
}
function add(el, kid) {
  if (kid == null || kid === false) return;
  if (Array.isArray(kid)) { kid.forEach((x) => add(el, x)); return; }
  el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
}
const chip = (text, tone) => h("span", { class: "chip " + (tone || "muted"), text });
const fmtDT = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });
const fmtD = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });
const when = (ms) => (ms ? fmtDT.format(ms) : "-");
const dateOnly = (ms) => (ms ? fmtD.format(ms) : "-");
function dur(ms) {
  ms = Math.max(0, ms); const m = Math.round(ms / 60000);
  if (m < 60) return m + "m";
  const hh = Math.floor(m / 60), mm = m % 60;
  if (hh < 24) return hh + "h " + (mm < 10 ? "0" : "") + mm + "m";
  return Math.floor(hh / 24) + "d " + (hh % 24) + "h";
}
const localInput = (ms) => new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
const nameOf = (id, role) => (people[id] && people[id].name) || (LABEL[role] ? LABEL[role] + " team" : "Someone");
const dayMs = (v) => (v ? new Date(v + "T12:00").getTime() : null);
function slaText(s) {
  return { unsent: "Not sent yet, waiting for a connection", running: "24 h clock: " + dur(s.ms) + " left", overdue: "24 h clock: " + dur(s.ms) + " overdue",
    done: "Responded in " + dur(s.ms), late: "Responded late, after " + dur(s.ms) }[s.kind];
}
function partSummary(parts) {
  if (!parts.length) return "No parts yet";
  const c = {}; parts.forEach((p) => { c[p.status] = (c[p.status] || 0) + 1; });
  return parts.length + (parts.length > 1 ? " parts" : " part") + " · " + Object.keys(c).map((s) => c[s] + " " + ST[s].label.toLowerCase()).join(", ");
}

/* ---------- dialogs ---------- */
// A form opened with a draft key (new claim, order, enquiry) is only hidden when you tap outside it or press Escape: the same form, with
// everything typed in it, comes back when you open it again. It is thrown away only by Clear or after Submit (close).
const drafts = {};
function showDraft(key) { const d = drafts[key]; if (!d) return false; d.show(); toast("Your draft is back. Carry on, or press Clear to start again."); return true; }
function openModal(node, keep) {
  const back = h("div", { class: "modal-back" }, node);
  const hide = () => { back.remove(); document.removeEventListener("keydown", esc); };
  const close = () => { hide(); if (keep) delete drafts[keep]; };
  const esc = (e) => { if (e.key === "Escape") (keep ? hide : close)(); };
  const show = () => { document.addEventListener("keydown", esc); document.getElementById("modals").append(back); };
  back.addEventListener("mousedown", (e) => { if (e.target === back) (keep ? hide : close)(); });
  show();
  if (keep) drafts[keep] = { show };
  const f = node.querySelector("input,textarea,select");
  if (f) f.focus();
  return close;
}
function dialog(o) {
  const fields = o.fields || [], ids = {}, wraps = {}, n = Math.random().toString(36).slice(2, 6);
  const err = h("div", { class: "err", role: "alert" });
  const body = fields.map((f) => {
    const id = "f_" + n + "_" + f.id; ids[f.id] = id; let ctl;
    if (f.type === "textarea") ctl = h("textarea", { id, rows: 2, placeholder: f.placeholder || "" });
    else if (f.type === "checkbox") { ctl = h("input", { id, type: "checkbox" }); if (f.value) ctl.checked = true; }
    else if (f.type === "file") ctl = h("input", { id, type: "file", accept: "image/*", multiple: true });
    else if (f.type === "select") ctl = h("select", { id }, f.options.map((o) => h("option", { value: o[0], text: o[1] })));
    else ctl = h("input", { id, type: f.type || "text", placeholder: f.placeholder || "", min: f.min, list: f.list && f.list.length ? id + "_dl" : null });
    if (f.type !== "checkbox" && f.type !== "file" && f.value != null) ctl.value = f.value;
    const w = f.type === "checkbox"
      ? h("div", { class: "field check" }, ctl, h("label", { for: id, text: f.label }))
      : h("div", { class: "field" }, h("label", { for: id, text: f.label + (f.required ? " *" : "") }), ctl, f.hint ? h("div", { class: "hint", text: f.hint }) : null);
    if (f.list && f.list.length) w.append(h("datalist", { id: id + "_dl" }, f.list.map((x) => h("option", { value: x }))));
    wraps[f.id] = w; ctl.addEventListener("input", refresh); ctl.addEventListener("change", refresh);
    return w;
  });
  const vals = () => { const v = {}; fields.forEach((f) => { const el = document.getElementById(ids[f.id]); v[f.id] = f.type === "checkbox" ? (el ? el.checked : false) : f.type === "file" ? (el ? Array.from(el.files).slice(0, C.MAX_IMGS) : []) : (el ? el.value.trim() : ""); }); return v; };
  function refresh() { const v = vals(); fields.forEach((f) => { if (f.showIf) wraps[f.id].hidden = !f.showIf(v); }); }
  let close;
  const submit = h("button", { type: "submit", class: "btn " + (o.danger ? "danger" : "primary"), text: o.submit || "Save" });
  const form = h("form", { class: "modal", novalidate: true, onsubmit: async (e) => {
    e.preventDefault(); const v = vals(); err.textContent = "";
    for (const f of fields) if (f.required && (!f.showIf || f.showIf(v)) && !v[f.id]) { err.textContent = "Fill in: " + f.label; document.getElementById(ids[f.id]).focus(); return; }
    submit.disabled = true;
    try { await o.onSubmit(v); close(); }
    catch (x) { err.textContent = (x && x.message) || "Could not save."; submit.disabled = false; }
  } },
    h("h2", { text: o.title }), o.intro ? h("p", { class: "intro", text: o.intro }) : null, body, err,
    h("div", { class: "modal-f" }, h("button", { type: "button", class: "btn ghost", text: "Cancel", onclick: () => close() }), submit));
  close = openModal(form); refresh();
}

// The request form. At the top: ticket ID and claim number. Then the customer (a collapsible box), then one
// collapsible box per machine (model, serial number, installation date, and that machine's own parts), then notes.
// "Add part" lives inside a machine box; "Add another machine" sits below the boxes. When a ticket already
// exists (the Add part button on the Claims desk) the ticket and customer are skipped, and each box can
// either be a new machine or more parts for a machine the ticket already has.
function requestDialog(o) {
  o = o || {};
  const draftKey = "claim:" + (o.ticketId || "new");
  if (showDraft(draftKey)) return;
  const existing = o.ticketId ? S.tickets[o.ticketId] : null;
  const err = h("div", { class: "err", role: "alert" }), n = Math.random().toString(36).slice(2, 6), boxes = [];
  let close;
  const fld = (label, ctl, x) => h("div", { class: "field" + (x && x.wide ? " span2" : "") }, h("label", { for: ctl.id, text: label + (x && x.req ? " *" : "") }), ctl, x && x.hint ? h("div", { class: "hint", text: x.hint }) : null);
  const inp = (type, ph, extra) => h("input", Object.assign({ id: "i_" + Math.random().toString(36).slice(2, 8), type: type || "text", placeholder: ph || "" }, extra || {}));
  const slot = (label, req) => {
    const fi = h("input", { type: "file", accept: "image/*" }), th = h("div", { class: "thumbs" }), st = { file: null };
    fi.id = "sl_" + Math.random().toString(36).slice(2, 8);
    fi.addEventListener("change", () => { st.file = fi.files[0] || null; th.textContent = ""; if (st.file) th.append(h("img", { class: "ph sm", src: URL.createObjectURL(st.file), alt: "" })); });
    return { fi, st, el: h("div", { class: "field" }, h("label", { for: fi.id, text: label + (req ? " *" : "") }), fi, th) };
  };
  const acc = (title, sub, body, open) => h("details", { class: "acc", open: open ? true : false }, h("summary", null, h("span", { class: "acc-t", text: title }), h("span", { class: "acc-s", text: sub })), h("div", { class: "acc-b" }, body));

  // ---- top: ticket and claim ----
  const tidIn = inp("text", "e.g. TKT-24817", { value: o.ticketId || "", disabled: !!o.ticketId }), claimIn = inp("text", "Claim number");
  const hint = h("div", { class: "hint" });
  // ---- customer ----
  const cName = inp("text", "Customer name"), cPhone = inp("tel", "Phone number"), cCompany = inp("text", "Company name"), cAddr = h("textarea", { id: "ca_" + n, rows: 2, placeholder: "Company address" });
  const cSub = h("span", { class: "acc-s", text: "Name, phone, company and address" });
  const cmLists = existing ? [] : attachCompanyFill(S, { name: cName, company: cCompany, phone: cPhone, address: cAddr }); // type a known company and the rest fills in
  const refreshCust = () => { cSub.textContent = [cName.value.trim(), cCompany.value.trim()].filter(Boolean).join(" · ") || "Name, phone, company and address"; };
  [cName, cCompany].forEach((el) => el.addEventListener("input", refreshCust));
  const secC = h("details", { class: "acc", open: false }, h("summary", null, h("span", { class: "acc-t", text: "Customer details" }), cSub),
    h("div", { class: "acc-b" }, [fld("Customer name", cName, { req: true }), fld("Phone number", cPhone, { req: true }), fld("Company name", cCompany, { req: true }), ...cmLists, fld("Company address", cAddr, { wide: true, req: true })]));
  const notes = h("textarea", { id: "nt_" + n, rows: 3, placeholder: "Anything Spares should know" });
  const urgentBox = h("input", { type: "checkbox", id: "ug_" + n });

  // ---- machines ----
  const totals = h("div", { class: "totals" }), boxList = h("div", { class: "mlist" });
  function updateTotals() {
    const parts = boxes.reduce((a, b) => a + b.rows.filter((r) => r.nm.value.trim()).length, 0), qty = boxes.reduce((a, b) => a + b.rows.filter((r) => r.nm.value.trim()).reduce((x, r) => x + Math.max(1, parseInt(r.q.value, 10) || 1), 0), 0);
    totals.textContent = boxes.length + (boxes.length === 1 ? " machine" : " machines") + " · " + parts + (parts === 1 ? " part" : " parts") + (qty !== parts ? " (" + qty + " pieces)" : "");
  }
  function refreshBox(b) {
    const i = boxes.indexOf(b), ex = existing && b.sel && b.sel.value ? existing.machines.find((m) => m.id === b.sel.value) : null;
    const named = b.rows.filter((r) => r.nm.value.trim()).length, by = ex ? ex.installedBy : b.by.value.trim(), model = ex ? ex.model : b.model.value.trim();
    b.title.textContent = "Machine " + (i + 1) + (model ? " · " + model : "");
    b.sub.textContent = named + (named === 1 ? " part" : " parts") + (by ? " · installed by " + by : "");
    b.fields.hidden = !!ex; b.removeBtn.hidden = boxes.length < 2;
  }
  function refreshAll() { boxes.forEach(refreshBox); updateTotals(); }

  function addRow(b) {
    const nm = inp("text", "Part name"), no = inp("text", "Part number"), q = inp("number", "", { min: "1", value: "1" });
    const slots = [slot("Photo 1", true), slot("Photo 2", true), slot("Photo 3 (optional)", false)], r = { nm, no, q, slots };
    [nm, q].forEach((el) => el.addEventListener("input", refreshAll));
    const row = h("div", { class: "prow" },
      h("div", { class: "field nm" }, h("label", { for: nm.id, text: "Part name *" }), nm), h("div", { class: "field" }, h("label", { for: no.id, text: "Part number *" }), no), h("div", { class: "field" }, h("label", { for: q.id, text: "Qty" }), q),
      h("button", { type: "button", class: "btn ghost", text: "Remove", onclick: () => { if (b.rows.length > 1) { b.rows.splice(b.rows.indexOf(r), 1); row.remove(); refreshAll(); } } }),
      h("div", { class: "ph-field" }, h("div", { class: "hint", text: "Photos are optional, up to " + C.MAX_IMGS + "." }), h("div", { class: "slots" }, slots.map((x) => x.el))));
    b.rows.push(r); b.list.append(row); refreshAll();
  }
  function addMachine(open) {
    const b = { rows: [], mid: uid() };
    b.model = inp("text", "Machine model"); b.serial = inp("text", "Serial number"); b.date = inp("date"); b.warranty = inp("number", "", { min: "1", max: "10", value: "1" }); b.by = inp("text", "Who installed it"); b.photo = slot("Machine photo (optional)", false);
    b.brand = inp("text", "Type the brand (optional)", { autocomplete: "off" });
    b.list = h("div", { style: "display:grid;gap:10px" });
    b.title = h("span", { class: "acc-t" }); b.sub = h("span", { class: "acc-s" });
    b.fields = h("div", { class: "acc-b flat2" }, [fld("Machine model", b.model, { req: true }), fld("Serial number", b.serial, { req: true }), fld("Installation date", b.date, { req: true }), fld("Warranty given (years)", b.warranty, { req: true, hint: "Usually 1; some customers get 2 or 3." }), fld("Installed by (optional)", b.by), fld("Brand (optional)", b.brand), b.photo.el]);
    b.sel = existing ? h("select", { id: "ms_" + Math.random().toString(36).slice(2, 8) }, [h("option", { value: "", text: "A new machine" }), existing.machines.map((m, k) => h("option", { value: m.id, text: "Machine " + (k + 1) + " · " + C.machineLabel(m) + " (on this ticket)" }))]) : null;
    if (b.sel) b.sel.addEventListener("change", refreshAll);
    b.removeBtn = h("button", { type: "button", class: "btn ghost", text: "Remove machine", onclick: () => { if (boxes.length > 1) { boxes.splice(boxes.indexOf(b), 1); b.el.remove(); refreshAll(); } } });
    b.el = h("details", { class: "acc mbox", open: open ? true : false }, h("summary", null, b.title, b.sub),
      h("div", { class: "mbody" }, b.sel ? fld("Add parts to", b.sel, { wide: true }) : null, b.fields,
        h("h3", { class: "acc-h3", text: "Parts for this machine" }), b.list,
        h("div", { class: "mfoot" }, h("button", { type: "button", class: "btn", text: "+ Add part", onclick: () => addRow(b) }), b.removeBtn)));
    [b.model, b.by].forEach((el) => el.addEventListener("input", refreshAll));
    boxes.push(b); boxList.append(b.el); addRow(b); refreshAll();
    return b;
  }
  addMachine(true);
  const addMachineBtn = h("button", { type: "button", class: "btn", text: "+ Add machine", onclick: () => { addMachine(true); boxes[boxes.length - 1].el.scrollIntoView({ block: "nearest" }); } });

  // ---- an already existing ticket id typed into a new request ----
  function checkTid() {
    const t = S.tickets[C.normTid(tidIn.value)];
    hint.textContent = !tidIn.value.trim() ? "" : t ? "That ticket already exists. Open it in the Claim master and use Add part." : "";
    hint.className = "hint" + (t ? " warnhint" : "");
  }
  tidIn.addEventListener("input", checkTid);

  const submit = h("button", { type: "submit", class: "btn primary", text: "Send to Spares" });
  const form = h("form", { class: "modal wide", novalidate: true, onsubmit: async (e) => {
    e.preventDefault(); err.textContent = "";
    const fail = (m, el, sec) => { err.textContent = m; if (sec) sec.open = true; if (el) el.focus(); };
    const tid = tidIn.value.trim();
    if (!tid) return fail("Enter the ticket ID.", tidIn);
    if (!existing) {
      if (S.tickets[C.normTid(tid)]) return fail("That ticket already exists. Open it in the Claim master and use Add part.", tidIn);
      if (!claimIn.value.trim()) return fail("Enter the claim number.", claimIn);
      if (!cName.value.trim()) return fail("Enter the customer name.", cName, secC);
      if (cPhone.value.replace(/\D/g, "").length < 6) return fail("Enter a valid customer phone number.", cPhone, secC);
      if (!cCompany.value.trim()) return fail("Enter the company name.", cCompany, secC);
      if (!cAddr.value.trim()) return fail("Enter the company address.", cAddr, secC);
    }
    const machines = [];
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i], at = "Machine " + (i + 1) + ": ", isOld = !!(b.sel && b.sel.value);
      if (!isOld) {
        if (!b.model.value.trim()) return fail(at + "enter the machine model.", b.model, b.el);
        if (!b.serial.value.trim()) return fail(at + "enter the serial number.", b.serial, b.el);
        if (!b.date.value) return fail(at + "enter the installation date.", b.date, b.el);
        const wy = Number(b.warranty.value); if (!Number.isInteger(wy) || wy < 1 || wy > 10) return fail(at + "enter the warranty in whole years (1 to 10).", b.warranty, b.el);
      }
      const parts = [];
      for (const r of b.rows) {
        const nm = r.nm.value.trim(), no = r.no.value.trim(), files = r.slots.map((x) => x.st.file).filter(Boolean);
        if (!nm && !no && !files.length && b.rows.length > 1) continue;
        if (!nm) return fail(at + "every part needs a name.", r.nm, b.el);
        if (!no) return fail(at + "every part needs a part number.", r.no, b.el);
        if (files.length < C.MIN_PART_IMGS) return fail(at + "add at least " + C.MIN_PART_IMGS + " photos of " + nm + ".", (r.slots.find((x) => !x.st.file) || r.slots[0]).fi, b.el);
        parts.push({ pid: uid(), name: nm, number: no, qty: Math.max(1, parseInt(r.q.value, 10) || 1), files });
      }
      if (!parts.length) return fail(at + "add at least one part.", null, b.el);
      machines.push({ b, isOld, parts });
    }
    submit.disabled = true;
    try {
      err.textContent = "Preparing photos…";
      const out = [];
      for (const m of machines) {
        for (const p of m.parts) { p.img = await Promise.all(p.files.map(queuePhoto)); delete p.files; }
        if (m.isOld) out.push({ mid: m.b.sel.value, parts: m.parts });
        else out.push({ mid: m.b.mid, model: m.b.model.value.trim(), serial: m.b.serial.value.trim(), installedOn: dayMs(m.b.date.value), warrantyYears: Number(m.b.warranty.value) || 1, installedBy: m.b.by.value.trim(), brand: m.b.brand.value.trim(),
          img: m.b.photo.st.file ? await queuePhoto(m.b.photo.st.file) : null, parts: m.parts });
      }
      const body = { ticketId: tid, machines: out };
      if (urgentBox.checked) body.urgent = true;
      if (!existing) Object.assign(body, { claimNo: claimIn.value.trim(), notes: notes.value.trim(),
        customer: { name: cName.value.trim(), phone: cPhone.value.trim(), company: cCompany.value.trim(), address: cAddr.value.trim() } });
      err.textContent = "";
      await send("ticket.request", body); ui.tab = "master"; try { localStorage.setItem("pd_tab", "master"); } catch (e) {} close(); render();
    } catch (x) { err.textContent = x.message; submit.disabled = false; }
  } },
    h("h2", { text: o.ticketId ? "Add to " + o.ticketId : "New request" }),
    h("p", { class: "intro", text: "Spares has 24 h from when this reaches the server to answer each part." }),
    h("div", { class: "toprow" }, fld("Ticket ID", tidIn, { req: true }), existing ? null : fld("Claim number", claimIn, { req: true }), h("div", { class: "span2" }, hint)),
    existing ? h("div", { class: "summary" }, [existing.claimNo && "Claim " + existing.claimNo, existing.customer && existing.customer.name, existing.customer && existing.customer.company].filter(Boolean).join(" · ")) : secC,
    h("div", { class: "mhead" }, h("h3", { class: "acc-h3", text: "Machines and parts" }), totals),
    boxList,
    h("div", null, addMachineBtn),
    existing ? null : h("div", { class: "field" }, h("label", { for: "nt_" + n, text: "Notes (optional)" }), notes),
    h("label", { class: "urgent-pick", for: "ug_" + n }, urgentBox, h("span", { text: " Mark as URGENT" })),
    err,
    h("div", { class: "modal-f" }, h("button", { type: "button", class: "btn ghost", title: "Throw away everything you filled in", text: "Clear", onclick: () => { if (window.confirm("Clear everything you filled in?")) close(); } }), submit));
  close = openModal(form, draftKey);
  (o.ticketId ? boxes[0].model : tidIn).focus();
}

// The claim, the customer and every machine, shown on the ticket card and in the timeline panel.
const warrantyText = (m) => { const w = C.warrantyInfo(m, now()); return w.endsAt ? w.years + (w.years === 1 ? " year" : " years") + " · until " + dateOnly(w.endsAt) + (w.inWarranty ? " (in warranty)" : " (ended)") : ""; };
function detailsBlock(t, open) {
  const c = t.customer || {}, ms = t.machines || [], all = C.partsOf(S, t.ticketId);
  const row = (k, v, wide) => (v ? h("div", { class: "kv" + (wide ? " span2" : "") }, h("span", { class: "k", text: k }), h("span", { class: "v", text: String(v) })) : null);
  const cards = ms.map((m, i) => {
    const np = all.filter((p) => p.machineId === m.id).length;
    return h("div", { class: "mcard span2" },
      h("div", { class: "mcard-h" }, h("b", { text: "Machine " + (i + 1) + " · " + m.model }), h("span", { class: "sub", text: np + (np === 1 ? " part" : " parts") + (m.installedBy ? " · installed by " + m.installedBy : "") })),
      h("div", { class: "mcard-b" }, row("Brand", m.brand), row("Model", m.model), row("Serial number", m.serial), row("Installed on", m.installedOn ? dateOnly(m.installedOn) : ""), row("Warranty", warrantyText(m)), row("Installed by", m.installedBy),
        m.img ? h("div", { class: "kv" }, h("span", { class: "k", text: "Machine photo" }), h("div", { class: "photos" }, imgEl(m.img))) : null));
  });
  return h("details", { class: "acc info", open: open ? true : false },
    h("summary", null, h("span", { class: "acc-t", text: "Claim, customer and machines" }),
      h("span", { class: "acc-s", text: [t.claimNo && "Claim " + t.claimNo, c.name, ms.length ? ms.length + (ms.length === 1 ? " machine" : " machines") : ""].filter(Boolean).join(" · ") })),
    h("div", { class: "acc-b" },
      row("Branch", C.branchName(t.branch)), row("Claim number", t.claimNo), row("Customer", c.name),
      c.phone ? h("div", { class: "kv" }, h("span", { class: "k", text: "Phone" }), h("a", { class: "v", href: "tel:" + c.phone.replace(/[^\d+]/g, ""), text: c.phone })) : null,
      row("Company", c.company), row("Address", c.address, true), row("Notes", t.notes, true), cards));
}

// A ticket's parts, grouped under the machine each one belongs to.
function partsByMachine(t, ps, opts) {
  const ms = t.machines || [], groups = ms.map((m, i) => ({ title: "Machine " + (i + 1) + " · " + m.model, sub: [m.serial && "Serial " + m.serial, m.installedOn && "installed " + dateOnly(m.installedOn), m.installedBy && "by " + m.installedBy].filter(Boolean).join(" · "), parts: ps.filter((p) => p.machineId === m.id) }));
  const rest = ps.filter((p) => !p.machineId || !ms.some((m) => m.id === p.machineId));
  if (rest.length) groups.push({ title: ms.length ? "Other parts" : "", sub: "", parts: rest });
  return groups.filter((g) => g.parts.length).map((g) => h("div", { class: "mgroup" }, g.title ? h("div", { class: "mgroup-h" }, h("b", { text: g.title }), g.sub ? h("span", { class: "sub", text: g.sub }) : null) : null,
    h("div", { class: "mgrid" }, g.parts.map((p) => partCard(p, opts)))));
}

/* ---------- part actions ---------- */
// Supplier names typed before, offered as quick picks.
const supNames = () => [...new Set(C.allParts(S).flatMap((p) => [p.sup && p.sup.name, p.order && p.order.supplier].concat((p.suppliers || []).map((x) => x.supplier))).filter((n) => n && n !== "a supplier"))].sort((a, b) => a.localeCompare(b));
// What to prefill: the supplier just contacted for this part, else the usual one for this machine or part.
const preSup = (p) => { const l = (p.suppliers || [])[(p.suppliers || []).length - 1], u = C.usualSupplier(S, p), name = l ? l.supplier : u ? u.name : ""; return { name, contact: name ? C.supplierContact(S, name) : "" }; };
const usualHint = (p) => { const u = C.usualSupplier(S, p); return u ? "Usual: " + u.name + " (" + u.why + ")" + (u.contact ? " · " + u.contact : "") : ""; };
const money = (n) => new Intl.NumberFormat("en-IN").format(Math.round(n));
const pinfo = (p) => p.name + " · " + (p.number || "no part number");
const A = {
  urgent: async (t) => { try { await send("ticket.urgent", { ticketId: t.ticketId, on: !t.urgent }); render(); } catch (e) { toast((e && e.message) || "That was not accepted.", "bad"); } },
  inStock: (p) => dialog({ title: "Mark in stock", intro: pinfo(p), submit: "Confirm in stock",
    fields: [{ id: "loc", label: "Shelf / bin (optional)" }, { id: "note", label: "Note (optional)", type: "textarea" }],
    onSubmit: (v) => send("part.in_stock", { pid: p.id, loc: v.loc, note: v.note }) }),
  escalate: (p) => dialog({ title: "Ask Delhi for help", intro: pinfo(p) + ". Delhi Spares takes it from here. Say what you do not have.", submit: "Send to Delhi",
    fields: [{ id: "reason", label: "What help do you need from Delhi?", type: "textarea", placeholder: "e.g. not in Bangalore stock, no local supplier", required: true }],
    onSubmit: (v) => send("part.escalate", { pid: p.id, reason: v.reason }) }),
  requestDelete: (kind, ref, label) => dialog({ title: "Request deletion", intro: label + ". Management approves it; then it is permanently removed, with its photos, chat and history.", submit: "Ask Management to delete",
    fields: [{ id: "reason", label: "Why? (optional)", type: "textarea", placeholder: "e.g. test entry" }], onSubmit: (v) => send("del.request", { rid: uid(), kind, ref, reason: v.reason }) }),
  deleteNow: (kind, ref, label) => dialog({ title: "Delete permanently", danger: true, intro: label + ". It is removed for good, with its photos, chat and history. (A copy is kept in a hidden archive table.)", submit: "Delete permanently", fields: [],
    onSubmit: async () => { const rid = uid(); await send("del.request", { rid, kind, ref }); await send("del.answer", { rid, answer: "approve" }); } }),
  deleteAll: () => dialog({ title: "Delete all demo data", danger: true, submit: "Delete everything", intro: "Every claim, order, supplier price, image request and chat is removed for good. People and their passwords stay. Use this once, before the real start. (A copy is kept in a hidden archive table.)",
    fields: [{ id: "confirm", label: "Type DELETE ALL DEMO DATA to confirm", required: true }], onSubmit: (v) => send("del.all", { confirm: v.confirm }) }),
  hubShip: (p) => dialog({ title: "Send from our stock", intro: pinfo(p) + " for " + C.branchName((S.tickets[p.ticketId] || {}).branch) + ". Spares is not involved.", submit: "Mark as sent",
    fields: [{ id: "courier", label: "Courier / how it was sent (optional)" }, { id: "tracking", label: "Tracking number (optional)" }, { id: "note", label: "Note (optional)", type: "textarea" }],
    onSubmit: (v) => send("part.hubship", { pid: p.id, courier: v.courier, tracking: v.tracking, note: v.note }) }),
  forward: (p) => dialog({ title: "Forward to Spares", intro: pinfo(p) + ". Spares then has 24 h to respond.", submit: "Forward to Spares",
    fields: [{ id: "reason", label: "Why are you forwarding it?", type: "textarea", placeholder: "e.g. not in our stock", required: true }],
    onSubmit: (v) => send("part.forward", { pid: p.id, reason: v.reason }) }),
  delegate: (p) => dialog({ title: "Hand to the branch", intro: pinfo(p) + ". The branch sources and fits it. You can take it back until the branch acts.", submit: "Hand to the branch",
    fields: [{ id: "reason", label: "Note for the branch (optional)", type: "textarea", placeholder: "e.g. please buy it locally" }],
    onSubmit: (v) => send("part.delegate", { pid: p.id, reason: v.reason }) }),
  reclaim: (p) => dialog({ title: "Take it back", intro: pinfo(p) + ". It restarts with a fresh 24 h clock.", submit: "Take it back", fields: [],
    onSubmit: () => send("part.reclaim", { pid: p.id }) }),
  notStock: (p) => dialog({ title: "Mark not in stock", intro: pinfo(p), submit: "Mark not in stock",
    fields: [{ id: "note", label: "Note (optional)", type: "textarea" }, { id: "sup", label: "Supplier contacted now (optional)" },
      { id: "at", label: "Contacted at", type: "datetime-local", value: localInput(Date.now()), showIf: (v) => !!v.sup }],
    onSubmit: (v) => send("part.not_in_stock", { pid: p.id, note: v.note, supplier: v.sup, contactedAt: v.at ? new Date(v.at).getTime() : null }) }),
  supplier: (p) => dialog({ title: "Log supplier contact", intro: pinfo(p), submit: "Save contact",
    fields: [{ id: "sup", label: "Supplier", required: true, list: supNames(), value: preSup(p).name }, { id: "at", label: "Contacted at", type: "datetime-local", value: localInput(Date.now()), required: true },
      { id: "via", label: "Spoke to / channel (optional)", placeholder: "Name, phone, email, portal", value: preSup(p).contact }, { id: "price", label: "Quote / price (optional)" },
      { id: "eta", label: "Promised delivery date (optional)", type: "date" }, { id: "note", label: "Outcome (optional)", type: "textarea" }],
    onSubmit: (v) => send("part.supplier", { pid: p.id, supplier: v.sup, contactedAt: new Date(v.at).getTime(), via: v.via, price: v.price, eta: dayMs(v.eta), note: v.note }).then(() => toast("Contact saved.", "info")) }),
  order: (p) => { dialog({ title: "Place order", intro: pinfo(p) + (p.replacesPartId ? ". Replacement for the wrong part." : ". The customer accepted the quote."), submit: "Mark on order",
    fields: [{ id: "sup", label: "Buying from", required: true, list: supNames(), value: preSup(p).name }, { id: "source", label: "Where from", type: "select", options: [["local", "Local market"], ["supplier", "Supplier directly"]], value: "local" },
      { id: "po", label: "PO number", required: true }, { id: "price", label: "Price (optional)" }, { id: "eta", label: "Expected delivery date", type: "date" }, { id: "trk", label: "Tracking (optional)" }],
    onSubmit: (v) => send("part.order", { pid: p.id, supplier: v.sup, source: v.source, po: v.po, price: v.price, eta: dayMs(v.eta), tracking: v.trk }) }); },
  sanswer: (p) => dialog({ title: "Supplier's answer", intro: pinfo(p) + ". Does the supplier cover this part?", submit: "Save",
    fields: [{ id: "sup", label: "Supplier", required: true, list: supNames(), value: (C.usualSupplier(S, p) || {}).name || "", hint: usualHint(p) }, { id: "answer", label: "The supplier", type: "select", options: [["agree", "Agrees to cover it"], ["reject", "Disagrees: bill the customer"]], value: "agree" },
      { id: "ref", label: "Claim ref (optional)" }, { id: "note", label: "Note (optional)", type: "textarea" }],
    onSubmit: (v) => send("part.sanswer", { pid: p.id, answer: v.answer, supplier: v.sup, ref: v.ref, note: v.note }) }),
  sreceive: (p) => dialog({ title: "Supplier's part arrived", intro: pinfo(p) + (["requested", "not_in_stock", "on_order"].includes(p.status) ? ". It becomes your stock, ready to send." : ". Your stock is replaced."), submit: "Part arrived",
    fields: [{ id: "note", label: "Note (optional)", type: "textarea" }], onSubmit: (v) => send("part.sreceive", { pid: p.id, note: v.note }) }),
  quote: (p) => dialog({ title: "Quote for the customer", intro: pinfo(p) + ". The branch will tell the customer.", submit: "Send quote",
    fields: [{ id: "amount", label: "Price", type: "number", required: true, min: "1" }, { id: "cur", label: "Currency", type: "select", options: [["INR", "INR (₹)"], ["USD", "USD ($)"]], value: "INR" }, { id: "note", label: "Note (optional)" }],
    onSubmit: (v) => send("part.quote", { pid: p.id, amount: Number(v.amount), cur: v.cur, note: v.note }) }),
  quoteReply: (p, accept) => dialog({ title: accept ? "The customer accepts" : "The customer declines", intro: pinfo(p) + " · quote " + O.fmtMoney(p.quote.amount, p.quote.cur) + (accept ? "" : ". The request will end."), submit: accept ? "Accept" : "Decline", danger: !accept,
    fields: [{ id: "note", label: "Note (optional)" }], onSubmit: (v) => send("part.quote_reply", { pid: p.id, accept, note: v.note }) }),
  orderUpdate: (p) => { const o = p.order || {}; dialog({ title: "Update order", intro: pinfo(p) + " · " + (o.supplier || ""), submit: "Save",
    fields: [{ id: "po", label: "PO / order number", value: o.po || "" }, { id: "eta", label: "Expected delivery date", type: "date", value: o.eta ? localInput(o.eta).slice(0, 10) : "" },
      { id: "trk", label: "Tracking", value: o.tracking || "" }, { id: "note", label: "Note (optional)", type: "textarea" }],
    onSubmit: (v) => send("part.order_update", { pid: p.id, po: v.po, eta: dayMs(v.eta), tracking: v.trk, note: v.note }) }); },
  arrived: (p) => dialog({ title: "Part arrived", intro: p.name + " is now in stock.", submit: "Confirm arrival",
    fields: [{ id: "loc", label: "Shelf / bin (optional)" }], onSubmit: (v) => send("part.arrived", { pid: p.id, loc: v.loc }) }),
  dispatch: (p) => dialog({ title: "Dispatched", intro: pinfo(p) + ". The branch sees the courier and tracking number.", submit: "Mark dispatched",
    fields: [{ id: "courier", label: "Courier / transport", placeholder: "Pick one or type another", list: ["DHL", "Blue Dart", "DTDC", "FedEx", "India Post", "Professional Couriers", "By hand"] },
      { id: "tracking", label: "Tracking / docket / LR number", required: true, placeholder: "e.g. 1234567890 (or \"By hand\")" },
      { id: "po", label: "PO number (optional)", hint: "The branch does not see this." }, { id: "note", label: "Note (optional)", type: "textarea" }],
    onSubmit: (v) => send("part.dispatch", { pid: p.id, courier: v.courier, tracking: v.tracking, po: v.po, note: v.note }) }),
  // Arjun's first decision on a part: consumable? under warranty? how will he supply it? (it answers the 24 h clock)
  assess: (p) => {
    const tk = S.tickets[p.ticketId] || {}, mc = (tk.machines || []).find((m) => m.id === p.machineId), w = mc ? C.warrantyInfo(mc, now()) : null;
    const wtxt = w && w.endsAt ? "Installed " + dateOnly(mc.installedOn) + ", " + w.years + (w.years === 1 ? " year" : " years") + " warranty: " + (w.inWarranty ? "in warranty until " : "ended on ") + dateOnly(w.endsAt) + "." : "This machine has no installation date.";
    dialog({ title: "Check this claim", intro: pinfo(p) + (p.qty > 1 ? " × " + p.qty : "") + ". " + wtxt + "", submit: "Save",
      fields: [
        { id: "kind", label: "Is it a consumable part?", type: "select", options: [["no", "No: a normal part"], ["yes", "Yes: it wears out with use (always billed)"]], value: "no" },
        { id: "warranty", label: "Under warranty?", type: "select", options: [["in", "Yes, under warranty"], ["out", "No, out of warranty (billed)"]], value: w && w.inWarranty === false ? "out" : "in", showIf: (v) => v.kind === "no" },
        { id: "source", label: "How will you supply it?", type: "select", options: [["stock", "From my stock"], ["local", "From the local market"], ["supplier", "From the supplier"], ["machine", "Take it from a stock machine (refit it later)"]], value: "stock" },
        { id: "machine", label: "Which machine do you take it from?", required: true, placeholder: "e.g. Demo machine 2", showIf: (v) => v.source === "machine" },
        { id: "cost", label: "Your cost (optional, only you see this)", type: "number", min: 0, showIf: (v) => v.source === "local" || v.source === "supplier" },
        { id: "costCur", label: "Cost currency", list: O.CURRENCIES, value: "INR", showIf: (v) => !!v.cost && (v.source === "local" || v.source === "supplier") },
        { id: "note", label: "Note (optional)", type: "textarea" }],
      onSubmit: (v) => {
        const consumable = v.kind === "yes", warranty = consumable ? (w && w.inWarranty === false ? "out" : "in") : v.warranty, billable = consumable || warranty === "out";
        if (billable && v.source === "machine") throw new Error("A part that is billed is not taken from a stock machine.");
        return send("part.assess", { pid: p.id, consumable, warranty, source: v.source, ready: v.source === "stock" || v.source === "machine", machine: v.source === "machine" ? v.machine : "", cost: v.cost ? Number(v.cost) : null, costCur: v.costCur || "INR", note: v.note });
      } });
  },
  // The claim on the supplier. The price on record (and when it was quoted) is shown, so the same price is never asked for twice.
  claim: (p) => {
    const rows = O.lastPrices(S, p, 6), usual = C.usualSupplier(S, p), err = h("div", { class: "err", role: "alert" });
    let close;
    const id = (k) => "rz_" + k + "_" + p.id.slice(-5);
    const sup = h("input", { id: id("s"), type: "text", placeholder: "Pick the supplier or type a new one", autocomplete: "off", list: id("dl"), value: (rows[0] && rows[0].supplier) || (usual && usual.name) || "" });
    const dl = h("datalist", { id: id("dl") }, [...new Set(supNames().concat((S.prices || []).map((r) => r.supplier)))].map((n) => h("option", { value: n })));
    const price = h("input", { id: id("p"), type: "number", min: "0", step: "0.01", placeholder: "Only if the supplier gave a new price" });
    const cur = h("input", { id: id("c"), type: "text", placeholder: "INR, USD, RMB or type another", autocomplete: "off", list: id("cl"), value: "INR", maxlength: "4" }), curList = h("datalist", { id: id("cl") }, O.CURRENCIES.map((c) => h("option", { value: c }))); let curTouched = false;
    cur.addEventListener("input", () => { curTouched = true; });
    const ref = h("input", { id: id("r"), type: "text", placeholder: "Supplier's claim reference (optional)" });
    const hint = h("div", { class: "hint" });
    const known = () => rows.find((r) => r.supplier.toLowerCase() === sup.value.trim().toLowerCase());
    const showHint = () => { const k = known(); hint.textContent = k ? "Price on record: " + O.fmtMoney(k.price, k.cur) + " each, quoted " + dateOnly(k.at) + ". No need to ask again." : sup.value.trim() ? "No price on record for this supplier." : ""; };
    const useCur = () => { const k = known(); if (k && !curTouched) cur.value = O.curCode(k.cur); }; // a supplier who quoted in RMB last time is probably quoting in RMB again
    sup.addEventListener("input", () => { showHint(); useCur(); }); showHint(); useCur();
    const submit = h("button", { type: "submit", class: "btn primary", text: "Raise with supplier" });
    const fl = (label, ctl, extra) => h("div", { class: "field" }, h("label", { for: ctl.id, text: label }), ctl, extra || null);
    const form = h("form", { class: "modal", novalidate: true, onsubmit: async (e) => {
      e.preventDefault(); err.textContent = "";
      if (!sup.value.trim()) { err.textContent = "Fill in: Supplier"; sup.focus(); return; }
      submit.disabled = true;
      try { await send("part.claim", { pid: p.id, supplier: sup.value.trim(), ref: ref.value.trim(), price: price.value.trim() === "" ? null : Number(price.value), priceCur: cur.value.trim() || "INR" }); close(); }
      catch (x) { err.textContent = x.message; submit.disabled = false; }
    } },
      h("h2", { text: "Raise with supplier" }), h("p", { class: "intro", text: pinfo(p) + (p.qty > 1 ? " × " + p.qty : "") }),
      fl("Supplier *", sup, dl), hint,
      rows.length ? h("div", { class: "hint" }, "Prices on record: ", rows.map((r) => h("button", { type: "button", class: "btn ghost lastbtn", text: r.supplier + " " + O.fmtMoney(r.price, r.cur) + " · " + dateOnly(r.at), onclick: () => { sup.value = r.supplier; showHint(); } }))) : null,
      fl("New price (optional)", price), fl("Currency (never converted)", cur, curList), fl("Claim reference (optional)", ref), err,
      h("div", { class: "modal-f" }, h("button", { type: "button", class: "btn ghost", text: "Cancel", onclick: () => close() }), submit));
    close = openModal(form);
  },
  claimAnswer: (p, agree) => dialog({ title: agree ? "The supplier agrees" : "The supplier refuses", submit: agree ? "Supplier agrees" : "Supplier refuses", danger: !agree, fields: [],
    intro: pinfo(p) + (agree ? ". The supplier sends a replacement." : ". Buy the part yourself; the customer still gets it free."),
    onSubmit: () => send("part.claim_answer", { pid: p.id, answer: agree ? "agree" : "refuse" }) }),
  claimDone: (p) => { const got = p.claim && p.claim.state === "agreed"; return dialog({ title: got ? "The supplier's part has arrived" : "We bought it: enter the cost", submit: "Save", intro: pinfo(p) + (got ? ". It goes back to your stock, or into the machine it was taken from." : ". The claim closes and we absorb the cost."),
    fields: got ? [] : [{ id: "cost", label: "Your cost (optional, only you see this)", type: "number", min: 0 }, { id: "costCur", label: "Cost currency", list: O.CURRENCIES, value: "INR", showIf: (v) => !!v.cost }], onSubmit: (v) => send("part.claim_done", { pid: p.id, cost: v && v.cost ? Number(v.cost) : null, costCur: (v && v.costCur) || "INR" }) }); },
  refitted: (p) => dialog({ title: "Machine refitted", submit: "Refitted", fields: [], intro: "The part taken from " + (p.borrowed ? p.borrowed.machine : "the stock machine") + " is back in it.", onSubmit: () => send("part.refitted", { pid: p.id }) }),
  haveIt: (p) => dialog({ title: "I have the part", intro: pinfo(p) + ". It is ready to dispatch.", submit: "I have the part",
    fields: [{ id: "loc", label: "Shelf / bin (optional)" }].concat(p.status === "requested" ? [] : [{ id: "cost", label: "Your cost (optional, only you see this)", type: "number", min: 0 }, { id: "costCur", label: "Cost currency", list: O.CURRENCIES, value: "INR", showIf: (v) => !!v.cost }]),
    onSubmit: (v) => send(p.status === "requested" ? "part.in_stock" : "part.arrived", p.status === "requested" ? { pid: p.id, loc: v.loc } : { pid: p.id, loc: v.loc, cost: v.cost ? Number(v.cost) : null, costCur: v.costCur || "INR" }) }),
  dispatchReq: (p) => dialog({ title: "Ask " + spName() + " to dispatch", intro: pinfo(p) + ". " + spName() + " replies with a dispatch date.", submit: "Ask to dispatch",
    fields: [{ id: "note", label: "Note (optional)", type: "textarea", placeholder: "Anything urgent, or where it should go" }], onSubmit: (v) => send("part.dispatch_request", { pid: p.id, note: v.note }) }),
  dispatchDate: (p) => dialog({ title: p.dispatchDate ? "Change dispatch date" : "Set dispatch date", intro: pinfo(p) + ". Claims see the date.", submit: "Save date",
    fields: [{ id: "date", label: "I will dispatch on", type: "date", required: true, value: p.dispatchDate ? localInput(p.dispatchDate).slice(0, 10) : localInput(Date.now()).slice(0, 10) }, { id: "note", label: "Note (optional)", type: "textarea" }],
    onSubmit: (v) => send("part.dispatch_date", { pid: p.id, date: dayMs(v.date), note: v.note }) }),
  inProgress: (p) => send("part.in_progress", { pid: p.id }).catch((e) => toast(e.message)),
  received: (p) => send("part.received", { pid: p.id }).catch((e) => toast(e.message)),
  fitted: (p) => dialog({ title: "Fitted, machine running", intro: pinfo(p) + ". The ticket can close once every part is fitted.", submit: "Confirm",
    fields: [{ id: "note", label: "Note (optional)", type: "textarea" }], onSubmit: (v) => send("part.fitted", { pid: p.id, note: v.note }) }),
  wrong: (p) => dialog({ title: "Wrong part", danger: true, submit: "Flag as wrong",
    intro: "The ticket reopens. Send the part back: the replacement is not dispatched until Spares has it.",
    fields: [{ id: "why", label: "What is wrong?", required: true, type: "textarea", placeholder: "e.g. does not fit, wrong variant, damaged" },
      { id: "rep", label: "Request a replacement now", type: "checkbox", value: true },
      { id: "rn", label: "Replacement part name", value: p.name, showIf: (v) => v.rep }, { id: "rp", label: "Replacement part number", value: p.number || "", showIf: (v) => v.rep },
      { id: "rq", label: "Qty", type: "number", value: String(p.qty || 1), min: "1", showIf: (v) => v.rep }],
    onSubmit: (v) => {
      if (v.rep && !v.rn) throw new Error("Enter the replacement part name.");
      return send("part.wrong", { pid: p.id, reason: v.why, replacement: v.rep ? { pid: uid(), name: v.rn, number: v.rp, qty: parseInt(v.rq, 10) || 1 } : null });
    } }),
  sentBack: (p) => dialog({ title: "Part sent back", intro: pinfo(p), submit: "Mark sent back",
    fields: [{ id: "trk", label: "Courier / tracking / handed to (optional)" }], onSubmit: (v) => send("part.return_sent", { pid: p.id, trk: v.trk }) }),
  confirmReturn: (p) => dialog({ title: "Confirm return received", intro: pinfo(p) + ". This releases the replacement for dispatch.", submit: "Confirm return",
    fields: [{ id: "note", label: "Condition / note (optional)", type: "textarea" }], onSubmit: (v) => send("part.return_confirmed", { pid: p.id, note: v.note }) }),
  cancel: (p) => dialog({ title: "Cancel request", intro: pinfo(p), submit: "Cancel request", danger: true,
    fields: [{ id: "why", label: "Reason (optional)" }], onSubmit: (v) => send("part.cancel", { pid: p.id, reason: v.why }) }),
  confirm: (p) => dialog({ title: "Confirm this is the part", intro: pinfo(p), submit: "Confirm part",
    fields: [{ id: "note", label: "Note (optional)", type: "textarea" }], onSubmit: (v) => send("part.confirm", { pid: p.id, note: v.note }) }),
  query: (p) => dialog({ title: "Ask claims", intro: pinfo(p), submit: "Send question",
    fields: [{ id: "text", label: "Your question", required: true, type: "textarea", placeholder: "e.g. Which side? Send a photo of the label." }],
    onSubmit: (v) => send("part.query", { pid: p.id, text: v.text }) }),
  reply: (p) => dialog({ title: "Reply to Spares", intro: pinfo(p) + (lastFromSpares(p) ? ". " + nameOf(lastFromSpares(p).by, "spares") + ": " + (lastFromSpares(p).text || (lastFromSpares(p).kind === "confirm" ? "confirmed this is the part" : "")) : ""), submit: "Send reply",
    fields: [{ id: "text", label: "Your reply", type: "textarea" }, { id: "photos", label: "Photo (optional, up to " + C.MAX_IMGS + ")", type: "file" }],
    onSubmit: async (v) => { const img = await Promise.all(v.photos.map(queuePhoto)); return send("part.reply", { pid: p.id, text: v.text, img }); } }),
  close: (t) => dialog({ title: "Close ticket " + t.ticketId, submit: "Close ticket",
    fields: [], onSubmit: () => send("ticket.close", { ticketId: t.ticketId }) }),
  editTicket: (t) => { const cu = t.customer || {}; return dialog({ title: "Edit claim " + t.ticketId, submit: "Save changes",
    fields: [{ id: "claimNo", label: "Claim number", required: true, value: t.claimNo || "" }, { id: "name", label: "Customer name", required: true, value: cu.name || "" }, { id: "phone", label: "Phone", required: true, value: cu.phone || "" },
      { id: "company", label: "Company", required: true, value: cu.company || "" }, { id: "address", label: "Address", required: true, type: "textarea", value: cu.address || "" }, { id: "notes", label: "Notes", type: "textarea", value: t.notes || "" }],
    onSubmit: (v) => send("ticket.edit", { ticketId: t.ticketId, claimNo: v.claimNo, customer: { name: v.name, phone: v.phone, company: v.company, address: v.address }, notes: v.notes }) }); },
  editPart: (p) => dialog({ title: "Edit part", intro: pinfo(p), submit: "Save changes",
    fields: [{ id: "name", label: "Part name", required: true, value: p.name || "" }, { id: "number", label: "Part number", required: true, value: p.number || "" }, { id: "qty", label: "Quantity", required: true, value: String(p.qty || 1) }],
    onSubmit: (v) => send("part.edit", { pid: p.id, name: v.name, number: v.number, qty: parseInt(v.qty, 10) }) }),
  removeTicket: (t) => dialog({ title: "Delete ticket " + t.ticketId, danger: true, submit: t.closedAt ? "Delete ticket" : "Ask the branch",
    intro: t.closedAt ? "It is removed at once. You can restore it from the Removed list." : "The ticket is open, so the " + C.branchName(t.branch) + " branch must approve first.",
    fields: [{ id: "reason", label: "Why is it being deleted?", required: true, type: "textarea", placeholder: "e.g. training ticket, entered for testing" }],
    onSubmit: (v) => send("ticket.remove", { ticketId: t.ticketId, reason: v.reason }) }),
  removeAnswer: (t) => dialog({ title: "Management wants to delete " + t.ticketId, submit: "Approve deletion", danger: true,
    intro: "Management says: " + ((t.removeAsk && t.removeAsk.reason) || "no reason given") + ". Approving removes the ticket and its parts; Management can restore it.",
    fields: [], onSubmit: () => send("ticket.remove_answer", { ticketId: t.ticketId, answer: "approve" }) }),
  removeKeep: (t) => dialog({ title: "Keep ticket " + t.ticketId, submit: "Keep ticket",
    intro: "Management is told the ticket stays.", fields: [{ id: "note", label: "Why? (optional)", type: "textarea" }],
    onSubmit: (v) => send("ticket.remove_answer", { ticketId: t.ticketId, answer: "decline", note: v.note }) }),
  restore: (tid) => dialog({ title: "Restore ticket " + tid, submit: "Restore", fields: [], onSubmit: () => send("ticket.restore", { ticketId: tid }) }),
  closeRemark: (t) => dialog({ title: "Close with remark: " + t.ticketId, intro: "For a claim that will not be completed. Open parts are cancelled (kept in the history) and " + spName() + " is told.", submit: "Close ticket", danger: true,
    fields: [{ id: "remark", label: "Remark: what happened?", required: true, type: "textarea", placeholder: "e.g. Customer fixed it on site" }],
    onSubmit: (v) => send("ticket.close_remark", { ticketId: t.ticketId, remark: v.remark }) }),
};
function toast(msg, tone) {
  const el = h("div", { class: "banner " + (tone || "bad"), style: "position:fixed;left:16px;right:16px;bottom:16px;z-index:60;max-width:520px;margin-inline:auto", text: msg });
  document.body.append(el); setTimeout(() => el.remove(), 4000);
}

const openQuery = (p) => !!(p.thread && p.thread.length && p.thread[p.thread.length - 1].kind === "query");
// Deliberately few buttons. Questions and anything unusual go in the ticket's chat.
/** The buttons for a part, plus Edit while Spares has not started on it. */
function actionsFor(p) {
  const out = baseActions(p), role = me && me.role;
  if (p.status === "requested" && (role === "manager" || (role === "service" && (S.tickets[p.ticketId] || {}).branch === me.branch))) out.push({ l: "Edit part", k: "ghost", f: () => A.editPart(p) });
  return out;
}
function baseActions(p) {
  const role = me && me.role, out = [];
  if (p.hub && role === "spares") return out; // still with the hub desk: Spares only watches
  if (role === "spares" && p.esc && C.regionOf(me.branch) === "south") return out; // forwarded to Delhi: the South desk only watches
  if (p.hub && role === "service" && me.branch === p.hub) return [{ l: "Send from our stock", k: "primary", f: () => A.hubShip(p) }, { l: "Forward to Spares", f: () => A.forward(p) }];
  if (role === "spares" && p.own) return p.status === "requested" ? [{ l: "Take it back", k: "ghost", f: () => A.reclaim(p) }] : out; // handed to the branch: Spares watches, and can take it back until the branch acts
  if (role === "spares") {
    if (C.regionOf(me.branch) === "south" && !p.esc && !p.own && !p.replacesPartId && ["requested", "not_in_stock"].includes(p.status)) out.push({ l: "Ask Delhi for help", k: "ghost", f: () => A.escalate(p) });
    const repl = !!p.replacesPartId, a = p.assess, cst = p.claim && p.claim.state, qst = p.quote && p.quote.state, supSt = p.sup && p.sup.state, live = !["cancelled", "returned"].includes(p.status);
    const dispatchBtn = () => {
      const old = p.replacesPartId && S.parts[p.replacesPartId], wrongOut = old && old.status !== "returned", gate = C.supGate(p), blocked = wrongOut || !!gate;
      return { l: "Dispatched", k: blocked ? "" : "primary", disabled: blocked, f: () => A.dispatch(p), why: wrongOut ? "Blocked until the wrong part (" + (old.number || old.name) + ") is returned." : gate ? gate + "." : null };
    };
    if (p.status === "requested") {
      if (repl) out.push({ l: "I have the part", k: "primary", f: () => A.haveIt(p) }, { l: "I do not have it", f: () => A.notStock(p) }); // a replacement for a wrong part is our own fault: no warranty check, no supplier claim
      else out.push({ l: "Check this claim", k: "primary", f: () => A.assess(p) }, { l: "Hand to the branch", k: "ghost", f: () => A.delegate(p) });
    } else if (a) {
      if (a.billable) { // consumable or out of warranty: the customer is billed
        if (!p.quote && C.PRE_DISPATCH.includes(p.status)) out.push({ l: "Send quote", k: "primary", f: () => A.quote(p) });
        else if (p.quote && p.quote.state === "sent" && C.PRE_DISPATCH.includes(p.status)) out.push({ l: "Change quote", f: () => A.quote(p) });
        if (p.status === "not_in_stock" && qst === "accepted") out.push({ l: "I have the part", k: "primary", f: () => A.haveIt(p) });
      } else { // under warranty, not consumable: a claim on the supplier
        if (p.status === "not_in_stock") {
          if (a.source === "supplier") {
            if (!p.claim) out.push({ l: "Raise with supplier", k: "primary", f: () => A.claim(p) });
            else if (cst === "raised") out.push({ l: "Supplier agrees", k: "primary", f: () => A.claimAnswer(p, true) }, { l: "Supplier refuses", k: "primary", f: () => A.claimAnswer(p, false) });
            else out.push({ l: "I have the part", k: cst === "refused" ? "primary" : "", f: () => A.haveIt(p) });
          } else out.push({ l: "I have the part", k: "primary", f: () => A.haveIt(p) }); // from the local market
        }
        if ((a.source !== "supplier" || p.status === "in_stock") && live) { // supplied from Arjun's side first: the supplier is claimed afterwards and never blocks dispatch
          if (!p.claim) out.push({ l: "Raise with supplier", k: "ghost", f: () => A.claim(p) });
          else if (cst === "raised") out.push({ l: "Supplier agrees", f: () => A.claimAnswer(p, true) }, { l: "Supplier refuses", f: () => A.claimAnswer(p, false) });
          else if (cst === "agreed") out.push({ l: "Supplier's part received", f: () => A.claimDone(p) });
          else if (cst === "refused") out.push({ l: "We bought it: enter the cost", f: () => A.claimDone(p) });
        }
      }
      if (p.status === "in_stock") out.push(dispatchBtn());
      if (p.status === "on_order") out.push({ l: "I have the part", k: "primary", f: () => A.haveIt(p) });
      if (p.borrowed && !p.borrowed.refitted && p.status !== "returned") { const ready = cst === "received" || cst === "absorbed"; out.push({ l: "Machine refitted", k: ready ? "primary" : "", disabled: !ready, why: ready ? null : "Refit " + p.borrowed.machine + " once the replacement part is in hand.", f: () => A.refitted(p) }); }
    } else { // claims answered before this check existed
      if (C.PRE_DISPATCH.includes(p.status) && !repl) out.push({ l: "Check this claim", k: "primary", f: () => A.assess(p) });
      if (p.status === "not_in_stock" || p.status === "on_order") out.push({ l: "I have the part", k: repl && p.status === "not_in_stock" ? "primary" : "", f: () => A.haveIt(p) });
      if (p.status === "in_stock") out.push(dispatchBtn());
      if (supSt === "agreed" && !repl && ["in_stock", "dispatched", "received", "fitted", "wrong"].includes(p.status)) out.push({ l: "Supplier's part arrived", k: "ghost", f: () => A.sreceive(p) });
    }
    if (p.status === "wrong") out.push({ l: "Confirm return received", k: "primary", f: () => A.confirmReturn(p) });
  }
  if (role === "service") {
    const open = C.PRE_DISPATCH.includes(p.status) && openQuery(p);
    if (open) out.push({ l: "Reply to Spares", k: "primary", f: () => A.reply(p) }); // only for a question asked before this simpler version
    if (C.PRE_DISPATCH.includes(p.status) && p.quote && p.quote.state === "sent") out.push({ l: "Customer accepts", k: "primary", f: () => A.quoteReply(p, true) }, { l: "Customer declines", k: "danger", f: () => A.quoteReply(p, false) });
    if (p.own && p.status === "requested") out.push({ l: "Mark received", k: "primary", f: () => A.received(p) }, { l: "Fitted, machine running", f: () => A.fitted(p) });
    if (p.status === "requested") out.push({ l: "Cancel request", k: "ghost", f: () => A.cancel(p) });
    if (p.status === "dispatched") out.push({ l: "Received", k: "primary", f: () => A.received(p) });
    if (p.status === "dispatched" || p.status === "received") out.push({ l: "Fitted, machine running", k: p.status === "received" ? "primary" : "", f: () => A.fitted(p) }, { l: "Wrong part", k: "danger", f: () => A.wrong(p) });
    if (p.status === "fitted") out.push({ l: "Wrong part", k: "ghost", f: () => A.wrong(p) });
    if (p.status === "wrong" && !p.returnSentAt) out.push({ l: "Mark sent back", k: "primary", f: () => A.sentBack(p) });
    if (p.own) return out.filter((a) => a.l !== "Wrong part").concat(p.status === "received" ? [{ l: "Cancel request", k: "ghost", f: () => A.cancel(p) }] : []);
  }
  return out;
}

/* ---------- views ---------- */
// In warranty / out of warranty / consumable: Arjun's decision once he has made it, until then what the installation date says.
function warrantyChip(p, tk) {
  const a = p.assess;
  if (a) return a.consumable ? chip("Consumable · billed", "warn") : a.warranty === "out" ? chip("Out of warranty · billed", "warn") : chip("In warranty · claim", "ok");
  const w = C.warrantyInfo((tk.machines || []).find((m) => m.id === p.machineId), now());
  return w.inWarranty == null ? null : chip(w.inWarranty ? "Warranty until " + dateOnly(w.endsAt) : "Warranty ended " + dateOnly(w.endsAt), w.inWarranty ? "info" : "warn");
}
function partCard(p, o) {
  o = o || {};
  const svc = me && me.role === "service";
  const st = ST[p.status], s = C.slaInfo(p, now()), facts = [];
  const tk = S.tickets[p.ticketId] || {}, cu = tk.customer || {};
  if (o.showTicket) {
    facts.push(h("div", null, "Ticket ", h("button", { class: "link mono", text: p.ticketId, onclick: () => openDrawer(p.ticketId) }), tk.claimNo ? " · claim " + tk.claimNo : ""));
    if (cu.name) facts.push(h("div", null, "Customer ", h("b", { text: cu.name }), cu.company ? " · " + cu.company : ""));
    const mc = (tk.machines || []).find((m) => m.id === p.machineId);
    if (mc) facts.push(h("div", null, "Machine ", h("b", { text: mc.model }), mc.serial ? " · serial " + mc.serial : "", mc.installedBy ? " · installed by " + mc.installedBy : ""));
  }
  facts.push(h("div", null, "Requested ", h("b", { text: when(p.requestedAt) }), " by " + nameOf(p.requestedBy, "service")));
  const old = p.replacesPartId && S.parts[p.replacesPartId];
  if (old) facts.push(h("div", null, "Replaces wrong part ", h("b", { text: old.number || old.name }), old.status === "returned" ? " (returned)" : " (not yet returned)"));
  if (p.esc) facts.push(h("div", null, "South Spares asked Delhi for help ", h("b", { text: when(p.esc.at) }), ": " + p.esc.reason));
  if (p.fwd) facts.push(h("div", null, C.branchName(p.fwd.hub) + " forwarded this to Spares ", h("b", { text: when(p.fwd.at) }), ": " + p.fwd.reason));
  if (p.hubShip) facts.push(h("div", null, "Sent from ", h("b", { text: C.branchName(p.hubShip.hub) + " stock" }), " " + when(p.hubShip.at)));
  if (p.respondedAt) facts.push(h("div", null, "Spares responded ", h("b", { text: when(p.respondedAt) }), p.stockNote ? " · " + p.stockNote : ""));
  facts.push(h("div", { class: "sub", text: replyLine(replyIndex(S, people).by.get(p.id), now(), (id) => first((people[id] || {}).name) || "Spares") }));
  if (spHandlers().part[p.id]) facts.push(h("div", null, "Handled by ", h("b", { text: handlerOfPart(p) })));
  if (me.role === "spares") {
    if (p.claim) facts.push(h("div", null, "Supplier claim ", h("b", { text: p.claim.supplier }), p.claim.ref ? " · ref " + p.claim.ref : "", " · ", h("b", { text: { raised: "waiting for the supplier's answer", agreed: "supplier agrees, part to come", refused: "supplier refuses: we buy it, free of charge", received: "supplier's part received", absorbed: "settled: we bought it and absorbed the cost" }[p.claim.state] })));
    if (p.costs && p.costs.length) facts.push(h("div", null, "Your cost ", h("b", { text: p.costs.map((c) => O.fmtMoney(c.amount, c.cur || "INR")).join(" + ") }), " (only you see this)"));
    if (p.borrowed) facts.push(h("div", null, "Part taken from ", h("b", { text: p.borrowed.machine }), p.borrowed.refitted ? " · refitted" : " · to refit"));
  }
  if (p.note && p.status !== "requested") facts.push(h("div", { text: "Note: " + p.note }));
  if (p.order && svc) facts.push(h("div", null, "Ordered ", h("b", { text: when(p.order.orderedAt) }), p.order.eta ? " · expected " : "", p.order.eta ? h("b", { text: dateOnly(p.order.eta) }) : null));
  else if (p.order) facts.push(h("div", null, "Order with ", h("b", { text: p.order.supplier || "supplier" }), p.order.po ? " · PO " + p.order.po : "", p.order.eta ? " · expected " : "", p.order.eta ? h("b", { text: dateOnly(p.order.eta) }) : null, p.order.tracking ? " · tracking " + p.order.tracking : ""));
  if (p.sup && me && me.role !== "service") facts.push(h("div", null, "Supplier ", h("b", { text: p.sup.name }), p.sup.ref ? " · ref " + p.sup.ref : "", " · ", h("b", { text: { agreed: "agrees to cover it", rejected: "disagrees, customer pays", received: "part received" }[p.sup.state] })));
  if (p.quote) facts.push(h("div", null, "Quote ", h("b", { text: O.fmtMoney(p.quote.amount, p.quote.cur) }), " · " + (p.quote.state === "sent" ? "waiting for the customer" : p.quote.state === "accepted" ? "accepted" : "declined"), p.quote.note ? " · " + p.quote.note : ""));
  if (p.dispatchReqAt) facts.push(h("div", null, "Dispatch requested ", h("b", { text: when(p.dispatchReqAt) }), " by " + nameOf(p.dispatchReqBy, "service")));
  if (p.dispatchDate) facts.push(h("div", null, "Dispatch expected ", h("b", { text: dateOnly(p.dispatchDate) })));
  if (p.dispatchedAt) facts.push(h("div", null, "Dispatched ", h("b", { text: when(p.dispatchedAt) }), p.dispatchNote ? " · " + p.dispatchNote : ""));
  if (p.receivedAt) facts.push(h("div", null, "Received by claims ", h("b", { text: when(p.receivedAt) })));
  if (p.fittedAt) facts.push(h("div", null, "Fitted, machine running ", h("b", { text: when(p.fittedAt) })));
  if (p.wrongAt) {
    facts.push(h("div", null, "Flagged wrong ", h("b", { text: when(p.wrongAt) }), ": " + (p.wrongReason || "")));
    if (p.returnSentAt) facts.push(h("div", null, "Sent back ", h("b", { text: when(p.returnSentAt) }), p.returnNote ? " · " + p.returnNote : ""));
    else if (p.status === "wrong") facts.push(h("div", { text: "Waiting for claims to send it back" }));
    if (p.returnedAt) facts.push(h("div", null, "Return confirmed ", h("b", { text: when(p.returnedAt) })));
  }
  const sup = !svc && p.suppliers && p.suppliers.length ? h("div", { class: "sup" }, h("h4", { text: "Supplier contacts" }),
    p.suppliers.slice().sort((a, b) => a.at - b.at).map((x) => h("div", { class: "line" }, h("b", { text: x.supplier }), h("span", { class: "t", text: when(x.at) }),
      x.via ? h("span", { text: x.via }) : null, x.price ? h("span", { text: "Quote " + x.price }) : null, x.eta ? h("span", { text: "Promised " + dateOnly(x.eta) }) : null, x.note ? h("span", { text: x.note }) : null))) : null;
  const photos = p.images && p.images.length ? h("div", { class: "photos" }, p.images.map(imgEl)) : null;
  const who = { query: "Spares asked", reply: "Claims replied", confirm: "Spares confirmed" };
  const thread = p.thread && p.thread.length ? h("div", { class: "thread" }, h("h4", { text: "Part confirmation" }),
    p.thread.map((e) => h("div", { class: "msg " + e.kind }, h("div", null, h("b", { text: who[e.kind] + " · " + nameOf(e.by, e.role) }), h("span", { class: "t", text: when(e.at) })),
      e.text ? h("div", { text: e.text }) : null, e.img && e.img.length ? h("div", { class: "photos" }, e.img.map(imgEl)) : null))) : null;
  const acts = actionsFor(p);
  const actRow = acts.length ? h("div", { class: "acts" }, acts.map((a) => [h("button", { class: "btn " + (a.k || ""), text: a.l, disabled: a.disabled, onclick: a.f }), a.why ? h("span", { class: "why", text: a.why }) : null])) : null;
  const showSla = (p.status === "requested" && !p.own) || p.respondedAt;
  return h("article", { class: "part tone-" + st.tone + (o.solo ? " solo" : "") },
    h("div", { class: "part-top" },
      h("div", { class: "part-id" }, h("div", { class: "pn", text: p.number || "No part number" }), h("div", { class: "pname", text: p.name })),
      h("div", { class: "part-flags" }, o.showTicket && tk.branch ? chip(C.branchName(tk.branch), "info") : null, warrantyChip(p, tk), p.pending ? chip("Waiting to sync", "warn") : null, p.qty > 1 ? chip("Qty " + p.qty, "muted") : null,
      C.PRE_DISPATCH.includes(p.status) ? (p.confirmedAt ? chip("Confirmed with claims", "ok") : openQuery(p) ? chip("Waiting for claims reply", "warn") : null) : null, chip(st.label, st.tone))),
    showSla ? h("div", null, h("span", { class: "chip " + s.tone + " sla", text: slaText(s) })) : null,
    h("div", { class: "facts" }, facts), photos, thread, sup, actRow);
}
// "2 of 3 fitted": progress through the parts still in play (cancelled and returned ones are left out).
function meter(ps) {
  const live = ps.filter((p) => p.status !== "cancelled" && p.status !== "returned");
  if (!live.length) return null;
  const done = live.filter((p) => p.status === "fitted").length;
  return h("div", { class: "meter", title: done + " of " + live.length + " parts fitted" },
    h("div", { class: "track" }, h("i", { style: "width:" + Math.round((done / live.length) * 100) + "%" })), h("span", { text: done + " of " + live.length + " fitted" }));
}
// Spares and Management can narrow every screen to one branch. Claims staff only ever receive their own branch.
const inBr = (tid) => me.role === "service" || ui.branch === "all" || !ui.branch || (S.tickets[tid] && S.tickets[tid].branch === ui.branch);
// Claims handed to the branch are kept out of Spares' working lists (they get their own list below the Claim master).
const scopedParts = () => C.allParts(S).filter((p) => inBr(p.ticketId) && !(me.role === "spares" && p.own));
const scopedTickets = () => C.allTickets(S).filter((x) => inBr(x.ticketId));
const ownTickets = () => C.allTickets(S).filter((x) => inBr(x.ticketId) && C.partsOf(S, x.ticketId).some((p) => p.own)).sort((a, b) => (b.reopenedAt || b.createdAt) - (a.reopenedAt || a.createdAt));
function branchBar() {
  if (me.role !== "spares" && me.role !== "manager") return null;
  const P = C.allParts(S), waiting = (b) => P.filter((p) => p.status === "requested" && !p.own && (!b || (S.tickets[p.ticketId] && S.tickets[p.ticketId].branch === b))).length;
  const btn = (id, label) => h("button", { class: "bchip", type: "button", "aria-pressed": String(ui.branch === id), onclick: () => { ui.branch = id; try { localStorage.setItem("pd_branch", id); } catch (e) {} render(); } },
    label, waiting(id === "all" ? null : id) ? h("span", { class: "n", title: "Awaiting Spares", text: String(waiting(id === "all" ? null : id)) }) : null);
  const grp = (label, ids) => [h("span", { class: "sub bgrp", text: label }), ...ids.map((id) => btn(id, C.branchName(id)))];
  const mine = me.role === "spares" ? C.BRANCHES.filter((x) => C.regionOf(x[0]) === C.regionOf(me.branch)) : C.BRANCHES; // a Spares desk lists its own region
  return h("div", { class: "branches", role: "group", "aria-label": "Branch" }, btn("all", "All branches"), me.role === "manager" ? [grp("North", ["delhi", "ludhiana"]), grp("South", ["bangalore", "chennai", "tirupur"])] : mine.map((b) => btn(b[0], b[1])));
}
/** The orders context for Management with one branch picked (or all): only that branch's orders. */
function ordersCtxFor() {
  const c = ordersCtx(); if (!ui.branch || ui.branch === "all") return c;
  const keep = (o) => (o.parent ? o.parent.branch : o.branch) === ui.branch || o.branch === ui.branch;
  return Object.assign({}, c, { S: Object.assign({}, S, { orders: Object.fromEntries(Object.entries(S.orders || {}).filter(([, o]) => keep(o))) }) });
}
/** Management: the Branches tab (claims or orders of one branch or all) and the Supplier master tab (map, or price list North / South / merged). */
/** Management's Overview: one tile per branch, for claims or for orders. Pressing one opens that branch in Branches. */
function branchTiles(kind) {
  const t = now(), go = (b) => { ui.branch = b; ui.bview = kind; ui.from = "overview"; ui.tab = "branches"; try { localStorage.setItem("pd_branch", b); } catch (e) {} render(); };
  const tile = (b, big, lines, tone) => h("button", { type: "button", class: "pcard" + (tone ? " " + tone : ""), onclick: () => go(b) }, h("b", { text: C.branchName(b) }), h("div", { class: "kpi" }, h("div", { class: "v", text: String(big) }), h("div", { class: "l", text: kind === "claims" ? "open claims" : "open orders" })), h("div", { class: "sub", text: lines }));
  const tiles = C.BRANCHES.map(([b]) => {
    if (kind === "claims") {
      const ts = C.allTickets(S).filter((x) => x.branch === b && !x.closedAt), ps = C.allParts(S).filter((p) => (S.tickets[p.ticketId] || {}).branch === b);
      const wait = ps.filter((p) => p.status === "requested" && !p.own && !p.hub).length, over = ps.filter((p) => C.isOverdue(p, t)).length;
      return tile(b, ts.length, wait + " awaiting Spares · " + over + " past 24 h", over ? "bad" : "");
    }
    const os = Object.values(S.orders || {}).filter((o) => !o.parent && o.branch === b && !["done", "cancelled"].includes(O.orderStage(o, null, S).kind));
    return tile(b, os.length, os.filter((o) => O.needsMe(o, me, S)).length + " need action · " + os.filter((o) => o.intent === "inquiry").length + " inquiries", "");
  });
  return h("section", { class: "ordersec" }, h("div", { class: "sec-h" }, h("div", null, h("h2", { text: kind === "claims" ? "Claims by branch" : "Orders by branch" }), h("div", { class: "sub", text: "Press a branch to open it." }))), h("div", { class: "kpis" }, tiles));
}
function renderMgrBranches() {
  return h("div", null, ui.from ? h("button", { class: "btn", text: "← Back to Overview", onclick: () => { ui.from = null; ui.tab = "overview"; ui.branch = "all"; render(); } }) : null, h("div", { class: "sec-h" }, h("div", null, h("h2", { text: ui.branch !== "all" && C.branchName(ui.branch) ? C.branchName(ui.branch) : "Branches" })), seg([["claims", "Claims"], ["orders", "Orders"]], ui.bview, (v) => { ui.bview = v; render(); })),
    ui.bview === "orders" ? renderOrders(ordersCtxFor()) : renderMaster());
}
function renderMgrSupplier() {
  return h("div", null, h("div", { class: "sec-h" }, h("div", null, h("h2", { text: "Supplier master" })), seg([["price", "Price list"], ["map", "Supplier map"]], ui.sup, (v) => { ui.sup = v; render(); })),
    ui.sup === "map" ? h("div", { class: "sub", text: "Where the suppliers are, on the map below." }) : h("div", null, seg([["all", "Merged"], ["north", "North"], ["south", "South"]], ui.reg, (v) => { ui.reg = v; render(); }), renderPriceList(ordersCtx(), ui.reg)));
}
/** Management: deletion requests waiting for an answer (Approve removes the record for good). */
function renderDeletions() {
  const list = Object.values(S.delReq || {}).filter((r) => r.status === "pending").sort((a, b) => a.at - b.at);
  if (!list.length) return null;
  const answer = (r, a) => send("del.answer", { rid: r.id, answer: a }).catch((e) => toast((e && e.message) || "Not accepted"));
  return h("section", { class: "banner warn delreq", style: "display:block" }, h("div", { class: "sec-h" }, h("div", null, h("h2", { text: "Deletion requests" }), h("div", { class: "sub", text: list.length + (list.length === 1 ? " record" : " records") + " waiting. Approve removes it for good." })),
    list.length > 1 ? h("button", { class: "btn danger", text: "Approve all (" + list.length + ")", onclick: () => dialog({ title: "Approve all deletions", danger: true, submit: "Approve all", intro: list.length + " records are removed for good, with their photos, chat and history.", fields: [], onSubmit: async () => { for (const r of list) await send("del.answer", { rid: r.id, answer: "approve" }); } }) }) : null),
    list.map((r) => h("div", { class: "person" }, h("div", { class: "who-id" }, h("b", { text: r.label }), h("div", { class: "sub", text: (C.branchName(r.branch) || (r.region === "south" ? "South desk" : "North desk")) + " · asked by " + nameOf(r.by, r.role) + " " + when(r.at) + (r.reason ? " · " + r.reason : "") })),
      h("div", { class: "acts" }, h("button", { class: "btn danger", text: "Approve", onclick: () => answer(r, "approve") }), h("button", { class: "btn", text: "Keep it", onclick: () => answer(r, "reject") })))));
}
/** Reply times: items of the kinds asked for, within the branch picked, as an average for the viewer and (Management) one row per person who replied. */
const replyScope = (kinds) => replyIndex(S, people).list.filter((x) => kinds.includes(x.kind) && (me.role !== "manager" || ui.branch === "all" || !ui.branch || x.branch === ui.branch));
/** Management: which step of the work takes the longest (a short summary, then one row per step). */
function renderStepTimes(kind) {
  const rows = stepSummary(stepSamples(S, now()).filter((x) => x.kind === kind && (ui.branch === "all" || !ui.branch || x.branch === ui.branch))), th = (t, c) => h("th", { class: c || "", text: t });
  return h("div", { class: "steptimes" }, h("h3", { class: "acc-h3", text: "What takes the longest" }), h("div", { class: "summary", text: stepHeadline(rows) }),
    rows.length ? h("div", { class: "pwrap" }, h("table", { class: "ptable" }, h("thead", null, h("tr", null, th("Step"), th("Done", "num"), th("Average", "num"), th("Middle", "num"), th("Slowest", "num"), th("Total time", "num"), th("Still waiting", "num"))),
      h("tbody", null, rows.map((r) => h("tr", null, h("td", { text: r.step }), h("td", { class: "num", text: String(r.n) }), h("td", { class: "num" }, h("b", { text: fmtDur(r.avg) })), h("td", { class: "num", text: fmtDur(r.median) }), h("td", { class: "num", text: fmtDur(r.slowest) }), h("td", { class: "num", text: fmtDur(r.total) }), h("td", { class: "num", text: r.open ? r.open + " · oldest " + fmtDur(r.oldestOpen) : "-" })))))) : null);
}
function renderReplyTimes(kinds, title) {
  const items = replyScope(kinds), rows = byPerson(items, people), all = summarize(items), th = (t, c) => h("th", { class: c || "", text: t });
  return h("section", { class: "dkdesk" }, h("div", { class: "sec-h" }, h("div", null, h("h3", { class: "acc-h3", text: title }), h("div", { class: "sub", text: "Time from a request being raised to the first thing the other side does on it. " + all.replied + " answered, " + all.waiting + " still waiting. Average " + fmtDur(all.avg) + " · middle " + fmtDur(all.median) + "." }))),
    renderStepTimes(kinds[0] === "claim" ? "claim" : "order"),
    rows.length ? h("div", { class: "pwrap" }, h("table", { class: "ptable" }, h("thead", null, h("tr", null, th("Person"), th("Desk"), th("Answered", "num"), th("Average reply", "num"), th("Middle", "num"), th("Slowest", "num"))),
      h("tbody", null, rows.map((r) => h("tr", null, h("td", { text: r.name }), h("td", { text: r.role === "spares" ? (r.branch ? "South Spares" : "North Spares") : C.branchName(r.branch) || LABEL[r.role] || "" }), h("td", { class: "num", text: String(r.replied) }), h("td", { class: "num" }, h("b", { text: fmtDur(r.avg) })), h("td", { class: "num", text: fmtDur(r.median) }), h("td", { class: "num", text: fmtDur(r.slowest) })))))) : h("div", { class: "empty", text: "No replies yet." }));
}
function ovHeader() {
  const claims = me.role === "service";
  return h("div", { class: "sec-h" }, h("div", null, h("h2", { text: claims && me.branch ? "Overview · " + C.branchName(me.branch) : ui.branch !== "all" && C.branchName(ui.branch) ? "Overview · " + C.branchName(ui.branch) : "Overview" }),
    claims ? h("div", { class: "sub", text: "New requests are raised in the Claim master." }) : null));
}
const kpi = (v, l, tone) => h("div", { class: "kpi " + (tone || "") }, h("div", { class: "v", text: String(v) }), h("div", { class: "l", text: l }));
const ageSel = (cur, fn) => { const s = h("select", { class: "agesel", "aria-label": "Age" }, [[0, "Any age"], [3, "3+ days old"], [7, "7+ days old"], [14, "14+ days old"], [30, "30+ days old"]].map(([v, t]) => h("option", { value: String(v), text: t }))); s.value = String(cur); s.addEventListener("change", () => fn(Number(s.value))); return s; };
const ageChip = (at) => { const a = O.ageInfo(at, now()); return chip(a.text === "today" ? "New today" : a.text + " old", a.tone); };
const seg = (opts, cur, fn) => h("div", { class: "seg" }, opts.map((o) => h("button", { type: "button", "aria-pressed": String(cur === o[0]), text: o[1], onclick: () => fn(o[0]) })));

/* ---------- plain-language state, and what needs the person looking ---------- */
// The Spares person's first name is used in the wording ("Pending with Arjun"). With several, it says "Spares".
// With two Spares people, the one added first (Arjun) is the first priority and the other (Dev) the second. Wording about "Spares" in general
// uses the first priority person; wording about one claim or order uses whoever last acted on it for Spares.
const first = (n) => String(n || "").trim().split(/\s+/)[0];
// Delhi staff (Nikhil, Vivek): first name of a Delhi login, else "". Delhi screens say "Delhi" until one of them acts, then that person's name.
O.setDesk((b) => deskNames({ people }, b));
O.setDelhi((id) => { const x = people[id]; return x && x.role === "service" && O.hubBranch(x.branch) ? first(x.name) : ""; });
// General wording ("Ask Arjun to dispatch", order labels) names the Spares person of the viewer's own region: South branches and the South desk see the South person, everyone else the North one.
const spName = () => { const reg = me && me.role !== "manager" ? C.regionOf(me.branch) : "north", sp = Object.values(people).filter((x) => x.role === "spares" && x.active !== false && C.regionOf(x.branch) === reg).sort((a, b) => (a.created || 0) - (b.created || 0)); return sp.length ? first(sp[0].name) : reg === "south" ? "South Spares" : "Spares"; };
let spMemo = { n: -1, S: null, part: {}, ticket: {} };
function spHandlers() { // last Spares person to act on each part / ticket, from the timeline (nothing stored, nothing to migrate)
  if (spMemo.S === S && spMemo.n === S.log.length) return spMemo;
  const part = {}, ticket = {};
  for (const l of S.log) if (l.role === "spares" && l.by && l.by !== C.SYSTEM && people[l.by]) { if (l.partId) part[l.partId] = l.by; ticket[l.ticketId] = l.by; }
  return (spMemo = { n: S.log.length, S, part, ticket });
}
// With no Spares action yet, name the first Spares person of the desk that holds the part (South claims say the South desk's person, not Arjun).
const spNameFor = (reg) => { const sp = Object.values(people).filter((x) => x.role === "spares" && x.active !== false && C.regionOf(x.branch) === reg).sort((a, b) => (a.created || 0) - (b.created || 0)).map((x) => first(x.name)); return sp.length ? sp.join(" or ") : reg === "south" ? "South Spares" : "Spares"; }; // nobody has acted yet: all the people of that desk
const hubNames = (b) => Object.values(people).filter((x) => x.role === "service" && x.branch === b && x.active !== false && !(x.branch === "bangalore" && !x.dual)).sort((a, b2) => (a.created || 0) - (b2.created || 0)).map((x) => first(x.name)).join(" or ");
const handlerOfPart = (p) => { const id = spHandlers().part[p.id]; return id ? first(people[id].name) : spNameFor(C.deskRegion(S, p)); };
const handlerOfTicket = (tid) => { const id = spHandlers().ticket[tid]; return id ? first(people[id].name) : ""; };
const stageOpts = () => ({ sp: spName(), spFor: handlerOfPart, hubFor: (p) => hubNames(p.hub), fmt: dateOnly, viewer: me.role === "spares" ? "spares" : "claims" });
const readyClose = (x, ps) => me && me.role === "service" && !x.closedAt && C.canClose(ps);
const needsMe = (p) => !((S.tickets[p.ticketId] || {}).closedAt) && actionsFor(p).some((a) => a.k === "primary" && !a.disabled);
const actButtons = (acts) => (acts.length ? h("div", { class: "acts" }, acts.map((a) => [h("button", { class: "btn " + (a.k || ""), text: a.l, disabled: a.disabled, onclick: a.f }), a.why ? h("span", { class: "why", text: a.why }) : null])) : null);

/* ---------- Overview: the numbers, and the way in to a new request ---------- */
function renderOverview() {
  if (me.role === "service" && O.hubBranch(me.branch) && !C.isPlain(me) && !me.photo) return h("div", null, renderDelhiDesk(ordersCtx(), {}), h("div", { class: "foot" }, h("span", { text: "Your data:" }), h("button", { class: "btn", text: "Download CSV (Excel)", onclick: exportCSV }), h("button", { class: "btn", text: "Download backup", onclick: exportBackup }))); // Delhi: the Delhi desk is its overview
  const P = scopedParts(), T = scopedTickets(), t = now();
  const cnt = (s) => P.filter((p) => p.status === s).length, over = P.filter((p) => C.isOverdue(p, t) && !(me.role !== "spares" && p.inProgressAt)).length, attention = P.filter(needsMe).length;
  const st = C.slaStats({ parts: Object.fromEntries(P.map((p) => [p.id, p])) }, t), pct = st.judged ? Math.round((st.ontime / st.judged) * 100) + "%" : "-";
  const mgr = me.role === "manager", showClaims = !mgr || ui.ov === "claims";
  return h("div", null, ovHeader(), mgr ? renderDeletions() : null, mgr ? h("div", { class: "ovtoggle" }, seg([["claims", "Claims"], ["orders", "Orders"]], ui.ov, (v) => { ui.ov = v; render(); })) : null,
    !showClaims ? null : attention ? h("div", { class: "banner info" }, h("span", { text: attention + (attention === 1 ? " item needs" : " items need") + " your action." }), h("button", { class: "btn", text: "Open Claim master", onclick: () => { ui.tab = "master"; render(); } })) : null,
    !showClaims ? null : h("div", { class: "kpis" },
      kpi(T.filter((x) => !x.closedAt).length, "Open tickets"), kpi(cnt("requested"), "Awaiting Spares", cnt("requested") ? "warn" : ""),
      kpi(over, "Past 24 h", over ? "bad" : ""), kpi(cnt("not_in_stock") + cnt("on_order"), "Sourcing / on order"),
      kpi(cnt("dispatched") + cnt("received"), "With claims, not fitted"), kpi(cnt("wrong"), "Wrong parts to return", cnt("wrong") ? "bad" : ""),
      kpi(pct, "Answered within 24 h, 30 days"), kpi(fmtDur(summarize(replyScope(["claim"])).avg), "Average reply time"), me.role === "spares" && ownTickets().filter((x) => !x.closedAt).length ? kpi(ownTickets().filter((x) => !x.closedAt).length, "Handled by branches") : null),
    mgr && !showClaims ? renderOrdersOverview(ordersCtxFor(), branchTiles("orders")) : null, // Management: one overview at a time, Claims or Orders, for the branch picked above
    mgr && showClaims ? branchTiles("claims") : null,
    mgr ? renderReplyTimes(showClaims ? ["claim"] : ["order", "inquiry"], showClaims ? "Reply time: claims" : "Reply time: orders and inquiries") : null, // every branch, one tile each; a tile opens that branch in Branches, with a way back
    mgr && !showClaims && (ui.branch === "all" || ui.branch === "delhi") ? renderDelhiDesk(ordersCtx(), { title: "Delhi team" }) : null,
    h("div", { class: "foot" }, h("span", { text: "Your data:" }),
      h("button", { class: "btn", text: "Download CSV (Excel)", onclick: exportCSV }), h("button", { class: "btn", text: "Download backup", onclick: exportBackup })));
}

/* ---------- Claim master: updates and actions on top, then one line per ticket ---------- */
// Every part falls into the first group it fits. The order of the groups depends on who is looking.
const preP = (p) => C.PRE_DISPATCH.includes(p.status);
const GROUPS = {
  own: { test: (p) => p.own && p.status === "requested", title: { claims: "Handled by your branch" }, sub: { claims: "Spares asked your branch to handle these. Mark received, then fitted." } },
  supplier: { test: (p) => C.needsSupplier(p) && p.status !== "requested", title: { spares: "Supplier's answer needed" }, sub: { spares: "Does the supplier agree to cover the part?" } },
  billing: { test: (p) => preP(p) && p.sup && p.sup.state === "rejected" && p.status !== "on_order" && !(p.quote && p.quote.state === "accepted" && p.status === "in_stock"), title: { spares: "Billing the customer" },
    sub: { spares: "The supplier disagrees. Send a quote, then buy the part once the customer accepts." } },
  quote: { test: (p) => preP(p) && p.quote && p.quote.state === "sent", title: { claims: "Quote: waiting for your answer" }, sub: { claims: "Tell Spares whether the customer accepts." } },
  respond: { test: (p) => p.status === "requested", title: { spares: "Respond now", claims: "Pending with {sp}" },
    sub: { spares: "Say in stock, not in stock or on order. Each request has a 24 h clock.", claims: "Waiting for Spares to answer. Each request has a 24 h clock." } },
  asked: { test: (p) => C.PRE_DISPATCH.includes(p.status) && openQuery(p), title: { spares: "Waiting for a reply from claims", claims: "{sp} has a question for you" },
    sub: { spares: "You asked a question. Claims will reply.", claims: "Reply so Spares can go ahead." } },
  dispatchreq: { test: (p) => p.status === "in_stock" && p.dispatchReqAt && !p.dispatchDate, title: { spares: "Dispatch requests: give a date", claims: "Dispatch requested: waiting for {sp}'s date" },
    sub: { spares: "Claims asked you to dispatch. Say on which date.", claims: "You asked for a dispatch. The date appears here." } },
  ready: { test: (p) => p.status === "in_stock" && !(p.dispatchReqAt && !p.dispatchDate), title: { spares: "Ready to dispatch", claims: "{sp} has replied: in stock" },
    sub: { spares: "In stock. Give a dispatch date, or dispatch.", claims: "Ask for a dispatch, or see the date {sp} promised." } },
  wrong: { test: (p) => p.status === "wrong", title: { spares: "Wrong parts to collect", claims: "Wrong parts to send back" },
    sub: { spares: "Confirm each return so the replacement can go.", claims: "Send these back to Spares." } },
  sourcing: { test: (p) => p.status === "not_in_stock" || p.status === "on_order", title: { spares: "Sourcing and on order", claims: "{sp} is sourcing or has ordered" },
    sub: { spares: "Supplier contacts are logged on each part.", claims: "Expected dates show here once ordered." } },
  transit: { test: (p) => p.status === "dispatched" || p.status === "received", title: { spares: "With claims", claims: "On the way: confirm when received" },
    sub: { spares: "Dispatched, waiting for claims to fit.", claims: "Mark received, then fitted." } },
};
const GROUP_ORDER = { spares: ["respond", "supplier", "billing", "dispatchreq", "wrong", "ready", "asked", "sourcing", "transit"], claims: ["own", "asked", "quote", "ready", "transit", "wrong", "dispatchreq", "respond", "sourcing"] };

// Small chips on a row: why a replacement exists, the last supplier contact, and who Spares usually uses for this.
const lastFromSpares = (p) => { const th = p.thread || []; for (let i = th.length - 1; i >= 0; i--) if (th[i].role === "spares") return th[i]; return null; };
const cut = (v, n) => (v.length > n ? v.slice(0, n - 1) + "…" : v);
function hintChips(p) {
  const out = [], old = p.replacesPartId && S.parts[p.replacesPartId];
  // the latest message on this part, so nobody has to open the panel to see what was asked or answered
  const th = p.thread || [], lm = th[th.length - 1];
  if (lm && !(p.replacesPartId && th.length === 1)) {
    const who = nameOf(lm.by, lm.role), what = lm.text || (lm.kind === "confirm" ? "" : lm.img && lm.img.length ? "(photo)" : "");
    const label = lm.kind === "query" ? who + " asks: " + what : lm.kind === "confirm" ? who + " confirmed the part" + (what ? ": " + what : "") : who + " replied: " + what;
    out.push(h("span", { class: "chip " + (lm.kind === "query" ? "warn" : lm.kind === "confirm" ? "ok" : "info"), title: lm.text || "", text: cut(label, 90) }));
  }
  if (old) out.push(h("span", { class: "chip bad", title: "Claims flagged the first part as wrong", text: "Replacement · wrong: " + (old.wrongReason || "") }));
  if (me.role === "service") return out;
  const log = p.suppliers || [], last = log[log.length - 1];
  if (last) out.push(h("span", { class: "chip info", title: log.length + " contact" + (log.length === 1 ? "" : "s") + " logged on this part", text: "Contacted " + last.supplier + " · " + dateOnly(last.at) + (last.price ? " · " + last.price : "") + (log.length > 1 ? " (" + log.length + ")" : "") }));
  const u = (C.needsSupplier(p) || (p.replacesPartId && ["requested", "not_in_stock"].includes(p.status))) ? C.usualSupplier(S, p) : null;
  if (u) out.push(h("span", { class: "chip warn", title: u.why, text: "Usual: " + u.name + (u.contact ? " · " + u.contact : "") }));
  return out;
}
function actionRow(p) {
  const tk = S.tickets[p.ticketId] || {}, mc = (tk.machines || []).find((m) => m.id === p.machineId), st = C.partStage(p, now(), stageOpts());
  return h("div", { class: "arow" },
    h("div", { class: "arow-main" },
      h("button", { class: "link mono", text: p.ticketId, title: "Open this ticket", onclick: () => openDrawer(p.ticketId) }),
      tk.urgent ? chip("URGENT", "bad") : null, h("b", { text: p.name }), p.number ? h("span", { class: "mono sub", text: p.number }) : null, p.qty > 1 ? h("span", { class: "sub", text: "× " + p.qty }) : null,
      mc ? h("span", { class: "sub", text: "· " + mc.model }) : null, (me.role !== "service" || C.downstream(C.hubBr(me)).length > 0) && tk.branch ? chip(C.branchName(tk.branch), "info") : null, p.pending ? chip("Waiting to sync", "warn") : null, ...hintChips(p)),
    h("span", { class: "chip " + st.tone, text: st.label }),
    actButtons(actionsFor(p)));
}

// Arjun supplied from his own side and the supplier has not yet settled; a part taken from a stock machine that is not refitted yet.
const owes = (p) => me.role === "spares" && p.assess && !p.assess.billable && p.assess.source !== "supplier" && !["cancelled", "returned"].includes(p.status) && !(p.claim && (p.claim.state === "received" || p.claim.state === "absorbed"));
const borrowedOpen = (p) => me.role === "spares" && p.borrowed && !p.borrowed.refitted && p.status !== "returned";
// what the Excel table of claims needs from this file (the same people, data and buttons the tiles use)
function cx() { return { h, chip, S, me, now, when, nameOf, send, toast, render, stageOpts, chatBtn, actionsFor, actButtons, ticketActs: (t, ps) => drawerActions(t, ps), openDrawer }; }
function renderMaster() {
  const t = now(), opts = stageOpts(), q = ui.q.toLowerCase(), canAct = me.role !== "manager";
  const all = scopedTickets().map((x) => { const ps = C.partsOf(S, x.ticketId), mine = canAct && !x.closedAt ? ps.filter(needsMe).length : 0; return { x, ps, mine, ready: canAct && readyClose(x, ps), owed: ps.filter(owes).length, bor: ps.filter(borrowedOpen).length, st: C.ticketStage(x, ps, t, opts) }; });
  const attention = all.filter((r) => r.mine || r.ready).length, openCount = all.filter((r) => !r.x.closedAt).length;
  const rows = all.filter(({ x, ps, mine, ready, owed, bor }) => {
    if (ui.filter === "mine") return mine > 0 || ready;
    if (ui.filter === "owes") return owed > 0 || bor > 0;
    if (ui.filter === "removed") return false;
    if (ui.filter === "open" && x.closedAt) return false;
    if (ui.filter === "closed" && !x.closedAt) return false;
    if (ui.age && !x.closedAt && O.ageDays(x.createdAt, t) < ui.age) return false;
    if (!q) return true;
    const cu = x.customer || {};
    return [x.ticketId, x.claimNo, cu.name, cu.phone, cu.company, (x.machines || []).map((m) => m.model + " " + m.serial).join(" "), C.branchName(x.branch), ps.map((p) => p.name + " " + p.number).join(" ")].join(" ").toLowerCase().includes(q);
  }).sort((a, b) => O.queueCmp({ open: !a.x.closedAt, urgent: !!a.x.urgent, at: a.x.createdAt }, { open: !b.x.closedAt, urgent: !!b.x.urgent, at: b.x.createdAt })); // urgent first, then the oldest on top; closed ones last

  const gone = me.role === "manager" ? Object.entries(S.removed || {}).map(([id, r]) => Object.assign({ id }, r)).sort((a, b) => b.removedAt - a.removedAt) : [];
  const removedList = h("div", { class: "mlistrows" }, gone.map((r) => { const cu = r.ticket.customer || {}; return h("div", { class: "mrow" },
    h("div", { class: "mrow-id" }, h("div", { class: "tid", text: r.id }), chip(C.branchName(r.ticket.branch), "info")),
    h("div", { class: "mrow-mach" }, h("b", { text: [cu.name, cu.company].filter(Boolean).join(" · ") || "No customer noted" }), h("div", { class: "sub", text: "Deleted " + when(r.removedAt) + " by " + nameOf(r.removedBy, "manager") + (r.approvedBy ? ", approved by " + nameOf(r.approvedBy, "service") : "") }), h("div", { class: "sub", text: "Reason: " + r.reason })),
    h("div", { class: "mrow-btns" }, h("button", { class: "btn", text: "Restore", disabled: !!S.tickets[r.id], title: S.tickets[r.id] ? "A ticket with this number exists now" : "", onclick: () => A.restore(r.id) }))); }));
  const list = h("div", { class: "mlistrows" }, rows.map(({ x, ps, st, mine, owed, bor }) => {
    const cu = x.customer || {}, live = ps.filter((p) => !["cancelled", "returned"].includes(p.status));
    const preview = live.slice(0, 3).map((p) => (p.number ? p.number + " " : "") + p.name + (p.qty > 1 ? " ×" + p.qty : "")).join(" · ") + (live.length > 3 ? " · +" + (live.length - 3) + " more" : "");
    return h("div", { class: "mrow" + (mine ? " mine" : "") + (x.urgent && !x.closedAt ? " urgent" : ""), onclick: () => openDrawer(x.ticketId) },
      h("div", { class: "mrow-id" }, h("div", { class: "tid", text: x.ticketId }), x.claimNo ? h("div", { class: "sub mono", text: "Claim " + x.claimNo }) : null, me.role !== "service" && x.branch ? chip(C.branchName(x.branch), "info") : null),
      h("div", { class: "mrow-mach" }, h("b", { text: [cu.name, cu.company].filter(Boolean).join(" · ") || "No customer noted" }), h("div", { class: "sub", text: x.machine || "No machine noted" }), h("div", { class: "sub", text: preview || "No parts" })),
      h("div", { class: "mrow-open" }, h("div", { class: "sub", text: "Opened" }), h("div", { text: when(x.createdAt) })),
      h("div", { class: "mrow-stage" }, !x.closedAt ? ageChip(x.createdAt) : null, x.urgent && !x.closedAt ? chip("URGENT", "bad") : null, mine ? chip("Needs you: " + mine + (mine === 1 ? " part" : " parts"), "warn") : null, owed ? chip("Supplier owes: " + owed, "info") : null, bor ? chip("Refit a machine: " + ps.filter(borrowedOpen).map((p) => p.borrowed.machine).join(", "), "bad") : null, x.reopenedAt && !x.closedAt ? chip("Reopened", "bad") : null, x.removeAsk && !x.closedAt ? chip(me.role === "manager" ? "Waiting for the branch to approve deletion" : "Management asks to delete", "warn") : null, me.role === "manager" && x.removeKept && !x.closedAt ? chip("Branch kept it", "info") : null, h("span", { class: "chip " + st.tone, text: st.label }), handlerOfTicket(x.ticketId) ? h("span", { class: "sub", text: " · handled by " + handlerOfTicket(x.ticketId) }) : null),
      h("div", { class: "mrow-btns" }, chatBtn(x), h("button", { class: "btn" + (mine ? " primary" : ""), text: mine ? "Open and act" : "Open", onclick: (e) => { e.stopPropagation(); openDrawer(x.ticketId); } })));
  }));

  return h("div", null,
    h("section", { class: "sec mastersec" },
      h("div", { class: "sec-h" }, h("div", null, h("h2", { text: "Claim master" }),
        h("div", { class: "sub", text: openCount + (openCount === 1 ? " open claim" : " open claims") + (canAct ? (attention ? " · " + attention + (attention === 1 ? " needs" : " need") + " you" : " · nothing needs you") : "") })),
        h("div", { class: "bar" },
          me.role === "service" ? h("button", { class: "btn primary", text: "New request", disabled: !me.branch, onclick: () => requestDialog() }) : null,
          h("input", { type: "search", id: "ovq", placeholder: "Search ticket, claim, customer, part", value: ui.q, oninput: (e) => { ui.q = e.target.value; render(); const el = document.getElementById("ovq"); el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }),
          seg([["tiles", "Tiles"], ["table", "Excel table"]], ui.look, (v) => { ui.look = v; try { localStorage.setItem("pd_clook", v); } catch (e) {} render(); }),
          ui.look === "table" ? h("button", { class: "btn ghost", text: "Download (CSV)", onclick: () => claimCsv(cx()) }) : null,
          ageSel(ui.age, (v) => { ui.age = v; render(); }),
          seg((canAct ? [["mine", "Needs me"]] : []).concat([["open", "Open"]], me.role === "spares" ? [["owes", "Supplier owes"]] : [], [["closed", "Closed"], ["all", "All"]], me.role === "manager" ? [["removed", "Removed" + (gone.length ? " " + gone.length : "")]] : []), ui.filter, (v) => { ui.filter = v; render(); }))),
      ui.filter === "removed" && me.role === "manager" ? (gone.length ? removedList : h("div", { class: "empty", text: "Nothing has been deleted." })) : rows.length ? (ui.look === "table" ? claimTable(cx(), rows) : list) : h("div", { class: "empty", text: all.length ? "No claims match this view." : "No claims yet." })));
}

/* ---------- Supplier master: what each supplier said, and what it still owes ---------- */
function supplierRow(p) {
  const tk = S.tickets[p.ticketId] || {}, mc = (tk.machines || []).find((m) => m.id === p.machineId), st = C.partStage(p, now(), stageOpts()), q = p.quote, chips = [];
  chips.push(h("span", { class: "chip " + st.tone, text: st.label }));
  if (p.sup) chips.push(h("span", { class: "chip " + (p.sup.state === "rejected" ? "bad" : p.sup.state === "received" ? "ok" : "info"), text: { agreed: "Supplier agrees", rejected: "Supplier disagrees", received: "Supplier's part received" }[p.sup.state] }));
  if (p.sup && p.sup.state === "rejected" && q) chips.push(h("span", { class: "chip " + (q.state === "accepted" ? "ok" : "warn"), text: (q.state === "accepted" ? "Accepted " : "Quote ") + O.fmtMoney(q.amount, q.cur) }));
  if (p.order && p.order.po) chips.push(h("span", { class: "chip muted", text: "PO " + p.order.po + (p.order.source ? " · " + (p.order.source === "local" ? "local market" : "supplier directly") : "") }));
  chips.push(...hintChips(p));
  return h("div", { class: "arow" },
    h("div", { class: "arow-main" },
      p.sup ? h("b", { class: "supname", text: p.sup.name }) : h("span", { class: "sub", text: "No supplier yet" }),
      h("button", { class: "link mono", text: p.ticketId, title: "Open this ticket", onclick: () => openDrawer(p.ticketId) }),
      h("span", { text: p.name }), p.number ? h("span", { class: "mono sub", text: p.number }) : null, p.qty > 1 ? h("span", { class: "sub", text: "× " + p.qty }) : null,
      mc ? h("span", { class: "sub", text: "· " + mc.model }) : null, tk.branch ? chip(C.branchName(tk.branch), "info") : null, p.sup && p.sup.ref ? h("span", { class: "mono sub", text: "Ref " + p.sup.ref }) : null),
    h("div", { class: "chips" }, chips),
    actButtons(actionsFor(p).filter((a) => a.g === "sup")));
}
function renderSuppliers() {
  const P = scopedParts().filter((p) => !p.replacesPartId);
  const names = [...new Set(P.map((p) => p.sup && p.sup.name).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  if (ui.supplier !== "all" && !names.includes(ui.supplier)) ui.supplier = "all";
  const shown = P.filter((p) => ui.supplier === "all" || (p.sup && p.sup.name === ui.supplier));
  const st = (p) => p.sup && p.sup.state, acc = (p) => p.quote && p.quote.state === "accepted";
  const defs = [
    { k: "ask", title: "Supplier's answer needed", sub: "Ask the supplier whether it covers the part.", test: (p) => C.needsSupplier(p) && p.status !== "requested" },
    { k: "owed", title: "Agrees: sent from stock, waiting for the supplier's part", sub: "The customer has the part. The supplier owes you one. It is closed in the Claim master.", test: (p) => st(p) === "agreed" && ["dispatched", "received", "fitted", "wrong"].includes(p.status) },
    { k: "wait", title: "Agrees: not in stock, waiting for the supplier's part", sub: "Stays open in the Claim master until you send it on.", test: (p) => st(p) === "agreed" && ["requested", "not_in_stock", "on_order", "in_stock"].includes(p.status) },
    { k: "quote", title: "Disagrees: send a quote", sub: "The customer pays. Give them the price.", test: (p) => st(p) === "rejected" && !p.quote && preP(p) },
    { k: "cust", title: "Disagrees: waiting for the customer", sub: "The branch tells you what the customer says.", test: (p) => st(p) === "rejected" && p.quote && p.quote.state === "sent" && preP(p) },
    { k: "buy", title: "Disagrees: customer accepted, buy the part", sub: "From the local market or the supplier directly, with a PO.", test: (p) => st(p) === "rejected" && acc(p) && p.status === "not_in_stock" },
    { k: "ordered", title: "Disagrees: ordered, waiting for the part", sub: "Bought with a PO. Mark it arrived in the Claim master.", test: (p) => st(p) === "rejected" && p.status === "on_order" },
    { k: "ship", title: "Disagrees: customer accepted, ready to send", sub: "In stock. Dispatch it from the Claim master.", test: (p) => st(p) === "rejected" && acc(p) && p.status === "in_stock" },
    { k: "done", title: "Done", sub: "The supplier's part arrived, or the customer was billed and has the part.", test: (p) => st(p) === "received" || (st(p) === "rejected" && acc(p) && ["dispatched", "received", "fitted"].includes(p.status)) },
  ];
  const taken = new Set(), groups = defs.map((d) => { const parts = shown.filter((p) => !taken.has(p.id) && d.test(p)).sort((a, b) => (a.sup ? a.sup.name : "").localeCompare(b.sup ? b.sup.name : "") || a.requestedAt - b.requestedAt); parts.forEach((p) => taken.add(p.id)); return { d, parts }; }).filter((x) => x.parts.length);
  const todo = shown.filter((p) => actionsFor(p).some((a) => a.g === "sup" && a.k === "primary")).length;
  const sel = h("select", { class: "supsel", "aria-label": "Supplier", onchange: (e) => { ui.supplier = e.target.value; render(); } }, h("option", { value: "all", text: "All suppliers" }), names.map((n) => h("option", { value: n, text: n })));
  sel.value = ui.supplier;
  const usual = C.usualList(S);
  const usualBox = usual.length ? h("details", { class: "agroup", style: "margin-bottom:10px" },
    h("summary", null, h("span", { class: "acc-t", text: "Usual suppliers (" + usual.length + ")" }), h("span", { class: "acc-s", text: "Learned from your answers. Shown on every new claim for the same machine or part." })),
    h("div", { class: "arows" }, usual.map((u) => h("div", { class: "arow" },
      h("div", { class: "arow-main" }, h("b", { text: u.model }), h("span", { class: "sub", text: "→" }), h("b", { class: "supname", text: u.supplier }), u.contact ? h("span", { class: "mono sub", text: u.contact }) : null),
      h("span", { class: "sub", text: u.claims + (u.claims === 1 ? " claim" : " claims") }))))) : null;
  return h("div", null,
    h("div", { class: "sec-h" }, h("div", null, h("h2", { text: "Supplier master" }), h("div", { class: "sub", text: todo ? todo + (todo === 1 ? " item needs" : " items need") + " your action." : "Nothing needs your action right now." })), h("div", { class: "bar" }, sel)),
    usualBox,
    h("div", { class: "acentre" }, groups.length ? groups.map(({ d, parts }) => {
      const open = ui.sopen[d.k] !== undefined ? ui.sopen[d.k] : d.k !== "done";
      const el = h("details", { class: "agroup", open: open ? true : false },
        h("summary", null, h("span", { class: "acc-t", text: d.title + " (" + parts.length + ")" }), h("span", { class: "acc-s", text: d.sub })), h("div", { class: "arows" }, parts.map(supplierRow)));
      el.querySelector("summary").addEventListener("click", () => setTimeout(() => { ui.sopen[d.k] = el.open; }, 0));
      return el;
    }) : h("div", { class: "empty", text: "No supplier claims yet." })));
}

/* ---------- chat: one thread per ticket, between Spares and that branch ---------- */
const chatMsgs = (t) => (t && t.chat) || [];
// order chats: unread is kept on this device only, like the claim chats (key "o:<order id>")
const chatUnreadOrder = (o) => ((o && o.chat) || []).slice(chatSeen["o:" + o.id] || 0).filter((m) => m.by !== me.id).length;
function chatSeenOrder(oid, n) { if (chatSeen["o:" + oid] !== n) { chatSeen["o:" + oid] = n; try { kvSet("chatseen", chatSeen); } catch (e) {} } }
const chatUnread = (t) => chatMsgs(t).slice(chatSeen[t.ticketId] || 0).filter((m) => m.by !== me.id).length; // "read" is kept on this device only
function chatBtn(t) {
  if (!C.chatOpen(S, t.ticketId)) return null; // Spares is not part of Benky/Juita claims
  const n = chatUnread(t), total = chatMsgs(t).length;
  return h("button", { class: "btn chatbtn", title: "Chat about this ticket", onclick: (e) => { e.stopPropagation(); openChat(t.ticketId); } },
    "Chat", n ? h("span", { class: "n warn", text: String(n) }) : total ? h("span", { class: "sub", text: String(total) }) : null);
}
function openChat(tid) {
  const list = h("div", { class: "chat-list" }), canSend = me.role === "service" || me.role === "spares";
  const input = h("textarea", { class: "chat-in", rows: 2, maxlength: 500, placeholder: "Write a message. Enter to send." });
  let close = () => {};
  const picked = [], prev = h("div", { class: "chat-prev" }), fileIn = h("input", { type: "file", accept: "image/*", multiple: true, hidden: true });
  const showPicked = () => { prev.textContent = ""; picked.forEach((f, i) => { const u = URL.createObjectURL(f);
    prev.append(h("span", { class: "pv" }, h("img", { class: "ph sm", src: u, alt: "Photo to send" }), h("button", { type: "button", class: "x", title: "Remove", text: "×", onclick: () => { URL.revokeObjectURL(u); picked.splice(i, 1); showPicked(); } }))); }); };
  fileIn.addEventListener("change", () => { for (const f of fileIn.files) if (picked.length < C.MAX_IMGS) picked.push(f); fileIn.value = ""; showPicked(); });
  const paint = () => {
    if (!list.isConnected) { ui.chatPaint = null; return; } // the window was closed
    const t = S.tickets[tid], msgs = chatMsgs(t), stick = !list.childNodes.length || list.scrollTop + list.clientHeight >= list.scrollHeight - 50;
    list.textContent = "";
    if (!msgs.length) list.append(h("div", { class: "chat-empty", text: "No messages yet. Ask here, not by email." }));
    msgs.forEach((m) => list.append(h("div", { class: "bubble " + (m.by === me.id ? "mine" : "theirs") + " r-" + m.role },
      h("div", { class: "bub-h" }, h("b", { text: nameOf(m.by, m.role) }), h("span", { class: "t", text: when(m.at) + (m.sat ? "" : " · sending") })), m.text ? h("div", { class: "bub-t", text: m.text }) : null,
      m.img && m.img.length ? h("div", { class: "photos" }, m.img.map(imgEl)) : null)));
    if (stick) list.scrollTop = list.scrollHeight;
    if (t && chatSeen[tid] !== msgs.length) { chatSeen[tid] = msgs.length; try { kvSet("chatseen", chatSeen); } catch (e) {} }
  };
  const t = S.tickets[tid] || {}, cu = t.customer || {};
  const form = h("form", { class: "modal chat", novalidate: true, onsubmit: async (e) => {
    e.preventDefault(); const text = input.value.trim(); if (!text && !picked.length) return;
    const files = picked.slice(); input.value = ""; picked.length = 0; showPicked();
    try { const img = await Promise.all(files.map(queuePhoto)); await send("ticket.msg", Object.assign({ ticketId: tid, text }, img.length ? { img } : {})); }
    catch (x) { toast(x.message); input.value = text; picked.push(...files); showPicked(); }
    input.focus();
  } }, h("h2", { text: "Chat · " + tid }), h("div", { class: "sub", text: [t.claimNo && "Claim " + t.claimNo, cu.name, cu.company].filter(Boolean).join(" · ") }), list,
    canSend ? h("div", null, prev, h("div", { class: "chat-box" }, input, fileIn, h("button", { type: "button", class: "btn", title: "Attach a photo (up to " + C.MAX_IMGS + ")", text: "Photo", onclick: () => fileIn.click() }), h("button", { class: "btn primary", type: "submit", text: "Send" }))) : h("div", { class: "sub", text: "Read only" }),
    h("div", { class: "modal-f" }, h("button", { type: "button", class: "btn ghost", text: "Close", onclick: () => close() })));
  input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } });
  close = openModal(form); ui.chatPaint = paint; paint(); render();
}

// Buttons for a ticket, shown at the top of its details panel.
const delBtn = (t) => {
  if (C.delPending(S, "ticket", t.ticketId)) return h("span", { class: "hint", text: "Deletion requested. Waiting for Management." });
  const label = "Claim " + t.ticketId;
  return me.role === "manager" ? h("button", { class: "btn danger", text: "Delete permanently", onclick: () => A.deleteNow("ticket", t.ticketId, label) }) : h("button", { class: "btn", text: "Request deletion", onclick: () => A.requestDelete("ticket", t.ticketId, label) });
};
/** Close buttons for a claim: for every login that works on it. */
function closeBtns(t, ps) {
  if (t.closedAt) return t.closeRemark ? [h("span", { class: "hint", text: "Closed with remark: " + t.closeRemark.text })] : [];
  const ready = C.canClose(ps), busy = ps.some((x) => ["dispatched", "received", "wrong"].includes(x.status));
  return [h("button", { class: "btn primary", text: "Close ticket", disabled: !ready, onclick: () => A.close(t) }), h("button", { class: "btn", text: "Close with remark", disabled: busy, onclick: () => A.closeRemark(t) }),
    busy ? h("span", { class: "hint", text: "A part is on its way or received. Finish or return it first." }) : !ready ? h("span", { class: "hint", text: "Close ticket needs every part fitted. Otherwise use Close with remark." }) : null];
}
function drawerActions(t, ps) {
  if (me.role === "manager") {
    const ask = t.removeAsk && !t.closedAt;
    return h("div", { class: "drawer-acts" }, h("button", { class: "btn", text: "Edit details", onclick: () => A.editTicket(t) }), h("button", { class: "btn danger", text: "Delete ticket", disabled: !!ask, onclick: () => A.removeTicket(t) }), delBtn(t), closeBtns(t, ps),
      ask ? h("span", { class: "hint", text: "Waiting for the " + C.branchName(t.branch) + " branch to agree: " + t.removeAsk.reason }) : t.removeKept && !t.closedAt ? h("span", { class: "hint", text: "The " + C.branchName(t.branch) + " branch kept this ticket" + (t.removeKept.note ? ": " + t.removeKept.note : ".") }) : null);
  }
  if (me.role === "spares") return h("div", { class: "drawer-acts" }, delBtn(t), closeBtns(t, ps)); // Spares updates and sources; the branch owns the claim details
  if (me.role !== "service") return null;
  const mineT = t.branch === me.branch || C.hubOf(t.branch) === C.hubBr(me), ready = C.canClose(ps) && !t.closedAt, busyParts = ps.some((x) => ["dispatched", "received", "wrong"].includes(x.status));
  return h("div", { class: "drawer-acts" }, mineT ? delBtn(t) : null, h("button", { class: "btn", text: "Add part", onclick: () => requestDialog({ ticketId: t.ticketId }) }), h("button", { class: "btn", text: "Edit details", onclick: () => A.editTicket(t) }),
    !t.closedAt ? h("button", { class: "btn primary", text: "Close ticket", disabled: !ready, onclick: () => A.close(t) }) : null,
    !t.closedAt ? h("button", { class: "btn", text: "Close with remark", disabled: busyParts, onclick: () => A.closeRemark(t) }) : null,
    !t.closedAt && busyParts ? h("span", { class: "hint", text: "A part is on its way or received. Finish or return it first." }) : !t.closedAt && !ready ? h("span", { class: "hint", text: "Close ticket needs every part fitted. Otherwise use Close with remark." }) : null,
    t.closedAt && t.closeRemark ? h("span", { class: "hint", text: "Closed with remark: " + t.closeRemark.text }) : null,
    t.removeAsk && !t.closedAt ? h("div", { class: "banner warn", style: "flex-basis:100%" }, h("span", { text: "Management wants to delete this ticket: " + t.removeAsk.reason + " " }),
      h("button", { class: "btn danger", text: "Approve deletion", onclick: () => A.removeAnswer(t) }), h("button", { class: "btn", text: "Keep ticket", onclick: () => A.removeKeep(t) })) : null);
}

// Claims this person has not opened yet (kept on this device, like the unread chat). Only new claims from others count, and only recent ones the first time.
const tseenKey = () => "pd_tseen_" + me.id;
const saveTSeen = (m) => { try { localStorage.setItem(tseenKey(), JSON.stringify(m)); } catch (e) {} };
function loadTSeen() {
  try { const m = JSON.parse(localStorage.getItem(tseenKey()) || "null"); if (m && m.seen && m.base) return m; } catch (e) {}
  const m = { base: Date.now() - 3 * 86400e3, seen: {} }; saveTSeen(m); return m;
}
const unopenedClaims = () => { const m = loadTSeen(); return C.allTickets(S).filter((t) => !t.closedAt && t.createdBy !== me.id && t.createdAt > m.base && !m.seen[t.ticketId]).sort((a, b) => b.createdAt - a.createdAt); };
function markClaimSeen(tid) { const m = loadTSeen(); if (!m.seen[tid]) { m.seen[tid] = Date.now(); saveTSeen(m); } }
function openDrawer(tid) { markClaimSeen(tid); ui.drawer = tid; renderDrawer(); }
function closeDrawer() { ui.drawer = null; renderDrawer(); }
function renderDrawer() {
  const d = document.getElementById("drawer"), sc = document.getElementById("scrim");
  if (!ui.drawer) { d.classList.remove("on"); sc.classList.remove("on"); d.textContent = ""; return; }
  const t = S.tickets[ui.drawer], top = d.scrollTop;
  d.textContent = "";
  if (!t) d.append(h("div", { class: "empty", text: "Ticket not found." }));
  else {
    const ps = C.partsOf(S, t.ticketId), ts = C.ticketStage(t, ps, now(), stageOpts());
    const ev = S.log.filter((e) => e.ticketId === t.ticketId && !(e.internal && me.role === "service")).sort((a, b) => a.at - b.at);
    d.append(h("div", { class: "drawer-h" },
      h("div", null, h("div", { class: "tid", text: t.ticketId }), h("div", { style: "color:var(--muted)", text: (t.machine || "No machine noted") + " · opened " + when(t.createdAt) }), h("div", { style: "margin-top:6px" }, t.urgent && !t.closedAt ? chip("URGENT", "bad") : null, " ", chip(ts.label, ts.tone))),
      h("div", { class: "mrow-btns" }, !t.closedAt ? h("button", { class: "btn" + (t.urgent ? "" : " danger"), text: t.urgent ? "Remove urgent" : "Mark urgent", onclick: () => A.urgent(t) }) : null, chatBtn(t), h("button", { class: "btn", text: "Close", onclick: closeDrawer }))),
      drawerActions(t, ps) || "",
      detailsBlock(t, true),
      h("div", { class: "sec" }, h("div", { class: "sec-h" }, h("h2", { text: "Parts" })), h("div", { class: "stack" }, partsByMachine(t, ps, { solo: true }))),
      h("div", { class: "sec" }, h("div", { class: "sec-h" }, h("h2", { text: "Timeline" }), h("div", { class: "sub", text: ev.length + " events" })),
        ev.length ? h("ol", { class: "timeline" }, ev.map((e) => h("li", null, h("span", { class: "dot " + (e.tone || "") }),
          h("div", null, h("div", { class: "tx", text: e.text }), h("div", { class: "tm", text: when(e.at) + " · " + nameOf(e.by, e.role) + (e.sat ? "" : " · waiting to sync") })))))
          : h("div", { class: "empty", text: "No events yet." })));
  }
  d.classList.add("on"); sc.classList.add("on"); d.scrollTop = top;
}

/* ---------- shell ---------- */
function statusPill() {
  const n = outbox.length;
  if (syncing) return h("span", { class: "pill warn", id: "pill", text: "Syncing…" });
  if (n) return h("span", { class: "pill warn", id: "pill", text: n + " waiting to sync" + (online ? "" : " · offline") });
  if (!navigator.onLine || !online) return h("span", { class: "pill bad", id: "pill", text: "Offline · saved on this device" });
  return h("span", { class: "pill ok", id: "pill", text: "Synced " + new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", hour12: false }).format(lastSync || Date.now()) });
}
function renderStatus() { const old = document.getElementById("pill"); if (old) old.replaceWith(statusPill()); }

/* Supplier map (Arjun and Management): the standalone map page, kept in one iframe outside #root so a re-render never reloads it or loses the place. */
function showMap(on) {
  let host = document.getElementById("mapHost");
  if (!host && on) {
    host = h("div", { id: "mapHost", class: "wrap" }, h("iframe", { src: "/supplier-map", title: "Supplier map", class: "mapframe" }));
    document.body.insertBefore(host, document.getElementById("scrim"));
  }
  if (host) host.style.display = on ? "" : "none";
}
// What the Order master screens may use from this file.
function ordersCtx() {
  return { h, chip, openModal, showDraft, dialog, send, S, me, people, now, uid, when, dateOnly, dayMs, nameOf, toast, render, queuePhoto, imgEl, chatPaint: (fn) => { ui.chatPaint = fn; },
    openTicket: (tid) => openDrawer(tid), stageOpts, chatUnreadOrder, chatSeenOrder,
    openOrder: (o) => { focusOrder(o); ui.tab = "orders"; try { localStorage.setItem("pd_tab", "orders"); } catch (e) {} render(); },
    openOrders: () => { ui.tab = "orders"; try { localStorage.setItem("pd_tab", "orders"); } catch (e) {} render(); } };
}
function render() {
  try { O.setSpares(spName()); renderInner(); }
  catch (e) {
    console.error(e);
    const root = document.getElementById("root");
    if (root) { root.textContent = ""; root.append(h("div", { class: "banner bad" }, h("span", { text: "Something went wrong while drawing this screen: " + ((e && e.message) || e) + ". Your data is safe." }), h("button", { class: "btn primary", text: "Reload", onclick: () => location.reload() }),
      h("button", { class: "btn", text: "Back to Claim master", onclick: () => { ui.branch = "all"; ui.tab = "master"; try { localStorage.removeItem("pd_branch"); localStorage.removeItem("pd_tab"); } catch (x) {} render(); } }))); }
  }
}
/** The Image desk login: a header and the list of photos Spares has asked for. Nothing else. */
function renderPhotoDesk(root) {
  showMap(false);
  const head = h("header", { class: "top" }, h("div", { class: "brand" }, h("h1", { text: "Parts Desk" }), h("p", { text: "Group Acme" })), h("div", { class: "gsearch-slot" }),
    h("div", { class: "who" }, statusPill(), h("button", { class: "btn", title: "Play a ping and show a message when Spares asks for a photo", text: alertsOn ? "🔔 Alerts on" : "🔕 Alerts off", onclick: toggleAlerts }),
      h("button", { class: "btn", text: "Sync now", onclick: sync }), h("button", { class: "btn", title: "Account: change password or sign out", text: me.name + " ▾", onclick: openAccount }), me.branch ? chip(C.branchName(me.branch), "info") : null, chip(LABEL[me.role], "muted")));
  const banners = h("div", null);
  rejections.forEach((r, i) => banners.append(h("div", { class: "banner bad rej" }, h("span", { text: (ACTION[r.type] || "An action") + " was not accepted: " + r.error }), h("button", { class: "btn", text: "Dismiss", onclick: () => { rejections.splice(i, 1); persist(); render(); } }))));
  if (!me.branch) banners.append(h("div", { class: "banner bad", text: "Your account has no branch yet. Ask an admin to set one." }));
  const y = window.scrollY; root.textContent = ""; root.append(head, banners, renderImageDesk(ordersCtx())); window.scrollTo(0, y);
}
const photoMe = () => Object.assign({}, me, { role: "photo" }); // an Image desk login that also raises claims: its Image desk tab works as the Image desk
function renderInner() {
  const root = document.getElementById("root");
  if (!loaded || !me) { showMap(false); return; }
  if (ui.chatPaint) ui.chatPaint(); // an open chat updates first, so its messages count as read before the badges are drawn
  if (me.role === "photo") { renderPhotoDesk(root); return; } // the Image desk login has one screen only
  if (ui.tab === "team" && !me.admin) ui.tab = null;
  const canOrders = me.role === "spares" || me.role === "manager" || (me.role === "service" && !!me.branch && !me.photo); // Order master: Arjun, Management (sees everything, can delete tickets), Delhi and every branch (requests to Delhi)
  const isDelhi = me.role === "service" && O.hubBranch(me.branch) && !C.isPlain(me) && !me.photo; // Delhi: its own desk with Nikhil, Vivek and Spares side by side
  if (me.role === "manager") { // Management has three tabs: Overview, Branches, Supplier master (older links are mapped onto them)
    if (ui.tab === "master") { ui.tab = "branches"; ui.bview = "claims"; } else if (ui.tab === "orders") { ui.tab = "branches"; ui.bview = "orders"; } else if (ui.tab === "map") { ui.tab = "mgrsup"; ui.sup = "map"; } else if (ui.tab === "suppliers") { ui.tab = "mgrsup"; ui.sup = "price"; }
  }
  const okTabs = (me.role === "manager" ? ["overview", "branches", "mgrsup", "team"] : ["overview", "master", "team"]).concat(me.role === "spares" ? ["suppliers", "images"] : me.role === "service" && me.branch ? ["images"] : [], me.role === "spares" || me.role === "manager" ? ["map"] : [], canOrders ? ["orders"] : []);
  if (!okTabs.includes(ui.tab)) ui.tab = isDelhi || me.role === "manager" ? "overview" : "master"; // older saved tabs (Claims desk, Spares desk) become the Claim master
  const t = now(), P = scopedParts(), over = P.filter((p) => C.isOverdue(p, t) && !(me.role !== "spares" && p.inProgressAt)).length, wrong = P.filter((p) => p.status === "wrong").length;
  const gsSlot = h("div", { class: "gsearch-slot" }), gsHadFocus = gs && document.activeElement === gs.input;
  const head = h("header", { class: "top" },
    h("div", { class: "brand" }, h("h1", { text: "Parts Desk" }), h("p", { text: "Group Acme" })),
    gsSlot,
    h("div", { class: "who" }, statusPill(),
      me.role !== "manager" ? h("button", { class: "btn", title: "Play a ping and show a message when something new arrives on your desk", text: alertsOn ? "🔔 Alerts on" : "🔕 Alerts off", onclick: toggleAlerts }) : null,
      me.dual ? h("button", { class: "btn primary", title: "This login works at two desks. Switch between them.", text: me.role === "spares" ? "Switch to Request" : "Switch to Answer", onclick: switchMode }) : null,
      h("button", { class: "btn", text: "Sync now", onclick: sync }), h("button", { class: "btn", title: "Account: change password or sign out", text: me.name + " ▾", onclick: openAccount }), me.role === "service" && me.branch ? chip(C.branchName(me.branch), "info") : null, chip(me.photo ? "Claims + Image desk" : me.dual ? (me.role === "spares" ? "Answer · South" : "Request") : LABEL[me.role], "muted")));
  const tabs = me.role === "manager" ? [["overview", "Overview", 0], ["branches", "Branches", 0], ["mgrsup", "Supplier master", 0]] : [].concat([["overview", "Overview", 0], ["master", "Claim master", P.filter(needsMe).length + (me.role === "service" ? scopedTickets().filter((x) => readyClose(x, C.partsOf(S, x.ticketId))).length : 0)]]);
  if (canOrders && me.role !== "manager") tabs.push(["orders", "Order master", attentionCount(S, me)]);
  if (me.role === "spares") tabs.push(["suppliers", "Supplier master", 0], ["images", "Image requests", imageCount(S, me)]);
  else if (me.role === "service" && me.branch) tabs.push(["images", me.photo ? "Image desk" : "Image requests", imageCount(S, me.photo ? photoMe() : me)]);
  if (me.role === "spares") tabs.push(["map", "Supplier map", 0]);
  if (me.admin) tabs.push(["team", "Team", 0]);
  const nav = h("div", { class: "tabs", role: "tablist" }, tabs.map((x) => h("button", { class: "tab", role: "tab", "aria-selected": String(ui.tab === x[0]),
    onclick: () => { ui.from = null; ui.tab = x[0]; try { localStorage.setItem("pd_tab", x[0]); } catch (e) {} render(); } }, x[1], x[2] ? h("span", { class: "n " + (x[0] === "master" || x[0] === "suppliers" || x[0] === "orders" || x[0] === "images" ? "warn" : "bad"), title: "Items that need your action", text: String(x[2]) }) : null)));
  const banners = h("div", null);
  if (me.role !== "service" && ui.branch && ui.branch !== "all" && ui.tab !== "map" && ui.tab !== "orders" && ui.tab !== "suppliers" && ui.tab !== "mgrsup" && ui.tab !== "branches" && ui.tab !== "overview") banners.append(h("div", { class: "banner warn" }, h("span", { text: "Showing only the " + (C.branchName(ui.branch) || ui.branch) + " branch." }), h("button", { class: "btn", text: "Show all branches", onclick: () => { ui.branch = "all"; try { localStorage.setItem("pd_branch", "all"); } catch (e) {} render(); } })));
  rejections.forEach((r, i) => banners.append(h("div", { class: "banner bad rej" }, h("span", { text: (ACTION[r.type] || "An action") + " was not accepted: " + r.error }),
    h("button", { class: "btn", text: "Dismiss", onclick: () => { rejections.splice(i, 1); persist(); render(); } }))));
  // unread chat, on every tab: one button per ticket that has new messages
  const unreadChats = me.role === "manager" ? [] : C.allTickets(S).filter((t) => chatUnread(t) > 0).sort((a, b) => chatUnread(b) - chatUnread(a));
  const unreadOrderChats = me.role === "manager" ? [] : Object.values(S.orders || {}).filter((o) => chatUnreadOrder(o) > 0).sort((a, b) => chatUnreadOrder(b) - chatUnreadOrder(a));
  const chatBtns = unreadChats.map((t) => ({ k: t.ticketId, n: chatUnread(t), f: () => openChat(t.ticketId) })).concat(unreadOrderChats.map((o) => ({ k: o.kind === "po" ? "PO " + o.poNo : o.code, n: chatUnreadOrder(o), f: () => openOrderChat(ordersCtx(), o.id) }))).sort((a, b) => b.n - a.n);
  if (chatBtns.length) banners.append(h("div", { class: "banner info chatnote" }, h("span", { text: "Unread chat:" }),
    chatBtns.slice(0, 8).map((c) => h("button", { class: "btn", title: "Open the chat", text: c.k + " · " + c.n, onclick: c.f })),
    chatBtns.length > 8 ? h("span", { text: "+ " + (chatBtns.length - 8) + " more" }) : null));
  // Arjun: every new claim, order and inquiry that has reached him and that he has not opened yet
  if (me.role === "spares") {
    const nb = unopenedClaims().map((t) => ({ k: "Claim " + t.ticketId, f: () => openDrawer(t.ticketId), at: t.createdAt }))
      .concat(unseenOrders(S, me).map((o) => ({ k: (o.intent === "inquiry" ? "Inquiry " : "Order ") + (o.kind === "po" && o.poNo ? "PO " + o.poNo : o.code), f: () => { markOrderSeen(o, me); ordersCtx().openOrder(o); }, at: o.createdAt }))).sort((a, b) => b.at - a.at);
    if (nb.length) banners.append(h("div", { class: "banner warn chatnote" }, h("span", { text: "Not opened yet (" + nb.length + "):" }),
      nb.slice(0, 8).map((c) => h("button", { class: "btn", text: c.k, onclick: c.f })), nb.length > 8 ? h("span", { text: "+ " + (nb.length - 8) + " more" }) : null));
  }
  if (over) banners.append(h("div", { class: "banner bad" }, over + (over > 1 ? " part requests are" : " part request is") + " past the 24 h deadline.", h("button", { class: "btn", text: "Open Claim master", onclick: () => { ui.tab = "master"; render(); } })));
  if (wrong) banners.append(h("div", { class: "banner warn", text: wrong + (wrong > 1 ? " wrong parts" : " wrong part") + " to return. Replacements stay blocked until each return is confirmed." }));
  const asks = P.filter((p) => C.PRE_DISPATCH.includes(p.status) && openQuery(p)).length;
  if (asks && me.role === "service") banners.append(h("div", { class: "banner warn", text: asks + (asks > 1 ? " parts have a question" : " part has a question") + " from Spares." }));
  if (me.role === "service" && !me.branch) banners.append(h("div", { class: "banner bad", text: "Your account has no branch yet. Ask an admin to set one before raising requests." }));
  if (me.role === "manager") banners.append(h("div", { class: "banner info", text: "Management view: read-only, except deleting tickets." }));
  const view = ui.tab === "branches" ? renderMgrBranches() : ui.tab === "mgrsup" ? renderMgrSupplier() : ui.tab === "map" ? null : ui.tab === "team" ? renderTeam() : ui.tab === "orders" ? renderOrders(ordersCtx()) : ui.tab === "master" ? renderMaster() : ui.tab === "suppliers" ? renderSupplierMaster(ordersCtx()) : ui.tab === "images" ? (me.photo ? renderImageDesk(Object.assign({}, ordersCtx(), { me: photoMe() })) : renderImageRequests(ordersCtx())) : renderOverview();
  const y = window.scrollY;
  root.textContent = ""; root.append(...[head, nav, ui.tab === "map" || ui.tab === "orders" || ui.tab === "mgrsup" || (ui.tab === "branches" && ui.bview === "orders" && false) ? null : branchBar(), banners, view].filter(Boolean)); window.scrollTo(0, y);
  showMap(ui.tab === "map" || (ui.tab === "mgrsup" && ui.sup === "map"));
  mountSearch(gsSlot, gsHadFocus);
  if (ui.drawer) renderDrawer();
}

/* ---------- the search box (top of every tab) ---------- */
// One box for everything this person can see: claims, orders and (Spares) supplier prices. The box lives outside the screens that are redrawn, so
// typing is never interrupted when new data arrives; each redraw only moves it back into the header and refreshes the results.
let gs = null;
function mountSearch(slot, hadFocus) {
  if (!gs) {
    const input = h("input", { type: "search", class: "gs-in", id: "gsq", placeholder: "Search claims, orders, parts  ( / )", autocomplete: "off", spellcheck: "false", "aria-label": "Search" });
    const panel = h("div", { class: "gs-panel", role: "listbox", hidden: true });
    gs = { el: h("div", { class: "gs" }, input, panel), input, panel, sel: 0, items: [] };
    input.addEventListener("input", () => { gs.sel = 0; paintSearch(); });
    input.addEventListener("focus", () => paintSearch());
    input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (gs.items.length) { gs.sel = (gs.sel + (e.key === "ArrowDown" ? 1 : -1) + gs.items.length) % gs.items.length; paintSearch(); } }
      else if (e.key === "Enter") { e.preventDefault(); const it = gs.items[gs.sel]; if (it) it.go(); }
      else if (e.key === "Escape") { if (input.value) input.value = ""; else input.blur(); paintSearch(); }
    });
    document.addEventListener("click", (e) => { if (gs && !gs.el.contains(e.target)) { gs.panel.hidden = true; } });
    document.addEventListener("keydown", (e) => { // "/" jumps to the box from anywhere (unless you are typing somewhere else)
      const a = document.activeElement, typing = a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.tagName === "SELECT" || a.isContentEditable);
      if (e.key === "/" && !typing && !document.querySelector(".modal-back") && gs) { e.preventDefault(); gs.input.focus(); gs.input.select(); }
    });
  }
  slot.append(gs.el);
  if (hadFocus) { const v = gs.input.value; gs.input.focus(); try { gs.input.setSelectionRange(v.length, v.length); } catch (e) {} }
  paintSearch();
}
function clearSearch() { if (gs) { gs.input.value = ""; gs.panel.hidden = true; gs.input.blur(); } }
function paintSearch() {
  if (!gs || !me) return;
  const q = gs.input.value.trim(), panel = gs.panel; panel.textContent = ""; gs.items = [];
  if (!q || document.activeElement !== gs.input) { panel.hidden = true; return; } // closed when empty, or when you are working elsewhere
  panel.hidden = false;
  const opts = { stage: (t, ps) => C.ticketStage(t, ps, now(), stageOpts()).label };
  const r = Q.globalSearch(S, me, q, opts);
  let section = (title, list, draw) => { if (!list.length) return; panel.append(h("div", { class: "gs-h", text: title + " · " + list.length })); list.forEach((x) => { const row = draw(x); const idx = gs.items.length; gs.items.push({ go: row.go }); row.el.classList.toggle("sel", idx === gs.sel); row.el.addEventListener("mouseenter", () => { gs.sel = idx; panel.querySelectorAll(".gs-r").forEach((el, i) => el.classList.toggle("sel", i === idx)); }); panel.append(row.el); }); };
  const why = (x) => { const m = (x.matched || []).filter((f) => f.label !== "Status").slice(0, 2); return m.length ? "Matched " + m.map((f) => f.label.toLowerCase() + " “" + (f.text.length > 40 ? f.text.slice(0, 40) + "…" : f.text) + "”").join(", ") : ""; };
  const sections = [];
  const section0 = section; section = (title, list, draw) => sections.push({ title, list, draw }); // collected first, drawn best match first
  section("Claims", r.claims, (x) => { const t = x.ticket, cu = t.customer || {}, mc = (t.machines || [])[0] || {};
    const go = () => { clearSearch(); openDrawer(t.ticketId); };
    return { go, el: h("button", { type: "button", class: "gs-r", role: "option", onclick: go },
      h("div", { class: "gs-t" }, h("span", { class: "mono", text: t.ticketId }), t.claimNo ? h("span", { class: "sub", text: " · claim " + t.claimNo }) : null, (me.role !== "service" || C.downstream(C.hubBr(me)).length > 0) && t.branch ? chip(C.branchName(t.branch), "info") : null, h("span", { class: "gs-st", text: x.status })),
      h("div", { class: "gs-s", text: [cu.name, cu.company, mc.model].filter(Boolean).join(" · ") || "No customer noted" }), h("div", { class: "gs-w", text: why(x) })) }; });
  section("Orders", r.orders, (x) => { const o = x.order, cu = o.customer || {};
    const go = () => { clearSearch(); focusOrder(o); ui.tab = "orders"; try { localStorage.setItem("pd_tab", "orders"); } catch (e) {} render(); };
    return { go, el: h("button", { type: "button", class: "gs-r", role: "option", onclick: go },
      h("div", { class: "gs-t" }, h("span", { text: o.kind === "po" ? "PO " + o.poNo : o.origin === "branch" ? "Stock request" : "Stock order" }), h("span", { class: "sub mono", text: " · " + o.code }), o.origin === "branch" ? chip("Request from " + C.branchName(o.branch), "muted") : null, h("span", { class: "gs-st", text: O.orderStage(o, null, S).label })),
      h("div", { class: "gs-s", text: [cu.name, cu.company, (o.lines || []).slice(0, 2).map((l) => l.name || l.number).join(", ")].filter(Boolean).join(" · ") }), h("div", { class: "gs-w", text: why(x) })) }; });
  section("Supplier prices", r.prices, (x) => { const p = x.row;
    const go = () => { clearSearch(); setPriceQuery(q); ui.tab = "suppliers"; try { localStorage.setItem("pd_tab", "suppliers"); } catch (e) {} render(); };
    return { go, el: h("button", { type: "button", class: "gs-r", role: "option", onclick: go },
      h("div", { class: "gs-t" }, h("b", { text: p.supplier }), h("span", { class: "sub", text: " · " + [p.number, p.name].filter(Boolean).join(" ") })),
      h("div", { class: "gs-s", text: O.fmtMoney(p.price, p.cur) + " each · quoted " + dateOnly(p.at) })) }; });
  sections.sort((a, b) => (b.list[0] ? b.list[0].score : 0) - (a.list[0] ? a.list[0].score : 0)).forEach((s) => section0(s.title, s.list, s.draw));
  if (!gs.items.length) panel.append(h("div", { class: "gs-none", text: "Nothing found for “" + q + "”." }));
  else if (gs.sel >= gs.items.length) gs.sel = 0;
}

/* ---------- accounts: sign in, account menu, team (admin) ---------- */
async function kvClear() {
  const d = await dbp;
  return new Promise((res, rej) => { const t = d.transaction("kv", "readwrite"); t.objectStore("kv").clear(); t.oncomplete = () => res(); t.onerror = () => rej(t.error); });
}
/** Move this login to its other desk: the two desks see different records, so this device downloads afresh. Nothing is lost; unsent actions must go first. */
async function switchMode() {
  if (outbox.length) { toast("Sync first: some of your actions have not been sent yet.", "bad"); return; }
  try {
    const next = me.role === "spares" ? "request" : "answer";
    localStorage.setItem(MODE_KEY, next);
    await Promise.all([kvSet("events", []), kvSet("cursor", 0), kvSet("outbox", []), kvSet("rejections", []), kvSet("epoch", null)]);
    const r = await fetch("/api/me", { headers: { "x-key": key } }); if (r.ok) { const j = await r.json(); await kvSet("me", j.me); }
    location.reload();
  } catch (e) { toast("Could not switch. Try again.", "bad"); }
}
function resetLocal() { if (gs) { gs.input.value = ""; gs.panel.hidden = true; } chatSeen = {}; epoch = null; key = null; me = null; people = {}; events = []; outbox = []; cursor = 0; rejections = []; S = C.emptyState(); imgMem.clear(); }
async function post(path, body) {
  const r = await fetch(path, { method: "POST", headers: { "content-type": "application/json", "x-key": key || "" }, body: JSON.stringify(body || {}) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "Something went wrong. Try again.");
  return j;
}

function renderLogin(msg) {
  const root = document.getElementById("root"); root.textContent = "";
  const err = h("div", { class: "err", role: "alert", text: msg || "" });
  const user = h("input", { id: "u", type: "text", autocomplete: "username", autocapitalize: "none", spellcheck: "false", placeholder: "Your username" });
  const pw = h("input", { id: "p", type: "password", autocomplete: "current-password", placeholder: "Your password" });
  const go = h("button", { class: "btn primary", type: "submit", text: "Sign in" });
  root.append(h("form", { class: "login", onsubmit: async (e) => {
    e.preventDefault(); err.textContent = "";
    if (!user.value.trim() || !pw.value) { err.textContent = "Enter your username and password."; return; }
    go.disabled = true;
    try {
      const r = await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: user.value, password: pw.value }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { err.textContent = j.error || "Could not sign in."; go.disabled = false; return; }
      // A different person on this device: their saved data and unsent actions must not carry over.
      if (me && me.id !== j.me.id) { await kvClear(); resetLocal(); }
      key = j.token; me = j.me; people = j.people; skew = j.now - Date.now();
      await Promise.all([kvSet("key", key), kvSet("me", me), kvSet("people", people), kvSet("ver", 4)]);
      if (me.mustChange) renderForceChange(pw.value); else start();
    } catch (x) { err.textContent = "Could not reach the server. Connect to the internet to sign in."; go.disabled = false; }
  } }, h("h1", { text: "Parts Desk" }), h("p", { style: "margin:0;color:var(--muted)", text: "You only need to sign in once on each device." }),
    h("div", { class: "field" }, h("label", { for: "u", text: "Username" }), user), h("div", { class: "field" }, h("label", { for: "p", text: "Password" }), pw), err, go,
    h("p", { class: "hint", style: "margin:0;color:var(--muted);font-size:12px", text: "Forgot your password? Ask an admin to reset it." })));
  user.focus();
}

// A new account or a reset starts with a temporary password the person must replace.
function renderForceChange(known) {
  const root = document.getElementById("root"); root.textContent = "";
  const err = h("div", { class: "err", role: "alert" });
  const cur = h("input", { id: "c", type: "password", autocomplete: "current-password", value: known || "" });
  const n1 = h("input", { id: "n1", type: "password", autocomplete: "new-password" }), n2 = h("input", { id: "n2", type: "password", autocomplete: "new-password" });
  root.append(h("form", { class: "login", onsubmit: async (e) => {
    e.preventDefault(); err.textContent = "";
    if (n1.value !== n2.value) { err.textContent = "The two new passwords do not match."; return; }
    try { await post("/api/password", { current: cur.value, next: n1.value }); me.mustChange = false; await kvSet("me", me); start(); }
    catch (x) { err.textContent = x.message; }
  } }, h("h1", { text: "Choose your password" }), h("p", { style: "margin:0;color:var(--muted)", text: "Replace the temporary password. Use at least 10 characters." }),
    h("div", { class: "field" }, h("label", { for: "c", text: "Temporary password" }), cur), h("div", { class: "field" }, h("label", { for: "n1", text: "New password" }), n1),
    h("div", { class: "field" }, h("label", { for: "n2", text: "New password again" }), n2), err, h("button", { class: "btn primary", type: "submit", text: "Save and continue" }),
    h("button", { class: "btn ghost", type: "button", text: "Sign out", onclick: () => doSignOut() })));
  (known ? n1 : cur).focus();
}

async function doSignOut() {
  try { await dropPush(); if (key) await fetch("/api/logout", { method: "POST", headers: { "x-key": key } }); } catch (e) {}
  try { await kvClear(); localStorage.removeItem("pd_tab"); } catch (e) {}
  resetLocal(); location.reload();
}
async function signOut() {
  if (outbox.length && navigator.onLine) await sync(); // try to send anything waiting first
  const n = outbox.length;
  dialog({ title: "Sign out", danger: !!n, submit: "Sign out", fields: [],
    intro: n ? n + (n > 1 ? " changes are" : " change is") + " not sent yet and will be lost. Wait for \"Synced\" first, or sign out anyway." : null,
    onSubmit: () => doSignOut() });
}
function changePasswordDialog() {
  dialog({ title: "Change password", submit: "Change password", intro: "Your other devices will be signed out.",
    fields: [{ id: "cur", label: "Current password", type: "password", required: true }, { id: "n1", label: "New password", type: "password", required: true, hint: "At least 10 characters." },
      { id: "n2", label: "New password again", type: "password", required: true }],
    onSubmit: async (v) => { if (v.n1 !== v.n2) throw new Error("The two new passwords do not match."); await post("/api/password", { current: v.cur, next: v.n1 }); toast("Password changed.", "info"); } });
}
function openAccount() {
  let close; close = openModal(h("div", { class: "modal" }, h("h2", { text: me.name }),
    h("p", { class: "intro", text: LABEL[me.role] + (me.admin ? " · Admin" : "") + " · username " + me.id }),
    h("div", { class: "modal-f", style: "justify-content:flex-start" },
      h("button", { class: "btn", type: "button", text: "Change password", onclick: () => { close(); changePasswordDialog(); } }),
      h("button", { class: "btn danger", type: "button", text: "Sign out", onclick: () => { close(); signOut(); } }),
      h("button", { class: "btn ghost", type: "button", text: "Close", onclick: () => close() }))));
}

/* Team (admins only) */
const teamUi = { users: null, err: "" };
async function loadTeam() {
  try {
    const r = await fetch("/api/admin/users", { headers: { "x-key": key } });
    if (!r.ok) throw new Error();
    teamUi.users = (await r.json()).users; teamUi.err = "";
  } catch (e) { teamUi.err = "Could not load the team. Check your connection."; teamUi.users = teamUi.users || []; }
  render();
}
function showSecret(title, pw, note) {
  let close; close = openModal(h("div", { class: "modal" }, h("h2", { text: title }), h("p", { class: "intro", text: note }),
    h("div", { class: "secret mono", text: pw }),
    h("div", { class: "modal-f" }, h("button", { class: "btn", type: "button", text: "Copy", onclick: () => { try { navigator.clipboard.writeText(pw).then(() => toast("Copied.", "info")); } catch (e) {} } }),
      h("button", { class: "btn primary", type: "button", text: "Done", onclick: () => close() }))));
}
const ROLES = [["service", "Claims (raises requests)"], ["spares", "Spares (answers requests)"], ["manager", "Management (sees everything, can delete tickets)"], ["photo", "Image desk (only sends the photos Spares asks for, and chats)"]];
const admin = async (body) => { const j = await post("/api/admin", body); loadTeam(); return j; };
const TEMP_NOTE = "Give this privately. It works once: they choose their own password at sign-in.";
const teamAct = {
  add: () => dialog({ title: "Add person", submit: "Create account", intro: "You get a temporary password to give them.",
    fields: [{ id: "name", label: "Full name", required: true }, { id: "id", label: "Username", required: true, hint: "Lower case letters, numbers, dots or dashes. Cannot be changed later.", placeholder: "e.g. priya" },
      { id: "role", label: "Role", type: "select", options: ROLES, value: "service" },
      { id: "branch", label: "Branch", type: "select", options: C.BRANCHES, value: "bangalore", showIf: (v) => v.role === "service" || v.role === "photo" },
      { id: "desk", label: "Desk", type: "select", options: [["", "North (Delhi Spares)"], ["bangalore", "South (Bangalore Spares)"]], value: "", showIf: (v) => v.role === "spares" },
      { id: "dual", label: "Bangalore: also South Spares, with a switch. Image desk: also raises claims (Claim master only, no orders)", type: "checkbox", showIf: (v) => (v.role === "service" && v.branch === "bangalore") || v.role === "photo" },
      { id: "adm", label: "Can manage the team (admin)", type: "checkbox" }],
    onSubmit: async (v) => { const j = await admin({ action: "create", id: v.id.toLowerCase(), name: v.name, role: v.role, branch: v.role === "spares" ? v.desk : v.branch, admin: v.adm, dual: v.dual }); showSecret("Temporary password for " + v.name, j.temp, TEMP_NOTE); } }),
  edit: (u) => dialog({ title: "Edit " + u.name, submit: "Save",
    fields: [{ id: "name", label: "Full name", required: true, value: u.name }, { id: "role", label: "Role", type: "select", options: ROLES, value: u.role },
      { id: "branch", label: "Branch", type: "select", options: C.BRANCHES, value: u.branch || "bangalore", showIf: (v) => v.role === "service" || v.role === "photo" },
      { id: "desk", label: "Desk", type: "select", options: [["", "North (Delhi Spares)"], ["bangalore", "South (Bangalore Spares)"]], value: u.branch || "", showIf: (v) => v.role === "spares" },
      { id: "dual", label: "Bangalore: also South Spares, with a switch. Image desk: also raises claims (Claim master only, no orders)", type: "checkbox", value: !!u.dual, showIf: (v) => (v.role === "service" && v.branch === "bangalore") || v.role === "photo" },
      { id: "adm", label: "Can manage the team (admin)", type: "checkbox", value: !!u.admin }],
    onSubmit: (v) => admin({ action: "update", id: u.id, name: v.name, role: v.role, branch: v.role === "spares" ? v.desk : v.branch, admin: v.adm, dual: v.dual }) }),
  reset: (u) => dialog({ title: "Reset password for " + u.name, submit: "Reset password", danger: true,
    intro: "They are signed out everywhere and get a temporary password.", fields: [],
    onSubmit: async () => { const j = await admin({ action: "reset", id: u.id }); showSecret("New temporary password for " + u.name, j.temp, TEMP_NOTE); } }),
  signout: (u) => dialog({ title: "Sign " + u.name + " out everywhere", submit: "Sign out everywhere", danger: true,
    intro: "Their password stays the same.", fields: [], onSubmit: () => admin({ action: "signout", id: u.id }) }),
  disable: (u) => dialog({ title: "Disable " + u.name, submit: "Disable account", danger: true,
    intro: "They are signed out and cannot sign in. Their history stays. You can enable the account later.", fields: [],
    onSubmit: () => admin({ action: "deactivate", id: u.id }) }),
  enable: (u) => admin({ action: "activate", id: u.id }).catch((e) => toast(e.message)),
};
function renderTeam() {
  if (!teamUi.users) { loadTeam(); return h("div", { class: "loading", text: "Loading the team…" }); }
  const rel = (ms) => (ms ? "last used " + dur(Date.now() - ms) + " ago" : "never signed in");
  return h("div", null,
    h("div", { class: "sec-h" }, h("div", null, h("h2", { text: "Team" })),
      h("button", { class: "btn primary", text: "Add person", onclick: teamAct.add })),
    teamUi.err ? h("div", { class: "banner bad", text: teamUi.err }) : null,
    me.role === "manager" ? h("div", { class: "banner warn" }, h("span", { text: "Before the real start: remove all demo data (people stay)." }), h("button", { class: "btn danger", text: "Delete all demo data", onclick: () => A.deleteAll() })) : null,
    h("div", { class: "rows" }, teamUi.users.map((u) => h("div", { class: "person" + (u.active ? "" : " off") },
      h("div", { class: "who-id" }, h("b", { text: u.name }), h("div", { class: "mono sub", text: "@" + u.id + (u.id === me.id ? " · you" : "") })),
      h("div", { class: "part-flags" }, chip(LABEL[u.role], "muted"), u.role === "spares" ? chip(u.branch ? "South desk" : "North desk", "info") : null, u.branch && u.role !== "spares" ? chip(C.branchName(u.branch), "info") : null, u.dual ? chip("Request + Answer", "ok") : null, u.admin ? chip("Admin", "info") : null, u.active ? null : chip("Disabled", "bad"), u.must_change && u.active ? chip("Temporary password", "warn") : null),
      h("div", { class: "sub", text: u.active ? (u.devices + (u.devices === 1 ? " device" : " devices") + " · " + rel(u.last_seen)) : "No access" }),
      h("div", { class: "acts" },
        h("button", { class: "btn", text: "Edit", onclick: () => teamAct.edit(u) }),
        u.active ? h("button", { class: "btn", text: "Reset password", onclick: () => teamAct.reset(u) }) : null,
        u.active && u.devices ? h("button", { class: "btn", text: "Sign out everywhere", onclick: () => teamAct.signout(u) }) : null,
        u.active && u.id !== me.id ? h("button", { class: "btn danger", text: "Disable", onclick: () => teamAct.disable(u) }) : null,
        !u.active ? h("button", { class: "btn", text: "Enable", onclick: () => teamAct.enable(u) }) : null)))));
}

/* ---------- export ---------- */
function download(name, mime, text) {
  const a = h("a", { href: URL.createObjectURL(new Blob([text], { type: mime })), download: name });
  document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
function exportCSV() {
  const q = (v) => '"' + String(v == null ? "" : v).replace(/"/g, '""') + '"', dt = (ms) => (ms ? new Date(ms).toISOString().replace("T", " ").slice(0, 16) : "");
  const head = ["Branch", "Ticket", "Claim no.", "Customer", "Phone", "Company", "Machine", "Serial no.", "Installed on", "Installed by", "Ticket status", "Part name", "Part number", "Qty", "Part status", "Requested", "Received by server", "Spares responded", "Response hours", "Suppliers contacted", "PO", "Expected", "Dispatched", "Received by claims", "Fitted", "Wrong reason", "Return confirmed", "Ticket closed"];
  const rows = scopedParts().sort((a, b) => a.requestedAt - b.requestedAt).map((p) => {
    const t = S.tickets[p.ticketId] || {}, mc = (t.machines || []).find((m) => m.id === p.machineId) || {};
    return [C.branchName(t.branch), p.ticketId, t.claimNo, (t.customer || {}).name, (t.customer || {}).phone, (t.customer || {}).company, mc.model, mc.serial, dt(mc.installedOn).slice(0, 10), mc.installedBy, t.closedAt ? (t.closeRemark ? "Closed with remark: " + t.closeRemark.text : t.cancelled ? "Closed (cancelled)" : "Closed") : "Open", p.name, p.number, p.qty, ST[p.status].label, dt(p.requestedAt), dt(p.sentAt), dt(p.respondedAt),
      p.respondedAt && p.sentAt ? ((p.respondedAt - p.sentAt) / 3600e3).toFixed(1) : "", me.role === "service" ? "" : (p.suppliers || []).map((s) => s.supplier + " @ " + dt(s.at)).join("; "),
      p.order && me.role !== "service" ? p.order.po : "", p.order ? dt(p.order.eta).slice(0, 10) : "", dt(p.dispatchedAt), dt(p.receivedAt), dt(p.fittedAt), p.wrongReason, dt(p.returnedAt), dt(t.closedAt)].map(q).join(",");
  });
  download("parts-desk-" + new Date().toISOString().slice(0, 10) + ".csv", "text/csv", "﻿" + [head.map(q).join(",")].concat(rows).join("\r\n"));
}
async function exportBackup() {
  try {
    const r = await fetch("/api/export", { headers: { "x-key": key } });
    if (!r.ok) throw new Error();
    download("parts-desk-backup-" + new Date().toISOString().slice(0, 10) + ".json", "application/json", await r.text());
  } catch (e) { toast("The backup needs a connection."); }
}

/* ---------- start ---------- */
let started = false;
async function start() {
  loaded = true; rebuild(); render();
  if (started) { sync(); return; }
  started = true;
  ensurePush();
  window.addEventListener("online", () => { online = true; sync(); });
  window.addEventListener("offline", () => { online = false; renderStatus(); });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { unread = 0; setTitle(); sync(); } });
  document.getElementById("scrim").addEventListener("click", closeDrawer);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && ui.drawer && !document.querySelector(".modal-back")) closeDrawer(); });
  setInterval(() => { if (navigator.onLine) sync(); }, 20000);
  setInterval(() => { if (!document.querySelector(".modal-back")) render(); }, 30000);
  sync();
}
(async function boot() {
  try { ui.tab = localStorage.getItem("pd_tab"); } catch (e) {} // (the branch filter always starts on "all": a filter left over from last time must never hide the claims)
  if ("serviceWorker" in navigator) {
    const had = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register("/sw.js").catch(() => {});
    navigator.serviceWorker.addEventListener("controllerchange", () => { if (had && !document.querySelector(".modal-back") && !Object.keys(drafts).length) location.reload(); }); // a new version took over: show it now
  }
  try {
    [key, me, people, events, outbox, cursor, rejections] = await Promise.all(["key", "me", "people", "events", "outbox", "cursor", "rejections"].map(kvGet));
  } catch (e) {}
  try { epoch = (await kvGet("epoch")) || null; chatSeen = (await kvGet("chatseen")) || {}; } catch (e) {}
  events = events || []; outbox = outbox || []; cursor = cursor || 0; rejections = rejections || []; people = people || {};
  // v4: tickets hold several machines, each with its own parts. Older local copies are dropped and re-downloaded.
  try {
    if ((await kvGet("ver")) !== 4) {
      events = []; cursor = 0; outbox = []; rejections = [];
      await Promise.all([kvSet("events", []), kvSet("cursor", 0), kvSet("outbox", []), kvSet("rejections", []), kvSet("imgq", []), kvSet("ver", 4)]);
    }
  } catch (e) {}
  if (!key || !me) { renderLogin(); return; }
  if (me.mustChange) { renderForceChange(); return; }
  start();
})();
