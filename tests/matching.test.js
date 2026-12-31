// Fixtures are real store search results captured on 2026-12-30.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { finishLabel, matchProduct } from "../matching.js";
import { readListing } from "../listing.js";
import { toMagicCard, toPokemonCard } from "../catalog.js";
import { bestPrices } from "../pricing.js";

const load = name => JSON.parse(fs.readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url)));
const listings = load("listings");
const printings = load("scryfall-sheoldred").map(toMagicCard);
const printing = (set, number) => printings.find(card => card.setCode === set && card.number === number);
const target = (card, extra = {}) => ({ cards: [card], siblings: printings, ...extra });
const accepted = (group, goal, levels = ["exact"]) => Object.entries(group).flatMap(([store, products]) => products
  .map(product => ({ store, title: product.title, match: matchProduct(product, goal) }))
  .filter(item => !item.match.hidden && levels.includes(item.match.level)));

const charizardSet = new Map([["sv03.5", { id: "sv03.5", name: "151", cardCount: { official: 165 } }]]);
const charizard = toPokemonCard({ id: "sv03.5-199", localId: "199", name: "Charizard ex", variants: { holo: true }, variants_detailed: [{ thirdParty: { tcgplayer: 517045 } }] }, charizardSet);
const bahamut = { id: "magic:fin1", game: "magic", name: "Summon: Bahamut", altNames: [], searchName: "Summon: Bahamut", setCode: "fin", setName: "Final Fantasy", number: "1", treatments: [], finishes: ["nonfoil", "foil"], tcgplayerIds: [], language: "en" };

test("FIN-1 only accepts Summon: Bahamut number 1", () => {
  const hits = accepted(listings.fin, { cards: [bahamut], siblings: [bahamut] }, ["exact", "likely", "review"]);
  assert.equal(hits.length, 5);
  for (const hit of hits) assert.match(hit.title, /^Summon: Bahamut .*(FIN-001|\(1\))/);
});

test("DMU 107 excludes other printings, art cards and playmats", () => {
  const hits = accepted(listings.sheoldred, target(printing("dmu", "107")), ["exact", "likely"]);
  assert.deepEqual([...new Set(hits.map(hit => hit.store))].sort(), ["401-games", "deck-out-gaming", "hobbiesville", "legendary-collectables", "untouchables"]);
  for (const hit of hits) assert.doesNotMatch(hit.title, /showcase|phyrexian|borderless|promo|concept|textured|art card|playmat|khan/i);
});

test("each Sheoldred version only matches its own listings", () => {
  const cases = [["dmu", "369", /phyrexian/i], ["dmu", "331", /textured/i], ["dmu", "435", /concept|ONE-435/i], ["dmu", "436", /compleat|ONE-436/i], ["sds", "11", /khan/i]];
  for (const [set, number, pattern] of cases) {
    const hits = accepted(listings.sheoldred, target(printing(set, number)), ["exact", "likely"]);
    assert.ok(hits.length >= 2, `${set} ${number} found ${hits.length}`);
    for (const hit of hits) assert.match(hit.title, pattern, `${set} ${number}`);
  }
});

test("a SKU upgrades a listing whose title has no number", () => {
  const detail = listings.details.untouchables;
  assert.equal(matchProduct({ ...detail, variants: [] }, target(printing("dmu", "107"))).level, "likely");
  assert.equal(matchProduct(detail, target(printing("dmu", "107"))).level, "exact");
  assert.equal(matchProduct(detail, target(printing("dmu", "369"))).level, "reject");
});

test("SKU formats from every Magic store are read", () => {
  const read = store => { const { setCode, number } = readListing(listings.details[store]); return `${setCode}-${number}`; };
  assert.equal(read("untouchables"), "dmu-107");
  assert.equal(read("legendary-collectables"), "pdmu-107");
  assert.equal(read("kadoone-tcg"), "dmu-369");
  assert.equal(read("401-games"), "dmu-107");
  assert.equal(read("hobbiesville"), "pdmu-107");
  assert.equal(read("emmetts-toystop"), "sds-11");
  assert.equal(read("deck-out-gaming"), "dmu-107");
  assert.equal(read("clutch-games"), "bbd-217");
});

test("Charizard ex 199/165 is exact at nine stores and never a different card", () => {
  const goal = { cards: [charizard], siblings: [charizard] };
  const hits = accepted(listings.charizard, goal);
  assert.equal(new Set(hits.map(hit => hit.store)).size, 9);
  for (const hit of hits) { assert.match(hit.title, /199\/165/); assert.doesNotMatch(hit.title, /PSA|CGC|japan|\[JP\]/i); }
});

test("Japanese and graded filters are independent", () => {
  const graded = accepted(listings.charizard, { cards: [charizard], siblings: [], includeGraded: true });
  assert.ok(graded.some(hit => /PSA 9/.test(hit.title)));
  assert.ok(!graded.some(hit => hit.match.listing.language === "ja"));
  const japanese = accepted(listings.charizard, { cards: [charizard], siblings: [], includeJapanese: true }, ["exact", "likely", "review"]).filter(hit => hit.match.listing.language === "ja");
  assert.ok(japanese.length > 0);
  assert.ok(japanese.every(hit => hit.match.level === "review" && !hit.match.listing.graded));
});

test("a typed Japanese number matches Japanese listings when the filter is on", () => {
  const typed = { id: null, game: "pokemon", name: "Charizard ex", number: "201", total: "165", setName: "", language: "any", treatments: [], tcgplayerIds: [], finishes: [] };
  const hits = accepted(listings.charizard, { cards: [typed], siblings: [], includeJapanese: true });
  assert.ok(hits.length >= 3);
  for (const hit of hits) assert.match(hit.title, /201\/165/);
  assert.equal(accepted(listings.charizard, { cards: [typed], siblings: [] }).length, 0);
});

test("foil and non-foil are labelled separately", () => {
  const card = printing("dmu", "107");
  const listing = readListing(listings.details.untouchables);
  assert.equal(finishLabel("Near Mint", listing, card), "Non-foil");
  assert.equal(finishLabel("Near Mint Foil", listing, card), "Foil");
});

test("only exact, in-stock, priced variants can be the lowest price", () => {
  const product = (match, price, available = true, finish = "Foil") => ({ storeName: "s", match, currency: "CAD", variants: [{ price, available, finish }] });
  const { best } = bestPrices([product("review", 1), product("likely", 2), product("exact", 0), product("exact", 3, false), product("exact", 9), product("exact", 5, true, "Non-foil")]);
  assert.deepEqual(best.map(item => [item.finish, item.price]), [["Non-foil", 5], ["Foil", 9]]);
});

test("product codes still work for other games", () => {
  const goal = { cards: [{ game: "code", code: "GD06-066", name: "GD06-066" }], siblings: [] };
  assert.equal(matchProduct({ title: "Gundam Unit (GD06-066)", type: "Gundam Single" }, goal).level, "exact");
  assert.equal(matchProduct({ title: "Gundam Unit (GD06-0661)", type: "Gundam Single" }, goal).level, "reject");
});

test("foil SKUs are read, and an unknown SKU cannot discard a good listing", () => {
  const sku = (value, title = "Sheoldred, the Apocalypse [Dominaria United]") => ({ title, type: "MTG Single", variants: [{ sku: value }] });
  const read = value => { const { setCode, number } = readListing(sku(value)); return `${setCode}-${number}`; };
  assert.equal(read("MTGF-F094-DMU-107SP"), "dmu-107");
  assert.equal(read("FDMU107-1"), "dmu-107");
  assert.equal(read("FDN-107-EN-NF-1"), "fdn-107");
  assert.equal(read("FDN107-1"), "fdn-107");
  const goal = target(printing("dmu", "107"));
  assert.equal(matchProduct(sku("MTGF-F094-DMU-107", "Sheoldred, the Apocalypse (Foil) (DMU)"), goal).level, "exact");
  assert.equal(matchProduct(sku("XYZ9-4421-1"), goal).level, "likely");
});

test("shops that never name the game still have their numbers read", () => {
  const goal = { cards: [charizard], siblings: [charizard] };
  for (const title of ["Charizard EX [Promo] #XY121 - XY Promos", "Charizard EX [Ultra Rare] 11 - Flashfire"]) assert.equal(matchProduct({ title }, goal).level, "reject", title);
});

test("a graded copy filed under a shop section still counts as the same card", () => {
  const cgc = listings.charizard["401-games"].find(product => /CGC GEM MINT 10/.test(product.title));
  const match = matchProduct(cgc, { cards: [charizard], siblings: [], includeGraded: true });
  assert.deepEqual([match.level, match.listing.grade], ["exact", "CGC 10"]);
});

test("a spaced code in square brackets is read as set and number", () => {
  const level = title => matchProduct({ title, type: "Magic: The Gathering Singles" }, target(printing("dmu", "107"))).level;
  assert.equal(level("Sheoldred, the Apocalypse [DMU - 107]"), "exact");
  assert.equal(level("Sheoldred, the Apocalypse (Phyrexian) [DMU - 369]"), "reject");
  assert.equal(level("Khan, Engineered Evil - Sheoldred, the Apocalypse (Borderless) [SDS - 11]"), "reject");
});

test("listings tagged with a TCGplayer ID and a set in round brackets", () => {
  const listing = (id, title, set) => ({ title, type: "Magic the Gathering Single", tags: ["Game: Magic the Gathering", `Link Product Tid: ${id}`, `Set: ${set} (Magic the Gathering)`, "Style: Normal"] });
  const level = product => matchProduct(product, target(printing("dmu", "107"))).level;
  const id = printing("dmu", "107").tcgplayerIds[0], other = printing("dmu", "369").tcgplayerIds[0];
  assert.equal(level(listing(id, "Sheoldred, the Apocalypse (Dominaria United) Near Mint", "Dominaria United")), "exact");
  assert.equal(level(listing(other, "Sheoldred, the Apocalypse (Phyrexian) (Dominaria United) Near Mint", "Dominaria United")), "reject");
  assert.equal(level(listing(99999, "Sheoldred, the Apocalypse (Dominaria United) Near Mint", "Dominaria United")), "likely");
});
