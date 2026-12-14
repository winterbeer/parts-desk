// Keeps the app itself available with no connection. Data lives in IndexedDB (see app.js).
// Bump VERSION whenever you change files in /public so devices pick up the update.
const VERSION = "pd-88";
const FILES = ["/", "/index.html", "/app.js", "/core.js", "/orders.js", "/orders-ui.js", "/replytime.js", "/delhi.js", "/claims-table.js", "/imgdesk.js", "/search.js", "/style.css", "/manifest.webmanifest", "/icon-192.png", "/icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/") || url.pathname.startsWith("/supplier-map")) return; // the supplier map is a live page in a frame: always fetch it fresh
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const hit = await cache.match(req, { ignoreSearch: true }) || (req.mode === "navigate" ? await cache.match("/index.html") : null);
    const net = fetch(req).then((r) => { if (r.ok) cache.put(req, r.clone()); return r; }).catch(() => null);
    return hit || (await net) || new Response("Offline", { status: 503 });
  })());
});

// Tapping an alert brings the app to the front.
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((cs) => { for (const c of cs) if ("focus" in c) return c.focus(); return self.clients.openWindow("/"); }));
});

// ---- Push: the server knocks (with no data), we ask it what is new and show a message. ----
// Same "what is for me" lists as the app (core.js ALERT_TYPES); keep in step if those change.
const ALERT = {
  photo: ["img.ask", "img.msg"],
  spares: ["img.give", "img.msg", "part.forward", "part.escalate", "ticket.request", "part.reply", "part.wrong", "part.return_sent", "part.dispatch_request", "part.quote_reply", "ticket.close_remark", "ticket.close", "ticket.msg", "part.cancel", "ord.create", "ord.escalate", "ord.approve", "ord.reject", "ord.cancel", "ord.convert", "ord.update", "ord.edit", "ord.msg", "ord.urgent", "ord.close", "ticket.edit", "ticket.urgent", "part.edit"],
  service: ["img.ask", "img.give", "part.forward", "part.hubship", "part.escalate", "part.in_progress", "part.in_stock", "part.not_in_stock", "part.order", "part.arrived", "part.dispatch", "part.dispatch_date", "part.quote", "part.query", "part.confirm", "part.return_confirmed", "part.delegate", "part.assess", "part.reclaim", "ticket.remove", "ticket.close", "ticket.close_remark", "ticket.msg", "ord.create", "ord.quote", "ord.purchase", "ord.arrived", "ord.answer", "ord.accept", "ord.decline", "ord.supply", "ord.cancel", "ord.convert", "ord.update", "ord.remove", "ord.edit", "ord.msg", "ord.urgent", "ord.close", "ticket.edit", "ticket.urgent", "part.edit"],
};
const LABELS = {
  "ticket.request": "New request", "part.in_progress": "In progress", "part.in_stock": "In stock", "part.not_in_stock": "Not in stock", "part.order": "Ordered", "part.arrived": "Arrived",
  "part.dispatch": "Dispatched", "ticket.msg": "New message", "img.ask": "Image needed", "img.give": "Image sent", "img.msg": "New message", "ticket.urgent": "Urgent flag", "ord.urgent": "Urgent flag", "ord.close": "Order closed", "ticket.close": "Claim closed", "ticket.close_remark": "Claim closed", "part.dispatch_request": "Dispatch requested", "part.dispatch_date": "Dispatch date set", "part.quote": "Quote", "part.quote_reply": "Quote reply", "part.wrong": "Wrong part", "part.return_sent": "Sent back", "part.return_confirmed": "Return confirmed",
  "part.query": "Question for you", "part.cancel": "Request cancelled", "part.reclaim": "Claim taken back by Spares", "part.reply": "Reply", "part.confirm": "Part confirmed", 
  "ord.create": "New order", "ord.quote": "Quote ready", "ord.approve": "Quote approved", "ord.reject": "Quote rejected", "ord.purchase": "Purchase details", "ord.cancel": "Order cancelled", "ord.escalate": "New order for Spares", "ord.answer": "Delhi answered your request", "ord.accept": "Price accepted", "ord.decline": "Price declined", "ord.supply": "Parts dispatched", "part.delegate": "Please handle this claim", "part.assess": "Claim checked: warranty decided", "ticket.close_remark": "Ticket closed with remark", "ticket.remove": "Management asks to delete a ticket", "ord.arrived": "Shipment arrived", "ord.convert": "Inquiry converted to an order", "ord.update": "Status update", "ord.edit": "Order edited", "ord.msg": "New message on an order", "ticket.edit": "Claim edited", "part.edit": "Part edited", "ord.remove": "Management asks to delete an order",
};
const kvGet = (db, k) => new Promise((res, rej) => { const q = db.transaction("kv").objectStore("kv").get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
async function whatsNew() {
  const generic = "Something new is waiting on your desk.";
  try {
    const db = await new Promise((res, rej) => { const r = indexedDB.open("partsdesk"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const [key, me, people, cursor] = await Promise.all(["key", "me", "people", "cursor"].map((k) => kvGet(db, k)));
    if (!key || !me) return generic;
    const r = await fetch("/api/sync", { method: "POST", headers: { "content-type": "application/json", "x-key": key }, body: JSON.stringify({ commands: [], cursor: cursor || 0 }) });
    if (!r.ok) return generic;
    const mine = ((await r.json()).events || []).filter((e) => e.by !== me.id && ((ALERT[me.role] || []).includes(e.type) || (me.role === "service" && e.type === "ticket.request" && e.branch && e.branch !== me.branch))); // a downstream branch asking its hub desk
    if (!mine.length) return generic;
    if (mine.length > 1) return mine.length + " new updates on your desk";
    const who = (people && people[mine[0].by] && people[mine[0].by].name) || "Someone";
    return who + ": " + (LABELS[mine[0].type] || "update");
  } catch (e) { return generic; }
}
self.addEventListener("push", (e) => {
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    if (wins.some((c) => c.visibilityState === "visible" && c.focused)) return; // the app is open in front: it pings by itself
    await self.registration.showNotification("Parts Desk", { body: await whatsNew(), icon: "/icon-192.png", badge: "/icon-192.png", tag: "parts-desk", renotify: true });
  })());
});
