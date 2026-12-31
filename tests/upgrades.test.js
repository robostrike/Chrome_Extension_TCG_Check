// Card data is trimmed from real TCGdex replies captured on 2026-12-31.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { loadDetails, resolveCard, toMagicCard } from "../catalog.js";
import { filterCards, groupBySet } from "../choices.js";
import { checkReply, ReloadNeededError, VERSION } from "../protocol.js";

const sets = [{ id: "pop1", name: "POP Series 1", cardCount: {} }, { id: "ex9", name: "Emerald", cardCount: { official: 106 } }, { id: "me06", name: "Delta Reign", cardCount: { official: 103 } }];
const card = (id, name) => ({ id, localId: id.split("-")[1], name, image: `https://assets.tcgdex.net/en/${id}` });
const briefs = [
  card("me06-084", "Mega Rayquaza ex"), card("me06-100", "Mega Rayquaza Cap"), card("me06-138", "Mega Rayquaza ex"), card("me06-141", "Mega Rayquaza ex"),
  card("pop1-3", "Rayquaza"), card("ex9-9", "Rayquaza")
];
const pricing = { tcgplayer: { unit: "USD", updated: "2026-12-31T12:13:14.952Z", normal: { productId: 726553, lowPrice: 0.01, marketPrice: 0.17 }, "reverse-holofoil": { productId: 726553, lowPrice: 0.01, marketPrice: 0.2 } } };
const missing = () => Object.assign(new Error("not found"), { status: 404 });
const catalog = { getJson: async url => {
  url = decodeURIComponent(String(url));
  if (url.endsWith("/sets")) return sets;
  if (url.includes("tcgdex") && url.includes("?name=")) return briefs.filter(item => item.name.toLowerCase().includes(url.split("name=")[1].toLowerCase()));
  const found = briefs.find(item => url.endsWith(`/cards/${item.id}`));
  if (found) return { ...found, pricing, rarity: "Uncommon", illustrator: "AYUMI ODASHIMA" };
  throw missing();
} };

test("Mega Rayquaza asks which of its four cards is wanted", async () => {
  for (const game of ["pokemon", "any"]) {
    const found = await resolveCard("Mega Rayquaza", game, catalog);
    assert.equal(found.status, "many");
    assert.deepEqual(found.cards.map(item => item.number), ["084", "100", "138", "141"]);
    assert.ok(found.cards.every(item => item.thumb));
  }
});

test("related names are listed separately from exact ones", async () => {
  const found = await resolveCard("Rayquaza", "pokemon", catalog);
  assert.deepEqual(found.cards.map(item => item.name), ["Rayquaza", "Rayquaza"]);
  assert.deepEqual(found.related.map(item => item.number), ["084", "100", "138", "141"]);
  assert.deepEqual((await resolveCard("Mega Rayquaza ex 138/103", "pokemon", catalog)).related, []);
});

test("a partial Magic name offers cards instead of nothing", async () => {
  const sheoldred = JSON.parse(fs.readFileSync(new URL("./fixtures/scryfall-sheoldred.json", import.meta.url)));
  const client = { getJson: async url => { if (String(url).includes("/cards/search")) return { data: sheoldred }; throw missing(); } };
  assert.equal((await resolveCard("Sheoldred", "magic", client)).status, "many");
});

test("TCGplayer prices are read from both databases", async () => {
  const { market, artist } = await loadDetails("pokemon:me06-100", catalog);
  assert.equal(artist, "AYUMI ODASHIMA");
  assert.deepEqual(market.prices, [{ finish: "Non-holo", market: 0.17, low: 0.01 }, { finish: "Reverse holo", market: 0.2, low: 0.01 }]);
  const raw = { id: "x", name: "Sheoldred, the Apocalypse", set: "dmu", set_name: "Dominaria United", collector_number: "107" };
  assert.deepEqual(toMagicCard({ ...raw, prices: { usd: "142.69", usd_foil: "130.93", usd_etched: null } }).market.prices.map(item => item.market), [142.69, 130.93]);
  assert.equal(toMagicCard({ ...raw, prices: { usd: null } }).market, null);
});

test("versions are grouped by set, newest first", async () => {
  const { cards, related } = await resolveCard("Rayquaza", "pokemon", catalog);
  const groups = groupBySet([...cards, ...related]);
  assert.deepEqual(groups.map(group => [group.title, group.cards.length]), [["Delta Reign", 4], ["Sets with one version", 2]]);
  assert.deepEqual(groups[1].cards.map(item => item.setName), ["Emerald", "POP Series 1"]);
  assert.deepEqual(filterCards(related, "delta 138").map(item => item.number), ["138"]);
});

test("an outdated or incomplete background reply gives a clear error", () => {
  const data = { stores: [], products: [], variants: [] };
  assert.throws(() => checkReply("SEARCH_CARD", { ok: true, data }), ReloadNeededError); // What 2.0.0 sends.
  assert.throws(() => checkReply("SEARCH_CARD", undefined), ReloadNeededError);
  assert.throws(() => checkReply("SEARCH_CARD", { version: VERSION, ok: true, data }), /incomplete/);
  assert.ok(checkReply("SEARCH_CARD", { version: VERSION, ok: true, data: { ...data, best: [], hidden: {} } }));
  assert.ok(checkReply("SEARCH_CARD", { version: VERSION, ok: false, error: "Any store error" }));
  assert.equal(JSON.parse(fs.readFileSync(new URL("../manifest.json", import.meta.url))).version, VERSION);
});
