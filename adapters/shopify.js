import { compareLevels, finishLabel, matchProduct } from "../matching.js";
import { storeClient } from "../http.js";

const MAX_DETAILS = { exact: 5, any: 8 };
const currencies = new Map();

const RARITIES = [
  "Special Illustration Rare", "Illustration Rare", "Hyper Rare", "Double Rare",
  "Secret Rare", "Ultra Rare", "Super Rare", "Mythic Rare", "Alternate Art",
  "Promo", "Uncommon", "Common", "Rare", "Mythic", "Legendary"
];

function extractRarity(detail) {
  const find = text => RARITIES.find(rarity => new RegExp(`(?:^|[^a-z])${rarity}(?:$|[^a-z])`, "i").test(text));
  // "Legendary Creature" is a Magic card type, not a rarity.
  const tags = (detail.tags || []).filter(tag => !/legendary (?:creature|artifact|land|enchantment|planeswalker)|^card ?type/i.test(tag)).join(" | ");
  return find(tags) || find(detail.title || "") || null;
}

async function getStoreCurrency(origin, client) {
  if (currencies.has(origin)) return currencies.get(origin);
  try {
    const cart = await client.getJson(`${origin}/cart.js`);
    if (cart.currency) currencies.set(origin, cart.currency);
    return cart.currency || null;
  } catch { return null; }
}

const absolute = url => url?.startsWith("//") ? `https:${url}` : url;

function getImageUrls(product, detail) {
  return [...new Set([detail?.featured_image, ...(detail?.images || []), product.image]
    .map(value => typeof value === "string" ? value : value?.url)
    .filter(Boolean)
    .map(absolute))];
}

// Most specific wording first; the second is only used when the first finds nothing usable.
export function buildSearchTerms(target) {
  const card = target.cards[0];
  if (card.game === "code") return [card.code];
  if (card.code) return target.anyPrinting ? [card.code] : unique([card.code, `${card.searchName} ${card.treatments.join(" ")} ${card.setName.replace(/^[^:]*:\s*/, "")}`]);
  if (target.anyPrinting) return [card.searchName];
  const bare = String(card.number || "").replace(/[a-z★†]+$/i, "");
  if (card.game === "pokemon") {
    const number = card.number ? (card.total && /^\d+$/.test(card.number) ? `${card.number}/${String(card.total).padStart(card.number.length, "0")}` : card.number) : "";
    return unique([`${card.searchName} ${number}`, `${card.searchName} ${card.setName}`]);
  }
  if (card.game === "magic") {
    return unique([`${card.searchName} ${card.setName}`, card.setCode && bare ? `${card.searchName} ${card.setCode.toUpperCase()}-${bare.padStart(3, "0")}` : card.searchName]);
  }
  return [card.searchName];
}

const unique = values => [...new Set(values.map(value => value.replace(/\s+/g, " ").trim()).filter(Boolean))];

export async function searchShopifyStore(store, target, client = storeClient) {
  const found = new Map(), hidden = { japanese: new Set(), graded: new Set() };
  for (const term of buildSearchTerms(target)) {
    const url = new URL("/search/suggest.json", store.origin);
    url.searchParams.set("q", term);
    url.searchParams.set("resources[type]", "product");
    url.searchParams.set("resources[limit]", "10");
    url.searchParams.set("resources[options][unavailable_products]", "show");
    const data = await client.getJson(url);
    const products = data?.resources?.results?.products;
    if (!Array.isArray(products)) throw new Error("Shopify product search is unavailable.");
    for (const product of products) {
      const match = matchProduct(product, target);
      if (match.level === "reject") continue;
      if (match.hidden) hidden[match.hidden].add(product.handle);
      else found.set(product.handle, { product, match });
    }
    if ([...found.values()].some(item => item.match.level !== "review")) break;
  }

  const candidates = [...found.values()].sort((a, b) => compareLevels(a.match.level, b.match.level)
    || Number(Boolean(b.product.available)) - Number(Boolean(a.product.available)))
    .slice(0, target.anyPrinting ? MAX_DETAILS.any : MAX_DETAILS.exact);
  const currency = candidates.length ? await getStoreCurrency(store.origin, client) : null;
  const products = await Promise.all(candidates.map(({ product, match }) => loadDetails(store, product, match, target, currency, client)));
  return {
    products: products.filter(Boolean),
    hidden: { japanese: hidden.japanese.size, graded: hidden.graded.size }
  };
}

async function loadDetails(store, product, match, target, currency, client) {
  const base = { storeId: store.id, storeName: store.name, currency };
  try {
    const detail = await client.getJson(new URL(`/products/${encodeURIComponent(product.handle)}.js`, store.origin));
    // SKUs only appear here, and often carry the set and number the title leaves out.
    const checked = matchProduct({ ...detail, body: detail.description }, target);
    if (checked.level === "reject" || checked.hidden) return null;
    const card = target.cards.find(item => item.id === checked.cardId) || target.cards[0];
    const images = getImageUrls(product, detail);
    return {
      ...base, title: detail.title,
      url: new URL(`/products/${encodeURIComponent(detail.handle)}`, store.origin).toString(),
      image: images[0] || null, images, rarity: extractRarity(detail),
      match: checked.level, matchReason: checked.reason,
      japanese: checked.listing.language === "ja", graded: checked.listing.graded,
      variants: (detail.variants || []).map(variant => ({
        id: String(variant.id), title: variant.title && variant.title !== "Default Title" ? variant.title : "Condition not stated",
        sku: variant.sku || null, finish: finishLabel(variant.title, checked.listing, card),
        price: Number(variant.price) / 100,
        compareAtPrice: variant.compare_at_price == null ? null : Number(variant.compare_at_price) / 100,
        available: Boolean(variant.available)
      }))
    };
  } catch (error) {
    const images = getImageUrls(product, null);
    return {
      ...base, title: product.title, url: product.url ? new URL(product.url, store.origin).toString() : store.origin,
      image: images[0] || null, images, rarity: null, match: match.level, matchReason: match.reason,
      japanese: match.listing.language === "ja", graded: match.listing.graded, variants: [],
      error: `Could not load prices: ${error.message}`
    };
  }
}
