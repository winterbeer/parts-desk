// Accounts for Parts Desk: usernames and passwords, sign-in sessions, and the admin tools.
// Passwords are never stored, only salted PBKDF2 hashes. A device holds a random session token
// (sent in the x-key header); the server keeps only its SHA-256, so a database leak reveals no
// usable token. Disabling a person or resetting a password deletes their sessions, which signs
// them out everywhere straight away.

import { LABEL, BRANCH_IDS } from "../public/core.js";

export const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

const ITER = 100000;               // the most Workers allows for PBKDF2
const SESSION_MS = 90 * 86400e3;   // sliding: each day of use extends it. Long, because devices work offline.
const MAX_FAILS = 8, LOCK_MS = 15 * 60e3;
const te = new TextEncoder();

const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const sha = async (s) => b64u(await crypto.subtle.digest("SHA-256", te.encode(s)));
const same = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };

async function derive(pw, salt, iter) {
  const k = await crypto.subtle.importKey("raw", te.encode(pw), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: iter }, k, 256));
}
async function makePass(pw) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return "pbkdf2$" + ITER + "$" + b64u(salt) + "$" + b64u(await derive(pw, salt, ITER));
}
async function checkPass(pw, stored) {
  const [alg, it, s, h] = String(stored).split("$");
  if (alg !== "pbkdf2" || !(+it > 0)) return false;
  return same(b64u(await derive(pw, unb64u(s), +it)), h);
}
// Checked when the username does not exist, so a wrong username takes as long as a wrong password.
const DUMMY = "pbkdf2$" + ITER + "$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

const ALPHA = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no look-alike characters
function tempPassword() {
  let out = "";
  while (out.length < 14) for (const b of crypto.getRandomValues(new Uint8Array(24))) if (b < 216 && out.length < 14) out += ALPHA[b % ALPHA.length];
  return out;
}
function badPassword(pw, id) {
  if (typeof pw !== "string" || pw.length < 10) return "Use at least 10 characters.";
  if (pw.length > 100) return "That password is too long.";
  if (pw.toLowerCase() === id) return "The password cannot be your username.";
  return "";
}

const pub = (u) => ({ id: u.id, name: u.name, role: u.role, branch: u.branch || null, admin: !!u.admin, mustChange: !!u.must_change, dual: !!u.dual });
const SOUTH_SPARES = (b) => (b === "bangalore" ? "bangalore" : null); // a Spares login is the north desk (no branch) or the south desk (Bangalore)
export async function peopleMap(env) {
  const { results } = await env.DB.prepare("SELECT id, name, role, branch, created, active FROM users").all();
  const out = {}; for (const u of results) out[u.id] = { name: u.name, role: u.role, created: u.created, active: !!u.active, branch: u.branch || null }; // created = who was added first (Spares priority)
  return out;
}

/** The signed-in person for this request, or null. */
export async function who(req, env) {
  const token = req.headers.get("x-key") || "";
  if (token.length < 20 || token.length > 100) return null;
  const hash = await sha(token);
  const u = await env.DB.prepare(
    "SELECT s.last, u.id, u.name, u.role, u.branch, u.admin, u.must_change, u.dual FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.hash = ? AND u.active = 1").bind(hash).first();
  if (!u || !LABEL[u.role]) return null;
  const now = Date.now();
  if (now - u.last > SESSION_MS) { await env.DB.prepare("DELETE FROM sessions WHERE hash = ?").bind(hash).run(); return null; }
  if (now - u.last > 3600e3) await env.DB.prepare("UPDATE sessions SET last = ? WHERE hash = ?").bind(now, hash).run();
  const me = Object.assign(pub(u), { hash });
  if (u.dual && u.role === "service" && req.headers.get("x-mode") === "answer") { me.role = "spares"; me.mode = "answer"; } else if (u.dual && u.role === "service") me.mode = "request"; // one login, two desks: the device says which one it is working at
  return me;
}
/** What the device is told about a login. An Image desk login that also raises claims is shown as a Claims login with the Image desk added (Claim master + Image desk, no Order master); the server still knows it is an Image desk login. */
const asClient = (m) => (m.role === "photo" && m.dual ? Object.assign({}, m, { role: "service", photo: true, dual: false }) : m);
export const publicMe = (me) => asClient({ id: me.id, name: me.name, role: me.role, branch: me.branch || null, admin: me.admin, mustChange: me.mustChange, dual: !!me.dual, mode: me.mode || null });

export async function login(req, env) {
  let b; try { b = await req.json(); } catch { return json({ error: "bad request" }, 400); }
  const id = String(b && b.username || "").trim().toLowerCase().slice(0, 40), pw = String(b && b.password || "").slice(0, 200);
  if (!id || !pw) return json({ error: "Enter your username and password." }, 400);
  const u = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(id).first(), now = Date.now();
  if (u && u.locked_until > now) return json({ error: "Too many wrong attempts. Try again in " + Math.ceil((u.locked_until - now) / 60000) + " minutes." }, 429);
  const ok = (await checkPass(pw, u && u.active ? u.pass : DUMMY)) && !!(u && u.active);
  if (!ok) {
    if (u) { const f = u.fails + 1; await env.DB.prepare("UPDATE users SET fails = ?, locked_until = ? WHERE id = ?").bind(f >= MAX_FAILS ? 0 : f, f >= MAX_FAILS ? now + LOCK_MS : 0, id).run(); }
    return json({ error: "Wrong username or password." }, 401);
  }
  const token = b64u(crypto.getRandomValues(new Uint8Array(32)));
  await env.DB.batch([
    env.DB.prepare("UPDATE users SET fails = 0, locked_until = 0 WHERE id = ?").bind(id),
    env.DB.prepare("DELETE FROM sessions WHERE last < ?").bind(now - SESSION_MS),
    env.DB.prepare("INSERT INTO sessions (hash, user_id, created, last) VALUES (?, ?, ?, ?)").bind(await sha(token), id, now, now),
  ]);
  const me = pub(u); if (u.dual && u.role === "service") { me.mode = req.headers.get("x-mode") === "answer" ? "answer" : "request"; if (me.mode === "answer") me.role = "spares"; } // a login on a device that works at the Answer desk signs straight in there
  return json({ token, me: asClient(me), people: await peopleMap(env), now });
}

export async function logout(env, me) {
  await env.DB.prepare("DELETE FROM sessions WHERE hash = ?").bind(me.hash).run();
  return json({ ok: true });
}

export async function changePassword(req, env, me) {
  let b; try { b = await req.json(); } catch { return json({ error: "bad request" }, 400); }
  const u = await env.DB.prepare("SELECT pass FROM users WHERE id = ?").bind(me.id).first();
  if (!u || !(await checkPass(String(b && b.current || ""), u.pass))) return json({ error: "Your current password is not right." }, 400);
  const bad = badPassword(b.next, me.id); if (bad) return json({ error: bad }, 400);
  await env.DB.batch([
    env.DB.prepare("UPDATE users SET pass = ?, must_change = 0 WHERE id = ?").bind(await makePass(b.next), me.id),
    env.DB.prepare("DELETE FROM sessions WHERE user_id = ? AND hash != ?").bind(me.id, me.hash), // other devices must sign in again
  ]);
  return json({ ok: true });
}

/* ---------- admin tools ---------- */
const ID_RE = /^[a-z0-9][a-z0-9._-]{1,29}$/;
const otherAdmins = async (env, id) => (await env.DB.prepare("SELECT count(*) AS n FROM users WHERE admin = 1 AND active = 1 AND id != ?").bind(id).first()).n;

export async function adminList(env) {
  const { results } = await env.DB.prepare(
    `SELECT u.id, u.name, u.role, u.branch, u.admin, u.active, u.created, u.must_change, u.dual,
            (SELECT count(*) FROM sessions s WHERE s.user_id = u.id) AS devices,
            (SELECT max(last) FROM sessions s WHERE s.user_id = u.id) AS last_seen
     FROM users u ORDER BY u.active DESC, u.name`).all();
  return json({ users: results });
}

export async function adminDo(req, env, me) {
  let b; try { b = await req.json(); } catch { return json({ error: "bad request" }, 400); }
  const id = String(b && b.id || "").trim().toLowerCase(), act = b && b.action, now = Date.now();
  const t = id && await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(id).first();
  const kick = (uid) => env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(uid);

  if (act === "create") {
    const name = String(b.name || "").trim().slice(0, 60);
    if (!ID_RE.test(id)) return json({ error: "Username: 2 to 30 letters, numbers, dots, dashes or underscores, lower case." }, 400);
    if (!name) return json({ error: "Enter the person's name." }, 400);
    if (!LABEL[b.role]) return json({ error: "Choose a role." }, 400);
    if ((b.role === "service" || b.role === "photo") && !BRANCH_IDS.includes(b.branch)) return json({ error: "Choose the branch for this user." }, 400);
    if (t) return json({ error: "That username is already taken." }, 400);
    const temp = tempPassword();
    await env.DB.prepare("INSERT INTO users (id, name, role, branch, admin, pass, active, must_change, created) VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?)")
      .bind(id, name, b.role, b.role === "service" || b.role === "photo" ? b.branch : b.role === "spares" ? SOUTH_SPARES(b.branch) : null, b.admin ? 1 : 0, await makePass(temp), now).run();
    if (b.dual && ((b.role === "service" && b.branch === "bangalore") || b.role === "photo")) await env.DB.prepare("UPDATE users SET dual = 1 WHERE id = ?").bind(id).run();
    return json({ ok: true, temp });
  }
  if (!t) return json({ error: "Person not found." }, 404);

  if (act === "reset") {
    const temp = tempPassword();
    await env.DB.batch([env.DB.prepare("UPDATE users SET pass = ?, must_change = 1, fails = 0, locked_until = 0 WHERE id = ?").bind(await makePass(temp), id), kick(id)]);
    return json({ ok: true, temp });
  }
  if (act === "signout") { await kick(id).run(); return json({ ok: true }); }
  if (act === "deactivate") {
    if (id === me.id) return json({ error: "You cannot disable your own account." }, 400);
    if (t.admin && !(await otherAdmins(env, id))) return json({ error: "That is the last admin. Make someone else an admin first." }, 400);
    await env.DB.batch([env.DB.prepare("UPDATE users SET active = 0 WHERE id = ?").bind(id), kick(id), env.DB.prepare("DELETE FROM push_subs WHERE actor = ?").bind(id)]);
    return json({ ok: true });
  }
  if (act === "activate") { await env.DB.prepare("UPDATE users SET active = 1, fails = 0, locked_until = 0 WHERE id = ?").bind(id).run(); return json({ ok: true }); }
  if (act === "update") {
    const name = b.name == null ? t.name : String(b.name).trim().slice(0, 60), role = b.role == null ? t.role : b.role, admin = b.admin == null ? t.admin : b.admin ? 1 : 0;
    const branch = role === "service" || role === "photo" ? (b.branch == null ? t.branch : b.branch) : role === "spares" ? SOUTH_SPARES(b.branch == null ? t.branch : b.branch) : null;
    const dual = b.dual == null ? t.dual : b.dual && ((role === "service" && branch === "bangalore") || role === "photo") ? 1 : 0;
    if (!name || !LABEL[role]) return json({ error: "Check the name and role." }, 400);
    if ((role === "service" || role === "photo") && !BRANCH_IDS.includes(branch)) return json({ error: "Choose the branch for this user." }, 400);
    if (t.admin && !admin && !(await otherAdmins(env, id))) return json({ error: "That is the last admin. Make someone else an admin first." }, 400);
    await env.DB.prepare("UPDATE users SET name = ?, role = ?, branch = ?, admin = ?, dual = ? WHERE id = ?").bind(name, role, branch, admin, dual, id).run();
    if (role !== t.role || branch !== t.branch) await env.DB.prepare("DELETE FROM push_subs WHERE actor = ?").bind(id).run(); // alerts depend on role and branch
    return json({ ok: true });
  }
  return json({ error: "Unknown action." }, 400);
}

export { makePass, tempPassword };
