import { test } from "node:test";
import assert from "node:assert/strict";
import { readStoreList, writeStoreList } from "../storelist.js";
import { getUpdate, isNewer } from "../update.js";

const stores = [{ id: "a", name: "A", origin: "https://a.ca" }, { id: "b", name: "B", origin: "https://b.ca" }, { id: "gone", name: "Gone", origin: "https://gone.ca", closed: true }];

test("a saved store list can be loaded by someone else", () => {
  const mine = [...stores, { id: "custom-1", name: "My Shop", origin: "https://my.shop", custom: true }];
  const plan = readStoreList(writeStoreList(mine, ["a", "custom-1"]), stores);
  assert.deepEqual(plan, { added: [{ name: "My Shop", origin: "https://my.shop", enabled: true }], enable: ["a"], disable: ["b"], skipped: 0 });
  assert.deepEqual(readStoreList(writeStoreList(mine, ["a"]), mine).added, []);
});

test("bad files and unsafe addresses are refused", () => {
  assert.throws(() => readStoreList("hello", stores), /not a TCG/);
  assert.throws(() => readStoreList("{\"stores\":[]}", stores), /not a TCG/);
  const urls = ["http://plain.ca", "javascript:alert(1)", "https://user:pass@x.ca", "https://x.ca/path", null];
  const plan = readStoreList(JSON.stringify({ kind: "tcg-price-checker-stores", stores: [...urls.map(url => ({ name: "x", url })), null] }), stores);
  assert.deepEqual([plan.added.length, plan.skipped], [0, 6]);
});

test("only a newer release is announced, and checks are spaced out", async () => {
  assert.deepEqual([isNewer("3.10.0", "3.9.0"), isNewer("3.3.0", "3.3.0"), isNewer("3.2.9", "3.3.0"), isNewer("beta", "3.3.0")], [true, false, false, false]);
  let data = {}, calls = 0;
  const storage = { get: async () => data, set: async value => { data = { ...data, ...value }; } }, client = { getJson: async () => { calls++; return { tag_name: "v3.4.0" }; } };
  assert.equal(await getUpdate({ client, storage, current: "3.3.0", now: 1e12 }), "3.4.0");
  assert.equal(await getUpdate({ client, storage, current: "3.4.0", now: 1e12 + 1000 }), null);
  assert.equal(calls, 1);
  data = {};
  assert.equal(await getUpdate({ client: { getJson: async () => { throw new Error("offline"); } }, storage, current: "3.3.0", now: 1e12 }), null);
});
