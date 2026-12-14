// New parts must carry a brand, a recommended quantity and how well they sell. The older tests were written before that, so they send
// their parts through fill(), which adds the three details when a test did not give them. detail.test.mjs checks the rule itself.
export function fill(c) {
  const add = (l) => { if (l && typeof l === "object") { if (!l.brand) l.brand = String(l.machine || "").trim().split(/\s+/)[0] || "Generic"; if (!l.recQty) l.recQty = 5; if (!l.sells) l.sells = "moderate"; } };
  if (c && c.p && (c.type === "ord.create") && Array.isArray(c.p.lines)) { c.p.lines.forEach(add); if ((c.p.kind === "po" || c.p.intent === "inquiry") && c.p.receivedAt == null) c.p.receivedAt = c.at; }
  if (c && c.p && c.type === "ord.edit" && Array.isArray(c.p.add)) c.p.add.forEach(add);
  return c;
}
