// Saves the store list to a file and reads one back, for backups and for sharing with friends.
const KIND = "tcg-price-checker-stores";

export function cleanOrigin(value) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) throw new Error("Enter only an HTTPS store homepage, such as https://example.com");
  return url.origin;
}

export function writeStoreList(stores, enabledIds) {
  const list = stores.filter(store => !store.closed).map(store => ({ name: store.name, url: store.origin, enabled: enabledIds.includes(store.id) }));
  return `${JSON.stringify({ kind: KIND, stores: list }, null, 2)}\n`;
}

// Compares a saved list with the current stores. Stores missing from the file are left as they are.
export function readStoreList(text, stores) {
  let data;
  try { data = JSON.parse(text); } catch { data = null; }
  if (data?.kind !== KIND || !Array.isArray(data.stores)) throw new Error("That file is not a TCG Price Checker store list.");
  if (data.stores.length > 200) throw new Error("That store list is too long.");
  const known = new Map(stores.map(store => [store.origin.toLowerCase(), store])), seen = new Set();
  const plan = { added: [], enable: [], disable: [], skipped: 0 };
  for (const entry of data.stores) {
    let origin, name;
    try { origin = cleanOrigin(entry.url); name = String(entry.name || "").trim().slice(0, 60) || new URL(origin).hostname; } catch { plan.skipped++; continue; }
    if (seen.has(origin)) continue;
    seen.add(origin);
    const store = known.get(origin);
    if (!store) plan.added.push({ name, origin, enabled: entry.enabled !== false });
    else if (!store.closed) (entry.enabled === false ? plan.disable : plan.enable).push(store.id);
  }
  return plan;
}
