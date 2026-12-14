// delhi.js - the Delhi desk: a small admin page for the people at Delhi (Nikhil, Vivek) with Spares' side beside it.
// Orders and claims are shown apart; each Delhi person has a card, and clicking it lists that person's inquiries, orders or claims with their status.
// Everything here is worked out from the history already on the device: nothing is stored, and nothing Delhi may not see (suppliers, prices) is used.
import * as O from "./orders.js";
import * as C from "./core.js";
import { replyIndex, summarize, fmtDur } from "./replytime.js";

const st = { sec: "orders", who: "all", show: "open", stage: "", all: false }; // kept between renders
const DAY = 86400e3, STUCK_DAYS = 3;
const first = (n) => String(n || "").trim().split(/\s+/)[0];
const OPEN_KINDS = (k) => k !== "done" && k !== "cancelled";

/** The people who work at Delhi, main person first (the one added first). */
function crewOf(X) {
  return Object.entries(X.people || {}).filter(([, u]) => u && u.role === "service" && u.branch === X.me.branch && u.active !== false)
    .sort((a, b) => (a[1].created || 0) - (b[1].created || 0)).map(([id, u]) => ({ id, name: first(u.name) }));
}

export function renderDelhiDesk(X, opts) {
  opts = opts || {};
  const h = X.h, S = X.S, now = X.now(), crew = crewOf(X), ids = new Set(crew.map((c) => c.id));
  const bname = (id) => C.branchName(id) || id;
  const age = (ms) => { const d = Math.floor((now - ms) / DAY); return d < 1 ? "today" : d === 1 ? "1 day" : d + " days"; };
  const lastDelhi = (o) => { for (let i = o.log.length - 1; i >= 0; i--) { const e = o.log[i]; if (e.role === "service" && ids.has(e.by)) return e.by; } return ""; };
  const kv = (label, val, tone, fn) => h("button", { type: "button", class: "kpi kbtn " + (tone || ""), onclick: fn, "aria-pressed": String(!!fn && st.stage === label) }, h("div", { class: "v", text: String(val) }), h("div", { class: "l", text: label }));

  /* ----- orders ----- */
  const orders = O.visibleOrders(S, X.me).filter((o) => !o.parent).map((o) => {
    const stg = O.orderStage(o, X.dateOnly, S, ""), open = OPEN_KINDS(stg.kind);
    const owner = o.origin === "ho" && ids.has(o.createdBy) ? o.createdBy : lastDelhi(o);
    return { o, stg, open, owner, me: O.needsMe(o, X.me, S), stuck: open && now - (o.updatedAt || o.createdAt) > STUCK_DAYS * DAY };
  });
  const FOCUS = {
    "Requests to answer": (r) => r.o.origin === "branch" && r.stg.kind === "ask",
    "Quotes to approve": (r) => r.stg.kind === "quote",
    "Shipments to supply": (r) => r.stg.kind === "supply" || r.stg.kind === "receive",
    ["Waiting for " + O.SP()]: (r) => r.o.origin === "ho" && ["price", "buy", "arriving"].includes(r.stg.kind),
    "Open inquiries": (r) => r.o.intent === "inquiry" && r.open,
    ["No news for " + STUCK_DAYS + "+ days"]: (r) => r.stuck,
  };
  const ordersView = () => {
    const open = orders.filter((r) => r.open), per = (id) => orders.filter((r) => r.owner === id);
    const unowned = orders.filter((r) => !r.owner && r.open);
    const card = (key, title, list) => {
      const op = list.filter((r) => r.open);
      return h("button", { type: "button", class: "pcard", "aria-pressed": String(st.who === key), onclick: () => { st.who = key; st.stage = ""; X.render(); } },
        h("b", { text: title }), h("div", { class: "pn", text: String(op.length) }), h("div", { class: "sub", text: "open" }),
        h("div", { class: "psub" }, op.filter((r) => r.o.intent === "inquiry").length + " inquiries · " + op.filter((r) => r.me).length + " need action · " + list.filter((r) => !r.open && r.stg.kind === "done").length + " done"));
    };
    const spOpen = open.filter((r) => r.o.origin === "ho");
    const cards = h("div", { class: "pcards" }, card("all", "Everyone at " + O.HL() + "", orders),
      crew.map((c) => card(c.id, c.name, per(c.id))),
      unowned.length ? card("none", "Not picked up", orders.filter((r) => !r.owner)) : null,
      h("div", { class: "pcard static" }, h("b", { text: O.SP() + " (Spares)" }), h("div", { class: "pn", text: String(spOpen.filter((r) => ["price", "buy", "arriving"].includes(r.stg.kind)).length) }), h("div", { class: "sub", text: "waiting on " + O.SP() }),
        h("div", { class: "psub" }, spOpen.filter((r) => r.stg.kind === "price").length + " to price · " + spOpen.filter((r) => r.stg.kind === "buy").length + " to buy · " + spOpen.filter((r) => r.stg.kind === "arriving").length + " on the way")));
    const kp = h("div", { class: "kpis" }, Object.keys(FOCUS).map((k) => { const n = orders.filter((r) => FOCUS[k](r)).length; return kv(k, n, n && (k.startsWith("No news") || k === "Requests to answer") ? "warn" : "", () => { st.stage = st.stage === k ? "" : k; st.show = "all"; X.render(); }); }), kv("Avg reply time", fmtDur(summarize(replyIndex(S, X.people).list.filter((x) => x.kind !== "claim")).avg)));
    // the list for the chosen person
    let rows = st.who === "all" ? orders : st.who === "none" ? orders.filter((r) => !r.owner) : per(st.who);
    if (st.stage && FOCUS[st.stage]) rows = rows.filter(FOCUS[st.stage]);
    else if (st.show === "open") rows = rows.filter((r) => r.open); else if (st.show === "done") rows = rows.filter((r) => !r.open);
    rows = rows.slice().sort((a, b) => O.queueCmp({ open: a.open, urgent: !!a.o.urgent, at: O.openedAt(a.o) }, { open: b.open, urgent: !!b.o.urgent, at: O.openedAt(b.o) })); // urgent first, then the oldest on top
    const shown = st.all ? rows : rows.slice(0, 40), pn = st.who === "all" ? "Everyone" : st.who === "none" ? "Not picked up" : (crew.find((c) => c.id === st.who) || {}).name || "";
    const list = h("div", { class: "ocards" }, shown.map((r) => { const o = r.o, cu = o.customer || {};
      return h("div", { class: "mrow dkrow", onclick: () => X.openOrder(o) },
        h("div", { class: "mrow-id" }, h("div", { class: "tid", text: o.kind === "po" ? "PO " + o.poNo : "Stock" }), h("div", { class: "sub mono", text: o.code })),
        h("div", null, h("b", { text: [cu.name, cu.company].filter(Boolean).join(" · ") || (o.origin === "branch" ? "Request from " + bname(o.branch) : "No customer") }),
          h("div", { class: "sub", text: [o.origin === "branch" ? "Request from " + bname(o.branch) : "" + O.HL() + " order", o.intent === "inquiry" ? "Inquiry" : "", r.owner ? first((X.people[r.owner] || {}).name) : "Not picked up", O.orderSummary(o).text].filter(Boolean).join(" · ") })),
        h("div", { class: "sub" }, h("div", { text: "Last news" }), h("div", { text: age(o.updatedAt || o.createdAt) })), h("div", null, o.urgent && r.open ? X.chip("URGENT", "bad") : null, " ", X.chip(statusOf(X, o, r.stg), r.stg.tone))); }));
    return h("div", null, cards, kp,
      h("div", { class: "sec-h" }, h("div", null, h("h3", { class: "acc-h3", text: pn + " · " + rows.length + (st.stage ? " · " + st.stage : "") })),
        h("div", { class: "seg" }, [["open", "Open"], ["done", "Closed"], ["all", "All"]].map(([k, t]) => h("button", { type: "button", "aria-pressed": String(!st.stage && st.show === k), onclick: () => { st.show = k; st.stage = ""; X.render(); } }, t)))),
      rows.length ? list : h("div", { class: "empty", text: "Nothing here." }),
      rows.length > 40 && !st.all ? h("button", { class: "btn", text: "Show all " + rows.length, onclick: () => { st.all = true; X.render(); } }) : null,
      branchTable(), recent(st.who === "all" ? orders : st.who === "none" ? orders.filter((r) => !r.owner) : per(st.who)));
  };
  const branchTable = () => {
    const reqs = orders.filter((r) => r.o.origin === "branch"), by = {};
    for (const r of reqs) { const b = by[r.o.branch] || (by[r.o.branch] = { open: 0, wait: 0, oldest: 0 }); if (r.open) { b.open++; if (r.stg.kind === "ask") { b.wait++; b.oldest = Math.max(b.oldest, now - O.openedAt(r.o)); } } }
    const ks = Object.keys(by).sort();
    if (!ks.length) return null;
    return h("div", null, h("h3", { class: "acc-h3", text: "Branch requests" }),
      h("div", { class: "ocards" }, ks.map((b) => h("div", { class: "mrow dkrow static" }, h("b", { text: bname(b) }), h("div", { class: "sub", text: by[b].open + " open" }), h("div", { class: "sub", text: by[b].wait ? by[b].wait + " waiting for " + O.HL() + " · oldest " + Math.floor(by[b].oldest / DAY) + " d" : "none waiting" })))));
  };
  const recent = (list) => {
    const ev = []; for (const r of list) for (const e of r.o.log.slice(-3)) ev.push({ e, o: r.o });
    ev.sort((a, b) => b.e.at - a.e.at);
    if (!ev.length) return null;
    return h("div", null, h("h3", { class: "acc-h3", text: "Recent activity" }),
      h("div", { class: "ohist-b" }, ev.slice(0, 10).map(({ e, o }) => h("div", { class: "ohist-r" }, h("span", { class: "sub mono", text: X.when(e.at) }), " ", h("a", { href: "#", class: "link", text: o.code, onclick: (ev2) => { ev2.preventDefault(); X.openOrder(o); } }), h("span", { text: " " + X.nameOf(e.by, e.role) + ": " + e.text })))));
  };

  /* ----- claims (Delhi's own) ----- */
  const claimsView = () => {
    const sopts = X.stageOpts(), tix = C.allTickets(S).filter((t) => t.branch === X.me.branch).map((t) => { const ps = C.partsOf(S, t.ticketId), stg = C.ticketStage(t, ps, now, sopts); return { t, ps, stg, open: !t.closedAt, owner: ids.has(t.createdBy) ? t.createdBy : "" }; });
    const per = (id) => tix.filter((r) => r.owner === id), openT = tix.filter((r) => r.open);
    const card = (key, title, list) => { const op = list.filter((r) => r.open);
      return h("button", { type: "button", class: "pcard", "aria-pressed": String(st.who === key), onclick: () => { st.who = key; X.render(); } },
        h("b", { text: title }), h("div", { class: "pn", text: String(op.length) }), h("div", { class: "sub", text: "open claims" }),
        h("div", { class: "psub" }, op.filter((r) => r.ps.some((p) => p.status === "requested")).length + " waiting for " + O.SP() + " · " + op.filter((r) => r.ps.some((p) => C.isOverdue(p, now))).length + " late · " + op.filter((r) => r.stg.kind === "ready_to_close").length + " ready to close")); };
    const unowned = tix.filter((r) => !r.owner);
    const cards = h("div", { class: "pcards" }, card("all", "Everyone at " + O.HL() + "", tix), crew.map((c) => card(c.id, c.name, per(c.id))), unowned.length ? card("none", "Other", unowned) : null);
    const cnt = (s) => openT.reduce((a, r) => a + r.ps.filter((p) => p.status === s).length, 0);
    const kp = h("div", { class: "kpis" }, kv("Open claims", openT.length), kv("Awaiting " + O.SP(), cnt("requested"), cnt("requested") ? "warn" : ""), kv("Past 24 h", openT.reduce((a, r) => a + r.ps.filter((p) => C.isOverdue(p, now)).length, 0), "bad"),
      kv("Sourcing / on order", cnt("not_in_stock") + cnt("on_order")), kv("Received, not fitted", cnt("dispatched") + cnt("received")), kv("Wrong parts", cnt("wrong"), cnt("wrong") ? "bad" : ""), kv("Avg reply time", fmtDur(summarize(replyIndex(S, X.people).list.filter((x) => x.kind === "claim")).avg)));
    let rows = st.who === "all" ? tix : st.who === "none" ? unowned : per(st.who);
    rows = (st.show === "open" ? rows.filter((r) => r.open) : st.show === "done" ? rows.filter((r) => !r.open) : rows).slice().sort((a, b) => O.queueCmp({ open: a.open, urgent: !!a.t.urgent, at: a.t.createdAt }, { open: b.open, urgent: !!b.t.urgent, at: b.t.createdAt })); // urgent first, then the oldest on top
    const shown = st.all ? rows : rows.slice(0, 40), pn = st.who === "all" ? "Everyone" : st.who === "none" ? "Other" : (crew.find((c) => c.id === st.who) || {}).name || "";
    return h("div", null, cards, kp,
      h("div", { class: "sec-h" }, h("div", null, h("h3", { class: "acc-h3", text: pn + " · " + rows.length })),
        h("div", { class: "seg" }, [["open", "Open"], ["done", "Closed"], ["all", "All"]].map(([k, t]) => h("button", { type: "button", "aria-pressed": String(st.show === k), onclick: () => { st.show = k; X.render(); } }, t)))),
      rows.length ? h("div", { class: "ocards" }, shown.map((r) => { const t = r.t, cu = t.customer || {};
        return h("div", { class: "mrow dkrow", onclick: () => X.openTicket(t.ticketId) },
          h("div", { class: "mrow-id" }, h("div", { class: "tid", text: t.ticketId }), h("div", { class: "sub", text: t.claimNo ? "Claim " + t.claimNo : "" })),
          h("div", null, h("b", { text: [cu.name, cu.company].filter(Boolean).join(" · ") || "No customer" }), h("div", { class: "sub", text: [r.owner ? first((X.people[r.owner] || {}).name) : "", r.ps.length + (r.ps.length === 1 ? " part" : " parts"), t.machine].filter(Boolean).join(" · ") })),
          h("div", { class: "sub" }, h("div", { text: "Opened" }), h("div", { text: age(t.createdAt) })), h("div", null, t.urgent && r.open ? X.chip("URGENT", "bad") : null, " ", X.chip(r.stg.label, r.stg.tone))); })) : h("div", { class: "empty", text: "Nothing here." }),
      rows.length > 40 && !st.all ? h("button", { class: "btn", text: "Show all " + rows.length, onclick: () => { st.all = true; X.render(); } }) : null);
  };

  const nOrd = orders.filter((r) => r.open && r.me).length;
  return h("section", { class: "dkdesk" },
    h("div", { class: "sec-h" }, h("div", null, h("h2", { text: opts.title || "" + O.HL() + " desk" }), h("div", { class: "sub", text: X.me.role === "manager" ? orders.filter((r) => r.open).length + " open orders · " + orders.filter((r) => r.stuck).length + " with no news for " + STUCK_DAYS + "+ days" : nOrd ? nOrd + (nOrd === 1 ? " order needs" : " orders need") + " " + O.HL() + " now." : "Nothing needs " + O.HL() + " right now." })),
      h("div", { class: "seg" }, [["orders", "Orders"], ["claims", "Claims"]].map(([k, t]) => h("button", { type: "button", "aria-pressed": String(st.sec === k), onclick: () => { st.sec = k; st.who = "all"; st.stage = ""; st.show = "open"; st.all = false; X.render(); } }, t)))),
    st.sec === "claims" ? claimsView() : ordersView());
}

/** The status shown on a row: the last status update somebody wrote while nothing else has happened since; otherwise the order's stage. */
function statusOf(X, o, stg) {
  if (stg.kind === "cancelled") return stg.label;
  return O.lastWords(o, X.nameOf, true) || stg.label;
}
