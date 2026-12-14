// orders-ui.js - the Order master tab and the Management orders overview.
// Delhi (Head Office) raises purchase orders to Arjun and answers the requests that branches send to Delhi.
// Arjun quotes, buys and keeps a searchable price list. Branches ask Delhi for parts, accept Delhi's price and confirm receipt.
// Management only looks. The rules live in orders.js; this file only draws screens and sends actions. app.js hands over its
// helpers on every render (see renderOrders), so nothing here reaches into app.js.
import * as O from "./orders.js";
import { imageAction } from "./imgdesk.js";
import * as C from "./core.js";
import { replyIndex, replyLine } from "./replytime.js";

const st = { q: "", cq: "", filter: "open", age: 0, view: "orders", pq: "", open: {}, bf: { branch: "all", brand: "all", status: "all", kind: "all", group: "none", q: "" }, look: "tiles" }; // kept between renders
try { if (localStorage.getItem("pd_olook") === "table") st.look = "table"; } catch (e) {}
let X = null, h = null, SM = null;

const inr = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
const rs = (n, cur) => O.fmtMoney(n, cur); // amounts are shown in the currency they were given in; nothing is ever converted
const rid = () => Math.random().toString(36).slice(2, 8);
const pad = (n) => (n < 10 ? "0" : "") + n;
const localDay = (ms) => { const d = new Date(ms); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); };
const bname = (id) => C.branchName(id) || id;
const seg = (opts, cur, fn) => h("div", { class: "seg" }, opts.map((o) => h("button", { type: "button", "aria-pressed": String(cur === o[0]), onclick: () => fn(o[0]) }, o[1], o[2] ? h("span", { class: "n", title: "Waiting on you or new", text: String(o[2]) }) : null)));
const ageSel = (cur, fn) => { const s = h("select", { class: "agesel", "aria-label": "Age" }, [[0, "Any age"], [3, "3+ days old"], [7, "7+ days old"], [14, "14+ days old"], [30, "30+ days old"]].map(([v, t]) => h("option", { value: String(v), text: t }))); s.value = String(cur); s.addEventListener("change", () => fn(Number(s.value))); return s; };
const ageChip = (at) => { const a = O.ageInfo(at, X.now()); return X.chip(a.text === "today" ? "New today" : a.text + " old", a.tone); };
const btn = (text, kind, fn) => h("button", { type: "button", class: "btn" + (kind ? " " + kind : ""), text, onclick: fn });
const fld = (label, ctl, x) => h("div", { class: "field" + (x && x.cls ? " " + x.cls : "") }, h("label", { for: ctl.id, text: label + (x && x.req ? " *" : "") }), ctl, ctl._dl || null, x && x.hint ? h("div", { class: "hint", text: x.hint }) : null);
const inp = (type, ph, extra) => h("input", Object.assign({ id: "o_" + rid(), type: type || "text", placeholder: ph || "" }, extra || {}));
/** A box with a drop-down of suggestions that still lets you type anything else (a new supplier, a new part). */
function combo(ph, items, extra) {
  const id = "o_" + rid(), el = inp("text", ph, Object.assign({ id, list: id + "_dl", autocomplete: "off" }, extra || {}));
  el._dl = h("datalist", { id: id + "_dl" }, items.map((v) => h("option", { value: v })));
  return el;
}
async function act(type, p) {
  try { await X.send(type, p); } catch (e) { X.toast((e && e.message) || "That was not accepted.", "bad"); }
}
const who = () => { const me = X.me; return { ho: O.isHO(me), arjun: me.role === "spares", br: O.isBranchUser(me), mgr: me.role === "manager", sug: O.suggestions(X.S) }; };

/* ---------- what is new for me ---------- */
// An order is "new for me" when the last thing in its history was done by someone else and I have not opened it since. Kept on this device only.
// The first time a device opens the Order master everything already there counts as seen, so only what happens afterwards is flagged.
const seenKey = (me) => "pd_oseen_" + me.id;
function saveSeen(me, m) { try { localStorage.setItem(seenKey(me), JSON.stringify(m)); } catch (e) {} }
function loadSeen(me) {
  try { const m = JSON.parse(localStorage.getItem(seenKey(me)) || "null"); if (m && m.seen && m.base) return m; } catch (e) {}
  const m = { base: Date.now(), seen: {} }; saveSeen(me, m); return m;
}
const lastOther = (o, me) => { const e = o.log[o.log.length - 1]; return e && e.by !== me.id ? e : null; };
export function isUnseen(o, me, sm) { const e = lastOther(o, me); return !!e && e.at > Math.max(sm.base, sm.seen[o.id] || 0); }
/** Orders and inquiries with news this person has not opened yet (for the banner at the top of every tab). */
export function unseenOrders(S, me) { const sm = loadSeen(me); return O.visibleOrders(S, me).filter((o) => isUnseen(o, me, sm)).sort((a, b) => b.createdAt - a.createdAt); }
export function markOrderSeen(o, me) { markSeen([o], me); }
function markSeen(list, me) { const sm = loadSeen(me); for (const o of list) { const e = o.log[o.log.length - 1]; sm.seen[o.id] = Math.max(Date.now(), e ? e.at : 0); } saveSeen(me, sm); }
/** How many orders and inquiries are waiting on this person or have news for them (the tab badge). */
export function attentionCount(S, me) {
  if (!me || me.role === "manager") return 0;
  const sm = loadSeen(me);
  return O.visibleOrders(S, me).filter((o) => O.needsMe(o, me, S) || isUnseen(o, me, sm)).length;
}

/** A small form in a window. onSubmit sends the action; return a sentence to show an error and keep the window open. */
function formModal({ title, intro, body, submit, onSubmit }) {
  const err = h("div", { class: "err", role: "alert" }); let close;
  const sb = h("button", { type: "submit", class: "btn primary", text: submit });
  const form = h("form", { class: "modal oform", novalidate: true, onsubmit: async (e) => {
    e.preventDefault(); err.textContent = ""; sb.disabled = true;
    try { const msg = await onSubmit(); if (msg) { err.textContent = msg; sb.disabled = false; return; } close(); } catch (x) { err.textContent = (x && x.message) || "That was not accepted."; sb.disabled = false; }
  } }, h("h2", { text: title }), intro ? h("p", { class: "intro", text: intro }) : null, ...body.filter(Boolean), err,
  h("div", { class: "modal-f" }, h("button", { type: "button", class: "btn ghost", text: "Cancel", onclick: () => close() }), sb));
  close = X.openModal(form);
}
/** Tick the parts an action is about (nothing is shown when there is only one). ids() gives the ticked part ids. */
function pickParts(L, label, onchange) {
  const boxes = L.map((l) => { const cb = h("input", { type: "checkbox", id: "o_" + rid() }); cb.checked = true; if (onchange) cb.addEventListener("change", onchange); return { l, cb }; });
  const el = L.length > 1 ? h("div", { class: "pickparts" }, h("div", { class: "sub", text: label }),
    boxes.map(({ l, cb }) => h("label", { for: cb.id }, cb, " " + (l.name || l.number) + " × " + (l.ask || l.qty) + (l.purchaseNo ? " · purchase " + l.purchaseNo : "")))) : null;
  return { el, ids: () => boxes.filter((b) => b.cb.checked).map((b) => b.l.id), all: () => boxes.every((b) => b.cb.checked) };
}
const area = (ph) => h("textarea", { id: "o_" + rid(), rows: 2, placeholder: ph || "" });

/**
 * Company autofill. Gives the customer boxes a drop-down of companies this login already knows (still free to type anything new). When what is typed in
 * the company or contact box is exactly a known company, the other boxes are filled in; each can still be edited. Returns the two lists to put in the form.
 */
export function attachCompanyFill(S, f) {
  const list = O.companies(S), out = [];
  if (!list.length) return out;
  const uid = "cm_" + Math.random().toString(36).slice(2, 7);
  const mk = (id, vals) => { const dl = document.createElement("datalist"); dl.id = id; for (const v of vals) { const op = document.createElement("option"); op.value = v; dl.append(op); } return dl; };
  f.company.setAttribute("list", uid + "c"); f.name.setAttribute("list", uid + "n");
  out.push(mk(uid + "c", [...new Set(list.map((e) => e.company).filter(Boolean))]), mk(uid + "n", [...new Set(list.map((e) => e.contact).filter(Boolean))]));
  let busy = false;
  const fill = (src) => {
    const hit = O.matchCompany(list, src.value); if (!hit || busy) return; busy = true;
    const set = (el, v) => { if (el && el !== src && v) { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); } };
    set(f.company, hit.company); set(f.name, hit.contact); set(f.phone, hit.phone); set(f.address, hit.address); busy = false;
  };
  f.company.addEventListener("input", () => fill(f.company)); f.name.addEventListener("input", () => fill(f.name));
  return out;
}

/** Used by the search box: show this order (the Order master opens on it) or search the supplier prices. */
export function focusOrder(o) { st.view = o.intent === "inquiry" ? "inquiries" : "orders"; st.filter = "all"; st.q = o.code; st.open[o.id] = true; }
export function setPriceQuery(q) { st.pq = q; }

/* ---------- the tab ---------- */
export function renderOrders(ctx) {
  X = ctx; h = ctx.h;
  const me = X.me, v = who();
  SM = loadSeen(me);
  if (st.view === "prices" && !v.arjun) st.view = "orders";
  const canAct = v.ho || v.arjun || v.br;
  const listView = st.view === "orders" || st.view === "inquiries", inqView = st.view === "inquiries", boardView = st.view === "board", coView = st.view === "companies";
  if (st.filter === "attention" && !canAct) st.filter = "open";
  if (st.filter === "removed" && !v.mgr) st.filter = "open";

  const count = h("div", { class: "sub" }), host = h("div", { class: "olist" });
  const paint = () => {
    host.textContent = "";
    if (st.view === "prices") {
      const n = O.searchPrices(X.S, st.pq).length;
      count.textContent = n + (n === 1 ? " price" : " prices") + (st.pq ? " match" : " saved") + ". Only you see this list.";
      host.append(priceTable());
    } else if (listView && st.filter === "removed" && v.mgr) {
      host.append(removedUI());
    } else if (coView) {
      host.append(companiesUI(v, (t) => { count.textContent = t; }));
    } else if (boardView) {
      host.append(boardUI(v, (t) => { count.textContent = t; }));
    } else {
      const rows = visibleOrders();
      const need = attentionCount(X.S, me);
      count.textContent = rows.length + (inqView ? (rows.length === 1 ? " inquiry" : " inquiries") : (rows.length === 1 ? " order" : " orders")) + (canAct ? (need ? " · " + need + (need === 1 ? " needs" : " need") + " you" : " · nothing needs you") : "");
      host.append(st.look === "table" ? excelTable(rows, v) : orderRows(rows, v));
    }
  };

  const search = h("input", { type: "search", id: "oq", value: st.view === "prices" ? st.pq : coView ? st.cq : boardView ? st.bf.q : st.q, placeholder: st.view === "prices" ? "Search part number, part name or supplier" : coView ? "Search company, contact, phone or address" : "Search PO number, customer, part number, part name, machine, brand",
    oninput: (e) => { if (st.view === "prices") st.pq = e.target.value; else if (coView) st.cq = e.target.value; else if (boardView) st.bf.q = e.target.value; else st.q = e.target.value; paint(); } });
  const attn = canAct ? O.visibleOrders(X.S, me).filter((o) => O.needsMe(o, me, X.S) || isUnseen(o, me, SM)) : [], nInq = attn.filter((o) => o.intent === "inquiry").length, fresh = attn.filter((o) => isUnseen(o, me, SM));
  const bar = h("div", { class: "bar" }, search, (listView || boardView || coView) ? seg([["orders", "Orders", attn.length - nInq], ["inquiries", "Inquiries", nInq], ["board", "Parts board"], ["companies", "Companies"]], st.view, (x) => { st.view = x; X.render(); }) : null,
    listView && fresh.length ? btn("Mark all seen", "ghost", () => { markSeen(fresh, me); X.render(); }) : null,
    coView && (v.ho || v.br || v.arjun) ? btn("Add company", "primary", () => companyDialog(null)) : null,
    listView ? seg([["tiles", "Tiles"], ["table", "Excel table"]], st.look, (x) => { st.look = x; try { localStorage.setItem("pd_olook", x); } catch (e) {} X.render(); }) : null,
    listView && st.look === "table" ? btn("Download (CSV)", "ghost", () => downloadCsv()) : null,
    listView ? ageSel(st.age, (x) => { st.age = x; X.render(); }) : null,
    listView ? seg([["open", "Open"]].concat(canAct ? [["attention", "Needs me"]] : []).concat([["done", "Closed"], ["all", "All"]], v.mgr ? [["removed", "Removed"]] : []), st.filter, (x) => { st.filter = x; X.render(); }) : null,
    v.ho && (listView || boardView) ? [btn("New inquiry", "primary", () => newOrderDialog(v, "ho", "inquiry")), btn("New order", "primary", () => newOrderDialog(v, "ho", "order"))] : null,
    v.br && (listView || boardView) ? [btn("Inquiry to " + O.HL() + "", "primary", () => newOrderDialog(v, "branch", "inquiry")), btn("Order request to " + O.HL() + "", "primary", () => newOrderDialog(v, "branch", "order"))] : null,
    null);

  const intro = coView ? "Typing a known company on a new claim or order fills in its details."
    : inqView ? "Nothing is bought until the customer agrees; then press Convert to order."
    : v.mgr && listView ? "You can delete orders and inquiries. Supplier names and supply prices are visible to " + O.SP() + " only."
    : "";
  const head = h("div", { class: "sec-h" }, h("div", null, h("h2", { text: st.view === "prices" ? "Price list" : "Order master" }), count, intro ? h("div", { class: "sub", text: intro }) : null), bar);
  paint();
  return h("section", { class: "ordersec" }, head, host);
}

function visibleOrders() {
  const dead = (g) => g.kind === "done" || g.kind === "cancelled";
  return O.searchOrders(X.S, st.q, X.me).filter((o) => (st.view === "inquiries") === (o.intent === "inquiry")).map((o) => ({ o, stg: O.orderStage(o, X.dateOnly, X.S, X.me.role === "service" && X.me.branch !== "delhi" ? "branch" : "") }))
    .filter(({ o, stg }) => (st.filter === "all" ? true : st.filter === "done" ? dead(stg) : st.filter === "attention" ? O.needsMe(o, X.me, X.S) || isUnseen(o, X.me, SM) : !dead(stg)))
    .filter(({ o, stg }) => !st.age || dead(stg) || O.ageDays(O.openedAt(o), X.now()) >= st.age)
    .sort((a, b) => O.queueCmp({ open: !dead(a.stg), urgent: !!a.o.urgent, at: O.openedAt(a.o) }, { open: !dead(b.stg), urgent: !!b.o.urgent, at: O.openedAt(b.o) })); // urgent first, then the oldest on top; closed ones last
}

function orderRows(rows, v) {
  if (!rows.length) return h("div", { class: "empty", text: st.view === "inquiries" ? (st.q ? "No inquiry matches your search." : "No inquiries in this view.") : st.q ? "No order matches your search." : O.visibleOrders(X.S, X.me).length ? "No orders in this view." : "No orders yet." });
  return h("div", { class: "ocards" }, rows.map(({ o, stg }) => orderCard(o, stg, v)));
}

/* ---------- the company list: who we have raised claims and orders for, with their details ---------- */
function companiesUI(v, say) {
  const all = O.companies(X.S), toks = String(st.cq || "").toLowerCase().split(/\s+/).filter(Boolean);
  const rows = all.filter((e) => toks.every((t) => [e.company, e.contact, e.phone, e.address].join(" ").toLowerCase().includes(t)));
  say(rows.length + (rows.length === 1 ? " company" : " companies") + (toks.length ? " match" : " remembered") + ".");
  if (!rows.length) return h("div", { class: "empty", text: all.length ? "No company matches your search." : "No companies yet." });
  const th = (t) => h("th", { text: t }), can = v.ho || v.br || v.arjun;
  return h("div", { class: "pwrap" }, h("table", { class: "ptable" },
    h("thead", null, h("tr", null, th("Company"), th("Contact"), th("Phone"), th("Address"), th("Used"), can ? th("") : null)),
    h("tbody", null, rows.slice(0, 400).map((e) => h("tr", null, h("td", null, h("b", { text: e.company || e.contact })), h("td", { text: e.company ? e.contact || "-" : "-" }), h("td", { text: e.phone || "-" }), h("td", { text: e.address || "-" }),
      h("td", { class: "sub", text: e.uses ? e.uses + (e.uses === 1 ? " time" : " times") + " · " + X.dateOnly(e.at) : e.saved ? "saved" : "" }),
      can ? h("td", null, btn("Edit", "ghost", () => companyDialog(e))) : null)))));
}
function companyDialog(e) {
  X.dialog({ title: e ? "Edit company" : "Add company", submit: "Save",
    fields: [{ id: "company", label: "Company name", required: !e || !!e.company, value: e ? e.company : "" }, { id: "name", label: "Contact person", value: e ? e.contact : "" }, { id: "phone", label: "Phone", type: "tel", value: e ? e.phone : "" }, { id: "address", label: "Address", type: "textarea", value: e ? e.address : "" }],
    onSubmit: (f) => X.send("cm.save", { company: f.company, name: f.name, phone: f.phone, address: f.address }) });
}

/* ---------- the Excel table: the same orders, one row per part; click a cell to change it ---------- */
/** The table is redrawn after every change; this puts its scroll position back, so you stay where you were (sideways and down). */
const xScroll = { l: 0, t: 0 };
function keepScroll(w) {
  if (!w) return;
  w.addEventListener("scroll", () => { xScroll.l = w.scrollLeft; xScroll.t = w.scrollTop; });
  const set = () => { w.scrollLeft = xScroll.l; w.scrollTop = xScroll.t; };
  set(); setTimeout(set, 0); if (typeof requestAnimationFrame === "function") requestAnimationFrame(set);
}
let xRows = [], xUndo = null; // xUndo: the last cell change, so it can be put back
const XLABEL = { number: "Part number", name: "Part name", qty: "Qty", recQty: "Rec. qty", brand: "Brand", machine: "Machine model" };
const XTONE = { price: "warn", quoted: "info", approved: "warn", bought: "info", arrived: "warn", supply: "info", dispatched: "info", done: "ok" };
const xFrom = (o) => (o.origin === "branch" ? bname(o.branch) : o.forBranch && o.forBranch !== o.branch ? bname(o.branch) + " · for " + bname(o.forBranch) : bname(o.branch));
function excelLines(rows) {
  const prog = new Map(); for (const b of O.boardRows(X.S, X.me)) prog.set(b.o.id + "/" + b.l.id, b.prog);
  const out = [];
  for (const { o, stg } of rows) {
    const L = O.liveLines(o), dead = stg.kind === "done" || stg.kind === "cancelled";
    L.forEach((l, i) => out.push({ o, l, stg, dead, first: i === 0, prog: prog.get(o.id + "/" + l.id) || { label: "", key: "" } }));
  }
  return out;
}
/** May this person change this part's cell? The same rules as the Edit window; the server checks again. */
function xCanEdit(o, l, v, field) {
  const own = o.origin === "ho";
  if (v.arjun) return false; // Spares (Arjun, Dev) never change what Delhi filled in
  if (o.closed || o.parent || l.cancelled || l.link) return false;
  if (!(v.mgr || (own ? v.ho : v.ho || (v.br && o.branch === X.me.branch)))) return false;
  if (!(own ? (l.bstatus === "asked" || l.bstatus === "none") && l.suppliedStock + l.suppliedBought === 0 : !o.answered)) return false;
  if (field === "recQty" && (v.arjun || v.mgr)) return false; // only the person who raised it gives the recommended quantity
  return true;
}
function xSave(r, field, raw) {
  const { l } = r, v = String(raw).trim();
  const cur = { number: l.number || "", name: l.name || "", machine: l.machine || "", brand: l.brand || "", qty: String(l.qty), recQty: l.recQty == null ? "" : String(l.recQty) };
  if (v === cur[field]) return { same: true };
  const row = { lid: l.id, number: l.number || "", name: l.name || "", machine: l.machine || "", brand: l.brand || "", qty: l.qty, stock: l.stock, recQty: l.recQty == null ? null : l.recQty, sells: l.sells || "" };
  if (field === "qty" || field === "recQty") { const n = Number(v); if (!v || !Number.isInteger(n) || n < 1) return { err: "Enter a whole number of 1 or more." }; row[field] = n; }
  else row[field] = v;
  if (!row.number && !row.name) return { err: "A part needs a part number or a part name." };
  if (field === "brand" && !v) return { err: "The brand cannot be empty." };
  return { row };
}
function xEdit(td, r, field, num) {
  if (td.querySelector("input")) return;
  const raw = field === "recQty" ? (r.l.recQty == null ? "" : r.l.recQty) : r.l[field] == null ? "" : r.l[field];
  const el = inp(num ? "number" : "text", "", num ? { class: "xin", min: "1" } : { class: "xin" }); el.value = String(raw);
  let done = false;
  const finish = async (save) => {
    if (done) return; done = true;
    const res = save ? xSave(r, field, el.value) : { same: true };
    if (res.same) { X.render(); return; }
    if (res.err) { X.toast(res.err, "bad"); X.render(); return; }
    try { await X.send("ord.edit", { oid: r.o.id, lines: [res.row] }); xUndo = { oid: r.o.id, lid: r.l.id, field, old: String(raw), nu: el.value.trim(), code: r.o.code }; } catch (e) { X.toast((e && e.message) || "That was not accepted.", "bad"); }
    X.render();
  };
  el.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); finish(true); } else if (e.key === "Escape") finish(false); });
  el.addEventListener("blur", () => finish(true));
  td.textContent = ""; td.append(el); el.focus(); el.select();
}
function excelTable(rows, v) {
  const lines = excelLines(rows); xRows = lines;
  if (!lines.length) return h("div", { class: "empty", text: "Nothing in this view." });
  const now = X.now(), th = (t, c) => h("th", { class: c || "", text: t });
  const cell = (r, f, text, num) => {
    const ok = xCanEdit(r.o, r.l, v, f), td = h("td", { class: "xc" + (num ? " num" : "") + (ok ? " ed" : ""), text: text === "" || text == null ? "-" : String(text) });
    if (ok) { td.title = "Click to change"; td.addEventListener("click", (e) => { e.stopPropagation(); xEdit(td, r, f, !!num); }); }
    return td;
  };
  const undoBar = (() => {
    if (!xUndo) return null;
    const u = xUndo, o = X.S.orders[u.oid], l = o && o.lines.find((x) => x.id === u.lid); if (!l) { xUndo = null; return null; }
    return h("div", { class: "banner info xundo" }, h("span", { text: "Changed " + XLABEL[u.field] + " on " + u.code + " (" + (l.name || l.number) + ") to " + (u.nu || "empty") + ". " }),
      btn("Undo", "", async () => {
        const res = xSave({ o, l }, u.field, u.old);
        if (res.err) { X.toast(res.err, "bad"); return; }
        if (res.same) { xUndo = null; X.render(); return; }
        try { await X.send("ord.edit", { oid: u.oid, lines: [res.row] }); xUndo = null; } catch (e) { X.toast((e && e.message) || "That was not accepted.", "bad"); }
        X.render();
      }), btn("Dismiss", "ghost", () => { xUndo = null; X.render(); }));
  })();
  const mine = (text, ok, fn, title) => { const td = h("td", { class: "xc" + (ok ? " ed" : ""), text: text || "-" }); if (ok) { td.title = title; td.addEventListener("click", (e) => { e.stopPropagation(); fn(); }); } return td; }; // Arjun's own columns: click to open his step
  const body = lines.map((r) => {
    const { o, l } = r, cu = o.customer || {}, a = O.ageInfo(O.openedAt(o), now), sup = v.arjun ? l.supplier || (l.asked || []).join(", ") : "", ak = v.arjun && !o.closed;
    return h("tr", { class: (r.first ? "xfirst" : "") + (o.urgent && !r.dead ? " xurg" : "") },
      h("td", { class: "xc xlink", title: "Open this order", onclick: () => { st.look = "tiles"; try { localStorage.setItem("pd_olook", "tiles"); } catch (e) {} focusOrder(o); X.render(); } },
        h("div", { text: o.kind === "po" ? "PO " + o.poNo : "Stock" }), h("div", { class: "sub mono", text: o.code }), o.intent === "inquiry" ? X.chip("Inquiry", "warn") : null),
      h("td", { class: "xc", text: xFrom(o) }), h("td", { class: "xc", text: cu.company || cu.name || "-" }),
      cell(r, "number", l.number), cell(r, "name", l.name), cell(r, "qty", l.qty, true), cell(r, "recQty", l.recQty, true), cell(r, "brand", l.brand), cell(r, "machine", l.machine),
      h("td", { class: "xc" }, X.chip(O.lastWords(o, X.nameOf, true) || r.prog.label, XTONE[r.prog.key] || "muted")),
      h("td", { class: "xc num " + (r.dead ? "" : a.tone), text: r.dead ? "-" : String(a.d), title: r.dead ? "" : "Days since it was received" }),
      r.dead ? h("td", { class: "xc", text: "-" }) : h("td", { class: "xc xu", title: o.urgent ? "Click to remove the urgent flag" : "Click to mark urgent", onclick: () => act("ord.urgent", { oid: o.id, on: !o.urgent }) }, o.urgent ? X.chip("URGENT", "bad") : h("span", { class: "sub", text: "no" })),
      v.arjun ? [mine(sup, ak && l.bstatus === "asked", () => sourcingDialog(o, [l], v), "Click: I asked the suppliers"),
        mine(l.quote != null && l.quote !== "" ? rs(l.quote, l.quoteCur || "INR") + " each" : "", ak && ["sourcing", "rejected", "quoted"].includes(l.bstatus), () => quoteDialog(o, v), l.bstatus === "quoted" ? "Click to change the quote" : "Click to enter the quote"),
        mine([l.purchaseNo, l.arriveAt].filter(Boolean).join(" · "), ak && (l.bstatus === "approved" || (l.bstatus === "purchased" && !l.arrivedAt && !O.isLineDone(l, o, X.S))), () => purchaseDialog(o, [l]), "Click to enter or update the purchase and shipment"),
        h("td", { class: "xc ximg" }, (() => { if (o.closed || l.cancelled) return null; const a = imageAction(X, { oid: o.id, lid: l.id }, l.name || l.number); return btn(a.l, a.k || "ghost", a.f); })())] : null,
      h("td", { class: "xc xact" }, r.first ? orderActs(o, r.stg, v) : null));
  });
  const out = h("div", null, undoBar, h("div", { class: "pwrap xwrap" }, h("table", { class: "ptable xtable" },
    h("thead", null, h("tr", null, th("PO / Order"), th("From"), th("Company"), th("Part number"), th("Part name"), th("Qty", "num"), th("Rec. qty", "num"), th("Brand"), th("Machine model"), th("Status (last update)"), th("Age (days)", "num"), th("Urgent"), v.arjun ? [th("Supplier (only you)"), th("Quote (only you)"), th("Purchase / shipment"), th("Image")] : null, th("Actions"))),
    h("tbody", null, body)),
    h("div", { class: "hint", text: (v.arjun ? "Your columns (supplier, quote, purchase) open your own step when you click them. Part details are filled by " + O.HL() + " and the branches, so they are read-only for you. " : "Click a cell to change it, press Enter to save or Esc to cancel. ") + "Every button on the tile is here too." })));
  keepScroll(out.querySelector(".xwrap"));
  return out;
}
function downloadCsv() {
  const q = (x) => '"' + String(x == null ? "" : x).replace(/"/g, '""') + '"', now = X.now();
  const out = [["PO / Order", "Order code", "Type", "From", "Company", "Customer", "Part number", "Part name", "Qty", "Recommended qty", "Brand", "Machine model", "How it sells", "Status", "Received on", "Age (days)", "Urgent"].map(q).join(",")];
  for (const r of xRows) {
    const { o, l } = r, cu = o.customer || {};
    out.push([o.kind === "po" ? "PO " + o.poNo : "Stock", o.code, o.intent === "inquiry" ? "Inquiry" : "Order", xFrom(o), cu.company || "", cu.name || "", l.number, l.name, l.qty, l.recQty == null ? "" : l.recQty, l.brand || "", l.machine || "", l.sells ? O.SELLS[l.sells] : "",
      O.lastWords(o, X.nameOf, true) || r.prog.label, new Date(O.openedAt(o)).toISOString().slice(0, 10), r.dead ? "" : O.ageDays(O.openedAt(o), now), o.urgent ? "URGENT" : ""].map(q).join(","));
  }
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["\uFEFF" + out.join("\r\n")], { type: "text/csv;charset=utf-8" }));
  a.download = "parts-desk-orders-" + new Date().toISOString().slice(0, 10) + ".csv"; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}

/* ---------- the parts board: every part of every order and inquiry, one row each, filterable ---------- */
function boardUI(v, say) {
  const f = st.bf, low = (x) => String(x == null ? "" : x).toLowerCase(), all = O.boardRows(X.S, X.me);
  const brands = new Map(), branches = new Map();
  for (const r of all) { const k = low(r.brand); if (!brands.has(k)) brands.set(k, { label: r.brand || "(no brand)", n: 0 }); brands.get(k).n++; branches.set(r.branch, (branches.get(r.branch) || 0) + 1); }
  const toks = low(f.q).split(/\s+/).filter(Boolean);
  const hay = (r) => low([r.o.poNo, r.o.code, r.l.number, r.l.name, r.l.machine, r.brand, bname(r.branch), (r.o.customer || {}).name, (r.o.customer || {}).company, r.prog.label].join(" "));
  const rows = all.filter((r) => (f.branch === "all" || r.branch === f.branch) && (f.brand === "all" || low(r.brand) === f.brand) && (f.status === "all" || r.prog.key === f.status)
    && (f.kind === "all" || (f.kind === "inquiries") === (r.o.intent === "inquiry")) && toks.every((t) => hay(r).includes(t)));
  const GK = { branch: (r) => bname(r.branch), brand: (r) => r.brand || "(no brand)", order: (r) => (r.o.kind === "po" ? "PO " + r.o.poNo : "Stock") + " · " + r.o.code, none: () => "" };
  const key = GK[f.group] || GK.none;
  if (f.group !== "none") rows.sort((a, b) => key(a).localeCompare(key(b)));
  const orderCount = new Set(rows.map((r) => r.o.id)).size;
  say(rows.length + (rows.length === 1 ? " part" : " parts") + " in " + orderCount + (orderCount === 1 ? " order or inquiry" : " orders and inquiries") + (rows.length !== all.length ? " (filtered from " + all.length + ")" : "") + ".");
  const sel = (label, opts, cur, set) => h("label", { class: "bsel" }, h("span", { text: label }), h("select", { onchange: (e) => { set(e.target.value); X.render(); } }, opts.map((o2) => { const el = h("option", { value: o2[0], text: o2[1] }); if (o2[0] === cur) el.selected = true; return el; })));
  const controls = h("div", { class: "bfilters" },
    sel("Show", [["all", "Orders and inquiries"], ["orders", "Orders only"], ["inquiries", "Inquiries only"]], f.kind, (x) => { f.kind = x; }),
    sel("Branch", [["all", "All branches (" + all.length + ")"]].concat([...branches.entries()].sort().map(([b, n]) => [b, bname(b) + " (" + n + ")"])), f.branch, (x) => { f.branch = x; }),
    sel("Brand", [["all", "All brands (" + all.length + ")"]].concat([...brands.entries()].sort((a, b) => b[1].n - a[1].n).map(([k, b]) => [k, b.label + " (" + b.n + ")"])), f.brand, (x) => { f.brand = x; }),
    sel("Status", [["all", "Any status"]].concat(O.BOARD_STATUS), f.status, (x) => { f.status = x; }),
    sel("Group by", [["none", "No grouping"], ["branch", "Branch"], ["brand", "Brand"], ["order", "Order / PO"]], f.group, (x) => { f.group = x; }),
    (f.branch !== "all" || f.brand !== "all" || f.status !== "all" || f.kind !== "all" || f.group !== "none") ? btn("Clear filters", "ghost", () => { Object.assign(f, { branch: "all", brand: "all", status: "all", kind: "all", group: "none" }); X.render(); }) : null);
  if (!rows.length) return h("div", null, controls, h("div", { class: "empty", text: all.length ? "No part matches these filters." : "No parts yet." }));
  const th = (t, c) => h("th", { class: c || "", text: t }), tone = { price: "warn", quoted: "info", approved: "warn", bought: "info", arrived: "warn", supply: "info", dispatched: "info", done: "ok" };
  const body = []; let last = null;
  for (const r of rows) {
    if (f.group !== "none") { const g = key(r); if (g !== last) { last = g; body.push(h("tr", { class: "grp" }, h("td", { colspan: v.arjun ? 8 : 7, text: g + " · " + rows.filter((x) => key(x) === g).length }))); } }
    const sup = v.arjun ? (r.l.supplier || (r.l.asked || []).join(", ")) : "";
    body.push(h("tr", { class: "clicky", onclick: () => { focusOrder(r.o); X.render(); } },
      h("td", null, h("div", { text: r.o.kind === "po" ? "PO " + r.o.poNo : "Stock" }), h("div", { class: "sub mono", text: r.o.code }), r.o.intent === "inquiry" ? X.chip("Inquiry", "warn") : null),
      h("td", { text: bname(r.branch) }), h("td", { text: r.brand || "-" }),
      h("td", null, h("b", { text: r.l.name || r.l.number }), r.l.name && r.l.number ? h("div", { class: "sub mono", text: r.l.number }) : null),
      h("td", { class: "num", text: String(r.l.qty) }), h("td", null, X.chip((!r.l.cancelled && O.lastWords(r.o, X.nameOf, true)) || r.prog.label, tone[r.prog.key] || "muted")), h("td", { text: r.prog.who || "" }),
      v.arjun ? h("td", { text: sup || "-" }) : null));
  }
  return h("div", null, controls, h("div", { class: "pwrap" }, h("table", { class: "ptable board" },
    h("thead", null, h("tr", null, th("Order"), th("Branch"), th("Brand"), th("Part"), th("Qty", "num"), th("Status"), th("Waiting on"), v.arjun ? th("Supplier (only you)") : null)), h("tbody", null, body))));
}

/* ---------- the buttons of one order: the tile and the Excel table both use these, so they always offer the same actions ---------- */
function orderActs(o, stg, v) {
  const live = O.liveLines(o), me = X.me, S = X.S, isReq = o.origin === "branch";
  const quoted = live.filter((l) => l.bstatus === "quoted");
  const totalText = (ls) => { const by = {}; for (const l of ls) { const c = l.quoteCur || "INR"; by[c] = (by[c] || 0) + (l.quote || 0) * l.ask; } return Object.keys(by).map((c) => rs(by[c], c)).join(" + "); };
  const acts = [], inq = o.intent === "inquiry", canAct = v.ho || v.arjun || v.br, news = canAct ? lastOther(o, me) : null, un = !!news && isUnseen(o, me, SM);
  const convertBtn = (primary) => btn("Convert to order", primary ? "primary" : "", () => convertDialog(o));

  if (v.ho && isReq) {
    if (!o.accepted && !o.declined && live.length) acts.push(btn(!o.answered ? "Answer the branch" : "Revise the answer", !o.answered ? "primary" : "", () => answerDialog(o)));
    if (inq && live.length && !o.declined) acts.push(convertBtn(o.answered));
    if (o.answered && !o.declined && live.some((l) => l.ask > 0 && !l.link)) acts.push(btn("Ask " + O.SP() + " for the rest", "primary", () => escalateDialog(o)));
    if (live.length && live.every((l) => O.canCancel(l, S))) acts.push(btn(inq ? "Close inquiry" : "Cancel request", "ghost", () => cancelDialog(o, null)));
  } else if (v.ho) {
    if (inq && !o.parent && live.length) acts.push(convertBtn(quoted.length > 0));
    if (quoted.length && !inq) acts.push(btn("Approve quote · " + totalText(quoted), "primary", () => act("ord.approve", { oid: o.id })), btn("Do not accept", "danger", () => rejectDialog(o)));
    if (!o.parent && live.length && live.every((l) => O.canCancel(l, S))) acts.push(btn(inq ? "Close inquiry" : "Cancel order", "ghost", () => cancelDialog(o, null)));
  }
  if (v.br && isReq && o.branch === me.branch) {
    if (inq && live.length) acts.push(convertBtn(o.answered));
    if (o.answered && !o.accepted && !inq && live.some((l) => l.stock + l.ask > 0)) {
      acts.push(btn("Accept price", "primary", () => act("ord.accept", { oid: o.id })));
      if (!o.declined) acts.push(btn("Decline price", "danger", () => declineDialog(o)));
    }
    if (live.length && live.every((l) => O.canCancel(l, S))) acts.push(btn(inq ? "Close inquiry" : "Cancel request", "ghost", () => cancelDialog(o, null)));
  }
  const answers = !!o.removeAsk && ((o.origin === "ho" && v.ho) || (o.origin === "branch" && v.br && o.branch === me.branch));
  if (answers) acts.push(btn("Approve deletion", "danger", () => act("ord.remove_answer", { oid: o.id, answer: "approve" })), btn("Keep order", "", () => keepDialog(o)));
  { const n = (o.chat || []).length, un = X.chatUnreadOrder(o); acts.push(btn(un ? "Chat · " + un + " new" : n ? "Chat (" + n + ")" : "Chat", un ? "primary" : "", () => orderChat(o.id))); }
  if (live.length && !o.parent && (v.mgr || (o.origin === "ho" ? v.ho : v.ho || (v.br && o.branch === me.branch)))) acts.push(btn("Edit", "", () => editOrderDialog(o)));
  if (live.length && !o.parent && stg.kind !== "done") acts.push(btn(o.urgent ? "Remove urgent" : "Mark urgent", o.urgent ? "ghost" : "danger", () => act("ord.urgent", { oid: o.id, on: !o.urgent })));
  if (v.mgr && !o.parent) acts.push(btn("Delete order", "danger", () => removeDialog(o, stg)));
  if (!o.parent && !o.closed && (v.mgr || v.ho || v.arjun || (v.br && o.branch === me.branch))) { // permanent deletion: asked by whoever owns it, approved by Management
    const label = (o.kind === "po" && o.poNo ? "PO " + o.poNo : o.code || "Order") + (inq ? " (enquiry)" : "");
    if (C.delPending(S, "order", o.id)) acts.push(X.h("span", { class: "hint", text: "Deletion requested. Waiting for Management." }));
    else if (v.mgr) acts.push(btn("Delete permanently", "danger", () => X.dialog({ title: "Delete permanently", danger: true, submit: "Delete permanently", intro: label + ". It is removed for good, with its chat and history.", fields: [], onSubmit: async () => { const rid = X.uid(); await X.send("del.request", { rid, kind: "order", ref: o.id }); await X.send("del.answer", { rid, answer: "approve" }); } })));
    else acts.push(btn("Request deletion", "ghost", () => X.dialog({ title: "Request deletion", submit: "Ask Management to delete", intro: label + ". Management approves it; then it is permanently removed.", fields: [{ id: "reason", label: "Why? (optional)", type: "textarea" }], onSubmit: (v2) => X.send("del.request", { rid: X.uid(), kind: "order", ref: o.id, reason: v2.reason }) })));
  }
  if (v.arjun && !isReq && C.regionOf(me.branch) === "south" && !o.fwd && o.origin === "ho" && live.length && stg.kind !== "done") acts.push(btn("Ask the North desk for help", "ghost", () => forwardDialog(o)));
  if (v.arjun && !isReq) {
    const toAsk = live.filter((l) => l.bstatus === "asked"), toQuote = live.filter((l) => l.bstatus === "sourcing" || l.bstatus === "rejected");
    if (toAsk.length) acts.push(btn("I asked the suppliers", "primary", () => sourcingDialog(o, toAsk, v)));
    if (toQuote.length) acts.push(btn("Enter quote", "primary", () => quoteDialog(o, v)));
    else if (quoted.length) acts.push(btn("Change quote", "", () => quoteDialog(o, v)));
    const groups = (ls, key) => { const m = new Map(); for (const l of ls) { const k = key(l); if (!m.has(k)) m.set(k, []); m.get(k).push(l); } return [...m.entries()]; };
    const toBuy = groups(live.filter((l) => l.bstatus === "approved"), (l) => l.supplier || ""), onWay = groups(live.filter((l) => l.bstatus === "purchased" && !l.arrivedAt && !O.isLineDone(l, o, S)), (l) => l.purchaseNo || "");
    for (const [sup, ls] of toBuy) acts.push(btn("Purchase details" + (toBuy.length > 1 ? " · " + (sup || "no supplier") : ""), "primary", () => purchaseDialog(o, ls)));
    for (const [no, ls] of onWay) acts.push(btn("Update shipment" + (onWay.length > 1 ? " · " + no : ""), "", () => purchaseDialog(o, ls)));
    const wayAll = live.filter((l) => l.bstatus === "purchased" && !l.arrivedAt && !O.isLineDone(l, o, S));
    if (wayAll.length) acts.push(btn("Shipment received", toBuy.length ? "" : "primary", () => arrivedDialog(o, wayAll)));
  }
  if (live.length && stg.kind !== "done" && ((v.arjun && !isReq) || (v.ho && (!isReq || o.answered)))) acts.push(btn("Update status", "", () => updateDialog(o)));
  if (un) acts.push(btn("Mark seen", "ghost", () => { markSeen([o], me); X.render(); }));

  const mayClose = v.ho || v.arjun || v.mgr || (v.br && o.branch === me.branch); // every login that works on this order can close it
  if (o.closed) {
    acts.length = 0;
    { const n = (o.chat || []).length, un2 = X.chatUnreadOrder(o); acts.push(btn(un2 ? "Chat · " + un2 + " new" : n ? "Chat (" + n + ")" : "Chat", un2 ? "primary" : "", () => orderChat(o.id))); }
    if (mayClose) acts.push(btn("Reopen", "", () => act("ord.close", { oid: o.id, on: false })));
    if (v.mgr && !o.parent) acts.push(btn("Delete order", "danger", () => removeDialog(o, stg)));
  } else if (mayClose && live.length && stg.kind !== "done" && stg.kind !== "cancelled" && !acts.some((a) => a.textContent === "Close " + (inq ? "inquiry" : "order"))) acts.push(btn("Close " + (inq ? "inquiry" : "order"), "", () => closeDialog(o)));
  return acts;
}

/* ---------- one order ---------- */
function orderCard(o, stg, v) {
  const sum = O.orderSummary(o), cu = o.customer || {}, live = O.liveLines(o), me = X.me, S = X.S, isReq = o.origin === "branch";
  const open = st.open[o.id] !== undefined ? st.open[o.id] : O.needsMe(o, me, S);
  const quoted = live.filter((l) => l.bstatus === "quoted");
  const totalText = (ls) => { const by = {}; for (const l of ls) { const c = l.quoteCur || "INR"; by[c] = (by[c] || 0) + (l.quote || 0) * l.ask; } return Object.keys(by).map((c) => rs(by[c], c)).join(" + "); };
  const title = o.kind === "po" ? "PO " + o.poNo : isReq ? "Stock request" : "Stock order";
  const inq = o.intent === "inquiry", canAct = v.ho || v.arjun || v.br, news = canAct ? lastOther(o, me) : null, un = !!news && isUnseen(o, me, SM);
  const acts = orderActs(o, stg, v);

  const note = isReq && o.answered && o.answerNote ? h("div", { class: "summary", text: O.DLN(o, X.S) + "'s answer: " + o.answerNote }) : null;
  const decl = isReq && o.declined ? h("div", { class: "summary warnhint", text: "The branch declined the price" + (o.declineReason ? ": " + o.declineReason : "") + "." }) : null;
  const upd = o.statusNote && live.length > 1 ? h("div", { class: "summary upd", text: "Latest update · " + X.nameOf(o.statusNote.by, o.statusNote.role) + " · " + X.when(o.statusNote.at) + ": " + o.statusNote.text }) : null;
  const det = h("details", { class: "acc ocard" + (un ? " unseen" : "") + (o.urgent ? " urgent" : ""), open: open ? true : false },
    h("summary", null,
      h("span", { class: "acc-t" }, title, " ", h("span", { class: "mono sub", text: o.code })),
      h("span", { class: "acc-s", text: [cu.name, cu.company].filter(Boolean).join(" · ") + (cu.name || cu.company ? " · " : "") + (o.receivedAt ? "received " : "") + X.dateOnly(O.openedAt(o)) }),
      un ? h("span", { class: "acc-new", text: /^Status update/.test(news.text) ? "Updated status" : (o.log.length === 1 ? "New · " : "Updated · ") + X.nameOf(news.by, news.role) + ": " + news.text }) : null,
      h("span", { class: "ochips" },
        stg.kind !== "done" && stg.kind !== "cancelled" ? ageChip(O.openedAt(o)) : null,
        o.urgent ? X.chip("URGENT", "bad") : null,
        un ? X.chip(o.log.length === 1 ? "New" : "Updated", "warn") : null,
        isReq && !v.br ? X.chip("Request from " + bname(o.branch), "info") : null,
        o.parent ? X.chip("For request " + o.parent.code + " · " + bname(o.parent.branch), "muted") : null,
        inq ? X.chip("Inquiry", "warn") : null, X.chip(o.kind === "po" ? "PO" : "Stock", o.kind === "po" ? "info" : "muted"), X.chip(lastWord(o, stg), stg.tone))),
    h("div", { class: "ocard-b" },
      o.kind === "po" && (cu.name || cu.phone || cu.company || cu.address) ? h("div", { class: "summary", text: "Customer: " + [cu.name, cu.phone, cu.company, cu.address].filter(Boolean).join(" · ") }) : null,
      o.closed ? h("div", { class: "summary", text: "Closed by " + X.nameOf(o.closed.by, "service") + " · " + X.when(o.closed.at) + (o.closed.note ? ": " + o.closed.note : "") }) : null,
      h("div", { class: "summary", text: replyLine(replyIndex(S, X.people).by.get(o.id), X.now(), (id) => X.nameOf(id, "spares")) }),
      o.notes ? h("div", { class: "summary", text: "Notes: " + o.notes }) : null, note, decl, upd,
      o.removeAsk ? h("div", { class: "summary warnhint", text: v.mgr ? "Waiting for " + (o.origin === "ho" ? "" + O.HL() + "" : bname(o.branch)) + " to approve deletion: " + o.removeAsk.reason : "Management wants to delete this order: " + o.removeAsk.reason }) : o.removeKept && v.mgr ? h("div", { class: "summary", text: "Kept by " + (o.origin === "ho" ? "" + O.HL() + "" : bname(o.branch)) + (o.removeKept.note ? ": " + o.removeKept.note : ".") }) : null,
      h("div", { class: "osum" }, h("b", { text: v.br ? sum.branchText : sum.text }), h("span", { class: "sub", text: sum.progress })),
      h("div", { class: "olines" }, o.lines.map((l) => lineRow(o, l, v))),
      acts.length ? h("div", { class: "oacts" }, acts) : null,
      h("details", { class: "ohist" }, h("summary", { text: "History (" + o.log.length + ")" + ((l) => (l ? " · last handled by " + String(X.nameOf(l.by, l.role)).split(" ")[0] : ""))(o.log.slice().reverse().find((e) => e.role === "spares" && e.by !== C.SYSTEM)) }),
        h("div", { class: "ohist-b" }, o.log.map((e) => h("div", { class: "ohist-r" }, h("span", { class: "sub mono", text: X.when(e.at) }), " ", h("span", { text: X.nameOf(e.by, e.role) + ": " + e.text })))))));
  det.addEventListener("toggle", () => { st.open[o.id] = det.open; });
  det.querySelector("summary").addEventListener("click", () => { if (un) { markSeen([o], me); setTimeout(() => X.render(), 0); } }); // opening (or closing) it by hand counts as seen
  return det;
}

function lineRow(o, l, v) {
  const notes = [], f = X.dateOnly, S = X.S, isReq = o.origin === "branch", cm = l.stock + l.ask;
  if (isReq && l.answered && l.price) notes.push(O.DLN(o, S) + "'s price " + rs(l.price, l.priceCur) + " each" + (cm ? " × " + cm + " = " + rs(l.price * cm, l.priceCur) : ""));
  if (!isReq && l.quote && ["quoted", "approved", "purchased", "rejected"].includes(l.bstatus)) notes.push("Quote " + rs(l.quote, l.quoteCur) + " each × " + l.ask + " = " + rs(l.quote * l.ask, l.quoteCur));
  if (!isReq && (l.bstatus === "rejected" || l.bstatus === "declined") && l.rejectReason) notes.push(O.DLN(o, S) + " said: " + l.rejectReason);
  if (!isReq && l.bstatus === "declined") notes.push(O.DLN(o, S) + " did not accept the quote. This part is closed.");
  if (!isReq && l.bstatus === "purchased") notes.push("Purchase no. " + l.purchaseNo + (l.purchaseNote ? " · " + l.purchaseNote : ""));
  if (isReq && !v.br) { const pl = O.linkedLine(S, l); if (pl && pl.bstatus === "purchased") notes.push("Purchase no. " + pl.purchaseNo + (pl.purchaseNote ? " · " + pl.purchaseNote : "")); }
  if (l.update && !l.cancelled && O.liveLines(o).length > 1) notes.push("Update · " + X.when(l.update.at) + ": " + l.update.text);
  if (v.arjun && l.offers && l.offers.length > 1) notes.push("What the suppliers quoted (only you see this): " + l.offers.map((x, i) => (i === l.best ? "✔ " : "") + x.supplier + " " + rs(x.price, x.cur)).join(" · "));
  else if (v.arjun && l.supplier) notes.push("Supplier " + l.supplier + " · supply price " + rs(l.supply, l.supplyCur) + " each (only you see this)");
  if (v.arjun && l.bstatus === "sourcing" && l.asked && l.asked.length) notes.push("Asked: " + l.asked.join(", "));
  const last = v.arjun && !isReq && !l.cancelled && ["asked", "sourcing", "rejected", "quoted"].includes(l.bstatus) ? O.lastPrices(S, l, 2) : [];
  const stockLeft = l.stock - l.suppliedStock, boughtLeft = isReq ? (O.arrivedBought(S, l) ? l.ask - l.suppliedBought : 0) : l.bstatus === "purchased" && l.arrivedAt ? l.ask - l.suppliedBought : 0;
  const btns = [];
  if (v.ho && !o.parent && !l.cancelled && (!isReq || o.accepted) && (stockLeft > 0 || boughtLeft > 0)) btns.push(btn(isReq ? "Mark dispatched" : "Mark supplied", "", () => supplyDialog(o, l, stockLeft, boughtLeft)));
  if (v.ho && !o.parent && O.canCancel(l, S) && o.lines.filter((x) => !x.cancelled).length > 1) btns.push(btn("Cancel part", "ghost", () => cancelDialog(o, l)));
  if (v.br && isReq && !l.cancelled && l.suppliedStock + l.suppliedBought > l.received) btns.push(btn("Mark received", "", () => receiveDialog(o, l)));
  if (((v.arjun && !isReq) || v.ho || v.br) && !l.cancelled && !o.closed) { const a = imageAction(X, { oid: o.id, lid: l.id }, l.name || l.number); btns.push(btn(a.l, a.k, a.f)); } // ask the Image desk for a photo of this part
  const asked = (isReq ? "× " + l.qty + " requested" : "× " + l.qty + (l.stock && l.ask ? " (" + l.stock + " " + O.HL() + " stock + " + l.ask + " " + O.SP() + ")" : "")) + (l.brand ? " · " + l.brand : "") + (l.recQty ? " · recommended " + l.recQty : "") + (l.sells ? " · " + O.SELLS[l.sells] : "");
  return h("div", { class: "oln" + (l.cancelled ? " gone" : "") },
    h("div", null, h("b", { text: l.name || l.number }), l.name && l.number ? h("span", { class: "mono sub", text: "  " + l.number }) : null,
      h("div", { class: "sub", text: asked + (l.machine ? " · " + l.machine : "") })),
    h("div", null, h("div", { class: "chips" }, ((cs) => { const w = !l.cancelled && cs.length ? O.lastWords(o, X.nameOf, true) : ""; return w ? [{ text: w, tone: cs[0].tone }].concat(cs.slice(1)) : cs; })(O.lineChips(l, f, o, S, v.br ? "branch" : "ho")).map((c) => X.chip(c.text, c.tone))),
      notes.map((t) => h("div", { class: "sub", text: t })),
      last.length ? h("div", { class: "sub" }, "Last prices: ", last.map((r) => h("span", { class: "lastp", text: r.supplier + " " + rs(r.price, r.cur) + " (qty " + r.qty + ", " + f(r.at) + ")  " }))) : null),
    btns.length ? h("div", { class: "btns" }, btns) : null);
}

/* ---------- Supplier master (Arjun): who supplies which part, at what price, quoted when ---------- */
// A price never expires: it stands until the supplier says it changed. Same price again changes nothing; a new price is added with its date and the old one stays in the history.
function mapTable(rows, withRegion) {
  if (!rows.length) return h("div", { class: "empty", text: st.pq ? "Nothing matches your search." : "No prices yet." });
  const shown = rows.slice(0, 300), th = (t, c) => h("th", { class: c || "", text: t });
  return h("div", { class: "pwrap" },
    h("table", { class: "ptable" },
      h("thead", null, h("tr", null, withRegion ? th("Desk") : null, th("Supplier"), th("Part number"), th("Part name"), th("Price each", "num"), th("Quoted on"), th("Before"), X.me.role === "spares" || X.me.role === "manager" ? th("") : null)),
      h("tbody", null, shown.map((r) => h("tr", null,
        withRegion ? h("td", { text: (r.region || "north") === "south" ? "South" : "North" }) : null, h("td", { text: r.supplier }), h("td", { class: "mono", text: r.number || "-" }), h("td", { text: r.name || "-" }),
        h("td", { class: "num" }, rs(r.price, r.cur)), h("td", { text: X.dateOnly(r.at) }),
        h("td", null, r.prev ? h("div", null, X.chip("Changed", "warn"), h("div", { class: "sub", text: "was " + rs(r.prev.price, r.prev.cur) + " (" + X.dateOnly(r.prev.at) + ")" })) : h("span", { class: "sub", text: "no change yet" }),
          r.history.length > 2 ? h("details", { class: "ohist" }, h("summary", { text: "All " + r.history.length + " prices" }), h("div", { class: "ohist-b" }, r.history.map((x) => h("div", { text: rs(x.price, x.cur) + " · " + X.dateOnly(x.at) })))) : null), X.me.role === "spares" ? h("td", null, r.src === "manual" && !C.delPending(X.S, "price", r.key) ? btn("Delete", "ghost", () => X.dialog({ title: "Request deletion", submit: "Ask Management to delete", intro: "Price: " + r.supplier + " · " + (r.number || r.name) + ". Management approves it; then it is permanently removed.", fields: [{ id: "reason", label: "Why? (optional)", type: "textarea" }], onSubmit: (v2) => X.send("del.request", { rid: X.uid(), kind: "price", ref: r.key, reason: v2.reason }) })) : r.src === "manual" ? h("span", { class: "sub", text: "Deletion requested" }) : null) : X.me.role === "manager" ? h("td", null, btn("Delete permanently", "danger", () => X.dialog({ title: "Delete this price permanently", danger: true, submit: "Delete permanently", intro: "Price: " + r.supplier + " · " + (r.number || r.name) + " · " + rs(r.price, r.cur) + ". It is removed from the price list for good, wherever it came from, and does not come back.", fields: [], onSubmit: () => X.send("pl.remove", { key: r.key }) }))) : null)))),
    rows.length > shown.length ? h("div", { class: "sub", text: "Showing the newest " + shown.length + " of " + rows.length + ". Search to narrow it down." }) : null);
}
/** Management's price list: North, South or both merged. Management can delete a price for good. */
export function renderPriceList(ctx, region) {
  X = ctx; h = ctx.h;
  const keep = (r) => region === "all" || (r.region || "north") === region;
  const S2 = Object.assign({}, X.S, { prices: (X.S.prices || []).filter(keep) });
  const count = h("div", { class: "sub" }), host = h("div", { class: "olist" });
  const paint = () => { const rows = O.searchMap(S2, st.pq); count.textContent = rows.length + (rows.length === 1 ? " supplier price" : " supplier prices") + (st.pq ? " match" : "") + (region === "all" ? " (North and South together)." : region === "south" ? " (South desk)." : " (North desk)."); host.textContent = ""; host.append(mapTable(rows, region === "all")); };
  const search = h("input", { type: "search", id: "oq", placeholder: "Search part number, part name or supplier", value: st.pq, oninput: (e) => { st.pq = e.target.value; paint(); } });
  paint();
  return h("section", { class: "ordersec" }, h("div", { class: "searchbar" }, search), count, host);
}
// What Arjun still has to do with suppliers, one line per part: raise a claim, wait for the answer, receive its part, or enter what he paid.
function supplierWork() {
  const rows = [];
  for (const p of C.allParts(X.S)) {
    if (["cancelled", "returned"].includes(p.status) || p.replacesPartId || p.own) continue;
    const a = p.assess, cl = p.claim, st = cl && cl.state, tk = X.S.tickets[p.ticketId] || {};
    let next = "";
    if (a && !a.billable) {
      if (a.source === "supplier" && p.status === "not_in_stock") next = !cl ? "Raise it with the supplier" : st === "raised" ? "Waiting for the supplier's answer" : st === "agreed" ? "Supplier agrees: waiting for the part" : st === "refused" ? "Supplier refused: buy it, free of charge" : "";
      else if (a.source !== "supplier" && !(st === "received" || st === "absorbed")) next = !cl ? "Raise the claim: the supplier owes us a part" : st === "raised" ? "Waiting for the supplier's answer" : st === "agreed" ? "Supplier agrees: waiting for its part" : "Supplier refused: enter what we paid";
    } else if (!a && ["in_stock", "not_in_stock", "on_order"].includes(p.status)) next = "Answered under the old steps: check it again";
    if (next) rows.push({ p, tk, next, sup: cl ? cl.supplier : p.sup ? p.sup.name : "", at: cl ? cl.at : p.respondedAt || p.requestedAt });
  }
  return rows.sort((x, y) => x.at - y.at);
}
export function renderSupplierMaster(ctx) {
  X = ctx; h = ctx.h;
  const v = who();
  if (!v.arjun) return h("div", { class: "empty", text: "Only " + O.SP() + " sees supplier prices." });
  const work = supplierWork(), th0 = (t) => h("th", { text: t });
  const workBox = h("section", { class: "ordersec" },
    h("div", { class: "sec-h" }, h("div", null, h("h2", { text: "Waiting on suppliers" }), h("div", { class: "sub", text: work.length ? work.length + (work.length === 1 ? " part" : " parts") : "Nothing is waiting on a supplier." }))),
    work.length ? h("div", { class: "pwrap" }, h("table", { class: "ptable" },
      h("thead", null, h("tr", null, th0("Claim"), th0("Branch"), th0("Part"), th0("Supplier"), th0("What is next"), th0("Since"))),
      h("tbody", null, work.map(({ p, tk, next, sup, at }) => h("tr", { class: "clicky", onclick: () => X.openTicket(p.ticketId) },
        h("td", { class: "mono", text: p.ticketId }), h("td", { text: C.branchName(tk.branch) || "" }), h("td", { text: (p.number ? p.number + " " : "") + p.name + (p.qty > 1 ? " × " + p.qty : "") }),
        h("td", { text: sup || "-" }), h("td", { text: next }), h("td", { text: X.dateOnly(at) })))))) : null);
  const count = h("div", { class: "sub" }), host = h("div", { class: "olist" });
  const paint = () => { const rows = O.searchMap(X.S, st.pq); count.textContent = rows.length + (rows.length === 1 ? " supplier price" : " supplier prices") + (st.pq ? " match" : "") + ". Only you see this."; host.textContent = ""; host.append(mapTable(rows)); };
  const search = h("input", { type: "search", id: "oq", placeholder: "Search part number, part name or supplier", value: st.pq, oninput: (e) => { st.pq = e.target.value; paint(); } });
  paint();
  return h("div", null, workBox, h("section", { class: "ordersec" },
    h("div", { class: "sec-h" }, h("div", null, h("h2", { text: "Supplier prices" }), count,
      h("div", { class: "sub", text: "A price stands until the supplier changes it; old prices stay in the history." })),
      h("div", { class: "bar" }, search, btn("Add a price", "primary", () => addPriceDialog(v)))), host));
}

/* ---------- dialogs ---------- */
// mode "ho": Delhi raises an order for Arjun (and says how many come from its own stock). mode "branch": a branch asks Delhi.
const sellsSelect = (val) => { const s = h("select", { id: "o_" + rid() }, [h("option", { value: "", text: "Choose" })].concat(Object.keys(O.SELLS).map((k) => h("option", { value: k, text: O.SELLS[k] })))); s.value = val || ""; return s; };
function newOrderDialog(v, mode, intent) {
  const draftKey = "order:" + mode + ":" + (intent === "inquiry" ? "inquiry" : "order");
  if (X.showDraft(draftKey)) return;
  const inq = intent === "inquiry";
  const sug = v.sug, err = h("div", { class: "err", role: "alert" }), rows = [], br = mode === "branch";
  let close;
  const nameFor = {}; // a part number seen before fills in its name
  O.orderList(X.S).forEach((o) => o.lines.forEach((l) => { if (l.number && l.name) nameFor[O.normNum(l.number)] = l.name; }));
  (X.S.prices || []).forEach((r) => { if (r.number && r.name && !nameFor[O.normNum(r.number)]) nameFor[O.normNum(r.number)] = r.name; });

  const kind = h("select", { id: "o_" + rid() }, [h("option", { value: "po", text: "PO (a customer's purchase order)" }), h("option", { value: "stock", text: br ? "Stock (for our own shelves)" : "Stock (refill " + O.HL() + "'s shelves)" })]);
  const forSel = h("select", { id: "o_" + rid() }, [X.me.branch].concat(C.downstream(C.hubBr(X.me))).map((b) => h("option", { value: b, text: b === X.me.branch ? bname(b) + " (head office)" : bname(b) }))); forSel.value = X.me.branch; // Delhi says which branch this order is for
  const todayStr = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const rcv = inp("date", "", { max: todayStr }), rcvF = fld(inq ? "Enquiry received on" : "PO received on", rcv, { req: true, hint: "The day it reached you, not the day you enter it. Ageing counts from this date." });
  const poNo = inp("text", "e.g. KA-2026-0417"), poHint = h("div", { class: "hint" }), poF = fld("PO number", poNo, { req: true });
  poF.append(poHint);
  poNo.addEventListener("input", () => {
    const k = poNo.value.trim().toLowerCase(), dup = k && O.visibleOrders(X.S, X.me).find((o) => o.kind === "po" && o.poNo.toLowerCase() === k);
    poHint.textContent = dup ? "There is already an order for this PO (" + dup.code + "). That is fine for a follow-up." : ""; poHint.className = "hint" + (dup ? " warnhint" : "");
  });
  const cName = inp("text", "Customer name"), cPhone = inp("tel", "Phone (optional)"), cCompany = inp("text", "Company (optional)"), cAddr = h("textarea", { id: "o_" + rid(), rows: 2, placeholder: "Address (optional)" });
  const cmLists = attachCompanyFill(X.S, { name: cName, company: cCompany, phone: cPhone, address: cAddr });
  const cSub = h("span", { class: "acc-s", text: "Name, phone, company and address" });
  const refreshCust = () => { cSub.textContent = [cName.value.trim(), cCompany.value.trim()].filter(Boolean).join(" · ") || "Name, phone, company and address"; };
  [cName, cCompany].forEach((el) => el.addEventListener("input", refreshCust));
  const secC = h("details", { class: "acc", open: false }, h("summary", null, h("span", { class: "acc-t", text: "Customer details" }), cSub),
    h("div", { class: "acc-b" }, [fld("Customer name", cName, { req: true }), fld("Phone", cPhone), fld("Company", cCompany), fld("Address", cAddr, { cls: "span2" }), ...cmLists]));
  const refreshKind = () => { const po = kind.value === "po"; poF.hidden = !po; secC.hidden = !po; rcvF.hidden = !(po || inq); };
  kind.addEventListener("change", refreshKind);
  const urgent = h("input", { type: "checkbox", id: "o_" + rid() });
  const notes = h("textarea", { id: "o_" + rid(), rows: 2, placeholder: br ? "Anything " + O.HL() + " should know (optional)" : "Anything " + O.SP() + " should know (optional)" });

  const totals = h("div", { class: "totals" }), list = h("div", { style: "display:grid;gap:10px" });
  function updateTotals() {
    let parts = 0, stock = 0;
    for (const r of rows) {
      if (!r.no.value.trim() && !r.nm.value.trim()) continue;
      const q = parseInt(r.q.value, 10) || 0, s = br ? 0 : Math.max(0, parseInt(r.s.value, 10) || 0);
      parts += q; stock += Math.min(s, q);
    }
    totals.textContent = pieces(parts) + (br ? " requested" : (stock ? " · " + stock + " from " + O.HL() + " stock" : "") + " · " + (parts - stock) + " requested from " + O.SP());
  }
  const pieces = (n) => n + (n === 1 ? " part" : " parts");
  function addRow() {
    const prev = rows[rows.length - 1];
    const no = combo("e.g. CMP-77", sug.numbers), nm = combo("e.g. Compressor", sug.names), q = inp("number", "", { min: "1", value: "1" }), s = inp("number", "", { min: "0", value: "0" });
    const mc = combo("e.g. Benky BK-200 (optional)", sug.machines, { value: prev ? prev.mc.value : "" }); // the machine carries down, so it is typed once
    const bd = inp("text", "e.g. Benky", { value: prev ? prev.bd.value : "" }), rq = inp("number", "Your number", { min: "1" }), sl = sellsSelect(), r = { no, nm, q, s, mc, bd, rq, sl }; // brand: plain text, carries down like the machine
    no.addEventListener("input", () => { const n = nameFor[O.normNum(no.value)]; if (n && !nm.value.trim()) nm.value = n; });
    [no, nm, q, s].forEach((el) => el.addEventListener("input", updateTotals));
    const row = h("div", { class: "oline" + (br ? " nostock" : "") }, fld("Part number", no, { cls: "pn" }), fld("Part name", nm, { cls: "nm" }), fld("Qty", q, { cls: "qy" }), br ? null : fld("From " + O.HL() + " stock", s, { cls: "stk" }), fld("Machine (optional)", mc, { cls: "mc" }), fld("Brand", bd, { cls: "bd", req: true }), fld("Recommended qty", rq, { cls: "rq", req: true }), fld("How it sells", sl, { cls: "sl", req: true }),
      h("button", { type: "button", class: "btn ghost", text: "Remove", onclick: () => { if (rows.length > 1) { rows.splice(rows.indexOf(r), 1); row.remove(); updateTotals(); } } }));
    rows.push(r); list.append(row); updateTotals();
  }
  addRow();

  const submit = h("button", { type: "submit", class: "btn primary", text: br ? (inq ? "Send inquiry to " + O.HL() + "" : "Send to " + O.HL() + "") : (inq ? "Send inquiry to " + O.SP() : "Send to " + O.SP()) });
  const form = h("form", { class: "modal wide oform", novalidate: true, onsubmit: async (e) => {
    e.preventDefault(); err.textContent = "";
    const fail = (m, el, sec) => { err.textContent = m; if (sec) sec.open = true; if (el) el.focus(); };
    const po = kind.value === "po";
    if (po && !poNo.value.trim()) return fail("Enter the PO number.", poNo);
    const needRcv = po || inq;
    if (needRcv && !rcv.value) return fail("Enter the date you received the " + (inq ? "enquiry" : "PO") + ".", rcv);
    if (needRcv && rcv.value > todayStr) return fail("The date received cannot be in the future.", rcv);
    if (po && !cName.value.trim()) return fail("Enter the customer name.", cName, secC);
    const lines = [];
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i], no = r.no.value.trim(), nm = r.nm.value.trim(), at = "Part " + (i + 1) + ": ";
      if (!no && !nm && rows.length > 1) continue; // an empty row is ignored
      if (!no && !nm) return fail(at + "enter a part number or a part name.", r.no);
      const q = Number(r.q.value), s = br || r.s.value.trim() === "" ? 0 : Number(r.s.value);
      if (!Number.isInteger(q) || q < 1) return fail(at + "enter a quantity of 1 or more.", r.q);
      if (!Number.isInteger(s) || s < 0 || s > q) return fail(at + "" + O.HL() + " stock must be between 0 and the quantity.", r.s);
      if (!r.bd.value.trim()) return fail(at + "enter the brand.", r.bd);
      const rec = Number(r.rq.value);
      if (!Number.isInteger(rec) || rec < 1) return fail(at + "enter the recommended quantity (1 or more).", r.rq);
      if (!r.sl.value) return fail(at + "choose how well it sells.", r.sl);
      lines.push(br ? { lid: X.uid(), number: no, name: nm, qty: q, machine: r.mc.value.trim(), brand: r.bd.value.trim(), recQty: rec, sells: r.sl.value } : { lid: X.uid(), number: no, name: nm, qty: q, stock: s, machine: r.mc.value.trim(), brand: r.bd.value.trim(), recQty: rec, sells: r.sl.value });
    }
    if (!lines.length) return fail("Add at least one part.");
    if (!br && !lines.some((l) => l.qty > l.stock)) return fail("All of this is in " + O.HL() + " stock, so there is nothing to ask " + O.SP() + ".");
    const oid = X.uid();
    submit.disabled = true;
    try {
      await X.send("ord.create", { oid, intent: inq ? "inquiry" : "order", forBranch: br ? undefined : forSel.value, kind: kind.value, poNo: po ? poNo.value.trim() : "", notes: notes.value.trim(), urgent: urgent.checked || undefined, receivedAt: needRcv ? X.dayMs(rcv.value) : undefined,
        customer: po ? { name: cName.value.trim(), phone: cPhone.value.trim(), company: cCompany.value.trim(), address: cAddr.value.trim() } : {}, lines });
      st.open[oid] = true; st.filter = "open"; close(); X.render();
    } catch (x) { err.textContent = x.message; submit.disabled = false; }
  } },
    h("h2", { text: inq ? (br ? "New inquiry to " + O.HL() + "" : "New inquiry for " + O.SP()) : br ? "New order request to " + O.HL() + "" : "New order for " + O.SP() }),
    inq ? h("div", { class: "banner info", text: "Inquiry: price only. Nothing is bought until it is converted to an order." }) : null,
    h("p", { class: "intro", text: br ? "Enter only the quantity you are short of." : O.SP() + " is asked only for what " + O.HL() + " stock does not cover." }),
    h("div", { class: "toprow" }, fld("Type", kind, { req: true }), poF, rcvF, br ? null : fld("For which branch", forSel)),
    secC,
    h("div", { class: "mhead" }, h("h3", { class: "acc-h3", text: "Parts" }), totals),
    list,
    h("div", null, btn("+ Add part", "", addRow)),
    fld("Notes (optional)", notes),
    h("label", { class: "urgent-pick", for: urgent.id }, urgent, h("span", { text: " Mark as URGENT" })),
    err,
    h("div", { class: "modal-f" }, h("button", { type: "button", class: "btn ghost", title: "Throw away everything you filled in", text: "Clear", onclick: () => { if (window.confirm("Clear everything you filled in?")) close(); } }), submit));
  close = X.openModal(form, draftKey);
  refreshKind();
}

// Delhi answers a branch's request: per part, how many it has in stock now, whether to ask Arjun for the rest, and the price each.
function answerDialog(o) {
  const L = O.liveLines(o), err = h("div", { class: "err", role: "alert" }), rows = [];
  let close;
  const body = L.map((l) => {
    const linked = !!l.link, locked = linked && O.readyBought(X.S, l);
    const av = inp("number", "", { min: "0", value: String(o.answered ? l.stock : 0) }), price = inp("number", "e.g. 8500", { min: "0", step: "0.01", value: l.price ? String(l.price) : "" });
    const ask = h("input", { id: "o_" + rid(), type: "checkbox" });
    if (o.answered ? l.ask > 0 : true) ask.checked = true;
    if (locked) ask.disabled = true;
    const hint = h("div", { class: "hint" });
    const r = { l, av, price, ask, hint };
    const rest = () => Math.max(0, l.qty - (parseInt(av.value, 10) || 0));
    const upd = () => {
      const a = Math.min(l.qty, Math.max(0, parseInt(av.value, 10) || 0)), later = ask.checked ? (linked ? l.ask : l.qty - a) : 0;
      hint.textContent = a + " from " + O.HL() + " stock now" + (later ? " · " + later + " coming later (" + O.SP() + ")" : "") + (l.qty - a - later ? " · " + (l.qty - a - later) + " not available" : "");
    };
    [av, ask].forEach((el) => el.addEventListener("input", upd)); ask.addEventListener("change", upd);
    rows.push(r); upd();
    return h("div", { class: "qrow arow" },
      h("div", null, h("b", { text: l.name || l.number }), l.name && l.number ? h("span", { class: "mono sub", text: "  " + l.number }) : null, h("div", { class: "sub", text: "× " + l.qty + " requested" + (l.machine ? " · " + l.machine : "") }),
        linked ? h("div", { class: "hint", text: locked ? O.SP() + " has already purchased this: it stays." : "Already asked of " + O.SP() + ". Untick to withdraw it." }) : null),
      fld("In " + O.HL() + " stock now", av), fld("Price each", price, { req: true }),
      h("div", { class: "field check" }, ask, h("label", { for: ask.id, text: "Ask " + O.SP() + " for the rest" })), hint);
  });
  const curSel = h("select", { id: "o_" + rid() }, O.QUOTE_CURRENCIES.map((c) => h("option", { value: c, text: c + " (" + O.fmtMoney(0, c).replace(/0$/, "") + ")" }))); curSel.value = (O.liveLines(o).find((l) => l.priceCur) || {}).priceCur || "INR";
  const note = h("textarea", { id: "o_" + rid(), rows: 2, placeholder: "e.g. Dispatch Monday by Blue Dart", value: o.answerNote || "" }); note.value = o.answerNote || "";
  const submit = h("button", { type: "submit", class: "btn primary", text: "Send answer" });
  const form = h("form", { class: "modal wide oform", novalidate: true, onsubmit: async (e) => {
    e.preventDefault(); err.textContent = "";
    const lines = [];
    for (const r of rows) {
      const a = r.av.value.trim() === "" ? 0 : Number(r.av.value), nm = r.l.name || r.l.number;
      if (!Number.isInteger(a) || a < 0 || a > r.l.qty) { err.textContent = nm + ": in stock now must be between 0 and " + r.l.qty + "."; r.av.focus(); return; }
      const later = r.ask.checked ? (r.l.link ? r.l.ask : r.l.qty - a) : 0, p = r.price.value.trim() === "" ? 0 : Number(r.price.value);
      if (a + later > 0 && !(p > 0)) { err.textContent = nm + ": enter the price each."; r.price.focus(); return; }
      lines.push({ lid: r.l.id, avail: a, later, price: p > 0 ? p : 0 });
    }
    submit.disabled = true;
    try {
      await X.send("ord.answer", { oid: o.id, note: note.value.trim(), cur: curSel.value, lines });
      const cur = X.S.orders[o.id], esc = lines.filter((x) => x.later > 0 && !(cur && cur.lines.find((l) => l.id === x.lid).link));
      if (esc.length) await X.send("ord.escalate", { rid: o.id, oid: X.uid(), lines: esc.map((x) => ({ rl: x.lid, lid: X.uid() })) });
      close();
    } catch (x) { err.textContent = x.message; submit.disabled = false; }
  } },
    h("h2", { text: "Answer · " + (o.kind === "po" ? "PO " + o.poNo : "stock request") + " from " + bname(o.branch) }),
    h("p", { class: "intro", text: "Ticked parts are asked of " + O.SP() + "; the branch only sees \"coming later\"." }),
    body, fld("The prices above are in", curSel), fld("Dispatch details for the branch (optional)", note), err,
    h("div", { class: "modal-f" }, h("button", { type: "button", class: "btn ghost", text: "Cancel", onclick: () => close() }), submit));
  close = X.openModal(form);
}

function escalateDialog(o) {
  const L = O.liveLines(o).filter((l) => l.ask > 0 && !l.link);
  X.dialog({ title: "Ask " + O.SP() + " for the rest", submit: "Ask " + O.SP(), fields: [],
    intro: O.SP() + " is asked for: " + L.map((l) => (l.name || l.number) + " × " + l.ask).join(", ") + ".",
    onSubmit: () => X.send("ord.escalate", { rid: o.id, oid: X.uid(), lines: L.map((l) => ({ rl: l.id, lid: X.uid() })) }) });
}

function declineDialog(o) {
  X.dialog({ title: "Decline " + O.HL() + "'s price", submit: "Decline", danger: true, intro: "This closes the request.",
    fields: [{ id: "reason", label: "Why? (optional)", type: "textarea", placeholder: "e.g. too high, the customer wants it cheaper" }],
    onSubmit: (f) => X.send("ord.decline", { oid: o.id, reason: f.reason }) });
}

function convertDialog(o) {
  const req = o.origin === "branch";
  X.dialog({ title: "Convert to order", submit: "Yes, the customer agreed", intro: "Everything entered stays. " + (req ? "" + O.HL() + "'s price counts as accepted; anything asked of " + O.SP() + " goes ahead." : "The quote counts as approved; " + O.SP() + " buys the parts."), fields: [],
    onSubmit: () => X.send("ord.convert", { oid: o.id }) });
}

function receiveDialog(o, l) {
  const open = l.suppliedStock + l.suppliedBought - l.received;
  X.dialog({ title: "Mark received", submit: "Save", intro: (l.name || l.number) + " · " + open + " sent and not yet marked received",
    fields: [{ id: "qty", label: "How many did you receive?", type: "number", min: 1, required: true, value: String(open) }],
    onSubmit: (f) => X.send("ord.receive", { oid: o.id, lid: l.id, qty: Number(f.qty) }) });
}

// One supplier row: pick or type the supplier, the price, its currency and a note (lead time ...). Used when asking and when quoting.
const SUP_PH = "Pick a supplier or type a new one";
function curSelect(val) {
  const sel = h("select", { id: "o_" + rid() }, O.QUOTE_CURRENCIES.map((c) => h("option", { value: c, text: c + " (" + O.fmtMoney(0, c).replace(/0$/, "") + ")" }))); sel.value = val || "INR"; return sel;
}

// Quote. For each part Arjun enters what every supplier he asked quoted (as many as he likes, each in its own currency), marks the best one, and types
// the quote Delhi will see (INR or USD). Nothing is converted for him. Every supplier price goes into his price list; Delhi only ever sees the quote.
function quoteDialog(o, v) {
  const L = O.liveLines(o).filter((l) => ["sourcing", "quoted", "rejected"].includes(l.bstatus)), err = h("div", { class: "err", role: "alert" }), blocks = [];
  let close;
  const body = L.map((l) => {
    const B = { l, rows: [], quoteDirty: !!l.quote }, list = h("div", { class: "offers" }), tot = h("div", { class: "hint" }), low = h("div", { class: "hint" });
    const quote = inp("number", "e.g. 4600", { min: "0", step: "0.01", value: l.quote ? String(l.quote) : "" }), quoteCur = curSelect(l.quoteCur);
    const grp = "best_" + rid();
    const best = () => B.rows.find((r) => r.radio.checked) || B.rows[0];
    const upd = () => {
      const q = Number(quote.value); tot.textContent = q > 0 ? "" + O.HL() + " sees " + rs(q, quoteCur.value) + " each × " + l.ask + " = " + rs(q * l.ask, quoteCur.value) : "";
      const by = {}; for (const r of B.rows) { const p = Number(r.price.value), c = O.curCode(r.cur.value); if (p > 0 && r.sup.value.trim() && (!by[c] || p < by[c].p)) by[c] = { p, s: r.sup.value.trim() }; }
      const cs = Object.keys(by); low.textContent = B.rows.filter((r) => Number(r.price.value) > 0).length > 1 ? "Lowest: " + cs.map((c) => by[c].s + " " + rs(by[c].p, c)).join(" · ") + (cs.length > 1 ? " (different currencies: compare yourself)" : "") : "";
    };
    const recopy = () => { const r = best(); if (!B.quoteDirty && r) quote.value = O.curCode(r.cur.value) === quoteCur.value ? r.price.value : ""; upd(); }; // the quote starts equal to the best price only when both are in the same currency
    const addRow = (x, isBest) => {
      const sup = combo(SUP_PH, v.sug.suppliers, { value: x.supplier || "" }), price = inp("number", "Price each", { min: "0", step: "0.01", value: x.price ? String(x.price) : "" }),
        cur = combo("INR, USD, RMB...", O.CURRENCIES, { value: x.cur || "INR" }), note = inp("text", "Note (lead time...)", { value: x.note || "" }),
        radio = h("input", { type: "radio", name: grp, id: "o_" + rid() }), row = { sup, price, cur, note, radio };
      if (isBest) radio.checked = true;
      radio.addEventListener("change", recopy); price.addEventListener("input", recopy); cur.addEventListener("input", recopy); sup.addEventListener("input", upd);
      const rm = h("button", { type: "button", class: "btn ghost", title: "Remove this supplier", text: "×", onclick: () => { if (B.rows.length < 2) return; B.rows.splice(B.rows.indexOf(row), 1); el.remove(); if (!B.rows.some((r) => r.radio.checked)) B.rows[0].radio.checked = true; recopy(); } });
      const el = h("div", { class: "offer" }, h("label", { class: "best", for: radio.id }, radio, " best"), sup, sup._dl, price, cur, cur._dl, note, rm);
      B.rows.push(row); list.append(el);
    };
    const start = l.offers && l.offers.length ? l.offers.map((x, i) => [x, i === l.best]) : (l.asked || []).length ? l.asked.map((n, i) => [{ supplier: n }, i === 0]) : l.supplier && l.supply ? [[{ supplier: l.supplier, price: l.supply, cur: l.supplyCur }, true]] : [[{}, true]];
    start.forEach(([x, bst]) => addRow(x, bst));
    quote.addEventListener("input", () => { B.quoteDirty = true; upd(); }); quoteCur.addEventListener("change", recopy);
    blocks.push(Object.assign(B, { quote, quoteCur, addRow, best }));
    upd();
    const last = O.lastPrices(X.S, l, 3);
    return h("div", { class: "qrow qoffers" },
      h("div", null, h("b", { text: l.name || l.number }), l.name && l.number ? h("span", { class: "mono sub", text: "  " + l.number }) : null,
        h("div", { class: "sub", text: "× " + l.ask + " to buy" + (l.machine ? " · " + l.machine : "") }),
        l.bstatus === "rejected" ? h("div", { class: "hint warnhint", text: O.DLN(o, X.S) + " rejected the last quote" + (l.rejectReason ? ": " + l.rejectReason : "") }) : null,
        last.length ? h("div", { class: "hint" }, "Earlier prices: ", last.map((p) => h("button", { type: "button", class: "btn ghost lastbtn", text: p.supplier + " " + rs(p.price, p.cur) + " · " + X.dateOnly(p.at), onclick: () => { addRow({ supplier: p.supplier, price: p.price, cur: p.cur }, false); recopy(); } }))) : null),
      h("div", { class: "offers-h" }, "What each supplier quoted (only you see this). Mark the best one."), list,
      h("div", { class: "offers-f" }, h("button", { type: "button", class: "btn ghost", text: "+ Add supplier", onclick: () => { addRow({}, false); } }), low),
      fld("Your quote price each (" + O.HL() + " sees this)", quote, { req: true }), fld("Quote currency", quoteCur), tot);
  });
  const submit = h("button", { type: "submit", class: "btn primary", text: "Send quote to " + O.HL() + "" });
  const form = h("form", { class: "modal wide oform", novalidate: true, onsubmit: async (e) => {
    e.preventDefault(); err.textContent = "";
    const quotes = [];
    for (const B of blocks) {
      const nm = B.l.name || B.l.number, q = B.quote.value.trim(), best = B.best();
      for (const r of B.rows) { if (!r.sup.value.trim() && Number(r.price.value) > 0) { err.textContent = nm + ": a price needs its supplier."; r.sup.focus(); return; } }
      const priced = B.rows.filter((r) => r.sup.value.trim() && Number(r.price.value) > 0);
      if (!priced.length && !q) continue; // a part left blank is not quoted yet
      if (!priced.length) { err.textContent = nm + ": enter at least one supplier's price."; B.rows[0].price.focus(); return; }
      if (!priced.includes(best)) { err.textContent = nm + ": mark one of the suppliers that gave a price as the best."; return; }
      if (!(Number(q) > 0)) { err.textContent = nm + ": enter your quote price."; B.quote.focus(); return; }
      const offers = priced.map((r) => ({ supplier: r.sup.value.trim(), price: Number(r.price.value), cur: r.cur.value.trim() || "INR", note: r.note.value.trim() }));
      quotes.push({ lid: B.l.id, offers, best: priced.indexOf(best), quote: Number(q), quoteCur: B.quoteCur.value });
    }
    if (!quotes.length) { err.textContent = "Enter a price for at least one part."; return; }
    submit.disabled = true;
    try { await X.send("ord.quote", { oid: o.id, quotes }); close(); } catch (x) { err.textContent = x.message; submit.disabled = false; }
  } },
    h("h2", { text: "Quote · " + (o.kind === "po" ? "PO " + o.poNo : "Stock order") }),
    h("p", { class: "intro", text: "Nothing is converted. " + O.HL() + " only sees your quote." }),
    body, err,
    h("div", { class: "modal-f" }, h("button", { type: "button", class: "btn ghost", text: "Cancel", onclick: () => close() }), submit));
  close = X.openModal(form);
}

// Step 1: Arjun asked one or several suppliers. The quote can be sent only after this.
function sourcingDialog(o, L, v) {
  const err = h("div", { class: "err", role: "alert" }), rows = [], list = h("div", { class: "offers" });
  let close;
  const known = [...new Set(L.flatMap((l) => l.asked || []))];
  const addRow = (val) => {
    const sup = combo(SUP_PH, v.sug.suppliers, { value: val || "" });
    const rm = h("button", { type: "button", class: "btn ghost", title: "Remove", text: "×", onclick: () => { if (rows.length < 2) return; rows.splice(rows.indexOf(sup), 1); el.remove(); } });
    const el = h("div", { class: "offer one" }, sup, sup._dl, rm); rows.push(sup); list.append(el);
  };
  (known.length ? known : [""]).forEach(addRow);
  const submit = h("button", { type: "submit", class: "btn primary", text: "Save" });
  const form = h("form", { class: "modal wide oform", novalidate: true, onsubmit: async (e) => {
    e.preventDefault(); err.textContent = "";
    const suppliers = [...new Set(rows.map((r) => r.value.trim()).filter(Boolean))];
    if (!suppliers.length) { err.textContent = "Enter at least one supplier."; rows[0].focus(); return; }
    submit.disabled = true;
    try { await X.send("ord.sourcing", { oid: o.id, lids: L.map((l) => l.id), suppliers }); close(); } catch (x) { err.textContent = x.message; submit.disabled = false; }
  } },
    h("h2", { text: "I asked the suppliers" }),
    h("p", { class: "intro", text: "Covers: " + L.map((l) => (l.name || l.number) + " × " + l.ask).join(", ") + ". " + O.HL() + " never sees the supplier names." }),
    h("div", { class: "offers-h" }, "Suppliers asked"), list,
    h("div", { class: "offers-f" }, h("button", { type: "button", class: "btn ghost", text: "+ Add supplier", onclick: () => addRow("") })), err,
    h("div", { class: "modal-f" }, h("button", { type: "button", class: "btn ghost", text: "Cancel", onclick: () => close() }), submit));
  close = X.openModal(form);
}

// Shipment received. Parts of one purchase can arrive on different days, so Arjun ticks the parts that arrived and the day; the rest stay on the way.
function arrivedDialog(o, L) {
  const pk = pickParts(L, "Which parts arrived? Unticked parts stay on the way."), today = localDay(Date.now());
  const date = inp("date", "", { value: today, max: today }), note = area("e.g. all boxes received, 1 box damaged");
  formModal({ title: "Shipment received", submit: "Yes, it arrived", intro: "" + O.HL() + " is told.",
    body: [pk.el, fld("Day it arrived", date), fld("Note (optional)", note)],
    onSubmit: async () => {
      const ids = pk.ids(); if (!ids.length) return "Tick the parts that arrived."; if (!date.value) return "Pick the day it arrived.";
      await X.send("ord.arrived", { oid: o.id, lids: ids, date: X.dayMs(date.value), note: note.value.trim() }); return "";
    } });
}

// One purchase: the approved parts of one supplier (or, to change it, the parts already bought). Parts can be split into separate purchases by ticking only some.
function purchaseDialog(o, L) {
  const prev = L.find((l) => l.bstatus === "purchased"), sup = [...new Set(L.map((l) => l.supplier).filter(Boolean))];
  const pk = pickParts(L, "Which parts does this purchase cover?");
  const no = inp("text", "Your purchase number for this order", { value: prev ? prev.purchaseNo : "" }), at = combo("Pick a port or type another place", O.ARRIVE_AT, { value: prev ? prev.arriveAt : "" }),
    exp = inp("date", "", { value: prev ? localDay(prev.expected) : "" }), note = area("e.g. shipped by sea, may take a few days longer");
  if (prev) note.value = prev.purchaseNote || "";
  formModal({ title: prev ? "Update shipment" : "Purchase details", submit: prev ? "Update" : "Save purchase details",
    intro: (sup.length && !prev ? "Supplier " + sup.join(", ") + " (" + O.HL() + " never sees this). " : "") + "" + O.HL() + " can see everything on this form.",
    body: [pk.el, fld("Purchase number", no, { req: true }), fld("Arriving at", at, { req: true }), fld("Expected by (tentative)", exp, { req: true }), fld("Note for " + O.HL() + " (optional)", note, { hint: "" + O.HL() + " can read this. Do not write the supplier's name." })],
    onSubmit: async () => {
      const ids = pk.ids(); if (!ids.length) return "Tick at least one part."; if (!no.value.trim()) return "Enter the purchase number."; if (!at.value.trim()) return "Enter where it arrives."; if (!exp.value) return "Enter the expected date.";
      await X.send("ord.purchase", { oid: o.id, lids: ids, purchaseNo: no.value.trim(), arriveAt: at.value.trim(), expected: X.dayMs(exp.value), note: note.value.trim() }); return "";
    } });
}

// A status message for the people waiting (the branch, Delhi): what has happened to the parts, in a few words.
function updateDialog(o) {
  const live = O.liveLines(o), ho = O.isHO(X.me);
  // The choices follow where the ticked parts really are, so nobody can say "received" about goods still at sea.
  const stageOf = (l) => (l.bstatus === "purchased" ? (l.arrivedAt ? 3 : 2) : l.bstatus === "approved" || l.bstatus === "quoted" || l.bstatus === "sourcing" || l.bstatus === "asked" ? 1 : 0);
  const choices = (ls) => {
    if (ho) return o.origin === "branch" ? ["Waiting for the parts from " + O.SP(), "Parts received at " + O.HL() + "", "Being packed for dispatch", "Delayed", "Other"] : ["Urgent: the customer is waiting", "Customer asked to hold", "Details changed", "Other"];
    const low = Math.min(...ls.map(stageOf), 3);
    return low >= 3 ? ["Received and handed to " + O.HL() + "", "Being packed for " + O.HL() + "", "Other"] : low === 2 ? ["Shipped, in transit", "Delayed: new date", "Cleared customs", "Other"] : ["Waiting for the supplier", "Delayed by the supplier", "Other"];
  };
  const sel = h("select", { id: "o_" + rid() }), note = area(ho ? "e.g. courier or a short note" : "e.g. new date, number of boxes");
  const pk = pickParts(live, "Which parts is this about?", () => refill());
  const refill = () => { const ls = live.filter((l) => pk.ids().includes(l.id)); sel.textContent = ""; for (const t of choices(ls.length ? ls : live)) sel.append(h("option", { value: t, text: t })); };
  refill();
  formModal({ title: "Update status", submit: "Send update", intro: ho ? (o.origin === "branch" ? "The branch sees this on its request and is alerted." : O.SP() + " sees this and is alerted.") : "" + O.HL() + "" + (o.parent ? " and the branch " + bname(o.parent.branch) : "") + " see this and are alerted. Do not write the supplier's name.",
    body: [pk.el, fld("What has happened", sel), fld("Details (optional)", note)],
    onSubmit: async () => {
      const ids = pk.ids(), n = note.value.trim(), text = sel.value === "Other" ? n : sel.value + (n ? ": " + n : "");
      if (!ids.length) return "Tick at least one part."; if (!text) return "Write the update.";
      const p = { oid: o.id, text }; if (o.parent) p.rid = o.parent.oid;
      if (!pk.all()) { p.lids = ids; if (o.parent) p.rlids = ids.map((id) => { const l = o.lines.find((x) => x.id === id); return l && l.parentLine; }).filter(Boolean); }
      await X.send("ord.update", p); return "";
    } });
}

function supplyDialog(o, l, stockLeft, boughtLeft) {
  const opts = [], req = o.origin === "branch";
  if (stockLeft > 0) opts.push(["stock", "From " + O.HL() + " stock (" + stockLeft + " left)"]);
  if (boughtLeft > 0) opts.push(["bought", "Parts " + O.SP() + " bought, now arrived (" + boughtLeft + " left)"]);
  X.dialog({ title: req ? "Mark dispatched to the branch" : "Mark supplied", submit: "Save", intro: (l.name || l.number) + " · " + l.qty + (req ? " requested" : " needed in all"),
    fields: [
      { id: "src", label: "Where are they from?", type: "select", options: opts, required: true },
      { id: "qty", label: req ? "How many are you dispatching?" : "How many were supplied?", type: "number", min: 1, required: true, value: String(opts[0][0] === "stock" ? stockLeft : boughtLeft) },
      { id: "note", label: "Courier or note (optional)", placeholder: "e.g. Blue Dart, AWB 123456" }],
    onSubmit: (f) => X.send("ord.supply", { oid: o.id, lid: l.id, qty: Number(f.qty), src: f.src, note: f.note }) });
}

/** Add to or fix an order later: header, parts not yet quoted, and new parts. */
function closeDialog(o) {
  const note = area("For example: all parts delivered, customer happy");
  formModal({ title: "Close " + (o.kind === "po" ? "PO " + o.poNo : o.code), intro: "The order moves to Closed. Anything not supplied stays as it is. You can reopen it later.",
    body: [fld("Remark (optional)", note)], submit: "Close order", onSubmit: async () => { await X.send("ord.close", { oid: o.id, on: true, note: note.value.trim() }); } });
}
function editOrderDialog(o) {
  const own = o.origin === "ho", err = h("div", { class: "err", role: "alert" });
  let close;
  const editable = (l) => !l.cancelled && !l.link && (own ? (l.bstatus === "asked" || l.bstatus === "none") && l.suppliedStock + l.suppliedBought === 0 : !o.answered);
  const showRcv = o.kind === "po" || o.intent === "inquiry", rcvOld = new Date(O.openedAt(o)).toISOString().slice(0, 10), rcv = inp("date", "", { value: rcvOld, max: new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10) });
  const poNo = inp("text", "PO number", { value: o.poNo || "" }), notes = h("textarea", { id: "o_" + rid(), rows: 2 }); notes.value = o.notes || "";
  const cu = o.customer || {}, cn = inp("text", "", { value: cu.name || "" }), cp = inp("tel", "", { value: cu.phone || "" }), cc = inp("text", "", { value: cu.company || "" }), ca = h("textarea", { id: "o_" + rid(), rows: 2 }); ca.value = cu.address || "";
  const fixed = [], added = [], list = h("div", { style: "display:grid;gap:10px" });
  const rowOf = (l, r0) => {
    const no = inp("text", "", { value: l ? l.number : "" }), nm = inp("text", "", { value: l ? l.name : "" }), q = inp("number", "", { min: "1", value: String(l ? l.qty : 1) }), s = inp("number", "", { min: "0", value: String(l ? l.stock : 0) });
    const mc = inp("text", "", { value: l ? l.machine || "" : "" }), bd = inp("text", "", { value: l ? l.brand || "" : "" }), rq = inp("number", "Your number", { min: "1", value: l && l.recQty ? String(l.recQty) : "" }), sl = sellsSelect(l && l.sells);
    if (X.me.role === "spares" || X.me.role === "manager") { rq.disabled = true; sl.disabled = true; } // only the person who raised the order fills these
    return Object.assign({ l, no, nm, q, s, mc, bd, rq, sl }, r0 || {});
  };
  const draw = (r) => h("div", { class: "oline" + (own ? "" : " nostock") }, fld("Part number", r.no, { cls: "pn" }), fld("Part name", r.nm, { cls: "nm" }), fld("Qty", r.q, { cls: "qy" }), own ? fld("From " + O.HL() + " stock", r.s, { cls: "stk" }) : null, fld("Machine (optional)", r.mc, { cls: "mc" }), fld("Brand", r.bd, { cls: "bd", req: !r.l }), fld("Recommended qty", r.rq, { cls: "rq", req: !r.l }), fld("How it sells", r.sl, { cls: "sl", req: !r.l }),
    r.l ? null : h("button", { type: "button", class: "btn ghost", text: "Remove", onclick: () => { added.splice(added.indexOf(r), 1); r.el.remove(); } }));
  for (const l of o.lines.filter((x) => !x.cancelled)) {
    if (editable(l)) { const r = rowOf(l); fixed.push(r); list.append(draw(r)); }
    else list.append(h("div", { class: "summary" }, h("b", { text: l.name || l.number }), h("span", { class: "sub", text: "  × " + l.qty + " · " + (own ? "already quoted or supplied" : "" + O.HL() + " has answered") + ": locked" })));
  }
  const canAdd = own || !o.answered;
  const addRow = () => { const r = rowOf(null); r.el = draw(r); added.push(r); list.append(r.el); r.no.focus(); };
  const submit = h("button", { type: "submit", class: "btn primary", text: "Save changes" });
  const form = h("form", { class: "modal wide oform", novalidate: true, onsubmit: async (e) => {
    e.preventDefault(); err.textContent = "";
    const po = o.kind === "po", p = { oid: o.id, notes: notes.value.trim() };
    if (showRcv) { if (!rcv.value) return (err.textContent = "Enter the date you received it."); if (rcv.value !== rcvOld) p.receivedAt = X.dayMs(rcv.value); }
    if (po) { if (!poNo.value.trim()) return (err.textContent = "Enter the PO number."); if (!cn.value.trim()) return (err.textContent = "Enter the customer name."); p.poNo = poNo.value.trim(); p.customer = { name: cn.value.trim(), phone: cp.value.trim(), company: cc.value.trim(), address: ca.value.trim() }; }
    const row = (r, i) => ({ lid: r.l ? r.l.id : X.uid(), number: r.no.value.trim(), name: r.nm.value.trim(), qty: Number(r.q.value), stock: own ? (r.s.value.trim() === "" ? 0 : Number(r.s.value)) : 0, machine: r.mc.value.trim(), brand: r.bd.value.trim(), recQty: r.rq.value.trim() === "" ? null : Number(r.rq.value), sells: r.sl.value });
    for (const r of fixed.concat(added)) {
      if (!r.l && !r.no.value.trim() && !r.nm.value.trim()) continue;
      if (!r.no.value.trim() && !r.nm.value.trim()) return (err.textContent = "Enter a part number or a part name.");
      if (!Number.isInteger(Number(r.q.value)) || Number(r.q.value) < 1) return (err.textContent = "Enter a quantity of 1 or more.");
      if (!r.l && (!r.bd.value.trim() || !r.rq.value.trim() || !r.sl.value)) return (err.textContent = "New part: enter the brand, the recommended quantity and how it sells.");
    }
    p.lines = fixed.map(row); p.add = added.filter((r) => r.no.value.trim() || r.nm.value.trim()).map(row);
    submit.disabled = true;
    try { await X.send("ord.edit", p); close(); X.render(); } catch (x) { err.textContent = x.message; submit.disabled = false; }
  } },
    h("h2", { text: "Edit " + (o.kind === "po" ? "PO " + o.poNo : "stock order") }),
    showRcv ? h("div", { class: "toprow" }, o.kind === "po" ? fld("PO number", poNo, { req: true }) : null, fld(o.intent === "inquiry" ? "Enquiry received on" : "PO received on", rcv, { req: true })) : null,
    o.kind === "po" ? h("div", { class: "acc-b" }, [fld("Customer name", cn, { req: true }), fld("Phone", cp), fld("Company", cc), fld("Address", ca, { cls: "span2" })]) : null,
    h("div", { class: "mhead" }, h("h3", { class: "acc-h3", text: "Parts" })),
    list,
    canAdd && X.me.role !== "spares" && X.me.role !== "manager" ? h("div", null, btn("+ Add part", "", addRow)) : h("div", { class: "hint", text: "" + O.HL() + " has answered, so parts cannot be added. Send a new request." }),
    fld("Notes", notes),
    err,
    h("div", { class: "modal-f" }, h("button", { type: "button", class: "btn ghost", text: "Cancel", onclick: () => close() }), submit));
  close = X.openModal(form);
}

/** Opens an order chat from anywhere (the unread banner). */
export function openOrderChat(ctx, oid) { X = ctx; h = ctx.h; orderChat(oid); }
/** Chat on an order, with photos. */
function orderChat(oid) {
  const me = X.me, list = h("div", { class: "chat-list" }), o0 = X.S.orders[oid] || {};
  const canSend = me.role !== "manager" && (o0.origin === "ho" ? O.isHO(me) || me.role === "spares" : O.isHO(me) || (O.isBranchUser(me) && o0.branch === me.branch));
  const input = h("textarea", { class: "chat-in", rows: 2, maxlength: 500, placeholder: "Write a message. Enter to send." });
  let close = () => {};
  const picked = [], prev = h("div", { class: "chat-prev" }), fileIn = h("input", { type: "file", accept: "image/*", multiple: true, hidden: true });
  const showPicked = () => { prev.textContent = ""; picked.forEach((f, i) => { const u = URL.createObjectURL(f);
    prev.append(h("span", { class: "pv" }, h("img", { class: "ph sm", src: u, alt: "Photo to send" }), h("button", { type: "button", class: "x", title: "Remove", text: "×", onclick: () => { URL.revokeObjectURL(u); picked.splice(i, 1); showPicked(); } }))); }); };
  fileIn.addEventListener("change", () => { for (const f of fileIn.files) if (picked.length < C.MAX_IMGS) picked.push(f); fileIn.value = ""; showPicked(); });
  const paint = () => {
    if (!list.isConnected) { X.chatPaint(null); return; }
    const o = X.S.orders[oid], msgs = (o && o.chat) || [], stick = !list.childNodes.length || list.scrollTop + list.clientHeight >= list.scrollHeight - 50;
    list.textContent = "";
    if (!msgs.length) list.append(h("div", { class: "chat-empty", text: "No messages yet." }));
    msgs.forEach((m) => list.append(h("div", { class: "bubble " + (m.by === me.id ? "mine" : "theirs") + " r-" + m.role },
      h("div", { class: "bub-h" }, h("b", { text: X.nameOf(m.by, m.role) }), h("span", { class: "t", text: X.when(m.at) + (m.sat ? "" : " · sending") })), m.text ? h("div", { class: "bub-t", text: m.text }) : null,
      m.img && m.img.length ? h("div", { class: "photos" }, m.img.map(X.imgEl)) : null)));
    if (stick) list.scrollTop = list.scrollHeight;
    if (o) X.chatSeenOrder(oid, msgs.length); // reading it here counts as read
  };
  const form = h("form", { class: "modal chat", novalidate: true, onsubmit: async (e) => {
    e.preventDefault(); const text = input.value.trim(); if (!text && !picked.length) return;
    const files = picked.slice(); input.value = ""; picked.length = 0; showPicked();
    try { const img = await Promise.all(files.map(X.queuePhoto)); await X.send("ord.msg", Object.assign({ oid, text }, img.length ? { img } : {})); }
    catch (x) { X.toast(x.message); input.value = text; picked.push(...files); showPicked(); }
    input.focus();
  } }, h("h2", { text: "Chat · " + (o0.code || "") }), h("div", { class: "sub", text: [o0.kind === "po" ? "PO " + o0.poNo : "Stock", (o0.customer || {}).name].filter(Boolean).join(" · ") }), list,
    canSend ? h("div", null, prev, h("div", { class: "chat-box" }, input, fileIn, h("button", { type: "button", class: "btn", title: "Attach a photo (up to " + C.MAX_IMGS + ")", text: "Photo", onclick: () => fileIn.click() }), h("button", { class: "btn primary", type: "submit", text: "Send" }))) : h("div", { class: "sub", text: "Read only" }),
    h("div", { class: "modal-f" }, h("button", { type: "button", class: "btn ghost", text: "Close", onclick: () => close() })));
  input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } });
  close = X.openModal(form); X.chatPaint(paint); paint();
}

/** The status chip: the last status update somebody wrote, while nothing else has happened since; otherwise where the order stands. */
function lastWord(o, stg) {
  if (stg.kind === "cancelled") return stg.label;
  return O.lastWords(o, X.nameOf, true) || stg.label; // the same words as on the part below
}

function removeDialog(o, stg) {
  const dead = stg.kind === "done" || stg.kind === "cancelled";
  X.dialog({ title: "Delete this order", submit: "Delete", danger: true, intro: dead ? "It is closed, so it is deleted now. You can restore it from Removed." : "It is still open. " + (o.origin === "ho" ? "" + O.HL() + "" : bname(o.branch)) + " must approve first.",
    fields: [{ id: "reason", label: "Why?", type: "textarea", required: true, placeholder: "e.g. test order" }],
    onSubmit: (f) => X.send("ord.remove", { oid: o.id, reason: f.reason }) });
}
function keepDialog(o) {
  X.dialog({ title: "Keep this order", submit: "Keep order", intro: "Management is told.", fields: [{ id: "note", label: "Note (optional)", type: "textarea" }],
    onSubmit: (f) => X.send("ord.remove_answer", { oid: o.id, answer: "decline", note: f.note }) });
}
/** Management: deleted orders, with Restore. */
function removedUI() {
  const rows = Object.entries(X.S.removedOrders || {}).map(([id, r]) => Object.assign({ id }, r)).sort((a, b) => b.removedAt - a.removedAt);
  if (!rows.length) return h("div", { class: "empty", text: "Nothing has been deleted." });
  return h("div", { class: "ocards" }, rows.map((r) => { const o = r.order, cu = o.customer || {}; return h("div", { class: "mrow oldrow" },
    h("div", { class: "mrow-id" }, h("div", { class: "tid", text: o.kind === "po" ? "PO " + o.poNo : "Stock" }), h("div", { class: "sub mono", text: o.code })),
    h("div", null, h("b", { text: [cu.name, cu.company].filter(Boolean).join(" · ") || "No customer" }), h("div", { class: "sub", text: "Deleted " + X.when(r.removedAt) + " by " + X.nameOf(r.removedBy, "manager") + ": " + (r.reason || "") })),
    btn("Restore", "", () => act("ord.restore", { oid: r.id }))); }));
}

function rejectDialog(o) {
  X.dialog({ title: "Do not accept the quote", submit: "Do not accept", danger: true, intro: "These parts are closed and nothing is bought. " + O.SP() + " is told.",
    fields: [{ id: "reason", label: "Why? (optional)", type: "textarea", placeholder: "e.g. too high, we found it cheaper" }],
    onSubmit: (f) => X.send("ord.reject", { oid: o.id, reason: f.reason }) });
}

function forwardDialog(o) {
  X.dialog({ title: "Ask the North desk for help", intro: "The North Spares desk (Delhi) takes this order over. " + O.hubName(O.hubOfOrder(o)) + " still approves and receives it. Say what you do not have.", submit: "Send to the North desk",
    fields: [{ id: "reason", label: "What help do you need?", type: "textarea", required: true, placeholder: "e.g. no supplier in the south for this part" }],
    onSubmit: (v) => X.send("ord.forward", { oid: o.id, reason: v.reason }) });
}
function cancelDialog(o, l) {
  const req = o.origin === "branch";
  X.dialog({ title: l ? "Cancel this part" : req ? "Cancel the request" : "Cancel the order", submit: "Yes, cancel", danger: true, fields: [],
    intro: l ? (l.name || l.number) + " will be dropped. Nothing is bought for it." : req ? "Every part of this request will be dropped. Anything asked of " + O.SP() + " that is not yet bought is withdrawn." : "Every part on this order will be dropped. " + O.SP() + " is not asked to buy anything.",
    onSubmit: () => X.send("ord.cancel", l ? { oid: o.id, lid: l.id } : { oid: o.id }) });
}

function addPriceDialog(v) {
  X.dialog({ title: "Add a price", submit: "Add to price list", intro: "Prices from claims and quotes are saved automatically.",
    fields: [
      { id: "supplier", label: "Supplier", required: true, placeholder: "Pick one or type a new supplier", list: v.sug.suppliers },
      { id: "number", label: "Part number", placeholder: "e.g. CMP-77", list: v.sug.numbers },
      { id: "name", label: "Part name", placeholder: "e.g. Compressor 2HP", list: v.sug.names },
      { id: "qty", label: "Quantity it was quoted for", type: "number", min: 1, required: true, value: "1" },
      { id: "price", label: "Price each", type: "number", min: 0, required: true, placeholder: "e.g. 4200" },
      { id: "cur", label: "Currency of that price", placeholder: "INR, USD, RMB or type another", list: O.CURRENCIES, value: "INR", hint: "Nothing is converted." },
      { id: "date", label: "Quoted by the supplier on", type: "date", value: localDay(Date.now()) }],
    onSubmit: (f) => X.send("pl.add", { supplier: f.supplier, number: f.number, name: f.name, qty: Number(f.qty), price: Number(f.price), cur: f.cur || "INR", date: f.date ? X.dayMs(f.date) : null }) });
}

/* ---------- Management: the orders overview (shown under the claims overview) ---------- */
export function renderOrdersOverview(ctx, between) {
  X = ctx; h = ctx.h;
  const ov = O.overview(X.S, X.now()), n = (stages, ...kinds) => kinds.reduce((a, k) => a + (stages[k] || 0), 0);
  const arjun = {}; for (const src of [ov.ho.stages, ov.child.stages]) for (const k in src) arjun[k] = (arjun[k] || 0) + src[k];
  const kpi = (val, label, tone) => h("div", { class: "kpi " + (tone || "") }, h("div", { class: "v", text: String(val) }), h("div", { class: "l", text: label }));
  const reqOpen = ov.req.count - n(ov.req.stages, "done", "cancelled");
  const branches = Object.keys(ov.byBranch).sort();
  return h("section", { class: "ordov" },
    h("div", { class: "sec-h" }, h("div", null, h("h2", { text: "Orders overview" })),
      h("button", { class: "btn", text: "Open Order master", onclick: () => X.openOrders() })),
    h("div", { class: "kpis" },
      kpi(ov.open, "Open orders"), kpi(reqOpen, "Branch requests open"),
      kpi(n(ov.req.stages, "ask", "declined"), "Waiting for " + O.HL() + " to answer", n(ov.req.stages, "ask", "declined") ? "warn" : ""),
      kpi(n(ov.req.stages, "quoted"), "Waiting for a branch to accept", n(ov.req.stages, "quoted") ? "warn" : ""),
      kpi(n(arjun, "price"), "Waiting for " + O.SP() + "'s price", n(arjun, "price") ? "warn" : ""),
      kpi(n(arjun, "quote"), "Quotes waiting for " + O.HL() + "", n(arjun, "quote") ? "warn" : ""),
      kpi(n(arjun, "buy"), "Approved, to purchase", n(arjun, "buy") ? "warn" : ""),
      kpi(n(arjun, "arriving"), "Purchased, arriving"),
      kpi(ov.closedMonth, "Completed, last 30 days")),
    branches.length ? h("div", { class: "pwrap" }, h("table", { class: "ptable" },
      h("thead", null, h("tr", null, h("th", { text: "Branch" }), h("th", { class: "num", text: "Requests" }), h("th", { class: "num", text: "Open" }))),
      h("tbody", null, branches.map((b) => h("tr", null, h("td", { text: bname(b) }), h("td", { class: "num", text: String(ov.byBranch[b].total) }), h("td", { class: "num", text: String(ov.byBranch[b].open) })))))) : null,
    between || null,
    ov.oldest.length ? h("div", { class: "olist" }, h("h3", { class: "acc-h3", text: "Oldest open orders" }),
      h("div", { class: "ocards" }, ov.oldest.map((o) => { const g = O.orderStage(o, X.dateOnly, X.S); return h("div", { class: "mrow oldrow" },
        h("div", { class: "mrow-id" }, h("div", { class: "tid", text: o.kind === "po" ? "PO " + o.poNo : "Stock" }), h("div", { class: "sub mono", text: o.code })),
        h("div", null, h("b", { text: o.origin === "branch" ? "Request from " + bname(o.branch) : o.parent ? "For " + o.parent.code : "" + O.HL() + "'s order for " + O.SP() }), h("div", { class: "sub", text: [(o.customer || {}).name, O.orderSummary(o).text].filter(Boolean).join(" · ") })),
        h("div", null, h("div", { class: "sub", text: "Raised" }), h("div", { text: X.when(o.createdAt) })), X.chip(g.label, g.tone)); }))) : h("div", { class: "empty", text: "No open orders." }));
}
