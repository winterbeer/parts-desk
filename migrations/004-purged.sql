-- Where permanently deleted records go: the server moves them here (never shown in the app) before it removes them, so a mistake can still be put right by hand.
CREATE TABLE IF NOT EXISTS purged (
  seq INTEGER, id TEXT, type TEXT, actor TEXT, role TEXT, at INTEGER, sat INTEGER, payload TEXT, branch TEXT,
  purged_at INTEGER NOT NULL, purged_by TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS purged_images (id TEXT, data TEXT, actor TEXT, sat INTEGER, purged_at INTEGER NOT NULL);
