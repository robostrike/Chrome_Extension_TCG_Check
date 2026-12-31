import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import { loadDirectory, mergeStores, newStores, planRegions, readDirectory } from "../directory.js";
import { STORES } from "../stores.js";
import { pushSettings, readSynced } from "../sync.js";

const read = name => JSON.parse(fs.readFileSync(new URL(`../${name}`, import.meta.url)));
const regions = [{ id: "CA", name: "Canada", currency: "CAD" }, { id: "US", name: "United States", currency: "USD" }];
const shop = (id, url = `https://${id}.com`, region = "US") => ({ id, name: id, url, region });
const builtIn = [{ id: "ca-one", name: "One", origin: "https://one.ca", enabled: true }];
const memory = () => { let data = {}; return { get: async () => data, set: async value => { data = { ...data, ...value }; } }; };

test("regions.json is valid, and every store in it is usable and new", () => {
  const data = read("regions.json"), directory = readDirectory(data);
  assert.equal(directory.stores.length, data.stores.length);
  assert.equal(mergeStores(STORES, directory, []).length, STORES.length + data.stores.length);
});

test("bad directory entries are dropped", () => {
  const data = { regions, stores: [shop("good"), shop("good"), shop("plain", "http://plain.com"), shop("deep", "https://x.com/a"), shop("mars", "https://mars.com", "XX"), { id: "BAD ID" }, null] };
  assert.deepEqual(readDirectory(data).stores.map(store => store.id), ["good"]);
  assert.equal(readDirectory({ stores: [] }), null);
});

test("the directory refreshes daily and survives an outage or a broken file", async () => {
  const storage = memory(), bundled = async () => ({ regions, stores: [shop("bundled")] });
  const client = answer => ({ getJson: async () => { if (!answer) throw new Error("offline"); return answer; } });
  const ids = async (answer, now) => (await loadDirectory({ client: client(answer), storage, bundled, now })).stores.map(store => store.id);
  assert.deepEqual(await ids(null, 1e12), ["bundled"]);
  assert.deepEqual(await ids({ regions, stores: [shop("remote")] }, 1e12), ["remote"]);
  assert.deepEqual(await ids({ regions, stores: [shop("later")] }, 1e12 + 1000), ["remote"]);
  assert.deepEqual(await ids({ nonsense: true }, 2e12), ["remote"]);
  assert.deepEqual(await ids({ regions, stores: [shop("later")] }, 3e12), ["later"]);
});

test("choosing regions switches their stores without touching personal choices", () => {
  const custom = [{ id: "custom-1", name: "Mine", origin: "https://mine.com" }, { id: "custom-2", name: "Same", origin: "https://us-one.com" }];
  const stores = mergeStores(builtIn, readDirectory({ regions, stores: [shop("us-one"), shop("us-two")] }), custom);
  assert.deepEqual(stores.map(store => store.id), ["ca-one", "us-one", "us-two", "custom-1"]);
  const first = planRegions(stores, { enabledStoreIds: ["ca-one", "custom-1"] }, null, ["US"]);
  assert.deepEqual(first.enabledStoreIds, ["custom-1", "us-one", "us-two"]);
  const both = planRegions(stores, { enabledStoreIds: ["custom-1", "us-two"], knownStoreIds: first.knownStoreIds }, ["US"], ["CA", "US"]);
  assert.deepEqual(both.enabledStoreIds, ["custom-1", "us-two", "ca-one"]); // us-one stays off.
});

test("stores added later are offered once, in the user's regions only", () => {
  const stores = mergeStores(builtIn, readDirectory({ regions, stores: [shop("us-one"), shop("us-two")] }), []);
  assert.deepEqual(newStores(stores, { regions: ["US"], knownStoreIds: ["us-one"] }).map(store => store.id), ["us-two"]);
  assert.deepEqual(newStores(stores, { regions: ["CA"], knownStoreIds: [] }), []);
  assert.deepEqual(newStores(stores, { knownStoreIds: [] }), []);
});

test("synced settings only replace older ones, and fit Chrome's limits", async () => {
  const storage = memory(), customStores = Array.from({ length: 60 }, (_, index) => ({ id: `custom-${crypto.randomUUID()}`, name: `Friendly Card Shop ${index}`, origin: `https://shop-number-${index}.example.com`, platform: "shopify", enabled: true, custom: true }));
  await pushSettings(storage, { enabledStoreIds: ["a"], regions: ["US"], currency: "USD", customStores, savedAt: 200 });
  const synced = await storage.get();
  for (const value of Object.values(synced)) assert.ok(JSON.stringify(value).length < 8000);
  assert.deepEqual(readSynced(synced, {}).customStores, customStores);
  assert.equal(readSynced(synced, { savedAt: 200 }), null);
  assert.equal(readSynced({}, {}), null);
});

test("the extension keeps one permanent ID", () => {
  const digest = crypto.createHash("sha256").update(Buffer.from(read("manifest.json").key, "base64")).digest("hex").slice(0, 32);
  const id = [...digest].map(digit => String.fromCharCode(97 + parseInt(digit, 16))).join("");
  assert.equal(id, "lhbanhddbiknooolocimdihjibaojolk"); // Changing the key would reset everyone's settings.
});
