// First-time and emergency account tool. Day to day, an admin manages people in the app (Team tab).
//
//   node users.mjs add <username> "<Full name>" <service|spares|manager> [admin] [--branch <id>] --out accounts.sql
//   (service = Claims. A claims user needs a branch: bangalore, delhi, tirupur, chennai or ludhiana.)
//   node users.mjs reset <username> --out accounts.sql
//
// It prints a temporary password (the person must choose their own at first sign-in) and writes
// the SQL to the --out file. Then apply it:
//   npx wrangler d1 execute parts-desk --remote --file=accounts.sql
// Delete the .sql file afterwards. It holds password hashes.
import { randomBytes, pbkdf2Sync } from "node:crypto";
import { appendFileSync } from "node:fs";

const args = process.argv.slice(2), oi = args.indexOf("--out");
const out = oi >= 0 ? args.splice(oi, 2)[1] : null;
const bi = args.indexOf("--branch"), branch = bi >= 0 ? args.splice(bi, 2)[1] : null;
const [cmd, id, name, role, flag] = args;
const ALPHA = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";

function temp() { let s = ""; while (s.length < 14) for (const b of randomBytes(24)) if (b < 216 && s.length < 14) s += ALPHA[b % ALPHA.length]; return s; }
function hash(pw) {
  const salt = randomBytes(16);
  return "pbkdf2$100000$" + salt.toString("base64url") + "$" + pbkdf2Sync(pw, salt, 100000, 32, "sha256").toString("base64url");
}
function die(m) { console.error(m); process.exit(1); }

if (!out || !["add", "reset"].includes(cmd) || !id) die('Usage:\n  node users.mjs add <username> "<Full name>" <service|spares|manager> [admin] --out accounts.sql\n  node users.mjs reset <username> --out accounts.sql');
const user = id.toLowerCase();
if (!/^[a-z0-9][a-z0-9._-]{1,29}$/.test(user)) die("Username: 2 to 30 lower-case letters, numbers, dots, dashes or underscores.");
const pw = temp();
if (cmd === "add") {
  if (!name || !["service", "spares", "manager"].includes(role)) die("Give a full name and a role: service, spares or manager.");
  const BRANCHES = ["bangalore", "delhi", "tirupur", "chennai", "ludhiana"];
  if (role === "service" && !BRANCHES.includes(branch)) die("A claims (service) user needs --branch: " + BRANCHES.join(", "));
  appendFileSync(out, `INSERT INTO users (id, name, role, branch, admin, pass, active, must_change, created) VALUES (${q(user)}, ${q(name)}, ${q(role)}, ${role === "service" ? q(branch) : "NULL"}, ${flag === "admin" ? 1 : 0}, ${q(hash(pw))}, 1, 1, ${Date.now()});\n`);
} else {
  appendFileSync(out, `UPDATE users SET pass = ${q(hash(pw))}, must_change = 1, fails = 0, locked_until = 0, active = 1 WHERE id = ${q(user)};\nDELETE FROM sessions WHERE user_id = ${q(user)};\n`);
}
console.log(`${user.padEnd(14)} temporary password: ${pw}`);
