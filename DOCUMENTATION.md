# Parts Desk: Documentation

Written for: the people who take over and run Parts Desk. Part 1 to 4 is for anyone who uses or manages it (no technical knowledge needed). Part 5 onwards is for whoever maintains the system (technical).

Contents

1. [What it is](#1-what-it-is)
2. [People and what they can do](#2-people-and-what-they-can-do)
3. [The life of a claim](#3-the-life-of-a-claim)
4. [The screens](#4-the-screens)
5. [Business rules, in one place](#5-business-rules-in-one-place)
6. [Architecture](#6-architecture)
7. [Data and security](#7-data-and-security)
8. [Reference: actions, endpoints, tables](#8-reference-actions-endpoints-tables)
9. [Running it: deploy, accounts, backups, wiping](#9-running-it-deploy-accounts-backups-wiping)
10. [Troubleshooting](#10-troubleshooting)
11. [Limits, costs and what to watch](#11-limits-costs-and-what-to-watch)
12. [Ideas for later](#12-ideas-for-later)
13. [Deployment record](#13-deployment-record)

---

## 1. What it is

Parts Desk is a **claim tracker for spare parts**. Arjun is the only person who handles claims and buys spare parts. Every branch, and head office, used to email him. Now they raise a request in this app, and everything about it (stock, supplier, quote, order, dispatch, receipt, wrong parts, questions) is tracked in one place, with a chat for each ticket instead of emails.

It is an installable web app: it opens like a normal app on a phone or PC, and **keeps working with no signal**. Anything done offline is sent automatically when the connection returns.

The promises it keeps:

- **Nothing is ever overwritten or deleted.** Every step is a permanent line in a log. The state of a ticket is worked out from that log, so there is always a full timeline and nobody can damage it by typing in the wrong cell.
- **Arjun must answer within 24 hours** of a request reaching the server. The clock starts when the server receives it, so a request raised offline is not counted against him until he can see it.
- **Each branch sees only its own tickets.** Arjun and Management see all five branches.
- **Branches never see supplier names, claim references, PO numbers or prices.**
- **A ticket closes only when every part is fitted and the machine is running.**

Branches: Bangalore, Delhi, Tirupur, Chennai, Ludhiana.

---

## 2. People and what they can do

There are three kinds of account. Each person has their own username and password.

| Account | Who | Can do |
|---|---|---|
| **Claims** (one per branch, or more) | Branch staff | Raise requests (the New request button on the Claim master tab), reply to Arjun's questions, answer quotes for the customer, ask for dispatch, mark parts received and fitted, flag a wrong part, send it back, cancel an unanswered request, close tickets, chat. Sees only their own branch. |
| **Spares** | Arjun | Answers every request, records the supplier's answer, sends quotes, orders parts, dispatches, confirms returns, logs supplier contacts, chat. Sees all branches, with a branch filter. Has the Supplier master tab. |
| **Management** | Managers | Read-only view of everything, plus downloads. Has the Supplier master tab. Can read chats but not write. |

On top of any account, a person can be marked **admin**. Admins get a **Team** tab (see 4.5). The manager account is currently the admin.

Everyone also has an **Order master** tab (see 8.6): branches send requests for parts to Delhi, Delhi (the Claims account of the Delhi branch) answers them and asks Arjun to buy what it lacks, Arjun quotes and buys and keeps a price list, Management watches. Benky and Juita claims are ordinary claims, and Arjun can hand any claim to the branch (see 8.4).

Current accounts: `manager` (admin), `arjun` (Spares), `bangalore`, `chennai`, `delhi`, `tirupur`, `ludhiana` (Claims, one branch each). Usernames are lower case.

Sign-in rules: at least 10 characters for a password; 8 wrong tries lock that account for 15 minutes; a sign-in on a device lasts 90 days without use (so devices keep working offline); changing a password signs the person out on their other devices.

---

## 3. The life of a claim

### 3.0 How a claim is handled now (what people actually click)
This release rebuilt the claim screens around how Arjun really works. Where the older sections below describe more steps, this section wins. The rules underneath still allow the older steps, so every old claim and event still replays.

- **One list.** Claim master shows every claim **once**: ticket, claim number, customer, machine, a preview of the parts (part number and name), the branch, and one plain status. Claims that need you are marked "Needs you" and come first; the filters are Needs me / Open / **Supplier owes** (Arjun) / Closed / All. Opening a claim shows its parts, the buttons, the chat and the timeline.
- **Warranty.** The request form has **Warranty given (years)** next to the installation date: 1 year normally, 2 or 3 for some customers. The machine and every part show "Warranty until <date>" or "Warranty ended", so the branch and Arjun both see it. Older machines count as 1 year.
- **Arjun's first step is one button: Check this claim.** He decides three things, and this is what answers the 24 hour clock (only claims he has not checked within 24 hours show as late):
  1. **Consumable or not.** A consumable part (it wears out with use) is never a claim, in or out of warranty.
  2. **Under warranty or not** (the screen shows what the installation date says; he decides).
  3. **How he will supply it:** from his stock, from the local market, from the supplier, or by taking it from a stock machine (he writes which machine).
  Only a **non-consumable part under warranty is a claim on the supplier.** Every other part is **billed to the customer.**
- **Billed parts (consumable, or out of warranty):** Arjun taps **Send the price to the customer**; the branch tells the customer and taps **Customer accepts the price** (or declines, which ends the request). Arjun gets the part (**I have the part**) and **Dispatched** unlocks once the customer has accepted. There is no supplier claim.
- **Claims (non-consumable, under warranty):** the customer gets the part first and the supplier is claimed afterwards, so the supplier never delays dispatch.
  - From his stock or a stock machine: it is ready to dispatch at once.
  - From the local market: **I have the part**, then dispatch.
  - From the supplier: **Raise with supplier** (the supplier's name is needed), the supplier **agrees** or **refuses**; when it agrees and the part arrives, **I have the part**, then dispatch.
  - **The claim on the supplier** (**Raise with supplier**, optionally a claim reference and the price the supplier quoted; then **Supplier agrees** or **Supplier refuses**) can be raised before or after dispatch. If the supplier **agrees**, **Supplier's part received** puts it back in stock. If it **refuses**, Arjun buys the part himself, the **customer gets it free of charge, and the cost is absorbed**: **We bought it: enter the cost**. The customer is never billed for a warranty claim.
- **Supplier owes (Arjun's view):** every claim he supplied from his own side where the supplier has not yet settled, so none is forgotten.
- **A part taken from a stock machine is never forgotten:** the app remembers which machine, shows "Refit a machine: <machine>" on the claim in red, and **Machine refitted** unlocks once the replacement part is in hand.
- **Two different money figures, both private to the right people:** the **customer's price** (what the branch sees and tells the customer) and **Arjun's own cost** (what the part cost him, entered optionally when he checks the claim, has the part, or settles a refused claim). **Arjun's cost and the supplier's price are for Arjun's eyes only**: branches never receive them and Management never sees them.
- **Dispatched opens a pop-up:** courier or transport (DHL, Blue Dart, DTDC, FedEx, India Post, Professional Couriers, By hand, or type another), the **tracking / docket / LR number** (required, or write "By hand"), the PO number (optional, never shown to the branch) and a note. The branch sees the courier and tracking number.
- **What the branch sees:** "In warranty · claim", "Out of warranty · billed" or "Consumable · billed", the customer's price when there is one, and the courier and tracking number. It is never told how Arjun supplied the part, which supplier, what it cost, or which machine a part came from.
- **A replacement for a wrong part** is our own fault: no warranty check and no supplier claim; **I have the part** (or **I do not have it**), then **Dispatched**.
- **Gone from the screen** (questions go in the ticket's chat): In stock / Not in stock, In progress, Confirm this is the part, Ask claims, Set dispatch date, Log supplier contact, Place order, the branch's Ask to dispatch.
- **Branches have few buttons:** Received, Fitted, Wrong part, Customer accepts / declines the price, Mark sent back, Cancel request.
- Arjun can still hand a claim to the branch and take it back (8.4). 
- **Supplier master (Arjun only)** has two parts: **Waiting on suppliers** (one line per part that needs a supplier action: raise the claim, waiting for the answer, receive its part, enter what was paid, or claims answered under the old steps that need checking; tap a line to open the claim) and **Supplier prices** (see 8.6).
- **The branch filter** (Arjun and Management) always starts on "All branches" and shows a yellow "Showing only <branch>" bar with **Show all branches** whenever it is on, so a filter left over from last time can never hide the claims.
- **A screen that cannot be drawn says so** (with Reload and a way back to the Claim master) instead of going blank, and a new version of the app loads itself as soon as it is ready.

### 3.1 Raising the request (Claims, Claim master tab, "New request")

The form is, from the top:

1. **Ticket ID** and **Claim number**: plain fields, both required. A ticket ID is used once across all branches. If one is already taken, the form says so.
2. **Customer details** (one collapsible box): name, phone number, company name, company address. All required (phone: 6 to 15 digits).
3. **Machines and parts**: one collapsible box **per machine**. A header strip on each box shows its model, how many parts, and who installed it. A line above the boxes shows the totals, for example "2 machines · 4 parts".
   - Inside a machine box: **model**, **serial number**, **installation date** (all required); **brand** (optional, just typed: no list), warranty given in years, installed by and a machine photo (optional).
   - Then that machine's parts: **name**, **part number** (both required), quantity, and **at least 2 photos, up to 3**. "+ Add part" is inside the box.
   - **"+ Add another machine"** is outside the boxes. A claim can have many machines.
4. **Notes** (optional).

Limits: 20 machines and 30 parts in one request. After sending, you land on the Claim master.

To add parts or a machine to a ticket that already exists, use **Add part** in the ticket's details panel. Each box then lets you choose "a new machine" or one the ticket already has.

### 3.2 Arjun's first answer (within 24 hours)

On each part Arjun says **In stock** or **Not in stock**. This answer stops the 24-hour clock.

He can also **Ask claims** a question (a photo or description is unclear) or **Confirm this is the part**. These two buttons exist only on new requests, not on replacements (see 3.7).

### 3.3 The supplier's answer (Arjun, required before anything leaves)

After the stock answer, Arjun records whether the **supplier agrees to cover the part** or **disagrees (the customer pays)**. He types the supplier's name and optionally a claim reference. **Dispatch stays switched off, with the reason shown, until this is recorded.** Replacements for a wrong part are exempt.

The four situations:

| Supplier | Our stock | What happens |
|---|---|---|
| **Agrees** | In stock | Arjun dispatches it to the branch. The part is "closed" for the customer in the Claim master, but the supplier now **owes us a part**. It stays in the Supplier master under "Agrees: sent from stock, waiting for the supplier's part" until Arjun taps **Supplier's part arrived**. |
| **Agrees** | Not in stock | The part stays open in **both** tabs ("Sourcing" in the Claim master, "Agrees: not in stock, waiting for the supplier's part" in the Supplier master). When the supplier's part arrives, Arjun taps **Supplier's part arrived**: it becomes his stock, he dispatches it, and the claim carries on normally. |
| **Disagrees** | In stock | The customer is billed. Arjun taps **Send quote** (a price). The branch asks the customer and taps **Customer accepts** or **Customer declines**. After "accepts", Arjun dispatches. |
| **Disagrees** | Not in stock | Same quote. After "accepts", Arjun taps **Place order**: where from (**Local market** or **Supplier directly**) and a **PO number** (required). Then **Arrived in stock**, then dispatch. |

If the customer **declines** a quote, that request ends and is marked cancelled. If it was the only open part, the ticket closes as "cancelled".

Supplier names are typed once and then offered as quick picks (see 3.9).

### 3.4 Dispatch (a date the branch can see)

When a part is in stock, the branch can tap **Ask Arjun to dispatch**. Arjun then taps **Set dispatch date** and chooses a date. The branch sees "Arjun will dispatch on <date>" right in its list. Arjun can change the date later. Then he taps **Dispatch to claims** (optionally with a courier or tracking note). The branch is alerted at each step.

### 3.5 Receiving and fitting (Claims)

The branch taps **Mark received**, then **Fitted, machine running**. When every part is fitted (cancelled and returned parts do not count against it), **Close ticket** becomes available in the ticket's details panel.

### 3.6 A wrong part

From "dispatched", "received" or "fitted", the branch taps **Wrong part**, writes what is wrong, and (ticked by default) requests a **replacement**, with the name and part number filled in from the first part.

- The ticket reopens if it was closed.
- Arjun gets the first part under "Wrong parts to collect" and the replacement under "Respond now".
- **The replacement is confirmed from the start**: Bangalore already said why. It carries the **same photos** and shows `Replacement · wrong: <reason>`. It has **no Confirm or Ask buttons**, so nobody is asked the same thing twice.
- Arjun answers In stock or Not in stock. If not in stock he can **Log supplier contact**, **Place order** (no quote and no supplier claim: it is his fault) or **Found in stock**.
- The branch sends the wrong part back (**Mark sent back**). Arjun confirms (**Confirm return received**). **Only then can the replacement be dispatched.**

### 3.7 Questions and confirmation

- Arjun can **Ask claims** a question on a new part. The branch sees "Arjun has a question for you" and answers with **Reply to Spares** (text and optional photos).
- **Confirm this is the part** records that Arjun has checked the photos and the part is right.
- For anything longer, use the **Chat** (3.8).

### 3.8 Chat (one per ticket)

Every ticket has a **Chat** button (on its row in the Claim master, and in its details panel). It opens a chat window between Arjun and that branch. This replaces emails about a claim.

- Short text only, up to 500 characters. Enter sends, Shift+Enter adds a line.
- A number on the button shows unread messages. A window that is open updates by itself.
- Both sides get a ping, a pop-up and a phone alert when the other writes.
- Works offline: a message typed offline shows "sending" and goes out later.
- Only Arjun and that ticket's branch can write. Another branch never receives the chat. Management can read.
- "Read" is remembered on each device only.
- Chat does not appear in the ticket timeline. It is in the backups.

### 3.9 Supplier memory (Arjun's helper)

Arjun never sets this up. It **learns from the supplier answers he already gave**:

- A new claim for the **same part number**, or the **same machine model** (capital letters do not matter), shows **`Usual: Acme · rakesh@acme.com`** on the row, even if it comes from another branch. The Supplier's answer form is already filled with that supplier.
- The contact comes from whatever was typed in "Spoke to / channel" the last time that supplier was logged.
- The most recent answer wins. The Supplier master has an **Usual suppliers** list (machine model → supplier, with how many claims).
- Branches never see any of this.

**Log supplier contact** (on parts that are not in stock or on order) is saved on the part and shown on the row as `Contacted Acme · Oct 16 · 450 (2)`.

### 3.10 Alerts

- **App open:** a soft ping, a message at the bottom, and a count in the browser tab title.
- **App closed:** a phone or PC notification (Web Push). Turn it on with the **Alerts** button in the header, once per device, and allow notifications. On iPhone the app must first be added to the Home Screen (iOS 16.4 or newer).
- **Who is alerted:** Arjun for new requests, replies, wrong parts, returns sent back, dispatch requests, quote answers and chat. A branch for Arjun's answers, orders, dispatches and dates, questions, confirmations, quotes, returns confirmed and chat, but **only for its own branch**. You are never alerted about your own actions. Management gets none.

---

## 4. The screens

Tabs: **Overview**, **Claim master**, and for Arjun and Management **Supplier master**; for admins **Team**. Arjun and Management also get a row of branch buttons (All branches, Bangalore ...) that filter every screen, with a number showing how many requests are waiting in each.

The header shows sync status ("Synced 18:23", "2 waiting to sync", "Offline · saved on this device"), **Alerts**, **Sync now**, and your name (a menu for **Change password** and **Sign out**).

### 4.1 Overview

- **New request** button (Claims only).
- A line saying how many items need your action, with an **Open Claim master** button.
- Number tiles: Open tickets, Awaiting Spares, Past 24 h, Sourcing / on order, With claims (not fitted), Wrong parts to return, and the share of requests answered within 24 hours over 30 days. What suppliers owe is on the Supplier master, not here.
- **Download CSV (Excel)** and **Download full backup**.

### 4.2 Claim master (the main screen)

**Updates and actions** is at the top: groups of parts, each a one-line row with a plain-words stage and the buttons that person can use. Groups needing you come first and are open. Claims also sees the groups that carry dates open.

For Arjun: Respond now, Supplier's answer needed, Billing the customer, Dispatch requests, Wrong parts to collect, Ready to dispatch, Waiting for a reply from claims, Sourcing and on order, With claims.

For a branch: Arjun has a question for you, Quote: waiting for your answer, Arjun has replied: in stock, On the way, Wrong parts to send back, Dispatch requested, Pending with Arjun, Arjun is sourcing or has ordered.

Below that is the **Claim master**: **one line per ticket** with ticket number, claim number, **every machine's model**, parts count, customer, when it opened, and where it stands ("Pending with Arjun (2 of 4 parts)"). Each line has **Chat** and **View details**. Search and Open / Closed / All filters are above it.

**View details** opens a side panel: the claim, customer and every machine (serial, install date, installed by, photo), every part under its machine with photos, the supplier and quote lines (Arjun and Management only), and the full **timeline** of who did what and when. Claims also get **Add part** and **Close ticket** here.

### 4.3 Supplier master (Arjun and Management)

What each supplier said and what is still owed, in groups: Supplier's answer needed, Agrees: sent from stock (waiting for the supplier's part), Agrees: not in stock (waiting), Disagrees: send a quote, waiting for the customer, customer accepted (buy the part), ordered (waiting for the part), ready to send, and Done. An **All suppliers** filter narrows it to one supplier, and **Usual suppliers** lists the machine-to-supplier memory.

### 4.4 Team (admins)

Add a person (username, name, role, and a **branch** for Claims users, admin yes/no). Edit a name, role, branch or admin status. **Reset password** (gives a one-time temporary password and signs them out everywhere). **Sign out everywhere**. **Disable** (instant sign-out; their history stays under their name) and **Enable**. You cannot disable yourself or remove the last admin. A username cannot be changed in the app.

### 4.5 Account menu

Everyone: **Change password** (needs the current one; signs out other devices) and **Sign out**. Signing out removes the saved data from that device and warns first if actions were not yet sent.

---

## 5. Business rules, in one place

- Only **Claims** raise requests, receive, fit, flag wrong, cancel, close, answer quotes and ask for dispatch. Only **Spares** answer stock, record the supplier's answer, quote, order, dispatch, set dates, confirm returns. Both can chat.
- A request needs: ticket ID, claim number, customer (name, phone, company, address), at least one machine (model, serial, installation date) with at least one part (name, number, 2 to 3 photos). Adding to an existing ticket needs only the machines/parts.
- **Ticket IDs are unique across branches.** A branch cannot touch another branch's ticket.
- **24 h clock:** starts at server receipt, stops at Arjun's first answer (in stock or not in stock). It drives the "Past 24 h" tile, the red late marker and the 30-day on-time figure. Cancelled requests do not count against Arjun.
- **Supplier gate:** dispatch and dispatch date need the supplier's answer. If the supplier disagrees, they also need an accepted quote. Buying (Place order) is only for a disagreed claim with an accepted quote, and needs a PO number and a source. Replacement parts are exempt from all of this.
- **Replacement gate:** a replacement cannot be dispatched or scheduled until the wrong part is back and confirmed.
- **Cancel:** a branch can cancel a part only before Arjun answers. A declined quote also cancels.
- **Close:** at least one part fitted, and every part fitted, returned or cancelled. A ticket where everything is cancelled (or returned with no replacement and nothing fitted) **closes by itself** as "Closed · cancelled". Adding a part or a wrong part reopens a closed ticket.
- Photos are shrunk on the phone and kept small (about 330 KB at most each).

---

## 6. Architecture

```
 PHONE / PC                                              CLOUDFLARE (free plan)
┌─────────────────────────────────────────┐            ┌──────────────────────────────────────┐
│ Installed web app (PWA)                 │   HTTPS    │ Worker                               │
│  app.js   screens, offline, sync, chat  │ ─────────► │  worker.js  API, photos, push        │
│  core.js  THE RULES  ◄── same file ─────┼────────────┼─►auth.js    accounts, sessions, admin│
│  style.css                              │  /api/...  │  core.js    THE RULES (final judge)  │
│  IndexedDB: events, outbox, photos,     │            │         │                            │
│   session, cursor, marker, chat "seen"  │            │         ▼                            │
│  sw.js: offline files, push alerts      │            │  D1 database (SQLite)                │
└─────────────────────────────────────────┘            └──────────────────────────────────────┘
```

### Event sourcing

Every action is a **command** (an append-only line). The state of every ticket and part is **worked out by replaying them** (`fold`). That gives the timeline for free and makes corruption by editing impossible. No API edits or deletes events.

### One rules file, two places

`public/core.js` runs in the browser (so people can work offline) **and** on the server (the final judge, so a modified device cannot cheat). It holds: the action table (who may do what, and when), the stage wording, supplier memory, alert lists, and branch checks.

### Sync

1. An action is checked on the device, saved to the **outbox**, and the screen updates at once ("Waiting to sync").
2. Photos upload first (retried in turns), then the actions: up to 50 per call to `/api/sync`, with the device's **cursor** (the last event number it has).
3. The server checks every action again with the same rules. It sets `by`, `role` and the branch from the session (a device cannot choose them), clamps the time to its own, and stamps the receive time. Valid actions are stored; invalid ones come back with a reason (shown as a red notice).
4. The server returns every event after the cursor (up to 2,000 per call), filtered to the user's branch for Claims, with supplier details removed for Claims. The device merges them and rebuilds.
5. Triggers: right after an action, when the connection returns, when the tab is shown again, every 20 seconds, and **Sync now**.

Duplicate retries are harmless: every action has a unique id and the database refuses repeats.

### Branch filtering

Every stored event carries the **branch of the ticket it concerns** (set by the server, not the device). A Claims user is sent only events of their own branch. Because the rules replay per ticket, a branch's filtered history is complete for its own tickets.

### The "data version" marker

The server holds a marker (`meta` table, key `epoch`). Each device remembers the one it last saw. If it differs (for example after a deliberate wipe), the device drops its saved copy and downloads the record again, keeping any actions not yet sent. This stops deleted tickets lingering on screens.

### Offline and the app shell

The service worker (`sw.js`) caches the app files, serving the saved copy first and refreshing in the background. **Raise `VERSION` in `sw.js` on every deploy that changes `public/`**, otherwise devices keep the old files. Because of this, a new version is normally picked up on the second open.

### Push alerts

Web Push with VAPID keys. The push carries **no data**: it only wakes the device. The service worker asks the server what is new (using the device's own session) and shows the message. No encryption layer is needed, and no personal data passes through the phone makers' push services. Subscriptions are stored per device in `push_subs` (the address only), limited to known push services, and removed when a device unsubscribes or a person is disabled.

### Server lightness

When an action is checked, the server rebuilds state from the stored events. Chat messages are **left out of that rebuild** (they never affect it), so a busy chat adds no cost there.

### Stack

Plain JavaScript, no framework, no build step. Cloudflare Workers, D1 (SQLite) and static assets; IndexedDB and a service worker on the device.

---

## 7. Data and security

### Where the data lives

One D1 database, `parts-desk`, in the Asia-Pacific region. Each device also keeps a working copy in its browser (not a backup).

| Table | Holds |
|---|---|
| `events` | The permanent log: every action and chat message. Never edited or deleted by the app. |
| `images` | Photos: small JPEGs stored as text, added only. |
| `users` | Accounts: username, name, role, branch, admin, password hash, active, lockout counters. |
| `sessions` | One row per signed-in device: only a hash of its token. |
| `push_subs` | One row per device that asked for alerts while closed. |
| `meta` | The data version marker. |

### What is protected, and how

| Concern | How |
|---|---|
| Who did it | The server decides `by`, `role` and branch from the session. A device cannot choose them. |
| Permissions | Enforced by `core.js` on the server for every action. Hiding a button is only a convenience. |
| Branch isolation | Claims users only receive and can only act on their own branch (also for downloads and alerts). |
| Supplier privacy | Supplier names, references, notes, PO numbers and prices are **blanked on the server** before anything is sent to a Claims user (sync and downloads). They still see the quote price and its state, and that the supplier disagreed (the quote implies it). Their timeline says "a supplier". |
| Passwords | Salted PBKDF2-SHA256, 100,000 rounds. Never stored in plain text. A new account or reset starts with a one-time temporary password. |
| Sessions | A random token; the server keeps only its SHA-256. Disabling, resetting or signing out deletes the session, so access ends at once. 90 days sliding. |
| Guessing | 8 wrong passwords lock the account for 15 minutes. A wrong username takes as long as a wrong password. |
| Shared devices | If a different person signs in on a device, the previous person's saved data and unsent actions are wiped first. |
| Junk input | Strings are cut at 500 characters, arrays at 50, depth at 8. Photos must be small JPEGs. Push addresses must be known push services. |
| Injection | The screens never use `innerHTML`. All text is inserted as text. |
| Time | An action's time cannot be later than the server's. |
| Transport | HTTPS only. |

Not protected: a password is only as safe as the person keeping it. Reset it from the Team tab as soon as it may have been shared.

### Secrets and configuration

- `VAPID_PRIVATE` (secret in Cloudflare): the push signing key. Losing it means all devices must turn alerts off and on again.
- `VAPID_PUBLIC` (a plain variable in `wrangler.toml`): its public half.
- No other secrets. Accounts live in the database.

---

## 8. Reference: actions, endpoints, tables

### 8.1 Actions (commands)

All are checked by `core.js`. "Who" is the role.

| Action | Who | Allowed when the part is | What it does |
|---|---|---|---|
| `ticket.request` | Claims | n/a | Creates a ticket (or adds machines/parts to one) |
| `ticket.msg` | Claims or Spares | n/a (ticket exists) | A chat message |
| `ticket.close` | Claims | all parts done | Closes the ticket |
| `part.in_stock` / `part.not_in_stock` | Spares | requested | The first answer; stops the 24 h clock |
| `part.confirm` / `part.query` | Spares | before dispatch | Confirms the part, or asks a question |
| `part.reply` | Claims | before dispatch, a question open | Answers the question |
| `part.sanswer` | Spares | before dispatch (not a replacement) | The supplier agrees or disagrees; name, ref, note |
| `part.sreceive` | Spares | any live status, supplier agreed | The supplier's part arrived (becomes stock if there was none) |
| `part.quote` | Spares | before dispatch, supplier disagreed | Sends a price |
| `part.quote_reply` | Claims | a quote waiting | Accepts, or declines (the request ends) |
| `part.supplier` | Spares | not in stock, ordered | Logs a supplier contact |
| `part.order` / `part.order_update` | Spares | requested/not in stock; ordered | Buys the part (PO, source); updates PO/date/tracking |
| `part.arrived` | Spares | ordered, or not in stock | Part is now in stock |
| `part.dispatch_request` | Claims | in stock | Asks Arjun to dispatch |
| `part.dispatch_date` | Spares | in stock | Gives the dispatch date |
| `part.dispatch` | Spares | in stock | Dispatches to the branch |
| `part.received` / `part.fitted` | Claims | dispatched; dispatched or received | Received; fitted |
| `part.wrong` | Claims | dispatched, received, fitted | Flags wrong, with an optional replacement |
| `part.return_sent` / `part.return_confirmed` | Claims / Spares | wrong | Sent back; return received |
| `part.cancel` | Claims | requested | Cancels the request |

Part statuses: requested, in stock, not in stock, ordered, dispatched, received, fitted, wrong, returned, cancelled.

### 8.2 Endpoints (all JSON, `x-key` header carries the session token)

| Endpoint | Purpose |
|---|---|
| `POST /api/login` | Username + password in, session token out |
| `GET /api/me` | Who am I, plus the list of people |
| `POST /api/logout`, `POST /api/password` | Sign out; change own password |
| `POST /api/sync` | Send actions, receive new events (and the data version marker) |
| `GET /api/export` | The full log (supplier details removed for Claims) |
| `GET/POST /api/image` | Fetch a photo; add a photo (Claims and Spares) |
| `GET /api/push/key`, `POST /api/push/subscribe`, `POST /api/push/unsubscribe` | Alerts |
| `GET /api/admin/users`, `POST /api/admin` | Team management (admins only) |

Anything else under `/api/` returns 404. Anything else serves the app files.

### 8.3 Files

```
public/
  index.html            page shell
  app.js                screens, offline storage, sync, alerts, login, team, chat
  core.js               THE RULES (shared with the server)
  style.css             the design (light and dark)
  sw.js                 service worker: offline files, push alerts. Holds VERSION
  manifest.webmanifest, icon-192.png, icon-512.png   (installable app)
src/
  worker.js             the API: sync, export, photos, push
  auth.js               accounts, sessions, admin
schema.sql              all tables (fresh install)
migrations/             changes for databases made earlier (001 branches, 002 data marker)
users.mjs               first-time and emergency account tool
test/core.test.mjs      automated tests of the rules
wrangler.toml           Cloudflare settings
```

---

### 8.4 Benky and Juita claims, and handing a claim to the branch

**Since the order/Benky release, Benky and Juita claims are ordinary claims: Arjun handles them exactly like every other claim** (24 h clock, stock answer, supplier answer, dispatch, chat, alerts, returns). The brand on a machine is just information.

- **One-time switch.** The first time anyone syncs after this version is deployed, the server writes one action to the log, `sys.benky_release` (actor `system:migration`; no account can have that name, and nobody can send it). It converts every Benky/Juita part that is still waiting (status "requested") into an ordinary claim with a **fresh 24 h clock from that moment**. Parts the branch had already received, fitted or cancelled are left exactly as they were, and nothing is deleted or edited: the switch only **adds** one event. Before that event exists the old rule still applies, so every old action replays exactly as before.
- **Arjun can still hand a claim to the branch.** On a waiting claim (not a replacement for a wrong part) Arjun has **Let the branch handle this** (with an optional note). The claim leaves his lists into "Handled by the branch", and the branch works it as Benky claims used to be worked: **Mark received**, **Fitted, machine running**, or cancel, with no dispatch and no 24 h clock. The branch is alerted. Until the branch acts on it, Arjun can open it and press **Take it back**; it returns as an ordinary claim with a fresh 24 h clock. Once the branch has marked it received, it stays with the branch.
- **Enforced in the rules** (`core.js`): while a claim is with the branch, any other Spares action on it is refused ("Take it back first").
- Actions: `part.delegate`, `part.reclaim`, `sys.benky_release`.
- **The 24 hour clock restart.** When the claim steps were reworked, the server wrote a second one-time action, `sys.renew_clock` (same safe rules: it only ever **adds** an event, once). Every claim still waiting for Arjun (status "requested") gets a fresh 24 hours from that moment, so claims that were long overdue under the old steps are treated as new. Parts Arjun had already answered are not touched; they show "Check this claim" so he can give a better reply under the new steps.

### 8.5 Chat and replies, notes
- Branch can reply to Spares on a part whenever Spares has written about it (a question or a confirmation), in any live status.
- A new chat message alert names the ticket ("Hamid: new chat message on TKT-1212"). Always check the ticket id in the chat window title before typing: each ticket has its own chat, and a message sent in another ticket's window will not appear in the first one.

### 8.6 Order master (branches ask Delhi, Delhi asks Arjun)
A third tab, separate from claims. It has no ticket or claim number and does not touch the claim rules. Files: `public/orders.js` (rules), `public/orders-ui.js` (screens). `core.js` only passes it actions whose type starts with `ord.` or `pl.`. Every order has a short code (ORD-XXXXX), a **Type** (PO or Stock), a PO number (PO only), a customer (PO only, collapsed, only the name is required) and notes. Lines have a part number or part name, a quantity and an optional machine (copied down from the line above).

**Who is who.** Head Office is the Claims account of the **Delhi** branch. Branches are the other Claims accounts. Arjun is Spares. Management is read-only. Boxes that suggest values (supplier, part, machine, arrival place) also accept anything typed.

**A. A branch asks Delhi (a "request").** The branch enters only what it is short of. Delhi answers per part: **how many it has in stock now**, whether to **ask Arjun for the rest** (the branch only ever reads "coming later"), and the **price each**, plus dispatch details. The branch then **accepts the price, which also asks Delhi to dispatch**, or declines (Delhi can answer again, or cancel). Delhi dispatches in as many partial steps as needed ("Mark dispatched": from stock, or the bought parts once they arrive); the branch confirms what it receives ("Mark received", partial too). The top of the card reads like "22 parts · 15 from Delhi stock · 5 asked of Arjun · 2 not available", with "supplied N of M · received K". A branch can cancel its own request until something was sent; Delhi can also cancel parts. Delhi can revise its answer until the branch accepts.

**B. Delhi asks Arjun (a purchase order).** Either Delhi raises one itself (**New order for Arjun**: it says how many come from its own stock; Arjun is asked only for the rest) or it is made from a request by **Ask Arjun for the rest**: a separate order linked to the request, which belongs to Delhi's branch, so **branches never receive it**. Arjun enters supplier, **supply price** and **quote price** per part; Delhi approves or rejects (reject sends it back for a requote); Arjun gives the purchase number, where it arrives and a tentative date; Delhi marks the parts supplied (for a request, from the request). Arjun's order is finished once Delhi has passed everything on to the branch.

**Privacy.** Only Arjun ever receives a supplier name or supply price. Delhi and Management get the quote price; a branch gets only Delhi's own price and the dispatch/receipt steps, never anything of Arjun's side. This is enforced in what the server sends (`redact` in `orders.js` is an allow-list, and the SQL scope in `worker.js` decides who gets which actions), not just on screen. Management also cannot see supplier prices, and Arjun's price-list rows are sent to Arjun only. Branch requests are sent to Delhi, Management and Arjun's device (Arjun's list hides them and he is not alerted).

**Supplier master (Arjun only): the supplier mapping and price memory.** Which supplier gives which part, at what price, and **the date it was quoted** (day, month and year). Prices come from the claim on a supplier (when Arjun gives the price the supplier quoted), from order quotes, and from **Add a price** (he can date it earlier if the supplier quoted it before). **A price never expires**: it stands until the supplier tells you it has changed. The same price entered again changes nothing and keeps its original date, so everyone can see how long it has stood; a new price is added as a newer line, shows what it was before ("Changed, was ₹5") and the old one stays in the history. Search by part number (dashes, spaces and capitals ignored), part name or supplier. When Arjun raises a claim on a supplier or quotes an order, the prices on record for that part are shown, one tap to use, so he never has to ask the supplier for the same price twice. Only Arjun sees it: Delhi, Management and branches never receive a supplier price.

**Management.** Sees every order read-only in Order master. The **Overview** tab shows the claims overview on top and an **Orders overview** below it: open orders, branch requests open, waiting for Delhi to answer, waiting for a branch to accept, waiting for Arjun's price, quotes waiting for Delhi, approved and to purchase, purchased and arriving, completed in the last 30 days, requests per branch, and the oldest open orders.

**Alerts.** Delhi: a new request, a quote ready, purchase details, a branch accepting, declining or cancelling. Arjun: a new order, an approval or rejection, a cancellation. A branch: Delhi's answer, a dispatch, a cancellation.

**Not in this version:** editing a line (cancel the part and add it again), chat between Delhi and Arjun, several Delhi people with different powers (any Claims account of the Delhi branch is Head Office).

**Actions:** `ord.create`, `ord.answer`, `ord.accept`, `ord.decline`, `ord.escalate`, `ord.quote`, `ord.approve`, `ord.reject`, `ord.purchase`, `ord.supply`, `ord.receive`, `ord.cancel`, `pl.add`. Who may do each is checked by the server (and by the app before sending); history is replayed without those checks, which is how every device always reaches the same state.

## 9. Running it: deploy, accounts, backups, wiping

Commands are run in a terminal in the project folder (Node.js installed, signed in with `npx wrangler login`).

### 9.1 Deploying a change

1. Edit files in `public/` or `src/`.
2. If anything in `public/` changed, raise `VERSION` in `public/sw.js` (`pd-19` to `pd-20`).
3. `npm test`.
4. **Back up first** (see 9.3) when the change touches how data is read.
5. `npx wrangler deploy`.

Devices pick it up the next time they open the app with a connection (usually on the second open). If the change needs a database change, run that **first** (see 9.5), then deploy.

#### 9.1a Releasing the Order master and Benky/Juita change (no database change needed)
This release changes **no table**. The one new record is the switch event described in 8.4, which the server adds by itself.

1. **Back up production** (nothing is changed by this): `npx wrangler d1 export parts-desk --remote --output=../backups/before-orders-YYYY-MM-DD.sql`. Keep the file. It holds every claim, account and photo.
2. **Check that backup against this version**: `node tools/check-backup.mjs ../backups/before-orders-YYYY-MM-DD.sql`. It changes nothing; it lists the claims that will move to Arjun and proves no ticket or part is lost or altered. It must end with **OK**.
3. `npm test` must end with ALL PASSED, BENKY PASSED, SIMPLE PASSED, ORDERS PASSED and REQUESTS PASSED. The check in step 2 now also proves the clock restart (it changes only the clock of waiting claims).
4. `npx wrangler deploy`. Do it at a quiet moment.
5. **Right after, check**: sign in as `manager`: the Overview shows the claims on top and "Orders overview" below; **Claim master** still shows every ticket. Sign in as `arjun`: the waiting Benky/Juita claims are now in "Respond now". Sign in as `delhi`: the **Order master** tab. Sign in as a branch: **Order master**.
6. Take another backup after a day of use (9.3).

**If something looks wrong:** nothing was deleted, so no data is lost. Run `npx wrangler rollback` to put the previous version back. The old version ignores the new actions (it shows the Benky claims as branch-handled again and does not show orders), and everything returns when you deploy again. To go back to the exact data at step 1, a backup can be restored (9.3).

### 9.2 Accounts

Day to day, use the **Team** tab. From a terminal (first accounts, or if every admin is locked out):

```
node users.mjs add <username> "<Full name>" <service|spares|manager> [admin] [--branch <id>] --out accounts.sql
node users.mjs reset <username> --out accounts.sql
npx wrangler d1 execute parts-desk --remote --file=accounts.sql
```

It prints a one-time temporary password. A Claims user needs `--branch` (bangalore, delhi, tirupur, chennai or ludhiana). Delete `accounts.sql` afterwards: it contains password hashes.

**Two admins are safer than one.** The app will not let you disable or demote the last admin.

### 9.3 Backups

| What | How | Contains |
|---|---|---|
| Spreadsheet | Overview > **Download CSV (Excel)** | One row per part, with machine, dates, times. Branches get no supplier details. |
| Log | Overview > **Download full backup** | Every action as JSON. **No photos, no accounts.** |
| Everything | `npx wrangler d1 export parts-desk --remote --output=backup.sql` | All tables, photos and accounts. Keep it private. |

Do the "Everything" backup monthly and keep it somewhere safe (not only on one PC). Cloudflare's own point-in-time restore (D1 Time Travel) is also on; check its retention on Cloudflare's pages.

**Restoring:** run a backup `.sql` into a fresh or emptied database with `npx wrangler d1 execute <db> --remote --file=backup.sql`. Because state is replayed from the log, history is preserved.

### 9.4 Wiping the data (only on purpose)

Never delete events on the live system for testing. If you really must (for example to start fresh), take a full backup, then change the data version marker **in the same step**, so every device drops its old copy:

```
npx wrangler d1 execute parts-desk --remote --command "DELETE FROM events; DELETE FROM images; UPDATE meta SET value = 'e' || strftime('%s','now') WHERE key = 'epoch'"
```

Skipping the marker leaves deleted tickets on screens, and actions on them fail with "Part not found".

### 9.5 Setting up from nothing

1. Install Node.js. Create a free Cloudflare account.
2. `npm install`, `npx wrangler login`, `npx wrangler d1 create parts-desk`. Put the printed `database_id` into `wrangler.toml` (keep the binding name `DB`).
3. `npx wrangler d1 execute parts-desk --remote --file=schema.sql` (this creates every table, including the marker). The files in `migrations/` are only for databases made before those features existed.
4. Create push keys (for phone alerts). This prints a public and a private half:

   ```
   node -e "const c=require('crypto');const {privateKey}=c.generateKeyPairSync('ec',{namedCurve:'P-256'});const j=privateKey.export({format:'jwk'});console.log('PUBLIC',Buffer.concat([Buffer.from([4]),Buffer.from(j.x,'base64url'),Buffer.from(j.y,'base64url')]).toString('base64url'));console.log('PRIVATE',JSON.stringify({kty:'EC',crv:'P-256',x:j.x,y:j.y,d:j.d}))"
   ```

   Put the PUBLIC value (87 characters) in `wrangler.toml` as `VAPID_PUBLIC`. Store the PRIVATE value as the secret: `npx wrangler secret put VAPID_PRIVATE` and paste it when asked (use a Unix-style shell, as Windows PowerShell can add invisible characters when piping). Keep a copy of the private value somewhere safe: if it is lost, every device must turn alerts off and on again.
5. `npx wrangler deploy`. It prints the app address.
6. Create the first accounts (9.2), including an admin.

### 9.6 Trying it on your own computer

```
npx wrangler d1 execute parts-desk --local --file=schema.sql
node users.mjs add ... --out local.sql      (as in 9.2)
npx wrangler d1 execute parts-desk --local --file=local.sql
npx wrangler dev
```

Open http://localhost:8787. Use a throwaway local database, never the live one.

### 9.7 Tests

`npm test` runs five suites: the claim rules through every flow (the four supplier situations, quotes, wrong parts, branches, required fields, chat, supplier memory, the data marker); `benky.test.mjs` (the one-time switch on every kind of existing part, delegating and taking back, and that old history replays the same); `simple.test.mjs` (the claim flow: consumable and warranty decision and the 24 hour clock, billed parts, the supplier claim after supply, absorbed cost, the borrowed-machine refit, warranty years, dispatch with courier and tracking, who sees prices and costs, the dated supplier price memory); `orders.test.mjs` (Delhi's orders to Arjun, the price list, privacy); `requests.test.mjs` (a branch's request, Delhi's answer, partial supply from stock and from Arjun, accept/decline/receive, cancellations, and exactly what each person's device receives). Run it before every deploy.

`node tools/check-backup.mjs <backup.sql>` checks a database backup against the current rules (see 9.1a).

---

## 10. Troubleshooting

| Symptom | Cause and fix |
|---|---|
| Users still see old screens after a deploy | `VERSION` in `sw.js` was not raised. Raise it and deploy again. Otherwise open the app a second time. |
| "Wrong username or password" | Usernames are lower case and passwords are case-sensitive. Temporary passwords work once. An admin can reset it. |
| "Too many wrong attempts" | 15-minute lock. Wait, or an admin resets the password. |
| Someone is suddenly on the sign-in screen | Their session ended (disabled, password reset or changed elsewhere, or 90 days unused). Sign in again. Unsent work for the same person is kept. |
| Red notice "was not accepted by the server" | The rules refused it, usually because someone else acted first. Read the reason and repeat if needed. |
| "Part not found" on a ticket that no longer exists | The server's data was reset without changing the marker. Run the marker step in 9.4, then open the app twice. |
| Dispatch greyed out | The reason is written beside it: supplier's answer missing, no accepted quote, or the wrong part not yet returned. |
| No alerts when the app is closed | The device has not allowed notifications or has not turned Alerts on; or an iPhone app not added to the Home Screen; or battery savers (set the app to unrestricted battery). |
| A photo shows "not available yet" | It is still uploading from the sender's device, or that device has been offline. The viewer retries for a short while. |
| First load of a brand-new address fails with a security error | A new workers.dev address can take a few minutes to become ready. Retry. |
| Password set with PowerShell piping does not work | Windows PowerShell can add invisible characters. Set secrets from a Unix-style shell or from a file. |

---

## 11. Limits, costs and what to watch

**Cost today: nothing.** It runs on Cloudflare's free plan, with no card. No part of the app calls a paid service. Alerts use the push services built into the browsers, free of charge.

Free-plan limits as known when this was written (they can change; check Cloudflare's pages):

| Limit | What uses it |
|---|---|
| ~100,000 requests a day | Mostly the 20-second background check on each open device (about 4,300 a day per device). Chat adds about two requests per message. |
| ~100,000 database writes a day | About 4 per action or message. |
| ~5 million database reads a day | **The one to watch**: every action scans the stored event history to re-check the rules (chat excluded from the processing, but the rows are still scanned). |
| ~10 ms processing per request | Password hashing was tested at full strength and fits. |
| 5 GB database | Photos are the bulk (about 150 to 300 KB each): tens of thousands fit. |

Watch the numbers every few months: Cloudflare dashboard > Workers & Pages > parts-desk > Metrics, and Storage > D1. **If daily database reads pass about 1 million, plan the snapshot improvement (section 12).** The paid Workers plan is about $5 a month if ever needed; nothing in the design blocks moving.

Other limits:

- Two people acting on the same part within the same second can both succeed. The log is replayed in server order and the later action is skipped, but its author is not told.
- The first sign-in on a device needs a connection.
- An unsent action uses the device clock for "when it happened" (never later than the server's).
- "Read" status of chat is per device.
- A username cannot be changed after creation (it is the name stamped on every action).
- The full-log backup file (JSON) has no photos or accounts; use the database export for those.

---

## 12. Ideas for later

1. **Late supplier flag:** mark claims waiting for a supplier more than a set number of days.
2. **One list per supplier:** a button that copies all of one supplier's pending claims (ticket, part, serial, photo links) for a single email.
3. **Warranty check:** installation dates are already recorded; warn when a claim is probably out of warranty (needs the warranty length).
4. **Snapshots / chat-only lookup:** keep a saved state so actions stop scanning the whole log. About a day of work, needed only if reads approach the limit.
5. **Credit-note tracking:** note the supplier's credit note or replacement reference against each agreed claim.
6. **Own domain:** for example `parts.company.com` instead of the workers.dev address (only the domain name costs money).
7. **Photos in chat** (would need more storage thought).

---

## 13. Deployment record

| Item | Value |
|---|---|
| App address | https://parts-desk.your-account.workers.dev |
| Hosting | Cloudflare Workers (free plan), worker name `parts-desk` |
| Database | D1 `parts-desk`, id `00000000-0000-0000-0000-000000000000`, Asia-Pacific. Binding name `DB` (the code expects it) |
| Static files binding | `ASSETS` |
| Secret | `VAPID_PRIVATE` |
| Variable | `VAPID_PUBLIC` (in `wrangler.toml`) |
| App version (cache name) | `pd-19` |
| Branches | Bangalore, Delhi, Tirupur, Chennai, Ludhiana |
| Accounts | `manager` (admin), `arjun` (Spares), `bangalore`, `delhi`, `tirupur`, `chennai`, `ludhiana` (Claims) |
| Backups taken | before branches (2026-10-15), before handover (2026-10-16), kept by the previous owner |
| Handed over with | an empty record: no tickets, chat or photos |

**To keep safe:** the Cloudflare account login (it owns the app and the database), the admin password, and the monthly database backups. Nobody else can reach the data without them.

## 8.7 Two people in Spares (Arjun first, Dev second)

Rights belong to the **role**, not to a person, so Dev is simply a second login with the Spares role (add him in the Team tab). He sees and can do exactly what Arjun does, including supplier prices and costs. There is no "on leave" switch and no assignment: whoever is at work picks the claim up.

- **Priority.** The Spares person who was added first (Arjun) is the first priority, the next (Dev) the second. The app works this out from the date each login was created; no name is written in the code.
- **Wording.** A claim that nobody has touched says "Pending with <first priority>". Once someone from Spares acts on it, every screen names that person ("In progress · acknowledged by Dev"). Order wording ("Waiting for <name>'s price") uses the first priority person. History lines never carry a name of their own; the screen prints who did each one.
- **Handled by.** The claim list shows "handled by <name>", the claim card shows "Handled by", and an order's History line says "last handled by". This is read from the timeline, so nothing is stored and no old claim changes.
- **Alerts** go to every Spares login, so a request is not missed when one of them is away. If both press a button on the same claim, the server accepts the first and tells the second it has already changed.

## 8.8 Order steps, shipment arrival, and deleting tickets

**Order master, Delhi to Spares.** Each part Spares is asked for goes through fixed steps, in this order:
1. **Asked the supplier** (`ord.sourcing`): Spares records which supplier was asked. The order then reads "With the supplier". A quote cannot be sent before this (the server refuses it). Delhi only ever sees that the part is with the supplier, never the name.
2. **Quote** (`ord.quote`): Spares enters the supplier's price (private) and the quote price Delhi sees.
3. **Delhi answers**: **Approve**, **Do not accept**, or **Cancel**. "Do not accept" (`ord.reject`) closes those parts with the reason; there is no requote and no discount round. If Delhi still wants them, it raises a new order.
4. **Purchase details** (`ord.purchase`), then **Shipment received today** (`ord.arrived`) once the shipment reaches the port. Until Spares presses it, **nobody can mark the bought parts supplied or dispatched** (the server refuses), so the branch cannot be told "received" before the parts really are in hand.
5. Delhi marks the parts supplied (or dispatched to the branch), and the branch confirms received.

Old history replays unchanged: the new refusals apply only to people's new actions, never when an old event is replayed.

**Deleting tickets (Management only).** For clearing training and test tickets. It never erases: the ticket, its parts and its timeline are set aside in a removed list and can be restored.
- A **closed or cancelled** ticket is removed at once (`ticket.remove`), with a written reason.
- An **open** ticket is first offered to its branch ("Management wants to delete this ticket: <reason>"). Only that branch can answer: **Approve deletion** removes it, **Keep ticket** leaves it as it is (Management is told and may ask again). Other branches never see the request.
- Management has a **Removed** filter on the Claim master with a **Restore** button for each. A ticket cannot be restored over a new ticket that reused its number.

## 8.9 Money in more than one currency

- **Supplier prices are stored exactly as the supplier gave them.** The price box has a currency next to it: INR, USD, RMB, EUR, RUB, UAH, TWD, or any other 2 to 4 letter code typed in. This applies to the supply price in an order quote, to the price in "Raise with the supplier" on a claim, and to a price added by hand in Supplier master. "CNY" is treated as RMB.
- **What a customer, Delhi or a branch is quoted is INR or USD** (INR is the default, since it is the usual case): the quote Arjun sends Delhi, the customer price on a billed claim, and Delhi's price to a branch.
- **Nothing is ever converted.** The app has no exchange rates. Arjun types the supplier's price in its own currency and types the quote himself. The quote number is copied from the supply price only when both are in the same currency.
- **Supplier prices keep their currency.** Supplier master shows each price with its currency ("RMB 1,200"). The same supplier and part priced in two currencies are two lines, and a price is only ever compared with an earlier price in the same currency ("was ..." never crosses currencies). The currency can be searched.
- **Old data is INR.** Every price and quote entered before currencies existed has no currency recorded and reads as INR, so nothing existing changes.
- **Privacy is unchanged.** The supplier, the supply price and the supplier's currency never reach Delhi, branches or Management; they see only the quote and its currency (INR or USD). Arjun's own purchase costs (what he paid) are still plain rupee amounts.

## 8.10 The search box

A search box sits in the header of every tab (press **/** to jump to it, **Esc** to clear it, arrow keys and **Enter** to open a result). It looks through everything that person's device holds:
- **Claims:** ticket number, claim number, customer name, company, phone, address, machine model and serial, brand, part names and numbers, chat messages, notes, branch, and the status text.
- **Orders:** PO number, order code, customer, company, parts, machine, branch, history; and for Spares the supplier.
- **Supplier prices (Spares only):** supplier, part number, part name, currency.

It forgives capitals, spaces, dashes and typing slips: "tkt 53541", "TKT-53541" and "53541" all find the same claim; "bharatt", "mohan lla", "mohanlal", "sunrse exports", "suction motr" find what was meant. Every word typed has to match inside the same claim or order, so adding words narrows the list. Numbers must match exactly (53542 never finds 53541), and one or two characters only match a whole word. Typing a ticket, claim or PO number exactly puts that item first. Each result says what it matched ("Matched customer Bharat"), and the group holding the best match is listed first. Opening a result opens the claim, or the Order master on that order, or the Supplier master.

Because the server only sends each role what it may see, the search cannot reveal anything the person is not allowed to see (a branch cannot find a supplier, Delhi cannot find supplier names, only Spares gets prices). The code is `public/search.js`; the box itself is outside the screens that are redrawn, so typing is never interrupted when new data arrives.

## 8.11 Inquiries, several suppliers, the parts board, and the company list

**Inquiry or order.** Every new request starts by choosing one. An **inquiry** only asks for a price: it goes ask the suppliers, then quote, and stops there. Nothing is approved, bought or supplied on an inquiry (the server refuses). An **order** is the real thing, as before. When the customer agrees, **Convert to order** (`ord.convert`) turns the inquiry into an order **without entering anything again**: on a Delhi inquiry the quotes already sent count as approved (Arjun now buys); on a branch inquiry Delhi's price counts as accepted, and anything Delhi asked Spares for is approved too. Delhi, or the branch that asked, can convert. Everything raised before inquiries existed is an order. The Order master has **Orders**, **Inquiries**, **Parts board** and **Companies** views.

**Several suppliers for one part.** "I asked the suppliers" takes as many names as Arjun asked (usually 4 or 5). In the quote, each part has a small table with one row per supplier: supplier, price, currency (any) and a note, plus a **best** button. He types his own quote (INR or USD); nothing is converted. The best offer becomes the supplier of the quote, and **every** offer goes into the price list. Offers, the suppliers asked and the best one are private to Spares; nobody else's copy carries them.

**One PO, several suppliers.** Each part keeps its own chosen supplier, so one PO can span suppliers. Purchase details and "Shipment received today" are recorded **per supplier**: Arjun gets one button for each supplier's approved parts, and one for each shipment on its way. Delhi sees "Purchased · arriving Chennai" or "Shipment arrived: Delhi to supply" per part, never the supplier. Delhi can supply only the parts whose shipment has arrived.

**The parts board.** One row per part across every order and inquiry the person can see: order or PO, branch, brand, part, quantity, status and who is waiting. Filter by branch, brand, status, or orders/inquiries; group by branch, brand or order. Each part has an optional **Brand** (plain text; if left empty the first word of the machine is used, so "Benky BK-200" counts as Benky). A Delhi order says which branch it is for (default Delhi); a branch's own request is that branch's.

**The company list.** Companies are learnt from every claim and order a login already holds, so nothing is typed twice: type a company name (or the contact) in a new claim or order and the contact, phone and address fill in; each can still be changed. The **Companies** view shows the list; a person can correct a company or add one before any order (`cm.save`), and that replaces what was learnt. Each login has its own list (a branch sees its own customers; Delhi sees those of the orders it handles; Spares and Management see theirs), so no customer details reach a login that did not already have them.

### 8.12 New and updated orders, shipments per part, status updates (pd-36)
- **What is new for me.** An order or inquiry whose last history line was written by someone else, and that you have not opened since, shows a highlighted card, an "Updated"/"New" chip with the last event, a count on the Orders / Inquiries buttons and on the Order master tab. Opening the card, "Got it" or "Mark all as seen" clears it. Kept per device (first open on a device marks existing orders as seen). Inquiries converted to orders show up in Orders as New.
- **Shipment received** is per part and dated: Arjun ticks the parts that arrived and the day; the rest stay on the way. Purchase details also let him tick which parts one purchase covers.
- **Update status** (Arjun on Delhi's orders, Delhi on a branch's request): quick status + note, for the whole order or ticked parts. It lands on the branch's request (alerted), the order card and each part. Contains nothing secret.
- Claims: delegated parts no longer count as "Needs you"; a replacement part waiting for stock, and branch-handled parts, are highlighted; closed tickets no longer inflate the badge.

### 8.13 Final decline, cost currency, Management alert, old claims (pd-37)
- A branch's Decline price closes the request. Delhi cannot answer, forward or convert it any more (Delhi can still cancel it).
- Arjun's own costs (check, part arrived, supplier claim settled) carry a currency. Branch and Management never receive the cost or its currency.
- Management is alerted in the app when a branch answers a delete request; a branch that keeps the ticket shows "Branch kept it".
- Old claims: "Supplier's part arrived" stays available after dispatch; an "on order" part checked later has "I have the part"; an old in-stock part with supplier source can still be raised with the supplier.

### 8.14 Two people at Delhi (pd-38)
Nikhil and Vivek are ordinary Delhi logins (service role, branch Delhi), same access. Order and request screens say "Delhi" until one of them has acted on that order or request, then they name the one who last did ("Waiting for Vivek to answer", "Accepted: Nikhil to dispatch"). The name comes from the order's history, so nothing is stored. Delhi as a place ("From Delhi stock", the Delhi branch) is unchanged, and so is everything Delhi can do. The server sends each person's branch for this.

### 8.15 Management deletes orders (pd-41)
Management gets Delete order on every order and inquiry (not on the order asked of Spares for a branch request: delete the request and it goes with it). A closed or cancelled order is removed at once. An open one shows "Management wants to delete this order" to Delhi (Delhi's own orders) or the branch that asked (branch requests), with Approve deletion and Keep order; Management sees the answer. Removed orders are listed under Removed with Restore, which brings back the order, the orders asked of Spares for it and their supplier prices. Delete needs a reason.

### 8.16 Editing orders and claims later (pd-42)
- `ord.edit` (orders.js): PO number, customer and notes any time; parts can be added, and an existing part fixed until it is quoted or supplied (Delhi's order) or until Delhi has answered (a branch's request). Who: Delhi, Spares (Delhi's orders), the branch that asked (its request), Management. Every edit is a line on the order's history.
- `ticket.edit` and `part.edit` (core.js): claim number, customer and notes; part name, number and quantity while the part is still "requested" (Spares must confirm a changed part again). Branch of the ticket, Spares (not branch-handled claims), Management. More parts are added with the existing "Add part".

### 8.17 Image requests and the Image desk login (pd-63)
- **New role `photo`** ("Image desk"), one or more per branch, created in Team like any user (a branch is required). It sees one screen: the image requests asked of its own branch. It can only send photos (`img.give`) and chat (`img.msg`); every other action is refused by the server.
- **Asking:** Spares (Arjun, Dev) presses "I need an image" on a claim part, on a line of Delhi's order, or in the Excel tables (Image column). `img.ask` goes to the part's branch: the claim's branch, or Delhi for Delhi's orders (the branch for an order made for a branch request). One open request per part. Spares closes it with "Got it" (`img.close`) and can ask again.
- **Data:** `state.imgReq[id]` holds the branch, a copy of the part details (so the Image desk never needs the claims or orders), the photos, the chat and the status (open, sent, closed). The server rewrites the branch and the copy from its own records when a request arrives.
- **Scope:** `scope()` in `src/worker.js` gives role `photo` only `img.%` events of its own branch. Photos still go through `/api/image`. Alerts: `ALERT_TYPES.photo` (and `img.give`, `img.msg` for Spares), mirrored in `public/sw.js`.
- UI: `public/imgdesk.js` (Image desk screen, Spares' "Image requests" tab, the request window). Tests: `test/imgreq.test.mjs`, plus a run of the real server and the real app (Image desk login, Arjun).

## 8.18 North and South desks, hubs, forwarding, image desks, deletion (pd-72, built, not yet released)
Everything here applies to claims, orders and requests made on or after **2 Dec 2026** (`HUB_FROM`); older history replays exactly as before.

**Regions.** North = Delhi, Ludhiana. South = Bangalore, Chennai, Tirupur (`REGION` in core.js). Each region has a **Spares desk**: North = the Spares logins with no branch (Arjun, Dev); South = a Spares login with branch Bangalore. A Spares desk acts only on its own region (North also on what South forwarded). The server checks it; the screens of a desk show only its region (`deskView`), and the South desk is also *sent* only south data (worker.js `scope`). North Spares still receive south claims in the data, but their screens hide them (known limit).

**Hubs.** A branch asks its **hub** first: Ludhiana asks Delhi (Nikhil, Vivek); Chennai and Tirupur ask Bangalore. Delhi and Bangalore are their own hubs (their claims go straight to their region's Spares). **Claims:** a part waits with the hub (`part.hub`, no 24 h clock, Spares cannot act or hear of it); the hub either sends it from its own stock (`part.hubship`) or forwards it to Spares with a remark (`part.forward`). **Orders:** a branch request belongs to its hub (`hubOfOrder`); only that hub answers it and asks its own region's Spares (`ord.escalate` makes the order for Spares under the hub). A hub also receives the claims and orders of the branches that ask it.

**South asks the North desk.** The South Spares desk can send a claim part (`part.escalate`) or an order (`ord.forward`) to the North Spares desk with a reason. The hub (Bangalore) still approves and receives an order. Prices follow the desk that quotes.

**Bangalore: one login, two desks (Rohan).** A Claims login for Bangalore marked "also answers" (`users.dual`, migration 003) shows a **Switch to Answer / Request** button. The device sends `x-mode: answer` and the server then treats the same login as a South Spares user; switching downloads afresh. Later the two can be split: create a second login (Spares, Desk = South) and un-tick the box.

**Image desks.** A request goes to the asker's **own** branch Image desk (Delhi staff and the North Spares desk: Delhi's desk; the South Spares desk: Bangalore's). Only when that desk cannot help, a **special request** (with a reason) goes to the fallback desk (`IMG_FALLBACK`: Ludhiana to Delhi, Chennai and Tirupur to Bangalore, Bangalore to Delhi). The asker also receives the answers (`p.from`). Claims staff and Spares can ask and chat; the Image desk can only give images and chat.

**Supplier master.** Two separate price lists, North and South (`region` on every price row; the server tags manual prices by the desk that entered them; the south list is stored under branch `*south`). **Management** has three tabs (Overview with a Claims | Orders switch and a North/South branch picker, Branches, Supplier master) and now sees supplier names, prices and costs everywhere; its Supplier master offers Price list (Merged, North, South) and the Supplier map. The Supplier map is the separate shared map page and is not split by region.

**Permanent deletion.** Whoever filled in a claim, an order or a manual price asks (`del.request`); Management approves or keeps it (`del.answer`; also **Approve all**). On approval the server copies the record and everything attached (history, chat, image requests, photos) to the hidden tables `purged` and `purged_images` (migration 004), removes it, and changes the shared marker so every device downloads afresh. Management can also **Delete permanently** directly, and **Delete all demo data** (Team tab, typed confirmation) clears every record but never the people. The archive tables are part of the daily backup; empty them with `DELETE FROM purged; DELETE FROM purged_images;` when sure.

**Before releasing:** back up, apply migrations 003 and 004 to the live database, then deploy. Tests added: hub, regions, orders-hub, imgroute, delete.
