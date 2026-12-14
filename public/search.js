// search.js - the search box at the top of every tab. Pure functions (no screen code), so they can be tested on their own.
// It looks through everything this person's device holds: claims (ticket and claim numbers, customer, company, phone, address, machine, serial,
// parts, chat, notes, branch, status), orders (PO number, code, customer, parts, machine, branch) and, for Spares, supplier prices.
// Because the server only sends each role what it may see, the search can never show a supplier, a price or a branch that role is not allowed.
//
// Matching is forgiving: capitals, spaces, dashes and typos do not matter ("tkt 53541", "TKT-53541", "53541", "bharatt", "acme group", "acmegroup",
// "jtk8" all find what you mean). Every word you type has to match somewhere in the same claim or order. Numbers must match exactly.
import * as C from "./core.js";
import * as O from "./orders.js";

const norm = (s) => String(s == null ? "" : s).toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");
const words = (s) => norm(s).split(/[^a-z0-9]+/).filter(Boolean);
const squash = (s) => norm(s).replace(/[^a-z0-9]/g, "");

/** Edit distance where swapping two neighbouring letters counts as one mistake. */
export function distance(a, b) {
  if (a === b) return 0;
  const n = a.length, m = b.length; if (!n) return m; if (!m) return n;
  const d = Array.from({ length: n + 1 }, (_, i) => { const r = new Array(m + 1).fill(0); r[0] = i; return r; });
  for (let j = 0; j <= m; j++) d[0][j] = j;
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) {
    const c = a[i - 1] === b[j - 1] ? 0 : 1;
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[n][m];
}

const field = (label, text, w) => { const t = String(text == null ? "" : text).trim(); return t ? { label, text: t, w, sq: squash(t), words: words(t) } : null; };
const SKIP = new Set(["img", "id", "pid", "mid", "by", "role", "at", "sat", "state", "status", "kind", "ticketId", "machineId", "replacesPartId", "key", "oid", "lid", "link", "parent", "log"]);
function strings(v, out, depth) { // every piece of text on a record (chat, notes, reasons, tracking ...), except ids, photo references and internal codes
  if (v == null || depth > 4) return;
  if (typeof v === "string") { if (v.length > 1 && v.length < 300 && !/^[A-Za-z0-9_-]{18,}$/.test(v) && !/^img_/.test(v)) out.push(v); }
  else if (Array.isArray(v)) { for (const x of v.slice(0, 80)) strings(x, out, depth + 1); }
  else if (typeof v === "object") for (const k of Object.keys(v)) if (!SKIP.has(k)) strings(v[k], out, depth + 1);
}
const rest = (rec, label, w) => { const out = []; strings(rec, out, 0); return field(label, out.join(" · "), w); };

/** How well one typed word matches one field: 0 = not at all. Higher is better. */
function tokenScore(t, f) {
  if (t.length <= 2) return f.words.includes(t) ? 140 : 0;           // one or two characters only count as a whole word, otherwise "1" would match every number
  if (f.sq.includes(t)) return f.words.includes(t) ? 140 : f.words.some((w) => w.startsWith(t)) ? 120 : 100;
  if (/\d/.test(t) || t.length < 3) return 0;                       // numbers and very short words must match exactly
  const k = t.length <= 5 ? 1 : 2; let best = 0;
  for (const w of f.words) {
    if (Math.abs(w.length - t.length) <= k) { const d = distance(t, w); if (d <= k) best = Math.max(best, 72 - 20 * d); }
    if (t.length >= 4 && w.length > t.length) { const d = distance(t, w.slice(0, t.length)); if (d <= k) best = Math.max(best, 58 - 16 * d); } // a half-typed word with a slip
  }
  return best;
}

function score(entry, toks, whole) {
  let total = 0; const hits = [];
  for (const t of toks) {
    let best = 0, via = null;
    for (const f of entry.fields) { const s = tokenScore(t, f) * f.w; if (s > best) { best = s; via = f; } }
    if (!best) return null;                                           // every word typed must match something
    total += best; if (via && !hits.includes(via)) hits.push(via);
  }
  if (whole && entry.exact.has(whole)) total += 600;                  // typed exactly the ticket, claim or PO number
  return { score: total, matched: hits };
}

/**
 * The same forgiving matching for any list. fieldsOf(item) gives [[label, text, weight], ...]; every word typed must match something on the item
 * (capitals, dashes and typos do not matter). Empty box: the list as it is. Otherwise the best matches come first.
 */
export function fuzzyFilter(items, query, fieldsOf) {
  const toks = words(query); if (!toks.length) return items;
  const out = [];
  items.forEach((it, i) => { const entry = { fields: fieldsOf(it).map(([l, t, w]) => field(l, t, w || 1)).filter(Boolean), exact: new Set() }, r = score(entry, toks, ""); if (r) out.push({ it, s: r.score, i }); });
  return out.sort((a, b) => b.s - a.s || a.i - b.i).map((x) => x.it);
}

/* ---------- what gets searched ---------- */
function claimEntries(S, stage) {
  const out = [];
  for (const t of Object.values(S.tickets || {})) {
    const ps = C.partsOf(S, t.ticketId), cu = t.customer || {}, fs = [], exact = new Set([squash(t.ticketId), squash(t.claimNo)].filter(Boolean));
    const add = (f) => { if (f) fs.push(f); };
    add(field("Ticket", t.ticketId, 3)); add(field("Claim no.", t.claimNo, 3));
    add(field("Customer", cu.name, 2.5)); add(field("Company", cu.company, 2.5)); add(field("Phone", cu.phone, 2)); add(field("Address", cu.address, 1));
    add(field("Branch", C.branchName(t.branch), 1.5)); add(field("Notes", t.notes, 1));
    for (const m of t.machines || []) { add(field("Machine", [m.model, m.brand].filter(Boolean).join(" "), 2)); add(field("Serial", m.serial, 2)); add(field("Installed by", m.installedBy, 1)); }
    for (const p of ps) { add(field("Part", p.name, 2)); add(field("Part no.", p.number, 2)); add(rest(p, "Details", 1)); }
    add(rest({ chat: t.chat, remark: t.closeRemark, ask: t.removeAsk }, "Chat and notes", 1));
    const st = stage ? stage(t, ps) : "";
    add(field("Status", st, 1));
    out.push({ kind: "claim", id: t.ticketId, ticket: t, parts: ps, fields: fs, exact, rank: t.reopenedAt || t.createdAt || 0, status: st });
  }
  return out;
}
function orderEntries(S, me) {
  const out = [];
  for (const o of O.visibleOrders(S, me)) {
    const cu = o.customer || {}, fs = [], exact = new Set([squash(o.code), squash(o.poNo)].filter(Boolean));
    const add = (f) => { if (f) fs.push(f); };
    add(field("Order", o.code, 3)); add(field("PO no.", o.poNo, 3)); add(field("Customer", cu.name, 2.5)); add(field("Company", cu.company, 2.5)); add(field("Phone", cu.phone, 2)); add(field("Address", cu.address, 1));
    add(field("Branch", C.branchName(o.branch), 1.5)); add(field("Notes", o.notes, 1)); add(field("Type", (o.kind === "po" ? "PO purchase order" : "stock") + (o.intent === "inquiry" ? " inquiry" : " order"), 1));
    for (const l of o.lines || []) { add(field("Part", l.name, 2)); add(field("Part no.", l.number, 2)); add(field("Machine", l.machine, 2)); if (me.role === "spares") add(field("Supplier", [l.supplier].concat(l.asked || [], (l.offers || []).map((x) => x.supplier)).join(" "), 2)); add(field("Brand", O.brandOf(l), 1.5)); }
    add(rest({ n: o.answerNote, d: o.declineReason, l: (o.log || []).map((e) => e.text) }, "History", 1));
    add(field("Status", O.orderStage(o, null, S).label, 1));
    out.push({ kind: "order", id: o.id, order: o, fields: fs, exact, rank: o.updatedAt || o.createdAt || 0 });
  }
  return out;
}
function priceEntries(S) {
  return (S.prices || []).map((r) => ({ kind: "price", id: r.key, row: r, exact: new Set(), rank: r.at || 0,
    fields: [field("Supplier", r.supplier, 3), field("Part no.", r.number, 3), field("Part", r.name, 2), field("Currency", O.curCode(r.cur), 1)].filter(Boolean) }));
}

/**
 * Search everything this person can see. opts.stage(ticket, parts) gives the status text of a claim (the app passes its own wording).
 * Returns the best matches in three lists: claims, orders, prices (prices only for Spares).
 */
export function globalSearch(S, me, query, opts) {
  const o = opts || {}, toks = words(query).map(squash).filter(Boolean), whole = squash(query);
  if (!toks.length) return { claims: [], orders: [], prices: [], query: "" };
  const run = (entries, limit) => entries.map((e) => { const r = score(e, toks, whole); return r ? Object.assign(e, r) : null; }).filter(Boolean)
    .sort((a, b) => b.score - a.score || b.rank - a.rank).slice(0, limit);
  return {
    query,
    claims: run(claimEntries(S, o.stage || ((t, ps) => C.ticketStage(t, ps, Date.now()).label)), o.claims || 12),
    orders: me ? run(orderEntries(S, me), o.orders || 8) : [],
    prices: me && me.role === "spares" ? run(priceEntries(S), o.prices || 6) : [],
  };
}
