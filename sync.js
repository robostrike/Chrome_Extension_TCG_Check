// Copies settings to the user's other computers through Chrome sync, when they have it turned on.
// Local storage stays the main copy, so nothing depends on sync working. The newest save wins.
const SHARED = ["enabledStoreIds", "knownStoreIds", "regions", "currency", "searchOptions"];

export async function pushSettings(sync, settings) {
  const shared = Object.fromEntries(SHARED.filter(key => settings[key] !== undefined).map(key => [key, settings[key]]));
  // Kept apart because Chrome limits each synced item to 8 KB.
  await sync.set({ settings: { ...shared, savedAt: settings.savedAt }, customStores: (settings.customStores || []).map(({ id, name, origin }) => [id, name, origin]) });
}

// Returns merged settings when the synced copy is newer, otherwise null.
export function readSynced(synced, local) {
  const remote = synced?.settings;
  if (!remote?.savedAt || remote.savedAt <= (local.savedAt || 0)) return null;
  const customStores = (Array.isArray(synced.customStores) ? synced.customStores : []).map(([id, name, origin]) => ({ id, name, origin, platform: "shopify", enabled: true, custom: true }));
  return { ...local, ...remote, customStores };
}
