// Parts Desk server (Cloudflare Worker + D1 database, both on the free plan).
// It is the single shared record. It checks every action with the same rules the
// app uses offline (public/core.js), stores accepted actions permanently, and
// hands every device the actions it has not seen yet.

import { fold, apply, redactFor, alertRoles, branchOf, ownCmd, hubOf, stepHub, downstream, hubBr, isPlain, SYSTEM } from "../public/core.js";
import { purgeIds, allIds, imageIdsOf } from "./purge.js";
import { HO, handles as isOrderType, hubBranch } from "../public/orders.js";
import { json, who, publicMe, peopleMap, login, logout, changePassword, adminList, adminDo } from "./auth.js";
function rowToCmd(r) {
  let p = {}; try { p = JSON.parse(r.payload); } catch {}
  return { seq: r.seq, id: r.id, type: r.type, by: r.actor, role: r.role, at: r.at, sat: r.sat, branch: r.branch || null, p };
}
// Which version of the shared record this is. A device whose saved copy has a different marker drops it and downloads afresh.
const epochOf = async (env) => { try { const r = await env.DB.prepare("SELECT value FROM meta WHERE key = 'epoch'").first(); return r ? r.value : "e0"; } catch (e) { return "e0"; } };
const ID_OK = /^[A-Za-z0-9_-]{6,64}$/;
// ---- Web Push: wake a device when something lands on its desk, even with the app closed. ----
// The push carries no data (so no encryption is needed). The device wakes up, asks the server
// what is new with its own access key, and shows the message.
const PUSH_HOSTS = /(^|\.)(googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/;
const okEndpoint = (u) => { try { const x = new URL(u); return x.protocol === "https:" && String(u).length <= 1000 && PUSH_HOSTS.test(x.hostname); } catch { return false; } };
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const enc = (o) => b64u(new TextEncoder().encode(JSON.stringify(o)));

async function pushTo(env, accepted, actorId, origin, state) {
  if (!env.VAPID_PRIVATE || !env.VAPID_PUBLIC) return;
  const forSpares = accepted.some((c) => alertRoles(c.type).includes("spares") && !ownCmd(state, c)); // Benky/Juita claims never ring Spares
  const imgFrom = [...new Set(accepted.filter((c) => c.type.startsWith("img.") && c.p && c.p.from).map((c) => c.p.from))]; // the side that asked hears the answer
  const photoBranches = [...new Set(accepted.filter((c) => c.branch && alertRoles(c.type).includes("photo")).map((c) => c.branch))];
  // A branch's own action on an order goes to Delhi (the order's branch is the branch itself); everything else goes to the branch it concerns.
  const branches = [...new Set(accepted.filter((c) => c.branch && alertRoles(c.type).includes("service")).map((c) => (isOrderType(c.type) && c.role === "service" && !hubBranch(c.ab) ? hubOf(c.ab) || HO : c.branch)))];
  for (const f of imgFrom) if (!branches.includes(f)) branches.push(f);
  for (const c of accepted) { const h = c.type === "ticket.request" ? stepHub(c.branch, c.at) : null; if (h && !branches.includes(h)) branches.push(h); } // a branch asked its hub desk
  if (!forSpares && !branches.length && !photoBranches.length) return;
  const { results } = await env.DB.prepare(
    "SELECT p.endpoint FROM push_subs p JOIN users u ON u.id = p.actor WHERE u.active = 1 AND p.actor != ? AND (" +
    [forSpares ? "p.role = 'spares'" : null, branches.length ? "(p.role = 'service' AND u.branch IN (" + branches.map(() => "?").join(",") + "))" : null,
      photoBranches.length ? "(p.role = 'photo' AND u.branch IN (" + photoBranches.map(() => "?").join(",") + "))" : null].filter(Boolean).join(" OR ") + ") LIMIT 40").bind(actorId, ...branches, ...photoBranches).all();
  if (!results.length) return;
  const key = await crypto.subtle.importKey("jwk", JSON.parse(env.VAPID_PRIVATE), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const tokens = {};
  await Promise.allSettled(results.map(async ({ endpoint }) => {
    const aud = new URL(endpoint).origin;
    if (!tokens[aud]) {
      const data = enc({ typ: "JWT", alg: "ES256" }) + "." + enc({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: origin });
      tokens[aud] = data + "." + b64u(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(data)));
    }
    const r = await fetch(endpoint, { method: "POST", headers: { TTL: "3600", Urgency: "high", Authorization: "vapid t=" + tokens[aud] + ", k=" + env.VAPID_PUBLIC } });
    if (r.status === 404 || r.status === 410) await env.DB.prepare("DELETE FROM push_subs WHERE endpoint = ?").bind(endpoint).run(); // device unsubscribed
  }));
}

const COLS = "seq, id, type, actor, role, at, sat, payload, branch";
// Claims staff receive their own branch (plus actions meant for every branch, stored with branch "*"). Delhi, as Head Office,
// also receives every order action of every branch, because branches send their requests to Delhi. Spares receives everything.
// Management receives everything except Arjun's price list (only Arjun may see supplier prices; Claims never gets it because
// those rows belong to no branch). Orders that Delhi raises for Arjun belong to Delhi's branch, so other branches never get them.
// a hub desk also receives the claims of the branches that ask it first (never their orders or image requests)
const downSql = (b) => { const d = downstream(b); return d.length ? " OR (branch IN (" + d.map(() => "?").join(",") + ") AND type NOT LIKE 'img.%')" : ""; };
const scope = (me) => me.role === "photo" && me.dual ? both(me) : scope1(me);
// an Image desk login that also raises claims receives the image requests of its branch AND what a Claims login of that branch receives
const both = (me) => { const a = scope1(me), b = scope1(Object.assign({}, me, { role: "service" })); return { sql: " AND ((" + a.sql.slice(5) + ") OR (" + b.sql.slice(5) + "))", args: [...a.args, ...b.args] }; };
const evRole = (me, type) => (me.role === "photo" && me.dual && !String(type).startsWith("img.") ? "service" : me.role); // that login acts as Claims on everything except image requests
const scope1 = (me) => (me.role === "photo"
  ? { sql: " AND type LIKE 'img.%' AND branch = ?", args: [me.branch || "-"] } // the Image desk gets only the image requests asked of its own branch
  : me.role === "service"
  ? { sql: " AND (branch = ? OR branch = '*'" + downSql(hubBr(me)) + " OR (type LIKE 'img.%' AND json_extract(payload, '$.from') = ?))", args: [me.branch || "-", ...downstream(hubBr(me)), me.branch || "-"] } // plus the image requests this branch asked of another desk // a hub desk (Delhi, Bangalore) also receives everything of the branches that ask it, except their image requests
  : me.role === "manager" ? { sql: "", args: [] } // Management sees everything, including both price lists
  : me.role === "spares" ? (me.branch === "bangalore" ? { sql: " AND (branch IN ('bangalore', 'chennai', 'tirupur') OR branch = '*' OR branch = '*south' OR (type LIKE 'img.%' AND json_extract(payload, '$.from') = 'bangalore'))", args: [] } : { sql: " AND (branch IS NULL OR branch != '*south')", args: [] }) // South Spares: its own region and price list. North Spares: everything except the south price list
  : { sql: "", args: [] });

// One-time switch: from now on Benky and Juita claims are ordinary claims. The server records it as an action in the log (never changes or removes
// anything), the first time anyone syncs after this version is deployed. The log, not a flag, is the truth, so a wiped log is handled too.
const SYSTEM_EVENTS = [["sys-benky-release-1", "sys.benky_release", {}], ["sys-renew-clock-1", "sys.renew_clock", {}],
  ["sys-hide-test-1", "sys.hide_test", { tickets: ["1", "123"], orders: ["24bac8ad43924d9f82fb458c"] }]]; // each is added once, in this order
let released = false;
async function ensureRelease(env) {
  if (released) return;
  try {
    for (const [id, type, payload] of SYSTEM_EVENTS) {
      if (!(await env.DB.prepare("SELECT 1 AS x FROM events WHERE id = ?").bind(id).first())) {
        const now = Date.now();
        await env.DB.prepare("INSERT OR IGNORE INTO events (id, type, actor, role, at, sat, payload, branch) VALUES (?, ?, ?, 'spares', ?, ?, ?, '*')").bind(id, type, SYSTEM, now, now, JSON.stringify(payload)).run();
      }
    }
    released = true;
  } catch (e) { /* try again on the next sync */ }
}

// Permanent deletion (approved by Management). Everything removed is first copied to the hidden "purged" tables, then every device is told to download afresh (new epoch).
async function purgeNow(env, by, requests, everything) {
  const rows = (await env.DB.prepare("SELECT " + COLS + " FROM events ORDER BY seq").all()).results, cmds = rows.map(rowToCmd);
  const ids = everything ? allIds(cmds) : purgeIds(cmds, fold(cmds).state, requests);
  if (!ids.length) return 0;
  const now = Date.now(), gone = new Set(ids), goneCmds = cmds.filter((c) => gone.has(c.id)), keepCmds = cmds.filter((c) => !gone.has(c.id));
  const stillUsed = imageIdsOf(keepCmds), imgIds = [...imageIdsOf(goneCmds)].filter((x) => !stillUsed.has(x));
  const chunk = (a, n) => { const o = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o; };
  const st = [];
  for (const part of chunk(ids, 80)) {
    const q = part.map(() => "?").join(",");
    st.push(env.DB.prepare("INSERT INTO purged (seq, id, type, actor, role, at, sat, payload, branch, purged_at, purged_by) SELECT seq, id, type, actor, role, at, sat, payload, branch, ?, ? FROM events WHERE id IN (" + q + ")").bind(now, by, ...part));
    st.push(env.DB.prepare("DELETE FROM events WHERE id IN (" + q + ")").bind(...part));
  }
  for (const part of chunk(imgIds, 80)) {
    const q = part.map(() => "?").join(",");
    st.push(env.DB.prepare("INSERT INTO purged_images (id, data, actor, sat, purged_at) SELECT id, data, actor, sat, ? FROM images WHERE id IN (" + q + ")").bind(now, ...part));
    st.push(env.DB.prepare("DELETE FROM images WHERE id IN (" + q + ")").bind(...part));
  }
  st.push(env.DB.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('epoch', ?)").bind("e" + now));
  for (const part of chunk(st, 50)) await env.DB.batch(part);
  return ids.length;
}

// Limit string lengths and nesting so nobody can store junk.
function clean(v, depth = 0) {
  if (depth > 8) return null; // request > machines > machine > parts > part > photos > id sits 6 deep
  if (typeof v === "string") return v.slice(0, 500);
  if (typeof v === "number") return isFinite(v) ? v : null;
  if (typeof v === "boolean" || v == null) return v;
  if (Array.isArray(v)) return v.slice(0, 50).map((x) => clean(x, depth + 1));
  if (typeof v === "object") { const o = {}; for (const k of Object.keys(v).slice(0, 40)) o[k.slice(0, 40)] = clean(v[k], depth + 1); return o; }
  return null;
}

async function api(req, env, url, ctx) {
  if (url.pathname === "/api/login" && req.method === "POST") return login(req, env);
  const me = await who(req, env);
  if (!me) return json({ error: "unauthorised" }, 401);

  if (url.pathname === "/api/me") return json({ me: publicMe(me), people: await peopleMap(env), now: Date.now() });
  if (url.pathname === "/api/logout" && req.method === "POST") return logout(env, me);
  if (url.pathname === "/api/password" && req.method === "POST") return changePassword(req, env, me);
  if (me.mustChange) return json({ error: "Change your password first." }, 403); // a reset or new account must pick its own password

  if (url.pathname.startsWith("/api/admin")) {
    if (!me.admin) return json({ error: "Admins only." }, 403);
    if (url.pathname === "/api/admin/users" && req.method === "GET") return adminList(env);
    if (url.pathname === "/api/admin" && req.method === "POST") return adminDo(req, env, me);
  }

  if (url.pathname === "/api/export") {
    const sc = scope(me);
    const { results } = await env.DB.prepare(`SELECT ${COLS} FROM events WHERE 1 = 1${sc.sql} ORDER BY seq`).bind(...sc.args).all();
    return json(results.map((r) => { const c = rowToCmd(r); return redactFor(c, evRole(me, c.type)); }));
  }

  // Push alerts (Service and Spares only)
  if (url.pathname === "/api/push/key") return env.VAPID_PUBLIC ? json({ key: env.VAPID_PUBLIC }) : json({ error: "push is not set up" }, 404);
  if (url.pathname === "/api/push/subscribe" && req.method === "POST") {
    if (me.role === "manager") return json({ error: "no alerts for this role" }, 403);
    let b; try { b = await req.json(); } catch { return json({ error: "bad request" }, 400); }
    if (!b || !okEndpoint(b.endpoint)) return json({ error: "bad push address" }, 400);
    await env.DB.prepare("INSERT OR REPLACE INTO push_subs (endpoint, actor, role, at) VALUES (?, ?, ?, ?)").bind(b.endpoint, me.id, me.role, Date.now()).run();
    return json({ ok: true });
  }
  if (url.pathname === "/api/push/unsubscribe" && req.method === "POST") {
    let b; try { b = await req.json(); } catch { return json({ error: "bad request" }, 400); }
    if (b && typeof b.endpoint === "string") await env.DB.prepare("DELETE FROM push_subs WHERE endpoint = ? AND actor = ?").bind(b.endpoint, me.id).run();
    return json({ ok: true });
  }

  // Photos: any signed-in user can view one; only Service and Spares can add one.
  if (url.pathname === "/api/image") {
    if (req.method === "GET") {
      const id = url.searchParams.get("id") || "";
      const row = ID_OK.test(id) ? await env.DB.prepare("SELECT data FROM images WHERE id = ?").bind(id).first() : null;
      return row ? json({ data: row.data }) : json({ error: "not found" }, 404);
    }
    if (req.method === "POST") {
      if (me.role === "manager") return json({ error: "Only Service and Spares can add photos" }, 403);
      let b; try { b = await req.json(); } catch { return json({ error: "bad request" }, 400); }
      const id = String(b && b.id || ""), data = b && b.data;
      if (!ID_OK.test(id)) return json({ error: "Bad photo id" }, 400);
      const head = "data:image/jpeg;base64,";
      if (typeof data !== "string" || !data.startsWith(head) || data.length > 450000 || !/^[A-Za-z0-9+/=]+$/.test(data.slice(head.length)))
        return json({ error: "Photo must be a JPEG under about 330 KB" }, 400);
      await env.DB.prepare("INSERT OR IGNORE INTO images (id, data, actor, sat) VALUES (?, ?, ?, ?)").bind(id, data, me.id, Date.now()).run();
      return json({ ok: true });
    }
  }

  if (url.pathname === "/api/sync" && req.method === "POST") {
    let body; try { body = await req.json(); } catch { return json({ error: "bad request" }, 400); }
    const incoming = Array.isArray(body.commands) ? body.commands.slice(0, 50) : [];
    const cursor = Number(body.cursor) || 0;
    await ensureRelease(env);
    const now = Date.now();
    const rejected = [], dups = [];

    if (incoming.length) {
      // chat messages are left out of the state the rules are checked against (they never affect it), so chat adds no cost here
      const all = await env.DB.prepare("SELECT " + COLS + " FROM events WHERE type != 'ticket.msg' ORDER BY seq").all();
      const existing = all.results.map(rowToCmd);
      const seen = new Set(existing.map((c) => c.id));
      const ids = incoming.map((r) => String(r && r.id || "")).filter((x) => ID_OK.test(x));
      if (ids.length) for (const r of (await env.DB.prepare("SELECT id FROM events WHERE id IN (" + ids.map(() => "?").join(",") + ")").bind(...ids).all()).results) seen.add(r.id);
      const { state } = fold(existing);
      const accepted = [];
      for (const raw of incoming) {
        const id = String(raw && raw.id || "").slice(0, 64);
        if (!/^[A-Za-z0-9_-]{6,64}$/.test(id)) { rejected.push({ id, error: "Bad action id" }); continue; }
        if (seen.has(id)) { dups.push(id); continue; }
        const at = Math.min(now, Number(raw.at) > 0 ? Number(raw.at) : now); // an action cannot happen in the future
        const cmd = { id, type: String(raw.type || ""), p: clean(raw.p) || {}, by: me.id, role: evRole(me, raw.type), branch: me.branch || null, ab: me.branch || null, at, sat: now };
        delete cmd.p.pl; if (isPlain(me)) { cmd.plain = true; cmd.p.pl = 1; } // the plain Bangalore login: marked in the record so every replay treats it as a branch, not the hub
        let err; try { err = apply(state, cmd, true); } catch (e) { err = "That action could not be processed"; } // strict: this is a person's action, so who-may-do-what is checked too. One odd action must never stop the rest
        if (err) rejected.push({ id, error: err });
        else { cmd.branch = branchOf(state, cmd); accepted.push(cmd); seen.add(id); } // from here on: the branch of the ticket this touches (ab keeps the person's own)
      }
      if (accepted.length) {
        await env.DB.batch(accepted.map((c) =>
          env.DB.prepare("INSERT OR IGNORE INTO events (id, type, actor, role, at, sat, payload, branch) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
            .bind(c.id, c.type, c.by, c.role, c.at, c.sat, JSON.stringify(c.p), c.branch)));
        if (ctx) ctx.waitUntil(pushTo(env, accepted, me.id, url.origin, state).catch(() => {}));
        const approved = accepted.filter((c) => c.type === "del.answer" && c.p.answer === "approve").map((c) => state.delReq[c.p.rid]).filter(Boolean);
        if (accepted.some((c) => c.type === "del.all")) await purgeNow(env, me.id, [], true);
        else if (approved.length) await purgeNow(env, me.id, approved, false);
      }
    }
    const sc = scope(me);
    const { results } = await env.DB.prepare(`SELECT ${COLS} FROM events WHERE seq > ?${sc.sql} ORDER BY seq LIMIT 2000`).bind(cursor, ...sc.args).all();
    return json({ events: results.map((r) => { const c = rowToCmd(r); return redactFor(c, evRole(me, c.type)); }), rejected, dups, me: publicMe(me), epoch: await epochOf(env), now: Date.now() });
  }
  return json({ error: "not found" }, 404);
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (url.pathname.startsWith("/api/")) {
      try { return await api(req, env, url, ctx); }
      catch (e) { return json({ error: "server error" }, 500); }
    }
    return env.ASSETS.fetch(req);
  },
};
