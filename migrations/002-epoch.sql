-- A marker for "the shared record was deliberately reset". Every device remembers the marker it last saw.
-- If the server's marker differs, the device drops its saved copy and downloads the record again, so
-- tickets that no longer exist on the server cannot linger on screens. Change the value whenever you wipe the events.
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
INSERT OR REPLACE INTO meta (key, value) VALUES ('epoch', 'e20261015b');
