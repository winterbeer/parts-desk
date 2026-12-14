// orders.js - the rules of Order master.
// Same idea as core.js: every action is an append-only command and the state is worked out by replaying them.
// It is kept apart from the claim rules on purpose. core.js only hands over commands whose type starts with
// "ord." (an order) or "pl." (Arjun's price list); nothing else in core.js knows about orders.
//
// There are two kinds of order, "origin" below:
//   ho      Delhi (Head Office) asks Arjun to buy parts. Each line's quantity is split in two:
//             stock = taken from Delhi's own stock      ask = requested from Arjun (always qty - stock)
//           Arjun prices the "ask" part, Delhi approves, Arjun purchases and says where and when it arrives,
//           Delhi marks quantities supplied.
//   branch  A branch asks Delhi for parts it does not have (a "request"). Delhi answers per line: how many it has in stock
//           now (avail) and how many will come later (later), and the price each. The branch accepts (which also asks
//           Delhi to dispatch) or declines. Delhi dispatches in as many partial steps as needed, the branch confirms
//           receipt. For the part Delhi does not have, Delhi presses "Ask Arjun": that creates a separate, linked "ho"
//           order (the "parent" field points back) which Arjun prices and buys exactly as above. Because that order
//           belongs to Delhi's branch, branches never receive it: they cannot see Arjun's side at all.
// All counts are worked out from the log; nobody types a total twice.
//
// Secrets: only Arjun may see a supplier's name and the supply price. Everyone else only ever sees quote prices
// (Arjun to Delhi) or Delhi's own price (Delhi to a branch). redact() is an allow-list (fields not listed are
// dropped), and the rules never need the secret fields to replay an order, so a device that never received them
// still shows the right status.

export const HO = "delhi";                                   // the branch id that acts as Head Office
export const ARRIVE_AT = ["" + HL() + "", "Bangalore", "Chennai"];  // suggestions only: any text can be typed
export const HIDDEN = "a supplier";
// Money. A supplier can price in any currency and it is stored exactly as given; what Delhi, a branch or a customer is quoted is INR or USD.
// Nothing is ever converted by the app: Arjun types every amount himself. A price with no currency (everything entered before this) is INR.
export const CURRENCIES = ["INR", "USD", "RMB", "EUR", "RUB", "UAH", "TWD"];       // suggestions: any 2 to 4 letter code can be typed
export const QUOTE_CURRENCIES = ["INR", "USD"];
export const curCode = (v) => { const c = String(typeof v === "string" ? v : "").trim().toUpperCase(), m = c === "CNY" || c === "YUAN" ? "RMB" : c; return /^[A-Z]{2,4}$/.test(m) ? m : "INR"; };
const quoteCur = (v) => (String(typeof v === "string" ? v : "").trim().toUpperCase() === "USD" ? "USD" : "INR");
const curBad = (v) => v != null && v !== "" && !/^[A-Za-z]{2,4}$/.test(String(v).trim());                          // typed something that is not a currency code
const quoteCurBad = (v) => v != null && v !== "" && !QUOTE_CURRENCIES.includes(String(v).trim().toUpperCase());
const SYMBOL = { INR: "₹", USD: "$", EUR: "€", RUB: "₽", UAH: "₴" };
export const fmtMoney = (n, cur) => { const c = curCode(cur), v = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(n); return SYMBOL[c] ? SYMBOL[c] + v : c + " " + v; };
// The wording says the name of the first-priority Spares person (set by the app once it knows the team); "Spares" until then, and on the server.
let SPN = "Spares";
export const setSpares = (name) => { SPN = String(name || "").trim() || "Spares"; };
export const SP = () => SPN;
// Delhi has two people (Nikhil, Vivek). A screen says "Delhi" until one of them has acted on that order or request, then it names the one who last did.
var HUBL = "Delhi"; // what this screen calls the hub desk: Delhi, or Bangalore for the south (var and function: used by constants defined above it)
export function HL() { return HUBL || "Delhi"; }
export function setHubLabel(n) { HUBL = n || "Delhi"; }
let DLR = null; // user id -> first name when that person works at Delhi, else ""
export const setDelhi = (fn) => { DLR = typeof fn === "function" ? fn : null; };
export function DLN(o, s) {
  if (!DLR || !o) return "" + HL() + "";
  const seek = (x) => { for (let i = x.log.length - 1; i >= 0; i--) { const e = x.log[i]; if (e.role === "service") { const n = DLR(e.by); if (n) return n; } } return ""; };
  let n = seek(o);
  if (!n && o.parent && s) { const R = orderOf(s, o.parent.oid); if (R) n = seek(R); }
  return n || hubName(hubOfOrder(o));
}
const ID_RE = /^[A-Za-z0-9_-]{6,40}$/;

export const handles = (type) => typeof type === "string" && (type.startsWith("ord.") || type.startsWith("pl.") || type.startsWith("cm."));
// Two hub desks: Delhi (north) and Bangalore (south). A branch asks its hub (Ludhiana: Delhi; Chennai, Tirupur: Bangalore); a hub is its own head office.
// Orders and people from before 2 Dec 2026 keep the old arrangement (Delhi is the only head office), so old history replays exactly as it was.
export const HUB_FROM = Date.UTC(2026, 11, 2);
export const HUB_DOWN = { ludhiana: "delhi", chennai: "bangalore", tirupur: "bangalore" };
export const hubBranch = (b) => b === "delhi" || b === "bangalore";
const HUB_NAME = { delhi: "Delhi", bangalore: "Bangalore" };
export const hubName = (b) => HUB_NAME[b] || "Delhi";
// same as isPlain in core.js: the plain Bangalore login only raises requests; an order it raises goes straight to the South Spares desk (origin "ho", never a branch request to the hub)
const isPlain = (x) => !!x && x.role === "service" && x.branch === "bangalore" && (x.plain === true || x.dual === false || x.dual === 0 || !!(x.p && x.p.pl === 1));
export const isHO = (x) => !!x && x.role === "service" && (x.branch === HO || (hubBranch(x.branch) && !(x.at < HUB_FROM) && !x.legacy && !isPlain(x))); // legacy: tests that model the old arrangement
export const isBranchUser = (x) => !!x && x.role === "service" && !!x.branch && !isHO(x);
/** The hub desk an order belongs to. */
export const hubOfOrder = (o) => (!o || o.createdAt < HUB_FROM ? HO : hubBranch(o.branch) ? o.branch : HUB_DOWN[o.branch] || HO);
/** North or South Spares: the region of the order's branch, or North once South has forwarded it. */
export const orderRegion = (o) => (o.fwd ? "north" : regionOf(o.parent ? o.parent.branch : o.branch));
const mineHub = (c, o) => isHO(c) && c.branch === hubOfOrder(o);
/** Only the order's own hub desk, and the Spares desk of its region, may act on it. */
function deskGate(s, c) {
  const p = c.p || {}, o = orderOf(s, p.oid) || orderOf(s, p.rid);
  if (!o || o.createdAt < HUB_FROM) return "";
  if (isHO(c) && c.branch !== hubOfOrder(o)) return "This order belongs to the " + hubName(hubOfOrder(o)) + " desk.";
  if (c.role === "spares" && regionOf(c.branch) !== orderRegion(o)) return "This order belongs to the " + (orderRegion(o) === "south" ? "South" : "North") + " Spares desk.";
  return "";
}

const str = (v, max = 300) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const qty = (v) => (Number.isInteger(v) && v >= 1 && v <= 99999 ? v : 0);
const count = (v) => (Number.isInteger(v) && v >= 0 && v <= 99999 ? v : -1); // 0 or more, -1 = not valid
const money = (v) => (typeof v === "number" && isFinite(v) && v > 0 && v <= 1e9 ? Math.round(v * 100) / 100 : 0);
const dateOK = (v) => typeof v === "number" && v > 1577836800000 && v < 4102444800000; // 2020 .. 2100
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);
/** When the PO or enquiry reached us (the date the person entered), else when it was typed in. Ageing counts from here. Orders made before this
    date existed have none, so they age from when they were created. */
export const openedAt = (o) => o.receivedAt || o.createdAt;
function receivedBad(v, now) {
  if (!Number.isFinite(v) || v <= 0) return "Enter the date you received it";
  if (now != null && v > now + 86400e3) return "The date received cannot be in the future";
  if (now != null && v < now - 730 * 86400e3) return "The date received is too far back";
  return "";
}
/** The identity of a price row (kept in step with addPrice): used to find the "Add a price" action behind a row. */
export const priceKeyOf = (region, supplier, number, name, cur, price) => [region || "north", String(supplier == null ? "" : supplier).trim().toLowerCase(), normNum(number) || String(name == null ? "" : name).trim().toLowerCase(), curCode(cur), price].join("|");
export const normNum = (s) => String(s == null ? "" : s).toUpperCase().replace(/[^A-Z0-9]/g, "");
/** How well a part sells: asked for on every new inquiry and order, so Spares knows how much to stock. */
export const SELLS = { low: "Low selling", moderate: "Moderate selling", high: "High selling" };
const sellsOf = (v) => (Object.prototype.hasOwnProperty.call(SELLS, v) ? v : "");
const recOf = (v) => (Number.isInteger(v) && v >= 1 && v <= 99999 ? v : null);
/** A new part must say its brand, a recommended quantity and how well it sells. Older orders and parts do not have these, so only new actions are held to it. */
function needsDetail(l, at) {
  if (!str(l.brand, 60)) return at + "enter the brand";
  if (!recOf(l.recQty)) return at + "enter the recommended quantity";
  if (!sellsOf(l.sells)) return at + "choose Low, Moderate or High selling";
  return "";
}
const low = (s) => String(s == null ? "" : s).trim().toLowerCase();
const pieces = (n) => n + (n === 1 ? " part" : " parts");

export const ACTION = {
  "ord.create": "New order", "ord.quote": "Quote", "ord.approve": "Quote approved", "ord.reject": "Quote rejected",
  "ord.purchase": "Purchase details", "ord.supply": "Parts supplied", "ord.cancel": "Order cancelled", "pl.add": "Price added", "pl.remove": "Price removed",
  "ord.answer": "" + HL() + "'s answer", "ord.accept": "Price accepted", "ord.decline": "Price declined", "ord.receive": "Parts received", get "ord.escalate"() { return "Asked " + SP(); }, "ord.sourcing": "Asked the supplier", "ord.convert": "Converted to an order", "ord.arrived": "Shipment arrived", "ord.update": "Status update", "ord.edit": "Order edited", "ord.urgent": "Urgent flag", "ord.close": "Order closed", "ord.msg": "New message", "ord.remove": "Delete order", "ord.remove_answer": "Answer to delete", "ord.restore": "Restore order",
};
/* Whose desk each action lands on (merged into core.js ALERT_TYPES). Keep sw.js in step.
   An order of a branch never rings Spares (see skipSpares), and the worker sends a branch's own actions to ' + HL() + '. */
export const ALERTS = {
  spares: ["ord.forward", "ord.create", "ord.escalate", "ord.approve", "ord.reject", "ord.cancel", "ord.convert", "ord.update", "ord.edit", "ord.msg", "ord.urgent", "ord.close"],
  service: ["ord.create", "ord.quote", "ord.purchase", "ord.arrived", "ord.answer", "ord.accept", "ord.decline", "ord.supply", "ord.cancel", "ord.convert", "ord.update", "ord.remove", "ord.edit", "ord.msg", "ord.urgent", "ord.close"],
};

const getOrders = (s) => s.orders || {};
const BAD_ID = new Set(["__proto__", "constructor", "prototype"]);
const idOK = (v) => typeof v === "string" && ID_RE.test(v) && !BAD_ID.has(v);
export const regionOf = (b) => (b === "bangalore" || b === "chennai" || b === "tirupur" ? "south" : "north"); // same table as REGION in core.js
export const orderOf = (s, id) => (typeof id === "string" && Object.prototype.hasOwnProperty.call(getOrders(s), id) ? getOrders(s)[id] : null);
const orders = (s) => s.orders || (s.orders = {});
const prices = (s) => s.prices || (s.prices = []);
const removedOf = (s, id) => (s.removedOrders && typeof id === "string" && Object.prototype.hasOwnProperty.call(s.removedOrders, id) ? s.removedOrders[id] : null);
/** Set an order aside (with the orders asked of Spares for it and their supplier prices) so it can be restored. */
function removeOrderNow(s, o, c, info) {
  const kids = Object.values(getOrders(s)).filter((x) => x.parent && x.parent.oid === o.id), ids = [o.id].concat(kids.map((x) => x.id));
  (s.removedOrders || (s.removedOrders = {}))[o.id] = Object.assign({ order: Object.assign({}, o, { removeAsk: null }), kids, prices: prices(s).filter((r) => ids.includes(r.oid)), removedAt: c.at, removedBy: c.by }, info);
  for (const id of ids) delete orders(s)[id];
  s.prices = prices(s).filter((r) => !ids.includes(r.oid));
}
export const liveLines = (o) => o.lines.filter((l) => !l.cancelled);
const lineOf = (o, id) => o.lines.find((l) => l.id === id);
const doneQty = (l) => l.suppliedStock + l.suppliedBought;
const commit = (l) => l.stock + l.ask; // what will be supplied (for a request: avail + later)

/** The line on Arjun's side that a request line was passed on to (null on devices that never receive it). */
export const linkedLine = (s, l) => { const p = l.link && orderOf(s, l.link.oid); return (p && lineOf(p, l.link.lid)) || null; };
/** Has Arjun bought what Delhi needs for this request line? */
export const readyBought = (s, l) => { const pl = linkedLine(s, l); return !!pl && !pl.cancelled && pl.bstatus === "purchased"; };
/** Has Spares confirmed the shipment for this request line arrived? Only then may Delhi dispatch the bought parts. */
export const arrivedBought = (s, l) => { const pl = linkedLine(s, l); return !!pl && !pl.cancelled && pl.bstatus === "purchased" && !!pl.arrivedAt; };

export const isLineDone = (l, o, s) => isDone(l, o, s);
function isDone(l, o, s) {
  if (o.origin === "branch") return l.answered && l.received === commit(l);
  if (o.parent) { // Arjun's side of a request: finished when Delhi has passed everything on to the branch
    const R = s && orderOf(s, o.parent.oid), rl = R && lineOf(R, l.parentLine);
    return l.bstatus === "purchased" && (rl ? rl.suppliedBought >= l.ask : true);
  }
  return l.suppliedStock === l.stock && l.suppliedBought === l.ask;
}

export const LINE_ST = {
  none: "From " + HL() + " stock", get asked() { return "Waiting for " + SP() + " to ask the supplier"; }, get sourcing() { return "With the supplier: " + SP() + " to quote"; }, declined: "Not accepted", quoted: "Quote ready", get rejected() { return "Rejected: " + SP() + " to requote"; },
  get approved() { return "Approved: " + SP() + " to purchase"; }, purchased: "Purchased", get linked() { return "Asked of " + SP(); },
};

const stamp = (l, k, c) => { const t = l.t || (l.t = {}); if (!t[k]) t[k] = c.at; }; // when a line first reached each step (for the step-time summary); replayed from history like everything else
function log(o, c, text) {
  o.log.push({ at: c.at, sat: c.sat || null, by: c.by, role: c.role, text });
  o.updatedAt = c.at; o.pending = !c.sat;
}

/* ---------- the price list: every supplier price Arjun has entered ---------- */
// One row per supplier, part and price, dated with when the supplier QUOTED it. The same price again changes nothing (it keeps its original date, so
// everyone can see how long that price has stood); a different price is a new, newer row and the old one stays as history. A price never expires:
// it stands until the supplier says it changed.
function addPrice(s, r, c) {
  const cur = curCode(r.cur), rows = prices(s), region = r.region || "north", key = [region, low(r.supplier), normNum(r.number) || low(r.name), cur, r.price].join("|"), at = r.at || c.at; // north and south keep separate price lists
  if ((s.priceGone || {})[key]) return; // Management removed this price for good: it does not come back
  const hit = rows.find((x) => x.key === key);
  if (hit) { hit.at = Math.min(hit.at, at); hit.seen++; return; }
  rows.push({ key, region, supplier: r.supplier, number: r.number, name: r.name, qty: r.qty, price: r.price, cur, at, seen: 1, src: r.src, oid: r.oid || null });
}
// The date a supplier quoted a price. A date of today (or later) means "just now": the date picker gives noon, which must not make a price typed in the afternoon look older than one typed in the morning.
const quotedAt = (date, now) => (dateOK(date) ? (date >= now || new Date(date).toISOString().slice(0, 10) === new Date(now).toISOString().slice(0, 10) ? now : date) : 0);
/** A price Arjun gave when raising a claim with a supplier (called from core.js). */
export const priceFromClaim = (s, row, c) => addPrice(s, Object.assign({ src: "claim" }, row), c);

/* ---------- helpers for the rules ---------- */
// Arjun usually asks 4 or 5 suppliers for one part. Every supplier's price is kept (offers), one is marked best, and that one is what the quote is built from.
// Offers, the suppliers asked and the best one are private to Spares: the copies sent to everyone else carry none of it.
function offersOf(q) {
  const list = q.offers;
  if (!list.length || list.length > 12) return { error: "Give 1 to 12 supplier prices for each part" };
  const offers = [];
  for (const x of list) {
    if (!x || !str(x.supplier, 80)) return { error: "Every supplier price needs the supplier" };
    if (!money(x.price)) return { error: "Every supplier price needs a price" };
    if (curBad(x.cur)) return { error: "Enter each supplier's currency as a code, for example USD or RMB" };
    offers.push({ supplier: str(x.supplier, 80), price: money(x.price), cur: curCode(x.cur), note: str(x.note, 120) });
  }
  const best = q.best == null ? 0 : q.best;
  if (!Number.isInteger(best) || best < 0 || best >= offers.length) return { error: "Choose the best offer" };
  return { offers, best };
}
const askedNames = (p) => (Array.isArray(p.suppliers) ? p.suppliers : [p.supplier]).map((x) => str(x, 80)).filter(Boolean).slice(0, 12);
const buyable = (o, s) => (l) => l.bstatus === "approved" || (l.bstatus === "purchased" && !isDone(l, o, s));      // approved, or bought and not yet finished (its details may change)
const awaiting = (o, s) => (l) => l.bstatus === "purchased" && !l.arrivedAt && !isDone(l, o, s);                   // bought, shipment not yet confirmed as arrived
const pick = (o, p, pred) => (Array.isArray(p.lids) ? p.lids.map((id) => lineOf(o, id)) : liveLines(o).filter(pred)); // the parts one purchase or one shipment covers
const needOrder = (s, p) => orderOf(s, p && p.oid);
const askable = (l) => !l.cancelled && l.ask > 0;
const myRequest = (o, c) => !!o && o.origin === "branch" && c.role === "service" && c.branch === o.branch;
const HO_ONLY = "That order is a request from a branch: the supplier steps do not apply to it";

/** Can this part still be cancelled? Nothing supplied, and Arjun has not purchased it. */
export function canCancel(l, s) {
  if (l.cancelled || doneQty(l) > 0 || l.bstatus === "purchased") return false;
  return !(s && l.link && readyBought(s, l));
}

function newLine(o, l, own) {
  const q = qty(l.qty), st = own ? (l.stock == null ? 0 : l.stock) : 0;
  return { id: l.lid, number: str(l.number, 80), name: str(l.name, 120), machine: str(l.machine, 120), qty: q, stock: st, ask: own ? q - st : 0,
    bstatus: own && q > st ? "asked" : "none", suppliedStock: 0, suppliedBought: 0, cancelled: false, answered: own, price: null, received: 0, link: null, parentLine: null,
    supplier: "", supply: null, quote: null, rejectReason: "", purchaseNo: "", arriveAt: "", expected: null, purchaseNote: "", arrivedAt: null, supplyCur: "INR", quoteCur: "INR", priceCur: "INR", asked: [], offers: [], best: null, brand: str(l.brand, 60), update: null, recQty: recOf(l.recQty), sells: sellsOf(l.sells) };
}
const orderBase = (id, p, c, origin, branch) => ({
  id, code: "ORD-" + id.slice(-5).toUpperCase(), origin, kind: p.kind, poNo: p.kind === "po" ? str(p.poNo, 40) : "", intent: p.intent === "inquiry" ? "inquiry" : "order", urgent: p.urgent === true ? { by: c.by, at: c.at } : null, receivedAt: Number.isFinite(p.receivedAt) ? p.receivedAt : null,
  customer: { name: str(p.customer && p.customer.name, 120), phone: str(p.customer && p.customer.phone, 30), company: str(p.customer && p.customer.company, 120), address: str(p.customer && p.customer.address, 300) },
  notes: str(p.notes, 500), branch, forBranch: origin === "ho" ? (/^[a-z]{3,20}$/.test(String(p.forBranch || "")) ? p.forBranch : branch) : branch, createdAt: c.at, createdBy: c.by, sentAt: c.sat || null, lines: [], log: [], parent: null,
  answered: origin === "ho", answeredAt: null, answerNote: "", accepted: origin === "ho", acceptedAt: null, declined: false, declineReason: "",
});

/** The part of an order's header and lines that Delhi and a branch both send when raising one. */
function checkHeader(p) {
  if (p.intent != null && p.intent !== "inquiry" && p.intent !== "order") return "Choose inquiry or order";
  if (p.kind !== "po" && p.kind !== "stock") return "Choose PO or Stock";
  if (p.kind === "po") {
    if (!str(p.poNo, 40)) return "Enter the PO number";
    if (!str(p.customer && p.customer.name, 120)) return "Enter the customer name";
  }
  if (!Array.isArray(p.lines) || p.lines.length < 1) return "Add at least one part";
  if (p.lines.length > 30) return "At most 30 parts per order";
  return "";
}

/** What an edit would change on an order, or why it cannot be made. Used by both the check and the run, so they always agree. */
function editOf(o, p, strict, c) {
  const out = { error: "", changes: [], fix: [], add: [], poNo: null, customer: null, notes: null, receivedAt: null }, own = o.origin === "ho";
  const bad = (m) => { out.error = m; return out; };
  if ("poNo" in p && o.kind === "po") {
    const v = str(p.poNo, 40); if (!v) return bad("Enter the PO number");
    if (v !== o.poNo) { out.poNo = v; out.changes.push("PO number " + (o.poNo || "-") + " to " + v); }
  }
  if (p.customer != null && o.kind === "po") {
    if (typeof p.customer !== "object") return bad("Invalid customer");
    const cu = Object.assign({}, o.customer);
    for (const [k, n, w] of [["name", 120, "customer name"], ["phone", 30, "phone"], ["company", 120, "company"], ["address", 300, "address"]]) {
      if (!(k in p.customer)) continue;
      const v = str(p.customer[k], n); if (k === "name" && !v) return bad("Enter the customer name");
      if (v !== (cu[k] || "")) { cu[k] = v; out.changes.push(w); }
    }
    if (out.changes.some((t) => ["customer name", "phone", "company", "address"].includes(t))) out.customer = cu;
  }
  if ("notes" in p) { const v = str(p.notes, 500); if (v !== (o.notes || "")) { out.notes = v; out.changes.push("notes"); } }
  if (p.receivedAt != null) {
    const m = receivedBad(p.receivedAt, c && c.at); if (m) return bad(m);
    if (isoDay(p.receivedAt) !== isoDay(openedAt(o))) { out.receivedAt = p.receivedAt; out.changes.push("date received " + isoDay(openedAt(o)) + " to " + isoDay(p.receivedAt)); }
  }
  const editable = (l) => !l.cancelled && !l.link && (own ? (l.bstatus === "asked" || l.bstatus === "none") && doneQty(l) === 0 : !o.answered);
  const row = (l, at) => {
    if (!l || typeof l !== "object") return at + "invalid part";
    if (!str(l.number, 80) && !str(l.name, 120)) return at + "enter a part number or a part name";
    const q = qty(l.qty); if (!q) return at + "enter a quantity of 1 or more";
    const st = !own || l.stock == null ? 0 : l.stock;
    if (!Number.isInteger(st) || st < 0 || st > q) return at + "" + HL() + " stock cannot be more than the quantity";
    return "";
  };
  if (p.lines != null) {
    if (!Array.isArray(p.lines)) return bad("Invalid parts");
    const seen = new Set();
    for (const e of p.lines) {
      const l = e && lineOf(o, e.lid), nm = l ? l.name || l.number : "part", at = nm + ": ";
      if (!l || seen.has(e.lid)) return bad("Part not found");
      seen.add(e.lid);
      if (!editable(l)) return bad(at + (own ? "it is already quoted or supplied, so it can no longer be changed" : "" + HL() + " has answered, so it can no longer be changed"));
      const m = row(e, at); if (m) return bad(m);
      const n = { l, recQty: "recQty" in e ? recOf(e.recQty) : l.recQty == null ? null : l.recQty, sells: "sells" in e ? sellsOf(e.sells) : l.sells || "", number: str(e.number, 80), name: str(e.name, 120), machine: str(e.machine, 120), brand: str(e.brand, 60), qty: qty(e.qty), stock: own ? (e.stock == null ? 0 : e.stock) : 0 };
      if (strict && c && (c.role === "spares" || c.role === "manager") && (n.recQty !== (l.recQty == null ? null : l.recQty) || n.sells !== (l.sells || ""))) return bad(at + "only " + HL() + " or the branch that raised it can change the recommended quantity and how it sells");
      const same = n.number === l.number && n.name === l.name && n.machine === (l.machine || "") && n.brand === (l.brand || "") && n.recQty === (l.recQty == null ? null : l.recQty) && n.sells === (l.sells || "") && n.qty === l.qty && n.stock === (own ? l.stock : 0);
      if (!same) { out.fix.push(n); out.changes.push("changed " + (l.name || l.number)); }
    }
  }
  if (p.add != null) {
    if (!Array.isArray(p.add)) return bad("Invalid parts");
    if (strict && p.add.length && c && (c.role === "spares" || c.role === "manager")) return bad("Only " + HL() + " or the branch that raised the order can add parts");
    if (!own && o.answered && p.add.length) return bad("" + HL() + " has answered, so parts cannot be added. Send a new request");
    if (o.lines.length + p.add.length > 30) return bad("At most 30 parts per order");
    const seen = new Set(o.lines.map((l) => l.id));
    for (const l of p.add) {
      if (!l || !idOK(l.lid) || seen.has(l.lid)) return bad("Invalid part id");
      seen.add(l.lid);
      const m = row(l, "New part: ") || (strict ? needsDetail(l, "New part: ") : ""); if (m) return bad(m);
      out.add.push(l); out.changes.push("added " + (str(l.name, 120) || str(l.number, 80)) + " x" + qty(l.qty));
    }
  }
  return out;
}

const RULES = {
  // Delhi raises an order for Arjun (lines carry how many come from Delhi's own stock), or a branch raises a request to Delhi.
  "ord.create": {
    who: "ho_or_branch",
    check(s, p, c, strict) {
      if (!idOK(p.oid)) return "Invalid order id";
      if (orderOf(s, p.oid)) return "Duplicate order id";
      const h = checkHeader(p);
      if (h) return h;
      if (strict && (p.kind === "po" || p.intent === "inquiry")) { const m = p.receivedAt == null ? "Enter the date you received the " + (p.intent === "inquiry" ? "enquiry" : "PO") : receivedBad(p.receivedAt, c.at); if (m) return m; }
      const own = isHO(c) || isPlain(c), seen = new Set();
      let asks = 0;
      for (const l of p.lines) {
        if (!l || !idOK(l.lid) || seen.has(l.lid)) return "Invalid part id";
        seen.add(l.lid);
        if (!str(l.number, 80) && !str(l.name, 120)) return "Every part needs a part number or a part name";
        if (strict) { const m = needsDetail(l, (str(l.name, 120) || str(l.number, 80)) + ": "); if (m) return m; }
        const q = qty(l.qty);
        if (!q) return "Every part needs a quantity of 1 or more";
        const st = l.stock == null || !own ? 0 : l.stock;
        if (!Number.isInteger(st) || st < 0 || st > q) return "" + HL() + " stock cannot be more than the quantity";
        if (q > st) asks++;
      }
      if (own && !asks) return "All of this is in " + HL() + " stock, so there is nothing to ask " + SP();
      return "";
    },
    run(s, p, c) {
      const own = isHO(c) || isPlain(c), o = orders(s)[p.oid] = orderBase(p.oid, p, c, own ? "ho" : "branch", c.branch);
      for (const l of p.lines) o.lines.push(newLine(o, l, own));
      const n = o.lines.reduce((a, l) => a + l.qty, 0);
      const inq = o.intent === "inquiry";
      if (o.urgent) log(o, c, "Marked URGENT");
      log(o, c, own ? (inq ? "Inquiry raised (price only): " : "Order raised: ") + pieces(n) + (o.kind === "po" ? " for PO " + o.poNo : " for stock") : (inq ? "Inquiry sent to " + HL() + " (price only): " : "Request sent to " + HL() + ": ") + pieces(n) + (o.kind === "po" ? " for PO " + o.poNo : " for stock"));
    },
  },

  // Delhi answers a branch's request: per part, how many it has now (avail), how many will come later (later) and the price each.
  "ord.answer": {
    who: "ho",
    check(s, p, c, strict) {
      const o = needOrder(s, p);
      if (!o) return "Order not found";
      if (o.origin !== "branch") return "Only a branch request needs an answer";
      if (o.accepted) return "The branch has already accepted, so the answer can no longer change";
      if (strict && o.declined) return "The branch declined this price. The request is closed";
      const live = liveLines(o);
      if (!live.length) return "The request was cancelled";
      if (quoteCurBad(p.cur)) return "The price is in INR or USD";
      if (!Array.isArray(p.lines) || p.lines.length !== live.length) return "Answer every part of the request";
      const seen = new Set();
      for (const a of p.lines) {
        const l = a && lineOf(o, a.lid);
        if (!l || l.cancelled || seen.has(l.id)) return "Part not found on this request";
        seen.add(l.id);
        const av = count(a.avail), lt = count(a.later);
        if (av < 0 || lt < 0 || av + lt > l.qty) return "In stock now plus coming later cannot be more than the quantity asked";
        if (av < l.suppliedStock) return "Some of this was already supplied from stock";
        if (av + lt > 0 && !money(a.price)) return "Enter a price for every part you can supply";
        if (l.link && lt !== l.ask) {
          if (lt !== 0) return SP() + " was already asked for " + l.ask + " of " + (l.name || l.number) + ": keep it, or set coming later to 0";
          const pl = linkedLine(s, l);
          if (pl && pl.bstatus === "purchased") return SP() + " has already purchased " + (l.name || l.number);
        }
      }
      return "";
    },
    run(s, p, c) {
      const o = needOrder(s, p);
      for (const a of p.lines) {
        const l = lineOf(o, a.lid), lt = a.later;
        if (l.link && lt === 0) { const pl = linkedLine(s, l); if (pl) pl.cancelled = true; l.link = null; } // withdrawing the part from Arjun
        l.stock = a.avail; l.ask = lt; l.price = money(a.price) || null; l.priceCur = quoteCur(p.cur); l.answered = true; l.bstatus = lt > 0 ? "linked" : "none"; stamp(l, "answered", c);
      }
      o.answered = true; o.answeredAt = c.at; o.answerNote = str(p.note, 300); o.declined = false; o.declineReason = "";
      const L = liveLines(o), av = L.reduce((a, l) => a + l.stock, 0), lt = L.reduce((a, l) => a + l.ask, 0);
      log(o, c, "" + HL() + " answered: " + av + " in stock now" + (lt ? ", " + lt + " coming later" : "") + (o.answerNote ? ". " + o.answerNote : ""));
    },
  },

  // The branch accepts Delhi's price, which also asks Delhi to dispatch.
  "ord.accept": {
    who: "owner",
    check(s, p, c, strict) {
      const o = needOrder(s, p);
      if (!o) return "Order not found";
      if (o.origin !== "branch") return "Only a branch request can be accepted";
      if (o.intent === "inquiry") return "This is only an inquiry. Convert it to an order when the customer agrees";
      if (strict && !myRequest(o, c)) return "Only the branch that asked can accept";
      if (strict && o.declined) return "You declined this price. The request is closed";
      if (!o.answered) return "" + HL() + " has not answered yet";
      if (o.accepted) return "Already accepted";
      return liveLines(o).some((l) => commit(l) > 0) ? "" : "" + HL() + " cannot supply any of this";
    },
    run(s, p, c) { const o = needOrder(s, p); o.accepted = true; o.acceptedAt = c.at; o.declined = false; log(o, c, "Branch accepted the price and asked " + HL() + " to dispatch"); },
  },

  // The branch does not agree to the price: it goes back to Delhi, who can answer again or cancel.
  "ord.decline": {
    who: "owner",
    check(s, p, c, strict) {
      const o = needOrder(s, p);
      if (!o) return "Order not found";
      if (o.origin !== "branch") return "Only a branch request can be declined";
      if (strict && !myRequest(o, c)) return "Only the branch that asked can decline";
      if (!o.answered) return "" + HL() + " has not answered yet";
      if (o.accepted) return "Already accepted";
      return o.declined ? "Already declined" : "";
    },
    run(s, p, c) { const o = needOrder(s, p); o.declined = true; o.declineReason = str(p.reason, 200); log(o, c, "Branch did not accept the price" + (o.declineReason ? ": " + o.declineReason : "")); },
  },

  // The branch says how many it has received of a part (several times if it arrives in parts).
  "ord.receive": {
    who: "owner",
    check(s, p, c, strict) {
      const o = needOrder(s, p);
      if (!o) return "Order not found";
      if (o.origin !== "branch") return "Only a branch request can be marked received";
      if (strict && !myRequest(o, c)) return "Only the branch that asked can confirm receipt";
      const l = lineOf(o, p.lid);
      if (!l || l.cancelled) return "Part not found on this request";
      const n = qty(p.qty);
      if (!n) return "Enter a quantity of 1 or more";
      return n > doneQty(l) - l.received ? "Only " + (doneQty(l) - l.received) + " were sent and not yet marked received" : "";
    },
    run(s, p, c) { const o = needOrder(s, p), l = lineOf(o, p.lid); l.received += p.qty; log(o, c, "Branch received " + p.qty + " x " + (l.name || l.number)); },
  },

  // Delhi asks Arjun for the part of a request it cannot give from stock. This creates a separate order for Arjun, linked to the request.
  "ord.escalate": {
    who: "ho",
    check(s, p, c, strict) {
      const R = orderOf(s, p.rid);
      if (!R) return "Request not found";
      if (R.origin !== "branch") return "Only a branch request can be passed on";
      if (!R.answered) return "Answer the branch first";
      if (strict && R.declined) return "The branch declined this price. The request is closed";
      if (!idOK(p.oid)) return "Invalid order id";
      if (orderOf(s, p.oid)) return "Duplicate order id";
      if (!Array.isArray(p.lines) || !p.lines.length || p.lines.length > 30) return "Choose the parts to ask " + SP() + " for";
      const seenR = new Set(), seenL = new Set();
      for (const x of p.lines) {
        const l = x && lineOf(R, x.rl);
        if (!l || l.cancelled || seenR.has(l.id)) return "Part not found on this request";
        seenR.add(l.id);
        if (!idOK(x.lid) || seenL.has(x.lid)) return "Invalid part id";
        seenL.add(x.lid);
        if (l.ask < 1) return (l.name || l.number) + ": nothing is marked as coming later";
        if (l.link) return (l.name || l.number) + " was already passed on to " + SP();
      }
      return "";
    },
    run(s, p, c) {
      const R = orderOf(s, p.rid), P = orders(s)[p.oid] = orderBase(p.oid, { kind: R.kind, poNo: R.poNo, customer: R.customer, notes: R.notes, receivedAt: R.receivedAt }, c, "ho", hubOfOrder(R));
      P.parent = { oid: R.id, code: R.code, branch: R.branch }; P.intent = R.intent === "inquiry" ? "inquiry" : "order"; P.forBranch = R.branch;
      for (const x of p.lines) {
        const l = lineOf(R, x.rl), pl = newLine(P, { lid: x.lid, number: l.number, name: l.name, machine: l.machine, qty: l.ask, stock: 0 }, true);
        pl.parentLine = l.id; P.lines.push(pl); l.link = { oid: P.id, lid: pl.id };
      }
      log(P, c, "Asked Spares on behalf of request " + R.code + ": " + pieces(P.lines.reduce((a, l) => a + l.qty, 0)));
      log(R, c, "" + HL() + " asked Spares for " + pieces(P.lines.reduce((a, l) => a + l.qty, 0)));
    },
  },

  // The customer agreed: an inquiry becomes an order, with everything already entered. On Delhi's own order the quotes already sent count as approved
  // (the customer agreed to that price). On a branch request the branch's acceptance is recorded too. Parts Spares was asked about carry on as normal.
  "ord.convert": {
    who: "ho_or_owner",
    check(s, p, c, strict) {
      const o = needOrder(s, p);
      if (!o) return "Order not found";
      if (o.parent) return "Convert the branch's request instead";
      if (o.intent !== "inquiry") return "This is already an order";
      if (o.origin === "ho" && strict && !mineHub(c, o)) return "Only " + HL() + " can convert this inquiry";
      if (o.origin === "branch" && strict && !mineHub(c, o) && !myRequest(o, c)) return "Only " + HL() + " or the branch that asked can convert it";
      if (!liveLines(o).length) return "The inquiry was cancelled";
      if (strict && o.declined) return "The branch declined the price. The request is closed";
      if (o.origin === "branch" && o.answered && !liveLines(o).some((l) => commit(l) > 0)) return "" + HL() + " cannot supply any of this";
      return "";
    },
    run(s, p, c) {
      const o = needOrder(s, p), approve = (x) => { for (const l of liveLines(x)) if (l.bstatus === "quoted") { l.bstatus = "approved"; stamp(l, "approved", c); } };
      o.intent = "order"; o.convertedAt = c.at;
      if (o.origin === "ho") approve(o);
      else {
        if (o.answered && !o.accepted) { o.accepted = true; o.acceptedAt = c.at; o.declined = false; }
        for (const l of liveLines(o)) if (l.link) { const P = orderOf(s, l.link.oid); if (P && P.intent === "inquiry") { P.intent = "order"; P.convertedAt = c.at; approve(P); log(P, c, "Converted to an order: the customer agreed"); } }
      }
      log(o, c, "Converted to an order: the customer agreed");
    },
  },

  // Step 1 for Arjun: he asks the supplier for the price. Only after this can he send a quote. The supplier's name stays with him.
  "ord.sourcing": {
    who: "spares",
    check(s, p) {
      const o = needOrder(s, p);
      if (!o) return "Order not found";
      if (o.origin !== "ho") return HO_ONLY;
      if (!askedNames(p).length) return "Enter the supplier you asked";
      const targets = Array.isArray(p.lids) ? p.lids.map((id) => lineOf(o, id)) : liveLines(o).filter((l) => l.bstatus === "asked");
      if (!targets.length || targets.some((l) => !l)) return "Part not found on this order";
      for (const l of targets) if (!askable(l) || l.bstatus !== "asked") return (l.name || l.number) + " is not waiting to be asked";
      return "";
    },
    run(s, p, c) {
      const o = needOrder(s, p), names = askedNames(p).filter((x) => x !== HIDDEN);
      const targets = Array.isArray(p.lids) ? p.lids.map((id) => lineOf(o, id)) : liveLines(o).filter((l) => l.bstatus === "asked");
      for (const l of targets) { l.bstatus = "sourcing"; stamp(l, "sourcing", c); if (names.length) { l.asked = names; l.supplier = names[0]; } }
      log(o, c, "Asked " + (askedNames(p).length > 1 ? "the suppliers" : "the supplier") + " for " + pieces(targets.length));
    },
  },

  // Arjun prices what Delhi asked for. supplier and supply are his alone; quote is what Delhi sees and approves.
  "ord.quote": {
    who: "spares",
    check(s, p, c, strict) {
      const o = needOrder(s, p);
      if (!o) return "Order not found";
      if (o.origin !== "ho") return HO_ONLY;
      if (!Array.isArray(p.quotes) || !p.quotes.length) return "Enter a price for at least one part";
      const seen = new Set();
      for (const q of p.quotes) {
        const l = q && lineOf(o, q.lid);
        if (!l) return "Part not found on this order";
        if (seen.has(l.id)) return "A part appears twice";
        seen.add(l.id);
        if (!askable(l)) return "Nothing was asked from " + SP() + " for that part";
        if (strict && l.bstatus === "asked") return "Ask the supplier first, then send the quote";
        if (!["asked", "sourcing", "quoted", "rejected"].includes(l.bstatus)) return 'Not possible while the part is "' + LINE_ST[l.bstatus] + '"';
        const off = Array.isArray(q.offers) ? offersOf(q) : null, sup = str(q.supplier, 80);
        if (off && off.error) return off.error;
        if (!off && !sup) return "Enter the supplier for every part";
        if (!money(q.quote)) return "Enter a quote price for every part";
        if (!off && sup !== HIDDEN && !money(q.supply)) return "Enter the supply price for every part"; // HIDDEN: the copy Delhi receives has no supply price
        if (!off && curBad(q.supplyCur)) return "Enter the supplier's currency as a code, for example USD or RMB";
        if (quoteCurBad(q.quoteCur)) return "A quote is in INR or USD";
      }
      return "";
    },
    run(s, p, c) {
      const o = needOrder(s, p);
      for (const q of p.quotes) {
        const l = lineOf(o, q.lid), sup = str(q.supplier, 80), real = sup !== HIDDEN, off = Array.isArray(q.offers) ? offersOf(q) : null;
        l.quote = money(q.quote); l.quoteCur = quoteCur(q.quoteCur); l.bstatus = "quoted"; stamp(l, "quoted", c); l.rejectReason = "";
        if (off) { // every supplier's price is kept and goes into the price list; the best one is what this quote is built from
          l.offers = off.offers; l.best = off.best; const b = off.offers[off.best];
          l.supplier = b.supplier; l.supply = b.price; l.supplyCur = b.cur;
          for (const x of off.offers) addPrice(s, { supplier: x.supplier, number: l.number, name: l.name, qty: l.ask, price: x.price, cur: x.cur, src: "order", oid: o.id, region: orderRegion(o) }, c);
        } else if (real) {
          l.supplier = sup; l.supply = money(q.supply); l.supplyCur = curCode(q.supplyCur);
          addPrice(s, { supplier: sup, number: l.number, name: l.name, qty: l.ask, price: l.supply, cur: l.supplyCur, src: "order", oid: o.id, region: orderRegion(o) }, c);
        }
      }
      log(o, c, "Sent a quote for " + pieces(p.quotes.length));
    },
  },

  "ord.approve": {
    who: "ho",
    check(s, p) {
      const o = needOrder(s, p);
      if (!o) return "Order not found";
      if (o.origin !== "ho") return HO_ONLY;
      if (o.intent === "inquiry") return "This is only an inquiry. Press Convert to order when the customer agrees";
      return liveLines(o).some((l) => l.bstatus === "quoted") ? "" : "There is no quote waiting for approval";
    },
    run(s, p, c) {
      const o = needOrder(s, p); let n = 0;
      for (const l of liveLines(o)) if (l.bstatus === "quoted") { l.bstatus = "approved"; stamp(l, "approved", c); n++; }
      log(o, c, "" + HL() + " approved the quote for " + pieces(n));
    },
  },

  "ord.reject": {
    who: "ho",
    check(s, p) {
      const o = needOrder(s, p);
      if (!o) return "Order not found";
      if (o.origin !== "ho") return HO_ONLY;
      return liveLines(o).some((l) => l.bstatus === "quoted") ? "" : "There is no quote waiting for an answer";
    },
    run(s, p, c) {
      const o = needOrder(s, p); let n = 0;
      for (const l of liveLines(o)) if (l.bstatus === "quoted") { // not accepted: those parts are closed, no new quote and no discount round
        l.bstatus = "declined"; l.rejectReason = str(p.reason, 200); l.cancelled = true; n++;
        if (o.parent) { const R = orderOf(s, o.parent.oid), rl = R && lineOf(R, l.parentLine); if (rl && rl.link && rl.link.oid === o.id) rl.link = null; } // Delhi can ask again or revise the request
      }
      log(o, c, "" + HL() + " did not accept the quote for " + pieces(n) + (str(p.reason, 200) ? ": " + str(p.reason, 200) : ""));
    },
  },

  // Arjun says it is bought, where it arrives and when (tentative). Sent again later, it updates the date.
  "ord.purchase": {
    who: "spares",
    check(s, p) {
      const o = needOrder(s, p);
      if (!o) return "Order not found";
      if (o.origin !== "ho") return HO_ONLY;
      if (!str(p.purchaseNo, 60)) return "Enter the purchase number";
      if (!str(p.arriveAt, 40)) return "Enter where it arrives";
      if (!dateOK(p.expected)) return "Enter the expected date";
      const t = pick(o, p, buyable(o, s));
      if (Array.isArray(p.lids)) return t.length && t.every((l) => l && !l.cancelled && buyable(o, s)(l)) ? "" : "Pick the parts this purchase covers";
      return t.length ? "" : "Nothing approved is waiting to be purchased";
    },
    run(s, p, c) {
      const o = needOrder(s, p); let n = 0;
      for (const l of pick(o, p, buyable(o, s))) {
        l.bstatus = "purchased"; stamp(l, "purchased", c); l.purchaseNo = str(p.purchaseNo, 60); l.arriveAt = str(p.arriveAt, 40); l.expected = p.expected; l.purchaseNote = str(p.note, 300); n++;
      }
      log(o, c, "Purchased " + pieces(n) + ": arriving " + str(p.arriveAt, 40) + " around " + isoDay(p.expected));
    },
  },

  // Arjun says the shipment has reached the port. Until he does, nobody can mark the bought parts supplied or received.
  "ord.arrived": {
    who: "spares",
    check(s, p) {
      const o = needOrder(s, p);
      if (!o) return "Order not found";
      if (o.origin !== "ho") return HO_ONLY;
      if (p.date != null && !dateOK(p.date)) return "Enter the day it arrived";
      const t = pick(o, p, awaiting(o, s));
      if (Array.isArray(p.lids)) return t.length && t.every((l) => l && !l.cancelled && awaiting(o, s)(l)) ? "" : "Pick the parts that arrived";
      return t.length ? "" : "There is no shipment waiting to be marked arrived";
    },
    run(s, p, c) {
      const o = needOrder(s, p); let n = 0, where = "";
      for (const l of pick(o, p, awaiting(o, s))) { l.arrivedAt = quotedAt(p.date, c.at) || c.at; where = l.arriveAt; n++; }
      log(o, c, "Shipment received" + (where ? " at " + where : "") + " for " + pieces(n) + (str(p.note, 200) ? " (" + str(p.note, 200) + ")" : ""));
    },
  },

  // A short status message for the people waiting: "parts received, handed to Delhi", "delayed"... Spares writes it on Delhi's orders (it also lands on the branch's
  // request that the order was raised for); Delhi writes it on a branch's request. It covers the whole order or only the parts picked. Nothing in it is secret.
  "ord.update": {
    who: "ho_or_spares",
    check(s, p, c, strict) {
      const o = orderOf(s, p.oid), R = o ? (o.parent ? orderOf(s, o.parent.oid) : null) : orderOf(s, p.rid);
      if (!o && !R) return "Order not found";
      if (!str(p.text, 300)) return "Write the update";
      if (strict) {
        if (!o) return "Order not found";
        if (c.role === "spares" && o.origin !== "ho") return HO_ONLY;
        if (!liveLines(o).length) return "That order was cancelled";
      }
      if (o && Array.isArray(p.lids) && (!p.lids.length || p.lids.some((id) => { const l = lineOf(o, id); return !l || l.cancelled; }))) return "Pick the parts this update is about";
      return "";
    },
    run(s, p, c) {
      const o = orderOf(s, p.oid), R = o ? (o.parent ? orderOf(s, o.parent.oid) : null) : orderOf(s, p.rid), text = str(p.text, 300), up = { text, at: c.at, by: c.by, role: c.role };
      const mark = (ord, ls) => { for (const l of ls) l.update = up; ord.statusNote = up; return ls; };
      const nm = (l) => l.name || l.number;
      if (o) {
        const ls = mark(o, Array.isArray(p.lids) ? p.lids.map((id) => lineOf(o, id)).filter((l) => l && !l.cancelled) : liveLines(o));
        log(o, c, "Status update" + (ls.length < liveLines(o).length ? " for " + ls.map(nm).join(", ") : "") + ": " + text);
      }
      if (R) {
        const ids = o ? (Array.isArray(p.lids) ? p.lids.map((id) => { const l = lineOf(o, id); return l && l.parentLine; }) : R.lines.filter((l) => l.link && l.link.oid === o.id).map((l) => l.id)) : (Array.isArray(p.rlids) ? p.rlids : null);
        const ls = mark(R, (ids ? ids.map((id) => lineOf(R, id)) : liveLines(R)).filter((l) => l && !l.cancelled));
        log(R, c, "Status update" + (ls.length < liveLines(R).length ? " for " + ls.map(nm).join(", ") : "") + ": " + text);
      }
    },
  },

  // Management deletes test or wrong orders. A closed or cancelled order goes at once; an open one first needs Delhi (or the branch that asked) to agree.
  // It is set aside in s.removedOrders with its history, its supplier prices and the orders asked of Spares on its behalf, and can be restored.
  "ord.remove": {
    who: "manager",
    check(s, p) {
      const o = needOrder(s, p);
      if (!o) return "Order not found";
      if (o.parent) return "Delete the branch's request instead";
      if (!str(p.reason, 300)) return "Write why it is being deleted";
      return o.removeAsk ? "Already waiting for an answer" : "";
    },
    run(s, p, c) {
      const o = needOrder(s, p), reason = str(p.reason, 300), k = orderStage(o, null, s).kind;
      if (k === "done" || k === "cancelled") return removeOrderNow(s, o, c, { reason, by: c.by, at: c.at });
      o.removeAsk = { by: c.by, at: c.at, reason }; o.removeKept = null;
      log(o, c, "Management asks to delete this order: " + reason);
    },
  },
  "ord.remove_answer": {
    who: "ho_or_owner",
    check(s, p, c, strict) {
      const o = needOrder(s, p);
      if (!o) return "Order not found";
      if (!o.removeAsk) return "Management is not asking to delete this order";
      if (p.answer !== "approve" && p.answer !== "decline") return "Choose to approve or keep the order";
      if (strict && !(o.origin === "ho" ? mineHub(c, o) : myRequest(o, c))) return o.origin === "ho" ? "Only " + HL() + " can answer for this order" : "Only the branch that asked can answer";
      return "";
    },
    run(s, p, c) {
      const o = needOrder(s, p), ask = o.removeAsk;
      if (p.answer === "approve") return removeOrderNow(s, o, c, { reason: ask.reason, by: ask.by, at: ask.at, approvedBy: c.by });
      o.removeAsk = null; o.removeKept = { at: c.at, by: c.by, note: str(p.note, 300) };
      log(o, c, "Kept this order" + (str(p.note, 300) ? ": " + str(p.note, 300) : ""));
    },
  },
  "ord.restore": {
    who: "manager",
    check(s, p) { return !removedOf(s, p && p.oid) ? "That order is not in the removed list" : orderOf(s, p.oid) ? "An order with this id already exists" : ""; },
    run(s, p, c) {
      const r = removedOf(s, p.oid);
      orders(s)[r.order.id] = r.order; for (const k of r.kids) orders(s)[k.id] = k; for (const row of r.prices) prices(s).push(row);
      log(r.order, c, "Management restored this order"); delete s.removedOrders[p.oid];
    },
  },

  // Delhi, the branch that asked (on its request) and Management can add to or fix an order later. Spares (Arjun, Dev) cannot: they work through status updates and the supplier steps.
  // Header (PO number, customer, notes) any time. Parts: new ones can be added; an existing one can be fixed until it is quoted (Delhi's order) or until Delhi has answered (a branch's request).
  "ord.edit": {
    who: "edit",
    check(s, p, c, strict) {
      const o = needOrder(s, p);
      if (!o) return "Order not found";
      if (o.parent) return "Edit the branch's request instead";
      if (!liveLines(o).length) return "That order was cancelled";
      if (strict && c.role === "spares") return "Only " + HL() + ", or the branch that raised it, can change these details. Spares updates the status and the supplier steps";
      if (strict && !(c.role === "manager" || (o.origin === "ho" ? mineHub(c, o) : mineHub(c, o) || myRequest(o, c)))) return "You cannot edit this order";
      const d = editOf(o, p, strict, c);
      return d.error || (d.changes.length ? "" : "Nothing was changed");
    },
    run(s, p, c) {
      const o = needOrder(s, p), d = editOf(o, p);
      if (d.poNo != null) o.poNo = d.poNo;
      if (d.customer) o.customer = d.customer;
      if (d.notes != null) o.notes = d.notes;
      if (d.receivedAt != null) o.receivedAt = d.receivedAt;
      const own = o.origin === "ho";
      for (const e of d.fix) { const l = e.l; l.number = e.number; l.name = e.name; l.machine = e.machine; l.brand = e.brand; l.recQty = e.recQty; l.sells = e.sells; l.qty = e.qty; if (own) { l.stock = e.stock; l.ask = e.qty - e.stock; l.bstatus = l.ask > 0 ? "asked" : "none"; } }
      for (const l of d.add) o.lines.push(newLine(o, l, own));
      log(o, c, "Edited: " + d.changes.join("; "));
    },
  },

  // The urgent flag on an order or inquiry. Delhi, Spares, the branch that raised it and Management can raise it or take it off.
  "ord.urgent": {
    who: "edit",
    check(s, p, c, strict) {
      const o = needOrder(s, p);
      if (!o) return "Order not found";
      if (typeof p.on !== "boolean") return "Choose urgent or not urgent";
      if (strict && c.role !== "manager" && !(o.origin === "ho" ? mineHub(c, o) || c.role === "spares" : mineHub(c, o) || myRequest(o, c))) return "You cannot change this order";
      if (p.on === !!o.urgent) return p.on ? "Already marked urgent" : "Not marked urgent";
      return "";
    },
    run(s, p, c) {
      const o = needOrder(s, p);
      o.urgent = p.on ? { by: c.by, at: c.at } : null;
      log(o, c, p.on ? "Marked URGENT" : "Urgent flag removed");
    },
  },

  // Closing an order or PO by hand, for example when it was fulfilled but nobody marked the last step. Reopening puts it back as it was.
  // Delhi, or the branch that raised the request.
  "ord.close": {
    who: "closer",
    check(s, p, c, strict) {
      const o = needOrder(s, p);
      if (!o) return "Order not found";
      if (typeof p.on !== "boolean") return "Choose close or reopen";
      if (p.note != null && typeof p.note !== "string") return "Invalid remark";
      if (strict && c.role === "service" && !mineHub(c, o) && !myRequest(o, c) && !(isBranchUser(c) && c.branch === o.branch)) return "Only " + HL() + ", or the branch that raised this, can close it";
      if (p.on && o.closed) return "Already closed";
      if (!p.on && !o.closed) return "Not closed";
      return "";
    },
    run(s, p, c) {
      const o = needOrder(s, p), note = str(p.note, 300);
      o.closed = p.on ? { by: c.by, at: c.at, note } : null;
      log(o, c, p.on ? "Closed" + (note ? ": " + note : "") : "Reopened");
    },
  },

  // A chat on every order, with photos. Delhi and Spares on Delhi's orders; Delhi and the branch on a branch's request. Management can read it.
  "ord.msg": {
    who: "edit",
    check(s, p, c, strict) {
      const o = needOrder(s, p);
      if (!o) return "Order not found";
      if (strict && !(o.origin === "ho" ? mineHub(c, o) || c.role === "spares" : mineHub(c, o) || myRequest(o, c))) return "You cannot write on this order";
      if (p.img != null && !(Array.isArray(p.img) && p.img.length <= 3 && p.img.every(idOK))) return "Invalid photo";
      return str(p.text, 500) || (Array.isArray(p.img) && p.img.length) ? "" : "Write a message or attach a photo";
    },
    run(s, p, c) {
      const o = needOrder(s, p), text = str(p.text, 500), img = Array.isArray(p.img) ? p.img.slice(0, 3) : [];
      (o.chat || (o.chat = [])).push({ id: c.id, by: c.by, role: c.role, at: c.at, sat: c.sat || null, text, img });
      log(o, c, "Message" + (img.length ? " with " + (img.length === 1 ? "a photo" : img.length + " photos") : "") + (text ? ": " + (text.length > 80 ? text.slice(0, 80) + "..." : text) : ""));
    },
  },

  // Delhi records parts supplied onward: from its own stock, or the bought parts once they have arrived.
  "ord.supply": {
    who: "ho",
    check(s, p, c, strict) {
      const o = needOrder(s, p);
      if (!o) return "Order not found";
      if (o.parent) return "These parts are supplied on the branch's request " + o.parent.code;
      if (o.intent === "inquiry") return "This is only an inquiry. Convert it to an order first";
      if (o.origin === "branch" && !o.accepted) return "The branch has not accepted the price yet";
      const l = lineOf(o, p.lid);
      if (!l) return "Part not found on this order";
      if (l.cancelled) return "That part was cancelled";
      const n = qty(p.qty);
      if (!n) return "Enter a quantity of 1 or more";
      if (p.src === "stock") return n > l.stock - l.suppliedStock ? "Only " + (l.stock - l.suppliedStock) + " left to supply from " + HL() + " stock" : "";
      if (p.src === "bought") {
        if (o.origin === "branch") {
          if (strict && !l.link) return "Ask " + SP() + " for these parts first";
          if (strict && !readyBought(s, l)) return SP() + " has not purchased this part yet";
          if (strict && !arrivedBought(s, l)) return "The shipment has not arrived yet: " + SP() + " confirms it when it does";
        } else if (l.bstatus !== "purchased") return SP() + " has not purchased this part yet";
        else if (strict && !l.arrivedAt) return "The shipment has not arrived yet: " + SP() + " confirms it when it does";
        return n > l.ask - l.suppliedBought ? "Only " + (l.ask - l.suppliedBought) + " bought parts left to supply" : "";
      }
      return "Choose where the parts came from";
    },
    run(s, p, c) {
      const o = needOrder(s, p), l = lineOf(o, p.lid), n = qty(p.qty);
      if (p.src === "stock") l.suppliedStock += n; else l.suppliedBought += n;
      log(o, c, "" + HL() + " " + (o.origin === "branch" ? "dispatched " : "supplied ") + n + " x " + (l.name || l.number) + (str(p.note, 200) ? " (" + str(p.note, 200) + ")" : ""));
    },
  },

  // Cancel one part (lid) or the whole order, as long as nothing was supplied and Arjun has not purchased it.
  // Delhi can cancel any order; a branch can cancel its own request (all of it) before anything is sent.
  "ord.cancel": {
    who: "ho_or_owner",
    check(s, p, c, strict) {
      const o = needOrder(s, p);
      if (!o) return "Order not found";
      if (o.parent) return "This was asked on behalf of the branch request " + o.parent.code + ". Change that request instead";
      if (strict && !mineHub(c, o) && (!myRequest(o, c) || p.lid != null)) return "Only " + HL() + " can cancel a single part, or part of someone else's request";
      const targets = p.lid != null ? [lineOf(o, p.lid)] : liveLines(o);
      if (!targets.length || targets.some((l) => !l)) return "Part not found on this order";
      for (const l of targets) {
        if (l.cancelled) return "That part is already cancelled";
        if (doneQty(l) > 0) return "Some of " + (l.name || l.number) + " was already supplied, so it cannot be cancelled";
        if (l.bstatus === "purchased" || (l.link && readyBought(s, l))) return strict && !mineHub(c, o) ? "Some of this is already on its way. Ask " + HL() + "" : SP() + " has already purchased " + (l.name || l.number);
      }
      return "";
    },
    run(s, p, c) {
      const o = needOrder(s, p), targets = p.lid != null ? [lineOf(o, p.lid)] : liveLines(o);
      targets.forEach((l) => { l.cancelled = true; const pl = linkedLine(s, l); if (pl) pl.cancelled = true; });
      log(o, c, p.lid != null ? "Cancelled " + (targets[0].name || targets[0].number) : "Cancelled the " + (o.origin === "branch" ? "request" : "order"));
    },
  },

  // The company list. Companies are learnt from every claim and order this login already holds (nothing to type twice); this action lets a person
  // correct or pre-register one. A saved entry replaces what was learnt for that company.
  "cm.save": {
    who: "staff",
    check(s, p) {
      if (!str(p.company, 120) && !str(p.name, 120)) return "Enter the company name";
      if (str(p.phone, 30).length > 0 && str(p.phone, 30).replace(/\D/g, "").length < 5) return "Enter a valid phone number";
      return "";
    },
    run(s, p, c) {
      const company = str(p.company, 120), name = str(p.name, 120), key = squashKey(company) || squashKey(name);
      (s.companyList || (s.companyList = {}))[key] = { company, name, phone: str(p.phone, 30), address: str(p.address, 300), at: c.at, by: c.by };
    },
  },

  // Arjun adds a price by hand (prices from orders are added by themselves).
  // The South desk (Bangalore Spares) cannot supply it: the order moves to the North desk (Delhi Spares), with a reason. Its hub (Bangalore) still approves and receives.
  "ord.forward": {
    who: "spares",
    check(s, p, c, strict) {
      const o = orderOf(s, p.oid);
      if (!o) return "Order not found";
      if (o.origin !== "ho") return "Only an order asked of Spares can be forwarded";
      if (o.fwd) return "Already forwarded to the North desk";
      if (o.closed || o.cancelled) return "This order is closed";
      if (regionOf(o.branch) !== "south") return "Only South orders can be forwarded";
      if (strict && regionOf(c.branch) !== "south") return "Only the South desk can forward to the North desk";
      return str(p.reason, 300).length >= 3 ? "" : "Say why you need the North desk's help (what you do not have)";
    },
    run(s, p, c) { const o = orderOf(s, p.oid); o.fwd = { by: c.by, at: c.at, reason: str(p.reason, 300) }; log(o, c, "South Spares asked the North desk for help: " + o.fwd.reason); },
  },

  // Management removes one supplier price for good (demo or wrong data, whoever entered it and wherever it came from). A removed price never comes back, even when the same one is entered again.
  "pl.remove": {
    who: "manager",
    check(s, p, c, strict) {
      const r = prices(s).find((x) => x.key === p.key); if (!r) return "That price is not in the list";
      if (strict) p.region = r.region || "north"; // so the right desk's price list hears of it
      return "";
    },
    run(s, p) { const i = prices(s).findIndex((x) => x.key === p.key); if (i >= 0) prices(s).splice(i, 1); (s.priceGone || (s.priceGone = {}))[p.key] = 1; },
  },

  "pl.add": {
    who: "spares",
    check(s, p, c, strict) {
      if (!str(p.supplier, 80)) return "Enter the supplier";
      if (!str(p.number, 80) && !str(p.name, 120)) return "Enter a part number or a part name";
      if (!qty(p.qty)) return "Enter a quantity of 1 or more";
      if (!money(p.price)) return "Enter the price";
      if (curBad(p.cur)) return "Enter the currency as a code, for example USD or RMB";
      if (strict) p.region = regionOf(c.branch); // the server records which desk (North or South Spares) entered it
      return p.date == null || dateOK(p.date) ? "" : "Enter the date the supplier quoted it";
    },
    run(s, p, c) {
      addPrice(s, { region: p.region === "south" ? "south" : "north", supplier: str(p.supplier, 80), number: str(p.number, 80), name: str(p.name, 120), qty: qty(p.qty), price: money(p.price), cur: curCode(p.cur), src: "manual", at: quotedAt(p.date, c.at) }, c);
    },
  },
};

/** Who may do this? Only checked when the server accepts an action (strict). A stored action keeps the id of the branch it concerns, not
    the branch of the person who did it, so when history is replayed the person can no longer be told apart: replay trusts what was accepted. */
function denied(rule, c) {
  if (rule.who === "ho" && !isHO(c)) return "Only the " + HL() + " head office can do this";
  if (rule.who === "spares" && c.role !== "spares") return "Only Spares can do this";
  if (rule.who === "ho_or_branch" && !isHO(c) && !isBranchUser(c)) return "Only " + HL() + " or a branch can raise an order";
  if (rule.who === "owner" && !isBranchUser(c)) return "Only the branch that asked can do this";
  if (rule.who === "closer" && c.role !== "spares" && c.role !== "manager" && !isHO(c) && !isBranchUser(c)) return "You cannot close this";
  if (rule.who === "ho_or_owner" && !isHO(c) && !isBranchUser(c)) return "Only " + HL() + " or the branch that asked can do this";
  if (rule.who === "manager" && c.role !== "manager") return "Only Management can do this";
  if (rule.who === "edit" && c.role !== "spares" && c.role !== "manager" && !isHO(c) && !isBranchUser(c)) return "You cannot edit orders";
  if (rule.who === "ho_or_spares" && c.role !== "spares" && !isHO(c)) return "Only " + HL() + " or " + SP() + " can send a status update";
  if (rule.who === "staff" && c.role !== "spares" && !isHO(c) && !isBranchUser(c)) return "Only " + HL() + ", a branch or Spares can edit the company list";
  return "";
}
/** Why this action is not allowed right now, or "". Changes nothing. */
export function validate(s, c, strict) {
  const rule = RULES[c && c.type];
  if (!rule) return "Unknown action";
  if (!c.p || typeof c.p !== "object") return "Missing details";
  if (strict) { const e = denied(rule, c) || deskGate(s, c); if (e) return e; }
  return rule.check(s, c.p, c, strict) || "";
}
/** Carry out an action that validate() accepted. */
export function run(s, c) { RULES[c.type].run(s, c.p, c); }

/** Which branch an order action belongs to: the branch that asked for a request, else Delhi (which also receives every request).
    The price list belongs to nobody. */
export function branchOf(s, cmd) {
  if (cmd.type.startsWith("pl.")) return cmd.p && cmd.p.region === "south" ? "*south" : null; // the south price list is received by the south desk and Management only
  if (cmd.type.startsWith("cm.")) return cmd.branch || null; // the company list is each login's own, like the claims and orders it learns from
  if (cmd.type === "ord.update") { const o = orderOf(s, cmd.p && cmd.p.oid), R = o && o.parent && orderOf(s, o.parent.oid); return R ? R.branch : o ? o.branch : HO; } // an update on Arjun's side of a branch request also goes to that branch
  if (cmd.type === "ord.escalate") return hubOfOrder(orderOf(s, cmd.p && cmd.p.rid)); // the order for Spares belongs to the hub, so its branches never receive it
  const o = orderOf(s, cmd.p && cmd.p.oid) || (removedOf(s, cmd.p && cmd.p.oid) || {}).order; // just deleted: the branch still has to hear about it
  return o ? o.branch : HO;
}
/** A branch's request to Delhi is nothing for Spares to act on or to be alerted about. */
export function skipSpares(s, cmd) { const o = orderOf(s, cmd.p && cmd.p.oid); return !!o && o.origin === "branch"; }

/* ---------- what each role may receive ---------- */
// Allow-list: for anyone but Arjun, only the fields named here are kept. A field added later is hidden until it is listed.
const PUBLIC = {
  "ord.forward": ["oid", "reason"], "ord.create": ["oid", "intent", "forBranch", "kind", "poNo", "customer", "notes", "lines", "urgent", "receivedAt"], "ord.urgent": ["oid", "on"], "ord.close": ["oid", "on", "note"],
  "ord.answer": ["oid", "lines", "note", "cur"], "ord.accept": ["oid"], "ord.decline": ["oid", "reason"], "ord.receive": ["oid", "lid", "qty"],
  "ord.escalate": ["rid", "oid", "lines"],
  "ord.approve": ["oid"], "ord.convert": ["oid"], "ord.reject": ["oid", "reason"], "ord.cancel": ["oid", "lid"],
  "ord.purchase": ["oid", "purchaseNo", "arriveAt", "expected", "note", "lids"], "ord.arrived": ["oid", "note", "lids", "date"], "ord.update": ["oid", "rid", "lids", "rlids", "text"], "ord.edit": ["oid", "poNo", "customer", "notes", "lines", "add", "receivedAt"], "ord.msg": ["oid", "text", "img"], "ord.remove": ["oid", "reason"], "ord.remove_answer": ["oid", "answer", "note"], "ord.restore": ["oid"],
  "ord.supply": ["oid", "lid", "qty", "src", "note"], "cm.save": ["company", "name", "phone", "address"],
};
export function redact(cmd, role) {
  if (role === "spares" || role === "manager") return cmd; // Management (the owner) sees supplier names and prices too, so it can read both price lists
  const p = cmd.p || {};
  let out = {};
  if (cmd.type === "ord.sourcing") out = { oid: p.oid, lids: p.lids, supplier: HIDDEN };
  else if (cmd.type === "ord.quote") out = { oid: p.oid, quotes: (Array.isArray(p.quotes) ? p.quotes : []).map((q) => ({ lid: q && q.lid, quote: q && q.quote, quoteCur: q && q.quoteCur, supplier: HIDDEN })) };
  else if (PUBLIC[cmd.type]) for (const f of PUBLIC[cmd.type]) if (f in p) out[f] = p[f];
  return Object.assign({}, cmd, { p: out });
}

/* ---------- read helpers used by the screen ---------- */
export const orderList = (s) => Object.values(getOrders(s)).sort((a, b) => b.createdAt - a.createdAt);
/** Days since something was opened, and how it reads: older is redder. */
export const ageDays = (at, now) => Math.max(0, Math.floor(((now || Date.now()) - at) / 86400e3));
export function ageInfo(at, now) { const d = ageDays(at, now); return { d, text: d < 1 ? "today" : d === 1 ? "1 day" : d + " days", tone: d >= 7 ? "bad" : d >= 3 ? "warn" : "muted" }; }
/** Work-queue order for orders and claims: open and urgent first, then the other open ones, each with the oldest on top; closed ones last, newest first.
    a, b: { open, urgent, at } where at is when it was opened. */
export function queueCmp(a, b) {
  const ra = a.open ? (a.urgent ? 0 : 1) : 2, rb = b.open ? (b.urgent ? 0 : 1) : 2;
  return ra - rb || b.at - a.at; // urgent first, then the rest; inside each group the newest on top
}
/** The orders this person is shown. Spares only deals with Delhi's orders for Arjun, not with a branch's request to Delhi. */
export const visibleOrders = (s, me) => orderList(s).filter((o) => (me.role === "spares" ? o.origin === "ho" : true));

export function orderSummary(o) {
  const D = DLN(o);
  let total = 0, supplied = 0, received = 0, stock = 0, ask = 0, stockLeft = 0, waiting = 0, unfilled = 0;
  for (const l of liveLines(o)) {
    total += l.qty; stock += l.stock; ask += l.ask; supplied += doneQty(l); received += l.received; stockLeft += l.stock - l.suppliedStock; waiting += l.ask - l.suppliedBought;
    if (o.answered) unfilled += l.qty - commit(l);
  }
  const bits = [pieces(total)], bbits = [pieces(total)];
  if (o.origin === "branch" && !o.answered) return { total, supplied, received, stock, ask, stockLeft, waiting, unfilled, text: bits[0] + " requested", branchText: bbits[0] + " requested", progress: "Waiting for " + D };
  if (stock) { bits.push(stock + " from " + HL() + " stock"); bbits.push(stock + " in stock now"); }
  if (ask) { bits.push(ask + (o.origin === "branch" ? " asked of " + SP() : " requested from " + SP())); bbits.push(ask + " coming later"); }
  if (unfilled) { bits.push(unfilled + " not available"); bbits.push(unfilled + " not available"); }
  const goal = o.origin === "branch" ? stock + ask : total;
  return { total, supplied, received, stock, ask, stockLeft, waiting, unfilled, text: bits.join(" · "), branchText: bbits.join(" · "),
    progress: supplied + " of " + goal + " supplied" + (o.origin === "branch" ? " · " + received + " received" : "") };
}

/** Where the order stands. rank: lower = needs attention sooner. s: the whole state (to look at the linked order). An inquiry reads as one. */
export function orderStage(o, fmt, s, viewer) {
  if (o.closed) return { kind: "done", tone: "muted", label: "Closed", rank: 8 };
  const st = orderStageCore(o, fmt, s, viewer);
  if (o.intent !== "inquiry" || st.kind === "cancelled" || st.kind === "done") return st;
  if (o.origin === "branch" && o.answered && !o.accepted) return { kind: "inquiry", tone: "info", label: "Inquiry · price sent: convert it to an order when the customer agrees", rank: 3 };
  if (st.kind === "quote") return { kind: "quote", tone: "warn", label: "Inquiry · quote ready: tell the customer, then convert or close", rank: 1 };
  return Object.assign({}, st, { label: "Inquiry · " + st.label });
}
function orderStageCore(o, fmt, s, viewer) {
  const f = fmt || isoDay, L = liveLines(o), D = DLN(o, s);
  if (!L.length) return { kind: "cancelled", tone: "muted", label: "Cancelled", rank: 9 };
  if (o.origin === "branch") return requestStage(o, L, f, s, viewer);
  if (L.every((l) => isDone(l, o, s))) return { kind: "done", tone: "ok", label: "Complete", rank: 8 };
  if (L.some((l) => l.bstatus === "quoted")) return { kind: "quote", tone: "warn", label: "Quote ready: " + D + " to approve", rank: 1 };
  if (L.some((l) => l.bstatus === "rejected")) return { kind: "price", tone: "bad", label: "Rejected: " + SP() + " to requote", rank: 2 };
  if (L.some((l) => l.bstatus === "asked")) return { kind: "price", tone: "warn", label: "Waiting for " + SP() + " to ask the supplier", rank: 2 };
  if (L.some((l) => l.bstatus === "sourcing")) return { kind: "price", tone: "info", label: "With the supplier: " + SP() + " to quote", rank: 2 };
  if (L.some((l) => l.bstatus === "approved")) return { kind: "buy", tone: "info", label: "Approved: " + SP() + " to purchase", rank: 3 };
  if (L.some((l) => l.bstatus === "purchased" && l.arrivedAt && !isDone(l, o, s))) return { kind: "supply", tone: "warn", label: "Shipment arrived: " + D + " to supply", rank: 3 };
  const arriving = L.filter((l) => l.bstatus === "purchased" && !l.arrivedAt && !isDone(l, o, s)).sort((a, b) => a.expected - b.expected)[0];
  if (arriving) return { kind: "arriving", tone: "info", label: "Purchased · arriving " + arriving.arriveAt + " by " + f(arriving.expected), rank: 4 };
  return { kind: "supply", tone: "info", label: "Supply from " + HL() + " stock", rank: 5 };
}
function requestStage(o, L, f, s, viewer) {
  const D = DLN(o, s);
  if (!o.answered) return { kind: "ask", tone: "warn", label: "Waiting for " + D + " to answer", rank: 1 };
  if (!L.some((l) => commit(l) > 0)) return { kind: "done", tone: "muted", label: D + " cannot supply this", rank: 8 };
  if (o.declined) return { kind: "cancelled", tone: "muted", label: "Declined by the branch: closed", rank: 9 };
  if (!o.accepted) return { kind: "quoted", tone: "warn", label: "Answer sent: branch to accept", rank: 2 };
  if (L.every((l) => isDone(l, o))) return { kind: "done", tone: "ok", label: "Complete", rank: 8 };
  if (L.some((l) => l.stock - l.suppliedStock > 0)) return { kind: "supply", tone: "info", label: "Accepted: " + D + " to dispatch", rank: 3 };
  if (viewer !== "branch" && L.some((l) => l.ask > 0 && !l.link)) return { kind: "escalate", tone: "warn", label: "Accepted: " + D + " to arrange the rest", rank: 2 };
  if (L.some((l) => l.ask - l.suppliedBought > 0)) {
    const pl = s ? L.map((l) => linkedLine(s, l)).filter((x) => x && x.bstatus === "purchased").sort((a, b) => a.expected - b.expected)[0] : null;
    if (pl && pl.arrivedAt) return { kind: "supply", tone: "warn", label: "Shipment arrived: " + D + " to dispatch the rest", rank: 2 };
    return { kind: "arriving", tone: "info", label: pl ? "Rest arriving " + pl.arriveAt + " by " + f(pl.expected) : "Waiting for the rest of the parts", rank: 4 };
  }
  return { kind: "receive", tone: "info", label: "Dispatched: branch to confirm receipt", rank: 3 };
}

/** The small status chips under one line: [{ tone, text }]. viewer: "branch" hides Arjun's side (a branch never sees it anyway). */
export function lineChips(l, fmt, o, s, viewer) {
  const f = fmt || isoDay, out = [];
  if (l.cancelled) return [{ tone: "muted", text: "Cancelled" }];
  if (o && o.origin === "branch") {
    if (!l.answered) return [{ tone: "warn", text: "Waiting for " + DLN(o, s) }];
    if (l.stock) out.push({ tone: l.suppliedStock === l.stock ? "ok" : "info", text: "In stock now: " + l.suppliedStock + "/" + l.stock + " sent" });
    if (l.ask) {
      const pl = viewer === "branch" ? null : s && linkedLine(s, l);
      const t = viewer === "branch" ? ["info", "Coming later: " + l.suppliedBought + "/" + l.ask + " sent"]
        : !l.link ? ["warn", "Not yet asked of " + SP()] : !pl ? ["info", "Asked of " + SP()]
        : pl.bstatus === "purchased" && pl.arrivedAt ? ["warn", "Shipment arrived · " + l.suppliedBought + "/" + l.ask + " sent"]
        : pl.bstatus === "purchased" ? ["info", SP() + " purchased · arriving " + pl.arriveAt + " by " + f(pl.expected) + " · " + l.suppliedBought + "/" + l.ask + " sent"]
        : ["warn", { asked: SP() + ": price awaited", sourcing: "With the supplier", quoted: "Quote ready", rejected: "Rejected: " + SP() + " to requote", approved: "Approved: " + SP() + " to purchase" }[pl.bstatus] || "Asked of " + SP()];
      out.push({ tone: l.suppliedBought === l.ask ? "ok" : t[0], text: l.suppliedBought === l.ask ? "Coming later: " + l.ask + "/" + l.ask + " sent" : t[1] });
    }
    if (l.qty - commit(l) > 0) out.push({ tone: "muted", text: l.qty - commit(l) + " not available" });
    if (commit(l) > 0) out.push({ tone: l.received === commit(l) ? "ok" : "muted", text: l.received + "/" + commit(l) + " received" });
    return out;
  }
  if (l.stock) out.push({ tone: l.suppliedStock === l.stock ? "ok" : "info", text: "" + HL() + " stock: " + l.suppliedStock + "/" + l.stock + " supplied" });
  if (l.ask) {
    const t = { asked: ["warn", SP() + ": price awaited"], sourcing: ["info", "With the supplier"], quoted: ["warn", "Quote ready"], rejected: ["bad", "Rejected: " + SP() + " to requote"], approved: ["info", "Approved: " + SP() + " to purchase"],
      purchased: l.arrivedAt ? ["warn", "Shipment arrived " + f(l.arrivedAt) + (o && o.parent ? "" : " · " + l.suppliedBought + "/" + l.ask + " supplied")] : ["info", "Purchased · arriving " + l.arriveAt + " by " + f(l.expected) + (o && o.parent ? "" : " · " + l.suppliedBought + "/" + l.ask + " supplied")] }[l.bstatus];
    const fin = o && o.parent ? isDone(l, o, s) : l.suppliedBought === l.ask;
    if (t) out.push({ tone: fin ? "ok" : t[0], text: fin ? (o && o.parent ? "Passed on to the branch" : "Bought parts: " + l.ask + "/" + l.ask + " supplied") : t[1] });
  }
  return out;
}

/** Is this order waiting on this person? */
export function needsMe(o, me, s) {
  if (o.closed) return false;
  const L = liveLines(o);
  if (o.removeAsk && ((o.origin === "ho" && isHO(me)) || (o.origin === "branch" && isBranchUser(me) && o.branch === me.branch))) return true; // Management asks to delete it
  if (!L.length) return false;
  if (me.role === "spares") return o.origin === "ho" && L.some((l) => ["asked", "sourcing", "rejected", "approved"].includes(l.bstatus));
  if (isHO(me)) {
    if (o.origin === "ho") return L.some((l) => l.bstatus === "quoted" || (l.bstatus === "purchased" && l.arrivedAt && !isDone(l, o, s)));
    if (o.declined) return false;
    if (!o.answered) return true;
    if (L.some((l) => l.ask > 0 && !l.link)) return true;
    if (o.accepted && s && L.some((l) => l.ask - l.suppliedBought > 0 && arrivedBought(s, l))) return true; // the shipment arrived: Delhi dispatches it
    return o.accepted && L.some((l) => l.stock - l.suppliedStock > 0); // bought parts are marked supplied when they arrive; Arjun's purchase gives the expected date, so Delhi is not nagged
  }
  if (isBranchUser(me) && o.origin === "branch" && o.branch === me.branch) {
    if (o.answered && !o.accepted && !o.declined && o.intent !== "inquiry" && L.some((l) => commit(l) > 0)) return true;
    return o.accepted && L.some((l) => doneQty(l) > l.received);
  }
  return false;
}
/** How many orders are waiting on this person (the tab badge). */
export const attention = (s, me) => Object.values(getOrders(s)).filter((o) => needsMe(o, me, s)).length;

export function searchOrders(s, q, me) {
  const toks = low(q).split(/\s+/).filter(Boolean), list = me ? visibleOrders(s, me) : orderList(s);
  return list.filter((o) => {
    if (!toks.length) return true;
    const cu = o.customer || {};
    const hay = low([o.poNo, o.code, o.kind === "stock" ? "stock" : "po", o.branch, o.parent && o.parent.code, cu.name, cu.company, cu.phone, o.notes, o.lines.map((l) => l.number + " " + normNum(l.number) + " " + l.name + " " + l.machine).join(" ")].join(" "));
    return toks.every((t) => hay.includes(t) || (normNum(t) && hay.includes(normNum(t).toLowerCase())));
  });
}

/** The last thing somebody wrote on this order (a message or a status update), as "Name: text", while nothing else has happened since; else "". */
let deskOf = () => []; // branch -> first names of its Image desk people (the app sets this)
export const setDesk = (fn) => { deskOf = fn; };
export function lastWords(o, nameOf, any) {
  const e = o.log[o.log.length - 1];
  if (!e || (!any && !/^(Message|Status update)/.test(e.text))) return "";
  let text = e.text;
  if (/^Image needed for /.test(text)) { const names = deskOf(o.parent ? o.parent.branch : o.branch); if (names.length) text = "Image requested from " + names.join(", ") + " for " + text.slice("Image needed for ".length); } // requests made before the name was recorded
  const t = text.replace(/^Message(?: with [^:]*)?:? ?/, "").replace(/^Status update[^:]*: /, "") || "sent a photo";
  return String(nameOf(e.by, e.role)).split(" ")[0] + ": " + (t.length > 70 ? t.slice(0, 70) + "..." : t);
}

/** Overview numbers for Management. */
export function overview(s, now) {
  const all = orderList(s), openOf = (o) => { const k = orderStage(o, null, s).kind; return k !== "done" && k !== "cancelled"; };
  const ho = all.filter((o) => o.origin === "ho" && !o.parent), req = all.filter((o) => o.origin === "branch"), child = all.filter((o) => o.parent);
  const kinds = (list) => list.reduce((m, o) => { const k = orderStage(o, null, s).kind; m[k] = (m[k] || 0) + 1; return m; }, {});
  const week = now - 30 * 86400e3;
  return {
    total: all.length, open: all.filter(openOf).length, closedMonth: all.filter((o) => !openOf(o) && orderStage(o, null, s).kind === "done" && (o.updatedAt || o.createdAt) >= week).length,
    ho: { count: ho.length, stages: kinds(ho) }, req: { count: req.length, stages: kinds(req) }, child: { count: child.length, stages: kinds(child) },
    byBranch: req.reduce((m, o) => { const b = m[o.branch] || (m[o.branch] = { total: 0, open: 0 }); b.total++; if (openOf(o)) b.open++; return m; }, {}),
    oldest: all.filter(openOf).sort((a, b) => openedAt(a) - openedAt(b)).slice(0, 8),
  };
}

/* ----- the price list ----- */
export const priceRows = (s) => (s.prices || []).slice().sort((a, b) => b.at - a.at);
export function searchPrices(s, q) {
  const toks = low(q).split(/\s+/).filter(Boolean);
  return priceRows(s).filter((r) => {
    if (!toks.length) return true;
    const hay = low([r.supplier, r.number, r.name, curCode(r.cur)].join(" ")), nn = normNum(r.number);
    return toks.every((t) => hay.includes(t) || (normNum(t) && nn.includes(normNum(t))));
  });
}
/** The newest price per supplier for this part (by part number, else by name). */
export function lastPrices(s, l, n) {
  const num = normNum(l.number), name = low(l.name), seen = new Set(), out = [];
  for (const r of priceRows(s)) {
    if (!(num ? normNum(r.number) === num : name && low(r.name) === name)) continue;
    const k = low(r.supplier); if (seen.has(k)) continue;
    seen.add(k); out.push(r); if (out.length >= (n || 3)) break;
  }
  return out;
}

/** The supplier mapping: one line per supplier and part with its CURRENT price and the date it was quoted, what it was before (if it changed),
    and the whole history. Newest first. */
export function priceMap(s) {
  const groups = new Map();
  for (const r of s.prices || []) { const k = (r.region || "north") + "|" + low(r.supplier) + "|" + (normNum(r.number) || low(r.name)) + "|" + curCode(r.cur); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
  return [...groups.values()].map((rs) => { rs.sort((a, b) => b.at - a.at); const cur = rs[0]; return Object.assign({}, cur, { history: rs, prev: rs.find((x) => x.price !== cur.price) || null }); }).sort((a, b) => b.at - a.at);
}
export function searchMap(s, q) {
  const toks = low(q).split(/\s+/).filter(Boolean);
  return priceMap(s).filter((r) => {
    if (!toks.length) return true;
    const hay = low([r.supplier, r.number, r.name, curCode(r.cur)].join(" ")), nn = normNum(r.number);
    return toks.every((t) => hay.includes(t) || (normNum(t) && nn.includes(normNum(t))));
  });
}

/* ----- the parts board: every part of every order, in one table you can filter ----- */
export const brandOf = (l) => String(l.brand || "").trim() || String(l.machine || "").trim().split(/\s+/)[0] || "";
/** The branch an order is for: the requesting branch (also for what Spares was asked on its behalf), else the branch a Delhi order was raised for. */
export const orderBranch = (o) => (o.parent ? o.parent.branch : o.forBranch || o.branch || HO);
/** Where one part stands, in a few plain words, and whose move it is. key: price | quoted | approved | bought | arrived | supply | dispatched | done. */
export function lineProgress(o, l, s) {
  const inq = o.intent === "inquiry", D = DLN(o, s);
  if (o.origin === "branch") {
    if (!o.answered) return { key: "price", label: "Waiting for " + D + "'s price", who: D };
    if (inq) return { key: "quoted", label: "Price sent: waiting for the customer", who: "Customer" };
    if (commit(l) === 0) return { key: "done", label: D + " cannot supply", who: "" };
    if (!o.accepted) return { key: "quoted", label: "Price sent: branch to accept", who: "Branch" };
    if (l.received === commit(l)) return { key: "done", label: "Received", who: "" };
    if (doneQty(l) > l.received) return { key: "dispatched", label: "Dispatched: branch to confirm", who: "Branch" };
    const pl = s ? linkedLine(s, l) : null;
    if (l.ask - l.suppliedBought > 0 && l.stock - l.suppliedStock <= 0) return pl && pl.arrivedAt ? { key: "arrived", label: "Shipment arrived: " + D + " to dispatch", who: D } : { key: "bought", label: "Waiting for the rest of the parts", who: SP() };
    return { key: "supply", label: "Accepted: " + D + " to dispatch", who: D };
  }
  if (isDone(l, o, s)) return { key: "done", label: "Complete", who: "" };
  switch (l.bstatus) {
    case "asked": return { key: "price", label: "Not priced yet", who: SP() };
    case "sourcing": return { key: "price", label: "With the suppliers", who: SP() };
    case "quoted": return { key: "quoted", label: inq ? "Quoted: waiting for the customer" : "Quote ready: " + D + " to approve", who: inq ? "Customer" : D };
    case "approved": return { key: "approved", label: "Approved: to buy", who: SP() };
    case "purchased": return l.arrivedAt ? { key: "arrived", label: "Shipment arrived: " + D + " to supply", who: D } : { key: "bought", label: "Bought · arriving " + l.arriveAt, who: "Shipment" };
    default: return { key: "supply", label: "From " + HL() + " stock", who: D };
  }
}
export const BOARD_STATUS = [["price", "Not priced yet"], ["quoted", "Quoted"], ["approved", "Approved: to buy"], ["bought", "Bought, on its way"], ["arrived", "Arrived: to supply"], ["supply", "From stock / to dispatch"], ["dispatched", "Dispatched"], ["done", "Done"]];
export function boardRows(s, me) {
  const out = [];
  for (const o of visibleOrders(s, me)) for (const l of liveLines(o)) out.push({ o, l, branch: orderBranch(o), brand: brandOf(l), prog: lineProgress(o, l, s) });
  return out.sort((a, b) => b.o.createdAt - a.o.createdAt);
}

/* ----- the company list: type one name and the rest fills in ----- */
const squashKey = (v) => String(v == null ? "" : v).toLowerCase().replace(/[^a-z0-9]/g, "");
/** Every company this login knows: learnt from its claims and orders, then corrected by anything saved. Newest details win, field by field. */
export function companies(s) {
  const recs = [];
  for (const t of Object.values(s.tickets || {})) if (t.customer) recs.push({ cu: t.customer, at: t.createdAt || 0, saved: false });
  for (const o of Object.values(getOrders(s))) if (o.customer && (o.customer.name || o.customer.company)) recs.push({ cu: o.customer, at: o.createdAt || 0, saved: false });
  for (const e of Object.values(s.companyList || {})) recs.push({ cu: { company: e.company, name: e.name, phone: e.phone, address: e.address }, at: e.at || 0, saved: true });
  recs.sort((a, b) => a.at - b.at);
  const m = new Map();
  for (const r of recs) {
    const company = str(r.cu.company, 120), name = str(r.cu.name, 120), key = squashKey(company) || squashKey(name);
    if (key.length < 2) continue;
    const e = m.get(key) || { key, company: "", contact: "", phone: "", address: "", at: 0, uses: 0, saved: false };
    if (r.saved) { Object.assign(e, { company, contact: name, phone: str(r.cu.phone, 30), address: str(r.cu.address, 300), saved: true }); }
    else { e.uses++; if (company) e.company = company; if (name) e.contact = name; if (r.cu.phone) e.phone = str(r.cu.phone, 30); if (r.cu.address) e.address = str(r.cu.address, 300); }
    e.at = r.at; m.set(key, e);
  }
  return [...m.values()].map((e) => Object.assign(e, { label: e.company || e.contact })).sort((a, b) => b.at - a.at);
}
/** The company a typed name stands for (its company name, or its contact person), or null. Spaces, capitals and dashes do not matter. */
export function matchCompany(list, text) {
  const k = squashKey(text); if (k.length < 2) return null;
  return list.find((e) => squashKey(e.company) === k) || list.find((e) => squashKey(e.contact) === k) || null;
}

/* ----- suggestions for the "pick or type your own" boxes ----- */
const uniq = (a) => [...new Set(a.filter(Boolean))];
export function suggestions(s) {
  const L = Object.values(getOrders(s)).flatMap((o) => o.lines);
  const mach = Object.values(s.tickets || {}).flatMap((t) => (t.machines || []).map((m) => m.model));
  return {
    numbers: uniq(L.map((l) => l.number).concat((s.prices || []).map((r) => r.number))).sort(),
    names: uniq(L.map((l) => l.name).concat((s.prices || []).map((r) => r.name))).sort(),
    machines: uniq(L.map((l) => l.machine).concat(mach)).sort(),
    suppliers: uniq((s.prices || []).map((r) => r.supplier)).sort(),
  };
}
