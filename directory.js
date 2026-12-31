// Regional store lists. regions.json is read from GitHub once a day, so stores can be added without a new
// version. The copy inside the extension is used until then, or when GitHub can't be reached.
import { cleanOrigin } from "./storelist.js";

const SOURCE = "https://raw.githubusercontent.com/robostrike/Chrome_Extension_TCG_Check/main/regions.json";
const DAY = 24 * 60 * 60000;

// Keeps only well-formed entries, since the file comes from the network.
export function readDirectory(data) {
  if (!Array.isArray(data?.regions) || !Array.isArray(data?.stores)) return null;
  const regions = data.regions.filter(region => /^[A-Z]{2}$/.test(region?.id) && region.name).map(({ id, name, currency }) => ({ id, name: String(name).slice(0, 40), currency: String(currency) }));
  const known = new Set(regions.map(region => region.id)), seen = new Set(), stores = [];
  for (const store of data.stores) {
    if (typeof store?.id !== "string" || !/^[a-z0-9-]{2,60}$/.test(store.id) || !store.name || !known.has(store.region) || seen.has(store.id)) continue;
    try { stores.push({ id: store.id, name: String(store.name).slice(0, 60), origin: cleanOrigin(store.url), region: store.region, platform: "shopify", enabled: true }); seen.add(store.id); } catch { /* Unusable address. */ }
  }
  return regions.length ? { regions, stores, closed: Array.isArray(data.closed) ? data.closed.map(String) : [] } : null;
}

export async function loadDirectory({ client, storage, bundled, now = Date.now() }) {
  const saved = (await storage.get("storeDirectory")).storeDirectory || null;
  if (saved && now - saved.checked < DAY) return readDirectory(saved.data) || readDirectory(await bundled());
  let data = saved?.data;
  try { const latest = await client.getJson(SOURCE); if (readDirectory(latest)) data = latest; } catch { /* Keep the last good list. */ }
  if (data) await storage.set({ storeDirectory: { data, checked: now } });
  return readDirectory(data) || readDirectory(await bundled());
}

// Built-in stores, then regional ones, then the user's own. The first with an address wins.
export function mergeStores(builtIn, directory, custom) {
  const closed = new Set(directory.closed), origins = new Set(), all = [];
  for (const store of [...builtIn.map(item => ({ region: "CA", builtIn: true, ...item })), ...directory.stores, ...custom.map(item => ({ ...item, custom: true }))]) {
    const origin = store.origin.toLowerCase();
    if (origins.has(origin)) continue;
    origins.add(origin); all.push(closed.has(store.id) ? { ...store, enabled: false, closed: true } : store);
  }
  return all;
}

// What changes when someone picks where they shop. `before` is null the first time.
export function planRegions(stores, settings, before, after) {
  const enabled = new Set(settings.enabledStoreIds), turnedOn = [];
  for (const store of stores) {
    if (!store.region || store.custom || store.closed) continue;
    if (!after.includes(store.region)) enabled.delete(store.id);
    else if (!before?.includes(store.region)) { enabled.add(store.id); turnedOn.push(store); }
  }
  const known = [...new Set([...(settings.knownStoreIds || []), ...stores.filter(store => after.includes(store.region)).map(store => store.id)])];
  return { enabledStoreIds: [...enabled], knownStoreIds: known, turnedOn };
}

// Stores added to the user's regions since they last looked. They are offered, never switched on silently.
export const newStores = (stores, settings) => stores.filter(store => store.region && !store.builtIn && !store.custom && !store.closed
  && settings.regions?.includes(store.region) && !(settings.knownStoreIds || []).includes(store.id));
