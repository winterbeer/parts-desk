-- One table. Rows are only ever added, never edited or deleted.
CREATE TABLE IF NOT EXISTS events (
  seq     INTEGER PRIMARY KEY AUTOINCREMENT,
  id      TEXT NOT NULL UNIQUE,   -- unique id made on the device, makes retries safe
  type    TEXT NOT NULL,          -- e.g. part.in_stock
  actor   TEXT NOT NULL,          -- who did it (decided by the server, not the device)
  role    TEXT NOT NULL,
  at      INTEGER NOT NULL,       -- when it happened (ms), may be offline time
  sat     INTEGER NOT NULL,       -- when the server received it (ms)
  payload TEXT NOT NULL,          -- the details, JSON
  branch  TEXT                    -- branch of the ticket this concerns; claims users only receive their own
);
CREATE INDEX IF NOT EXISTS events_branch ON events (branch, seq);

-- Photos attached to requests and replies. Stored apart from the action log so syncing stays light.
-- Rows are only ever added. Each photo is a small compressed JPEG (as a data URL).
CREATE TABLE IF NOT EXISTS images (
  id    TEXT PRIMARY KEY,         -- made on the device
  data  TEXT NOT NULL,            -- data:image/jpeg;base64,...
  actor TEXT NOT NULL,
  sat   INTEGER NOT NULL
);

-- One row per device that asked for alerts while the app is closed (Web Push).
-- Only the push address is kept; the alert itself carries no data.
CREATE TABLE IF NOT EXISTS push_subs (
  endpoint TEXT PRIMARY KEY,
  actor    TEXT NOT NULL,
  role     TEXT NOT NULL,
  at       INTEGER NOT NULL
);

-- People who can sign in. Passwords are salted PBKDF2 hashes, never the password itself.
-- "id" is the username and is also the name on every action in the log, so never reuse one.
CREATE TABLE IF NOT EXISTS users (
  id           TEXT PRIMARY KEY,          -- username, lower case
  name         TEXT NOT NULL,
  role         TEXT NOT NULL,             -- service (shown as Claims) | spares | manager
  branch       TEXT,                      -- claims users: bangalore | delhi | tirupur | chennai | ludhiana. Others: empty (see all)
  admin        INTEGER NOT NULL DEFAULT 0,
  pass         TEXT NOT NULL,             -- pbkdf2$iterations$salt$hash
  active       INTEGER NOT NULL DEFAULT 1,-- 0 = disabled (history keeps their name)
  must_change  INTEGER NOT NULL DEFAULT 0,-- 1 = has a temporary password
  fails        INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0,
  created      INTEGER NOT NULL,
  dual         INTEGER NOT NULL DEFAULT 0 -- 1 = one login that switches between Request (its branch) and Answer (Spares for its region)
);

-- One row per signed-in device. Only the SHA-256 of the token is kept.
CREATE TABLE IF NOT EXISTS sessions (
  hash    TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created INTEGER NOT NULL,
  last    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user_id);

-- Marker for "the shared record was reset" (see migrations/002-epoch.sql). Change it whenever you wipe the events.
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
INSERT OR IGNORE INTO meta (key, value) VALUES ('epoch', 'e1');

-- Where permanently deleted records go: the server moves them here (never shown in the app) before it removes them, so a mistake can still be put right by hand.
CREATE TABLE IF NOT EXISTS purged (
  seq INTEGER, id TEXT, type TEXT, actor TEXT, role TEXT, at INTEGER, sat INTEGER, payload TEXT, branch TEXT,
  purged_at INTEGER NOT NULL, purged_by TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS purged_images (id TEXT, data TEXT, actor TEXT, sat INTEGER, purged_at INTEGER NOT NULL);
