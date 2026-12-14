// Management removes a supplier price for good (any source); Arjun cannot, and it does not come back.
import assert from "node:assert/strict";
import { fill } from "./fill.mjs";
import { emptyState, apply, validate } from "../public/core.js";
let n = 0; const t0 = Date.UTC(2026, 11, 10, 5, 0, 0);
const cmd = (by, role, type, p, min) => { n++; const at = t0 + min * 60000; return fill({ id: "pr" + n, type, p, by, role, at, sat: at, branch: null }); };
const s = emptyState(), ok = (c) => assert.equal(apply(s, c, true), "", c.type + " " + validate(s, c, true));
const add = { supplier: "Acme", number: "B-1", name: "Belt", qty: 1, price: 100, cur: "INR" };
ok(cmd("arjun", "spares", "pl.add", add, 0)); assert.equal(s.prices.length, 1);
const key = s.prices[0].key;
assert.match(validate(s, cmd("arjun", "spares", "pl.remove", { key }, 1), true), /Only Management/);
ok(cmd("boss", "manager", "pl.remove", { key }, 2)); assert.equal(s.prices.length, 0);
ok(cmd("arjun", "spares", "pl.add", add, 3)); assert.equal(s.prices.length, 0, "the same price does not come back");
ok(cmd("arjun", "spares", "pl.add", Object.assign({}, add, { price: 120 }), 4)); assert.equal(s.prices.length, 1, "a different price is a new one");
assert.match(validate(s, cmd("boss", "manager", "pl.remove", { key: "nope" }, 5), true), /not in the list/);
console.log("PRICE REMOVE OK");
