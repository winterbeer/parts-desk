// core.js - the rules of Parts Desk.
// The same file runs in the browser (so people can keep working offline) and in the
// server (which is the final judge). Everything that happens is an append-only
// "command" (an action someone took). The current state of every ticket and part is
// worked out by replaying those commands, so nothing can be overwritten or broken
// by an edit, and the full timeline comes for free.

import * as Ord from "./orders.js"; // Order master (Delhi to Arjun). Kept in its own file; see the hooks marked "orders" below.

export const SLA_MS = 24 * 3600e3;
export const LABEL = { service: "Claims", spares: "Spares", manager: "Management", photo: "Image desk" };

// The five branches. A claims user belongs to one; Spares and Management see all of them.
export const BRANCHES = [["bangalore", "Bangalore"], ["delhi", "Delhi"], ["tirupur", "Tirupur"], ["chennai", "Chennai"], ["ludhiana", "Ludhiana"]];
export const BRANCH_IDS = BRANCHES.map((b) => b[0]);
// Regions, and the "hub" desk a branch asks first. Delhi (north) and Bangalore (south) are their own hubs: they go straight to Spares.
export const REGION = { delhi: "north", ludhiana: "north", bangalore: "south", chennai: "south", tirupur: "south" };
export const HUB_OF = { ludhiana: "delhi", chennai: "bangalore", tirupur: "bangalore" };
export const HUB_FROM = Date.UTC(2026, 11, 2); // claims raised before this day keep going straight to Spares, so old history replays exactly as it was
export const hubOf = (b) => HUB_OF[b] || null;
export const DIRECT_FROM = Date.UTC(2026, 11, 9); // from this day a Ludhiana claim goes straight to North Spares: no Delhi step in between (Delhi still sees it). Earlier claims replay as they were.
export const stepHub = (b, at) => (b === "ludhiana" && at >= DIRECT_FROM ? null : hubOf(b)); // the hub a NEW claim waits with; hubOf still says whose branch it is for seeing and chatting
/** Which Spares desk handles a part: the region of its branch, or North once the South desk has forwarded it. */
export const deskRegion = (s, x) => (x.esc ? "north" : regionOf((s.tickets[x.ticketId] || {}).branch));
export const regionOf = (b) => REGION[b] || "north"; // a Spares login with no branch is the north desk; one with branch bangalore is the south desk
export const REGION_NAME = { north: "North", south: "South" };
/** The plain Bangalore login (not the Request|Answer one): it only raises requests, like Chennai and Tirupur, and does not act as the Bangalore hub. The server marks its actions (p.pl); older actions are unmarked and keep the old rules. */
export const isPlain = (x) => !!x && x.role === "service" && x.branch === "bangalore" && (x.plain === true || x.dual === false || x.dual === 0 || !!(x.p && x.p.pl === 1));
export const hubBr = (x) => (isPlain(x) ? null : x.branch || null);
export const downstream = (hub) => BRANCH_IDS.filter((b) => HUB_OF[b] === hub);
export const branchName = (id) => { const b = BRANCHES.find((x) => x[0] === id); return b ? b[1] : ""; };

export const ST = {
  requested:    { label: "Awaiting Spares",          tone: "warn" },
  in_stock:     { label: "In stock",                 tone: "ok" },
  not_in_stock: { label: "With the supplier",        tone: "info" }, // (older claims: "not in stock, sourcing")
  on_order:     { label: "On order",                 tone: "info" },
  dispatched:   { label: "Dispatched to claims",     tone: "info" },
  received:     { label: "Received by claims",       tone: "info" },
  fitted:       { label: "Fitted · machine running", tone: "ok" },
  wrong:        { label: "Wrong part · return pending", tone: "bad" },
  returned:     { label: "Returned to spares",       tone: "muted" },
  cancelled:    { label: "Cancelled",                tone: "muted" },
};
const INERT = new Set(["returned", "cancelled"]);
const ID_RE = /^[A-Za-z0-9_-]{6,40}$/;

export const normTid = (s) => String(s == null ? "" : s).trim().replace(/\s+/g, " ").toUpperCase();
const str = (v, max = 300) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const num = (v) => (typeof v === "number" && isFinite(v) && v > 0 ? v : null);
const day = (ms) => new Date(ms).toISOString().slice(0, 10);

export function emptyState() {
  return { tickets: {}, parts: {}, log: [] };
}

function note(s, c, tid, pid, tone, text, internal) { // internal: how Spares sources the part. The branch never sees it in the timeline.
  s.log.push({ id: c.id + ":" + s.log.length, at: c.at, sat: c.sat || null, by: c.by, role: c.role,
    ticketId: tid, partId: pid || null, tone, text, internal: !!internal });
}
const touch = (x, c) => { x.updatedAt = c.at; x.pending = !c.sat; };
const label = (x) => x.name + (x.number ? " (" + x.number + ")" : "");

const ownPart = (s, p) => !!(s.parts[p && p.pid] && s.parts[p.pid].own);
export const SYSTEM = "system:migration"; // the actor of server-written actions; no account can have this name (usernames cannot contain ":")
/** A branch-handled part goes to Spares as a normal claim: the 24 h clock starts now (from the moment the server recorded it). */
function addCost(x, amount, c, why, cur) { (x.costs || (x.costs = [])).push({ amount, cur: Ord.curCode(cur), at: c.at, by: c.by, note: why }); } // what Arjun paid: only he receives these
function takeOver(s, x, c, text) {
  x.own = false; x.delegated = false; x.sentAt = c.sat || x.sentAt; x.dueAt = c.sat ? c.sat + SLA_MS : null; touch(x, c);
  note(s, c, x.ticketId, x.id, "info", text + ": " + x.name + ". Spares has 24 h to respond.");
}
function needPart(s, p, statuses) {
  const x = s.parts[p && p.pid];
  if (!x) return "Part not found";
  if (!statuses.includes(x.status)) return 'Not possible while the part is "' + ST[x.status].label + '"';
  return "";
}

// Photos are stored separately (see /api/image); commands only carry their ids.
export const MAX_IMGS = 3;
export const MIN_PART_IMGS = 0; // photos of a part are optional (they used to be required: 2 per part)
const okImgs = (a) => Array.isArray(a) && a.length <= MAX_IMGS && a.every((x) => typeof x === "string" && ID_RE.test(x));
const imgs = (a) => (okImgs(a) ? a.slice() : []);
export const PRE_DISPATCH =["requested", "in_stock", "not_in_stock", "on_order"];

function checkRows(s, rows) {
  if (!Array.isArray(rows) || rows.length < 1) return "Add at least one part";
  if (rows.length > 30) return "At most 30 parts per request";
  const seen = new Set();
  for (const r of rows) {
    if (!r || typeof r.pid !== "string" || !ID_RE.test(r.pid)) return "Invalid part id";
    if (s.parts[r.pid] || seen.has(r.pid)) return "Duplicate part id";
    seen.add(r.pid);
    if (!str(r.name, 120)) return "Every part needs a name";
    if (r.img != null && !okImgs(r.img)) return "Invalid photo";
  }
  return "";
}

const okImg = (v) => typeof v === "string" && ID_RE.test(v);
const digits = (v) => String(v == null ? "" : v).replace(/\D/g, "");

// What is known about the claim and the customer when a ticket is first created.
function ticketInfo(p) {
  const cu = p.customer && typeof p.customer === "object" ? p.customer : {};
  return {
    claimNo: str(p.claimNo, 60),
    customer: { name: str(cu.name, 120), phone: str(cu.phone, 30), company: str(cu.company, 120), address: str(cu.address, 300) },
    notes: str(p.notes, 500),
  };
}
// One machine on a claim. A ticket can have several, and every part belongs to one of them.
const years = (v) => (Number.isInteger(v) && v >= 1 && v <= 10 ? v : 1); // warranty given to this customer: 1 year unless more was agreed
/** Where a machine's warranty stands: the date it ends (installation date plus the years given) and whether it is still running. */
export function warrantyInfo(m, now) {
  if (!m || !m.installedOn) return { years: (m && m.warrantyYears) || 1, endsAt: null, inWarranty: null };
  const y = (m && m.warrantyYears) || 1, d = new Date(m.installedOn); d.setFullYear(d.getFullYear() + y);
  return { years: y, endsAt: d.getTime(), inWarranty: now <= d.getTime() };
}
function machineInfo(m) {
  return { model: str(m.model, 120), serial: str(m.serial, 80), installedOn: num(m.installedOn), installedBy: str(m.installedBy, 120), warrantyYears: years(m.warrantyYears), img: okImg(m.img) ? m.img : null,
    brand: str(m.brand, 60) }; // free text, optional. Old requests only ever held "benky", "juita" or nothing, which this keeps exactly as it was
}
/* Benky and Juita machines: the branch handles those claims itself. Spares only watches (sees everything, does nothing). */
export const ownMachine = (m) => !!m && (m.brand === "benky" || m.brand === "juita" || /benky|juita|jyota|jiuta/i.test(m.model || ""));
/** Every part of this ticket is a branch-handled one (and there is at least one). */
/** Chat stays open on a ticket unless it is a Benky/Juita one (handled by the branch from the start). A claim Spares handed over still needs a channel. */
export const chatOpen = (s, tid) => !ticketAllOwn(s, tid) || allParts(s).some((x) => x.ticketId === tid && x.own && x.delegated);
export const ticketAllOwn = (s, tid) => { const ps = allParts(s).filter((x) => x.ticketId === tid); return ps.length > 0 && ps.every((x) => x.own || x.hub); };
/** Does this command touch a branch-handled claim? (Used to keep Spares out of it, and to skip Spares' alerts.) */
export function ownCmd(s, cmd) {
  if (cmd && cmd.type === "ticket.msg") { const t = ticketOf(s, cmd.p || {}); return !!t && !chatOpen(s, t.ticketId); }
  if (cmd && Ord.handles(cmd.type)) return Ord.skipSpares(s, cmd); // a branch's request to Delhi is nothing for Spares to act on or hear about
  const p = (cmd && cmd.p) || {};
  if (p.pid != null) return !!(s.parts[p.pid] && (s.parts[p.pid].own || s.parts[p.pid].hub));
  const t = ticketOf(s, p);
  return !!t && ticketAllOwn(s, t.ticketId);
}
export const machineLabel = (m) => (m ? m.model + (m.serial ? " (" + m.serial + ")" : "") : "");
const machinesLabel = (t) => (t.machines || []).map((m) => m.model).join(", ");

// groups: [{ id, info, rows }]. info present = a machine new to this ticket; absent = more parts for a machine already on it.
function addParts(s, c, tid, info, groups, replaces) {
  let t = s.tickets[tid];
  if (!t) {
    info = info || ticketInfo({});
    t = s.tickets[tid] = { ticketId: tid, branch: c.branch || null, claimNo: info.claimNo, customer: info.customer, notes: info.notes, machines: [], machine: "",
      createdAt: c.at, createdBy: c.by, closedAt: null, reopenedAt: null };
    note(s, c, tid, null, "info", "Ticket created" + (t.branch ? " (" + branchName(t.branch) + ")" : ""));
  } else if (t.closedAt) {
    t.closedAt = null; t.reopenedAt = c.at; t.cancelled = false; t.closeRemark = null;
    note(s, c, tid, null, "bad", "Ticket reopened: new part requested");
  }
  for (const g of groups) {
    if (g.info && !t.machines.some((m) => m.id === g.id)) {
      t.machines.push(Object.assign({ id: g.id }, g.info)); t.machine = machinesLabel(t);
      note(s, c, tid, null, "info", "Machine added: " + machineLabel(g.info) + (g.info.installedBy ? ", installed by " + g.info.installedBy : ""));
    }
    // Until the "sys.benky_release" action has been recorded, Benky and Juita claims are branch-handled (the old rule, kept so every
    // old action still replays the same). After it, every claim is handled by Spares unless Spares hands one to the branch.
    const own = s.legacyOwn !== false && ownMachine(g.info || t.machines.find((m) => m.id === g.id));
    const hub = !replaces && !own && c.at >= HUB_FROM ? stepHub(t.branch, c.at) : null; // asked of the hub first; Spares hears of it only when the hub forwards it
    for (const r of g.rows) {
      const x = (s.parts[r.pid] = {
        id: r.pid, ticketId: tid, machineId: g.id || null, name: str(r.name, 120), number: str(r.number, 80),
        qty: Math.max(1, Math.min(9999, parseInt(r.qty, 10) || 1)),
        status: "requested", requestedAt: c.at, requestedBy: c.by,
        sentAt: hub ? null : c.sat || null, dueAt: c.sat && !own && !hub ? c.sat + SLA_MS : null, own, hub,
        respondedAt: null, suppliers: [], order: null,
        replacesPartId: replaces || null, replacedByPartId: null,
        images: imgs(r.img), thread: [], confirmedAt: null, sup: null, quote: null,
      });
      touch(x, c);
      note(s, c, tid, x.id, "warn",
        (replaces ? "Replacement requested: " : "Part requested: ") + label(x) + " x" + x.qty + (own ? ". Benky/Juita: the branch handles this itself." : hub ? ". Asked of " + branchName(hub) + " first: it supplies from its own stock or forwards it to Spares." : ". Spares has 24 h to respond."));
    }
  }
}

// Put a ticket aside (see "ticket.remove"). Screens only ever read s.tickets / s.parts / s.log, so the ticket simply disappears from all of them.
function removeNow(s, tid, c, info) {
  const t = s.tickets[tid], ps = partsOf(s, tid);
  (s.removed || (s.removed = {}))[tid] = Object.assign({ ticket: Object.assign({}, t, { removeAsk: null }), parts: ps, log: s.log.filter((l) => l.ticketId === tid), removedAt: c.at, removedBy: c.by }, info);
  for (const x of ps) delete s.parts[x.id];
  delete s.tickets[tid];
  s.log = s.log.filter((l) => l.ticketId !== tid);
}

// A ticket with nothing left to do and nothing fitted (every part cancelled, or returned with no
// replacement) closes itself as "cancelled". Adding a part later reopens it, as for any closed ticket.
function autoCloseIfDead(s, c, tid) {
  const t = s.tickets[tid], ps = partsOf(s, tid);
  if (!t || t.closedAt || !ps.length || !ps.every((p) => INERT.has(p.status))) return;
  t.closedAt = c.at; t.closedBy = c.by; t.cancelled = true;
  note(s, c, tid, null, "muted", "Ticket closed: all requests cancelled, nothing was fitted");
}

function ticketEditOf(t, p) {
  const out = { error: "", changes: [], claimNo: null, customer: null, notes: null }, bad = (m) => { out.error = m; return out; };
  if ("claimNo" in p) { const v = str(p.claimNo, 60); if (!v) return bad("Enter the claim number"); if (v !== t.claimNo) { out.claimNo = v; out.changes.push("claim number " + (t.claimNo || "-") + " to " + v); } }
  if (p.customer != null) {
    if (typeof p.customer !== "object") return bad("Invalid customer");
    const cu = Object.assign({}, t.customer || {}); let n = 0;
    for (const [k, len, w] of [["name", 120, "customer name"], ["phone", 30, "phone"], ["company", 120, "company"], ["address", 300, "address"]]) {
      if (!(k in p.customer)) continue;
      const v = str(p.customer[k], len);
      if (!v) return bad("Enter the " + w);
      if (k === "phone" && (digits(v).length < 6 || digits(v).length > 15)) return bad("Enter a valid customer phone number");
      if (v !== (cu[k] || "")) { cu[k] = v; n++; out.changes.push(w); }
    }
    if (n) out.customer = cu;
  }
  if ("notes" in p) { const v = str(p.notes, 500); if (v !== (t.notes || "")) { out.notes = v; out.changes.push("notes"); } }
  return out;
}
function partEditOf(x, p) {
  const out = { error: "", changes: [], name: str(p.name, 120), number: str(p.number, 80), qty: parseInt(p.qty, 10) };
  if (!out.name) out.error = "Every part needs a name";
  else if (!out.number) out.error = "Every part needs a part number";
  else if (!Number.isInteger(out.qty) || out.qty < 1 || out.qty > 9999) out.error = "Enter a quantity of 1 or more";
  if (out.error) return out;
  if (out.name !== x.name) out.changes.push("name " + x.name + " to " + out.name);
  if (out.number !== x.number) out.changes.push("number " + (x.number || "-") + " to " + out.number);
  if (out.qty !== x.qty) out.changes.push("quantity " + x.qty + " to " + out.qty);
  return out;
}

/* ---------- image requests ----------
   Spares asks a branch's Image desk for a photo of one part (a claim part, or a line of an order). The request keeps a copy of what the Image desk needs to
   know (part, number, machine, which claim or PO), so that login never has to see the claims or orders themselves. */
const imgReqs = (s) => s.imgReq || (s.imgReq = {});
function imgTarget(s, p) {
  if (p.pid != null) {
    const x = s.parts[p.pid], t = x && s.tickets[x.ticketId];
    if (!x || !t) return { err: "Part not found" };
    const m = (t.machines || []).find((q) => q.id === x.machineId);
    return { branch: t.branch, snap: { kind: "part", ticketId: x.ticketId, pid: x.id, ref: "Claim " + x.ticketId + (t.claimNo ? " · " + t.claimNo : ""), name: x.name, number: x.number || "", brand: "", machine: m ? machineLabel(m) : "", qty: x.qty } };
  }
  const o = s.orders && s.orders[p.oid], l = o && o.lines.find((q) => q.id === p.lid);
  if (!o || !l || l.cancelled) return { err: "Part not found on that order" };
  return { branch: o.parent ? o.parent.branch : o.branch, snap: { kind: "line", oid: o.id, lid: l.id, ref: o.kind === "po" ? "PO " + o.poNo : "Stock order · " + o.code, name: l.name || "", number: l.number || "", brand: l.brand || "", machine: l.machine || "", qty: l.qty } };
}
/** An image request or photo for an order line is also written on the order's own history, so Delhi sees it as the order's latest update (and is alerted). A device that
    does not hold the order (the Image desk) simply skips this. */
function orderNote(s, snap, c, text) {
  const o = snap && snap.kind === "line" && s.orders && s.orders[snap.oid];
  if (!o) return;
  o.log.push({ at: c.at, sat: c.sat || null, by: c.by, role: c.role, text }); o.updatedAt = c.at; o.pending = !c.sat;
}
const sameTarget = (r, snap) => r.snap.kind === snap.kind && (snap.kind === "part" ? r.snap.pid === snap.pid : r.snap.oid === snap.oid && r.snap.lid === snap.lid);
/** The branch an image request for this part would go to ("" if none). */
// From 2 Dec 2026 a request for an image goes to the asker's OWN Image desk (Delhi: Delhi's; Chennai: Chennai's; the North Spares desk: Delhi's; the South Spares desk: Bangalore's).
// Only when that desk cannot help, a "special request" (with a reason) goes to the fallback desk below.
export const IMG_FALLBACK = { ludhiana: "delhi", chennai: "bangalore", tirupur: "bangalore", bangalore: "delhi" };
export const deskOfUser = (u) => (u && u.role === "spares" ? (u.branch === "bangalore" ? "bangalore" : "delhi") : (u && u.branch) || "");
export const imageBranch = (s, ref) => imgTarget(s, ref).branch || "";
/** What a new request carries besides its id and text: the branch and a copy of the part details. The server checks it against its own records. */
export function imageSnap(s, ref) { const t = imgTarget(s, ref); return t.err ? {} : { branch: t.branch, snap: t.snap }; }
const cleanSnap = (x) => ({ kind: x.kind === "line" ? "line" : "part", ticketId: str(x.ticketId, 60), pid: str(x.pid, 40), oid: str(x.oid, 40), lid: str(x.lid, 40), ref: str(x.ref, 120), name: str(x.name, 120), number: str(x.number, 80), brand: str(x.brand, 60), machine: str(x.machine, 160), qty: Math.max(1, parseInt(x.qty, 10) || 1) });
/** All image requests, oldest first. */
export const imageRequests = (s) => Object.values(s.imgReq || {}).sort((a, b) => a.askedAt - b.askedAt);
/** The latest request for one part ({ pid } or { oid, lid }), or null. */
export function imageFor(s, ref) {
  const snap = ref.pid != null ? { kind: "part", pid: ref.pid } : { kind: "line", oid: ref.oid, lid: ref.lid };
  const list = imageRequests(s).filter((r) => sameTarget(r, snap));
  return list.length ? list[list.length - 1] : null;
}

const RULES = {
  // Spares asks the Image desk of the part's branch for a photo.
  "img.ask": {
    roles: ["spares", "service"],
    check(s, p, c, strict) {
      if (!ID_RE.test(String(p.rq || ""))) return "Invalid request id";
      if (imgReqs(s)[p.rq]) return "Duplicate request id";
      if (strict) { // the server looks the part up itself and writes its own copy of the details into the request
        const t = imgTarget(s, p); if (t.err) return t.err;
        if (!BRANCH_IDS.includes(t.branch)) return "That part has no branch to send the request to";
        p.branch = t.branch; p.snap = t.snap;
        if (c.at >= HUB_FROM) { // the asker's own desk, or the fallback desk for a special request
          const from = deskOfUser(c); if (!BRANCH_IDS.includes(from)) return "Your account is not assigned to a branch. Ask an admin.";
          if (c.role === "service" && !(t.branch === c.branch || hubOf(t.branch) === hubBr(c))) return "That part belongs to another branch";
          p.from = from; p.special = p.special === true;
          if (p.special) { if (!IMG_FALLBACK[from]) return "Your Image desk has no other desk to ask"; if (str(p.text, 300).length < 3) return "Say why your own Image desk cannot help"; p.branch = IMG_FALLBACK[from]; } else p.branch = from;
        } else if (c.role === "service") return "Only Spares can ask for an image";
      }
      if (!p.snap || typeof p.snap !== "object" || !BRANCH_IDS.includes(p.branch)) return "Invalid request";
      const snap = cleanSnap(p.snap);
      if (Object.values(imgReqs(s)).some((r) => r.status !== "closed" && sameTarget(r, snap))) return "An image is already asked for this part. Close that request first.";
      return "";
    },
    run(s, p, c) {
      imgReqs(s)[p.rq] = { id: p.rq, branch: p.branch, from: BRANCH_IDS.includes(p.from) ? p.from : p.branch, special: p.special === true, snap: cleanSnap(p.snap), text: str(p.text, 300) || "I need an image of this part", to: str(p.to, 80), askedBy: c.by, askedAt: c.at, status: "open", gives: [], images: [], chat: [], sentAt: null, closedAt: null };
      const r = imgReqs(s)[p.rq]; orderNote(s, r.snap, c, r.to ? "Image requested from " + r.to + " for " + (r.snap.name || r.snap.number) + ": " + r.text : "Image needed for " + (r.snap.name || r.snap.number) + ": " + r.text); // requests made before the name was recorded keep their old wording
    },
  },
  // The Image desk sends the photo(s).
  "img.give": {
    role: "photo",
    check(s, p, c, strict) {
      const r = imgReqs(s)[p.rq];
      if (!r) return "Request not found";
      if (strict && r.branch !== c.branch) return "That request belongs to the " + branchName(r.branch) + " branch";
      if (strict) p.from = r.from || r.branch;
      if (r.status === "closed") return "This request is closed";
      if (!okImgs(p.img) || !p.img.length) return "Add at least one photo (up to " + MAX_IMGS + ")";
      return "";
    },
    run(s, p, c) {
      const r = imgReqs(s)[p.rq], list = imgs(p.img);
      r.gives.push({ by: c.by, at: c.at, img: list }); r.images.push(...list); r.status = "sent"; r.sentAt = c.at;
      orderNote(s, r.snap, c, "Image sent for " + (r.snap.name || r.snap.number) + (list.length > 1 ? " (" + list.length + " photos)" : ""));
    },
  },
  // Chat between Spares and the Image desk, about one request.
  "img.msg": {
    roles: ["spares", "photo", "service"],
    check(s, p, c, strict) {
      const r = imgReqs(s)[p.rq];
      if (!r) return "Request not found";
      if (strict && c.role === "photo" && r.branch !== c.branch) return "That request belongs to the " + branchName(r.branch) + " branch";
      if (strict && c.role === "service" && c.at < HUB_FROM) return "Only Spares or Image desk can do this";
      if (strict && c.role !== "photo" && c.at >= HUB_FROM && deskOfUser(c) !== (r.from || r.branch)) return "That request was asked by the " + branchName(r.from || r.branch) + " side";
      if (strict) p.from = r.from || r.branch;
      if (p.img != null && !okImgs(p.img)) return "Invalid photo";
      return str(p.text, 500) || imgs(p.img).length ? "" : "Write a message or attach a photo";
    },
    run(s, p, c) { imgReqs(s)[p.rq].chat.push({ id: c.id, by: c.by, role: c.role, at: c.at, sat: c.sat || null, text: str(p.text, 500), img: imgs(p.img) }); },
  },
  // Spares has what it needed (or no longer needs it).
  "img.close": {
    roles: ["spares", "service"],
    check(s, p, c, strict) {
      const r = imgReqs(s)[p.rq];
      if (!r) return "Request not found";
      if (strict && c.role === "service" && c.at < HUB_FROM) return "Only Spares can do this";
      if (strict && c.at >= HUB_FROM && deskOfUser(c) !== (r.from || r.branch)) return "That request was asked by the " + branchName(r.from || r.branch) + " side";
      if (strict) p.from = r.from || r.branch;
      return r.status === "closed" ? "Already closed" : "";
    },
    run(s, p, c) { const r = imgReqs(s)[p.rq]; r.status = "closed"; r.closedAt = c.at; r.closedBy = c.by; r.closeNote = str(p.note, 200); },
  },

  // One chat per ticket, between Spares and the branch. Plain text, short. It lives in the same record as everything else,
  // so it works offline, stays inside the branch, is backed up, and alerts the other side.
  "ticket.msg": {
    roles: ["service", "spares"],
    check(s, p) {
      if (!s.tickets[normTid(p.ticketId)]) return "Ticket not found";
      if (p.img != null && !okImgs(p.img)) return "Invalid photo";
      return str(p.text, 500) || imgs(p.img).length ? "" : "Write a message or attach a photo";
    },
    run(s, p, c) {
      const t = s.tickets[normTid(p.ticketId)];
      (t.chat = t.chat || []).push({ id: c.id, by: c.by, role: c.role, at: c.at, sat: c.sat || null, text: str(p.text, 500), img: imgs(p.img) });
    },
  },

  "ticket.request": {
    role: "service",
    check(s, p) {
      const tid = normTid(p.ticketId);
      if (!tid) return "Enter the ticket ID";
      if (tid.length > 40) return "Ticket ID is too long";
      const t = s.tickets[tid];
      if (!t) { // a new ticket needs the claim and the customer
        const i = ticketInfo(p), n = digits(i.customer.phone).length;
        if (!i.claimNo) return "Enter the claim number";
        if (!i.customer.name) return "Enter the customer name";
        if (n < 6 || n > 15) return "Enter a valid customer phone number";
        if (!i.customer.company) return "Enter the company name";
        if (!i.customer.address) return "Enter the company address";
      }
      const ms = p.machines;
      if (!Array.isArray(ms) || ms.length < 1) return "Add at least one machine";
      if (ms.length > 20) return "At most 20 machines per request";
      const have = new Set(t ? (t.machines || []).map((m) => m.id) : []), seen = new Set(), rows = [];
      for (let i = 0; i < ms.length; i++) {
        const m = ms[i], at = "Machine " + (i + 1) + ": ";
        if (!m || typeof m !== "object" || typeof m.mid !== "string" || !ID_RE.test(m.mid)) return "Invalid machine";
        if (seen.has(m.mid)) return "Duplicate machine id";
        seen.add(m.mid);
        if (!have.has(m.mid)) { // a machine new to this ticket needs its details
          if (!str(m.model, 120)) return at + "enter the machine model";
          if (!str(m.serial, 80)) return at + "enter the serial number";
          if (!num(m.installedOn)) return at + "enter the installation date";
          if (m.img != null && !okImg(m.img)) return at + "invalid machine photo";
        }
        if (!Array.isArray(m.parts) || m.parts.length < 1) return at + "add at least one part";
        rows.push(...m.parts);
      }
      const e = checkRows(s, rows);
      if (e) return e;
      if (!rows.every((r) => str(r.number, 80))) return "Every part needs a part number";
      if (!rows.every((r) => imgs(r.img).length >= MIN_PART_IMGS)) return "Add at least " + MIN_PART_IMGS + " photos of each part";
      return "";
    },
    run(s, p, c) {
      const tid = normTid(p.ticketId), t = s.tickets[tid], have = new Set(t ? (t.machines || []).map((m) => m.id) : []);
      addParts(s, c, tid, ticketInfo(p), p.machines.map((m) => ({ id: m.mid, info: have.has(m.mid) ? null : machineInfo(m), rows: m.parts })), null);
      const tk = s.tickets[tid];
      if (p.urgent === true && tk && !tk.urgent) { tk.urgent = { by: c.by, at: c.at }; note(s, c, tid, null, "bad", "Marked URGENT"); }
    },
  },

  // Spares checks the photo/description with Service. Query -> reply -> confirm, all on the timeline.
  "part.confirm": {
    role: "spares",
    check(s, p) { return needPart(s, p, PRE_DISPATCH) || (s.parts[p.pid].confirmedAt ? "Already confirmed" : ""); },
    run(s, p, c) {
      const x = s.parts[p.pid];
      x.confirmedAt = c.at; x.confirmedBy = c.by; x.thread.push({ kind: "confirm", by: c.by, role: c.role, at: c.at, text: str(p.note) }); touch(x, c);
      note(s, c, x.ticketId, x.id, "ok", "Spares confirmed with claims that " + x.name + " is the part wanted" + (str(p.note) ? ". " + str(p.note) : ""));
    },
  },

  "part.query": {
    role: "spares",
    check(s, p) { return needPart(s, p, PRE_DISPATCH) || (str(p.text) ? "" : "Write your question for claims"); },
    run(s, p, c) {
      const x = s.parts[p.pid];
      x.confirmedAt = null; x.thread.push({ kind: "query", by: c.by, role: c.role, at: c.at, text: str(p.text) }); touch(x, c);
      note(s, c, x.ticketId, x.id, "warn", "Spares asked claims about " + x.name + ": " + str(p.text));
    },
  },

  "part.reply": {
    role: "service",
    check(s, p) {
      const e = needPart(s, p, PRE_DISPATCH.concat(["dispatched", "received", "fitted", "wrong"]));
      if (e) return e;
      if (!s.parts[p.pid].thread.some((m) => m.role === "spares")) return "Spares has not written to you about this part";
      if (p.img != null && !okImgs(p.img)) return "Invalid photo";
      return str(p.text) || imgs(p.img).length ? "" : "Write a reply or attach a photo";
    },
    run(s, p, c) {
      const x = s.parts[p.pid];
      x.thread.push({ kind: "reply", by: c.by, role: c.role, at: c.at, text: str(p.text), img: imgs(p.img) }); touch(x, c);
      note(s, c, x.ticketId, x.id, "info", "Claims replied about " + x.name + (str(p.text) ? ": " + str(p.text) : "") + (imgs(p.img).length ? " (photo attached)" : ""));
    },
  },

  "part.in_stock": {
    role: "spares",
    check: (s, p) => needPart(s, p, ["requested"]),
    run(s, p, c) {
      const x = s.parts[p.pid];
      x.status = "in_stock"; x.respondedAt = c.at; x.respondedBy = c.by;
      x.stockNote = str(p.loc, 80); x.note = str(p.note); touch(x, c);
      note(s, c, x.ticketId, x.id, "ok", "Spares: " + x.name + " is in stock" + (x.stockNote ? " (" + x.stockNote + ")" : "") + (x.note ? ". " + x.note : ""));
    },
  },

  // One-time switch, written by the server itself (never by a person): from here on Benky and Juita are ordinary claims.
  // Every branch-handled part that is still waiting (status "requested") becomes a normal Spares claim with a fresh 24 h clock.
  // Parts the branch already received, fitted or cancelled are left exactly as they are. Nothing is removed.
  "sys.benky_release": {
    role: "spares",
    check: (s, p, c) => (c.by !== SYSTEM ? "Only the system can do this" : s.legacyOwn === false ? "Already done" : ""),
    run(s, p, c) {
      s.legacyOwn = false;
      for (const x of allParts(s)) if (x.own && x.status === "requested") takeOver(s, x, c, "Now handled by Spares like every other claim");
    },
  },

  // One-time, written by the server: the claim steps changed, so every claim still waiting for Arjun starts a fresh 24 h clock. Nothing else changes.
  "sys.renew_clock": {
    role: "spares",
    check: (s, p, c) => (c.by !== SYSTEM ? "Only the system can do this" : s.clockRenewed ? "Already done" : ""),
    run(s, p, c) {
      s.clockRenewed = true;
      for (const x of allParts(s)) if (x.status === "requested" && !x.own) {
        x.dueAt = c.sat ? c.sat + SLA_MS : null; touch(x, c);
        note(s, c, x.ticketId, x.id, "info", "The claim steps changed, so the 24 h clock for " + x.name + " starts again now");
      }
    },
  },

  // One-time, written by the server on the owner's request: hides test tickets / test orders everywhere. It only ever ADDS an event; the old
  // events stay in the log (and in every backup). Only the tickets and orders named in the event are hidden, nothing else is touched.
  "sys.hide_test": {
    role: "spares",
    check: (s, p, c) => (c.by !== SYSTEM ? "Only the system can do this" : ""),
    run(s, p, c) {
      const tids = new Set((Array.isArray(p && p.tickets) ? p.tickets : []).map(normTid)), oids = new Set((Array.isArray(p && p.orders) ? p.orders : []).map(String));
      const pids = new Set();
      for (const x of Object.values(s.parts)) if (tids.has(x.ticketId)) pids.add(x.id);
      for (const id of pids) delete s.parts[id];
      for (const id of tids) delete s.tickets[id];
      s.log = s.log.filter((l) => !tids.has(l.ticketId));
      if (s.orders) for (const id of oids) delete s.orders[id];
      if (s.prices) s.prices = s.prices.filter((r) => !oids.has(r.oid) && !pids.has(r.pid));
    },
  },

  // Spares decides to let the branch handle one claim itself (the branch then marks it received / fitted, as it always did for Benky and Juita).
  // The hub desk (Delhi for Ludhiana, Bangalore for Chennai and Tirupur) either supplies the part from its own stock or forwards it to Spares with a remark.
  "part.forward": {
    role: "service",
    check(s, p, c, strict) {
      const x = s.parts[p && p.pid];
      if (!x) return "Part not found";
      if (!x.hub) return "This part is not waiting with a hub desk";
      if (strict && hubBr(c) !== x.hub) return "Only the " + branchName(x.hub) + " desk can forward this";
      return str(p.reason, 300).length >= 3 ? "" : "Say why you are forwarding it (what you do not have)";
    },
    run(s, p, c) {
      const x = s.parts[p.pid], hub = x.hub;
      x.fwd = { by: c.by, at: c.at, hub, reason: str(p.reason, 300) }; x.hub = null; x.sentAt = c.sat || x.sentAt; x.dueAt = c.sat ? c.sat + SLA_MS : null; touch(x, c);
      note(s, c, x.ticketId, x.id, "info", branchName(hub) + " forwarded " + x.name + " to Spares: " + x.fwd.reason + ". Spares has 24 h to respond.");
    },
  },
  "part.hubship": {
    role: "service",
    check(s, p, c, strict) {
      const x = s.parts[p && p.pid];
      if (!x) return "Part not found";
      if (!x.hub) return "This part is not waiting with a hub desk";
      if (strict && hubBr(c) !== x.hub) return "Only the " + branchName(x.hub) + " desk can send this";
      return "";
    },
    run(s, p, c) {
      const x = s.parts[p.pid], hub = x.hub, d = [str(p.courier, 60), str(p.tracking, 80) && "No. " + str(p.tracking, 80)].filter(Boolean).join(" · ");
      x.hubShip = { by: c.by, at: c.at, hub }; x.hub = null; x.status = "dispatched"; x.dispatchedAt = c.at; x.dispatchedBy = c.by; x.dispatchNote = d.slice(0, 200);
      x.dispatchInfo = { courier: str(p.courier, 60), tracking: str(p.tracking, 80), po: "" }; touch(x, c);
      note(s, c, x.ticketId, x.id, "info", branchName(hub) + " sent " + x.name + " from its own stock" + (d ? " (" + d + ")" : "") + (str(p.note) ? ". " + str(p.note) : ""));
    },
  },

  // The South desk (Bangalore Spares) cannot supply it: it goes to the North desk (Delhi Spares), with a reason.
  "part.escalate": {
    role: "spares",
    check(s, p, c, strict) {
      const x = s.parts[p && p.pid];
      if (!x) return "Part not found";
      if (x.hub) return "Still with the " + branchName(x.hub) + " desk";
      if (x.esc) return "Already forwarded to Delhi";
      if (x.own) return "Handled by the branch";
      if (regionOf((s.tickets[x.ticketId] || {}).branch) !== "south") return "Only South claims can be forwarded to Delhi";
      if (strict && regionOf(c.branch) !== "south") return "Only the South desk can forward to Delhi";
      if (!["requested", "not_in_stock"].includes(x.status)) return 'Not possible while the part is "' + ST[x.status].label + '"';
      return str(p.reason, 300).length >= 3 ? "" : "Say why you need Delhi's help (what you do not have)";
    },
    run(s, p, c) {
      const x = s.parts[p.pid]; x.esc = { by: c.by, at: c.at, reason: str(p.reason, 300) };
      if (!x.respondedAt) { x.sentAt = c.sat || x.sentAt; x.dueAt = c.sat ? c.sat + SLA_MS : x.dueAt; }
      touch(x, c); note(s, c, x.ticketId, x.id, "info", "South Spares asked Delhi Spares for help with " + x.name + ": " + x.esc.reason);
    },
  },

  // Permanent deletion, in two steps. Whoever filled in a ticket, an order or a manual price asks; Management approves; the server then removes the
  // record and everything attached to it (it keeps a copy in a hidden archive table). Demo data is cleared this way.
  "del.request": {
    roles: ["service", "spares", "manager"],
    check(s, p, c, strict) {
      if (!ID_RE.test(String(p.rid || "")) || (s.delReq || {})[p.rid]) return "Invalid or duplicate request id";
      if (!strict) return ""; // history is replayed as it was recorded: the record may have been deleted since, which is the point
      const reg = regionOf(c.branch), mine = (b) => c.role === "manager" || (c.role === "service" && (c.branch === b || hubOf(b) === hubBr(c))) || (c.role === "spares" && regionOf(b) === reg);
      let branch = null, label = "";
      if (p.kind === "ticket") {
        const t = s.tickets[normTid(p.ref)]; if (!t) return "Ticket not found";
        if (strict && !mine(t.branch)) return "That claim belongs to another desk";
        branch = t.branch; label = "Claim " + t.ticketId + (t.claimNo ? " (" + t.claimNo + ")" : "");
      } else if (p.kind === "order") {
        const o = Ord.orderOf(s, p.ref); if (!o) return "Order not found";
        if (o.parent) return "Delete the branch request instead: the order asked of Spares goes with it";
        if (strict && !mine(o.branch)) return "That order belongs to another desk";
        branch = o.branch; label = (o.kind === "po" && o.poNo ? "PO " + o.poNo : o.code || "Order") + (o.intent === "inquiry" ? " (enquiry)" : "");
      } else if (p.kind === "price") {
        const r = (s.prices || []).find((x) => x.key === p.ref); if (!r) return "Price not found";
        if (r.src !== "manual") return "Only a price you added by hand can be deleted on its own. Prices from a claim or an order go with it";
        if (strict && !(c.role === "manager" || (c.role === "spares" && (r.region || "north") === reg))) return "That price belongs to the other desk";
        label = "Price: " + r.supplier + " · " + (r.number || r.name);
      } else return "Choose what to delete";
      if (Object.values(s.delReq || {}).some((x) => x.status === "pending" && x.kind === p.kind && x.ref === p.ref)) return "Deletion is already requested";
      if (strict) { p.label = label; p.branch = branch; p.region = p.kind === "price" ? ((s.prices || []).find((x) => x.key === p.ref).region || "north") : regionOf(branch); }
      return "";
    },
    run(s, p, c) { (s.delReq || (s.delReq = {}))[p.rid] = { id: p.rid, kind: p.kind, ref: p.kind === "ticket" ? normTid(p.ref) : p.ref, label: str(p.label, 160), branch: p.branch || null, region: p.region || "north", by: c.by, role: c.role, at: c.at, reason: str(p.reason, 300), status: "pending" }; },
  },
  "del.answer": {
    role: "manager",
    check(s, p) { const r = (s.delReq || {})[p.rid]; return !r ? "Request not found" : r.status !== "pending" ? "Already answered" : p.answer !== "approve" && p.answer !== "reject" ? "Choose approve or reject" : ""; },
    run(s, p, c) { const r = s.delReq[p.rid]; r.status = p.answer === "approve" ? "approved" : "rejected"; r.answeredBy = c.by; r.answeredAt = c.at; },
  },
  // Management clears every record (not the people). Used once, to remove the demo data before the real start.
  "del.all": {
    role: "manager",
    check: (s, p) => (p.confirm === "DELETE ALL DEMO DATA" ? "" : "Type DELETE ALL DEMO DATA to confirm"),
    run(s, p, c) { s.delAllAt = c.at; },
  },

  "part.delegate": {
    role: "spares",
    check(s, p) {
      if (ownPart(s, p)) return "Already handled by the branch";
      const x = s.parts[p && p.pid];
      if (x && x.replacesPartId) return "A replacement for a wrong part cannot be handed to the branch";
      return needPart(s, p, ["requested"]);
    },
    run(s, p, c) {
      const x = s.parts[p.pid];
      x.own = true; x.delegated = true; x.dueAt = null; touch(x, c);
      note(s, c, x.ticketId, x.id, "info", "Spares asked the branch to handle " + x.name + " itself" + (str(p.reason) ? ": " + str(p.reason) : ""));
    },
  },

  // Spares takes a branch-handled claim back (only while the branch has not acted on it).
  "part.reclaim": {
    role: "spares",
    check: (s, p) => (ownPart(s, p) ? needPart(s, p, ["requested"]) : s.parts[p && p.pid] ? "Already handled by Spares" : "Part not found"),
    run(s, p, c) { takeOver(s, s.parts[p.pid], c, "Spares took this claim back"); },
  },

  /* How a claim part is handled. Arjun first decides three things (this also answers the 24 h clock):
       - consumable or not, and under warranty or not. ONLY a non-consumable part under warranty is a claim on the supplier. A consumable part
         (whatever the warranty) and any part out of warranty is billed to the customer: he sends a price, the branch tells the customer.
       - how he will supply it: from his stock, from a stock machine (the part is refitted later), from the local market, or from the supplier.
     A claim is supplied to the customer first and claimed from the supplier afterwards (it can take weeks and never blocks dispatch). If the supplier
     refuses, Arjun buys the part himself and the customer gets it free of charge. What Arjun paid is for his eyes only. */
  "part.assess": {
    role: "spares",
    check(s, p, c, strict) {
      const x = s.parts[p && p.pid];
      if (!x) return "Part not found";
      if (!PRE_DISPATCH.includes(x.status) || x.assess) return x.assess ? "This part was already checked" : 'Not possible while the part is "' + ST[x.status].label + '"';
      if (x.replacesPartId) return "A replacement for a wrong part needs no warranty check";
      if (typeof p.consumable !== "boolean") return "Say whether it is a consumable part";
      if (p.warranty !== "in" && p.warranty !== "out") return "Say whether it is under warranty";
      if (typeof p.ready !== "boolean") return "Say whether you have the part now";
      if (!(p.cost == null || p.cost === "" || num(p.cost))) return "Enter the cost as a number";
      if (strict) { // the server also checks the details a branch never receives
        const billable = p.consumable || p.warranty === "out";
        if (!["stock", "machine", "local", "supplier"].includes(p.source)) return "Choose how you will supply it";
        if (billable && p.source === "machine") return "A part that is billed is not taken from a stock machine";
        if (p.ready !== (p.source === "stock" || p.source === "machine")) return "Having the part now only fits stock or a stock machine";
        if (p.source === "machine" && !str(p.machine, 80)) return "Say which machine the part comes from";
      }
      return "";
    },
    run(s, p, c) {
      const x = s.parts[p.pid], billable = p.consumable || p.warranty === "out";
      x.assess = { consumable: p.consumable, warranty: p.warranty, billable, source: str(p.source, 20), ready: p.ready, machine: str(p.machine, 80), at: c.at, by: c.by };
      if (x.status === "requested") x.status = p.ready ? "in_stock" : "not_in_stock"; else if (p.ready) x.status = "in_stock"; // (older claims were answered before this check existed)
      if (!x.respondedAt) { x.respondedAt = c.at; x.respondedBy = c.by; }
      x.note = str(p.note) || x.note;
      if (x.assess.source === "machine") x.borrowed = { machine: x.assess.machine, at: c.at, refitted: false };
      if (num(p.cost)) addCost(x, num(p.cost), c, "Part", p.costCur);
      touch(x, c);
      note(s, c, x.ticketId, x.id, billable ? "warn" : "info", "Spares checked " + x.name + ": " + (p.consumable ? "a consumable part, billed to the customer" : p.warranty === "out" ? "out of warranty, billed to the customer" : "under warranty, a claim"));
    },
  },

  // The claim on the supplier: Arjun raises it (the supplier's name is required) and may give the price the supplier quoted, which goes into the
  // supplier price memory with its date, so nobody has to ask for the same price again.
  "part.claim": {
    role: "spares",
    check(s, p) {
      const x = s.parts[p && p.pid];
      if (!x) return "Part not found";
      if (!x.assess || x.assess.billable) return "Only a non-consumable part under warranty is claimed from the supplier";
      if (INERT.has(x.status)) return "That part was cancelled";
      if (x.claim) return "Already raised with a supplier";
      if (!str(p.supplier, 120)) return "Enter the supplier";
      if (!(p.price == null || p.price === "" || num(p.price))) return "Enter the price as a number";
      return p.priceCur == null || p.priceCur === "" || /^[A-Za-z]{2,4}$/.test(String(p.priceCur).trim()) ? "" : "Enter the currency as a code, for example USD or RMB";
    },
    run(s, p, c) {
      const x = s.parts[p.pid], sup = str(p.supplier, 120), price = num(p.price), cur = Ord.curCode(p.priceCur);
      x.claim = { supplier: sup, ref: str(p.ref, 80), price: price || null, priceCur: cur, at: c.at, state: "raised" };
      x.suppliers.push({ supplier: sup, at: c.at, via: "", price: price ? Ord.fmtMoney(price, cur) : "", eta: null, note: "Claim raised with the supplier" + (str(p.ref, 80) ? " · ref " + str(p.ref, 80) : "") });
      touch(x, c);
      note(s, c, x.ticketId, x.id, "info", "Spares raised the claim for " + x.name + " with " + sup + (str(p.ref, 80) ? " (ref " + str(p.ref, 80) + ")" : "") + (price ? ", price " + Ord.fmtMoney(price, cur) : ""), true);
      if (price && sup !== HIDDEN) Ord.priceFromClaim(s, { supplier: sup, number: x.number, name: x.name, qty: x.qty, price, cur, region: deskRegion(s, x) }, c);
    },
  },

  "part.claim_answer": {
    role: "spares",
    check(s, p) {
      const x = s.parts[p && p.pid];
      if (!x || !x.claim) return "Raise the claim with a supplier first";
      if (x.claim.state !== "raised") return "The supplier has already answered";
      return p.answer === "agree" || p.answer === "refuse" ? "" : "Choose whether the supplier agrees or refuses";
    },
    run(s, p, c) {
      const x = s.parts[p.pid];
      x.claim.state = p.answer === "agree" ? "agreed" : "refused"; x.claim.answeredAt = c.at; touch(x, c);
      note(s, c, x.ticketId, x.id, p.answer === "agree" ? "ok" : "warn", (x.claim.supplier === HIDDEN ? "The supplier" : x.claim.supplier) + (p.answer === "agree" ? " agreed to cover " : " refused to cover ") + x.name + (p.answer === "agree" ? "" : ". Spares buys it and the customer gets it free of charge"), true);
    },
  },

  // The end of the claim on the supplier: its part arrived (agreed), or Arjun bought one himself and absorbed the cost (refused).
  "part.claim_done": {
    role: "spares",
    check(s, p) {
      const x = s.parts[p && p.pid];
      if (!x || !x.claim) return "Raise the claim with a supplier first";
      if (x.claim.state !== "agreed" && x.claim.state !== "refused") return x.claim.state === "raised" ? "Wait for the supplier's answer" : "This claim is already settled";
      return p.cost == null || p.cost === "" || num(p.cost) ? "" : "Enter the cost as a number";
    },
    run(s, p, c) {
      const x = s.parts[p.pid], got = x.claim.state === "agreed";
      x.claim.state = got ? "received" : "absorbed"; x.claim.doneAt = c.at;
      if (num(p.cost)) addCost(x, num(p.cost), c, got ? "Part" : "Bought, absorbed", p.costCur);
      touch(x, c);
      note(s, c, x.ticketId, x.id, "ok", got ? "The supplier's part for " + x.name + " arrived" : "Spares bought the part for " + x.name + " and absorbed the cost", true);
    },
  },

  // A part taken from a stock machine is back in it.
  "part.refitted": {
    role: "spares",
    check(s, p) {
      const x = s.parts[p && p.pid];
      if (!x || !x.borrowed) return "No part was taken from a stock machine";
      if (x.borrowed.refitted) return "Already refitted";
      return x.claim && (x.claim.state === "received" || x.claim.state === "absorbed") ? "" : "Wait until the replacement part is in hand";
    },
    run(s, p, c) {
      const x = s.parts[p.pid]; x.borrowed.refitted = true; x.borrowed.refittedAt = c.at; touch(x, c);
      note(s, c, x.ticketId, x.id, "ok", "The part taken from " + x.borrowed.machine + " is refitted");
    },
  },

  // Spares tells the branch "I am on it" before the stock answer is known. Changes nothing else: same status, same 24 h clock.
  "part.in_progress": {
    role: "spares",
    check(s, p) { return needPart(s, p, ["requested"]) || (s.parts[p.pid].inProgressAt ? "Already marked in progress" : ""); },
    run(s, p, c) {
      const x = s.parts[p.pid];
      x.inProgressAt = c.at; x.inProgressBy = c.by; touch(x, c);
      note(s, c, x.ticketId, x.id, "info", "Spares acknowledged the claim for " + x.name + ", work in progress");
    },
  },

  "part.not_in_stock": {
    role: "spares",
    check: (s, p) => needPart(s, p, ["requested"]),
    run(s, p, c) {
      const x = s.parts[p.pid];
      x.status = "not_in_stock"; x.respondedAt = c.at; x.respondedBy = c.by; x.note = str(p.note); touch(x, c);
      const sup = str(p.supplier, 120);
      if (sup) x.suppliers.push({ supplier: sup, at: num(p.contactedAt) || c.at, via: "", price: "", eta: null, note: "Initial enquiry" });
      note(s, c, x.ticketId, x.id, "bad", "Spares: " + x.name + " is not in stock, sourcing started" + (sup ? ". Contacted " + sup : "") + (x.note ? ". " + x.note : ""));
    },
  },

  "part.supplier": {
    role: "spares",
    check(s, p) { return needPart(s, p, ["not_in_stock", "on_order"]) || (str(p.supplier, 120) ? "" : "Enter the supplier"); },
    run(s, p, c) {
      const x = s.parts[p.pid];
      const e = { supplier: str(p.supplier, 120), at: num(p.contactedAt) || c.at, via: str(p.via, 120), price: str(p.price, 60), eta: num(p.eta), note: str(p.note) };
      x.suppliers.push(e); touch(x, c);
      note(s, c, x.ticketId, x.id, "info", "Spares contacted " + e.supplier + (e.price ? ", quote " + e.price : "") + (e.eta ? ", promised " + day(e.eta) : "") + (e.note ? ". " + e.note : ""), true);
    },
  },

  /* The supplier claim. The supplier either agrees to cover the part or disagrees.
       Agrees:    we give it from stock (and wait for the supplier's part), or we wait for the supplier's part and then send it.
       Disagrees: the customer pays. Spares quotes a price, the branch records the customer's answer,
                  then we send it from stock, or buy it (locally or from the supplier, with a PO) and send it. */
  "part.sanswer": {
    role: "spares",
    check(s, p) {
      const e = needPart(s, p, PRE_DISPATCH);
      if (e) return e;
      const x = s.parts[p.pid];
      if (x.replacesPartId) return "A replacement needs no supplier claim";
      if (p.answer !== "agree" && p.answer !== "reject") return "Choose whether the supplier agrees or disagrees";
      return x.sup ? "The supplier has already answered" : "";
    },
    run(s, p, c) {
      const x = s.parts[p.pid];
      x.sup = { name: str(p.supplier, 120) || "the supplier", ref: str(p.ref, 80), state: p.answer === "agree" ? "agreed" : "rejected", decidedAt: c.at, decidedBy: c.by, note: str(p.note) }; touch(x, c);
      note(s, c, x.ticketId, x.id, "muted", x.sup.name + (p.answer === "agree" ? " agreed to cover " : " disagreed to cover ") + x.name + (x.sup.ref ? " (ref " + x.sup.ref + ")" : "") + (str(p.note) ? ". " + str(p.note) : ""));
    },
  },

  // The supplier's part has arrived (to replace stock we gave away, or to supply a part we did not have).
  "part.sreceive": {
    role: "spares",
    check(s, p) {
      const e = needPart(s, p, PRE_DISPATCH.concat(["dispatched", "received", "fitted", "wrong"]));
      if (e) return e;
      const x = s.parts[p.pid];
      return x.sup && x.sup.state === "agreed" ? "" : "The supplier has not agreed to cover this part";
    },
    run(s, p, c) {
      const x = s.parts[p.pid];
      x.sup.state = "received"; x.sup.receivedAt = c.at; touch(x, c);
      if (["requested", "not_in_stock", "on_order"].includes(x.status)) { // we had none: this is the part we will send
        if (!x.respondedAt) { x.respondedAt = c.at; x.respondedBy = c.by; }
        x.status = "in_stock"; x.arrivedAt = c.at;
      }
      note(s, c, x.ticketId, x.id, "muted", "Spares received " + x.name + " from " + x.sup.name + (str(p.note) ? ". " + str(p.note) : ""));
    },
  },

  "part.quote": {
    role: "spares",
    check(s, p) {
      const e = needPart(s, p, PRE_DISPATCH);
      if (e) return e;
      const x = s.parts[p.pid];
      if (!(x.sup && x.sup.state === "rejected") && !(x.assess && x.assess.billable)) return "Only a billed part (a consumable, or out of warranty) gets a customer price";
      if (x.quote && x.quote.state === "accepted") return "The quote was already accepted";
      if (!num(p.amount)) return "Enter the price";
      return p.cur == null || p.cur === "" || Ord.QUOTE_CURRENCIES.includes(String(p.cur).trim().toUpperCase()) ? "" : "A customer price is in INR or USD";
    },
    run(s, p, c) {
      const x = s.parts[p.pid], cur = String(p.cur || "").trim().toUpperCase() === "USD" ? "USD" : "INR";
      x.quote = { amount: num(p.amount), cur, note: str(p.note), at: c.at, by: c.by, state: "sent" }; touch(x, c);
      note(s, c, x.ticketId, x.id, "warn", "Spares sent a quote for " + x.name + ": " + Ord.fmtMoney(num(p.amount), cur) + (str(p.note) ? ". " + str(p.note) : ""));
    },
  },

  "part.quote_reply": {
    role: "service",
    check(s, p) {
      const e = needPart(s, p, PRE_DISPATCH);
      if (e) return e;
      const x = s.parts[p.pid];
      if (!(x.quote && x.quote.state === "sent")) return "There is no quote to answer";
      return typeof p.accept === "boolean" ? "" : "Say whether the customer accepts or declines";
    },
    run(s, p, c) {
      const x = s.parts[p.pid];
      x.quote.state = p.accept ? "accepted" : "declined"; x.quote.decidedAt = c.at; x.quote.decidedBy = c.by; touch(x, c);
      if (p.accept) note(s, c, x.ticketId, x.id, "ok", "The customer accepted the quote for " + x.name + (str(p.note) ? ". " + str(p.note) : ""));
      else { // the customer said no: the request ends
        x.status = "cancelled"; x.cancelledAt = c.at; x.cancelReason = "The customer declined the quote";
        note(s, c, x.ticketId, x.id, "muted", "The customer declined the quote for " + x.name + (str(p.note) ? ". " + str(p.note) : ""));
        autoCloseIfDead(s, c, x.ticketId);
      }
    },
  },

  "part.order": {
    role: "spares",
    check(s, p) {
      const e = needPart(s, p, ["requested", "not_in_stock"]);
      if (e) return e;
      const x = s.parts[p.pid];
      if (!x.replacesPartId) { // buying a part is only for a claim the supplier disagreed with, once the customer accepted the quote
        if (!x.sup) return "Record the supplier's answer first";
        if (!(x.sup.state === "rejected" && x.quote && x.quote.state === "accepted")) return "Buying needs the supplier to disagree and the customer to accept the quote";
      }
      if (!str(p.supplier, 120)) return "Enter who you are buying from";
      if (p.source !== "local" && p.source !== "supplier") return "Choose local market or supplier";
      return str(p.po, 60) ? "" : "Enter the PO number";
    },
    run(s, p, c) {
      const x = s.parts[p.pid];
      if (!x.respondedAt) { x.respondedAt = c.at; x.respondedBy = c.by; }
      x.status = "on_order";
      x.order = { supplier: str(p.supplier, 120), source: p.source, po: str(p.po, 60), price: str(p.price, 60), eta: num(p.eta), tracking: str(p.tracking, 120), orderedAt: c.at };
      x.suppliers.push({ supplier: x.order.supplier, at: c.at, via: "", price: x.order.price, eta: x.order.eta, note: "Order placed" + (x.order.po ? " · PO " + x.order.po : "") });
      touch(x, c);
      note(s, c, x.ticketId, x.id, "info", "Spares: " + x.name + " on order with " + x.order.supplier + (x.order.po && x.order.po !== "-" ? " (PO " + x.order.po + ")" : "") + (x.order.eta ? ", expected " + day(x.order.eta) : ""), true);
    },
  },

  "part.order_update": {
    role: "spares",
    check: (s, p) => needPart(s, p, ["on_order"]),
    run(s, p, c) {
      const x = s.parts[p.pid];
      x.order = Object.assign({}, x.order, { po: str(p.po, 60), eta: num(p.eta), tracking: str(p.tracking, 120) });
      touch(x, c);
      note(s, c, x.ticketId, x.id, "info", "Spares updated the order" + (x.order.eta ? ": expected " + day(x.order.eta) : "") + (x.order.tracking ? ", tracking " + x.order.tracking : "") + (str(p.note) ? ". " + str(p.note) : ""));
    },
  },

  "part.arrived": {
    role: "spares",
    check: (s, p) => needPart(s, p, ["on_order", "not_in_stock"]),
    run(s, p, c) {
      const x = s.parts[p.pid];
      x.status = "in_stock"; x.arrivedAt = c.at; x.stockNote = str(p.loc, 80); touch(x, c);
      if (num(p.cost)) addCost(x, num(p.cost), c, "Part", p.costCur);
      if (x.claim && x.assess && x.assess.source === "supplier" && (x.claim.state === "agreed" || x.claim.state === "refused")) { x.claim.state = x.claim.state === "agreed" ? "received" : "absorbed"; x.claim.doneAt = c.at; }
      note(s, c, x.ticketId, x.id, "ok", "Spares: " + x.name + " arrived in stock" + (x.stockNote ? " (" + x.stockNote + ")" : ""));
    },
  },

  // In stock -> Claims asks Spares to dispatch -> Spares gives the date -> (Spares dispatches) -> Claims receives.
  "part.dispatch_request": {
    role: "service",
    check(s, p) { return needPart(s, p, ["in_stock"]) || (s.parts[p.pid].dispatchReqAt ? "Dispatch has already been requested" : ""); },
    run(s, p, c) {
      const x = s.parts[p.pid];
      x.dispatchReqAt = c.at; x.dispatchReqBy = c.by; touch(x, c);
      note(s, c, x.ticketId, x.id, "warn", "Claims asked Spares to dispatch " + x.name + (str(p.note) ? ". " + str(p.note) : ""));
    },
  },

  "part.dispatch_date": {
    role: "spares",
    check(s, p) {
      const e = needPart(s, p, ["in_stock"]);
      if (e) return e;
      const x = s.parts[p.pid], old = x.replacesPartId && s.parts[x.replacesPartId];
      if (old && old.status !== "returned") return "The wrong part (" + (old.number || old.name) + ") must be returned and confirmed before this replacement can be scheduled";
      return supGate(x) || (num(p.date) ? "" : "Choose the dispatch date");
    },
    run(s, p, c) {
      const x = s.parts[p.pid];
      x.dispatchDate = num(p.date); x.dispatchDateAt = c.at; touch(x, c);
      note(s, c, x.ticketId, x.id, "info", "Spares will dispatch " + x.name + " on " + day(x.dispatchDate) + (str(p.note) ? ". " + str(p.note) : ""));
    },
  },

  "part.dispatch": {
    role: "spares",
    check(s, p) {
      const e = needPart(s, p, ["in_stock"]);
      if (e) return e;
      const x = s.parts[p.pid], old = x.replacesPartId && s.parts[x.replacesPartId];
      if (old && old.status !== "returned") return "The wrong part (" + (old.number || old.name) + ") must be returned and confirmed before this replacement can be dispatched";
      return supGate(x);
    },
    run(s, p, c) {
      const x = s.parts[p.pid];
      const d = [str(p.courier, 60), str(p.tracking, 80) && "No. " + str(p.tracking, 80), str(p.po, 60) && "PO " + str(p.po, 60), str(p.trk, 120)].filter(Boolean).join(" · ");
      x.status = "dispatched"; x.dispatchedAt = c.at; x.dispatchedBy = c.by; x.dispatchNote = d.slice(0, 200); x.dispatchInfo = { courier: str(p.courier, 60), tracking: str(p.tracking, 80), po: str(p.po, 60) }; touch(x, c);
      note(s, c, x.ticketId, x.id, "info", "Spares dispatched " + x.name + " to claims" + (x.dispatchNote ? " (" + x.dispatchNote + ")" : "") + (str(p.note) ? ". " + str(p.note) : ""));
    },
  },

  "part.received": {
    role: "service",
    check: (s, p) => needPart(s, p, ["dispatched"].concat(ownPart(s, p) ? ["requested"] : [])),
    run(s, p, c) {
      const x = s.parts[p.pid];
      x.status = "received"; x.receivedAt = c.at; touch(x, c);
      note(s, c, x.ticketId, x.id, "info", "Claims received " + x.name);
    },
  },

  "part.fitted": {
    role: "service",
    check: (s, p) => needPart(s, p, ["dispatched", "received"].concat(ownPart(s, p) ? ["requested"] : [])),
    run(s, p, c) {
      const x = s.parts[p.pid];
      x.status = "fitted"; x.fittedAt = c.at; touch(x, c);
      note(s, c, x.ticketId, x.id, "ok", "Claims: " + x.name + " fitted, machine running" + (str(p.note) ? ". " + str(p.note) : ""));
    },
  },

  "part.wrong": {
    role: "service",
    check(s, p) {
      const e = needPart(s, p, ["dispatched", "received", "fitted"]);
      if (e) return e;
      if (ownPart(s, p)) return "Benky/Juita claims are handled by the branch, nothing goes back to Spares";
      if (!str(p.reason)) return "Say what is wrong with the part";
      if (p.replacement) return checkRows(s, [p.replacement]);
      return "";
    },
    run(s, p, c) {
      const x = s.parts[p.pid];
      x.status = "wrong"; x.wrongAt = c.at; x.wrongBy = c.by; x.wrongReason = str(p.reason); touch(x, c);
      note(s, c, x.ticketId, x.id, "bad", "Claims flagged " + x.name + " as the wrong part: " + x.wrongReason + ". It must go back to Spares.");
      const t = s.tickets[x.ticketId];
      if (t && t.closedAt) { t.closedAt = null; t.reopenedAt = c.at; t.cancelled = false; note(s, c, x.ticketId, null, "bad", "Ticket reopened: wrong part"); }
      if (p.replacement) {
        addParts(s, c, x.ticketId, null, [{ id: x.machineId, rows: [p.replacement] }], x.id);
        x.replacedByPartId = p.replacement.pid;
        const r = s.parts[p.replacement.pid];
        if (!r.images.length) r.images = x.images.slice();                 // Spares sees the same photos
        r.confirmedAt = c.at; r.confirmedBy = c.by;                         // claims already said why: no second confirm, no second question
        r.thread.push({ kind: "confirm", by: c.by, role: c.role, at: c.at, text: "Replacement. Wrong: " + x.wrongReason });
      }
    },
  },

  "part.return_sent": {
    role: "service",
    check(s, p) { return needPart(s, p, ["wrong"]) || (s.parts[p.pid].returnSentAt ? "Already marked as sent back" : ""); },
    run(s, p, c) {
      const x = s.parts[p.pid];
      x.returnSentAt = c.at; x.returnNote = str(p.trk, 120); touch(x, c);
      note(s, c, x.ticketId, x.id, "warn", "Claims sent the wrong part back" + (x.returnNote ? " (" + x.returnNote + ")" : ""));
    },
  },

  "part.return_confirmed": {
    role: "spares",
    check: (s, p) => needPart(s, p, ["wrong"]),
    run(s, p, c) {
      const x = s.parts[p.pid];
      x.status = "returned"; x.returnedAt = c.at; x.returnedBy = c.by; touch(x, c);
      note(s, c, x.ticketId, x.id, "ok", "Spares confirmed the wrong part is back" + (str(p.note) ? ". " + str(p.note) : "") + (x.replacedByPartId ? " The replacement can now be dispatched." : ""));
      autoCloseIfDead(s, c, x.ticketId);
    },
  },

  "part.cancel": {
    role: "service",
    check: (s, p) => needPart(s, p, ownPart(s, p) ? ["requested", "received"] : ["requested"]),
    run(s, p, c) {
      const x = s.parts[p.pid];
      x.status = "cancelled"; x.cancelledAt = c.at; x.cancelReason = str(p.reason); touch(x, c);
      note(s, c, x.ticketId, x.id, "muted", "Claims cancelled the request for " + x.name + (x.cancelReason ? ": " + x.cancelReason : ""));
      autoCloseIfDead(s, c, x.ticketId);
    },
  },

  "ticket.close": {
    roles: ["service", "spares", "manager"],
    check(s, p) {
      const tid = normTid(p.ticketId), t = s.tickets[tid];
      if (!t) return "Ticket not found";
      if (t.closedAt) return "Ticket is already closed";
      if (!canClose(partsOf(s, tid))) return "A ticket closes only when every part is fitted and the machine is running";
      return "";
    },
    run(s, p, c) {
      const tid = normTid(p.ticketId);
      s.tickets[tid].closedAt = c.at; s.tickets[tid].closedBy = c.by;
      note(s, c, tid, null, "ok", "Ticket closed: all parts fitted and machine running");
    },
  },

  // Anyone involved can fix a claim's details later (claim number, customer, notes). More parts and machines are added with a new request on the same ticket.
  "ticket.edit": {
    roles: ["service", "spares", "manager"], // spares stays listed so older history replays; new edits by Spares are refused below
    check(s, p, c, strict) {
      if (strict && c && c.role === "spares") return "Only the branch that raised the claim can change these details. Spares updates the status and the supplier steps";
      const t = s.tickets[normTid(p && p.ticketId)];
      if (!t) return "Ticket not found";
      const d = ticketEditOf(t, p);
      return d.error || (d.changes.length ? "" : "Nothing was changed");
    },
    run(s, p, c) {
      const t = s.tickets[normTid(p.ticketId)], d = ticketEditOf(t, p);
      if (d.claimNo != null) t.claimNo = d.claimNo;
      if (d.customer) t.customer = d.customer;
      if (d.notes != null) t.notes = d.notes;
      note(s, c, t.ticketId, null, "info", "Claim details edited: " + d.changes.join("; "));
    },
  },
  // The urgent flag: anyone involved can raise it or take it off, and the ticket then shows as URGENT everywhere.
  "ticket.urgent": {
    roles: ["service", "spares", "manager"],
    check(s, p) {
      const t = s.tickets[normTid(p && p.ticketId)];
      if (!t) return "Ticket not found";
      if (typeof p.on !== "boolean") return "Choose urgent or not urgent";
      if (p.on === !!t.urgent) return p.on ? "Already marked urgent" : "Not marked urgent";
      return "";
    },
    run(s, p, c) {
      const t = s.tickets[normTid(p.ticketId)];
      t.urgent = p.on ? { by: c.by, at: c.at } : null;
      note(s, c, t.ticketId, null, p.on ? "bad" : "muted", p.on ? "Marked URGENT" : "Urgent flag removed");
    },
  },
  // Fix a part's name, number or quantity until Spares has started on it.
  "part.edit": {
    roles: ["service", "spares", "manager"],
    check(s, p, c, strict) {
      if (strict && c && c.role === "spares") return "Only the branch that raised the claim can change these details. Spares updates the status and the supplier steps";
      const e = needPart(s, p, ["requested"]);
      if (e) return e;
      const d = partEditOf(s.parts[p.pid], p);
      return d.error || (d.changes.length ? "" : "Nothing was changed");
    },
    run(s, p, c) {
      const x = s.parts[p.pid], d = partEditOf(x, p);
      x.name = d.name; x.number = d.number; x.qty = d.qty; x.confirmedAt = null; touch(x, c);
      note(s, c, x.ticketId, x.id, "info", "Part edited: " + d.changes.join("; "));
    },
  },

  // Deleting a ticket (Management only; used to clear training and test tickets). Nothing is erased: the ticket, its parts and its timeline are put
  // aside in s.removed and Management can restore them. A closed or cancelled ticket goes at once. An open one first needs its branch to agree.
  "ticket.remove": {
    role: "manager",
    check(s, p) {
      const t = s.tickets[normTid(p && p.ticketId)];
      if (!t) return "Ticket not found";
      if (!str(p.reason, 300)) return "Write why this ticket is being deleted";
      if (!t.closedAt && t.removeAsk) return "Already waiting for the " + branchName(t.branch) + " branch to answer";
      return "";
    },
    run(s, p, c) {
      const tid = normTid(p.ticketId), t = s.tickets[tid], reason = str(p.reason, 300);
      if (t.closedAt) return removeNow(s, tid, c, { by: c.by, at: c.at, reason, approvedBy: null });
      t.removeAsk = { by: c.by, at: c.at, reason }; t.removeKept = null;
      note(s, c, tid, null, "warn", "Management asks to delete this ticket: " + reason + ". The " + branchName(t.branch) + " branch has to agree.");
    },
  },
  // The branch answers Management's request to delete its open ticket.
  "ticket.remove_answer": {
    role: "service",
    check(s, p) {
      const t = s.tickets[normTid(p && p.ticketId)];
      if (!t) return "Ticket not found";
      if (!t.removeAsk) return "Management is not asking to delete this ticket";
      return p.answer === "approve" || p.answer === "decline" ? "" : "Choose to approve or keep the ticket";
    },
    run(s, p, c) {
      const tid = normTid(p.ticketId), t = s.tickets[tid], ask = t.removeAsk;
      if (p.answer === "approve") return removeNow(s, tid, c, { by: ask.by, at: ask.at, reason: ask.reason, approvedBy: c.by });
      t.removeAsk = null; t.removeKept = { at: c.at, by: c.by, note: str(p.note, 300) };
      note(s, c, tid, null, "muted", "The branch kept this ticket" + (str(p.note, 300) ? ": " + str(p.note, 300) : ""));
    },
  },
  "ticket.restore": {
    role: "manager",
    check(s, p) {
      const tid = normTid(p && p.ticketId), r = s.removed && Object.prototype.hasOwnProperty.call(s.removed, tid) ? s.removed[tid] : null;
      if (!r) return "That ticket is not in the removed list";
      return s.tickets[tid] ? "A ticket with this number already exists" : "";
    },
    run(s, p, c) {
      const tid = normTid(p.ticketId), r = s.removed[tid];
      s.tickets[tid] = r.ticket; for (const x of r.parts) s.parts[x.id] = x; s.log.push(...r.log); delete s.removed[tid];
      note(s, c, tid, null, "ok", "Management restored this ticket");
    },
  },

  // Closing with a written remark when the claim will not be completed (e.g. the customer sorted it out themselves). Every part still open is
  // cancelled (kept, not deleted). Not allowed while a part is on its way, in the branch's hands, or being returned.
  "ticket.close_remark": {
    roles: ["service", "spares", "manager"],
    check(s, p) {
      const tid = normTid(p && p.ticketId), t = s.tickets[tid];
      if (!t) return "Ticket not found";
      if (t.closedAt) return "Ticket is already closed";
      if (!str(p.remark, 500)) return "Write a remark to close this ticket";
      if (partsOf(s, tid).some((x) => ["dispatched", "received", "wrong"].includes(x.status))) return "A part is on its way, received or wrong. Finish or return it first";
      return "";
    },
    run(s, p, c) {
      const tid = normTid(p.ticketId), t = s.tickets[tid], remark = str(p.remark, 500);
      for (const x of partsOf(s, tid)) if (!INERT.has(x.status) && x.status !== "fitted") {
        x.status = "cancelled"; x.cancelledAt = c.at; x.cancelReason = "Ticket closed with remark: " + remark; touch(x, c);
      }
      t.closedAt = c.at; t.closedBy = c.by; t.closeRemark = { text: remark, by: c.by, at: c.at };
      note(s, c, tid, null, "muted", "Ticket closed with remark: " + remark);
    },
  },
};

/* Service must not see who the supplier is, or what was paid. The server strips these
   fields from everything it sends to a service user (sync and export), so the data never
   reaches their device. Spares and Management get the full record. */
export const HIDDEN = "a supplier";
const SECRET_FIELDS = {
  "part.not_in_stock": ["supplier"],
  "part.supplier": ["supplier", "via", "price", "note"],
  "part.order": ["supplier", "po", "price", "tracking"],
  "part.order_update": ["po", "tracking", "note"],
  "part.sanswer": ["supplier", "ref", "note"],
  "part.sreceive": ["note"],
  "part.dispatch": ["po"], // the branch is told how it was sent (courier, tracking), not the PO
  "part.claim": ["supplier", "ref", "price", "priceCur"],         // the branch is not told which supplier, nor what it charges
  "part.assess": ["source", "machine", "cost", "costCur", "note"],     // nor how Arjun supplies it, which machine he borrowed from, or what he paid
  "part.arrived": ["cost", "costCur"], "part.claim_done": ["cost", "costCur"],
};
const KEEP_NONEMPTY = new Set(["part.order:po"]); // the rule needs a PO, so claims see a dash
const MANAGER_SECRET = { "part.claim": ["price", "priceCur"], "part.assess": ["cost", "costCur"], "part.arrived": ["cost", "costCur"], "part.claim_done": ["cost", "costCur"], "part.supplier": ["price"], "part.order": ["price"] }; // Management may see which supplier, never what it charges or what Arjun paid
export function redactFor(cmd, role) {
  if (Ord.handles(cmd.type)) return Ord.redact(cmd, role); // orders: allow-list, and only Arjun gets supplier and supply price
  if (role === "manager") return cmd; // Management sees everything, supplier prices and costs included
  const fields = role === "service" && SECRET_FIELDS[cmd.type];
  if (!fields) return cmd;
  const p = Object.assign({}, cmd.p);
  for (const f of fields) if (f in p) p[f] = f === "supplier" && p[f] ? HIDDEN : KEEP_NONEMPTY.has(cmd.type + ":" + f) && p[f] ? "-" : "";
  return Object.assign({}, cmd, { p });
}

/* Which actions land on whose desk (drives the ping in the app and push alerts when it is closed). */
export const ALERT_TYPES = {
  spares: ["ticket.request", "part.reply", "part.wrong", "part.return_sent", "part.dispatch_request", "part.quote_reply", "ticket.close_remark", "ticket.msg", "part.cancel", "ticket.edit", "part.edit", "ticket.urgent", "img.give", "img.msg"],
  service: ["part.in_progress", "part.in_stock", "part.not_in_stock", "part.order", "part.arrived", "part.dispatch", "part.dispatch_date", "part.quote", "part.query", "part.confirm", "part.return_confirmed", "part.delegate", "part.assess", "part.reclaim", "ticket.remove", "ticket.msg", "ticket.edit", "part.edit", "ticket.urgent"],
};
ALERT_TYPES.service.push("part.forward", "part.hubship"); // the branch hears that its hub forwarded the part to Spares, or sent it from its own stock
ALERT_TYPES.spares.push("part.forward", "part.escalate", "ticket.close"); // a claim closed by the branch (or Management) is told to the other side once
ALERT_TYPES.service.push("ticket.close", "ticket.close_remark");
ALERT_TYPES.service.push("part.escalate"); // a part the hub could not supply now waits for Spares
ALERT_TYPES.service.push("img.ask", "img.give", "img.msg"); // the people at the branch (Delhi: Nikhil, Vivek) hear that an image was asked for or sent
ALERT_TYPES.photo = ["img.ask", "img.msg"]; // the Image desk hears when Spares asks for a photo or writes
ALERT_TYPES.manager = ["ticket.remove_answer", "ord.remove_answer", "del.request"]; // Management hears the branch answer about deleting a ticket (in the app; no push)
for (const r in Ord.ALERTS) ALERT_TYPES[r].push(...Ord.ALERTS[r]); // orders
export const alertRoles = (type) => Object.keys(ALERT_TYPES).filter((r) => ALERT_TYPES[r].includes(type));

/* ---------- supplier memory (nothing to set up: it learns from the supplier answers Spares already gave) ---------- */
const norm = (v) => String(v || "").trim().toLowerCase();
const modelOf = (s, p) => { const t = s.tickets[p.ticketId], m = t && (t.machines || []).find((x) => x.id === p.machineId); return m ? m.model : ""; };

/** How to reach a supplier: whatever was typed in "spoke to / channel" the last time it was contacted. */
export function supplierContact(s, name) {
  let best = null;
  for (const q of Object.values(s.parts)) for (const e of q.suppliers || []) if (e.supplier === name && e.via && (!best || e.at > best.at)) best = e;
  return best ? best.via : "";
}

/** Who Spares used last time for the same part number, else for the same machine model. Null if unknown. */
export function usualSupplier(s, p) {
  const num = norm(p.number), model = norm(modelOf(s, p));
  let byNum = null, byModel = null;
  for (const q of Object.values(s.parts)) {
    if (q.id === p.id || !q.sup || !q.sup.name || q.sup.name === HIDDEN) continue;
    const at = q.sup.decidedAt || 0;
    if (num && norm(q.number) === num && (!byNum || at > byNum.at)) byNum = { name: q.sup.name, at, why: "same part " + q.number };
    if (model && norm(modelOf(s, q)) === model && (!byModel || at > byModel.at)) byModel = { name: q.sup.name, at, why: "same machine " + modelOf(s, p) };
  }
  const b = byNum || byModel;
  return b ? { name: b.name, why: b.why, contact: supplierContact(s, b.name) } : null;
}

/** For each machine model: the supplier used most recently and how many claims went through it. */
export function usualList(s) {
  const m = new Map();
  for (const q of Object.values(s.parts)) {
    if (!q.sup || !q.sup.name || q.sup.name === HIDDEN) continue;
    const model = modelOf(s, q).trim(); if (!model) continue;
    const k = norm(model), cur = m.get(k) || { model, n: 0, last: null };
    cur.n++; if (!cur.last || (q.sup.decidedAt || 0) >= cur.last.at) cur.last = { name: q.sup.name, at: q.sup.decidedAt || 0 };
    m.set(k, cur);
  }
  return [...m.values()].map((x) => ({ model: x.model, supplier: x.last.name, claims: x.n, contact: supplierContact(s, x.last.name) })).sort((a, b) => a.model.localeCompare(b.model));
}

/** Does Spares still have to record the supplier's answer for this part? */
export const needsSupplier = (x) => PRE_DISPATCH.includes(x.status) && !x.replacesPartId && !x.sup;

/** Why Spares cannot send this part yet because of the supplier claim, or "". Replacements are exempt. */
export function supGate(x) {
  if (x.replacesPartId) return "";
  if (x.assess) return x.assess.billable && !(x.quote && x.quote.state === "accepted") ? "The customer has not accepted the price yet" : "";
  const st = x.sup && x.sup.state;
  if (st === "rejected" && !(x.quote && x.quote.state === "accepted")) return "The customer has not accepted the price yet"; // only when the customer is to pay
  return "";
}

/** The ticket an action is about (looked up from the ticket id or the part id). */
function ticketOf(s, p) {
  const tid = p.ticketId != null ? normTid(p.ticketId) : s.parts[p.pid] && s.parts[p.pid].ticketId;
  return (tid && s.tickets[tid]) || null;
}
/** The branch an action belongs to: that of the ticket it touches. Used to store and filter events. */
export function branchOf(s, cmd) {
  if (Ord.handles(cmd.type)) return Ord.branchOf(s, cmd);
  if (cmd.type === "del.request") return (cmd.p || {}).kind === "price" ? ((cmd.p || {}).region === "south" ? "*south" : null) : (cmd.p || {}).branch || null;
  if (cmd.type === "del.answer") { const r = ((s.delReq || {})[(cmd.p || {}).rid]); return r ? (r.kind === "price" ? (r.region === "south" ? "*south" : null) : r.branch) : null; }
  if (cmd.type === "del.all") return "*";
  if (typeof cmd.type === "string" && cmd.type.startsWith("img.")) { if (cmd.type === "img.ask") return (cmd.p || {}).branch || null; const r = (s.imgReq || {})[(cmd.p || {}).rq]; return r ? r.branch : null; } // an image request belongs to the branch it was asked of
  const t = ticketOf(s, cmd.p || {}); if (t) return t.branch || null;
  const tid = normTid((cmd.p || {}).ticketId), r = s.removed && Object.prototype.hasOwnProperty.call(s.removed, tid) ? s.removed[tid] : null; // just deleted: the branch still has to hear about it
  return r ? r.ticket.branch || null : null;
}

/** Why this action is not allowed right now, or "" if it is. Changes nothing. */
// strict: set only by the server for an action arriving from a person. A few order checks need data that a branch's device never receives,
// so they run there and are skipped when a device replays history.
const HUB_CMD = new Set(["part.forward", "part.hubship", "ticket.msg"]); // what a hub desk may do on a downstream branch's ticket
export function validate(state, cmd, strict) {
  if (cmd && Ord.handles(cmd.type)) return Ord.validate(state, cmd, strict); // orders have their own rules
  const rule = RULES[cmd && cmd.type];
  if (!rule) return "Unknown action";
  if (!cmd.p || typeof cmd.p !== "object") return "Missing details";
  const roles = rule.roles || [rule.role];
  if (!roles.includes(cmd.role)) return "Only " + roles.map((r) => LABEL[r]).join(" or ") + " can do this";
  if (cmd.role === "photo" && !BRANCH_IDS.includes(cmd.branch)) return "Your account is not assigned to a branch. Ask an admin.";
  if (cmd.role === "service") { // claims staff work only inside their own branch
    if (!BRANCH_IDS.includes(cmd.branch)) return "Your account is not assigned to a branch. Ask an admin.";
    const t = ticketOf(state, cmd.p);
    if (t && t.branch && t.branch !== cmd.branch && !cmd.type.startsWith("img.") && !(HUB_CMD.has(cmd.type) && hubOf(t.branch) === hubBr(cmd))) return "That ticket belongs to the " + branchName(t.branch) + " branch.";
  }
  if (strict && cmd.role === "spares") { // North and South Spares each handle their own region's claims (North also takes what South forwards)
    const dx = state.parts[cmd.p.pid], dt = dx ? state.tickets[dx.ticketId] : ticketOf(state, cmd.p), me = regionOf(cmd.branch);
    if (dt && dt.createdAt >= HUB_FROM) { const reg = dx ? deskRegion(state, dx) : (regionOf(dt.branch) === me || (me === "north" && allParts(state).some((y) => y.ticketId === dt.ticketId && y.esc)) ? me : regionOf(dt.branch));
      if (reg !== me) return "This belongs to the " + REGION_NAME[reg] + " desk."; }
  }
  if (cmd.role === "spares") { const hx = state.parts[cmd.p.pid]; if (hx && hx.hub) return "This part is with the " + branchName(hx.hub) + " desk first. They forward it to Spares if they cannot supply it."; }
  if (cmd.role === "spares" && cmd.type !== "part.reclaim" && ownCmd(state, cmd)) return "This claim is handled by the branch. Take it back first to act on it.";
  return rule.check(state, cmd.p, cmd, strict) || "";
}
/** Validate, then apply. Returns an error string, or "" on success. */
export function apply(state, cmd, strict) {
  const err = validate(state, cmd, strict);
  if (err) return err;
  if (Ord.handles(cmd.type)) { Ord.run(state, cmd); return ""; }
  RULES[cmd.type].run(state, cmd.p, cmd);
  return "";
}
/** Rebuild state from a list of commands. Commands that no longer fit are skipped. */
export function fold(cmds, start) {
  const s = start || emptyState(), bad = [];
  for (const c of cmds) { const e = apply(s, c); if (e) bad.push({ id: c.id, error: e }); }
  return { state: s, bad };
}

/** What a Spares desk's screens show: its own region's claims and orders (the North desk also what South forwarded), its own price list. Other roles are untouched. */
export function deskView(s, me) {
  if (me && me.role === "service" && me.branch && hubOf("ludhiana") === hubBr(me)) { // Delhi: a Ludhiana claim raised since the Delhi step was removed goes straight to Spares, so it is not on Delhi's screens
    for (const t of Object.values(s.tickets)) if (t.branch === "ludhiana" && t.createdAt >= DIRECT_FROM) { Object.values(s.parts).filter((x) => x.ticketId === t.ticketId).forEach((x) => { delete s.parts[x.id]; }); delete s.tickets[t.ticketId]; }
    s.log = s.log.filter((e) => !e.ticketId || s.tickets[e.ticketId]);
  }
  if (!me || me.role !== "spares") return s;
  const reg = regionOf(me.branch), mine = (b, esc, at) => regionOf(b) === reg || (reg === "north" && (!!esc || at < HUB_FROM));
  for (const t of Object.values(s.tickets)) {
    const ps = Object.values(s.parts).filter((x) => x.ticketId === t.ticketId);
    if (!mine(t.branch, ps.some((x) => x.esc), t.createdAt)) { ps.forEach((x) => { delete s.parts[x.id]; }); delete s.tickets[t.ticketId]; }
  }
  s.log = s.log.filter((e) => !e.ticketId || s.tickets[e.ticketId]);
  for (const o of Object.values(s.orders || {})) if (!mine(o.parent ? (s.orders[o.parent.oid] || o).branch : o.branch, o.fwd, o.createdAt)) delete s.orders[o.id];
  for (const r of Object.values(s.imgReq || {})) if (!mine(r.from || r.branch, false, r.askedAt)) delete s.imgReq[r.id];
  s.prices = (s.prices || []).filter((r) => (r.region || "north") === reg);
  return s;
}

export const delPending = (s, kind, ref) => Object.values(s.delReq || {}).find((r) => r.status === "pending" && r.kind === kind && r.ref === (kind === "ticket" ? normTid(ref) : ref)) || null;

/* ---------- read helpers used by the screens ---------- */
export const allParts = (s) => Object.values(s.parts);
export const allTickets = (s) => Object.values(s.tickets);
export const partsOf = (s, tid) => allParts(s).filter((p) => p.ticketId === tid).sort((a, b) => a.requestedAt - b.requestedAt);
export const isOverdue = (p, now) => p.status === "requested" && p.dueAt != null && p.dueAt < now;

export function slaInfo(p, now) {
  if (p.respondedAt) {
    const start = p.sentAt || p.requestedAt, late = p.dueAt != null && p.respondedAt > p.dueAt;
    return { kind: late ? "late" : "done", ms: Math.max(0, p.respondedAt - start), tone: late ? "bad" : "ok" };
  }
  if (p.dueAt == null) return { kind: "unsent", ms: 0, tone: "muted" };
  const left = p.dueAt - now;
  if (left < 0) return { kind: "overdue", ms: -left, tone: "bad" };
  return { kind: "running", ms: left, tone: left < 4 * 3600e3 ? "warn" : "ok" };
}

export function canClose(parts) {
  return parts.some((p) => p.status === "fitted") && parts.every((p) => p.status === "fitted" || INERT.has(p.status));
}

export function ticketStatus(t, parts, now) {
  if (t.closedAt) return t.closeRemark ? { label: "Closed with remark", tone: "muted" } : t.cancelled ? { label: "Closed · cancelled", tone: "muted" } : { label: "Closed", tone: "ok" };
  const has = (st) => parts.some((p) => p.status === st);
  if (parts.some((p) => isOverdue(p, now))) return { label: "Spares response overdue", tone: "bad" };
  if (has("wrong")) return { label: "Wrong part · return pending", tone: "bad" };
  if (has("requested")) return { label: "Awaiting Spares", tone: "warn" };
  if (has("not_in_stock")) return { label: "Sourcing part", tone: "bad" };
  if (has("on_order")) return { label: "Part on order", tone: "info" };
  if (has("in_stock")) return { label: "Ready to dispatch", tone: "warn" };
  if (has("dispatched")) return { label: "Dispatched, not received", tone: "info" };
  if (has("received")) return { label: "With claims, not fitted", tone: "info" };
  if (canClose(parts)) return { label: "Ready to close", tone: "ok" };
  return { label: "Open", tone: "muted" };
}

/**
 * Where one part stands, in plain words, for the person looking. opts: sp = the Spares person's name,
 * fmt = how to write a date, viewer = "spares" for wording from Spares' side (default is Claims' side).
 * rank: lower = needs attention sooner.
 */
const money = (n) => new Intl.NumberFormat("en-IN").format(Math.round(n));
export function partStage(p, now, opts) {
  const o = opts || {}, sp = (o.spFor && o.spFor(p)) || o.sp || "Spares", fmt = o.fmt || day, me = o.viewer === "spares";
  if (p.own && p.status === "requested") return { kind: "own", rank: 20, tone: "info", label: me ? "Branch is handling this" : "Handled by your branch" };
  const asked = PRE_DISPATCH.includes(p.status) && p.thread && p.thread.length && p.thread[p.thread.length - 1].kind === "query";
  if (asked) return { kind: "asked", rank: 1, tone: "warn", label: me ? "Waiting for claims to reply" : sp + " asked a question" };
  if (PRE_DISPATCH.includes(p.status) && p.quote && p.quote.state === "sent") return { kind: "quote", rank: 2, tone: "warn", label: "Quote " + Ord.fmtMoney(p.quote.amount, p.quote.cur) + (me ? " · waiting for the customer" : " · your answer needed") };
  const sup = p.sup && p.sup.state, accepted = p.quote && p.quote.state === "accepted";
  switch (p.status) {
    case "requested":
      if (p.hub) return { kind: "hub", rank: 5, tone: "info", label: (o.hubFor && o.hubFor(p)) ? "Pending with " + o.hubFor(p) : "With the " + branchName(p.hub) + " desk" };
      if (p.inProgressAt && !me) return { kind: "requested", rank: 4, tone: "info", label: "In progress · acknowledged by " + sp }; // claims side: Spares has taken it up, so it is not "pending" or "overdue" to them
      if (isOverdue(p, now)) return { kind: "overdue", rank: 0, tone: "bad", label: me ? "Your response is overdue" : "Pending with " + sp + " · overdue" };
      if (p.inProgressAt && p.dueAt != null) return { kind: "requested", rank: 4, tone: "info", label: me ? "In progress · answer when ready" : "In progress · acknowledged by " + sp };
      return { kind: "requested", rank: 4, tone: "warn", label: p.dueAt == null ? "Not sent yet" : me ? "Check warranty and how to supply it" : "Pending with " + sp };
    case "in_stock": {
      const a = p.assess;
      if (me && a && a.billable && !p.quote) return { kind: "quoteneeded", rank: 3, tone: "warn", label: "Send the customer the price" };
      if (me && sup === "rejected" && !p.quote) return { kind: "quoteneeded", rank: 3, tone: "warn", label: "Send the price" };
      if (p.dispatchDate) return { kind: "scheduled", rank: 10, tone: "info", label: (me ? "You will dispatch" : sp + " will dispatch") + " on " + fmt(p.dispatchDate) };
      if (p.dispatchReqAt) return { kind: "dispatch_requested", rank: 3, tone: "warn", label: me ? "Dispatch requested · set a date" : "Dispatch requested · waiting for " + sp + "'s date" };
      return { kind: "in_stock", rank: 7, tone: "ok", label: me ? "Ready to dispatch" : sp + " has replied · In stock" };
    }
    case "not_in_stock": {
      const a = p.assess, cl = p.claim && p.claim.state;
      if (me && a && a.billable) return !p.quote ? { kind: "quoteneeded", rank: 3, tone: "warn", label: "Send the customer the price" }
        : accepted ? { kind: "order", rank: 3, tone: "warn", label: "Customer accepted: get the part, then tap I have the part" } : { kind: "not_in_stock", rank: 8, tone: "info", label: "Waiting for the part" };
      if (me && a) {
        if (a.source === "supplier" && !p.claim) return { kind: "supplier", rank: 3, tone: "warn", label: "Raise it with the supplier" };
        if (cl === "raised") return { kind: "supplier", rank: 3, tone: "warn", label: "With " + p.claim.supplier + ": agrees or refuses?" };
        if (cl === "refused") return { kind: "order", rank: 3, tone: "warn", label: "Supplier refused: buy it yourself, free of charge" };
        if (cl === "agreed") return { kind: "waiting_supplier", rank: 8, tone: "info", label: "Supplier agrees: waiting for the part" };
        if (a.source === "local") return { kind: "order", rank: 3, tone: "warn", label: "Get it from the local market, then tap I have the part" };
      }
      if (me && sup === "agreed") return { kind: "waiting_supplier", rank: 8, tone: "info", label: "Supplier agrees: waiting for the part" };
      if (me && sup === "rejected" && !p.quote) return { kind: "quoteneeded", rank: 3, tone: "warn", label: "Send the price" };
      if (me && sup === "rejected" && accepted) return { kind: "order", rank: 3, tone: "warn", label: "Customer accepted: get the part, then tap I have the part" };
      if (!me && a && a.billable && !p.quote) return { kind: "not_in_stock", rank: 8, tone: "info", label: sp + " is preparing the price" };
      if (!me && a) return { kind: "not_in_stock", rank: 8, tone: "info", label: sp + " is arranging the part" };
      return { kind: "not_in_stock", rank: 8, tone: "info", label: me ? "Waiting for the part" : sp + " is arranging the part" };
    }
    case "on_order": return { kind: "on_order", rank: 9, tone: "info", label: (me ? "" : sp + " has replied · ") + "On order" + (p.order && p.order.eta ? ", expected " + fmt(p.order.eta) : "") };
    case "dispatched": return { kind: "dispatched", rank: 5, tone: "info", label: "Dispatched · confirm when received" };
    case "received": return { kind: "received", rank: 6, tone: "info", label: "Received · to be fitted" };
    case "fitted": return { kind: "fitted", rank: 11, tone: "ok", label: "Fitted · machine running" };
    case "wrong": return { kind: "wrong", rank: 2, tone: "bad", label: "Wrong part · return pending" };
    case "returned": return { kind: "returned", rank: 12, tone: "muted", label: "Returned to Spares" };
    default: return { kind: "cancelled", rank: 12, tone: "muted", label: "Cancelled" };
  }
}

/** Where a whole ticket stands: the part that most needs attention decides, with a count when there are several parts. */
export function ticketStage(t, parts, now, opts) {
  if (t.closedAt) return { kind: "closed", rank: 99, tone: t.cancelled || t.closeRemark ? "muted" : "ok", label: t.closeRemark ? "Closed with remark" : t.cancelled ? "Closed · cancelled" : "Closed" };
  const live = parts.filter((p) => !INERT.has(p.status));
  if (!live.length) return { kind: "open", rank: 50, tone: "muted", label: "Open" };
  if (live.every((p) => p.status === "fitted")) return { kind: "ready_to_close", rank: 11, tone: "ok", label: "Ready to close" };
  const st = live.map((p) => partStage(p, now, opts)).sort((a, b) => a.rank - b.rank), top = st[0], same = st.filter((x) => x.kind === top.kind).length;
  return Object.assign({}, top, { count: same, label: top.label + (live.length > 1 ? " (" + same + " of " + live.length + " parts)" : "") });
}

export function urgency(s, t, now) {
  if (t.closedAt) return 0;
  const ps = partsOf(s, t.ticketId), has = (st) => ps.some((p) => p.status === st);
  if (ps.some((p) => isOverdue(p, now))) return 6;
  if (has("wrong")) return 5;
  if (has("requested")) return 4;
  if (has("not_in_stock") || has("in_stock")) return 3;
  return 1;
}

/** Share of requests from the last `days` days that Spares answered within 24 h. */
export function slaStats(s, now, days = 30) {
  const cut = now - days * 86400e3;
  const ps = allParts(s).filter((p) => p.requestedAt >= cut && p.sentAt && !p.own && p.status !== "cancelled");
  const judged = ps.filter((p) => p.respondedAt || p.dueAt < now);
  const ontime = judged.filter((p) => p.respondedAt && p.respondedAt <= p.dueAt);
  return { judged: judged.length, ontime: ontime.length };
}
