import { test } from "node:test";
import assert from "node:assert/strict";
import { isProductCode, parseQuery, parseReferences } from "../query.js";
import { createClient } from "../http.js";
import { numbersAgree } from "../matching.js";
import { resolveCard } from "../catalog.js";
import { buildSearchTerms } from "../adapters/shopify.js";

const pick = (text, game) => { const { name, number, total, setCode, setName } = parseQuery(text, game); return { name, number, total, setCode, setName }; };
const blank = { name: "", number: null, total: null, setCode: null, setName: null };

test("reads the ways people write a card", () => {
  assert.deepEqual(pick("Charizard ex 199/165"), { ...blank, name: "Charizard ex", number: "199", total: "165" });
  assert.deepEqual(pick("199/165 Charizard ex"), { ...blank, name: "Charizard ex", number: "199", total: "165" });
  assert.deepEqual(pick("Charizard ex - 199/165 - SV: Scarlet & Violet 151 (MEW)"), { ...blank, name: "Charizard ex", number: "199", total: "165", setName: "SV: Scarlet & Violet 151" });
  assert.deepEqual(pick("DMU-107"), { ...blank, number: "107", setCode: "dmu" });
  assert.deepEqual(pick("fin-001", "magic"), { ...blank, number: "1", setCode: "fin" });
  assert.deepEqual(pick("Sheoldred, the Apocalypse (DMU) 107", "magic"), { ...blank, name: "Sheoldred, the Apocalypse", number: "107", setCode: "dmu" });
  assert.deepEqual(pick("Sheoldred, the Apocalypse (107) [Dominaria United] foil", "magic"), { ...blank, name: "Sheoldred, the Apocalypse", setName: "Dominaria United" });
});

test("product codes are told apart from Magic set numbers", () => {
  for (const code of ["GD06-066", "OP05-119", "BT14-037"]) assert.ok(isProductCode(code), code);
  for (const code of ["MH3-107", "DMU-107", "M21-123"]) assert.ok(!isProductCode(code), code);
});

test("card lists keep commas in names and read quantities", () => {
  assert.deepEqual(parseReferences("Sheoldred, the Apocalypse x2\n4x Lightning Bolt\nGD06-066", 1), [
    { reference: "Sheoldred, the Apocalypse", quantity: 2 }, { reference: "Lightning Bolt", quantity: 4 }, { reference: "GD06-066", quantity: 1 }
  ]);
});

const reply = (status, body = {}, headers = {}) => ({ status, ok: status === 200, headers: { get: key => headers[key] ?? null }, json: async () => body });

test("a 429 pauses every store, then retries once", async () => {
  const calls = [];
  const client = createClient({ gapMs: 0, concurrency: 1, defaultPauseMs: 80, fetchImpl: async url => {
    calls.push([url, Date.now()]);
    return calls.length === 1 ? reply(429) : reply(200, { url });
  } });
  const results = await Promise.all([client.getJson("https://a/1"), client.getJson("https://b/2")]);
  assert.deepEqual(results.map(item => item.url), ["https://a/1", "https://b/2"]);
  assert.equal(calls.length, 3);
  assert.ok(calls[1][1] - calls[0][1] >= 70);
});

test("repeat requests are cached and failures are not", async () => {
  let count = 0;
  const client = createClient({ gapMs: 0, fetchImpl: async () => ++count === 1 ? reply(500) : reply(200, { count }) });
  await assert.rejects(client.getJson("https://a"));
  assert.equal((await client.getJson("https://a")).count, 2);
  assert.equal((await client.getJson("https://a")).count, 2);
});

const missing = () => Object.assign(new Error("not found"), { status: 404 });
const sets = [{ id: "sv03.5", name: "151", cardCount: { official: 165 } }, { id: "sv03", name: "Obsidian Flames", cardCount: { official: 197 } }];
const briefs = [
  { id: "sv03.5-006", localId: "006", name: "Charizard ex" }, { id: "sv03.5-199", localId: "199", name: "Charizard ex" },
  { id: "sv03-125", localId: "125", name: "Charizard ex" }, { id: "A1-036", localId: "036", name: "Charizard ex" }
];
const catalog = { getJson: async url => {
  url = decodeURIComponent(String(url));
  if (url.endsWith("/sets")) return sets;
  if (url.includes("/cards?name=")) return briefs.filter(card => card.name.toLowerCase().includes(url.split("name=")[1].toLowerCase()));
  const card = briefs.find(item => url.endsWith(`/cards/${item.id}`));
  if (card) return card;
  throw missing();
} };

test("lookup finds one printing, offers choices, and drops digital cards", async () => {
  const one = await resolveCard("Charizard ex 199/165", "any", catalog);
  assert.deepEqual([one.status, one.cards[0].id], ["one", "pokemon:sv03.5-199"]);
  assert.deepEqual(buildSearchTerms({ cards: one.cards }), ["Charizard ex 199/165", "Charizard ex 151"]);
  assert.deepEqual((await resolveCard("Charizard ex 151", "pokemon", catalog)).cards.map(card => card.number), ["006", "199"]);
  assert.equal((await resolveCard("Charizard ex", "any", catalog)).cards.length, 3);
});

test("unknown cards and database outages fall back to what was typed", async () => {
  const unknown = await resolveCard("Charizard ex 201/165", "pokemon", catalog);
  assert.deepEqual([unknown.status, unknown.cards[0].number], ["typed", "201"]);
  const down = await resolveCard("Charizard ex 199/165", "pokemon", { getJson: async () => { throw new Error("offline"); } });
  assert.equal(down.status, "typed");
  assert.match(down.notice, /could not be reached/);
});

test("subset numbers stay apart while promo codes may be shortened", () => {
  assert.ok(!numbersAgree("TG05", "5"));
  assert.ok(!numbersAgree("GG44", "44"));
  assert.ok(numbersAgree("SWSH050", "050"));
  assert.ok(numbersAgree("107p", "107"));
});
