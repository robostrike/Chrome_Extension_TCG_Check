// Decides whether a store listing is the card the user picked, and how sure we are.
import { containsPhrase, fold } from "./text.js";
import { normalizeSetCode, readListing } from "./listing.js";
import { compareVersions } from "./versions.js";

export const LEVELS = ["exact", "likely", "review"];
const rank = { exact: 3, likely: 2, review: 1, reject: 0 };

export function normalizeCardNumber(value) {
  return String(value || "")
    .trim()
    .toUpperCase()
    .replace(/[–—]/g, "-")
    .replace(/\s*-\s*/g, "-")
    .replace(/\s+/g, " ");
}

function splitNumber(value) {
  // The List numbers cards as "CLB-187".
  const match = String(value ?? "").toLowerCase().replace(/\s/g, "").replace(/^[a-z0-9]{3,5}-(?=\d)/, "").match(/^([a-z]*)0*(\d+)([a-z★†]*)$/);
  return match ? { prefix: match[1], digits: match[2], suffix: match[3] } : null;
}

// Subsets such as TG05 or GG44 are separate cards from 5 or 44, but promo codes are often shortened.
const PROMO_PREFIX = /^(swsh|svp|mep|sm|xy|bw|dp|hgss)$/;
const prefixesAgree = (a, b) => a === b || (!a && PROMO_PREFIX.test(b)) || (!b && PROMO_PREFIX.test(a));

// Shops drop leading zeros, promo prefixes (SWSH050 / 050) and suffixes (107p / 107).
export function numbersAgree(left, right) {
  const a = splitNumber(left), b = splitNumber(right);
  if (!a || !b) return false;
  return a.digits === b.digits
    && prefixesAgree(a.prefix, b.prefix)
    && (a.suffix === b.suffix || !a.suffix || !b.suffix);
}

function nameRelation(card, listing) {
  const names = [card.name, ...(card.altNames || [])].map(fold).filter(Boolean);
  if (!names.length) return "unknown";
  if (names.some(name => listing.names.includes(name))) return "same";
  if (names.some(name => containsPhrase(listing.foldedTitle, name))) return "contains";
  return "different";
}

function simplifySet(value) {
  return fold(value).replace(/\b(prerelease|universes beyond|promo cards?|black star promos?)\b/g, match => /promo/.test(match) ? "promos" : " ").replace(/\s+/g, " ").trim();
}

// "match", "conflict", or "unknown" when the listing never names a set.
function setRelation(card, listing) {
  const wanted = simplifySet(card.setName);
  const seen = listing.sets.map(simplifySet).filter(Boolean);
  if (card.game === "magic") {
    // A printed set code beats the set name: promos are often tagged with their parent set.
    if (listing.setCode && card.setCode) return normalizeSetCode(listing.setCode) === normalizeSetCode(card.setCode) ? "match" : "conflict";
    if (seen.some(set => set === wanted || set.endsWith(` ${wanted}`) && /:/.test(listing.sets.join(" ")))) return "match";
    return listing.setCode || seen.length ? "conflict" : "unknown";
  }
  if (!wanted) return "unknown";
  if (seen.some(set => containsPhrase(set, wanted) || (/\bpromos?\b/.test(set) && /\bpromos?\b/.test(wanted)))) return "match";
  if (seen.length) return "conflict";
  return containsPhrase(listing.foldedTitle.replace(/\b\d{1,3} \d{1,3}\b/, " "), wanted) ? "match" : "unknown";
}

function treatmentDistance(card, listing) {
  const wanted = new Set(card.treatments || []), seen = new Set(listing.treatments);
  return [...wanted].filter(item => !seen.has(item)).length + [...seen].filter(item => !wanted.has(item)).length;
}

const result = (level, reason) => ({ level, reason });

function matchMagic(card, listing, siblings, name) {
  const set = setRelation(card, listing);
  if (listing.number) {
    if (!numbersAgree(listing.number, card.number)) return result("reject", "Different collector number");
    if (set === "match") {
      // 107p and 107s are both sold as "107": only the wording tells them apart.
      const rivals = siblings.filter(other => other.id !== card.id && other.setCode === card.setCode && numbersAgree(listing.number, other.number));
      if (!rivals.length) return result("exact", "Set and collector number match");
      const own = treatmentDistance(card, listing), best = Math.min(...rivals.map(other => treatmentDistance(other, listing)));
      if (own < best) return result("exact", "Set, number and version match");
      return own === best ? result("review", "Number is shared by several versions") : result("reject", "Different version");
    }
    const shared = siblings.some(other => other.id !== card.id && numbersAgree(listing.number, other.number));
    if (set === "unknown") return shared ? result("review", "Number matches, but the set isn't stated") : result("likely", "Name and number match; set not stated");
    // A few shops file cards under a neighbouring set (ONE-435 for DMU 435).
    return !shared && siblings.length && card.number.replace(/\D/g, "").length >= 3 && name === "same"
      ? result("likely", "Name and number match, but the store names a different set")
      : result("reject", "Different set");
  }
  if (set === "conflict") return result("reject", "Different set");
  if (set === "unknown") return result("review", "Store gives no set or number");
  const rivals = siblings.filter(other => other.id !== card.id && other.setCode === card.setCode);
  const own = treatmentDistance(card, listing);
  if (!rivals.length) return own === 0 ? result("likely", "Name and set match; no number given") : result("review", "Name and set match, but the version is unclear");
  const best = Math.min(...rivals.map(other => treatmentDistance(other, listing)));
  if (own < best) return result("likely", "Name, set and version match; no number given");
  return own === best ? result("review", "Several versions fit this listing") : result("reject", "Different version");
}

function matchPokemon(card, listing, name) {
  const set = setRelation(card, listing);
  if (!listing.number) return set === "conflict" ? result("reject", "Different set") : result("review", "Store gives no card number");
  if (!numbersAgree(listing.number, card.number)) return result("reject", "Different card number");
  const plain = /^\d+$/.test(card.number) && /^\d+$/.test(String(listing.total || ""));
  if (card.total && listing.total && plain && Number(card.total) !== Number(listing.total)) return result("reject", "Different set size");
  if (set === "conflict") return result("review", "Number matches, but the store names a different set");
  if (name === "unknown") return result("likely", "Number matches; name not checked");
  if (card.total && listing.total && plain) return result("exact", "Name and full card number match");
  return set === "match" ? result("exact", "Name, set and number match") : result("likely", "Name and number match; set not stated");
}

function matchCode(card, listing, product) {
  const code = normalizeCardNumber(card.code).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`(^|[^A-Z0-9])${code}($|[^A-Z0-9])`, "i");
  if (pattern.test(`${listing.title} ${product.handle || ""}`)) return result("exact", "Product code matches");
  const extra = `${(product.tags || []).join(" ")} ${(product.variants || []).map(variant => variant.sku).join(" ")} ${product.body || product.description || ""}`;
  return pattern.test(extra) ? result("likely", "Product code appears in the store's details") : result("reject", "Product code not found");
}

const CODE_GAMES = { gundam: /gundam/i, onepiece: /one[\s-]?piece/i };
const VERSION_REASONS = { exact: "Product code and version match", likely: "Product code matches; the version wording differs slightly", review: "Product code matches, but the version is unclear", reject: "Different version" };

// Gundam and One Piece: the printed code finds the card, then the wording picks the version.
function matchVersion(card, listing, siblings, product) {
  const tags = [].concat(product.tags || []).join(" "), skus = (product.variants || []).map(variant => variant.sku || "").join(" ");
  const about = `${product.type || ""} ${product.vendor || ""} ${listing.title} ${tags}`;
  const other = CODE_GAMES[card.game === "gundam" ? "onepiece" : "gundam"];
  if (/magic|pok[eé]mon|digimon|yu-?gi/i.test(product.type || "") || (other.test(about) && !CODE_GAMES[card.game].test(about))) return result("reject", "Different game");
  const code = matchCode(card, listing, product);
  if (code.level === "reject") return code;
  const hasId = item => item.tcgplayerIds.some(id => listing.tcgplayerIds.includes(id));
  if (hasId(card)) return result("exact", "TCGplayer ID matches");
  if (siblings.some(item => item.id !== card.id && hasId(item))) return result("reject", "TCGplayer ID belongs to another version");
  // A code found only in the details could be a reference to another card, so the name must agree too.
  if (code.level === "likely" && nameRelation(card, listing) === "different") return result("reject", "Different card name");
  const details = `${tags} ${String(product.body || product.description || "").replace(/<[^>]*>/g, " ")}`;
  const level = compareVersions(card, siblings, { title: listing.title, details });
  return result(level, VERSION_REASONS[level]);
}

// SKU formats vary by shop. If one reads as another set while the stated set name agrees, ignore the SKU.
function trustedListing(card, listing) {
  if (!listing.skuOnly || setRelation(card, listing) !== "conflict") return listing;
  const withoutSku = { ...listing, setCode: null, number: null };
  return setRelation(card, withoutSku) === "match" ? withoutSku : listing;
}

function matchOne(card, listing, siblings, product) {
  if (card.game === "code") return matchCode(card, listing, product);
  if (card.game in CODE_GAMES) return matchVersion(card, listing, siblings, product);
  if (card.game !== "any" && listing.game && listing.game !== card.game) return result("reject", "Different game");
  const name = nameRelation(card, listing);
  if (name === "different") return result("reject", "Different card name");
  if (card.game === "any" || (!card.number && !card.id)) return result("review", "Only the name could be checked");
  const reissue = listing.language === "ja" && card.language === "en";
  const hasId = item => (item.tcgplayerIds || []).some(id => listing.tcgplayerIds.includes(id));
  const contradicted = listing.number && !listing.skuOnly && !numbersAgree(listing.number, card.number);
  const sibling = siblings.some(other => other.id !== card.id && hasId(other));
  if (hasId(card) && !sibling && !contradicted) return result("exact", "TCGplayer ID matches");
  if (!hasId(card) && sibling) return result("reject", "TCGplayer ID belongs to another printing");
  const match = card.game === "magic" ? matchMagic(card, trustedListing(card, listing), siblings, name) : matchPokemon(card, listing, name);
  if (reissue && card.game === "pokemon") {
    // Japanese sets are numbered separately, so the English number can't confirm or rule out a printing.
    return result("review", "Japanese printing with the same name; check the number");
  }
  // "Dark X" contains "X": without a number that is too weak to call a match.
  if (name === "contains" && !listing.number && match.level !== "reject") return result("review", "Name only partly matches");
  return match;
}

/**
 * @param target {cards, siblings, includeJapanese, includeGraded}: `cards` are acceptable printings, any one may match.
 * @returns {level, reason, hidden?, listing, cardId}
 */
export function matchProduct(product, target) {
  const listing = readListing(product, target.cards[0]?.game);
  let best = result("reject", "No match");
  if (listing.kind !== "single") best = result("reject", listing.kind === "sealed" ? "Sealed product" : "Not a playable card");
  else if (listing.language === "other") best = result("reject", "Other language");
  else for (const card of target.cards) {
    const match = matchOne(card, listing, target.siblings || [], product);
    if (rank[match.level] > rank[best.level]) best = { ...match, cardId: card.id || null };
    if (best.level === "exact") break;
  }
  const hidden = best.level === "reject" ? null
    : listing.language === "ja" && !target.includeJapanese ? "japanese"
      : listing.graded && !target.includeGraded ? "graded" : null;
  return { ...best, hidden, listing };
}

export function compareLevels(a, b) { return rank[b] - rank[a]; }

const FINISH_LABELS = { nonfoil: "Non-foil", foil: "Foil", etched: "Etched foil", holo: "Holofoil", reverse: "Reverse holo" };

// Finish can live on the product ("… Foil") or on each condition ("Near Mint Foil").
export function finishLabel(variantTitle, listing, card) {
  const own = /\b(foil|holo|reverse|etched)/i.test(variantTitle || "") ? readVariantFinish(variantTitle) : null;
  let finish = own || listing.finish;
  // Each version is sold in one finish, which shops call foil, holofoil or nothing at all.
  if (card?.game in CODE_GAMES && card.finishes?.length === 1) finish = card.finishes[0];
  if (!finish && card?.finishes?.length === 1) finish = card.finishes[0];
  if (!finish && listing.game === "magic") finish = "nonfoil";
  if (!finish && /\bnormal\b/i.test(variantTitle || "")) finish = "nonfoil";
  if (listing.game === "magic" && finish === "holo") finish = "foil";
  const label = finish ? ((listing.game === "pokemon" || card?.game in CODE_GAMES) && finish === "nonfoil" ? "Normal" : FINISH_LABELS[finish]) : "Finish not stated";
  const edition = `${listing.title} ${variantTitle || ""}`;
  const extras = [listing.game === "pokemon" && /\b(1st|first) ed/i.test(edition) ? "1st Edition" : "", listing.game === "pokemon" && /\bshadowless\b/i.test(edition) ? "Shadowless" : "", listing.language === "ja" ? "Japanese" : "", listing.graded ? (listing.grade || "Graded") : ""].filter(Boolean);
  return [...extras, listing.graded && label === "Finish not stated" ? "" : label].filter(Boolean).join(" · ");
}

function readVariantFinish(text) {
  if (/non[-\s]?foil/i.test(text)) return "nonfoil";
  if (/reverse/i.test(text)) return "reverse";
  if (/etched/i.test(text)) return "etched";
  return /holo/i.test(text) ? "holo" : "foil";
}
