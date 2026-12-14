// Which stored actions to remove when records are permanently deleted. Pure: it only decides; worker.js does the removing (after copying to the archive).
import { normTid, allParts } from "../public/core.js";
import { priceKeyOf } from "../public/orders.js";

/** requests: [{ kind: "ticket" | "order" | "price", ref }]. Returns the ids of the actions that belong to them. Never touches sys.* or del.* actions. */
export function purgeIds(cmds, state, requests) {
  const tids = new Set(), pids = new Set(), oids = new Set(), keys = new Set();
  for (const r of requests) {
    if (r.kind === "ticket") { const tid = normTid(r.ref); tids.add(tid); for (const x of allParts(state)) if (x.ticketId === tid) pids.add(x.id); }
    else if (r.kind === "order") { oids.add(r.ref); for (const o of Object.values(state.orders || {})) if (o.parent && o.parent.oid === r.ref) oids.add(o.id); for (const x of Object.values((state.removedOrders || {})[r.ref] ? [state.removedOrders[r.ref].order].concat(state.removedOrders[r.ref].kids || []) : [])) oids.add(x.id); }
    else if (r.kind === "price") keys.add(r.ref);
  }
  const rqs = new Set();
  for (const r of Object.values(state.imgReq || {})) { const s = r.snap || {}; if ((s.pid && pids.has(s.pid)) || (s.oid && oids.has(s.oid))) rqs.add(r.id); }
  const out = [];
  for (const c of cmds) {
    if (/^(sys\.|del\.)/.test(c.type)) continue;
    const p = c.p || {};
    const hit = (p.ticketId != null && tids.has(normTid(p.ticketId))) || (p.pid != null && pids.has(p.pid)) || (p.oid != null && oids.has(p.oid)) || (p.rid != null && oids.has(p.rid)) || (p.rq != null && rqs.has(p.rq))
      || (c.type === "pl.add" && keys.has(priceKeyOf(p.region === "south" ? "south" : "north", p.supplier, p.number, p.name, p.cur, p.price)));
    if (hit) out.push(c.id);
  }
  return out;
}
/** Every action except the system ones (used for "delete all demo data"). */
export const allIds = (cmds) => cmds.filter((c) => !/^sys\./.test(c.type)).map((c) => c.id);
/** The photo ids mentioned in some actions (in fields called img or images). */
export function imageIdsOf(cmds) {
  const out = new Set(), walk = (v, key) => { if (typeof v === "string") { if (key === "img" || key === "images") out.add(v); } else if (Array.isArray(v)) v.forEach((x) => walk(x, key)); else if (v && typeof v === "object") for (const k of Object.keys(v)) walk(v[k], k); };
  for (const c of cmds) walk(c.p || {}, "");
  return out;
}
