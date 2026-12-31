// Looks cards up in public card databases (Scryfall for Magic, TCGdex for Pokémon).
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
    released: raw.released_at || "", oracleId: raw.oracle_id || faces[0]?.oracle_id || null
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
    return { cards, printings, exactName };
  }
  return null;
}

/* ---------- Pokémon ---------- */

async function pokemonSets(client) {
  const sets = await client.getJson(`${TCGDEX}/sets`);
  return new Map(sets.map(set => [set.id, set]));
}

// TCGdex also lists Pokémon TCG Pocket, whose cards are digital only.
const isDigital = brief => /\/tcgp\//.test(brief.image || "") || /^(?:[AB]\d+[a-z]?|P-[AB])-/.test(brief.id);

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
    image: brief.image ? `${brief.image}/high.webp` : null, thumb: brief.image ? `${brief.image}/low.webp` : null
  };
}

async function pokemonDetail(card, client, sets) {
  const raw = await optional(`${TCGDEX}/cards/${encodeURIComponent(card.id.slice("pokemon:".length))}`, client);
  return raw ? toPokemonCard(raw, sets) : card;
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
    let cards = same.length ? same : all;
    const hints = words.slice(words.length - dropped).flatMap(word => fold(word).split(" ")).filter(Boolean);
    if (hints.length) { const narrowed = cards.filter(card => cardMatchesWords(card, hints)); if (narrowed.length) cards = narrowed; }
    if (query.number) {
      // A stated number must exist; otherwise this is a card the database doesn't have (often Japanese).
      cards = (same.length ? same : all).filter(card => numbersAgree(card.number, query.number)
        && (!query.total || !card.total || !/^\d+$/.test(query.total) || !/^\d+$/.test(card.number) || Number(card.total) === Number(query.total)));
      if (!cards.length) return null;
    }
    return { cards: narrow(cards, query), printings: same.length ? same : all, exactName: same.length > 0 };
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
 * @returns {status: "one"|"many"|"typed"|"code", cards, printings, notice}
 */
export async function resolveCard(raw, game = "any", client = catalogClient) {
  const query = parseQuery(raw, game);
  const codeGame = game === "gundam" || game === "onepiece";
  if (codeGame || (game === "any" && isProductCode(query.raw))) {
    return { status: "code", printings: [], notice: null, cards: [{ ...typedCard(query, "code"), code: query.raw, name: query.raw, searchName: query.raw }] };
  }
  const wantMagic = query.game !== "pokemon", wantPokemon = query.game !== "magic" && !(query.setCode && query.number);
  const strict = query.game === "any";
  const outcomes = await Promise.allSettled([
    wantMagic ? findMagic(query, client, strict) : null,
    wantPokemon ? findPokemon(query, client, strict) : null
  ]);
  let found = outcomes.map(outcome => outcome.status === "fulfilled" ? outcome.value : null).filter(Boolean);
  if (found.some(item => item.exactName)) found = found.filter(item => item.exactName);
  const cards = found.flatMap(item => item.cards), printings = found.flatMap(item => item.printings);
  if (!cards.length) {
    const down = outcomes.some(outcome => outcome.status === "rejected");
    const typedGame = query.game === "any" ? "any" : query.game;
    return {
      status: "typed", printings: [], cards: [typedCard(query, typedGame)],
      notice: down ? "The card database could not be reached, so listings are matched only on what you typed."
        : "This card wasn't found in the card database, so listings are matched only on what you typed."
    };
  }
  if (cards.length === 1) return { status: "one", cards: [await complete(cards[0], client)], printings, notice: null };
  return { status: "many", cards, printings, notice: null };
}

async function complete(card, client) {
  return card.game === "pokemon" ? pokemonDetail(card, client, await pokemonSets(client)) : card;
}

// Loads a printing the user picked, plus every other printing it could be confused with.
export async function loadCard(id, client = catalogClient) {
  const [game, key] = [id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1)];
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
