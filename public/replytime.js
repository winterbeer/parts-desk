// replytime.js - how long it takes the other side to reply. Worked out from the history already on the device (nothing is stored).
// An item is one claim part, one order or one inquiry. Its reply is the FIRST thing somebody on the answering side does on it after it was raised
// (an answer, a status, a quote, a question or a chat message). Time is plain clock time from "raised" to that first reply.
import * as C from "./core.js";

/** Somebody who is not on the asking side: Spares, or a login of another branch (the hub desk), or a Request|Answer login. Never the asker, the system or Management. */
function isAnswerer(people, id, role, raiserId, raiserBranch) {
  if (!id || id === raiserId || id === C.SYSTEM) return false;
  const u = people[id]; if (!u) return false;
  if (role === "spares") return true;
  return role === "service" && (u.branch !== raiserBranch || !!u.dual);
}

/** Every claim part, order and inquiry in the state, with when it was raised, who replied first and how long that took (null while nobody has). */
export function replyItems(S, people) {
  const out = [], logBy = {};
  for (const e of S.log || []) (logBy[e.ticketId] || (logBy[e.ticketId] = [])).push(e);
  for (const p of Object.values(S.parts || {})) {
    const t = (S.tickets || {})[p.ticketId]; if (!t || p.own || p.replacesPartId) continue; // parts the branch handles itself, and replacements of wrong parts, are not requests to Spares
    const from = p.requestedAt, hit = (logBy[p.ticketId] || []).find((e) => e.at >= from && (e.partId === p.id || !e.partId) && isAnswerer(people, e.by, e.role, p.requestedBy, t.branch));
    out.push({ kind: "claim", id: p.id, ref: p.ticketId, label: (p.name || p.number || "Part") + " · " + p.ticketId, branch: t.branch || null, raisedAt: from, by: hit ? hit.by : null, repliedAt: hit ? hit.at : null, ms: hit ? Math.max(0, hit.at - from) : null });
  }
  for (const o of Object.values(S.orders || {})) {
    if (!o || !o.createdAt) continue;
    const hit = (o.log || []).find((e) => e.at >= o.createdAt && isAnswerer(people, e.by, e.role, o.createdBy, o.branch));
    out.push({ kind: o.intent === "inquiry" ? "inquiry" : "order", id: o.id, ref: o.id, label: (o.kind === "po" && o.poNo ? "PO " + o.poNo : o.code || o.id) + (o.intent === "inquiry" ? " (inquiry)" : ""), branch: o.branch || null, raisedAt: o.createdAt, by: hit ? hit.by : null, repliedAt: hit ? hit.at : null, ms: hit ? Math.max(0, hit.at - o.createdAt) : null });
  }
  return out;
}

/** Count, average, middle and slowest reply of a list of items, and how many are still waiting. */
export function summarize(items) {
  const done = items.filter((x) => x.ms != null).map((x) => x.ms).sort((a, b) => a - b), n = done.length;
  return { replied: n, waiting: items.length - n, avg: n ? done.reduce((a, b) => a + b, 0) / n : null, median: n ? (n % 2 ? done[(n - 1) / 2] : (done[n / 2 - 1] + done[n / 2]) / 2) : null, slowest: n ? done[n - 1] : null };
}

/** One row per person who replied: how many items, and their average reply time. Slowest average first. */
export function byPerson(items, people) {
  const g = {}; for (const x of items) if (x.by) (g[x.by] || (g[x.by] = [])).push(x);
  return Object.entries(g).map(([id, list]) => Object.assign({ id, name: (people[id] || {}).name || id, role: (people[id] || {}).role || "", branch: (people[id] || {}).branch || null, claims: list.filter((x) => x.kind === "claim").length, orders: list.filter((x) => x.kind !== "claim").length }, summarize(list)))
    .sort((a, b) => b.avg - a.avg);
}

/** "12 min", "3 h 20 min", "2 d 4 h". */
export function fmtDur(ms) {
  if (ms == null || !isFinite(ms)) return "-";
  const m = Math.round(ms / 60000); if (m < 1) return "under 1 min"; if (m < 60) return m + " min";
  const h = Math.floor(m / 60), r = m % 60; if (h < 24) return h + " h" + (r ? " " + r + " min" : "");
  const d = Math.floor(h / 24), hh = h % 24; return d + " d" + (hh ? " " + hh + " h" : "");
}

const cache = new WeakMap(); // S is rebuilt whenever anything changes, so one pass per state is enough
/** The items of a state, by id, plus the list. */
export function replyIndex(S, people) {
  let c = cache.get(S); if (c && c.people === people) return c;
  const list = replyItems(S, people), by = new Map(list.map((x) => [x.id, x]));
  c = { people, list, by }; cache.set(S, c); return c;
}
/** The one line shown on a claim part or an order: who replied first and after how long, or how long it has been waiting. */
export function replyLine(item, now, nameOf) {
  if (!item) return "";
  if (item.ms == null) return "No reply yet · waiting " + fmtDur(now - item.raisedAt);
  return "First reply by " + nameOf(item.by) + " after " + fmtDur(item.ms);
}

/* ---------- which step takes the longest ---------- */
const OVER = (p, t) => !!t.closedAt || p.status === "cancelled" || p.status === "returned" || !!p.fittedAt;
/** Every finished or still-open step of every claim part, image request and order line: { step, ms (finished) | null, age (still waiting), branch, ref }. */
export function stepSamples(S, now) {
  const out = []; let kind = "claim";
  const add = (step, from, to, live, branch, ref) => { if (!from) return; if (to && to >= from) out.push({ kind, step, ms: to - from, age: null, branch, ref }); else if (!to && live) out.push({ kind, step, ms: null, age: Math.max(0, now - from), branch, ref }); };
  for (const p of Object.values(S.parts || {})) {
    const t = (S.tickets || {})[p.ticketId]; if (!t || p.own || p.replacesPartId) continue;
    const live = !OVER(p, t), br = t.branch || null, ref = p.ticketId;
    if (p.fwd || p.hub) add("Hub desk decides: supply or forward", p.requestedAt, p.fwd && p.fwd.at, live && !!p.hub, br, ref);
    add("Spares gives its first answer", p.fwd ? p.fwd.at : p.requestedAt, p.respondedAt, live && !p.hub, br, ref);
    if (p.quote) add("Customer decides on the quote", p.quote.at, p.quote.decidedAt, live && p.quote.state === "sent", br, ref);
    if (p.claim) add("Supplier answers the warranty claim", p.claim.at, p.claim.answeredAt, live && p.claim.state === "raised", br, ref);
    add("Getting the part ready and dispatched", p.respondedAt, p.dispatchedAt, live && !!p.respondedAt && !p.dispatchedAt && !["requested", "received", "wrong"].includes(p.status) && !p.receivedAt, br, ref);
    add("Part travelling to the branch", p.dispatchedAt, p.receivedAt, live && p.status === "dispatched", br, ref);
    add("Branch fits the part", p.receivedAt, p.fittedAt, live && p.status === "received", br, ref);
    const th = p.thread || []; for (let i = 1; i < th.length; i++) if (th[i].role !== th[i - 1].role && th[i - 1].kind === "query") add("Questions and discussion on a claim", th[i - 1].at, th[i].at, false, br, ref);
    const last = th[th.length - 1]; if (last && last.kind === "query" && live) add("Questions and discussion on a claim", last.at, 0, true, br, ref);
  }
  for (const r of Object.values(S.imgReq || {})) { const g = (r.gives || [])[0]; add("Getting an image from the Image desk", r.askedAt, g && g.at, r.status === "open" || r.status === "asked" || (!g && r.status !== "closed"), r.from || r.branch || null, r.id); }
  kind = "order";
  for (const o of Object.values(S.orders || {})) {
    if (!o || !o.createdAt) continue; const br = o.branch || null, live = !o.closed;
    if (o.origin === "branch") add("Hub desk answers the branch's request", o.createdAt, o.answeredAt, live && !o.answered, br, o.id);
    for (const l of o.lines || []) {
      if (l.cancelled) continue; const t = l.t || {}, ll = live;
      if (t.sourcing || l.bstatus === "asked") add("Spares asks the suppliers", o.createdAt, t.sourcing, ll && l.bstatus === "asked", br, o.id);
      if (t.sourcing) add("Waiting for the supplier's quote", t.sourcing, t.quoted, ll && l.bstatus === "sourcing", br, o.id);
      if (t.quoted) add("Quote approval (Delhi or branch)", t.quoted, t.approved, ll && l.bstatus === "quoted", br, o.id);
      if (t.approved) add("Spares purchases after approval", t.approved, t.purchased, ll && l.bstatus === "approved", br, o.id);
      if (t.purchased) add("Shipment on its way", t.purchased, l.arrivedAt, ll && l.bstatus === "purchased" && !l.arrivedAt, br, o.id);
    }
    const ch = o.chat || []; for (let i = 1; i < ch.length; i++) if (ch[i].by !== ch[i - 1].by && ch[i].role !== ch[i - 1].role) add("Questions and discussion on an order", ch[i - 1].at, ch[i].at, false, br, o.id);
  }
  return out;
}

/** One row per step: finished count, average, middle, slowest, total time spent, and how many are still waiting (and the longest wait). Slowest average first. */
export function stepSummary(samples) {
  const g = {}; for (const x of samples) (g[x.step] || (g[x.step] = [])).push(x);
  return Object.entries(g).map(([step, list]) => { const done = list.filter((x) => x.ms != null), open = list.filter((x) => x.ms == null), sm = summarize(done.map((x) => ({ ms: x.ms })));
    return { step, n: done.length, avg: sm.avg, median: sm.median, slowest: sm.slowest, total: done.reduce((a, x) => a + x.ms, 0), open: open.length, oldestOpen: open.length ? Math.max(...open.map((x) => x.age)) : null }; })
    .sort((a, b) => (b.avg == null ? -1 : 0) - (a.avg == null ? -1 : 0) || b.avg - a.avg || b.oldestOpen - a.oldestOpen);
}

/** Two or three plain sentences: what is slowest on average, what has taken the most time overall, and what is stuck right now. */
export function stepHeadline(rows) {
  const done = rows.filter((r) => r.n > 0); if (!rows.length) return "No steps to compare yet.";
  const bits = [], slow = done.slice().sort((a, b) => b.avg - a.avg)[0], big = done.slice().sort((a, b) => b.total - a.total)[0], stuck = rows.filter((r) => r.open).sort((a, b) => b.oldestOpen - a.oldestOpen)[0];
  if (slow) bits.push("Slowest step on average: " + slow.step.toLowerCase() + " (" + fmtDur(slow.avg) + ").");
  if (big && big !== slow) bits.push("Most time spent in total: " + big.step.toLowerCase() + " (" + fmtDur(big.total) + " over " + big.n + ").");
  if (stuck) bits.push("Waiting longest right now: " + stuck.step.toLowerCase() + " (" + stuck.open + " open, oldest " + fmtDur(stuck.oldestOpen) + ").");
  return bits.join(" ") || "Nothing has finished a step yet.";
}
