// Saves the Gundam and One Piece card lists, with TCGplayer prices, into data/. Run: npm run update-cards
// TCGCSV refreshes once a day and asks apps to read a saved copy instead of calling it directly,
// so the extension never contacts it. Rules: https://tcgcsv.com/docs#usage-guidelines
import fs from "node:fs/promises";

const BASE = "https://tcgcsv.com/tcgplayer";
const CATEGORIES = { onepiece: 68, gundam: 86 };
const force = process.argv.includes("--force");
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function getResults(path) {
  for (let attempt = 1; ; attempt++) {
    await sleep(120);
    try {
      const response = await fetch(`${BASE}/${path}`, { headers: { "User-Agent": "card-list-sync/1.0" }, signal: AbortSignal.timeout(20000) });
      if (!response.ok) throw Object.assign(new Error(`HTTP ${response.status} for ${path}`), { status: response.status });
      return (await response.json()).results;
    } catch (error) {
      // Being refused means stop; only connection trouble is worth another try.
      if ((error.status && error.status < 500) || attempt === 3) throw error;
      await sleep(2000 * attempt);
    }
  }
}

async function update(game, category) {
  const file = new URL(`../data/${game}.json`, import.meta.url), today = new Date().toISOString().slice(0, 10);
  const saved = await fs.readFile(file, "utf8").then(JSON.parse).catch(() => null);
  if (saved?.updated === today && !force) { console.log(`${game}: already updated today.`); return; }
  const groups = await getResults(`${category}/groups`), sets = {}, cards = [];
  for (const group of groups) {
    const products = await getResults(`${category}/${group.groupId}/products`);
    const read = (product, name) => product.extendedData?.find(item => item.name === name)?.value || "";
    const singles = products.filter(product => read(product, "Number")); // Sealed products have no card number.
    if (!singles.length) continue;
    const prices = await getResults(`${category}/${group.groupId}/prices`);
    sets[group.groupId] = [group.name, group.abbreviation || "", group.publishedOn.slice(0, 10)];
    for (const product of singles) cards.push([
      product.productId, group.groupId, product.name, read(product, "Number"), read(product, "Rarity"), read(product, "CardType"),
      prices.filter(price => price.productId === product.productId).map(price => [price.subTypeName, price.marketPrice, price.lowPrice])
    ]);
  }
  if (!cards.length || (saved && cards.length < saved.cards.length * 0.9)) throw new Error(`${game}: only ${cards.length} cards received, so the saved list was kept.`);
  // One card per line keeps changes readable in Git.
  await fs.writeFile(file, `{"updated":"${today}","sets":${JSON.stringify(sets)},"cards":[\n${cards.map(card => JSON.stringify(card)).join(",\n")}\n]}\n`);
  console.log(`${game}: saved ${cards.length} cards from ${Object.keys(sets).length} sets.`);
}

const outcomes = await Promise.allSettled(Object.entries(CATEGORIES).map(([game, category]) => update(game, category)));
for (const outcome of outcomes) if (outcome.status === "rejected") { console.error(outcome.reason.message); process.exitCode = 1; }
