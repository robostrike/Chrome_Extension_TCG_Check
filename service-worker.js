import { STORES } from "./stores.js";
import { searchShopifyStore } from "./adapters/shopify.js";
import { normalizeCardNumber } from "./matching.js";
import { loadByTcgplayerId, loadCard, loadDetails, resolveCard } from "./catalog.js";
import { codeCards, codeGamesFor } from "./codecards.js";
import { catalogClient, storeClient } from "./http.js";
import { bestPrices } from "./pricing.js";
import { VERSION } from "./protocol.js";
import { getUsdToCad } from "./rate.js";
import { getUpdate } from "./update.js";

const DEFAULT_STORE_IDS = STORES.filter(store => store.enabled).map(store => store.id);

// Adds built-in stores the user has never seen, without re-enabling ones they switched off.
function withStoreDefaults(saved = {}) {
  const settings = { ...saved };
  if (!Array.isArray(settings.customStores)) settings.customStores = [];
  if (!Array.isArray(settings.enabledStoreIds)) settings.enabledStoreIds = [...DEFAULT_STORE_IDS];
  else if (!Array.isArray(settings.knownStoreIds)) settings.enabledStoreIds = [...new Set([...settings.enabledStoreIds, ...DEFAULT_STORE_IDS])];
  else settings.enabledStoreIds = [...new Set([...settings.enabledStoreIds, ...DEFAULT_STORE_IDS.filter(id => !settings.knownStoreIds.includes(id))])];
  const closed = new Set(STORES.filter(store => store.closed).map(store => store.id));
  settings.enabledStoreIds = settings.enabledStoreIds.filter(id => !closed.has(id));
  settings.knownStoreIds = STORES.map(store => store.id);
  return settings;
}

chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.storage.local.get({ settings: {}, recentSearches: [] });
  await chrome.storage.local.set({ settings: withStoreDefaults(existing.settings), recentSearches: existing.recentSearches });
});
if (chrome.sidePanel) chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

async function getSettings() {
  const saved = await chrome.storage.local.get({ settings: {} });
  return withStoreDefaults(saved.settings);
}
async function getStores() {
  return [...STORES, ...(await getSettings()).customStores];
}

async function probeStore(store) {
  if (store.closed) return { ok: false, error: "This store's website has closed." };
  if (store.platform !== "shopify") return { ok: false, error: "Only Shopify storefront search is supported." };
  try {
    const url = new URL("/search/suggest.json", store.origin);
    url.searchParams.set("q", "tcg");
    url.searchParams.set("resources[type]", "product");
    url.searchParams.set("resources[limit]", "1");
    const data = await storeClient.getJson(url);
    if (!Array.isArray(data?.resources?.results?.products)) {
      return { ok: false, error: "Store is reachable, but Shopify product search is unavailable." };
    }
    return { ok: true, error: "Shopify product search is reachable." };
  } catch (error) {
    return { ok: false, error: describeError(error) };
  }
}

const describeError = error => error.name === "TimeoutError" ? "Connection timed out." : (error.message || "Connection failed.");

// Works out which printing to look for. Returns choices instead when several fit.
async function identify(message) {
  if (message.cardId) {
    const { card, printings } = await loadCard(message.cardId);
    return { status: "one", cards: [card], printings, related: [], notice: null };
  }
  const codeGames = codeGamesFor(message.cardNumber, message.game || "any");
  if (message.tcgplayerId && codeGames.length) {
    // A TCGplayer page names the exact version, which the code alone can't.
    for (const game of codeGames) {
      const found = await codeCards.byId(`${game}:${message.tcgplayerId}`).catch(() => null);
      if (found) return { status: "one", cards: [found.card], printings: found.printings, related: [], notice: null };
    }
  } else if (message.tcgplayerId && message.game !== "pokemon") {
    const found = await loadByTcgplayerId(message.tcgplayerId).catch(() => null);
    if (found) return { status: "one", cards: [found.card], printings: found.printings, related: [], notice: null };
  }
  return resolveCard(message.cardNumber, message.game || "any");
}

function readQuery(message) {
  const query = String(message.cardNumber || "").trim();
  if ((!query && !message.cardId) || query.length > 150) throw new Error("Enter a search term (maximum 150 characters).");
  return query;
}

function mustChoose(identity, message) {
  const oneName = new Set(identity.cards.map(card => `${card.game}:${card.code || card.name.toLowerCase()}`)).size === 1;
  return identity.status === "many" && !(message.anyPrinting && oneName);
}

// First step of a search: the card and its TCGplayer details, or the versions to choose from. No store is contacted.
async function identifyCard(message) {
  const query = readQuery(message), identity = await identify(message), needsChoice = mustChoose(identity, message);
  const card = needsChoice || identity.cards[0].typed ? null : (identity.cards[0].market || !identity.cards[0].id) ? identity.cards[0]
    : await loadDetails(identity.cards[0].id).catch(() => identity.cards[0]);
  return {
    cardNumber: query || identity.cards[0].name, notice: identity.notice, needsChoice, card, anyPrinting: Boolean(message.anyPrinting && card),
    choices: { cards: identity.status === "many" ? identity.cards : identity.printings, related: identity.related }
  };
}

const running = new Set(), cancelled = new Set();

async function searchAllStores(message) {
  const query = readQuery(message);
  const settings = await getSettings();
  const enabledIds = new Set(settings.enabledStoreIds);
  const activeStores = [...STORES, ...settings.customStores].filter(store => !store.closed && store.enabled !== false && enabledIds.has(store.id));
  if (!activeStores.length) throw new Error("Enable at least one supported store before searching.");

  const identity = await identify(message);
  if (mustChoose(identity, message)) throw new Error("Several versions fit. Search again and choose one.");
  const label = query || identity.cards[0].name;
  const base = { cardNumber: label, searchedAt: new Date().toISOString(), notice: identity.notice };

  const card = identity.cards[0];
  const widen = message.anyPrinting && card.id;
  const target = {
    cards: widen ? [card, ...identity.printings.filter(item => item.id !== card.id && item.game === card.game && item.code === card.code)] : [card],
    siblings: identity.printings.filter(item => item.game === card.game && item.code === card.code),
    anyPrinting: Boolean(widen), includeJapanese: Boolean(message.includeJapanese), includeGraded: Boolean(message.includeGraded)
  };

  // Changing the version mid-search stops the remaining requests, which would use up the stores' shared limit.
  const client = { getJson: async url => { if (cancelled.has(message.requestId)) throw new Error("Search cancelled."); return storeClient.getJson(url); } };
  let done = 0;
  const outcomes = await Promise.all(activeStores.map(async store => {
    const outcome = { storeId: store.id, storeName: store.name, ok: false, products: [], searchUrl: `${store.origin}/search?q=${encodeURIComponent(card.searchName)}` };
    try {
      const permission = await chrome.permissions.contains({ origins: [`${new URL(store.origin).origin}/*`] });
      if (!permission) return { ...outcome, error: "Host permission has not been granted." };
      if (store.platform !== "shopify") return { ...outcome, error: "This store adapter is not supported." };
      return { ...outcome, ok: true, ...await searchShopifyStore(store, target, client) };
    } catch (error) {
      return { ...outcome, error: describeError(error) };
    } finally {
      done++;
      chrome.runtime.sendMessage({ type: "SEARCH_PROGRESS", requestId: message.requestId, done, total: activeStores.length, pausedMs: storeClient.pausedForMs() }).catch(() => {});
    }
  }));

  if (cancelled.delete(message.requestId)) throw new Error("Search cancelled.");
  const products = outcomes.flatMap(outcome => outcome.products || []);
  const { variants, best } = bestPrices(products);
  const hidden = { japanese: 0, graded: 0 };
  for (const outcome of outcomes) for (const key of Object.keys(hidden)) hidden[key] += outcome.hidden?.[key] || 0;

  const recentKey = normalizeCardNumber(label);
  const recent = await chrome.storage.local.get({ recentSearches: [] });
  await chrome.storage.local.set({
    recentSearches: [{ cardNumber: recentKey, searchedAt: base.searchedAt }, ...recent.recentSearches.filter(item => item.cardNumber !== recentKey)].slice(0, 10)
  });
  return { ...base, card: card.typed ? null : card, anyPrinting: target.anyPrinting, stores: outcomes, products, variants, best, hidden };
}

// A throttled search can outlast Chrome's 30-second idle limit for service workers.
async function keepAlive(work) {
  const timer = setInterval(() => chrome.runtime.getPlatformInfo().catch(() => {}), 20000);
  try { return await work; } finally { clearInterval(timer); }
}

let settingsWrite = Promise.resolve();
function saveSettings(patch) {
  settingsWrite = settingsWrite.catch(() => {}).then(async () => chrome.storage.local.set({ settings: { ...await getSettings(), ...patch } }));
  return settingsWrite;
}

chrome.runtime.onMessage.addListener((message, _sender, respond) => {
  const sendResponse = reply => respond({ version: VERSION, ...reply });
  if (message?.type === "IDENTIFY_CARD") {
    identifyCard(message).then(data => sendResponse({ ok: true, data })).catch(error => sendResponse({ ok: false, error: describeError(error) }));
    return true;
  }
  if (message?.type === "CARD_DETAILS") {
    loadDetails(String(message.cardId)).then(data => sendResponse({ ok: true, data })).catch(error => sendResponse({ ok: false, error: describeError(error) }));
    return true;
  }
  if (message?.type === "GET_UPDATE") {
    getUpdate({ client: catalogClient, storage: chrome.storage.local, current: VERSION }).then(data => sendResponse({ ok: true, data })).catch(() => sendResponse({ ok: false }));
    return true;
  }
  if (message?.type === "GET_RATE") {
    getUsdToCad({ client: catalogClient, storage: chrome.storage.local }).then(data => sendResponse({ ok: true, data })).catch(() => sendResponse({ ok: false }));
    return true;
  }
  if (message?.type === "CANCEL_SEARCH") {
    if (running.has(message.requestId)) cancelled.add(message.requestId);
    return;
  }
  if (message?.type === "SEARCH_CARD") {
    running.add(message.requestId);
    keepAlive(searchAllStores(message)).finally(() => { running.delete(message.requestId); cancelled.delete(message.requestId); }).then(data => sendResponse({ ok: true, data })).catch(error => sendResponse({ ok: false, error: describeError(error) }));
    return true;
  }
  if (message?.type === "GET_SETTINGS") {
    Promise.all([getSettings(), chrome.storage.local.get({ recentSearches: [] })])
      .then(([settings, recent]) => sendResponse({ ok: true, settings, recentSearches: recent.recentSearches }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }
  if (message?.type === "SAVE_SETTINGS") {
    saveSettings(message.settings).then(() => sendResponse({ ok: true })).catch(() => sendResponse({ ok: false }));
    return true;
  }
  if (message?.type === "TEST_STORE") {
    probeStore(message.store).then(sendResponse).catch(error => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (message?.type === "GET_STORES") {
    getStores().then(stores => sendResponse({ ok: true, stores })).catch(() => sendResponse({ ok: false, stores: STORES }));
    return true;
  }
});
