# Parts Desk

**An offline-first claim and order tracker for spare parts, built on Cloudflare Workers and D1, with no framework and no build step.**

Branches raise a claim for a faulty part. Spares answers within 24 hours, deals with the supplier, quotes, orders and dispatches. The branch receives and fits the part. Wrong parts come back before a replacement goes out. One chat per ticket replaces the email threads.

It is an installable web app (PWA) that keeps working with no signal and syncs when the connection returns. It runs on Cloudflare's free plan.

> **About this repository.** This is a sanitized public copy of an internal tool. All people, customers and companies are fictional, and live keys, database ids and data have been removed. The supplier map page is a placeholder. It is shared as a reference for event-sourced, offline-first design on Cloudflare. It is not affiliated with any company.

## Demo

[![Parts Desk demo: a requester and a handler on two devices](docs/demo-thumb.jpg)](https://drive.google.com/file/d/1irsTtvbsTz9cyqBLc-2x6eI8aadTmtrg/view?usp=sharing)

A two-minute recording of the real app in two browsers: a request is raised, answered, ordered, sent and confirmed, including working with no signal. Click the image to watch it on Google Drive. Sample data only; all names are fictional.

## Highlights

- **Event sourcing.** Nothing is overwritten or deleted. Every step is an append-only log entry and a ticket's state is computed from the log, so every ticket has a full timeline and edits cannot corrupt it.
- **One rules file, two places.** `public/core.js` holds every business rule. The browser uses it offline, and the server runs the same file as the final judge before accepting any action.
- **Offline-first sync.** Actions queue in IndexedDB and are sent in batches (up to 50 per call) with a cursor. Photos upload first and are retried.
- **Role and branch scoping.** Branches see only their own tickets. Supplier names, supply prices and claim references are never sent to branches.
- **Order master.** Branches ask the Delhi hub for parts, Delhi asks Spares for what it lacks, and Spares sources, quotes, buys and keeps a price list across currencies. There are no exchange rates. Prices keep the currency the supplier gave.
- **Push alerts** (Web Push / VAPID), forgiving **search** across claims, orders and prices, and a **Team** tab for admins.
- **Tested.** About 30 plain Node test suites cover the rules end to end. They run with `npm test`, with no test framework.

## Architecture

```
 Phone / PC (PWA)                              Cloudflare (free plan)
 ┌───────────────────────────┐   HTTPS   ┌──────────────────────────────┐
 │ app.js   screens + sync   │ ────────► │ Worker (src/worker.js)       │
 │ core.js  THE RULES  ◄─────┼───────────┼─► auth.js  accounts/sessions │
 │ IndexedDB: events, outbox │  /api/... │   core.js  same rules, final │
 │ sw.js: offline + push     │           │            judge             │
 └───────────────────────────┘           │            │                 │
                                         │            ▼                 │
                                         │   D1 (SQLite) event log      │
                                         └──────────────────────────────┘
```

| Path | What it is |
|---|---|
| `public/core.js` | Claim rules, shared by browser and server |
| `public/orders.js` | Order master rules |
| `public/app.js`, `orders-ui.js`, `delhi.js`, `imgdesk.js`, `claims-table.js` | UI |
| `public/sw.js`, `manifest.webmanifest` | Service worker and PWA manifest |
| `src/worker.js`, `src/auth.js`, `src/purge.js` | API, accounts and sessions, data purge |
| `schema.sql`, `migrations/` | Database schema and upgrade scripts |
| `test/` | Rule tests |
| `tools/` | Backup checking and readable-backup scripts |
| `users.mjs` | Generates account SQL (password hashing included) |
| `DOCUMENTATION.md` | The full manual: flows, screens, rules, security, operations |

## Quick start (local)

Requires Node.js 18 or later.

```bash
npm install
npm test                                              # run the rules tests

# local database and a first admin account
npx wrangler d1 execute parts-desk --local --file=schema.sql
node users.mjs add manager "Site Manager" manager admin --out local.sql
npx wrangler d1 execute parts-desk --local --file=local.sql

npx wrangler dev                                      # http://localhost:8787
```

`users.mjs` prints a temporary password, which must be changed at first sign-in. Use a throwaway local database, never a live one.

## Deploy to Cloudflare

1. Create a free Cloudflare account and run `npx wrangler login`.
2. Create the database with `npx wrangler d1 create parts-desk`, then put the printed `database_id` in `wrangler.toml`. Keep the binding name `DB`.
3. Create the tables with `npx wrangler d1 execute parts-desk --remote --file=schema.sql`.
4. Generate a VAPID key pair for push alerts (see `DOCUMENTATION.md` section 9.5). Put the public half in `wrangler.toml` as `VAPID_PUBLIC`. Store the private half with `npx wrangler secret put VAPID_PRIVATE`.
5. Run `npx wrangler deploy`.
6. Create your first accounts with `users.mjs` and apply the SQL file it writes. Delete that file afterwards.

Raise `VERSION` in `public/sw.js` on every deploy that changes `public/`, or devices keep serving the old files.

## Two rules worth remembering

1. **Never delete events on a live system for testing.** To wipe data on purpose, take a backup and change the data-version marker in the same step (`DOCUMENTATION.md` section 9.4). Otherwise devices keep showing deleted tickets.
2. **Keep backups private.** A database export contains customer data. This public copy deliberately ships without the automated backup workflow.

## Documentation

Everything is in [DOCUMENTATION.md](DOCUMENTATION.md): how a claim flows, the screens, the business rules, the architecture, security, endpoints, accounts, backups, troubleshooting, limits and costs. Sections 1 to 5 are written for non-technical users, and sections 6 onwards are for maintainers.

## Notes for this public copy

- Names, companies, phone numbers and addresses are invented. Branch names (Bangalore, Delhi, Tirupur, Chennai, Ludhiana) are kept as an example setup.
- `wrangler.toml` holds placeholders: replace the database id and VAPID public key before deploying.
- `public/supplier-map.html` is a stub. The original page read from a private data source.
- The deployment record in `DOCUMENTATION.md` (section 13) is an example, not a real deployment.

## License

MIT. See [LICENSE](LICENSE). Before publishing, set the copyright holder in that file to the right name.
