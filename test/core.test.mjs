import assert from "node:assert/strict";
import { fold, validate, apply, emptyState, partsOf, canClose, ticketStatus, slaInfo, slaStats, redactFor, branchOf, alertRoles, ownCmd, partStage, ticketStage, supGate, usualSupplier, usualList, supplierContact, SLA_MS } from "../public/core.js";

let n = 0, t0 = Date.UTC(2026, 9, 13, 5, 0, 0);
// Requests get sensible claim/customer/photo defaults so each test only spells out what it is about.
const cmd = (role, type, p, minutes = 0, synced = true, branch = "bangalore") => {
  n++;
  const at = t0 + minutes * 60000;
  if (type === "ticket.request") {
    p = Object.assign({}, p);
    if (p.claimNo === undefined) p.claimNo = "CLM-1";
    if (p.customer === undefined) p.customer = { name: "Test Customer", phone: "9876543210", company: "Test Co", address: "1 Test Road" };
    if (p.machines === undefined) { // shorthand for tests: one machine carrying these parts
      const parts = (p.parts || []).map((r) => Object.assign({ number: "P-1", img: ["img_default", "img_default2"] }, r));
      p.machines = [Object.assign({ mid: "mach_" + n, model: "M-1", serial: "S-1", installedOn: t0 }, p.machine || {}, { parts })];
      delete p.parts; delete p.machine;
    }
  }
  return { id: "c" + n, type, p, by: role === "service" ? "hamid" : "arjun", role, at, sat: synced ? at : null, branch: role === "service" ? branch : null };
};
const S = (...c) => fold(c);
const ok = (s, c) => assert.equal(apply(s, c), "", c.type);
const no = (s, c, re) => { const e = validate(s, c); assert.match(e, re, c.type + " should be rejected"); };
const agree = (s, pid, m = 0) => { const x = s.parts[pid]; if (x.replacesPartId || x.sup) return; ok(s, cmd("spares", "part.sanswer", { pid, answer: "agree", supplier: "Acme" }, m)); };

// --- happy path: two parts on one ticket, one out of stock ---
{
  const s = emptyState();
  ok(s, cmd("service", "ticket.request", { ticketId: " tkt 1001 ", parts: [
    { pid: "pid_aaaaaa", name: "Compressor", number: "CMP-77", qty: 1 },
    { pid: "pid_bbbbbb", name: "Fan motor", number: "FM-12", qty: 2 } ] }, 0));
  assert.ok(s.tickets["TKT 1001"], "ticket id is normalised");
  const [a, b] = partsOf(s, "TKT 1001");
  assert.equal(a.dueAt, t0 + SLA_MS, "24 h clock starts when sent to the server");

  no(s, cmd("service", "part.in_stock", { pid: a.id }), /Only Spares/);
  no(s, cmd("spares", "part.dispatch", { pid: a.id }), /Not possible/);
  ok(s, cmd("spares", "part.in_stock", { pid: a.id, loc: "Shelf B3" }, 60));
  ok(s, cmd("spares", "part.not_in_stock", { pid: b.id, supplier: "Acme Spares" }, 90));
  ok(s, cmd("spares", "part.supplier", { pid: b.id, supplier: "Cool Parts Ltd", price: "INR 4,200", eta: t0 + 3 * 86400e3 }, 120));
  ok(s, cmd("spares", "part.sanswer", { pid: b.id, answer: "reject", supplier: "Acme Spares" }, 130));
  ok(s, cmd("spares", "part.quote", { pid: b.id, amount: 4800 }, 135));
  ok(s, cmd("service", "part.quote_reply", { pid: b.id, accept: true }, 140));
  ok(s, cmd("spares", "part.order", { pid: b.id, supplier: "Cool Parts Ltd", source: "local", po: "PO-881", eta: t0 + 3 * 86400e3 }, 150));
  assert.equal(s.parts[b.id].status, "on_order");
  assert.equal(s.parts[b.id].suppliers.length, 3);
  agree(s, a.id ); ok(s, cmd("spares", "part.dispatch", { pid: a.id }, 200));
  ok(s, cmd("service", "part.received", { pid: a.id }, 260));
  ok(s, cmd("service", "part.fitted", { pid: a.id }, 300));
  assert.equal(canClose(partsOf(s, "TKT 1001")), false, "second part still on order");
  no(s, cmd("service", "ticket.close", { ticketId: "tkt 1001" }), /every part is fitted/);
  ok(s, cmd("spares", "part.arrived", { pid: b.id }, 4000));
  agree(s, b.id ); ok(s, cmd("spares", "part.dispatch", { pid: b.id }, 4010));
  ok(s, cmd("service", "part.fitted", { pid: b.id }, 4100));
  assert.equal(ticketStatus(s.tickets["TKT 1001"], partsOf(s, "TKT 1001"), t0).label, "Ready to close");
  ok(s, cmd("service", "ticket.close", { ticketId: "TKT 1001" }, 4110));
  assert.ok(s.tickets["TKT 1001"].closedAt);
  console.log("happy path ok, timeline entries:", s.log.length);
}

// --- wrong part: reopen, return, replacement blocked until return confirmed ---
{
  const s = emptyState();
  ok(s, cmd("service", "ticket.request", { ticketId: "T2", parts: [{ pid: "pid_cccccc", name: "Relay", number: "R1", qty: 1 }] }, 0));
  ok(s, cmd("spares", "part.in_stock", { pid: "pid_cccccc" }, 10));
  agree(s, "pid_cccccc" ); ok(s, cmd("spares", "part.dispatch", { pid: "pid_cccccc" }, 20));
  ok(s, cmd("service", "part.fitted", { pid: "pid_cccccc" }, 30));
  ok(s, cmd("service", "ticket.close", { ticketId: "T2" }, 40));
  no(s, cmd("service", "part.wrong", { pid: "pid_cccccc", reason: "" }), /what is wrong/);
  ok(s, cmd("service", "part.wrong", { pid: "pid_cccccc", reason: "Does not fit the model",
    replacement: { pid: "pid_dddddd", name: "Relay (24V)", number: "R1-24", qty: 1 } }, 50));
  assert.equal(s.tickets.T2.closedAt, null, "ticket reopened");
  assert.ok(s.tickets.T2.reopenedAt);
  const rep = s.parts.pid_dddddd;
  assert.equal(rep.replacesPartId, "pid_cccccc");
  assert.equal(rep.dueAt, t0 + 50 * 60000 + SLA_MS, "new 24 h clock starts immediately");
  no(s, cmd("service", "ticket.close", { ticketId: "T2" }), /every part/);
  ok(s, cmd("spares", "part.in_stock", { pid: "pid_dddddd" }, 100));
  no(s, cmd("spares", "part.dispatch", { pid: "pid_dddddd" }), /must be returned/);
  ok(s, cmd("service", "part.return_sent", { pid: "pid_cccccc", trk: "Courier X" }, 110));
  no(s, cmd("service", "part.return_sent", { pid: "pid_cccccc" }), /Already/);
  ok(s, cmd("spares", "part.return_confirmed", { pid: "pid_cccccc" }, 200));
  agree(s, "pid_dddddd" ); ok(s, cmd("spares", "part.dispatch", { pid: "pid_dddddd" }, 210));
  ok(s, cmd("service", "part.fitted", { pid: "pid_dddddd" }, 300));
  ok(s, cmd("service", "ticket.close", { ticketId: "T2" }, 310));
  console.log("wrong-part path ok");
}

// --- offline: unsent request has no clock; managers cannot act; replays are tolerant ---
{
  const s = emptyState();
  const c = cmd("service", "ticket.request", { ticketId: "T3", parts: [{ pid: "pid_eeeeee", name: "Seal", qty: 1 }] }, 0, false);
  ok(s, c);
  const p = s.parts.pid_eeeeee;
  assert.equal(p.dueAt, null);
  assert.equal(p.pending, true);
  assert.equal(slaInfo(p, t0).kind, "unsent");
  no(s, cmd("manager", "part.in_stock", { pid: "pid_eeeeee" }), /Only Spares/);
  no(s, cmd("manager", "ticket.request", { ticketId: "X", parts: [{ pid: "pid_ffffff", name: "x" }] }), /Only Claims/);
  no(s, cmd("service", "ticket.request", { ticketId: "T3", parts: [{ pid: "pid_eeeeee", name: "dup" }] }), /Duplicate/);
  const r = fold([c, cmd("spares", "part.dispatch", { pid: "pid_eeeeee" })]);
  assert.equal(r.bad.length, 1, "invalid command skipped, state intact");
  assert.equal(r.state.parts.pid_eeeeee.status, "requested");
  // overdue + stats
  const late = fold([cmd("service", "ticket.request", { ticketId: "T4", parts: [{ pid: "pid_gggggg", name: "Belt" }] }, 0)]).state;
  assert.equal(slaInfo(late.parts.pid_gggggg, t0 + 25 * 3600e3).kind, "overdue");
  assert.deepEqual(slaStats(late, t0 + 25 * 3600e3), { judged: 1, ontime: 0 });
  console.log("offline + permissions ok");
}
// --- service never sees supplier details; spares and managers do ---
{
  const o = { id: "x1", type: "part.order", by: "arjun", role: "spares", at: t0, sat: t0, p: { pid: "p", supplier: "Acme", po: "PO-9", price: "INR 10", tracking: "T1", eta: 5 } };
  const r = redactFor(o, "service").p;
  assert.deepEqual([r.supplier, r.po, r.price, r.tracking, r.eta], ["a supplier", "-", "", "", 5], "the PO is a dash: the rule needs one, claims must not read it");
  assert.equal(redactFor(o, "spares"), o);
  assert.equal(redactFor(o, "manager").p.price, "INR 10"); assert.equal(redactFor(o, "manager").p.supplier, "Acme", "Management (the owner) sees the supplier and the price");
  assert.equal(o.p.supplier, "Acme", "original is untouched");
  const s = emptyState();
  ok(s, cmd("service", "ticket.request", { ticketId: "T5", parts: [{ pid: "pid_hhhhhh", name: "Pin", qty: 1 }] }, 0));
  ok(s, redactFor(cmd("spares", "part.sanswer", { pid: "pid_hhhhhh", answer: "reject", supplier: "Acme", ref: "R-77", note: "Acme secret note" }, 6), "service")); // claims replay it with the secrets blanked
  ok(s, cmd("spares", "part.quote", { pid: "pid_hhhhhh", amount: 1500 }, 7));
  ok(s, cmd("service", "part.quote_reply", { pid: "pid_hhhhhh", accept: true }, 8));
  const red = redactFor(cmd("spares", "part.order", { pid: "pid_hhhhhh", supplier: "Acme", source: "local", po: "PO-9", price: "INR 10", eta: 5 }, 10), "service");
  ok(s, red);
  assert.equal(s.parts.pid_hhhhhh.status, "on_order", "redacted order still replays");
  assert.ok(!JSON.stringify(s).includes("Acme") && !JSON.stringify(s).includes("PO-9") && !JSON.stringify(s).includes("R-77") && !JSON.stringify(s).includes("secret note"), "no supplier data in service state");
  assert.equal(s.parts.pid_hhhhhh.sup.state, "rejected", "claims still know the state, so the rules replay");
  assert.equal(s.parts.pid_hhhhhh.quote.amount, 1500, "claims see the quote");
  console.log("supplier hidden from service ok");
}
// --- photos and the confirmation thread ---
{
  const s = emptyState();
  ok(s, cmd("service", "ticket.request", { ticketId: "T6", parts: [{ pid: "pid_iiiiii", name: "Needle", img: ["img_aaaaaa", "img_bbbbbb"] }] }, 0));
  assert.deepEqual(s.parts.pid_iiiiii.images, ["img_aaaaaa", "img_bbbbbb"]);
  no(s, cmd("service", "ticket.request", { ticketId: "T7", parts: [{ pid: "pid_jjjjjj", name: "x", img: ["a", "b", "c", "d"] }] }), /Invalid photo/);
  no(s, cmd("service", "ticket.request", { ticketId: "T7", parts: [{ pid: "pid_jjjjjj", name: "x", img: ["../etc"] }] }), /Invalid photo/);
  no(s, cmd("service", "part.query", { pid: "pid_iiiiii", text: "?" }), /Only Spares/);
  no(s, cmd("spares", "part.query", { pid: "pid_iiiiii", text: "" }), /question/);
  no(s, cmd("service", "part.reply", { pid: "pid_iiiiii", text: "hi" }), /has not written to you/);
  ok(s, cmd("spares", "part.query", { pid: "pid_iiiiii", text: "Left or right needle?" }, 5));
  no(s, cmd("service", "part.reply", { pid: "pid_iiiiii" }), /reply or attach/);
  no(s, cmd("spares", "part.reply", { pid: "pid_iiiiii", text: "x" }), /Only Claims/);
  ok(s, cmd("service", "part.reply", { pid: "pid_iiiiii", text: "Left", img: ["img_cccccc"] }, 8));
  ok(s, cmd("service", "part.reply", { pid: "pid_iiiiii", text: "one more thing" }, 9)); // the branch can keep replying, not only to an open question
  ok(s, cmd("spares", "part.confirm", { pid: "pid_iiiiii", note: "matches photo" }, 10));
  no(s, cmd("spares", "part.confirm", { pid: "pid_iiiiii" }), /Already confirmed/);
  assert.ok(s.parts.pid_iiiiii.confirmedAt);
  assert.deepEqual(s.parts.pid_iiiiii.thread.map((e) => e.kind), ["query", "reply", "reply", "confirm"]);
  ok(s, cmd("spares", "part.in_stock", { pid: "pid_iiiiii" }, 20));
  agree(s, "pid_iiiiii" ); ok(s, cmd("spares", "part.dispatch", { pid: "pid_iiiiii" }, 30));
  no(s, cmd("spares", "part.query", { pid: "pid_iiiiii", text: "late" }), /Not possible/);
  console.log("photos + confirmation ok");
}
// --- cancelling everything closes the ticket as cancelled; adding a part reopens it ---
{
  const s = emptyState();
  ok(s, cmd("service", "ticket.request", { ticketId: "T8", parts: [{ pid: "pid_kkkkkk", name: "A" }, { pid: "pid_llllll", name: "B" }] }, 0));
  ok(s, cmd("service", "part.cancel", { pid: "pid_kkkkkk", reason: "mistake" }, 5));
  assert.equal(s.tickets.T8.closedAt, null, "one part still active, ticket stays open");
  ok(s, cmd("service", "part.cancel", { pid: "pid_llllll" }, 6));
  assert.ok(s.tickets.T8.closedAt && s.tickets.T8.cancelled, "all cancelled: closed as cancelled");
  assert.equal(ticketStatus(s.tickets.T8, partsOf(s, "T8"), t0).label, "Closed · cancelled");
  ok(s, cmd("service", "ticket.request", { ticketId: "T8", parts: [{ pid: "pid_mmmmmm", name: "C" }] }, 20));
  assert.equal(s.tickets.T8.closedAt, null, "new part reopens it");
  assert.equal(s.tickets.T8.cancelled, false);
  assert.deepEqual(slaStats(s, t0 + 40 * 3600e3), { judged: 1, ontime: 0 }, "cancelled parts do not count against Spares");
  // wrong part returned with no replacement and nothing fitted also closes
  ok(s, cmd("spares", "part.in_stock", { pid: "pid_mmmmmm" }, 30));
  agree(s, "pid_mmmmmm" ); ok(s, cmd("spares", "part.dispatch", { pid: "pid_mmmmmm" }, 31));
  ok(s, cmd("service", "part.wrong", { pid: "pid_mmmmmm", reason: "bad" }, 32));
  assert.equal(s.tickets.T8.closedAt, null);
  ok(s, cmd("spares", "part.return_confirmed", { pid: "pid_mmmmmm" }, 40));
  assert.ok(s.tickets.T8.closedAt && s.tickets.T8.cancelled, "returned with no replacement: closed");
  // a ticket with a fitted part is unaffected
  ok(s, cmd("service", "ticket.request", { ticketId: "T9", parts: [{ pid: "pid_nnnnnn", name: "D" }, { pid: "pid_oooooo", name: "E" }] }, 0));
  ok(s, cmd("spares", "part.in_stock", { pid: "pid_nnnnnn" }, 1)); agree(s, "pid_nnnnnn" ); ok(s, cmd("spares", "part.dispatch", { pid: "pid_nnnnnn" }, 2)); ok(s, cmd("service", "part.fitted", { pid: "pid_nnnnnn" }, 3));
  ok(s, cmd("service", "part.cancel", { pid: "pid_oooooo" }, 4));
  assert.equal(s.tickets.T9.closedAt, null, "fitted + cancelled still needs an explicit close");
  assert.equal(canClose(partsOf(s, "T9")), true);
  console.log("cancelled tickets ok");
}
// --- branches, claim details, several machines, required fields ---
{
  const s = emptyState();
  const P = (pid, name, number, imgIds) => ({ pid, name, number, img: imgIds });
  const full = { ticketId: "BLR-1", claimNo: "CLM-77", notes: "Urgent",
    customer: { name: "Acme Textiles", phone: "+91 98765 43210", company: "Acme Pvt Ltd", address: "12 Mill Rd" },
    machines: [
      { mid: "mach_aaa01", model: "DY R9", serial: "SN123", installedOn: t0, installedBy: "Vijay", img: "img_mach01",
        parts: [Object.assign(P("pid_ppppp1", "Needle", "N1", ["img_p01", "img_p02"]), { qty: 2 }), P("pid_ppppp2", "Bobbin", "B1", ["img_p03", "img_p04"])] },
      { mid: "mach_aaa02", model: "DY R7", serial: "SN456", installedOn: t0, parts: [P("pid_ppppp3", "Belt", "BL1", ["img_p05", "img_p06", "img_p07"])] },
    ] };
  ok(s, cmd("service", "ticket.request", full, 0));
  const tk = s.tickets["BLR-1"];
  assert.equal(tk.branch, "bangalore");
  assert.equal(tk.claimNo, "CLM-77");
  assert.equal(tk.customer.company, "Acme Pvt Ltd");
  assert.equal(tk.notes, "Urgent");
  assert.equal(tk.machines.length, 2, "two machines on one ticket");
  assert.equal(tk.machines[0].serial, "SN123");
  assert.equal(tk.machines[0].installedBy, "Vijay");
  assert.equal(tk.machines[0].img, "img_mach01");
  assert.equal(tk.machines[1].installedBy, "", "installed by is optional");
  assert.equal(tk.machine, "DY R9, DY R7", "ticket label lists the models");
  assert.equal(s.parts.pid_ppppp1.machineId, "mach_aaa01");
  assert.equal(s.parts.pid_ppppp2.machineId, "mach_aaa01");
  assert.equal(s.parts.pid_ppppp3.machineId, "mach_aaa02");
  assert.deepEqual(s.parts.pid_ppppp3.images, ["img_p05", "img_p06", "img_p07"], "each part keeps its own photos");
  assert.ok(s.log.some((e) => /Machine added: DY R9 \(SN123\), installed by Vijay/.test(e.text)));
  assert.equal(branchOf(s, { p: { pid: "pid_ppppp1" } }), "bangalore");

  // required: claim and customer on a new ticket
  const mk = (over) => cmd("service", "ticket.request", Object.assign({}, full, { ticketId: "BLR-2" }, over), 5);
  no(s, mk({ claimNo: "" }), /claim number/);
  no(s, mk({ customer: { name: "", phone: "9876543210", company: "C", address: "A" } }), /customer name/);
  no(s, mk({ customer: { name: "A", phone: "123", company: "C", address: "A" } }), /phone/);
  no(s, mk({ customer: { name: "A", phone: "9876543210", company: "", address: "A" } }), /company name/);
  no(s, mk({ customer: { name: "A", phone: "9876543210", company: "C", address: "" } }), /company address/);

  // required: every machine needs model, serial number, installation date, and parts
  const mach = (over, parts) => ({ mid: "mach_zzz01", model: "M", serial: "S", installedOn: t0, parts: parts || [P("pid_qqqqq1", "Pin", "PN1", ["i1i1i1", "i2i2i2"])] , ...over });
  no(s, mk({ machines: [] }), /at least one machine/);
  no(s, mk({ machines: [mach({ model: "" })] }), /Machine 1: enter the machine model/);
  no(s, mk({ machines: [mach({ serial: "" })] }), /Machine 1: enter the serial number/);
  no(s, mk({ machines: [mach({ installedOn: null })] }), /Machine 1: enter the installation date/);
  no(s, mk({ machines: [mach({}), mach({ mid: "mach_zzz02", serial: "" }, [P("pid_qqqqq2", "Pin2", "PN2", ["i3i3i3", "i4i4i4"])])] }), /Machine 2: enter the serial number/);
  no(s, mk({ machines: [mach({ parts: [] })] }), /Machine 1: add at least one part/);
  no(s, mk({ machines: [mach({}), mach({})] }), /Duplicate machine id/);
  no(s, mk({ machines: [mach({ img: "../x" })] }), /invalid machine photo/);
  // required: every part needs a name and a number. Photos are optional (none, one or more).
  no(s, mk({ machines: [mach({}, [P("pid_qqqqq1", "Pin", "", ["i1i1i1", "i2i2i2"])])] }), /part number/);
  assert.equal(validate(s, mk({ machines: [mach({}, [P("pid_qqqqq1", "Pin", "PN1", ["i1i1i1"])])] }), true), "", "one photo is fine");
  assert.equal(validate(s, mk({ machines: [mach({}, [P("pid_qqqqq1", "Pin", "PN1", [])])] }), true), "", "no photo is fine");
  no(s, mk({ machines: [mach({}, [P("pid_qqqqq1", "", "PN1", ["i1i1i1", "i2i2i2"])])] }), /name/);
  // optional: installed by, machine photo, notes
  ok(s, mk({ ticketId: "BLR-4", notes: "", machines: [mach({ mid: "mach_opt001" })] }));
  assert.equal(s.tickets["BLR-4"].machines[0].installedBy, "");
  assert.equal(s.tickets["BLR-4"].machines[0].img, null);

  // adding to an existing ticket: more parts on a machine it already has, or a brand-new machine
  ok(s, cmd("service", "ticket.request", { ticketId: "blr-1", claimNo: "", customer: {}, machines: [{ mid: "mach_aaa01", parts: [P("pid_ppppp9", "Hook", "H1", ["h1h1h1", "h2h2h2"])] }] }, 7));
  assert.equal(s.parts.pid_ppppp9.machineId, "mach_aaa01");
  assert.equal(s.tickets["BLR-1"].machines.length, 2, "no extra machine was created");
  assert.equal(s.tickets["BLR-1"].customer.name, "Acme Textiles", "ticket details are not overwritten");
  no(s, cmd("service", "ticket.request", { ticketId: "blr-1", machines: [{ mid: "mach_aaa01", parts: [] }] }, 7), /add at least one part/);
  no(s, cmd("service", "ticket.request", { ticketId: "blr-1", machines: [{ mid: "mach_new001", model: "", serial: "S", installedOn: t0, parts: [P("pid_ppppp8", "Hook", "H1", ["h1h1h1", "h2h2h2"])] }] }, 7), /enter the machine model/);
  ok(s, cmd("service", "ticket.request", { ticketId: "blr-1", machines: [{ mid: "mach_aaa03", model: "DY R5", serial: "SN789", installedOn: t0, installedBy: "Vijay", parts: [P("pid_ppppp7", "Gear", "G1", ["g1g1g1", "g2g2g2"])] }] }, 8));
  assert.equal(s.tickets["BLR-1"].machines.length, 3);
  assert.equal(s.tickets["BLR-1"].machine, "DY R9, DY R7, DY R5");
  assert.equal(partsOf(s, "BLR-1").length, 5);

  // a replacement part stays on the same machine
  ok(s, cmd("spares", "part.in_stock", { pid: "pid_ppppp1" }, 9));
  agree(s, "pid_ppppp1" ); ok(s, cmd("spares", "part.dispatch", { pid: "pid_ppppp1" }, 10));
  ok(s, cmd("service", "part.wrong", { pid: "pid_ppppp1", reason: "bad", replacement: { pid: "pid_repl001", name: "Needle 2", number: "N2", qty: 1 } }, 11));
  assert.equal(s.parts.pid_repl001.machineId, "mach_aaa01");

  // another branch cannot touch this ticket, or reuse its id
  no(s, cmd("service", "ticket.request", { ticketId: "BLR-1", parts: [{ pid: "pid_uuuuu1", name: "x" }] }, 12, true, "delhi"), /Bangalore branch/);
  no(s, cmd("service", "part.cancel", { pid: "pid_ppppp2" }, 12, true, "delhi"), /Bangalore branch/);
  ok(s, cmd("service", "ticket.request", { ticketId: "DEL-1", parts: [{ pid: "pid_vvvvv1", name: "Gear" }] }, 13, true, "delhi"));
  assert.equal(s.tickets["DEL-1"].branch, "delhi");
  no(s, cmd("service", "part.cancel", { pid: "pid_vvvvv1" }, 14, true, "bangalore"), /Delhi branch/);
  no(s, cmd("service", "ticket.request", { ticketId: "X-1", parts: [{ pid: "pid_wwwww1", name: "x" }] }, 14, true, null), /not assigned to a branch/);
  no(s, cmd("service", "ticket.request", { ticketId: "X-1", parts: [{ pid: "pid_wwwww1", name: "x" }] }, 14, true, "mumbai"), /not assigned to a branch/);
  // Spares works across every branch
  ok(s, cmd("spares", "part.in_stock", { pid: "pid_ppppp2" }, 15));
  ok(s, cmd("spares", "part.in_stock", { pid: "pid_vvvvv1" }, 16));
  assert.equal(branchOf(s, { p: { pid: "pid_vvvvv1" } }), "delhi");
  console.log("machines + branches + required fields ok");
}
// --- ask to dispatch, dispatch date, and the plain-language stages ---
{
  const s = emptyState(), now = t0 + 60 * 60000;
  ok(s, cmd("service", "ticket.request", { ticketId: "D1", parts: [{ pid: "pid_dddd01", name: "Shaft" }, { pid: "pid_dddd02", name: "Bolt" }] }, 0));
  const stage = (pid, o) => partStage(s.parts[pid], now, Object.assign({ sp: "Arjun", fmt: (m) => new Date(m).toISOString().slice(0, 10) }, o));
  assert.equal(stage("pid_dddd01").label, "Pending with Arjun");
  assert.equal(stage("pid_dddd01", { viewer: "spares" }).label, "Check warranty and how to supply it");
  assert.equal(partStage(s.parts.pid_dddd01, t0 + 30 * 3600e3, { sp: "Arjun" }).label, "Pending with Arjun · overdue");
  assert.equal(ticketStage(s.tickets.D1, [s.parts.pid_dddd01, s.parts.pid_dddd02], now, { sp: "Arjun" }).label, "Pending with Arjun (2 of 2 parts)");

  // a question comes first
  ok(s, cmd("spares", "part.query", { pid: "pid_dddd01", text: "Which side?" }, 5));
  assert.equal(stage("pid_dddd01").label, "Arjun asked a question");
  assert.equal(stage("pid_dddd01", { viewer: "spares" }).label, "Waiting for claims to reply");
  ok(s, cmd("service", "part.reply", { pid: "pid_dddd01", text: "Left" }, 6));
  assert.equal(stage("pid_dddd01").label, "Pending with Arjun");

  // in stock -> claims asks to dispatch -> spares gives a date
  no(s, cmd("service", "part.dispatch_request", { pid: "pid_dddd01" }, 7), /Not possible/);
  ok(s, cmd("spares", "part.in_stock", { pid: "pid_dddd01" }, 8));
  agree(s, "pid_dddd01", 8);
  assert.equal(stage("pid_dddd01").label, "Arjun has replied · In stock");
  no(s, cmd("spares", "part.dispatch_request", { pid: "pid_dddd01" }, 9), /Only Claims/);
  ok(s, cmd("service", "part.dispatch_request", { pid: "pid_dddd01", note: "Customer is waiting" }, 9));
  assert.equal(stage("pid_dddd01").label, "Dispatch requested · waiting for Arjun's date");
  assert.equal(stage("pid_dddd01", { viewer: "spares" }).label, "Dispatch requested · set a date");
  no(s, cmd("service", "part.dispatch_request", { pid: "pid_dddd01" }, 10), /already been requested/);
  no(s, cmd("service", "part.dispatch_date", { pid: "pid_dddd01", date: t0 + 86400e3 }, 10), /Only Spares/);
  no(s, cmd("spares", "part.dispatch_date", { pid: "pid_dddd01" }, 10), /Choose the dispatch date/);
  no(s, cmd("spares", "part.dispatch_date", { pid: "pid_dddd01", date: "tomorrow" }, 10), /Choose the dispatch date/);
  no(s, cmd("spares", "part.dispatch_date", { pid: "pid_dddd02", date: t0 + 86400e3 }, 10), /Not possible/);
  agree(s, "pid_dddd01"); ok(s, cmd("spares", "part.dispatch_date", { pid: "pid_dddd01", date: t0 + 2 * 86400e3, note: "Courier pickup" }, 11));
  assert.equal(stage("pid_dddd01").label, "Arjun will dispatch on " + new Date(t0 + 2 * 86400e3).toISOString().slice(0, 10));
  assert.equal(stage("pid_dddd01", { viewer: "spares" }).label.startsWith("You will dispatch on"), true);
  assert.ok(s.log.some((e) => /Spares will dispatch Shaft on/.test(e.text)));
  assert.ok(s.log.some((e) => /Claims asked Spares to dispatch Shaft\. Customer is waiting/.test(e.text)));
  agree(s, "pid_dddd01"); ok(s, cmd("spares", "part.dispatch_date", { pid: "pid_dddd01", date: t0 + 3 * 86400e3 }, 12)); // the date can be moved
  assert.equal(s.parts.pid_dddd01.dispatchDate, t0 + 3 * 86400e3);

  // the ticket shows the part that most needs attention
  assert.equal(ticketStage(s.tickets.D1, [s.parts.pid_dddd01, s.parts.pid_dddd02], now, { sp: "Arjun" }).label, "Pending with Arjun (1 of 2 parts)");
  ok(s, cmd("spares", "part.in_stock", { pid: "pid_dddd02" }, 13));
  agree(s, "pid_dddd01" ); ok(s, cmd("spares", "part.dispatch", { pid: "pid_dddd01" }, 14));
  assert.equal(stage("pid_dddd01").label, "Dispatched · confirm when received");
  ok(s, cmd("service", "part.received", { pid: "pid_dddd01" }, 15));
  assert.equal(stage("pid_dddd01").label, "Received · to be fitted");
  ok(s, cmd("service", "part.fitted", { pid: "pid_dddd01" }, 16));
  assert.equal(stage("pid_dddd01").label, "Fitted · machine running");
  assert.equal(ticketStage(s.tickets.D1, [s.parts.pid_dddd01, s.parts.pid_dddd02], now, { sp: "Arjun" }).label, "Arjun has replied · In stock (1 of 2 parts)");
  agree(s, "pid_dddd02" ); ok(s, cmd("spares", "part.dispatch", { pid: "pid_dddd02" }, 17));
  ok(s, cmd("service", "part.fitted", { pid: "pid_dddd02" }, 17));
  assert.equal(ticketStage(s.tickets.D1, [s.parts.pid_dddd01, s.parts.pid_dddd02], now, {}).label, "Ready to close");
  // a replacement cannot be scheduled while the wrong part is still out
  ok(s, cmd("service", "part.wrong", { pid: "pid_dddd01", reason: "bad", replacement: { pid: "pid_dddd03", name: "Shaft 2", number: "S2", qty: 1 } }, 18));
  ok(s, cmd("spares", "part.in_stock", { pid: "pid_dddd03" }, 19));
  no(s, cmd("spares", "part.dispatch_date", { pid: "pid_dddd03", date: t0 + 5 * 86400e3 }, 20), /must be returned/);
  ok(s, cmd("service", "part.return_sent", { pid: "pid_dddd01" }, 21));
  ok(s, cmd("spares", "part.return_confirmed", { pid: "pid_dddd01" }, 22));
  agree(s, "pid_dddd03"); ok(s, cmd("spares", "part.dispatch_date", { pid: "pid_dddd03", date: t0 + 5 * 86400e3 }, 23));
  console.log("dispatch request + date + stages ok");
}
// --- the supplier claim: agrees or disagrees, with and without stock ---
{
  const s = emptyState();
  ok(s, cmd("service", "ticket.request", { ticketId: "S1", parts: [{ pid: "pid_ssss01", name: "Shaft" }, { pid: "pid_ssss02", name: "Bolt" }, { pid: "pid_ssss03", name: "Cam" }, { pid: "pid_ssss04", name: "Pin" }] }, 0));
  const X = (pid) => s.parts[pid], stage = (pid, o) => partStage(X(pid), t0 + 3600e3, Object.assign({ sp: "Arjun" }, o));
  ok(s, cmd("spares", "part.in_stock", { pid: "pid_ssss01" }, 5)); ok(s, cmd("spares", "part.in_stock", { pid: "pid_ssss02" }, 5));
  ok(s, cmd("spares", "part.not_in_stock", { pid: "pid_ssss03" }, 6)); ok(s, cmd("spares", "part.not_in_stock", { pid: "pid_ssss04" }, 6));

  // nothing leaves, and nothing is bought, before the supplier answers
  assert.equal(stage("pid_ssss01", { viewer: "spares" }).label, "Ready to dispatch");
  assert.equal(stage("pid_ssss03", { viewer: "spares" }).label, "Waiting for the part");
  // (changed: a part from own stock or bought locally has no supplier, so dispatch no longer waits for a supplier's answer; only a "customer pays" claim waits for the price to be accepted)
  assert.equal(validate(s, cmd("spares", "part.dispatch", { pid: "pid_ssss01" }, 7)), "", "no supplier answer is needed to dispatch");
  assert.equal(validate(s, cmd("spares", "part.dispatch_date", { pid: "pid_ssss01", date: t0 + 86400e3 }, 7)), "");
  no(s, cmd("spares", "part.order", { pid: "pid_ssss03", supplier: "X", source: "local", po: "PO-1" }, 7), /supplier's answer first/);
  no(s, cmd("service", "part.sanswer", { pid: "pid_ssss01", answer: "agree", supplier: "Acme" }, 7), /Only Spares/);
  no(s, cmd("spares", "part.sanswer", { pid: "pid_ssss01", answer: "maybe", supplier: "Acme" }, 7), /agrees or disagrees/);
  assert.equal(validate(s, cmd("spares", "part.sanswer", { pid: "pid_ssss01", answer: "agree" }, 7)), "", "a supplier name is optional");

  // SCENARIO 1: supplier agrees + in stock -> we send it from stock -> the supplier owes us -> it arrives
  ok(s, cmd("spares", "part.sanswer", { pid: "pid_ssss01", answer: "agree", supplier: "Acme", ref: "R-1" }, 8));
  assert.equal(X("pid_ssss01").sup.state, "agreed");
  no(s, cmd("spares", "part.sanswer", { pid: "pid_ssss01", answer: "reject", supplier: "Acme" }, 9), /already answered/);
  ok(s, cmd("spares", "part.dispatch", { pid: "pid_ssss01" }, 9));
  assert.equal(X("pid_ssss01").status, "dispatched");
  assert.equal(X("pid_ssss01").sup.state, "agreed", "sent from stock: the supplier still owes us a part");
  ok(s, cmd("spares", "part.sreceive", { pid: "pid_ssss01", note: "Courier 77" }, 10));
  assert.equal(X("pid_ssss01").sup.state, "received");
  assert.equal(X("pid_ssss01").status, "dispatched", "our stock is replaced; the part already went to the customer");
  no(s, cmd("spares", "part.sreceive", { pid: "pid_ssss01" }, 11), /has not agreed/);

  // SCENARIO 2: supplier agrees + not in stock -> we wait -> it arrives -> we send it
  ok(s, cmd("spares", "part.sanswer", { pid: "pid_ssss03", answer: "agree", supplier: "Acme", ref: "R-3" }, 9));
  assert.equal(stage("pid_ssss03", { viewer: "spares" }).label, "Supplier agrees: waiting for the part");
  assert.equal(X("pid_ssss03").status, "not_in_stock", "stays open in the Claim master too");
  no(s, cmd("spares", "part.order", { pid: "pid_ssss03", supplier: "X", source: "local", po: "PO-1" }, 10), /disagree/);
  ok(s, cmd("spares", "part.sreceive", { pid: "pid_ssss03" }, 11));
  assert.equal(X("pid_ssss03").status, "in_stock", "the supplier's part is now our stock");
  ok(s, cmd("spares", "part.dispatch", { pid: "pid_ssss03" }, 12));

  // SCENARIO 3: supplier disagrees + in stock -> quote -> the customer accepts -> we send it
  ok(s, cmd("spares", "part.sanswer", { pid: "pid_ssss02", answer: "reject", supplier: "Acme" }, 9));
  assert.equal(stage("pid_ssss02", { viewer: "spares" }).label, "Send the price");
  no(s, cmd("spares", "part.dispatch", { pid: "pid_ssss02" }, 10), /not accepted the price/);
  no(s, cmd("service", "part.quote", { pid: "pid_ssss02", amount: 1500 }, 10), /Only Spares/);
  no(s, cmd("spares", "part.quote", { pid: "pid_ssss02" }, 10), /Enter the price/);
  no(s, cmd("service", "part.quote_reply", { pid: "pid_ssss02", accept: true }, 10), /no quote to answer/);
  ok(s, cmd("spares", "part.quote", { pid: "pid_ssss02", amount: 1500, note: "incl. freight" }, 11));
  assert.equal(stage("pid_ssss02").label, "Quote ₹1,500 · your answer needed");
  assert.equal(stage("pid_ssss02", { viewer: "spares" }).label, "Quote ₹1,500 · waiting for the customer");
  no(s, cmd("spares", "part.dispatch", { pid: "pid_ssss02" }, 12), /not accepted the price/);
  no(s, cmd("spares", "part.quote_reply", { pid: "pid_ssss02", accept: true }, 12), /Only Claims/);
  no(s, cmd("service", "part.quote_reply", { pid: "pid_ssss02" }, 12), /accepts or declines/);
  ok(s, cmd("service", "part.quote_reply", { pid: "pid_ssss02", accept: true, note: "ok" }, 13));
  assert.equal(X("pid_ssss02").quote.state, "accepted");
  no(s, cmd("service", "part.quote_reply", { pid: "pid_ssss02", accept: true }, 14), /no quote to answer/);
  ok(s, cmd("spares", "part.dispatch", { pid: "pid_ssss02" }, 14));

  // SCENARIO 4: supplier disagrees + no stock -> quote -> accepted -> buy (local or supplier, with a PO) -> arrives -> we send it
  ok(s, cmd("spares", "part.sanswer", { pid: "pid_ssss04", answer: "reject", supplier: "Acme" }, 9));
  no(s, cmd("spares", "part.order", { pid: "pid_ssss04", supplier: "Local Mart", source: "local", po: "PO-55" }, 10), /accept the quote/);
  ok(s, cmd("spares", "part.quote", { pid: "pid_ssss04", amount: 900 }, 11));
  ok(s, cmd("service", "part.quote_reply", { pid: "pid_ssss04", accept: true }, 12));
  assert.equal(stage("pid_ssss04", { viewer: "spares" }).label, "Customer accepted: get the part, then tap I have the part");
  no(s, cmd("spares", "part.order", { pid: "pid_ssss04", supplier: "", source: "local", po: "PO-55" }, 13), /buying from/);
  no(s, cmd("spares", "part.order", { pid: "pid_ssss04", supplier: "Local Mart", po: "PO-55" }, 13), /local market or supplier/);
  no(s, cmd("spares", "part.order", { pid: "pid_ssss04", supplier: "Local Mart", source: "market", po: "PO-55" }, 13), /local market or supplier/);
  no(s, cmd("spares", "part.order", { pid: "pid_ssss04", supplier: "Local Mart", source: "local" }, 13), /PO number/);
  ok(s, cmd("spares", "part.order", { pid: "pid_ssss04", supplier: "Local Mart", source: "supplier", po: "PO-55", price: "900", eta: t0 + 3 * 86400e3 }, 14));
  assert.equal(X("pid_ssss04").status, "on_order");
  assert.equal(X("pid_ssss04").order.source, "supplier");
  assert.equal(X("pid_ssss04").order.po, "PO-55");
  ok(s, cmd("spares", "part.arrived", { pid: "pid_ssss04" }, 15));
  ok(s, cmd("spares", "part.dispatch", { pid: "pid_ssss04" }, 16));

  // the customer says no: the request ends and, with nothing else open, the ticket closes as cancelled
  ok(s, cmd("service", "ticket.request", { ticketId: "S2", parts: [{ pid: "pid_ssss05", name: "Hub" }] }, 20));
  ok(s, cmd("spares", "part.not_in_stock", { pid: "pid_ssss05" }, 21));
  ok(s, cmd("spares", "part.sanswer", { pid: "pid_ssss05", answer: "reject", supplier: "Acme" }, 22));
  ok(s, cmd("spares", "part.quote", { pid: "pid_ssss05", amount: 5000 }, 23));
  ok(s, cmd("service", "part.quote_reply", { pid: "pid_ssss05", accept: false, note: "too dear" }, 24));
  assert.equal(X("pid_ssss05").status, "cancelled");
  assert.ok(s.tickets.S2.closedAt && s.tickets.S2.cancelled, "ticket closes as cancelled");

  // a replacement needs no supplier claim of its own
  ok(s, cmd("service", "part.received", { pid: "pid_ssss01" }, 30));
  ok(s, cmd("service", "part.wrong", { pid: "pid_ssss01", reason: "bad", replacement: { pid: "pid_ssss06", name: "Shaft 2", number: "S2", qty: 1 } }, 31));
  no(s, cmd("spares", "part.sanswer", { pid: "pid_ssss06", answer: "agree", supplier: "Acme" }, 32), /replacement/);
  ok(s, cmd("spares", "part.in_stock", { pid: "pid_ssss06" }, 32));
  assert.equal(supGate(X("pid_ssss06")), "");
  ok(s, cmd("service", "part.return_sent", { pid: "pid_ssss01" }, 33));
  ok(s, cmd("spares", "part.return_confirmed", { pid: "pid_ssss01" }, 34));
  ok(s, cmd("spares", "part.dispatch", { pid: "pid_ssss06" }, 35));
  assert.ok(s.log.some((e) => /Acme disagreed to cover Pin/.test(e.text)));
  assert.ok(s.log.some((e) => /Spares sent a quote for Pin: ₹900/.test(e.text)));
  console.log("supplier claim: agrees / disagrees, stock / no stock ok");
}
// --- the wrong-part cycle: dispatched, wrong, replacement, sourcing, ordered, returned, sent again ---
{
  const s = emptyState();
  ok(s, cmd("service", "ticket.request", { ticketId: "W1", machine: { model: "DY R9" }, parts: [{ pid: "pid_wwww01", name: "Needle", number: "NB-1", img: ["i_orig01", "i_orig02"] }] }, 0));
  ok(s, cmd("spares", "part.in_stock", { pid: "pid_wwww01" }, 5));
  agree(s, "pid_wwww01", 6);
  ok(s, cmd("spares", "part.dispatch", { pid: "pid_wwww01" }, 7));
  ok(s, cmd("service", "part.received", { pid: "pid_wwww01" }, 8));
  ok(s, cmd("service", "part.wrong", { pid: "pid_wwww01", reason: "needle number is wrong", replacement: { pid: "pid_wwww02", name: "Needle", number: "NB-1R", qty: 1 } }, 9));
  const rep = s.parts.pid_wwww02;
  assert.equal(rep.replacesPartId, "pid_wwww01");
  assert.deepEqual(rep.images, ["i_orig01", "i_orig02"], "Spares sees the original photos on the replacement");
  assert.ok(rep.confirmedAt, "confirmed from the start: claims already said what is wrong");
  assert.equal(rep.thread.length, 1);
  assert.match(rep.thread[0].text, /needle number is wrong/);
  no(s, cmd("spares", "part.confirm", { pid: "pid_wwww02" }, 10), /Already confirmed/);
  // Arjun is at fault: no quote and no supplier claim for the replacement
  ok(s, cmd("spares", "part.not_in_stock", { pid: "pid_wwww02" }, 10));
  ok(s, cmd("spares", "part.supplier", { pid: "pid_wwww02", supplier: "Acme", via: "rakesh@acme.com", price: "450" }, 11));
  assert.equal(s.parts.pid_wwww02.suppliers.length, 1, "the contact is kept on the part");
  assert.equal(supplierContact(s, "Acme"), "rakesh@acme.com");
  ok(s, cmd("spares", "part.order", { pid: "pid_wwww02", supplier: "Acme", source: "supplier", po: "PO-9", eta: t0 + 3 * 86400e3 }, 12));
  ok(s, cmd("spares", "part.arrived", { pid: "pid_wwww02" }, 13));
  no(s, cmd("spares", "part.dispatch", { pid: "pid_wwww02" }, 14), /must be returned/);
  ok(s, cmd("service", "part.return_sent", { pid: "pid_wwww01" }, 15));
  ok(s, cmd("spares", "part.return_confirmed", { pid: "pid_wwww01" }, 16));
  ok(s, cmd("spares", "part.dispatch", { pid: "pid_wwww02" }, 17));
  ok(s, cmd("service", "part.received", { pid: "pid_wwww02" }, 18));
  ok(s, cmd("service", "part.fitted", { pid: "pid_wwww02" }, 19));
  assert.equal(ticketStage(s.tickets.W1, [s.parts.pid_wwww01, s.parts.pid_wwww02], t0, {}).label, "Ready to close");
  // a part we simply find in stock can be marked in stock from "not in stock"
  ok(s, cmd("service", "ticket.request", { ticketId: "W2", parts: [{ pid: "pid_wwww03", name: "Cam" }] }, 20));
  ok(s, cmd("spares", "part.not_in_stock", { pid: "pid_wwww03" }, 21));
  ok(s, cmd("spares", "part.arrived", { pid: "pid_wwww03" }, 22));
  assert.equal(s.parts.pid_wwww03.status, "in_stock");

  // supplier memory: the same machine or part from another branch points to the same supplier
  const m = emptyState();
  ok(m, cmd("service", "ticket.request", { ticketId: "M1", machine: { model: "DY R9" }, parts: [{ pid: "pid_mmmm01", name: "Needle", number: "NB-1" }, { pid: "pid_mmmm02", name: "Belt", number: "BL-5" }] }, 0, true, "bangalore"));
  ok(m, cmd("spares", "part.in_stock", { pid: "pid_mmmm01" }, 1)); ok(m, cmd("spares", "part.not_in_stock", { pid: "pid_mmmm02" }, 1));
  assert.equal(usualSupplier(m, m.parts.pid_mmmm01), null, "nothing learned yet");
  ok(m, cmd("spares", "part.supplier", { pid: "pid_mmmm02", supplier: "Acme", via: "old@acme.com" }, 2));
  assert.equal(supplierContact(m, "Acme"), "old@acme.com");
  ok(m, cmd("spares", "part.sanswer", { pid: "pid_mmmm01", answer: "agree", supplier: "Acme", ref: "R1" }, 3));
  ok(m, cmd("service", "ticket.request", { ticketId: "M2", machine: { model: "dy r9" }, parts: [{ pid: "pid_mmmm03", name: "Gear", number: "GR-1" }, { pid: "pid_mmmm04", name: "Needle", number: "nb-1" }] }, 5, true, "delhi"));
  const bySameMachine = usualSupplier(m, m.parts.pid_mmmm03), bySamePart = usualSupplier(m, m.parts.pid_mmmm04);
  assert.equal(bySameMachine.name, "Acme");
  assert.match(bySameMachine.why, /same machine/, "a different part on the same machine model");
  assert.match(bySamePart.why, /same part/, "same part number wins, whatever the letter case");
  assert.equal(usualSupplier(m, m.parts.pid_mmmm01), null, "a part is not compared with itself");
  // the most recent answer wins, and an unrelated machine learns nothing
  ok(m, cmd("spares", "part.sanswer", { pid: "pid_mmmm02", answer: "reject", supplier: "Beta Corp" }, 6));
  assert.equal(usualSupplier(m, m.parts.pid_mmmm03).name, "Beta Corp");
  ok(m, cmd("service", "ticket.request", { ticketId: "M3", machine: { model: "XY 100" }, parts: [{ pid: "pid_mmmm05", name: "Cog", number: "CG-1" }] }, 7, true, "chennai"));
  assert.equal(usualSupplier(m, m.parts.pid_mmmm05), null);
  assert.deepEqual(usualList(m).map((x) => [x.model, x.supplier, x.claims]), [["DY R9", "Beta Corp", 2]]);
  // claims never see names, so they learn nothing
  const c = emptyState();
  ok(c, cmd("service", "ticket.request", { ticketId: "C1", machine: { model: "DY R9" }, parts: [{ pid: "pid_cccc01", name: "Pin", number: "PN-1" }, { pid: "pid_cccc02", name: "Pin", number: "PN-2" }] }, 0));
  ok(c, redactFor(cmd("spares", "part.sanswer", { pid: "pid_cccc01", answer: "agree", supplier: "Acme" }, 1), "service"));
  assert.equal(usualSupplier(c, c.parts.pid_cccc02), null);
  console.log("wrong-part cycle + supplier memory ok");
}
// --- one chat per ticket, between Spares and that branch ---
{
  const s = emptyState();
  ok(s, cmd("service", "ticket.request", { ticketId: "CH1", parts: [{ pid: "pid_chat01", name: "Pin" }] }, 0));
  ok(s, cmd("service", "ticket.request", { ticketId: "CH2", parts: [{ pid: "pid_chat02", name: "Cog" }] }, 1));
  ok(s, cmd("service", "ticket.msg", { ticketId: "CH1", text: "Is the part number right?" }, 2));
  ok(s, cmd("spares", "ticket.msg", { ticketId: "ch1", text: "Yes, checking stock now." }, 3)); // ticket id is matched like everywhere else
  ok(s, cmd("service", "ticket.msg", { ticketId: "CH1", text: "Thanks" }, 4));
  ok(s, cmd("spares", "ticket.msg", { ticketId: "CH2", text: "Other ticket" }, 5));
  assert.deepEqual(s.tickets.CH1.chat.map((m) => m.role + ":" + m.text), ["service:Is the part number right?", "spares:Yes, checking stock now.", "service:Thanks"], "in order, one thread per ticket");
  assert.equal(s.tickets.CH2.chat.length, 1, "another ticket has its own chat");
  assert.equal(s.tickets.CH1.chat[0].by, "hamid");
  // who may write
  no(s, cmd("manager", "ticket.msg", { ticketId: "CH1", text: "hi" }, 6), /Only Claims or Spares/);
  no(s, cmd("service", "ticket.msg", { ticketId: "CH1", text: "   " }, 6), /Write a message/);
  no(s, cmd("service", "ticket.msg", { ticketId: "CH1" }, 6), /Write a message/);
  no(s, cmd("service", "ticket.msg", { ticketId: "NOPE", text: "hi" }, 6), /Ticket not found/);
  // a branch only talks inside its own branch; Spares can talk on any
  no(s, cmd("service", "ticket.msg", { ticketId: "CH1", text: "hi" }, 6, true, "delhi"), /Bangalore branch/);
  ok(s, cmd("spares", "ticket.msg", { ticketId: "CH1", text: "from spares" }, 7));
  assert.equal(branchOf(s, { p: { ticketId: "CH1" } }), "bangalore", "the message is stored under the ticket's branch, so other branches never receive it");
  // short messages only
  ok(s, cmd("service", "ticket.msg", { ticketId: "CH2", text: "x".repeat(900) }, 8));
  assert.equal(s.tickets.CH2.chat[1].text.length, 500);
  // chat changes nothing else about the ticket
  assert.equal(s.parts.pid_chat01.status, "requested");
  assert.equal(s.tickets.CH1.closedAt, null);
  // both sides are alerted
  assert.deepEqual(alertRoles("ticket.msg").sort(), ["service", "spares"]);
  // an unsent message (no server time yet) still shows, as pending
  const p = emptyState();
  ok(p, cmd("service", "ticket.request", { ticketId: "CH3", parts: [{ pid: "pid_chat03", name: "Nut" }] }, 0));
  ok(p, cmd("service", "ticket.msg", { ticketId: "CH3", text: "offline" }, 1, false));
  assert.equal(p.tickets.CH3.chat[0].sat, null);
  // photos in the chat: with or without text, up to 3, valid ids only; text-only messages are unchanged
  ok(s, cmd("service", "ticket.msg", { ticketId: "CH1", text: "see this", img: ["img_chat01"] }, 9));
  ok(s, cmd("spares", "ticket.msg", { ticketId: "CH1", img: ["img_chat02", "img_chat03"] }, 10));
  const ch = s.tickets.CH1.chat;
  assert.deepEqual(ch[ch.length - 2].img, ["img_chat01"]); assert.equal(ch[ch.length - 1].text, ""); assert.equal(ch[ch.length - 1].img.length, 2);
  assert.deepEqual(ch[0].img, []);
  no(s, cmd("service", "ticket.msg", { ticketId: "CH1", img: [] }, 11), /Write a message or attach a photo/);
  no(s, cmd("service", "ticket.msg", { ticketId: "CH1", text: "x", img: ["a", "b", "c", "d"] }, 11), /Invalid photo/);
  no(s, cmd("service", "ticket.msg", { ticketId: "CH1", text: "x", img: ["bad id!"] }, 11), /Invalid photo/);
  no(s, cmd("manager", "ticket.msg", { ticketId: "CH1", img: ["img_chat01"] }, 11), /Only Claims or Spares/);
  console.log("chat ok");
}
// --- the branch can answer Spares in any case, not only an open question ---
{
  const s = emptyState();
  ok(s, cmd("service", "ticket.request", { ticketId: "RP1", parts: [{ pid: "pid_rply01", name: "Pin" }, { pid: "pid_rply02", name: "Cog" }] }, 0));
  no(s, cmd("service", "part.reply", { pid: "pid_rply01", text: "hello" }, 1), /has not written to you/); // Spares has said nothing yet
  // Spares only CONFIRMS (no question): the branch can still answer
  ok(s, cmd("spares", "part.confirm", { pid: "pid_rply01", note: "photo matches" }, 2));
  ok(s, cmd("service", "part.reply", { pid: "pid_rply01", text: "Yes, but please check the colour" }, 3));
  assert.equal(s.parts.pid_rply01.thread.length, 2);
  assert.ok(s.log.some((e) => /Claims replied about Pin: Yes, but please check the colour/.test(e.text)));
  // an open question is still cleared by the reply, and the stage says so
  ok(s, cmd("spares", "part.query", { pid: "pid_rply02", text: "Left or right?" }, 4));
  assert.equal(partStage(s.parts.pid_rply02, t0, { sp: "Arjun" }).label, "Arjun asked a question");
  ok(s, cmd("service", "part.reply", { pid: "pid_rply02", text: "Left" }, 5));
  assert.notEqual(partStage(s.parts.pid_rply02, t0, {}).kind, "asked");
  // after the part has been dispatched and received, the branch can still talk to Spares about it (next to Wrong part)
  ok(s, cmd("spares", "part.in_stock", { pid: "pid_rply01" }, 6));
  agree(s, "pid_rply01", 7);
  ok(s, cmd("spares", "part.dispatch", { pid: "pid_rply01" }, 8));
  ok(s, cmd("service", "part.received", { pid: "pid_rply01" }, 9));
  ok(s, cmd("service", "part.reply", { pid: "pid_rply01", text: "It arrived, one bolt is missing" }, 10));
  ok(s, cmd("service", "part.fitted", { pid: "pid_rply01" }, 11));
  ok(s, cmd("service", "part.reply", { pid: "pid_rply01", text: "Fitted, thanks" }, 12));
  assert.equal(s.parts.pid_rply01.thread.length, 4);
  // photo-only reply works; an empty one does not; Spares cannot reply as the branch
  ok(s, cmd("service", "part.reply", { pid: "pid_rply01", img: ["img_rply01"] }, 13));
  no(s, cmd("service", "part.reply", { pid: "pid_rply01" }, 14), /reply or attach/);
  no(s, cmd("spares", "part.reply", { pid: "pid_rply01", text: "x" }, 14), /Only Claims/);
  // a cancelled part is closed to replies
  ok(s, cmd("spares", "part.query", { pid: "pid_rply02", text: "Sure?" }, 15));
  ok(s, cmd("service", "part.cancel", { pid: "pid_rply02" }, 16));
  no(s, cmd("service", "part.reply", { pid: "pid_rply02", text: "no" }, 17), /Not possible/);
  console.log("replies in any case ok");
}
// --- Benky / Juita: the branch handles it, Spares only watches ---
{
  const s = emptyState();
  ok(s, cmd("service", "ticket.request", { ticketId: "BJ1", machine: { brand: "benky", model: "Z-9" }, parts: [{ pid: "pid_own001", name: "Belt", number: "B-1" }] }, 0));
  ok(s, cmd("service", "ticket.request", { ticketId: "BJ2", machine: { model: "Juita X2" }, parts: [{ pid: "pid_own002", name: "Cam", number: "C-1" }] }, 1));
  ok(s, cmd("service", "ticket.request", { ticketId: "REG1", parts: [{ pid: "pid_reg001", name: "Gear", number: "G-1" }] }, 2));
  assert.equal(s.parts.pid_own001.own, true); assert.equal(s.parts.pid_own002.own, true); assert.equal(s.parts.pid_reg001.own, false);
  assert.equal(s.parts.pid_own001.dueAt, null); assert.ok(s.parts.pid_reg001.dueAt);
  // Spares cannot take part
  for (const [type, p] of [["part.in_stock", {}], ["part.query", { text: "x" }], ["part.confirm", {}], ["part.not_in_stock", {}]]) no(s, cmd("spares", type, Object.assign({ pid: "pid_own001" }, p), 5), /handled by the branch/);
  no(s, cmd("spares", "ticket.msg", { ticketId: "BJ1", text: "hi" }, 5), /handled by the branch/);
  // everything else stays with Spares
  ok(s, cmd("spares", "part.in_stock", { pid: "pid_reg001" }, 5));
  ok(s, cmd("service", "ticket.msg", { ticketId: "REG1", text: "hi" }, 5));
  assert.equal(ownCmd(s, { p: { pid: "pid_own001" } }), true); assert.equal(ownCmd(s, { p: { pid: "pid_reg001" } }), false); assert.equal(ownCmd(s, { p: { ticketId: "BJ2" } }), true);
  // the branch goes straight from requested to fitted and closes it, no dispatch
  assert.equal(partStage(s.parts.pid_own001, t0, {}).kind, "own");
  ok(s, cmd("service", "part.received", { pid: "pid_own001" }, 6));
  no(s, cmd("service", "part.wrong", { pid: "pid_own001", reason: "x" }, 7), /handled by the branch/);
  ok(s, cmd("service", "part.fitted", { pid: "pid_own001" }, 8));
  ok(s, cmd("service", "ticket.close", { ticketId: "BJ1" }, 9));
  ok(s, cmd("service", "part.fitted", { pid: "pid_own002" }, 9));
  // a normal part cannot skip dispatch
  no(s, cmd("service", "part.fitted", { pid: "pid_reg001" }, 9), /Not possible/);
  // not counted in the 24 h score
  assert.equal(slaStats(s, t0 + 3600e3, 30).judged, 1);
  console.log("benky/juita ok");
}
// --- In progress: Spares says "I am on it"; nothing else changes ---
{
  const s = emptyState();
  ok(s, cmd("service", "ticket.request", { ticketId: "IP1", parts: [{ pid: "pid_ip0001", name: "Belt", number: "B-1" }] }, 0));
  const due = s.parts.pid_ip0001.dueAt;
  assert.equal(partStage(s.parts.pid_ip0001, t0, { sp: "Arjun" }).label, "Pending with Arjun");
  no(s, cmd("service", "part.in_progress", { pid: "pid_ip0001" }, 1), /Only Spares/);
  ok(s, cmd("spares", "part.in_progress", { pid: "pid_ip0001" }, 2));
  const x = s.parts.pid_ip0001;
  assert.equal(x.status, "requested"); assert.equal(x.dueAt, due); assert.equal(x.respondedAt, null);
  assert.equal(partStage(x, t0, { sp: "Arjun" }).label, "In progress · acknowledged by Arjun");
  assert.equal(partStage(x, t0, { viewer: "spares" }).label, "In progress · answer when ready");
  no(s, cmd("spares", "part.in_progress", { pid: "pid_ip0001" }, 3), /Already/);
  // even 3 days later (past the 24 h) the branch reads "In progress", not "overdue"; Arjun himself still sees that he is overdue
  const late = t0 + 72 * 3600e3;
  assert.equal(partStage(x, late, { sp: "Arjun" }).label, "In progress · acknowledged by Arjun");
  assert.equal(partStage(x, late, { viewer: "spares" }).label, "Your response is overdue");
  assert.deepEqual(alertRoles("part.in_progress"), ["service"]);
  // the normal answer still works afterwards, and the clock counts as answered
  ok(s, cmd("spares", "part.in_stock", { pid: "pid_ip0001" }, 4));
  assert.equal(s.parts.pid_ip0001.status, "in_stock"); assert.ok(s.parts.pid_ip0001.respondedAt);
  no(s, cmd("spares", "part.in_progress", { pid: "pid_ip0001" }, 5), /Not possible/);
  // not for Benky/Juita (the branch handles those)
  ok(s, cmd("service", "ticket.request", { ticketId: "IP2", machine: { brand: "benky" }, parts: [{ pid: "pid_ip0002", name: "Cam", number: "C-1" }] }, 6));
  no(s, cmd("spares", "part.in_progress", { pid: "pid_ip0002" }, 7), /handled by the branch/);
  console.log("in progress ok");
}
console.log("ALL PASSED");
