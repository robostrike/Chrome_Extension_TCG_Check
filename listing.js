// Reads a retailer's product record into comparable fields, whatever format the shop uses.
import { fold, plainText } from "./text.js";

const TREATMENTS = [
  ["showcase", /\bshowcase\b/i], ["borderless", /\bborderless\b/i], ["extended", /\bextended[\s-]*art\b/i],
  ["etched", /\betched\b/i], ["textured", /\btextured\b/i], ["surge", /\bsurge\b/i], ["galaxy", /\bgalaxy\b/i],
  ["phyrexian", /\(phyrexian\)|\s-\sphyrexian\b/i], ["concept", /\bconcept\b/i], ["compleat", /\bcompleat\b/i],
  ["retro", /\bretro\b|\bold border\b/i], ["promopack", /\bpromo pack\b/i], ["prerelease", /\bprerelease\b/i],
  ["serialized", /\bseriali[sz]ed\b/i], ["halo", /\bhalo foil\b/i], ["gilded", /\bgilded\b/i], ["buyabox", /\bbuy[\s-]a[\s-]box\b/i]
];

export function readTreatments(text) {
  return TREATMENTS.filter(([, pattern]) => pattern.test(text)).map(([name]) => name);
}

const GRADED = /\b(PSA|BGS|CGC|SGC|TAG|Beckett|GMA|KSA|MNT)\s*[-:]?\s*(?:(?:PRISTINE|PERFECT|GEM|MINT|MT|NM|BLACK LABEL)\s*[-+/]?\s*)*(\d{1,2}(?:\.5)?)\b/i;
const ACCESSORY = /\b(play\s?mats?|sleeves?|deck\s?box(?:es)?|binders?|toploaders?|plush|figures?|dice|art series|art card|oversized|jumbo|proxy|proxies|code card|poster|stickers?|pins?)\b/i;
const SEALED = /\b(booster|box|boxes|bundle|tins?|collection|decks?|case|packs?|blister|elite trainer|sealed|kit)\b/i;

export function readFinish(text) {
  const value = String(text || "");
  if (/\bnon[-\s]?foil\b/i.test(value)) return "nonfoil";
  if (/\breverse\b/i.test(value)) return "reverse";
  if (/\betched\b/i.test(value)) return "etched";
  if (/\bholo(?:foil)?\b/i.test(value)) return "holo";
  if (/\bfoil\b/i.test(value)) return "foil";
  return null;
}

function readGame(product, title, tags) {
  const type = `${product.type || ""}`;
  const brand = tags.filter(tag => /^(brands?|game)[_:\s]/i.test(tag)).join(" ");
  for (const source of [type, brand, `${product.vendor || ""}`, title, tags.join(" ")]) {
    if (/magic|\bmtg/i.test(source)) return "magic";
    if (/pok[eé]mon|\bpkm\b/i.test(source)) return "pokemon";
    if (/digimon|yu-?gi|gundam|one piece|lorcana|flesh and blood|weiss|star wars|dragon ball|union arena|riftbound|topps/i.test(source)) return "other";
  }
  return null;
}

function readLanguage(product, title, tags, sets) {
  const text = `${title} ${product.type || ""} ${tags.filter(tag => /^language|japan/i.test(tag)).join(" ")}`;
  if (/\bjapan(?:ese)?\b|PokemonJapan|\[JP\]|\(JP\)|\bJPN\b/i.test(text)) return "ja";
  // Japanese Pokémon set codes end in a lower-case letter, e.g. "SV2a: Pokemon Card 151".
  if (/\bpok[eé]mon card 151\b/i.test(`${title} ${sets.join(" ")}`)) return "ja";
  if (/\b(chinese|korean|german|french|italian|spanish|portuguese|russian|thai|indonesian)\b/i.test(text)) return "other";
  return "en";
}

function readSets(product, title, tags) {
  const sets = [];
  for (const match of title.matchAll(/\[([^\]]+)\]/g)) if (!/^(jp|promo|staff|.*\brare)$/i.test(match[1])) sets.push(match[1]);
  for (const tag of tags) { const match = tag.match(/^set[_:]\s*(.+)$/i); if (match) sets.push(match[1].replace(/\s*\((?:magic the gathering|pokemon)\)$/i, "")); }
  const body = String(product.body || product.description || "");
  const row = body.match(/<td[^>]*>\s*(?:set|series)\s*:?\s*<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>/i)
    || body.match(/<(?:strong|b|label)[^>]*>\s*(?:set|series)\s*:?\s*<\/(?:strong|b|label)>\s*:?\s*([^<]+)/i);
  if (row) sets.push(plainText(row[1]));
  const dashed = title.match(/\)\s*-\s*([A-Z][^()[\]]{2,60}?)\s*(?::|\(|$)/);
  if (dashed) sets.push(dashed[1].replace(/\s+(?:non-)?(?:holo)?foil$/i, ""));
  return [...new Set(sets.map(set => set.trim()).filter(set => set && !/^collector.?s corner$/i.test(set)))];
}

// "MTG-DMU-369-F-…", "MTGN-094-DMU-107SP", "MTGF-F094-DMU-107", "DMU-107-EN-NF-1", "DMU107-1", "FDMU107-1" (foil)
function readMagicSku(sku) {
  const value = String(sku || "").toUpperCase();
  if (/^(DGM|PKM|POK|YGO|OP|LOR|FAB|GUN)/.test(value)) return null;
  const match = value.replace(/^MTG[A-Z]?-(?:[A-Z]?\d{3}-(?=[A-Z0-9]{3,6}-))?/, "").replace(/^F(?=[A-Z]{3,4}\d{1,4}-)/, "").match(/^([A-Z0-9]{3,6}?)-?0*(\d{1,4})([A-E★])?(?=-|$|SP|MP|HP|NM|LP)/);
  if (!match || !/[A-Z]/.test(match[1])) return null;
  return { setCode: normalizeSetCode(match[1]), number: match[2] + (match[3] || "").toLowerCase(), language: value.match(/-(EN|JA|JP|DE|FR|IT|ES|PT|RU|KO|ZHS|ZHT)-/)?.[1] || null };
}

export function normalizeSetCode(code) { return String(code || "").toLowerCase().replace(/^pp(?=.{3,4}$)/, "p"); }

function readMagicNumber(title) {
  const coded = title.match(/\(([A-Z0-9]{3,6})-0*(\d{1,4}[a-z★]?)(?:\s*\/\/[^)]*)?\)/) || title.match(/[[(]([A-Z0-9]{3,6})\s+-\s+0*(\d{1,4}[a-z★]?)[\])]/);
  if (coded && /[A-Z]/.test(coded[1])) return { setCode: normalizeSetCode(coded[1]), number: coded[2].toLowerCase() };
  const codeOnly = [...title.matchAll(/\(([A-Z0-9]{3,5})\)/g)].map(match => match[1]).find(code => /[A-Z]/.test(code) && !/^(FOIL|HOLO|PROMO|STAFF|MINT|LIST|NEW|SALE)$/.test(code));
  const bare = title.match(/\(\s*#?0*(\d{1,4}[a-z]?)\s*\)/) || title.match(/#\s?0*(\d{1,4}[a-z]?)\b/);
  return { setCode: codeOnly ? normalizeSetCode(codeOnly) : null, number: bare ? bare[1].toLowerCase() : null };
}

function readPokemonNumber(title, tags) {
  const slash = title.match(/([A-Z]{0,4}\d{1,3}[a-z]?)\s*\/\s*([A-Z]{0,4}\d{1,3})\b/i);
  if (slash) return { number: slash[1], total: slash[2] };
  const loose = title.match(/#\s?([A-Z]{0,4}\d{1,3}[a-z]?)\b/i)
    || title.match(/\(\s*([A-Z]{0,4}\d{1,3}[a-z]?)\s*\)/)
    || title.match(/\]\s*([A-Z]{0,4}\d{1,3})\s+-/)
    || title.match(/\b((?:SWSH|SVP|MEP|SM|XY|BW|DP|HGSS|TG|GG|SV)\s?\d{2,3})\b/)
    || title.match(/\s-\s*0*(\d{1,3})\b(?!\s*\/)/);
  if (loose) return { number: loose[1], total: null };
  const tag = tags.map(item => item.match(/^number_([A-Z]{0,4}\d{1,3})(?:\/(\d+))?$/i)).find(Boolean);
  return tag ? { number: tag[1], total: tag[2] || null } : { number: null, total: null };
}

// Name candidates: the title split wherever shops start appending set, number or finish.
function readNames(title) {
  return [...new Set(title
    .split(/\s*[([\])]\s*|\s+-\s*|\s*-\s+|\s*\/\/\s*/)
    .map(part => fold(part.replace(/#?\b[A-Z]{0,4}\d{1,3}\s*\/\s*[A-Z]{0,4}\d{1,3}\b/gi, " ").replace(/\s#?\d{1,4}\s*$/, "")))
    .filter(part => part.length > 1))];
}

// `assumedGame` covers shops that never name the game on a listing.
export function readListing(product, assumedGame = null) {
  const title = plainText(product.title);
  const tags = (Array.isArray(product.tags) ? product.tags : String(product.tags || "").split(",")).map(tag => plainText(tag)).filter(Boolean);
  const type = String(product.type || "");
  const game = readGame(product, title, tags) || (["magic", "pokemon"].includes(assumedGame) ? assumedGame : null);
  const sets = readSets(product, title, tags);
  const skus = (product.variants || []).map(variant => variant.sku).filter(Boolean);
  const sku = game === "magic" ? skus.map(readMagicSku).find(Boolean) || null : null;
  const fromTitle = game === "pokemon" ? readPokemonNumber(title, tags) : readMagicNumber(title);
  const gradedMatch = title.match(GRADED);
  const graded = Boolean(gradedMatch) || /\bGEM\s*(?:MT|MINT)\s*\d/i.test(title) || /\b(graded|slab)/i.test(`${type} ${tags.join(" ")}`);
  const single = /\bsingles?\b|graded|slab/i.test(type) || graded || tags.some(tag => /^(type_)?single$|single card/i.test(tag));

  let kind = "single";
  if (ACCESSORY.test(`${title} ${sets.join(" ")}`.replace(/\(wanted poster\)/gi, "")) || /sleeves|play\s?mat|supplies|accessor/i.test(type)) kind = "accessory";
  else if (!single && (/sealed/i.test(type) || (SEALED.test(title) && !fromTitle.number))) kind = "sealed";

  let language = readLanguage(product, title, tags, sets);
  if (sku?.language && sku.language !== "EN") language = /^J/.test(sku.language) ? "ja" : "other";

  // Structured finish tags beat loose tags: some shops tag every finish they could ever stock.
  const finishTag = tags.map(tag => tag.match(/^(?:finish|printing|foil or non-foil)[_:]\s*(.+)$/i)?.[1]).find(Boolean);
  const looseFinish = game === "pokemon" ? [...new Set(tags.map(tag => /^(?:reverse )?holo(?:foil)?$/i.test(tag) ? readFinish(tag) : null).filter(Boolean))] : [];
  const finish = readFinish(title.replace(/compleat foil/i, "foil"))
    || (/^normal$/i.test(finishTag || "") ? "nonfoil" : readFinish(finishTag))
    || (looseFinish.length === 1 ? looseFinish[0] : null);

  return {
    title, game, kind, language, graded, finish, sets,
    grade: gradedMatch ? `${gradedMatch[1].toUpperCase()} ${gradedMatch[2]}` : null,
    foldedTitle: fold(title), names: readNames(title),
    setCode: fromTitle.setCode || sku?.setCode || null,
    number: fromTitle.number || sku?.number || null,
    skuOnly: Boolean(sku) && !fromTitle.setCode && !fromTitle.number,
    total: fromTitle.total || null,
    treatments: readTreatments(`${title} ${sku ? skus[0].replace(/-/g, " ") : ""}`),
    // 401 Games uses TCG_282800; Hobbiesville tags the bare TCGplayer id; Journey's End Games "Link Product Tid: 282800".
    tcgplayerIds: tags.map(tag => tag.match(/^(?:TCG_|Link Product Tid:\s*)?(\d{5,7})$/i)?.[1]).filter(Boolean)
  };
}
