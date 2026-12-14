// Safety check to run on a fresh database backup BEFORE deploying a version that writes one-time system events (the Benky/Juita switch and the
// 24 hour clock restart). It never touches the live system: it reads the backup file only, replays every claim, then replays them again with the
// one-time events added, and proves that nothing is lost or skipped. It lists exactly which claims are affected.
//
//   npx wrangler d1 export parts-desk --remote --output=../backups/before-deploy.sql
//   node tools/check-backup.mjs ../backups/before-deploy.sql
//
// Needs Node 22 or newer (it uses the built-in sqlite).
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import { fold, SYSTEM, SLA_MS, isOverdue } from "../public/core.js";

const file = process.argv[2];
if (!file || !fs.existsSync(file)) { console.error("Usage: node tools/check-backup.mjs <backup.sql>"); process.exit(2); }
const fail = (m) => { console.error("\nFAILED: " + m); process.exit(1); };

const db = new DatabaseSync(":memory:");
try { db.exec(fs.readFileSync(file, "utf8")); } catch (e) { fail("could not read the backup: " + e.message); }
const rows = db.prepare("SELECT * FROM events ORDER BY seq").all();
const cmds = rows.map((r) => ({ seq: r.seq, id: r.id, type: r.type, by: r.actor, role: r.role, at: r.at, sat: r.sat, branch: r.branch || null, p: JSON.parse(r.payload) }));
const releaseDone = cmds.some((c) => c.type === "sys.benky_release"), renewDone = cmds.some((c) => c.type === "sys.renew_clock");
const users = db.prepare("SELECT count(*) AS n FROM users").get().n, images = db.prepare("SELECT count(*) AS n FROM images").get().n;

const a = fold(cmds);                                   // the history as it stands
const now = Date.now();
const sys = (id, type) => ({ id, type, p: {}, by: SYSTEM, role: "spares", at: now, sat: now, branch: "*" });
const add = [].concat(releaseDone ? [] : [sys("sys-benky-release-1", "sys.benky_release")], renewDone ? [] : [sys("sys-renew-clock-1", "sys.renew_clock")]);
const b = add.length ? fold(cmds.concat(add)) : a;      // the history with the one-time events

const parts0 = Object.values(a.state.parts), parts1 = b.state.parts, by = (list, f) => list.reduce((m, x) => { const k = f(x); m[k] = (m[k] || 0) + 1; return m; }, {});
console.log("Backup: " + file);
console.log("  events " + cmds.length + " · tickets " + Object.keys(a.state.tickets).length + " (closed " + Object.values(a.state.tickets).filter((t) => t.closedAt).length + ") · parts " + parts0.length + " · people " + users + " · photos " + images);
console.log("  parts by status: " + JSON.stringify(by(parts0, (p) => p.status)));
console.log("  events the rules skip when replaying: " + a.bad.length + (a.bad.length ? "  <-- " + JSON.stringify(by(a.bad, (x) => (cmds.find((c) => c.id === x.id) || {}).type)) : ""));
if (!add.length) { console.log("\nBoth one-time events are already recorded in this backup. Nothing to add."); process.exit(0); }

const own = parts0.filter((p) => p.own), waitingOwn = releaseDone ? [] : own.filter((p) => p.status === "requested");
const waiting = parts0.filter((p) => !p.own && p.status === "requested"), overdue = waiting.filter((p) => isOverdue(p, now));
if (!releaseDone) {
  console.log("\nBenky/Juita parts today: " + own.length + " " + JSON.stringify(by(own, (p) => p.status)));
  console.log("The switch will move " + waitingOwn.length + " waiting part(s) to Arjun as ordinary claims:");
  for (const p of waitingOwn) { const t = a.state.tickets[p.ticketId]; console.log("  - ticket " + p.ticketId + " · " + (t && t.branch) + " · " + p.name + (p.number ? " (" + p.number + ")" : "") + " x" + p.qty); }
}
if (!renewDone) console.log("\nThe clock restart gives " + (waiting.length + waitingOwn.length) + " waiting claim part(s) a fresh 24 hours (" + overdue.length + " of them are overdue right now). Parts Arjun has already answered are not touched.");

// ---- the proof ----
if (b.bad.length !== a.bad.length) fail("the one-time events would make " + (b.bad.length - a.bad.length) + " extra event(s) get skipped on replay");
for (const id of Object.keys(a.state.tickets)) {
  if (!b.state.tickets[id]) fail("ticket " + id + " would disappear");
  if (JSON.stringify(b.state.tickets[id]) !== JSON.stringify(a.state.tickets[id])) fail("ticket " + id + " would change");
}
const wasOwnWaiting = new Set(waitingOwn.map((p) => p.id)), wasWaiting = new Set(waiting.map((p) => p.id));
for (const p0 of parts0) {
  const p1 = parts1[p0.id];
  if (!p1) fail("part " + p0.id + " would disappear");
  if (p1.status !== p0.status) fail("part " + p0.id + " would change status");
  const diff = Object.keys(p1).filter((k) => JSON.stringify(p1[k]) !== JSON.stringify(p0[k]));
  if (wasOwnWaiting.has(p0.id)) {
    if (p1.own !== false) fail("part " + p0.id + " would not become an ordinary claim");
    if (!renewDone ? p1.dueAt !== now + SLA_MS : false) fail("part " + p0.id + " would not get a fresh 24 h clock");
    const bad = diff.filter((k) => !["own", "dueAt", "sentAt", "updatedAt", "pending"].includes(k)); if (bad.length) fail("part " + p0.id + " would change more than its flag and clock: " + bad.join(", "));
  } else if (!renewDone && wasWaiting.has(p0.id)) {
    if (p1.dueAt !== now + SLA_MS) fail("part " + p0.id + " would not get a fresh 24 h clock");
    const bad = diff.filter((k) => !["dueAt", "updatedAt", "pending"].includes(k)); if (bad.length) fail("part " + p0.id + " would change more than its clock: " + bad.join(", "));
  } else if (diff.length) fail("part " + p0.id + " would change: " + diff.join(", "));
}
if (JSON.stringify(b.state.log.slice(0, a.state.log.length)) !== JSON.stringify(a.state.log)) fail("the old timeline would change");
console.log("\nOK: every ticket (" + Object.keys(a.state.tickets).length + ") and part (" + parts0.length + ") is still there with the same status; only the claims listed above change (their handling or their 24 h clock, nothing else); the old timeline is intact; no event is skipped. The one-time events only ADD to the log; they never edit or delete an event.");
