// Gundam and One Piece print one product code on several versions (Alternate Art, Manga, SP, LR+).
// Shops and TCGplayer tell them apart with bracketed words, which are compared here.
import { containsPhrase, fold } from "./text.js";

const KNOWN = [
  ["alt", "Alternate Art", /\b(?:alternat(?:e|ive)|alt|parallel)(?: art)?\b/], ["manga", "Manga", /\bmanga\b/], ["sp", "SP", /\b(?:sp|special)(?: card)?\b/],
  ["gold", "Gold", /\bgold\b/], ["silver", "Silver", /\bsilver\b/], ["reprint", "Reprint", /\breprint\b/], ["wanted", "Wanted Poster", /\bwanted(?: poster)?\b/]
];
const NOISE = /^(?:(?:non )?(?:holo)?foil|normal|holo|near mint|nm|english|en|(?:legend|secret|super|uncommon|common)(?: rare)?|rare|sec|leader|l)$/;
const PLUS_RARITY = /^[A-Z]{1,3}(\+{0,2})$/;
const bracketed = text => [...String(text).matchAll(/[([]([^()[\]]+)[)\]]/g)].map(match => match[1].trim());

const isCodeLabel = (label, code) => /^\d{1,3}$/.test(label) || label.toUpperCase() === String(code).toUpperCase();

// tokens: recognised version words. extras: other bracketed text, which may be part of the name.
export function readVersion(text, code, game) {
  const tokens = new Set(), extras = new Set();
  for (const label of bracketed(text)) {
    if (isCodeLabel(label, code)) continue;
    const rarity = game === "gundam" ? label.match(PLUS_RARITY) : null;
    if (rarity && (rarity[1] || /^(?:LR|SR|R|U|C)$/.test(label))) { if (rarity[1]) tokens.add("alt").add(`plus${rarity[1].length}`); continue; }
    let rest = fold(label);
    if (NOISE.test(rest)) continue;
    for (const [token, , pattern] of KNOWN) if (pattern.test(rest)) { tokens.add(token); rest = rest.replace(pattern, " ").replace(/\s+/g, " ").trim(); }
    if (rest && !/^(?:art|version|ver)$/.test(rest)) extras.add(rest);
  }
  return { tokens, extras };
}

// "Monkey.D.Luffy (119) (Alternate Art) (Manga)" becomes a name plus version labels.
export function splitCardName(raw, code, game) {
  const labels = [];
  const name = raw.replace(new RegExp(`\\s+-\\s+${code}\\b`, "i"), "").replace(/\s*[([]([^()[\]]+)[)\]]/g, (whole, label) => {
    if (isCodeLabel(label.trim(), code)) return "";
    const { tokens, extras } = readVersion(`(${label})`, code, game);
    if (!tokens.size || extras.size) return whole;
    labels.push(label.trim()); return "";
  }).trim();
  return { name, bare: name.replace(/\s*[([][^()[\]]+[)\]]/g, "").trim() || name, labels };
}

export const shortSetName = name => String(name || "").replace(/^[^:]*:\s*/, "");

const WEIGHT = { alt: 2 };
function difference(left, right, skip = new Set()) {
  let total = 0;
  for (const item of left) if (!right.has(item) && !skip.has(item)) total += WEIGHT[item] || 1;
  for (const item of right) if (!left.has(item) && !skip.has(item)) total += WEIGHT[item] || 1;
  return total;
}

function mentionedSets(cards, title, details) {
  const found = new Set();
  for (const card of cards) {
    const name = fold(shortSetName(card.setName)), code = fold(card.setCode);
    if (containsPhrase(details, name) || containsPhrase(title, code)) found.add(name);
  }
  // "Come In, World Release Event Cards" also contains "Come In, World".
  return new Set([...found].filter(name => ![...found].some(other => other !== name && containsPhrase(other, name))));
}

/**
 * Ranks every version sharing the code against one listing.
 * @returns "exact" | "likely" | "review" | "reject" for `card`
 */
export function compareVersions(card, siblings, listing) {
  const cards = siblings.some(item => item.id === card.id) ? siblings : [card, ...siblings];
  const code = new RegExp(card.code.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
  const title = fold(listing.title.replace(code, " ")), details = `${title} ${fold(listing.details)}`;
  const sets = mentionedSets(cards, title, details);
  const setWords = new Set(cards.flatMap(item => [fold(item.setName), fold(shortSetName(item.setName)), fold(item.setCode)]));
  const seen = readVersion(listing.title, card.code, card.game);
  const extras = new Set([...seen.extras].filter(word => !setWords.has(word)));
  const versions = new Map(cards.map(item => [item.id, readVersion(item.rawName, item.code, item.game)]));
  // Words every version carries belong to the name, and shops often leave them out.
  const shared = new Set([...versions.get(card.id).extras].filter(word => [...versions.values()].every(version => version.extras.has(word))));
  const distance = item => {
    const version = versions.get(item.id);
    return difference(version.tokens, seen.tokens) + difference(version.extras, extras, shared) + (sets.size && !sets.has(fold(shortSetName(item.setName))) ? 2 : 0);
  };
  const own = distance(card), best = Math.min(Infinity, ...cards.filter(item => item.id !== card.id).map(distance));
  if (own > best) return "reject";
  if (own === best || own > 1) return "review";
  return own === 0 ? "exact" : "likely";
}
