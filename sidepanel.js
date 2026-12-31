import { newStores, planRegions } from "./directory.js";
import { CURRENCIES } from "./rate.js";
import { countRarities, filterCards, groupBySet } from "./choices.js";
import { checkReply, ReloadNeededError } from "./protocol.js";
import { findProductCode, parseReferences } from "./query.js";
import { STORES } from "./stores.js";
import { cleanOrigin, readStoreList, writeStoreList } from "./storelist.js";
import { getTCGplayerCard, getTCGplayerCardByProductId } from "./tcgplayer.js";
const $ = selector => document.querySelector(selector);
const form = $("#search-form"), input = $("#card-number"), game = $("#game"), singleButton = $("#search-button"), statusBox = $("#status"), resultsBox = $("#results");
const multiInput = $("#multi-list"), multiButton = $("#multi-search-button"), multiStatus = $("#multi-status"), multiResults = $("#multi-results"), defaultQty = $("#default-qty");
const detectStatus = $("#detect-status"), detectButton = $("#detect-button"), storeList = $("#store-list"), storeCount = $("#store-count"), storeSettingsStatus = $("#store-settings-status");
const addStoreForm = $("#add-store-form"), addStoreButton = $("#add-store-button");
const printingMode = $("#printing-mode"), includeJapanese = $("#include-japanese"), includeGraded = $("#include-graded");
const MATCH_LABELS = { exact: "Exact match", likely: "Likely match", review: "Needs review" };
let detected = null;
let single = null;
let batch = null;
let usdRates = null;
let regions = [];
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
function printingLabel(card) { return `${card.setName}${card.game === "magic" ? ` (${card.setCode.toUpperCase()})` : ""} · ${card.code ? "" : "#"}${card.number}${card.total ? `/${card.total}` : ""}`; }
function cardImages(card) {
  return [card.image, ...(card.tcgplayerIds || []).map(id => `https://product-images.tcgplayer.com/fit-in/400x400/${id}.jpg`)].filter(Boolean);
}
// Shows the first picture that loads, or a labelled placeholder when none does.
function cardPicture(sources, className, alt = "") {
  const box = el("span", `card-picture ${className}`), queue = [...sources];
  const next = () => {
    const src = queue.shift();
    if (!src) { box.classList.add("no-picture"); box.replaceChildren(el("span", "", "No picture available")); return; }
    const image = document.createElement("img"); image.alt = alt; image.loading = "lazy";
    image.addEventListener("error", next); image.src = src; box.replaceChildren(image);
  };
  next(); return box;
}
const usd = value => new Intl.NumberFormat("en-CA", { style: "currency", currency: "USD" }).format(value);
const myCurrency = () => settings.currency in CURRENCIES ? settings.currency : "CAD";
const myRate = () => myCurrency() === "USD" ? null : usdRates?.rates?.[myCurrency()] || null;
const inMine = value => myRate() ? `≈ ${money(value * myRate(), myCurrency())}` : usd(value);
// A bare date has no time zone, so it must not shift to the day before.
function dayOf(value) { const date = new Date(value); return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString(undefined, /^\d{4}-\d{2}-\d{2}$/.test(value) ? { timeZone: "UTC" } : {}); }
const rateNote = () => myRate() ? `Converted at 1 USD = ${Number(myRate().toFixed(4))} ${myCurrency()} (${dayOf(usdRates.date)}).` : myCurrency() === "USD" ? "US dollars." : "US dollars: no exchange rate is available.";
function renderMarket(card) {
  const box = el("div", "market"); box.append(el("strong", "market-title", "TCGplayer price"));
  if (!card.market) { box.append(el("p", "hint", "No TCGplayer price is recorded for this version.")); return box; }
  for (const entry of card.market.prices) {
    const row = el("div", "market-row"), value = entry.market ?? entry.low, right = el("span");
    right.append(el("strong", "", `${entry.market == null ? "from " : ""}${inMine(value)}`));
    const details = [myRate() && usd(value), entry.market != null && entry.low != null && `low ${usd(entry.low)}`].filter(Boolean).join(", "); if (details) right.append(` (${details})`);
    row.append(el("span", "", entry.finish), right); box.append(row);
  }
  box.append(el("p", "hint", `${card.market.updated ? `Prices from ${dayOf(card.market.updated)}. ` : ""}${rateNote()}`));
  return box;
}
function cardFacts(card) {
  return [printingLabel(card), [card.rarity, ...card.treatments].filter(Boolean).join(" · "), card.type, card.artist && `Art by ${card.artist}`].filter(Boolean).map(text => el("p", "overview-meta", text));
}
// One line of prices that opens TCGplayer; the enlarged view has the full breakdown.
function tcgplayerLink(card, url, direct, showPrices) {
  const link = el("a", "tcgplayer-link"); link.href = url; link.target = "_blank"; link.rel = "noopener noreferrer";
  const prices = showPrices ? card?.market?.prices || [] : [];
  if (!prices.length) { link.textContent = direct ? "View on TCGplayer ↗" : "Search TCGplayer ↗"; return link; }
  const { updated } = card.market, old = updated && Date.now() - Date.parse(updated) > 7 * 24 * 60 * 60000;
  link.textContent = `TCGplayer${myRate() ? "" : " (USD)"}: ${prices.map(entry => `${entry.finish} ${entry.market == null ? "from " : ""}${inMine(entry.market ?? entry.low)}`).join(" · ")}${old ? ` (${dayOf(updated)})` : ""} ↗`;
  link.title = `${prices.map(entry => `${entry.finish} ${usd(entry.market ?? entry.low)}`).join(", ")}. ${updated ? `Prices from ${dayOf(updated)}. ` : ""}${rateNote()} Opens TCGplayer.`;
  return link;
}
// The card itself, shown before and above the store listings so it can be reviewed while they load.
function renderCardOverview(data, changeVersion) {
  const { card, products = [], choices } = data, known = getTCGplayerCard(data.cardNumber), first = products[0];
  const overview = el("article", "card-overview"), url = known?.url || cardTCGplayerUrl(card, data.cardNumber);
  const sources = card ? cardImages(card) : [...(known ? [known.image] : []), ...getImageSources(products.filter(product => product.match !== "review")).map(source => source.src)];
  if (card || sources.length) {
    const imageLink = el("a", "overview-image-link"); imageLink.href = url; imageLink.target = "_blank"; imageLink.rel = "noopener noreferrer"; imageLink.setAttribute("aria-label", "Open this card on TCGplayer");
    imageLink.append(cardPicture(sources, "overview-image", `Card image for ${card?.name || data.cardNumber}`)); overview.append(imageLink);
  }
  const details = el("div", "overview-details");
  details.append(el("h2", "overview-title", card?.name || first?.title || data.cardNumber));
  details.append(el("p", "overview-meta", !card ? "Matched on your text" : data.anyPrinting ? "Any printing" : [printingLabel(card), card.rarity, ...card.treatments].filter(Boolean).join(" · ")));
  if (data.notice) details.append(el("p", "overview-note", data.notice));
  const actions = el("div", "overview-actions");
  actions.append(tcgplayerLink(card, url, Boolean(known || card?.tcgplayerIds?.length), !data.anyPrinting));
  const others = (choices?.cards.length || 0) + (choices?.related.length || 0);
  if (changeVersion && card && !data.anyPrinting && others > 1) {
    const change = el("button", "secondary change-version", `Change version (${others})`); change.type = "button"; change.addEventListener("click", changeVersion); actions.append(change);
  }
  details.append(actions); overview.append(details); return overview;
}
const zoom = $("#card-zoom");
zoom.addEventListener("click", event => { if (event.target === zoom) zoom.close(); });
async function enlargeCard(card, choose) {
  const draw = (shown, note) => {
    const close = el("button", "secondary", "Close"), use = el("button", "", "Use this version"), actions = el("div", "zoom-actions");
    close.type = use.type = "button"; close.addEventListener("click", () => zoom.close()); use.addEventListener("click", () => { zoom.close(); choose(card); });
    actions.append(close, use);
    zoom.replaceChildren(cardPicture(cardImages(shown), "zoom-picture", `${shown.name}, ${printingLabel(shown)}`), el("h2", "overview-title", shown.name), ...cardFacts(shown), note ? el("p", "hint", note) : renderMarket(shown), actions);
    use.focus();
  };
  zoom.dataset.cardId = card.id; draw(card, card.market ? "" : "Loading TCGplayer details…"); zoom.showModal();
  if (card.market) return;
  let shown = card, note = "";
  try { const reply = await send({ type: "CARD_DETAILS", cardId: card.id }); if (!reply.ok) throw new Error(reply.error); shown = reply.data; }
  catch (error) { note = `TCGplayer details could not be loaded: ${error.message}`; }
  if (zoom.open && zoom.dataset.cardId === card.id) draw(shown, note);
}
const MAX_SHOWN = 60;
function renderChoices(container, { cards, related }, choose, keepCurrent) {
  const heading = el("div", "choice-heading"); heading.append(el("h2", "section-title", `Which version? ${cards.length} found${related.length ? `, ${related.length} related` : ""}`));
  if (keepCurrent) { const keep = el("button", "secondary", "Keep current version"); keep.type = "button"; keep.addEventListener("click", keepCurrent); heading.append(keep); }
  const filter = el("input"); filter.type = "text"; filter.placeholder = "Filter by name, set, number or version"; filter.setAttribute("aria-label", "Filter versions");
  const rarities = countRarities([...cards, ...related]), rarity = el("select", "rarity-filter"); rarity.setAttribute("aria-label", "Filter by rarity");
  rarity.append(...[["", "All rarities"], ...rarities.map(([name, count]) => [name, `${name} (${count})`])].map(([value, label]) => { const option = el("option", "", label); option.value = value; return option; }));
  const filters = el("div", "choice-filters"); filters.append(filter, ...(rarities.length > 1 ? [rarity] : []));
  const body = el("div");
  const tile = card => {
    const box = el("div", "choice"), pick = el("button", "choice-pick"), larger = el("button", "choice-enlarge secondary", "Enlarge"); pick.type = larger.type = "button";
    pick.append(cardPicture([card.thumb, ...cardImages(card)].filter(Boolean), "choice-picture"), el("strong", "", card.name), el("span", "", printingLabel(card)));
    const version = [card.rarity, ...card.treatments.filter(item => item !== card.rarity)].filter(Boolean).join(" · "); if (version) pick.append(el("span", "", version));
    larger.setAttribute("aria-label", `Enlarge ${card.name}, ${printingLabel(card)}`);
    pick.addEventListener("click", () => choose(card)); larger.addEventListener("click", () => enlargeCard(card, choose));
    box.append(pick, larger); return box;
  };
  const section = list => {
    const nodes = groupBySet(list.slice(0, MAX_SHOWN)).flatMap(group => { const grid = el("div", "choice-grid"); grid.append(...group.cards.map(tile)); return group.title ? [el("h3", "choice-set", group.title), grid] : [grid]; });
    if (list.length > MAX_SHOWN) nodes.push(el("p", "hint", `Showing ${MAX_SHOWN} of ${list.length}. Type to narrow the list.`));
    return nodes;
  };
  const draw = () => {
    const main = filterCards(cards, filter.value, rarity.value), others = filterCards(related, filter.value, rarity.value);
    body.replaceChildren(...section(main), ...(others.length ? [el("h2", "section-title related-title", "Related cards"), ...section(others)] : []));
    if (!main.length && !others.length) body.append(el("p", "hint", "No versions fit that filter."));
  };
  filter.addEventListener("input", draw); rarity.addEventListener("change", draw); draw(); container.replaceChildren(heading, filters, body);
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
function renderResults(container, data, changeVersion) {
  container.replaceChildren(renderCardOverview(data, changeVersion));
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
async function send(message) {
  let reply = null;
  try { reply = await chrome.runtime.sendMessage(message); } catch { /* No background script answered; checkReply explains. */ }
  return checkReply(message.type, reply);
}
function showError(status, error) {
  status.textContent = `Error: ${error.message}`;
  if (!(error instanceof ReloadNeededError)) return;
  const reload = el("button", "reload-button", "Reload extension"); reload.type = "button"; reload.addEventListener("click", () => chrome.runtime.reload()); status.append(" ", reload);
}
/* A search has two steps: identify the card (choosing its version if needed), then check the stores.
   item: { request: { term, cardId?, tcgplayerId?, game?, choices? }, status, container, onPick, onChange, onKeep }
   Starting a new step on an item makes any earlier step on it stale, so late answers are ignored. */
const newItem = (request, status, container) => ({ request, status, container, run: null, identity: null, results: null, onPick() {}, onChange() {}, onKeep() {} });
function startRun(item) {
  if (item.run?.searching) chrome.runtime.sendMessage({ type: "CANCEL_SEARCH", requestId: item.run.id }).catch(() => {});
  item.run = { id: crypto.randomUUID(), searching: false }; return item.run;
}
const searchMessage = (type, item, run) => {
  const { term, cardId, game: requestGame } = item.request;
  return {
    type, requestId: run.id, cardNumber: term, cardId, tcgplayerId: cardId ? null : item.request.tcgplayerId || (/^\d{5,}$/.test(term) ? term : null), game: requestGame || game.value,
    anyPrinting: printingMode.value === "any", includeJapanese: includeJapanese.checked, includeGraded: includeGraded.checked
  };
};
// Returns false when a newer step replaced this one.
async function identifyItem(item) {
  const term = item.request.term = String(item.request.term || "").trim(); if (!term) throw new Error("Enter a card name, number, or product code.");
  const run = startRun(item); item.identity = item.results = null;
  item.status.textContent = `Looking up ${term}…`;
  let reply;
  try { reply = await send(searchMessage("IDENTIFY_CARD", item, run)); } catch (error) { if (item.run !== run) return false; throw error; }
  if (item.run !== run) return false;
  if (!reply.ok) throw new Error(reply.error || "The card could not be looked up.");
  const data = reply.data, choices = item.request.choices || data.choices;
  if (data.needsChoice) { showPicker(item, choices); return true; }
  item.identity = { ...data, choices };
  item.container.replaceChildren(renderCardOverview(item.identity, () => changeVersion(item)));
  item.status.textContent = `Found ${data.card?.name || term}.`;
  return true;
}
function showPicker(item, choices, keepCurrent) {
  item.status.textContent = `Choose the version of ${item.request.term} you want.`;
  renderChoices(item.container, choices, card => {
    item.request = { term: item.request.term, cardId: card.id, game: card.game, choices }; item.container.replaceChildren(); item.onPick();
  }, keepCurrent);
}
function changeVersion(item) {
  const { identity, results } = item, previous = [...item.container.childNodes], message = item.status.textContent;
  startRun(item); item.identity = item.results = null; item.onChange();
  showPicker(item, identity.choices, () => {
    // Finished results come straight back; an interrupted search starts again.
    if (!results) { item.onPick(); return; }
    startRun(item); item.identity = identity; item.results = results; item.container.replaceChildren(...previous); item.status.textContent = message; item.onKeep();
  });
}
async function searchStores(item) {
  if (!settings.enabledStoreIds.length) throw new Error("Enable at least one store in the Stores list before searching.");
  const run = startRun(item), name = item.identity.card?.name || item.request.term; run.searching = true;
  const onProgress = message => {
    if (message?.type !== "SEARCH_PROGRESS" || message.requestId !== run.id || item.run !== run) return;
    item.status.textContent = message.pausedMs > 1000 ? `Stores are limiting requests. Waiting about ${Math.ceil(message.pausedMs / 1000)}s… (${message.done} of ${message.total} done)` : `Checked ${message.done} of ${message.total} stores for ${name}…`;
  };
  item.status.textContent = `Checking stores for ${name}…`;
  chrome.runtime.onMessage.addListener(onProgress);
  let reply;
  try { reply = await send(searchMessage("SEARCH_CARD", item, run)); }
  catch (error) { if (item.run !== run) return false; throw error; }
  finally { run.searching = false; chrome.runtime.onMessage.removeListener(onProgress); }
  if (item.run !== run) return false;
  if (!reply.ok) throw new Error(reply.error || "Search failed.");
  // The first step's card carries the TCGplayer details; the search only needs its identity.
  const data = item.results = { ...reply.data, card: item.identity.card || reply.data.card, choices: item.identity.choices };
  item.status.textContent = `Results for ${data.card ? data.card.name : data.cardNumber}`;
  renderResults(item.container, data, () => changeVersion(item));
  const tcgplayerId = item.request.tcgplayerId || (/^\d{5,}$/.test(item.request.term) ? item.request.term : null);
  if (tcgplayerId && !data.card && !data.products.length) item.container.append(renderTCGplayerSingles(item.request.term, { url: `https://www.tcgplayer.com/product/${tcgplayerId}?Language=English`, image: `https://product-images.tcgplayer.com/fit-in/400x400/${tcgplayerId}.jpg` }));
  return true;
}
function setSingleBusy(busy) { singleButton.disabled = busy; singleButton.textContent = busy ? "Searching…" : "Search"; }
async function runSingle(request) {
  if (single) startRun(single);
  const item = single = newItem(request, statusBox, resultsBox);
  item.onPick = () => runSingleItem(item); item.onChange = () => setSingleBusy(false);
  resultsBox.replaceChildren(); await runSingleItem(item);
}
async function runSingleItem(item) {
  setSingleBusy(true);
  let current = true;
  try { current = await identifyItem(item); if (current && item.identity) current = await searchStores(item); }
  catch (error) { showError(statusBox, error); }
  if (current && single === item) setSingleBusy(false);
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
  if (single && !singleButton.disabled && !$("#panel-single").hidden) runSingle(single.request);
}));
function setMultiBusy(busy) { multiButton.disabled = busy; multiButton.textContent = busy ? "Searching…" : "Search all"; }
// Versions are chosen for the whole list first, then the stores are searched for every card in one go.
multiButton.addEventListener("click", async () => {
  const entries = parseReferences(multiInput.value, defaultQty.value); if (!entries.length) { multiStatus.textContent = "Add one or more card references first."; multiResults.replaceChildren(); return; }
  batch?.items.forEach(startRun);
  const current = batch = { items: [], identified: false, searching: false, finished: false };
  setMultiBusy(true); multiResults.replaceChildren();
  current.items = entries.map(entry => {
    const section = el("section", "multi-card"), status = el("p", "hint", "Waiting…"), result = el("div", "results");
    section.append(el("h2", "", `${entry.reference} · Qty ${entry.quantity}`), status, result); multiResults.append(section);
    const item = newItem({ term: entry.reference }, status, result);
    item.onPick = async () => {
      const identified = await attempt(item, () => identifyItem(item));
      // Once the list is being searched, a newly chosen card is searched right away.
      if (identified && item.identity && current.searching) await searchItem(current, item); else updateBatch(current);
    };
    item.onChange = item.onKeep = () => updateBatch(current);
    return item;
  });
  for (const [index, item] of current.items.entries()) {
    if (batch !== current) return;
    multiStatus.textContent = `Looking up ${index + 1} of ${entries.length}: ${item.request.term}`;
    await attempt(item, () => identifyItem(item));
  }
  current.identified = true; updateBatch(current);
});
async function attempt(item, work) {
  item.failed = false;
  try { return await work(); } catch (error) { item.failed = true; showError(item.status, error); return false; }
}
async function searchItem(current, item) {
  item.started = true; await attempt(item, () => searchStores(item)); updateBatch(current);
}
function updateBatch(current) {
  if (batch !== current || !current.identified) return;
  const waiting = current.items.filter(item => !item.identity && !item.failed).length;
  if (!current.searching) {
    if (!waiting) { searchBatch(current); return; }
    setMultiBusy(false); multiStatus.textContent = `Choose a version for ${waiting} card(s) below. The stores are searched once all are chosen. `;
    if (current.items.some(item => item.identity)) { const skip = el("button", "secondary", "Search without them"); skip.type = "button"; skip.addEventListener("click", () => searchBatch(current)); multiStatus.append(skip); }
    return;
  }
  if (!current.finished) return;
  const found = current.items.filter(item => item.results?.products.length).length;
  multiStatus.textContent = `Finished: listings found for ${found} of ${current.items.length} card reference(s).${waiting ? ` ${waiting} need you to choose a version.` : ""}`;
}
async function searchBatch(current) {
  if (current.searching) return;
  current.searching = true; setMultiBusy(true);
  // One card at a time: the stores share a request limit, so running them together only triggers it sooner.
  for (const [index, item] of current.items.entries()) {
    if (batch !== current) return;
    if (!item.identity || item.started) continue;
    multiStatus.textContent = `Searching stores for ${index + 1} of ${current.items.length}: ${item.request.term}`;
    await searchItem(current, item);
  }
  if (batch !== current) return;
  current.finished = true; setMultiBusy(false); updateBatch(current);
}
// Stores in the user's regions, their own, and any other they have switched on.
function visibleStores() { const enabled = new Set(settings.enabledStoreIds); return stores.filter(store => store.custom || enabled.has(store.id) || (settings.regions || ["CA"]).includes(store.region)); }
function renderStoreSettings() {
  storeList.replaceChildren(); const enabled = new Set(settings.enabledStoreIds);
  const mine = visibleStores();
  mine.forEach(store => {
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
function updateStoreCount() { storeCount.textContent = `${settings.enabledStoreIds.length} of ${visibleStores().length} enabled`; }
async function saveSettings(patch) { storeSettingsStatus.textContent = "Saving…"; try { const reply = await send({ type: "SAVE_SETTINGS", settings: patch }); storeSettingsStatus.textContent = reply.ok ? "Saved." : "Could not save settings."; } catch (error) { showError(storeSettingsStatus, error); } }
async function visitStore(store) {
  try {
    await chrome.tabs.create({ url: store.origin });
  } catch (error) {
    storeSettingsStatus.textContent = `Could not open ${store.name}: ${error.message}`;
  }
}
async function testStore(store, button) { button.disabled = true; button.textContent = "Checking…"; try { const result = await send({ type: "TEST_STORE", store }); setConnection(store.id, Boolean(result.ok), result.error); } catch (error) { showError(storeSettingsStatus, error); } button.disabled = false; button.textContent = "Check"; }
async function loadStores() {
  const [settingsResponse, storesResponse] = await Promise.all([send({ type: "GET_SETTINGS" }), send({ type: "GET_STORES" })]);
  if (settingsResponse.ok) settings = { ...settings, ...settingsResponse.settings };
  if (!Array.isArray(settings.enabledStoreIds)) settings.enabledStoreIds = STORES.filter(s => s.enabled).map(s => s.id);
  const options = settings.searchOptions || {};
  printingMode.value = options.printing === "any" ? "any" : "exact"; includeJapanese.checked = Boolean(options.japanese); includeGraded.checked = Boolean(options.graded);
  updateFilterCount();
  stores = storesResponse.stores || [...STORES]; regions = storesResponse.regions || [];
  renderStoreSettings(); renderRegionForm(); await updateStoreNotices();
}
/* Notices at the top of the panel, one per topic. */
function showNotice(id, text, actions = []) {
  document.querySelector(`#notices [data-notice="${id}"]`)?.remove(); if (!text) return;
  const box = el("div", "notice"), row = el("div", "notice-actions"); box.dataset.notice = id;
  for (const [label, run, secondary] of actions) { const button = el("button", secondary ? "secondary" : "", label); button.type = "button"; button.addEventListener("click", () => run(button)); row.append(button); }
  box.append(el("span", "", text)); if (actions.length) box.append(row); $("#notices").append(box); return box;
}
const permissionsFor = list => ({ origins: list.map(store => `${store.origin}/*`) });
const names = list => list.length > 4 ? `${list.slice(0, 3).map(store => store.name).join(", ")} and ${list.length - 3} more` : list.map(store => store.name).join(", ");
async function updateStoreNotices() {
  const enabled = new Set(settings.enabledStoreIds), checks = await Promise.all(stores.filter(store => enabled.has(store.id) && !store.builtIn && !store.closed).map(async store => await chrome.permissions.contains(permissionsFor([store])) ? null : store));
  const blocked = checks.filter(Boolean), fresh = newStores(stores, settings);
  // Synced or shared stores arrive without this computer's permission.
  showNotice("permission", blocked.length ? `Chrome needs your permission to search ${names(blocked)}.` : "", [["Allow", async () => { if (await chrome.permissions.request(permissionsFor(blocked))) updateStoreNotices(); }]]);
  const settle = async add => {
    if (add && !await chrome.permissions.request(permissionsFor(fresh))) return;
    const knownStoreIds = [...new Set([...(settings.knownStoreIds || []), ...fresh.map(store => store.id)])], enabledStoreIds = add ? [...new Set([...settings.enabledStoreIds, ...fresh.map(store => store.id)])] : settings.enabledStoreIds;
    settings = { ...settings, knownStoreIds, enabledStoreIds }; await saveSettings({ knownStoreIds, enabledStoreIds }); renderStoreSettings(); updateStoreNotices();
  };
  showNotice("new-stores", fresh.length ? `New where you shop: ${names(fresh)}.` : "", [["Add", () => settle(true)], ["No thanks", () => settle(false), true]]);
}
/* Where the user shops, and their currency. Shown at the top the first time, then inside Stores. */
const regionForm = $("#region-form"), currencySelect = $("#currency"), regionStatus = $("#region-status");
function renderRegionForm() {
  const first = !settings.regions, chosen = settings.regions || regions.filter(region => navigator.language.endsWith(`-${region.id}`)).map(region => region.id);
  $("#region-choices").replaceChildren(...regions.map(region => { const label = el("label", "check"), box = el("input"); box.type = "checkbox"; box.value = region.id; box.checked = chosen.includes(region.id); label.append(box, ` ${region.name} (${stores.filter(store => store.region === region.id && !store.custom && !store.closed).length} stores)`); return label; }));
  currencySelect.replaceChildren(...Object.entries(CURRENCIES).map(([code, name]) => { const option = el("option", "", `${name} (${code})`); option.value = code; return option; }));
  currencySelect.value = settings.currency || regions.find(region => chosen.includes(region.id))?.currency || "CAD";
  $("#region-save").textContent = first ? "Start" : "Save";
  $("#setup").hidden = !first; (first ? $("#setup") : $("#region-home")).append(regionForm);
}
// The first region picked sets the currency until the user chooses one themselves.
$("#region-choices").addEventListener("change", () => { if (settings.currency || currencySelect.dataset.touched) return; const first = regionForm.querySelector("input:checked"); if (first) currencySelect.value = regions.find(region => region.id === first.value).currency; });
currencySelect.addEventListener("change", () => { currencySelect.dataset.touched = "1"; });
regionForm.addEventListener("submit", async event => {
  event.preventDefault(); regionStatus.textContent = "";
  const after = [...regionForm.querySelectorAll("input:checked")].map(box => box.value), plan = planRegions(stores, settings, settings.regions || null, after);
  try {
    const ask = plan.turnedOn.filter(store => !store.builtIn);
    if (ask.length && !await chrome.permissions.request(permissionsFor(ask))) throw new Error("Permission was not granted, so nothing was changed.");
    const patch = { regions: after, currency: currencySelect.value, enabledStoreIds: plan.enabledStoreIds, knownStoreIds: plan.knownStoreIds };
    settings = { ...settings, ...patch }; await saveSettings(patch); renderStoreSettings(); renderRegionForm(); updateStoreNotices();
    regionStatus.textContent = after.length ? "Saved." : "Saved. Add your own stores below.";
    if (!after.length) $(".store-settings").open = true;
  } catch (error) { regionStatus.textContent = error.message; }
});
$("#save-stores").addEventListener("click", () => {
  const link = el("a"); link.href = URL.createObjectURL(new Blob([writeStoreList(stores, settings.enabledStoreIds)], { type: "application/json" })); link.download = "tcg-price-checker-stores.json"; link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000); storeSettingsStatus.textContent = "Store list saved to your downloads.";
});
const storeFile = $("#store-file"), storeImport = $("#store-import");
$("#load-stores").addEventListener("click", () => storeFile.click());
storeFile.addEventListener("change", async () => {
  const [file] = storeFile.files; if (!file) return;
  storeImport.replaceChildren();
  try { showStoreImport(readStoreList(await file.text(), stores)); } catch (error) { storeSettingsStatus.textContent = error.message; }
  storeFile.value = "";
});
// Shows what a list would change before applying it, since it may come from someone else.
function showStoreImport(plan) {
  storeSettingsStatus.textContent = "";
  const enabled = new Set(settings.enabledStoreIds), on = plan.enable.filter(id => !enabled.has(id)).length, off = plan.disable.filter(id => enabled.has(id)).length;
  if (!plan.added.length && !on && !off) { storeSettingsStatus.textContent = "Your stores already match that list."; return; }
  const apply = el("button", "", "Use this list"), cancel = el("button", "secondary", "Cancel"), actions = el("div", "import-actions"); apply.type = cancel.type = "button";
  const items = el("ul"); items.append(...plan.added.map(store => el("li", "", `Add ${store.name} (${new URL(store.origin).hostname})`)), ...(on ? [el("li", "", `Turn on ${on} store(s)`)] : []), ...(off ? [el("li", "", `Turn off ${off} store(s)`)] : []), ...(plan.skipped ? [el("li", "", `Skip ${plan.skipped} entry(s) without a valid address`)] : []));
  cancel.addEventListener("click", () => storeImport.replaceChildren());
  apply.addEventListener("click", async () => {
    apply.disabled = true;
    try {
      if (plan.added.length && !await chrome.permissions.request({ origins: plan.added.map(store => `${store.origin}/*`) })) throw new Error("Permission was not granted, so nothing was changed.");
      const added = plan.added.map(store => ({ id: `custom-${crypto.randomUUID()}`, name: store.name, origin: store.origin, platform: "shopify", enabled: true, custom: true }));
      const selected = new Set([...settings.enabledStoreIds, ...plan.enable, ...added.filter((_, index) => plan.added[index].enabled).map(store => store.id)]); plan.disable.forEach(id => selected.delete(id));
      settings = { ...settings, customStores: [...(settings.customStores || []), ...added], enabledStoreIds: [...selected] }; stores.push(...added);
      await saveSettings({ customStores: settings.customStores, enabledStoreIds: settings.enabledStoreIds }); renderStoreSettings(); storeImport.replaceChildren(); updateStoreNotices();
    } catch (error) { storeSettingsStatus.textContent = error.message; apply.disabled = false; }
  });
  actions.append(cancel, apply); storeImport.replaceChildren(el("strong", "", "This list will:"), items, actions);
}
// Adds a shop after checking that its search works. Must start from a click, because Chrome asks for permission.
async function addStore(origin, name = "") {
  const existing = stores.find(store => store.origin.toLowerCase() === origin.toLowerCase());
  if (existing?.closed) throw new Error(`${existing.name} has closed.`);
  if (existing && settings.enabledStoreIds.includes(existing.id)) throw new Error(`${existing.name} is already in your list.`);
  const permission = { origins: [`${origin}/*`] }, had = await chrome.permissions.contains(permission);
  if (!had && !await chrome.permissions.request(permission)) throw new Error("Permission was not granted; the store was not added.");
  storeSettingsStatus.textContent = `Checking ${new URL(origin).hostname}…`;
  const check = await send({ type: "CHECK_SHOP", origin });
  if (!check.ok) { if (!had) await chrome.permissions.remove(permission).catch(() => {}); throw new Error(`This store can't be added: ${check.error} Only Shopify stores work.`); }
  const store = existing || { id: `custom-${crypto.randomUUID()}`, name: name || check.name, origin, platform: "shopify", enabled: true, custom: true };
  const customStores = existing ? settings.customStores || [] : [...(settings.customStores || []), store], enabledStoreIds = [...new Set([...settings.enabledStoreIds, store.id])];
  settings = { ...settings, customStores, enabledStoreIds }; if (!existing) stores.push(store);
  await saveSettings({ customStores, enabledStoreIds }); renderStoreSettings(); setConnection(store.id, true, "Shopify search responded.");
  storeSettingsStatus.textContent = `Added ${store.name}.`; return store;
}
addStoreForm.addEventListener("submit", async event => {
  event.preventDefault(); addStoreButton.disabled = true;
  try { await addStore(cleanOrigin($("#new-store-url").value.trim()), $("#new-store-name").value.trim()); addStoreForm.reset(); }
  catch (error) { storeSettingsStatus.textContent = error.message || "Could not add store."; }
  finally { addStoreButton.disabled = false; }
});
$("#add-current").addEventListener("click", async () => {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    // Chrome hides the address of pages the extension has no access to. The right-click menu always works.
    if (!/^https:/.test(tab?.url || "")) throw new Error("Chrome isn't sharing this page's address. Right-click the shop's page and choose \"Add this store to TCG Price Checker\".");
    await addStore(new URL(tab.url).origin);
  } catch (error) { storeSettingsStatus.textContent = error.message; }
});
async function showPendingShop() {
  const { pendingShop } = await chrome.storage.session.get("pendingShop"); if (!pendingShop) return;
  await chrome.storage.session.remove("pendingShop");
  showNotice("pending", `Add ${new URL(pendingShop).hostname} to your stores?`, [["Add store", async button => {
    button.disabled = true;
    try { const store = await addStore(pendingShop); showNotice("pending", `Added ${store.name}.`, [["OK", () => showNotice("pending"), true]]); }
    catch (error) { showNotice("pending", error.message, [["OK", () => showNotice("pending"), true]]); }
  }], ["Not now", () => showNotice("pending"), true]]);
}
chrome.runtime.onMessage.addListener(message => {
  if (message?.type === "PENDING_SHOP") showPendingShop();
  if (message?.type === "SETTINGS_SYNCED") loadStores().catch(() => {});
});
async function removeStore(store) {
  settings.customStores = (settings.customStores || []).filter(item => item.id !== store.id); settings.enabledStoreIds = settings.enabledStoreIds.filter(id => id !== store.id); stores = stores.filter(item => item.id !== store.id); connectionStates.delete(store.id);
  await saveSettings({ customStores: settings.customStores, enabledStoreIds: settings.enabledStoreIds }); renderStoreSettings(); updateStoreNotices();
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
    const codeGame = ["gundam", "onepiece"].includes(page?.game) ? page.game : undefined;
    if (mapped) detected = { term: mapped.cardNumber, tcgplayerId: page.tcgplayerProductId };
    else if (page?.isProduct && page.title && (page.game === "magic" || page.game === "pokemon")) detected = { term: page.title.slice(0, 150), game: page.game, tcgplayerId: page.tcgplayerProductId };
    else if (code) detected = { term: code, game: codeGame, tcgplayerId: page?.tcgplayerProductId };
    else if (codeGame && page.isProduct && page.title) detected = { term: page.title.slice(0, 150), game: codeGame, tcgplayerId: page.tcgplayerProductId };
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
send({ type: "GET_UPDATE" }).then(reply => {
  if (!reply.data) return;
  const link = el("a", "", "How to update ↗"); link.href = "https://github.com/robostrike/Chrome_Extension_TCG_Check#install-or-update"; link.target = "_blank"; link.rel = "noopener noreferrer";
  showNotice("update", `Version ${reply.data} is available. `).append(link);
}).catch(() => { /* Checked again next time. */ });
send({ type: "GET_RATE" }).then(reply => { usdRates = reply.data || null; }).catch(() => { /* Prices stay in US dollars. */ });
showPendingShop();
loadStores().catch(error => {
  renderStoreSettings();
  if (error instanceof ReloadNeededError) showError(statusBox, error); else storeSettingsStatus.textContent = "Could not load saved store selection.";
});
