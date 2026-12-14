// claims-table.js - the Excel view of the Claim master: the same claims as the tiles, one row per part.
// Click a cell to change it (Enter saves, Esc cancels); every button the tile has is in the last two columns. Spares (Arjun, Dev) read the
// details that branches filled in but cannot change them. X is the context app.js hands over (the same people, data and actions the tiles use).
import * as C from "./core.js";
import * as O from "./orders.js";

/** The table is redrawn after every change; this puts its scroll position back, so you stay where you were (sideways and down). */
const xScroll = { l: 0, t: 0 };
function keepScroll(w) {
  if (!w) return;
  w.addEventListener("scroll", () => { xScroll.l = w.scrollLeft; xScroll.t = w.scrollTop; });
  const set = () => { w.scrollLeft = xScroll.l; w.scrollTop = xScroll.t; };
  set(); setTimeout(set, 0); if (typeof requestAnimationFrame === "function") requestAnimationFrame(set);
}
let undo = null, lastRows = []; // undo: the last cell change, so it can be put back
const LABEL = { claimNo: "Claim number", cname: "Customer", ccompany: "Company", name: "Part name", number: "Part number", qty: "Qty" };

/** What a cell change would send, or why not. */
function payload(t, p, field, raw) {
  const v = String(raw).trim();
  if (field === "claimNo") {
    if (!v) return { err: "Enter the claim number." };
    return v === (t.claimNo || "") ? { same: true } : { type: "ticket.edit", p: { ticketId: t.ticketId, claimNo: v } };
  }
  if (field === "cname" || field === "ccompany") {
    const k = field === "cname" ? "name" : "company";
    if (!v) return { err: "This cannot be empty." };
    return v === ((t.customer || {})[k] || "") ? { same: true } : { type: "ticket.edit", p: { ticketId: t.ticketId, customer: { [k]: v } } };
  }
  const cur = { name: p.name || "", number: p.number || "", qty: String(p.qty) };
  if (v === cur[field]) return { same: true };
  const body = { pid: p.id, name: p.name, number: p.number, qty: p.qty };
  if (field === "qty") { const n = Number(v); if (!v || !Number.isInteger(n) || n < 1 || n > 9999) return { err: "Enter a whole number of 1 or more." }; body.qty = n; }
  else { if (!v) return { err: "This cannot be empty." }; body[field] = v; }
  return { type: "part.edit", p: body };
}

export function claimTable(X, rows) {
  const { h, chip, S, me } = X, now = X.now(), mgr = me.role === "manager", svc = me.role === "service", ank = me.role === "spares";
  const btn = (text, kind, fn) => h("button", { type: "button", class: "btn" + (kind ? " " + kind : ""), text, onclick: fn });
  const flat = [];
  for (const r of rows) { const list = r.ps.length ? r.ps : [null]; list.forEach((p, i) => flat.push({ t: r.x, p, ps: r.ps, first: i === 0, open: !r.x.closedAt })); }
  lastRows = flat;
  if (!flat.length) return h("div", { class: "empty", text: "Nothing in this view." });
  const canTicket = () => svc || mgr;                                  // Spares never change what the branch filled in
  const canPart = (p) => (svc || mgr) && !!p && p.status === "requested"; // a part can be fixed until Spares has started on it
  const th = (t, c) => h("th", { class: c || "", text: t });

  function edit(td, r, field, num, raw0) {
    if (td.querySelector("input")) return;
    const el = h("input", { type: num ? "number" : "text", class: "xin", id: "ce_" + Math.random().toString(36).slice(2, 7) }); if (num) el.min = "1"; el.value = String(raw0);
    let done = false;
    const finish = async (save) => {
      if (done) return; done = true;
      const res = save ? payload(r.t, r.p, field, el.value) : { same: true };
      if (res.same) { X.render(); return; }
      if (res.err) { X.toast(res.err, "bad"); X.render(); return; }
      try { await X.send(res.type, res.p); undo = { tid: r.t.ticketId, pid: r.p ? r.p.id : null, field, old: String(raw0), nu: el.value.trim() }; } catch (e) { X.toast((e && e.message) || "That was not accepted.", "bad"); }
      X.render();
    };
    el.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); finish(true); } else if (e.key === "Escape") finish(false); });
    el.addEventListener("blur", () => finish(true));
    td.textContent = ""; td.append(el); el.focus(); el.select();
  }
  const cell = (r, field, text, ok, num, raw0) => {
    const td = h("td", { class: "xc" + (num ? " num" : "") + (ok ? " ed" : ""), text: text === "" || text == null ? "-" : String(text) });
    if (ok) { td.title = "Click to change"; td.addEventListener("click", (e) => { e.stopPropagation(); edit(td, r, field, !!num, raw0 == null ? (text == null ? "" : text) : raw0); }); }
    return td;
  };
  const lastNote = (t, p) => { let best = null; for (const e of S.log) { if (e.ticketId !== t.ticketId || (p && e.partId && e.partId !== p.id) || (e.internal && me.role === "service")) continue; if (!best || e.at >= best.at) best = e; } return best; };

  const undoBar = (() => {
    if (!undo) return null;
    const u = undo, t = S.tickets[u.tid], p = u.pid ? S.parts[u.pid] : null; if (!t || (u.pid && !p)) { undo = null; return null; }
    return h("div", { class: "banner info xundo" }, h("span", { text: "Changed " + LABEL[u.field] + " on " + t.ticketId + " to " + (u.nu || "empty") + ". " }),
      btn("Undo", "", async () => {
        const res = payload(t, p, u.field, u.old);
        if (res.err) { X.toast(res.err, "bad"); return; }
        if (res.same) { undo = null; X.render(); return; }
        try { await X.send(res.type, res.p); undo = null; } catch (e) { X.toast((e && e.message) || "That was not accepted.", "bad"); }
        X.render();
      }), btn("Dismiss", "ghost", () => { undo = null; X.render(); }));
  })();

  const body = flat.map((r) => {
    const { t, p } = r, cu = t.customer || {}, a = O.ageInfo(t.createdAt, now), tk = canTicket(), mc = p && (t.machines || []).find((m) => m.id === p.machineId);
    const stg = p ? C.partStage(p, now, X.stageOpts()) : C.ticketStage(t, r.ps, now, X.stageOpts()), note = lastNote(t, p);
    const sup = ank && p ? (p.sup && p.sup.name) || (p.order && p.order.supplier) || "" : "";
    const word = note ? X.nameOf(note.by, note.role) + ": " + note.text : stg.label;
    return h("tr", { class: (r.first ? "xfirst" : "") + (t.urgent && r.open ? " xurg" : "") },
      h("td", { class: "xc xlink", title: "Open this claim", onclick: () => X.openDrawer(t.ticketId) }, h("div", { class: "mono", text: t.ticketId })),
      cell(r, "claimNo", t.claimNo, tk, false, t.claimNo || ""),
      (me.role !== "service" || C.downstream(C.hubBr(me)).length > 0) ? h("td", { class: "xc", text: C.branchName(t.branch) || "-" }) : null,
      cell(r, "cname", cu.name, tk, false, cu.name || ""), cell(r, "ccompany", cu.company, tk, false, cu.company || ""),
      h("td", { class: "xc", text: mc ? mc.model + (mc.serial ? " · " + mc.serial : "") : t.machine || "-" }),
      p ? cell(r, "number", p.number, canPart(p), false, p.number || "") : h("td", { class: "xc", text: "-" }),
      p ? cell(r, "name", p.name, canPart(p), false, p.name || "") : h("td", { class: "xc", text: "No parts" }),
      p ? cell(r, "qty", p.qty, canPart(p), true, String(p.qty)) : h("td", { class: "xc num", text: "-" }),
      h("td", { class: "xc" }, chip(word.length > 90 ? word.slice(0, 89) + "…" : word, stg.tone)),
      h("td", { class: "xc num " + (r.open ? a.tone : ""), text: r.open ? String(a.d) : "-", title: r.open ? "Days since the claim was raised" : "" }),
      !r.open ? h("td", { class: "xc", text: "-" }) : h("td", { class: "xc xu", title: t.urgent ? "Click to remove the urgent flag" : "Click to mark urgent",
        onclick: async () => { try { await X.send("ticket.urgent", { ticketId: t.ticketId, on: !t.urgent }); } catch (e) { X.toast((e && e.message) || "That was not accepted.", "bad"); } X.render(); } },
        t.urgent ? chip("URGENT", "bad") : h("span", { class: "sub", text: "no" })),
      ank ? h("td", { class: "xc", text: sup || "-" }) : null,
      h("td", { class: "xc xact" }, p ? X.actButtons(X.actionsFor(p)) : null),
      h("td", { class: "xc xact" }, r.first ? [X.chatBtn(t), X.ticketActs(t, r.ps)] : null));
  });
  const out = h("div", null, undoBar, h("div", { class: "pwrap xwrap" }, h("table", { class: "ptable xtable" },
    h("thead", null, h("tr", null, th("Ticket"), th("Claim no"), (me.role !== "service" || C.downstream(C.hubBr(me)).length > 0) ? th("Branch") : null, th("Customer"), th("Company"), th("Machine"), th("Part number"), th("Part name"), th("Qty", "num"), th("Status (last update)"), th("Age (days)", "num"), th("Urgent"), ank ? th("Supplier (only you)") : null, th("Part actions"), th("Claim actions"))),
    h("tbody", null, body)),
    h("div", { class: "hint", text: ank ? "Part details are filled by the branches, so they are read-only for you. Use Part actions and Claim actions for your updates, supplier steps and chat." : "Click a cell to change it, press Enter to save or Esc to cancel. A part can be changed only until Spares has started on it. Every button on the tile is in the last two columns." })));
  keepScroll(out.querySelector(".xwrap"));
  return out;
}

export function claimCsv(X) {
  const q = (x) => '"' + String(x == null ? "" : x).replace(/"/g, '""') + '"', now = X.now();
  const out = [["Ticket", "Claim no", "Branch", "Customer", "Phone", "Company", "Machine", "Serial", "Part number", "Part name", "Qty", "Status", "Opened on", "Age (days)", "Urgent"].map(q).join(",")];
  for (const r of lastRows) {
    const { t, p } = r, cu = t.customer || {}, mc = p && (t.machines || []).find((m) => m.id === p.machineId);
    out.push([t.ticketId, t.claimNo || "", C.branchName(t.branch) || "", cu.name || "", cu.phone || "", cu.company || "", mc ? mc.model : t.machine || "", mc ? mc.serial : "", p ? p.number : "", p ? p.name : "", p ? p.qty : "",
      p ? C.partStage(p, now, X.stageOpts()).label : C.ticketStage(t, r.ps, now, X.stageOpts()).label, new Date(t.createdAt).toISOString().slice(0, 10), r.open ? O.ageDays(t.createdAt, now) : "", t.urgent ? "URGENT" : ""].map(q).join(","));
  }
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["﻿" + out.join("\r\n")], { type: "text/csv;charset=utf-8" }));
  a.download = "parts-desk-claims-" + new Date().toISOString().slice(0, 10) + ".csv"; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}
