import { findProductCode, parseReferences } from "./query.js";
import { STORES } from "./stores.js";
import { getTCGplayerCard, getTCGplayerCardByProductId } from "./tcgplayer.js";
const $ = selector => document.querySelector(selector);
const form = $("#search-form"), input = $("#card-number"), game = $("#game"), singleButton = $("#search-button"), statusBox = $("#status"), resultsBox = $("#results");
const multiInput = $("#multi-list"), multiButton = $("#multi-search-button"), multiStatus = $("#multi-status"), multiResults = $("#multi-results"), defaultQty = $("#default-qty");
const detectStatus = $("#detect-status"), detectButton = $("#detect-button"), storeList = $("#store-list"), storeCount = $("#store-count"), storeSettingsStatus = $("#store-settings-status");
const addStoreForm = $("#add-store-form"), addStoreButton = $("#add-store-button");
const printingMode = $("#printing-mode"), includeJapanese = $("#include-japanese"), includeGraded = $("#include-graded");
const MATCH_LABELS = { exact: "Exact match", likely: "Likely match", review: "Needs review" };
let detected = null;
let lastSingle = null;
let stores = [...STORES];
let settings = { enabledStoreIds: STORES.filter(store => store.enabled).map(store => store.id), customStores: [] };
const connectionStates = new Map();
function el(tag, className = "", text = "") { const node = document.createElement(tag); if (className) node.className = className; if (text !== "") node.textContent = text; return node; }
function money(value, currency) { if (!Number.isFinite(Number(value))) return "Price unavailable"; if (!currency || currency === "Currency not reported") return Number(value).toFixed(2); try { return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(value); } catch { return `${currency} ${Number(value).toFixed(2)}`; } }
function lowestAvailablePrice(product) { const prices = (product.variants || []).filter(v => v.available && Number.isFinite(Number(v.price))).map(v => Number(v.price)); return prices.length ? Math.min(...prices) : Infinity; }
function setConnection(storeId, ok, message) { connectionStates.set(storeId, { ok, message }); const row = storeList.querySelector(`[data-store-id="${CSS.escape(storeId)}"]`); if (!row) return; const status = row.querySelector(".store-connection"); status.className = `store-connection ${ok ? "connected" : "disconnected"}`; status.textContent = ok ? "Connected" : "Unavailable"; status.title = message || ""; }
function getImageSources(products) {
  const seen = new Set();
  return products.flatMap(product => [product.image, ...(product.images || [])]
    .map(image => typeof image === "string" ? image : image?.url)
    .map(src => src?.startsWith("//") ? `https:${src}` : src)
    .filter(src => {
      if (!src || seen.has(src)) return false;
      seen.add(src);
      return true;
    })
    .map(src => ({ src, url: product.url, title: product.title, storeName: product.storeName })));
}
function setImageWithFallback(image, sources, onSourceChange = () => {}) {
  let index = 0;
  const loadNext = () => {
    if (index >= sources.length) {
      image.hidden = true;
      return;
    }
    image.hidden = false;
    const source = sources[index++];
    onSourceChange(source);
    image.src = source.src;
  };
  image.addEventListener("error", loadNext);
  loadNext();
}
// Up to four rows: in-stock conditions first, so a sold-out Near Mint can't hide a cheaper in-stock copy.
function pickVariants(variants = []) { return [...variants].sort((a, b) => Number(b.available) - Number(a.available)).slice(0, 4); }
function renderProducts(container, products, sortBy) {
  container.replaceChildren(); const sorted = [...products];
  const level = product => ["exact", "likely", "review"].indexOf(product.match);
  if (sortBy === "default") sorted.sort((a, b) => level(a) - level(b) || lowestAvailablePrice(a) - lowestAvailablePrice(b) || 0);
  if (sortBy === "rarity") sorted.sort((a, b) => (a.rarity || "Unknown").localeCompare(b.rarity || "Unknown") || a.title.localeCompare(b.title));
  else if (sortBy === "price-asc") sorted.sort((a, b) => lowestAvailablePrice(a) - lowestAvailablePrice(b));
  else if (sortBy === "price-desc") sorted.sort((a, b) => lowestAvailablePrice(b) - lowestAvailablePrice(a));
  let currentRarity = null;
  sorted.forEach(product => {
    const rarity = product.rarity || "Unknown rarity"; if (sortBy === "rarity" && rarity !== currentRarity) { container.append(el("h3", "rarity-heading", rarity)); currentRarity = rarity; }
    const card = el("a", "product-card"); card.href = product.url; card.target = "_blank"; card.rel = "noopener noreferrer"; card.setAttribute("aria-label", `Open ${product.storeName}: ${product.title} at retailer`);
    const image = document.createElement("img"); image.className = "product-image"; image.alt = ""; image.loading = "lazy"; setImageWithFallback(image, getImageSources([product]));
    const info = el("div", "product-info"), top = el("div", "product-top"); top.append(el("div", "product-title", `${product.storeName}: ${product.title}`)); info.append(top);
    const badge = el("span", `match-badge match-${product.match || "review"}`, MATCH_LABELS[product.match] || MATCH_LABELS.review);
    badge.title = product.matchReason || "";
    info.append(badge);
    if (product.rarity) info.append(el("span", "rarity-label", product.rarity));
    if (product.match !== "exact" && product.matchReason) info.append(el("p", "match-reason", product.matchReason));
    if (product.error) info.append(el("p", "hint", product.error)); else pickVariants(product.variants).forEach(variant => { const row = el("div", variant.available ? "variant-row" : "variant-row sold-out"); row.append(el("span", "availability", `${variant.title || "Condition not stated"}${variant.finish && !variant.title?.toLowerCase().includes(variant.finish.toLowerCase()) ? ` · ${variant.finish}` : ""} · ${variant.available ? "In stock" : "Sold out"}`), el("strong", variant.available ? "price in-stock-price" : "price sold-out-price", money(variant.price, product.currency))); info.append(row); });
    card.append(image, info); container.append(card);
  });
}
function cardTCGplayerUrl(card, fallback) {
  return card?.tcgplayerIds?.length ? `https://www.tcgplayer.com/product/${card.tcgplayerIds[0]}?Language=English`
    : `https://www.tcgplayer.com/search/all/product?q=${encodeURIComponent(card ? `${card.name} ${card.number}` : fallback)}&view=grid`;
}
function printingLabel(card) { return `${card.setName}${card.game === "magic" ? ` (${card.setCode.toUpperCase()})` : ""} · #${card.number}${card.total ? `/${card.total}` : ""}`; }
function renderCardOverview(data) {
  const { card, products } = data, known = getTCGplayerCard(data.cardNumber), first = products[0];
  const overview = el("article", "card-overview"), url = known?.url || cardTCGplayerUrl(card, data.cardNumber);
  const sources = [
    ...(card?.image ? [{ src: card.image, url }] : []), ...(known ? [{ src: known.image, url: known.url }] : []),
    ...(card ? [] : getImageSources(products.filter(product => product.match !== "review")))
  ];
  if (sources.length) {
    const imageLink = el("a", "overview-image-link"), image = document.createElement("img");
    imageLink.target = "_blank"; imageLink.rel = "noopener noreferrer"; imageLink.setAttribute("aria-label", "Open this card");
    image.className = "overview-image"; image.alt = `Card image for ${card?.name || data.cardNumber}`; image.loading = "lazy";
    setImageWithFallback(image, sources, source => { imageLink.href = source.url; });
    imageLink.append(image); overview.append(imageLink);
  }
  const details = el("div", "overview-details");
  details.append(el("div", "overview-label", card ? data.anyPrinting ? "Any printing of" : "Searching for this printing" : "Matched on your text"), el("h2", "overview-title", card?.name || first?.title || data.cardNumber));
  if (card && !data.anyPrinting) details.append(el("p", "overview-meta", printingLabel(card)));
  if (card && !data.anyPrinting && (card.treatments.length || card.rarity)) details.append(el("p", "overview-meta", [card.rarity, ...card.treatments].filter(Boolean).join(" · ")));
  if (data.notice) details.append(el("p", "overview-note", data.notice));
  const link = el("a", "tcgplayer-link", known || card?.tcgplayerIds?.length ? "View on TCGplayer ↗" : "Search TCGplayer ↗");
  link.href = url; link.target = "_blank"; link.rel = "noopener noreferrer"; details.append(link);
  overview.append(details); return overview;
}
function renderChoices(container, data, choose) {
  container.replaceChildren(el("h2", "section-title", `Which printing? ${data.cards.length} found`));
  const filter = el("input"); filter.type = "text"; filter.placeholder = "Filter by name, set, number or version"; filter.setAttribute("aria-label", "Filter printings");
  const grid = el("div", "choice-grid"), more = el("p", "hint");
  const draw = () => {
    const words = filter.value.toLowerCase().split(/\s+/).filter(Boolean);
    const matching = data.cards.filter(card => { const text = `${card.name} ${card.setName} ${card.setCode} ${card.number} ${card.treatments.join(" ")} ${card.rarity || ""}`.toLowerCase(); return words.every(word => text.includes(word)); });
    grid.replaceChildren(...matching.slice(0, 60).map(card => {
      const button = el("button", "choice"); button.type = "button";
      if (card.thumb) { const image = document.createElement("img"); image.src = card.thumb; image.alt = ""; image.loading = "lazy"; image.addEventListener("error", () => image.remove()); button.append(image); }
      button.append(el("strong", "", card.name), el("span", "", printingLabel(card)));
      if (card.treatments.length) button.append(el("span", "", card.treatments.join(" · ")));
      button.addEventListener("click", () => choose(card)); return button;
    }));
    more.textContent = matching.length > 60 ? `Showing 60 of ${matching.length}. Type to narrow the list.` : matching.length ? "" : "No printings fit that filter.";
  };
  filter.addEventListener("input", draw); draw(); container.append(filter, grid, more);
}
function renderTCGplayerSingles(query, tcgplayerCard) {
  const knownCard = tcgplayerCard || getTCGplayerCard(query);
  const url = knownCard?.url || `https://www.tcgplayer.com/search/all/product?q=${encodeURIComponent(query)}&view=grid`;
  const block = el("article", "tcgplayer-result");
  block.append(el("div", "overview-label", "TCGplayer singles"));
  if (knownCard?.image) {
    const imageLink = el("a", "overview-image-link");
    imageLink.href = url;
    imageLink.target = "_blank";
    imageLink.rel = "noopener noreferrer";
    const image = document.createElement("img");
    image.className = "overview-image";
    image.src = knownCard.image;
    image.alt = `TCGplayer single for ${query}`;
    image.loading = "lazy";
    image.addEventListener("error", () => { imageLink.hidden = true; });
    imageLink.append(image);
    block.append(imageLink);
  }
  const link = el("a", "tcgplayer-link", knownCard ? "View TCGplayer single details ↗" : "Search TCGplayer singles ↗");
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  block.append(link);
  return block;
}
function renderResults(container, data) {
  container.replaceChildren(renderCardOverview(data));
  const failed = data.stores.filter(result => !result.ok);
  data.stores.forEach(result => setConnection(result.storeId, result.ok, result.error || "Shopify search responded."));
  data.best.forEach(cheapest => {
    const best = el("a", "best-price"); best.href = cheapest.productUrl; best.target = "_blank"; best.rel = "noopener noreferrer";
    best.setAttribute("aria-label", `Open ${cheapest.storeName} listing with the lowest in-stock price for ${cheapest.finish}, ${money(cheapest.price, cheapest.currency)}`);
    best.append(el("strong", "best-price-title", `Lowest ${cheapest.finish}`));
    const details = el("span", "best-price-details"); details.append(el("strong", "in-stock-price", money(cheapest.price, cheapest.currency)), el("span", "best-price-store", `${cheapest.title} at ${cheapest.storeName} ↗`));
    best.append(details); container.append(best);
  });
  if (!data.best.length && data.products.length) container.append(el("p", "hint", "No exact match is in stock. Check the listings below before relying on a price."));
  const hidden = Object.entries(data.hidden).filter(([, count]) => count).map(([kind, count]) => `${count} ${kind === "japanese" ? "Japanese" : "graded"}`);
  if (hidden.length) container.append(el("p", "hint", `Hidden by your filters: ${hidden.join(", ")}.`));
  if (!data.products.length) container.append(el("p", "empty", failed.length === data.stores.length ? "No store could be searched. See the reasons below." : "No matching listings at the stores that responded."));
  else {
    const sortRow = el("div", "sort-row"), sortLabel = el("label", "", "Sort/group:"), sortSelect = el("select", "sort-select"); sortSelect.setAttribute("aria-label", "Sort and group listings");
    [["default", "Best match first"], ["rarity", "Group by rarity"], ["price-asc", "Cheapest first"], ["price-desc", "Most expensive first"]].forEach(([value, label]) => { const option = el("option", "", label); option.value = value; sortSelect.append(option); });
    sortRow.append(sortLabel, sortSelect); container.append(sortRow); const listings = el("div", "listing-results"); container.append(listings); renderProducts(listings, data.products, sortSelect.value); sortSelect.addEventListener("change", () => renderProducts(listings, data.products, sortSelect.value));
  }
  if (failed.length) {
    const box = el("details", "failed-stores"); box.append(el("summary", "", `${failed.length} store(s) not checked`));
    failed.forEach(result => { const row = el("p", "hint", `${result.storeName}: ${result.error} `), link = el("a", "", "Search there ↗"); link.href = result.searchUrl; link.target = "_blank"; link.rel = "noopener noreferrer"; row.append(link); box.append(row); });
    container.append(box);
  }
}
// request: { term, cardId?, tcgplayerId?, game? }
async function searchCard(request, status, container) {
  const term = String(request.term || "").trim(); if (!term) throw new Error("Enter a card name, number, or product code.");
  const tcgplayerId = request.tcgplayerId || (/^\d{5,}$/.test(term) ? term : null);
  if (!settings.enabledStoreIds.length) throw new Error("Enable at least one store in the Stores list before searching.");
  const requestId = crypto.randomUUID();
  const onProgress = message => {
    if (message?.type !== "SEARCH_PROGRESS" || message.requestId !== requestId) return;
    status.textContent = message.pausedMs > 1000 ? `Stores are limiting requests. Waiting about ${Math.ceil(message.pausedMs / 1000)}s… (${message.done} of ${message.total} done)` : `Checked ${message.done} of ${message.total} stores for ${term}…`;
  };
  status.textContent = `Identifying ${term}…`;
  chrome.runtime.onMessage.addListener(onProgress);
  let response;
  try {
    response = await chrome.runtime.sendMessage({
      type: "SEARCH_CARD", requestId, cardNumber: term, cardId: request.cardId, tcgplayerId, game: request.game || game.value,
      anyPrinting: printingMode.value === "any", includeJapanese: includeJapanese.checked, includeGraded: includeGraded.checked
    });
  } finally { chrome.runtime.onMessage.removeListener(onProgress); }
  if (!response?.ok) throw new Error(response?.error || "Search failed.");
  const data = response.data;
  if (data.needsChoice) {
    status.textContent = `Choose the printing of ${term} you want.`;
    renderChoices(container, data, async card => {
      container.replaceChildren();
      if (container === resultsBox) lastSingle = { term, cardId: card.id, game: card.game };
      try { await searchCard({ term, cardId: card.id, game: card.game }, status, container); }
      catch (error) { status.textContent = `Error: ${error.message}`; container.replaceChildren(el("p", "empty", error.message)); }
    });
    return data;
  }
  status.textContent = `Results for ${data.card ? data.card.name : data.cardNumber}`;
  renderResults(container, data);
  if (tcgplayerId && !data.card && !data.products.length) container.append(renderTCGplayerSingles(term, { url: `https://www.tcgplayer.com/product/${tcgplayerId}?Language=English`, image: `https://product-images.tcgplayer.com/fit-in/400x400/${tcgplayerId}.jpg` }));
  return data;
}
async function runSingle(request) {
  lastSingle = request; singleButton.disabled = true; singleButton.textContent = "Searching…"; resultsBox.replaceChildren();
  try { await searchCard(request, statusBox, resultsBox); } catch (error) { statusBox.textContent = `Error: ${error.message}`; }
  finally { singleButton.disabled = false; singleButton.textContent = "Search"; }
}
form.addEventListener("submit", event => { event.preventDefault(); runSingle({ term: input.value }); });
const filterMenu = $("#filter-menu"), filterCount = $("#filter-count");
function updateFilterCount() {
  const active = [printingMode.value === "any" && "any printing", includeJapanese.checked && "Japanese included", includeGraded.checked && "graded included"].filter(Boolean);
  filterCount.hidden = !active.length; filterCount.textContent = active.length || "";
  filterMenu.querySelector("summary").title = active.length ? `On: ${active.join(", ")}` : "Exact printing; Japanese and graded hidden";
}
document.addEventListener("click", event => { if (!filterMenu.contains(event.target)) filterMenu.open = false; });
document.addEventListener("keydown", event => { if (event.key === "Escape" && filterMenu.open) { filterMenu.open = false; filterMenu.querySelector("summary").focus(); } });
[printingMode, includeJapanese, includeGraded].forEach(control => control.addEventListener("change", async () => {
  updateFilterCount();
  await saveSettings({ searchOptions: { printing: printingMode.value, japanese: includeJapanese.checked, graded: includeGraded.checked } });
  if (lastSingle && !singleButton.disabled && !$("#panel-single").hidden) runSingle(lastSingle);
}));
multiButton.addEventListener("click", async () => {
  const entries = parseReferences(multiInput.value, defaultQty.value); if (!entries.length) { multiStatus.textContent = "Add one or more card references first."; multiResults.replaceChildren(); return; }
  multiButton.disabled = true; multiButton.textContent = "Searching…"; multiStatus.textContent = `Searching ${entries.length} reference(s)…`; multiResults.replaceChildren();
  let found = 0, choices = 0;
  try {
    // One card at a time: the stores share a request limit, so running them together only triggers it sooner.
    for (const [index, entry] of entries.entries()) {
      multiStatus.textContent = `Searching ${index + 1} of ${entries.length}: ${entry.reference}`;
      const section = el("section", "multi-card"), status = el("p", "hint"), result = el("div", "results");
      section.append(el("h2", "", `${entry.reference} · Qty ${entry.quantity}`), status, result); multiResults.append(section);
      try { const data = await searchCard({ term: entry.reference }, status, result); if (data.needsChoice) choices++; else if (data.products.length) found++; }
      catch (error) { result.append(el("p", "empty", error.message)); }
    }
    multiStatus.textContent = `Finished: listings found for ${found} of ${entries.length} card reference(s).${choices ? ` ${choices} need you to choose a printing.` : ""}`;
  }
  finally { multiButton.disabled = false; multiButton.textContent = "Search all"; }
});
function renderStoreSettings() {
  storeList.replaceChildren(); const enabled = new Set(settings.enabledStoreIds);
  stores.forEach(store => {
    const row = el("div", "store-option"); row.dataset.storeId = store.id;
    const checkbox = document.createElement("input"); checkbox.type = "checkbox"; checkbox.checked = enabled.has(store.id); checkbox.disabled = Boolean(store.closed); checkbox.setAttribute("aria-label", `Include ${store.name} in searches`);
    checkbox.addEventListener("change", async () => { const selected = new Set(settings.enabledStoreIds); checkbox.checked ? selected.add(store.id) : selected.delete(store.id); settings.enabledStoreIds = [...selected]; updateStoreCount(); await saveSettings({ enabledStoreIds: settings.enabledStoreIds }); });
    const name = el("span", "store-option-name", store.closed ? `${store.name} (closed)` : store.name), host = el("span", "store-option-host", new URL(store.origin).hostname);
    const state = connectionStates.get(store.id); const status = el("span", `store-connection ${state ? state.ok ? "connected" : "disconnected" : "unchecked"}`, state ? state.ok ? "Connected" : "Unavailable" : "Not checked"); if (state) status.title = state.message;
    const test = el("button", "store-test", "Check"); test.type = "button"; test.addEventListener("click", () => testStore(store, test));
    const visit = el("button", "store-visit", "Visit"); visit.type = "button"; visit.setAttribute("aria-label", `Open ${store.name} website in a new tab`); visit.addEventListener("click", () => visitStore(store));
    row.append(checkbox, name, host, status, test, visit);
    if (store.custom) { const remove = el("button", "store-remove", "Remove"); remove.type = "button"; remove.addEventListener("click", () => removeStore(store)); row.append(remove); }
    storeList.append(row);
  }); updateStoreCount();
}
function updateStoreCount() { storeCount.textContent = `${settings.enabledStoreIds.length} of ${stores.length} enabled`; }
async function saveSettings(patch) { storeSettingsStatus.textContent = "Saving…"; const response = await chrome.runtime.sendMessage({ type: "SAVE_SETTINGS", settings: patch }); storeSettingsStatus.textContent = response?.ok ? "Saved." : "Could not save settings."; }
async function visitStore(store) {
  try {
    await chrome.tabs.create({ url: store.origin });
  } catch (error) {
    storeSettingsStatus.textContent = `Could not open ${store.name}: ${error.message}`;
  }
}
async function testStore(store, button) { button.disabled = true; button.textContent = "Checking…"; const result = await chrome.runtime.sendMessage({ type: "TEST_STORE", store }); setConnection(store.id, Boolean(result?.ok), result?.error); button.disabled = false; button.textContent = "Check"; }
async function loadStores() {
  const [settingsResponse, storesResponse] = await Promise.all([chrome.runtime.sendMessage({ type: "GET_SETTINGS" }), chrome.runtime.sendMessage({ type: "GET_STORES" })]);
  if (settingsResponse?.ok) settings = { ...settings, ...settingsResponse.settings };
  if (!Array.isArray(settings.enabledStoreIds)) settings.enabledStoreIds = STORES.filter(s => s.enabled).map(s => s.id);
  const options = settings.searchOptions || {};
  printingMode.value = options.printing === "any" ? "any" : "exact"; includeJapanese.checked = Boolean(options.japanese); includeGraded.checked = Boolean(options.graded);
  updateFilterCount();
  stores = (storesResponse?.stores || STORES).map(store => ({ ...store, custom: !STORES.some(s => s.id === store.id) }));
  renderStoreSettings();
}
function cleanOrigin(value) { const url = new URL(value); if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) throw new Error("Enter only an HTTPS store homepage, such as https://example.com"); return url.origin; }
addStoreForm.addEventListener("submit", async event => {
  event.preventDefault(); addStoreButton.disabled = true;
  try {
    const name = $("#new-store-name").value.trim(); const origin = cleanOrigin($("#new-store-url").value.trim()); if (!name) throw new Error("Enter a store name.");
    if (stores.some(store => store.origin.toLowerCase() === origin.toLowerCase())) throw new Error("That store is already in your list.");
    storeSettingsStatus.textContent = "Requesting permission for this store…";
    const granted = await chrome.permissions.request({ origins: [`${origin}/*`] }); if (!granted) throw new Error("Permission was not granted; the store was not added.");
    const store = { id: `custom-${crypto.randomUUID()}`, name, origin, platform: "shopify", enabled: true, custom: true };
    const customStores = [...(settings.customStores || []), store]; const enabledStoreIds = [...new Set([...settings.enabledStoreIds, store.id])];
    settings = { ...settings, customStores, enabledStoreIds }; stores.push(store); await saveSettings({ customStores, enabledStoreIds }); addStoreForm.reset(); renderStoreSettings();
    const rowButton = storeList.querySelector(`[data-store-id="${CSS.escape(store.id)}"] .store-test`); await testStore(store, rowButton);
  } catch (error) { storeSettingsStatus.textContent = error.message || "Could not add store."; }
  finally { addStoreButton.disabled = false; }
});
async function removeStore(store) {
  settings.customStores = (settings.customStores || []).filter(item => item.id !== store.id); settings.enabledStoreIds = settings.enabledStoreIds.filter(id => id !== store.id); stores = stores.filter(item => item.id !== store.id); connectionStates.delete(store.id);
  await saveSettings({ customStores: settings.customStores, enabledStoreIds: settings.enabledStoreIds }); renderStoreSettings();
  try { await chrome.permissions.remove({ origins: [`${new URL(store.origin).origin}/*`] }); } catch { /* Permission may already be absent. */ }
}
async function checkActivePage(andSearch = false) {
  detectStatus.textContent = "Checking the active tab…"; detected = null;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true }); if (!tab?.id) throw new Error("No active browser tab was found.");
    let page = null;
    // TCGplayer fills in the card title a moment after the page opens.
    for (let attempt = 0; attempt < 6; attempt++) {
      try { page = await chrome.tabs.sendMessage(tab.id, { type: "GET_DETECTED_CARD" }); } catch { break; /* No content script on this tab. */ }
      if (page?.title || !page?.tcgplayerProductId) break;
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    const code = page?.cardNumber || findProductCode(`${tab.title || ""} ${tab.url || ""}`);
    const mapped = page?.tcgplayerProductId ? getTCGplayerCardByProductId(page.tcgplayerProductId) : null;
    if (mapped) detected = { term: mapped.cardNumber };
    else if (page?.isProduct && page.title && (page.game === "magic" || page.game === "pokemon")) detected = { term: page.title.slice(0, 150), game: page.game, tcgplayerId: page.tcgplayerProductId };
    else if (code) detected = { term: code };
    else if (page?.tcgplayerProductId && !page.title) detected = { term: page.tcgplayerProductId, game: page.game || "any", tcgplayerId: page.tcgplayerProductId };
    else if (page?.isProduct && page.title) detected = { term: page.title.slice(0, 150), game: "any", tcgplayerId: page.tcgplayerProductId };
    if (!detected) { detectStatus.textContent = "No card detected. Open a supported product page or enter a card manually."; return; }
    detectStatus.textContent = `Detected ${detected.term}${andSearch ? " — searching now…" : "."}`;
    if (andSearch) { activatePanel("panel-single"); input.value = detected.term; if ([...game.options].some(option => option.value === detected.game)) game.value = detected.game; runSingle(detected); }
  } catch (error) { detectStatus.textContent = error.message; }
}
function activatePanel(panelId) { document.querySelectorAll(".tab").forEach(tab => { const selected = tab.dataset.panel === panelId; tab.classList.toggle("active", selected); tab.setAttribute("aria-selected", String(selected)); }); document.querySelectorAll(".tab-panel").forEach(panel => { panel.hidden = panel.id !== panelId; }); detectButton.setAttribute("aria-pressed", String(panelId === "panel-detect")); }
detectButton.addEventListener("click", () => { activatePanel("panel-detect"); checkActivePage(true); });
$("#detect-refresh").addEventListener("click", () => checkActivePage(true));
document.querySelectorAll(".tab").forEach(tab => tab.addEventListener("click", () => activatePanel(tab.dataset.panel)));
chrome.tabs.onActivated?.addListener(() => { if (!$("#panel-detect").hidden) checkActivePage(false); });
loadStores().catch(() => { renderStoreSettings(); storeSettingsStatus.textContent = "Could not load saved store selection."; });
