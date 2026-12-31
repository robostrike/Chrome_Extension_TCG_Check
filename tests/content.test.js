import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { parseQuery } from "../query.js";

const source = fs.readFileSync(new URL("../content.js", import.meta.url), "utf8");
function detect(url, heading, metaTitle = "") {
  let listener, reply;
  const { hostname, pathname } = new URL(url);
  const document = {
    title: "", querySelectorAll: () => [],
    querySelector: selector => selector === "h1" ? (heading ? { textContent: heading } : null) : metaTitle ? { content: metaTitle } : null
  };
  vm.runInNewContext(source, { location: { hostname, pathname }, document, chrome: { runtime: { onMessage: { addListener: fn => { listener = fn; } } } } });
  listener({ type: "GET_DETECTED_CARD" }, null, value => { reply = value; });
  return reply;
}

test("a TCGplayer Pokémon page yields a searchable title", () => {
  const page = detect("https://www.tcgplayer.com/product/517045/pokemon-sv-scarlet-and-violet-151-charizard-ex-199-165", "Charizard ex - 199/165 - SV: Scarlet & Violet 151 (MEW)");
  assert.deepEqual([page.game, page.tcgplayerProductId], ["pokemon", "517045"]);
  const query = parseQuery(page.title, page.game);
  assert.deepEqual([query.name, query.number, query.total], ["Charizard ex", "199", "165"]);
});

test("TCGplayer's placeholder text is not mistaken for a card", () => {
  const page = detect("https://www.tcgplayer.com/product/282741/magic-dominaria-united-sheoldred", "", "Your Trusted Marketplace for Collectible Trading Card Games");
  assert.deepEqual([page.title, page.game, page.tcgplayerProductId], [null, "magic", "282741"]);
});
