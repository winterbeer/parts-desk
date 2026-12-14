// imgdesk.js - image requests. Spares (Arjun, Dev) asks a branch's Image desk for a photo of one part; the Image desk can only chat and send photos.
// Everything here is drawn from the requests in the history (state.imgReq): a request carries a copy of what the Image desk needs to know.
import * as C from "./core.js";
import { fuzzyFilter } from "./search.js";

const DAY = 86400e3;
const STATUS = { open: ["Waiting for the image", "warn"], sent: ["Image sent", "ok"], closed: ["Closed", "muted"] };
const seenKey = (X) => "pd_imgseen_" + X.me.id;
const loadSeen = (X) => { try { return JSON.parse(localStorage.getItem(seenKey(X)) || "{}") || {}; } catch (e) { return {}; } };
const markRead = (X, r) => { const m = loadSeen(X); if (m[r.id] !== r.chat.length) { m[r.id] = r.chat.length; try { localStorage.setItem(seenKey(X), JSON.stringify(m)); } catch (e) {} } };
const unread = (X, r) => r.chat.slice(loadSeen(X)[r.id] || 0).filter((m) => m.by !== X.me.id).length;
const ageText = (at, now) => { const d = Math.floor((now - at) / DAY); return d < 1 ? "today" : d === 1 ? "1 day ago" : d + " days ago"; };
const btn = (X, text, kind, fn) => X.h("button", { type: "button", class: "btn" + (kind ? " " + kind : ""), text, onclick: fn });
/** The PO number only, not the internal order code (older requests stored both). A stock order has no PO, so its code stays. */
const refText = (s) => String(s.ref || "").replace(/^(PO [^·]*?)\s*·\s*ORD-[A-Z0-9]+$/, "$1");
const reqOf = (X, id) => (X.S.imgReq || {})[id];

/** How many requests need this person: the Image desk, requests waiting for a photo; Spares, photos that have arrived and are not closed yet. */
export function imageCount(S, me) {
  const list = C.imageRequests(S);
  if (me.role === "photo") return list.filter((r) => r.status === "open" && r.branch === me.branch).length;
  if (me.role === "spares" || me.role === "service") return list.filter((r) => r.status === "sent").length;
  return 0;
}

/* ----- the ask: a button on a part, and the window it opens ----- */
/** ref: { pid } for a claim part, or { oid, lid } for a line of an order. Returns { l, k, f } for a button. */
export function imageAction(X, ref, label) {
  const r = C.imageFor(X.S, ref);
  if (!r || r.status === "closed") return { l: "I need an image", k: "", f: () => askImage(X, ref, label) };
  return { l: r.status === "sent" ? "Image received ›" : "Image asked ›", k: r.status === "sent" ? "primary" : "ghost", f: () => openRequest(X, r.id) };
}
export function imageChip(X, ref) {
  const r = C.imageFor(X.S, ref);
  return r && r.status !== "closed" ? X.chip(r.status === "sent" ? "Image received" : "Image asked · waiting", r.status === "sent" ? "ok" : "warn") : null;
}
const firstName = (n) => String(n || "").trim().split(/\s+/)[0];
/** The people at the branch's Image desk (by first name), so the request and the order history can say who it was asked of. */
export const deskNames = (X, branch) => Object.values(X.people || {}).filter((u) => u && u.role === "photo" && u.branch === branch && u.active !== false).map((u) => firstName(u.name)).filter(Boolean);
export function askImage(X, ref, label) {
  const from = C.deskOfUser(X.me), fb = C.IMG_FALLBACK[from], branch = from || C.imageBranch(X.S, ref), names = deskNames(X, branch), fbNames = fb ? deskNames(X, fb) : [];
  const deskText = (b, ns) => (ns.length ? ns.join(", ") + " (" + C.branchName(b) + " Image desk)" : "the " + C.branchName(b) + " Image desk");
  X.dialog({ title: "I need an image", intro: (label || "This part") + " · goes to " + deskText(branch, names), submit: "Send request",
    fields: [{ id: "text", label: "What do you need?", type: "textarea", required: true, value: "I need an image of this part" }].concat(fb ? [{ id: "special", label: "Our Image desk cannot help: ask " + deskText(fb, fbNames) + " instead (special request, say why above)", type: "checkbox" }] : []),
    onSubmit: (v) => X.send("img.ask", Object.assign({ rq: X.uid(), text: v.text, special: !!v.special, to: (v.special ? fbNames : names).join(", ") }, ref, C.imageSnap(X.S, ref))) });
}

/* ----- sending photos ----- */
async function give(X, r, files) {
  const list = [...files].slice(0, C.MAX_IMGS); if (!list.length) return;
  try { const img = await Promise.all(list.map(X.queuePhoto)); await X.send("img.give", { rq: r.id, img }); X.toast("Image sent.", "info"); }
  catch (e) { X.toast((e && e.message) || "The image could not be sent.", "bad"); }
}
function pickAndGive(X, r) {
  const input = X.h("input", { type: "file", accept: "image/*", multiple: true }); input.style.display = "none"; document.body.append(input);
  input.addEventListener("change", () => { const files = input.files; input.remove(); give(X, r, files); });
  input.click();
}

/* ----- one request: the window with the part, the photos and the chat ----- */
export function openRequest(X, id) {
  const me = X.me, h = X.h, ank = me.role === "spares" || me.role === "service", photo = me.role === "photo";
  const head = h("div", { class: "imgreq-head" }), gal = h("div", { class: "imgreq-gal" }), list = h("div", { class: "chat-list" });
  const input = h("textarea", { class: "chat-in", rows: 2, maxlength: 500, placeholder: "Write a message. Enter to send." });
  let close = () => {};
  const picked = [], prev = h("div", { class: "chat-prev" }), fileIn = h("input", { type: "file", accept: "image/*", multiple: true, hidden: true });
  const showPicked = () => { prev.textContent = ""; picked.forEach((f, i) => { const u = URL.createObjectURL(f);
    prev.append(h("span", { class: "pv" }, h("img", { class: "ph sm", src: u, alt: "Photo to send" }), h("button", { type: "button", class: "x", title: "Remove", text: "×", onclick: () => { URL.revokeObjectURL(u); picked.splice(i, 1); showPicked(); } }))); }); };
  fileIn.addEventListener("change", () => { for (const f of fileIn.files) if (picked.length < C.MAX_IMGS) picked.push(f); fileIn.value = ""; showPicked(); });
  const actions = h("div", { class: "oacts" });
  const paint = () => {
    if (!list.isConnected) { X.chatPaint(null); return; }
    const r = reqOf(X, id); if (!r) return;
    const s = r.snap, [stText, stTone] = STATUS[r.status];
    head.textContent = ""; head.append(h("div", null, h("b", { text: s.name || s.number }), s.number ? h("span", { class: "mono sub", text: "  " + s.number }) : null, " ", X.chip(stText, stTone)),
      h("div", { class: "sub", text: [refText(s), s.brand, s.machine, "× " + s.qty].filter(Boolean).join(" · ") }),
      h("div", { class: "sub", text: X.nameOf(r.askedBy, "spares") + " asked " + ageText(r.askedAt, X.now()) + ": " + r.text }));
    gal.textContent = "";
    for (const g of r.gives) gal.append(h("div", null, h("div", { class: "sub", text: X.nameOf(g.by, "photo") + " sent " + X.when(g.at) }), h("div", { class: "photos" }, g.img.map(X.imgEl))));
    const msgs = r.chat, stick = !list.childNodes.length || list.scrollTop + list.clientHeight >= list.scrollHeight - 50;
    list.textContent = "";
    if (!msgs.length) list.append(h("div", { class: "chat-empty", text: "No messages yet." }));
    msgs.forEach((m) => list.append(h("div", { class: "bubble " + (m.by === me.id ? "mine" : "theirs") + " r-" + m.role },
      h("div", { class: "bub-h" }, h("b", { text: X.nameOf(m.by, m.role) }), h("span", { class: "t", text: X.when(m.at) + (m.sat ? "" : " · sending") })), m.text ? h("div", { class: "bub-t", text: m.text }) : null,
      m.img && m.img.length ? h("div", { class: "photos" }, m.img.map(X.imgEl)) : null)));
    if (stick) list.scrollTop = list.scrollHeight;
    actions.textContent = "";
    if (photo && r.status !== "closed") actions.append(btn(X, r.status === "sent" ? "Send more images" : "Give image", "primary", () => pickAndGive(X, r)));
    if (ank && r.status !== "closed") actions.append(btn(X, "Got it · close request", "", async () => { try { await X.send("img.close", { rq: r.id }); } catch (e) { X.toast((e && e.message) || "That was not accepted.", "bad"); } }));
    markRead(X, r);
  };
  const form = h("form", { class: "modal chat", novalidate: true, onsubmit: async (e) => {
    e.preventDefault(); const text = input.value.trim(); if (!text && !picked.length) return;
    const files = picked.slice(); input.value = ""; picked.length = 0; showPicked();
    try { const img = await Promise.all(files.map(X.queuePhoto)); await X.send("img.msg", Object.assign({ rq: id, text }, img.length ? { img } : {})); }
    catch (x) { X.toast(x.message); input.value = text; picked.push(...files); showPicked(); }
    input.focus();
  } }, h("h2", { text: "Image request" }), head, gal, actions, list,
  h("div", null, prev, h("div", { class: "chat-box" }, input, fileIn, h("button", { type: "button", class: "btn", title: "Attach a photo (up to " + C.MAX_IMGS + ")", text: "Photo", onclick: () => fileIn.click() }), h("button", { class: "btn primary", type: "submit", text: "Send" }))),
  h("div", { class: "modal-f" }, h("button", { type: "button", class: "btn ghost", text: "Close window", onclick: () => close() })));
  input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } });
  close = X.openModal(form); X.chatPaint(paint); paint();
}

/* ----- the lists ----- */
const view = { f: null, q: "", look: (() => { try { return localStorage.getItem("pd_ilook") === "table" ? "table" : "tiles"; } catch (e) { return "tiles"; } })() };
/** The buttons of one request: the Image desk gives images and chats; Spares chats and closes. Cards and the table use the same ones. */
function actsOf(X, r, forPhoto) {
  const n = unread(X, r), acts = [];
  if (forPhoto && r.status !== "closed") acts.push(btn(X, r.status === "sent" ? "Send more images" : "Give image", r.status === "open" ? "primary" : "", () => pickAndGive(X, r)));
  acts.push(btn(X, n ? "Chat · " + n + " new" : r.chat.length ? "Chat (" + r.chat.length + ")" : "Chat", n ? "primary" : "", () => openRequest(X, r.id)));
  if (!forPhoto && r.status !== "closed") acts.push(btn(X, "Got it · close", "ghost", async () => { try { await X.send("img.close", { rq: r.id }); } catch (e) { X.toast((e && e.message) || "That was not accepted.", "bad"); } }));
  return acts;
}
function card(X, r, forPhoto) {
  const h = X.h, s = r.snap, [stText, stTone] = STATUS[r.status], n = unread(X, r), now = X.now();
  const acts = actsOf(X, r, forPhoto);
  return h("article", { class: "card imgcard" + (r.status === "open" ? " imgopen" : "") },
    h("div", { class: "imgcard-h" }, h("b", { text: s.name || s.number }), s.number ? h("span", { class: "mono sub", text: "  " + s.number }) : null, " ", X.chip(stText, stTone), !forPhoto ? X.chip(C.branchName(r.branch), "info") : null),
    h("div", { class: "sub", text: [refText(s), s.brand, s.machine, "× " + s.qty].filter(Boolean).join(" · ") }),
    h("div", { text: X.nameOf(r.askedBy, "spares") + ": " + r.text }), h("div", { class: "sub", text: (r.special ? "SPECIAL REQUEST from " + C.branchName(r.from) + ". " : "") + "Asked " + (r.to ? "of " + r.to + " " : "") + ageText(r.askedAt, now) + (r.sentAt ? " · image sent " + ageText(r.sentAt, now) : "") }),
    r.images.length ? h("div", { class: "photos" }, r.images.map(X.imgEl)) : null, h("div", { class: "oacts" }, acts));
}
/* ----- the Excel table: one row per request ----- */
let tableRows = [];
const xScroll = { l: 0, t: 0 };
function keepScroll(w) { // the table is redrawn after every change; put its scroll position back
  if (!w) return;
  w.addEventListener("scroll", () => { xScroll.l = w.scrollLeft; xScroll.t = w.scrollTop; });
  const set = () => { w.scrollLeft = xScroll.l; w.scrollTop = xScroll.t; };
  set(); setTimeout(set, 0); if (typeof requestAnimationFrame === "function") requestAnimationFrame(set);
}
function imgTable(X, rows, forPhoto) {
  const h = X.h, now = X.now(); tableRows = rows;
  const th = (t, c) => h("th", { class: c || "", text: t }), td = (t, c) => h("td", { class: "xc" + (c ? " " + c : ""), text: t == null || t === "" ? "-" : String(t) });
  const body = rows.map((r) => {
    const s = r.snap, [stText, stTone] = STATUS[r.status], d = Math.floor((now - r.askedAt) / DAY), open = r.status !== "closed";
    return h("tr", { class: r.status === "open" ? "xurg" : "" },
      td(new Date(r.askedAt).toISOString().slice(0, 10)), td(open ? d : "-", "num " + (open ? (d >= 7 ? "bad" : d >= 3 ? "warn" : "") : "")), forPhoto ? null : td(C.branchName(r.branch)),
      td(refText(s)), td(s.number), td(s.name), td(s.qty, "num"), td(s.brand), td(s.machine), td(X.nameOf(r.askedBy, "spares") + ": " + r.text),
      h("td", { class: "xc" }, X.chip(stText, stTone)), h("td", { class: "xc" }, r.images.length ? h("div", { class: "photos" }, r.images.slice(0, 3).map(X.imgEl)) : "-"), h("td", { class: "xc xact" }, actsOf(X, r, forPhoto)));
  });
  const out = h("div", null, h("div", { class: "pwrap xwrap" }, h("table", { class: "ptable xtable" },
    h("thead", null, h("tr", null, th("Asked on"), th("Age (days)", "num"), forPhoto ? null : th("Branch"), th("PO / Claim"), th("Part number"), th("Part name"), th("Qty", "num"), th("Brand"), th("Machine model"), th("Request"), th("Status"), th("Images"), th("Actions"))),
    h("tbody", null, body))));
  keepScroll(out.querySelector(".xwrap"));
  return out;
}
function imgCsv(X) {
  const q = (x) => '"' + String(x == null ? "" : x).replace(/"/g, '""') + '"', now = X.now();
  const out = [["Asked on", "Age (days)", "Branch", "PO / Claim", "Part number", "Part name", "Qty", "Brand", "Machine", "Asked by", "Request", "Status", "Images sent", "Image sent on"].map(q).join(",")];
  for (const r of tableRows) { const s = r.snap; out.push([new Date(r.askedAt).toISOString().slice(0, 10), r.status === "closed" ? "" : Math.floor((now - r.askedAt) / DAY), C.branchName(r.branch), refText(s), s.number, s.name, s.qty, s.brand, s.machine, X.nameOf(r.askedBy, "spares"), r.text, STATUS[r.status][0], r.images.length, r.sentAt ? new Date(r.sentAt).toISOString().slice(0, 10) : ""].map(q).join(",")); }
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["\uFEFF" + out.join("\r\n")], { type: "text/csv;charset=utf-8" }));
  a.download = "parts-desk-image-requests-" + new Date().toISOString().slice(0, 10) + ".csv"; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}
/** What the search box looks at on a request: the PO, the part, brand, machine, what was asked, who, the branch, the status and the chat. */
const reqFields = (X) => (r) => { const s = r.snap; return [["PO", refText(s), 3], ["Part no.", s.number, 3], ["Part", s.name, 2.5], ["Brand", s.brand, 2], ["Machine", s.machine, 2], ["Request", r.text, 1.5],
  ["Asked by", X.nameOf(r.askedBy, "spares"), 1.5], ["Asked of", r.to, 1.5], ["Branch", C.branchName(r.branch), 1.5], ["Status", STATUS[r.status][0], 1], ["Chat", r.chat.map((m) => m.text).join(" "), 1]]; };
function list(X, forPhoto) {
  const h = X.h, all = C.imageRequests(X.S).filter((r) => !forPhoto || r.branch === X.me.branch);
  const f = view.f || (forPhoto ? "todo" : (all.some((r) => r.status === "sent") ? "sent" : "todo"));
  const pick = { todo: (r) => r.status === "open", sent: (r) => r.status === "sent", closed: (r) => r.status === "closed", all: () => true }[f];
  const q = view.q.trim(), rows = q ? fuzzyFilter(all.slice().sort((a, b) => b.askedAt - a.askedAt), q, reqFields(X)) : all.filter(pick).sort((a, b) => (f === "todo" ? a.askedAt - b.askedAt : (b.sentAt || b.askedAt) - (a.sentAt || a.askedAt)));
  const n = (fn) => all.filter(fn).length;
  const seg = h("div", { class: "seg" }, [["todo", forPhoto ? "To do" : "Waiting for the image", n((r) => r.status === "open")], ["sent", forPhoto ? "Sent" : "Images received", n((r) => r.status === "sent")], ["closed", "Closed", 0], ["all", "All", 0]]
    .map(([k, t, c]) => h("button", { type: "button", "aria-pressed": String(f === k), onclick: () => { view.f = k; X.render(); } }, t, c ? h("span", { class: "n", text: String(c) }) : null)));
  const look = h("div", { class: "seg" }, [["tiles", "Tiles"], ["table", "Excel table"]].map(([k, t]) => h("button", { type: "button", "aria-pressed": String(view.look === k), onclick: () => { view.look = k; try { localStorage.setItem("pd_ilook", k); } catch (e) {} X.render(); } }, t)));
  const search = h("input", { type: "search", id: "iq", class: "imgsearch", value: view.q, placeholder: "Search PO, part, brand, machine, request…", "aria-label": "Search image requests", autocomplete: "off",
    oninput: (e) => { view.q = e.target.value; X.render(); const el = document.getElementById("iq"); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } } });
  const bar = h("div", { class: "imgbar" }, search, seg, look, view.look === "table" ? btn(X, "Download (CSV)", "ghost", () => imgCsv(X)) : null);
  return h("div", null, bar, rows.length ? (view.look === "table" ? imgTable(X, rows, forPhoto) : h("div", { class: "imgcards" }, rows.map((r) => card(X, r, forPhoto)))) : q ? h("div", { class: "empty", text: "No request matches \u201c" + q + "\u201d. The search looks through all requests, not only this tab." }) : h("div", { class: "empty", text: all.length ? "Nothing in this view." : forPhoto ? "No image requests yet. When Spares needs a photo of a part, it appears here." : "No image requests yet. Use \"I need an image\" on a part." }));
}
/** The Image desk login: its whole screen. */
export function renderImageDesk(X) {
  const h = X.h, n = imageCount(X.S, X.me);
  return h("section", { class: "sec imgdesk" }, h("div", { class: "sec-h" }, h("div", null, h("h2", { text: "Image desk · " + (C.branchName(X.me.branch) || "no branch") }),
    h("div", { class: "sub", text: n ? n + (n === 1 ? " image is" : " images are") + " needed" : "Nothing is waiting for you." })),
  ), h("p", { class: "intro", text: "Spares asks here for a photo of a part. Press Give image, choose or take the photo, and it goes straight to Spares. Use Chat to ask a question." }), list(X, true));
}
/** Spares' tab: every request, from every branch. */
export function renderImageRequests(X) {
  const h = X.h, n = imageCount(X.S, X.me);
  return h("section", { class: "sec imgdesk" }, h("div", { class: "sec-h" }, h("div", null, h("h2", { text: "Image requests" }),
    h("div", { class: "sub", text: n ? n + (n === 1 ? " image has" : " images have") + " arrived. Press Got it when you have what you need." : "Ask for a photo with \"I need an image\" on any part." }))), list(X, false));
}
