// Gundam and One Piece cards, read from the lists in data/ that `npm run update-cards` saves.
import { fold } from "./text.js";
import { shortSetName, splitCardName } from "./versions.js";

const GAMES = ["onepiece", "gundam"];
const RARITIES = { L: "Leader", C: "Common", UC: "Uncommon", R: "Rare", SR: "Super Rare", SEC: "Secret Rare", PR: "Promo", TR: "Treasure Rare", SP: "Special" };
const FINISHES = { Normal: "nonfoil", Foil: "foil", Holofoil: "holo" };
const CODE = /(?:^|[\s([])([A-Z]{1,4}\d{0,3}-\d{3})(?=$|[\s)\]])/i;

export const isCodeGame = game => GAMES.includes(game);

// Which card lists could hold this text. Starter deck and extra booster codes exist in both games.
export function codeGamesFor(text, game = "any") {
  if (isCodeGame(game)) return [game];
  const code = game === "any" ? String(text || "").match(/(?:^|[\s([])(OP|PRB|GD|EB|ST)\d{2}-\d{3}(?=$|[\s)\]])/i)?.[1].toUpperCase() : null;
  if (!code) return [];
  return code === "GD" ? ["gundam"] : code === "OP" || code === "PRB" ? ["onepiece"] : GAMES;
}

export function toCodeCard(game, list, [productId, groupId, rawName, code, rarity, type, prices = []]) {
  const [setTitle, setCode, published] = list.sets[groupId], { name, bare, labels } = splitCardName(rawName, code, game);
  const image = size => `https://tcgplayer-cdn.tcgplayer.com/product/${productId}_${size}.jpg`;
  const known = prices.filter(([, market, low]) => market != null || low != null).map(([finish, market, low]) => ({ finish, market: market ?? null, low: low ?? null }));
  return {
    id: `${game}:${productId}`, game, rawName, code: code.toUpperCase(), name, bareName: bare, altNames: [bare], searchName: bare,
    setCode, setName: shortSetName(setTitle) === setTitle || !setCode ? setTitle : `${setCode}: ${shortSetName(setTitle)}`, number: code.toUpperCase(), total: null,
    rarity: RARITIES[rarity] || rarity || null, finishes: prices.map(([finish]) => FINISHES[finish]).filter(Boolean), treatments: labels, language: "en", tcgplayerIds: [String(productId)],
    image: image("in_1000x1000"), thumb: image("200w"), order: Date.parse(published) || 0, type: type || null, artist: null,
    market: known.length ? { currency: "USD", updated: list.updated, prices: known } : null
  };
}

const readFile = async game => (await fetch(new URL(`./data/${game}.json`, import.meta.url))).json();

export function createCodeCards(read = readFile) {
  const loaded = new Map();
  function load(game) {
    if (!loaded.has(game)) {
      const work = read(game).then(list => list.cards.map(card => toCodeCard(game, list, card)));
      loaded.set(game, work); work.catch(() => loaded.delete(game));
    }
    return loaded.get(game);
  }
  const sameCode = (all, card) => all.filter(item => item.code === card.code);

  return {
    async byId(id) {
      const all = await load(id.slice(0, id.indexOf(":"))), card = all.find(item => item.id === id);
      return card ? { card, printings: sameCode(all, card) } : null;
    },
    async find(raw, game) {
      const all = await load(game), code = String(raw).match(CODE)?.[1].toUpperCase();
      const words = fold(code ? String(raw).replace(new RegExp(code, "i"), " ") : raw).split(" ").filter(Boolean);
      const describes = card => { const text = ` ${fold(`${card.rawName} ${card.code} ${card.setCode} ${card.setName}`)} `; return words.every(word => text.includes(` ${word} `)); };
      if (code) {
        const versions = all.filter(card => card.code === code), narrowed = versions.filter(describes);
        return versions.length ? { cards: narrowed.length ? narrowed : versions, printings: versions, related: [] } : null;
      }
      const matching = words.length ? all.filter(describes) : [], exact = matching.filter(card => fold(card.bareName) === words.join(" "));
      if (!matching.length) return null;
      const cards = exact.length ? exact : matching;
      return { cards, printings: cards.length === 1 ? sameCode(all, cards[0]) : cards, related: exact.length ? matching.filter(card => !exact.includes(card)) : [] };
    }
  };
}

export const codeCards = createCodeCards();
