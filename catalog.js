// Looks cards up in public card databases: Scryfall for Magic, TCGdex for Pokémon, and codecards.js for the rest.
import { codeCards, codeGamesFor, isCodeGame } from "./codecards.js";
import { catalogClient } from "./http.js";
import { cardMatchesWords, isProductCode, parseQuery } from "./query.js";
import { fold } from "./text.js";
import { numbersAgree } from "./matching.js";

const SCRYFALL = "https://api.scryfall.com";
const TCGDEX = "https://api.tcgdex.net/v2/en";
const MAX_DROPPED_WORDS = 4;

async function optional(url, client) {
  try { return await client.getJson(url); }
  catch (error) { if (error.status === 404) return null; throw error; }
}

// Both databases republish TCGplayer's daily prices, always in US dollars.
function toMarket(entries, updated = null) {
  const prices = entries.filter(entry => entry.market != null || entry.low != null);
  return prices.length ? { currency: "USD", updated, prices } : null;
}
const price = value => value == null || value === "" || !Number.isFinite(Number(value)) ? null : Number(value);

/* ---------- Magic ---------- */

const PROMO_TREATMENTS = {
  textured: "textured", surgefoil: "surge", galaxyfoil: "galaxy", concept: "concept", stepandcompleat: "compleat",
  promopack: "promopack", prerelease: "prerelease", serialized: "serialized", halofoil: "halo", gilded: "gilded", buyabox: "buyabox"
};

export function toMagicCard(raw) {
  const treatments = new Set((raw.promo_types || []).map(type => PROMO_TREATMENTS[type]).filter(Boolean));
  if (raw.border_color === "borderless") treatments.add("borderless");
  for (const effect of raw.frame_effects || []) {
    if (effect === "showcase") treatments.add("showcase");
    if (effect === "extendedart") treatments.add("extended");
    if (effect === "etched") treatments.add("etched");
  }
  if (raw.lang === "ph") treatments.add("phyrexian");
  if (raw.frame === "1997" && raw.released_at > "2020") treatments.add("retro");
  const faces = raw.card_faces || [];
  const images = raw.image_uris || faces[0]?.image_uris || {};
  return {
    id: `magic:${raw.id}`, game: "magic", name: raw.name,
    altNames: [raw.flavor_name, ...faces.flatMap(face => [face.name, face.flavor_name])].filter(Boolean),
    searchName: (faces[0]?.name || raw.name).split(" // ")[0],
    setCode: raw.set, setName: raw.set_name, number: raw.collector_number, total: null,
    rarity: raw.rarity ? raw.rarity[0].toUpperCase() + raw.rarity.slice(1) : null,
    finishes: raw.finishes || [], treatments: [...treatments], language: "en",
    tcgplayerIds: [raw.tcgplayer_id, raw.tcgplayer_etched_id].filter(Boolean).map(String),
    image: images.normal || images.small || null, thumb: images.small || null,
    released: raw.released_at || "", order: Date.parse(raw.released_at) || 0, oracleId: raw.oracle_id || faces[0]?.oracle_id || null,
    type: raw.type_line || null, artist: raw.artist || null,
    market: toMarket([["Non-foil", raw.prices?.usd], ["Foil", raw.prices?.usd_foil], ["Etched foil", raw.prices?.usd_etched]]
      .map(([finish, value]) => ({ finish, market: price(value), low: null })))
  };
}

async function magicPrintings(oracleId, client) {
  const url = new URL("/cards/search", SCRYFALL);
  url.searchParams.set("q", `oracleid:${oracleId} game:paper`);
  url.searchParams.set("unique", "prints");
  url.searchParams.set("order", "released");
  const cards = [];
  let next = url.toString();
  for (let page = 0; next && page < 3; page++) {
    const data = await optional(next, client);
    cards.push(...(data?.data || []).map(toMagicCard));
    next = data?.has_more ? data.next_page : null;
  }
  return cards;
}

// Paper cards whose name contains every word, such as "Sheoldred, the Apocalypse" for "Sheoldred".
async function magicNamesContaining(name, client) {
  const words = fold(name).split(" ").filter(Boolean);
  if (!words.length) return [];
  const url = new URL("/cards/search", SCRYFALL);
  url.searchParams.set("q", `${words.map(word => `name:"${word}"`).join(" ")} game:paper`);
  url.searchParams.set("unique", "prints");
  url.searchParams.set("order", "released");
  return ((await optional(url.toString(), client))?.data || []).map(toMagicCard);
}

async function findMagic(query, client, strict) {
  if (query.setCode && query.number) {
    const raw = await optional(`${SCRYFALL}/cards/${encodeURIComponent(query.setCode)}/${encodeURIComponent(query.number)}`, client);
    if (raw) {
      const card = toMagicCard(raw);
      const printings = card.oracleId ? await magicPrintings(card.oracleId, client) : [card];
      return { cards: [printings.find(item => item.id === card.id) || card], printings, exactName: true };
    }
  }
  if (!query.name) return null;
  const words = query.name.split(" ");
  for (let dropped = 0; dropped <= Math.min(MAX_DROPPED_WORDS, words.length - 1); dropped++) {
    const name = words.slice(0, words.length - dropped).join(" ");
    const leftovers = words.slice(words.length - dropped);
    const raw = await optional(`${SCRYFALL}/cards/named?fuzzy=${encodeURIComponent(name)}`, client);
    if (!raw?.oracle_id && !raw?.card_faces) continue;
    const found = toMagicCard(raw);
    const known = [found.name, ...found.altNames].map(fold);
    const exactName = known.includes(fold(name));
    if (strict && !exactName) continue;
    // Fuzzy lookup quietly ignores extra words, so recover them as set or version hints.
    const nameWords = new Set(known.join(" ").split(" "));
    const hints = exactName ? leftovers.flatMap(word => fold(word).split(" ")).filter(Boolean)
      : fold(query.name).split(" ").filter(word => !nameWords.has(word) && words.length > nameWords.size);
    const printings = found.oracleId ? await magicPrintings(found.oracleId, client) : [found];
    let cards = printings;
    if (hints.length) { const narrowed = cards.filter(card => cardMatchesWords(card, hints)); if (narrowed.length) cards = narrowed; }
    cards = narrow(cards, query);
    const related = query.number || query.setCode || dropped ? []
      : (await magicNamesContaining(name, client).catch(() => [])).filter(card => card.oracleId !== found.oracleId);
    return { cards, printings, related, exactName };
  }
  if (strict || query.number) return null;
  // Too vague for one card ("Urza"), so offer every card with that name in it.
  const partial = await magicNamesContaining(query.name, client);
  return partial.length ? { cards: narrow(partial, query), printings: partial, exactName: false } : null;
}

/* ---------- Pokémon ---------- */

async function pokemonSets(client) {
  const sets = await client.getJson(`${TCGDEX}/sets`);
  return new Map(sets.map((set, order) => [set.id, { ...set, order }]));
}

// TCGdex also lists Pokémon TCG Pocket, whose cards are digital only.
const isDigital = brief => /\/tcgp\//.test(brief.image || "") || /^(?:[AB]\d+[a-z]?|P-[AB])-/.test(brief.id);

const TCGPLAYER_FINISHES = {
  normal: "Non-holo", holofoil: "Holo", "reverse-holofoil": "Reverse holo", "1st-edition": "1st Edition",
  "1st-edition-holofoil": "1st Edition holo", unlimited: "Unlimited", "unlimited-holofoil": "Unlimited holo"
};

function pokemonMarket(pricing) {
  if (!pricing) return null;
  return toMarket(Object.entries(pricing).filter(([, value]) => value && typeof value === "object").map(([key, value]) => ({
    finish: TCGPLAYER_FINISHES[key] || key.replace(/-/g, " "), market: price(value.marketPrice), low: price(value.lowPrice)
  })), pricing.updated || null);
}

export function toPokemonCard(brief, sets) {
  const setId = brief.set?.id || brief.id.slice(0, -(String(brief.localId).length + 1));
  const set = sets.get(setId) || brief.set || { name: "", cardCount: {} };
  // Promo sets have no printed total.
  const official = /promo/i.test(set.name) ? null : set.cardCount?.official || null;
  const variants = brief.variants || {};
  const finishes = [variants.normal && "nonfoil", variants.holo && "holo", variants.reverse && "reverse"].filter(Boolean);
  return {
    id: `pokemon:${brief.id}`, game: "pokemon", name: brief.name.replace(/-(GX|EX)\b/, " $1"), altNames: [], searchName: brief.name.replace(/-(GX|EX)\b/, " $1"),
    setCode: setId, setName: set.name, number: String(brief.localId), total: official, rarity: brief.rarity || null,
    finishes, treatments: [], language: "en",
    tcgplayerIds: [...new Set((brief.variants_detailed || []).map(variant => variant.thirdParty?.tcgplayer).filter(Boolean).map(String))],
    image: brief.image ? `${brief.image}/high.webp` : null, thumb: brief.image ? `${brief.image}/low.webp` : null,
    order: set.order || 0, type: [brief.stage, ...(brief.types || []), brief.hp && `${brief.hp} HP`].filter(Boolean).join(" · ") || null,
    artist: brief.illustrator || null, market: pokemonMarket(brief.pricing?.tcgplayer)
  };
}

async function pokemonDetail(card, client, sets) {
  const raw = await optional(`${TCGDEX}/cards/${encodeURIComponent(card.id.slice("pokemon:".length))}`, client);
  return raw ? toPokemonCard(raw, sets) : card;
}

// The name search leaves rarity out, so one extra request fetches it for every version at once.
async function addRarities(cards, name, client) {
  try {
    const { data } = await client.getJson("https://api.tcgdex.net/v2/graphql", { query: `{cards(filters:{name:${JSON.stringify(name)}},pagination:{page:1,itemsPerPage:1000}){id rarity}}` });
    const rarities = new Map(data.cards.map(card => [`pokemon:${card.id}`, card.rarity]));
    for (const card of cards) {
      const rarity = rarities.get(card.id);
      if (rarity && rarity !== "None") card.rarity = rarity === "Rare Holo" ? "Holo Rare" : rarity;
    }
  } catch { /* Rarity only powers a filter. */ }
}

async function findPokemon(query, client, strict) {
  const sets = await pokemonSets(client);
  if (!query.name) {
    if (!query.number || !query.total) return null;
    const matching = [...sets.values()].filter(set => Number(set.cardCount?.official) === Number(query.total) && !/^(?:[AB]\d|P-)/.test(set.id));
    const lists = await Promise.all(matching.map(set => optional(`${TCGDEX}/sets/${encodeURIComponent(set.id)}`, client)));
    const cards = lists.flatMap(list => (list?.cards || []).filter(card => numbersAgree(card.localId, query.number)).map(card => toPokemonCard(card, sets)));
    return cards.length ? { cards, printings: cards, exactName: true } : null;
  }
  const words = query.name.split(" ");
  for (let dropped = 0; dropped <= Math.min(MAX_DROPPED_WORDS, words.length - 1); dropped++) {
    const name = words.slice(0, words.length - dropped).join(" ");
    const briefs = (await optional(`${TCGDEX}/cards?name=${encodeURIComponent(name)}`, client) || []).filter(brief => !isDigital(brief));
    if (!briefs.length) continue;
    const all = briefs.map(brief => toPokemonCard(brief, sets));
    const same = all.filter(card => fold(card.name) === fold(name));
    // In auto mode a partial hit ("Lightning" for "Lightning Bolt") is more likely the wrong game.
    if (strict && !same.length && dropped) continue;
    if (all.length > 1 && !query.number) await addRarities(all, name, client);
    let cards = same.length ? same : all;
    let related = same.length && !query.number ? all.filter(card => !same.includes(card)) : [];
    const hints = words.slice(words.length - dropped).flatMap(word => fold(word).split(" ")).filter(Boolean);
    if (hints.length) {
      const narrowed = cards.filter(card => cardMatchesWords(card, hints)); if (narrowed.length) cards = narrowed;
      related = related.filter(card => cardMatchesWords(card, hints));
    }
    if (query.number) {
      // A stated number must exist; otherwise this is a card the database doesn't have (often Japanese).
      cards = (same.length ? same : all).filter(card => numbersAgree(card.number, query.number)
        && (!query.total || !card.total || !/^\d+$/.test(query.total) || !/^\d+$/.test(card.number) || Number(card.total) === Number(query.total)));
      if (!cards.length) return null;
    }
    return { cards: narrow(cards, query), printings: same.length ? same : all, related, exactName: same.length > 0 };
  }
  return null;
}

function narrow(cards, query) {
  const steps = [
    card => !query.setCode || String(card.setCode).toLowerCase() === query.setCode,
    card => !query.setName || fold(query.setName).includes(fold(card.setName)) || fold(card.setName).includes(fold(query.setName)),
    card => !query.number || numbersAgree(card.number, query.number)
  ];
  return steps.reduce((left, step) => { const kept = left.filter(step); return kept.length ? kept : left; }, cards);
}

/* ---------- Entry points ---------- */

// Used when the databases can't identify the card: match on exactly what was typed.
function typedCard(query, game) {
  return {
    id: null, typed: true, game, name: query.name, altNames: [], searchName: query.name || query.raw,
    setCode: query.setCode, setName: query.setName || "", number: query.number, total: query.total,
    finishes: [], treatments: [], tcgplayerIds: [], language: "any", image: null, thumb: null, rarity: null
  };
}

/**
 * @returns {status: "one"|"many"|"typed"|"code", cards, printings, related, notice}
 * printings: every version of the card. related: other cards whose names contain what was typed.
 */
export async function resolveCard(raw, game = "any", client = catalogClient, codes = codeCards) {
  const query = parseQuery(raw, game);
  const codeGames = codeGamesFor(query.raw, game);
  let codesDown = false;
  if (codeGames.length) {
    const outcomes = await Promise.allSettled(codeGames.map(item => codes.find(query.raw, item)));
    const found = outcomes.map(outcome => outcome.value).filter(Boolean);
    const cards = found.flatMap(item => item.cards), printings = found.flatMap(item => item.printings), related = found.flatMap(item => item.related);
    if (cards.length === 1) return { status: "one", cards: [cards[0]], printings, related, notice: null };
    if (cards.length) return { status: "many", cards, printings, related, notice: null };
    codesDown = outcomes.some(outcome => outcome.status === "rejected");
  }
  if (isCodeGame(game) || (game === "any" && isProductCode(query.raw))) {
    const notice = codesDown ? "The saved card list could not be read, so listings are matched only on what you typed."
      : codeGames.length ? "This card wasn't found in the card list, so listings are matched only on what you typed." : null;
    return { status: "code", printings: [], related: [], notice, cards: [{ ...typedCard(query, "code"), code: query.raw, name: query.raw, searchName: query.raw }] };
  }
  const wantMagic = query.game !== "pokemon", wantPokemon = query.game !== "magic" && !(query.setCode && query.number);
  const strict = query.game === "any";
  const outcomes = await Promise.allSettled([
    wantMagic ? findMagic(query, client, strict) : null,
    wantPokemon ? findPokemon(query, client, strict) : null
  ]);
  let found = outcomes.map(outcome => outcome.status === "fulfilled" ? outcome.value : null).filter(Boolean);
  if (found.some(item => item.exactName)) found = found.filter(item => item.exactName);
  const cards = found.flatMap(item => item.cards), printings = found.flatMap(item => item.printings), related = found.flatMap(item => item.related || []);
  if (!cards.length) {
    const down = outcomes.some(outcome => outcome.status === "rejected");
    const typedGame = query.game === "any" ? "any" : query.game;
    return {
      status: "typed", printings: [], related: [], cards: [typedCard(query, typedGame)],
      notice: down ? "The card database could not be reached, so listings are matched only on what you typed."
        : "This card wasn't found in the card database, so listings are matched only on what you typed."
    };
  }
  if (cards.length === 1) return { status: "one", cards: [await complete(cards[0], client)], printings, related, notice: null };
  return { status: "many", cards, printings, related, notice: null };
}

async function complete(card, client) {
  return card.game === "pokemon" ? pokemonDetail(card, client, await pokemonSets(client)) : card;
}

// One card with its TCGplayer prices, for a closer look while choosing.
export async function loadDetails(id, client = catalogClient) {
  const key = id.slice(id.indexOf(":") + 1);
  if (isCodeGame(id.slice(0, id.indexOf(":")))) return (await loadCard(id)).card;
  if (id.startsWith("magic:")) return toMagicCard(await client.getJson(`${SCRYFALL}/cards/${encodeURIComponent(key)}`));
  return toPokemonCard(await client.getJson(`${TCGDEX}/cards/${encodeURIComponent(key)}`), await pokemonSets(client));
}

// Loads a printing the user picked, plus every other printing it could be confused with.
export async function loadCard(id, client = catalogClient) {
  const [game, key] = [id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1)];
  if (isCodeGame(game)) {
    const found = await codeCards.byId(id);
    if (!found) throw new Error("This card is no longer in the card list. Search for it again.");
    return found;
  }
  if (game === "magic") {
    const card = toMagicCard(await client.getJson(`${SCRYFALL}/cards/${encodeURIComponent(key)}`));
    return { card, printings: card.oracleId ? await magicPrintings(card.oracleId, client) : [card] };
  }
  const sets = await pokemonSets(client);
  const card = toPokemonCard(await client.getJson(`${TCGDEX}/cards/${encodeURIComponent(key)}`), sets);
  const briefs = await optional(`${TCGDEX}/cards?name=${encodeURIComponent(card.name)}`, client) || [];
  return { card, printings: briefs.filter(brief => !isDigital(brief)).map(brief => toPokemonCard(brief, sets)).filter(item => fold(item.name) === fold(card.name)) };
}

// A TCGplayer page gives an id that Scryfall can translate directly.
export async function loadByTcgplayerId(productId, client = catalogClient) {
  const raw = await optional(`${SCRYFALL}/cards/tcgplayer/${encodeURIComponent(productId)}`, client);
  if (!raw) return null;
  const card = toMagicCard(raw);
  return { card, printings: card.oracleId ? await magicPrintings(card.oracleId, client) : [card] };
}
