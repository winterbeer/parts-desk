-- Adds branches to a database created before branches existed. Run once, then deploy:
--   npx wrangler d1 execute parts-desk --remote --file=migrations/001-branches.sql
ALTER TABLE events ADD COLUMN branch TEXT;
ALTER TABLE users ADD COLUMN branch TEXT;
CREATE INDEX IF NOT EXISTS events_branch ON events (branch, seq);
-- Hamid is a claims user, so he needs a branch. Change it in the Team tab if it is not Bangalore.
UPDATE users SET branch = 'bangalore' WHERE role = 'service' AND branch IS NULL;
