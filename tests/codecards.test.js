// Card rows and store titles are real, captured on 2026-12-31.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { resolveCard } from "../catalog.js";
import { countRarities, filterCards } from "../choices.js";
import { codeGamesFor, createCodeCards } from "../codecards.js";
import { matchProduct } from "../matching.js";
import { getUsdRates } from "../rate.js";

const luffy = "Monkey.D.Luffy", foil = [["Foil", 21.24, 17.65]];
const lists = {
  onepiece: { updated: "2026-12-31", sets: { 11: ["OP11: A Fist of Divine Speed", "OP11", "2025-06-06"], 9: ["OP09: Emperors in the New World", "OP09", "2024-12-13"], 1: ["PRB01: Premium Booster -The Best-", "PRB01", "2024-11-08"], 5: ["OP05: Awakening of the New Era", "OP05", "2023-12-08"], 2: ["ST-01: Starter Deck 1 Straw Hat Crew", "ST-01", "2022-12-02"] }, cards: [
    [632503, 11, `${luffy} (119) (SP)`, "OP05-119", "SEC", "Character", foil], [632504, 11, `${luffy} (119) (SP) (Gold)`, "OP05-119", "SEC", "Character", foil],
    [596915, 9, `${luffy} (Wanted Poster)`, "OP05-119", "SEC", "Character", foil], [586960, 1, `${luffy} (OP05-119) (Alternate Art)`, "OP05-119", "SEC", "Character", foil],
    [587963, 1, `${luffy} (OP05-119) (Manga)`, "OP05-119", "SEC", "Character", foil], [594325, 1, `${luffy} (OP05-119) (Reprint)`, "OP05-119", "SEC", "Character", foil],
    [527024, 5, `${luffy} (119)`, "OP05-119", "SEC", "Character", foil], [527026, 5, `${luffy} (119) (Alternate Art) (Manga)`, "OP05-119", "SEC", "Character", foil],
    [530122, 5, `${luffy} (119) (Alternate Art)`, "OP05-119", "SEC", "Character", foil], [288228, 2, `${luffy} (001)`, "ST01-001", "L", "Leader", foil]
  ] },
  gundam: { updated: "2026-12-31", sets: { 1: ["Newtype Rising", "GD01", "2025-07-25"], 2: ["Starter Deck 01: Heroic Beginnings", "ST01", "2025-07-11"] }, cards: [
    [643150, 1, "Gundam (GD01-001)", "GD01-001", "Legend Rare", "Unit", [["Holofoil", 0.8, 0.5]]], [645356, 1, "Gundam (GD01-001) (LR+)", "GD01-001", "LR+", "Unit", [["Holofoil", 14.66, 14.4]]],
    [645375, 1, "Gundam (GD01-001) (LR++)", "GD01-001", "LR++", "Unit", [["Holofoil", 250, 240]]], [641436, 2, "Gundam", "ST01-001", "Legend Rare", "Unit", []]
  ] }
};
const codes = createCodeCards(async game => lists[game]);
const offline = { getJson: async () => { throw new Error("no other database should be needed"); } };
const levels = async (id, products) => {
  const { card, printings } = await codes.byId(id);
  return products.map(product => matchProduct(typeof product === "string" ? { title: product, type: id.startsWith("gundam") ? "Gundam Single" : "One Piece Single" } : product, { cards: [card], siblings: printings }).level);
};

test("a code finds every version, and shared codes offer both games", async () => {
  const found = await resolveCard("OP05-119", "any", offline, codes);
  assert.deepEqual([found.status, found.cards.length], ["many", 9]);
  assert.deepEqual(found.cards.map(card => card.name), Array(9).fill(luffy));
  assert.deepEqual(found.cards[7].treatments, ["Alternate Art", "Manga"]);
  assert.deepEqual((await resolveCard("ST01-001", "any", offline, codes)).cards.map(card => card.game), ["onepiece", "gundam"]);
  assert.equal((await resolveCard("OP05-119 reprint", "onepiece", offline, codes)).cards[0].id, "onepiece:594325");
  assert.equal((await resolveCard("luffy", "onepiece", offline, codes)).cards.length, 10);
  assert.deepEqual([codeGamesFor("DMU-107"), codeGamesFor("GD06-066"), codeGamesFor("Lightning Bolt")], [[], ["gundam"], []]);
});

test("unknown codes and an unreadable list fall back to the typed code", async () => {
  const unknown = await resolveCard("OP99-001", "any", offline, codes);
  assert.deepEqual([unknown.status, unknown.cards[0].code], ["code", "OP99-001"]);
  const broken = await resolveCard("OP05-119", "any", offline, createCodeCards(async () => { throw new Error("missing"); }));
  assert.match(broken.notice, /could not be read/);
});

test("One Piece versions only match their own listings", async () => {
  const titles = [
    `${luffy} (119) - OP05-119 - Secret Rare`, `${luffy} (119) (Alternate Art) (OP05-119) (Foil) [Awakening of the New Era]`, `${luffy} (Wanted Poster) (OP05-119) - Emperors in the New World Foil`,
    `${luffy} (OP05-119) (Manga) (OP05-119) [Premium Booster -The Best-] Foil`, `${luffy} (119) (Special) (Gold) - OP05-119 - Secret Rare`, `${luffy} (PRB01) (Alternate Art) - OP05-119 - Secret Rare`
  ];
  const ids = [527024, 530122, 596915, 587963, 632504, 586960];
  for (const [index, id] of ids.entries()) assert.deepEqual(await levels(`onepiece:${id}`, titles), titles.map((_, other) => other === index ? "exact" : "reject"), titles[index]);
});

test("unclear or unfamiliar wording is never called exact", async () => {
  const noSet = `${luffy} (Alternate Art) - OP05-119 - Secret Rare`; // Two sets have an Alternate Art.
  assert.deepEqual(await levels("onepiece:530122", [noSet]), ["review"]);
  assert.deepEqual(await levels("onepiece:527024", [`${luffy} (119) (No Pencil Mark) - OP05-119`]), ["likely"]);
  assert.deepEqual(await levels("gundam:645356", ["Gundam (Alternate Art) - GD01-001"]), ["review"]);
});

test("Gundam plus rarities and shops with codes only in the details", async () => {
  const titles = ["Gundam RX-78-2 [GD01-001] (LR)", "Gundam (GD01-001) (LR+) (Alternate Art) - GD01-001 - Legend Rare+", "Gundam (GD01-001) (LR++) (GD01-001) - Holofoil"];
  for (const [index, id] of [643150, 645356, 645375].entries()) assert.deepEqual(await levels(`gundam:${id}`, titles), titles.map((_, other) => other === index ? "exact" : "reject"));
  assert.deepEqual(await levels("gundam:641436", [{ title: `${luffy} - ST01-001 - Leader`, type: "One Piece Single" }]), ["reject"]);
  const quiet = { title: `${luffy} (Alternate Art) [Awakening of the New Era]`, type: "One Piece Single", body: "<td>Set Name:</td><td>Awakening of the New Era</td><td>Card Number:</td><td>OP05-119</td>" };
  assert.deepEqual(await levels("onepiece:530122", [quiet]), ["exact"]);
  assert.deepEqual(await levels("onepiece:586960", [quiet]), ["reject"]);
});

test("rarities are counted and filtered", () => {
  const cards = ["Rare", "Rare", null, "Promo"].map((rarity, index) => ({ name: `n${index}`, setName: "", setCode: "", number: "", treatments: [], rarity }));
  assert.deepEqual(countRarities(cards), [["Rare", 2], ["Not recorded", 1], ["Promo", 1]]);
  assert.equal(filterCards(cards, "", "Rare").length, 2);
  assert.deepEqual(filterCards(cards, "n2", "Not recorded").map(card => card.name), ["n2"]);
});

test("the exchange rate is saved for a day and survives an outage", async () => {
  let data = {}, calls = 0;
  const storage = { get: async () => data, set: async value => { data = { ...data, ...value }; } };
  const client = { getJson: async () => { calls++; return { date: "2026-12-31", rates: { CAD: 1.4434 } }; } };
  assert.equal((await getUsdRates({ client, storage, now: 1e12 })).rates.CAD, 1.4434);
  await getUsdRates({ client, storage, now: 1e12 + 1000 });
  assert.equal(calls, 1);
  assert.equal((await getUsdRates({ client: offline, storage, now: 2e12 })).rates.CAD, 1.4434);
  data = {};
  assert.equal(await getUsdRates({ client: offline, storage, now: 2e12 }), null);
});

test("the saved card lists are complete and readable", () => {
  for (const [game, least] of [["onepiece", 7000], ["gundam", 2000]]) {
    const list = JSON.parse(fs.readFileSync(new URL(`../data/${game}.json`, import.meta.url)));
    assert.ok(list.cards.length > least);
    assert.ok(list.cards.every(card => list.sets[card[1]] && card[3]));
  }
});
