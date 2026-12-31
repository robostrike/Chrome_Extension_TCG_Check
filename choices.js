// Arranges printings for the picture picker: newest sets first, with single-version sets sharing one group.
export function groupBySet(cards) {
  const sets = new Map();
  for (const card of cards) {
    const key = `${card.game}:${card.setCode}`;
    if (!sets.has(key)) sets.set(key, { title: card.setName, game: card.game, order: card.order || 0, cards: [] });
    sets.get(key).cards.push(card);
  }
  const sorted = [...sets.values()].sort((a, b) => a.game.localeCompare(b.game) || b.order - a.order);
  const several = sorted.filter(set => set.cards.length > 1), single = sorted.filter(set => set.cards.length === 1).flatMap(set => set.cards);
  if (!several.length) return single.length ? [{ title: "", cards: single }] : [];
  return [...several.map(({ title, cards: list }) => ({ title, cards: list })), ...(single.length ? [{ title: "Sets with one version", cards: single }] : [])];
}

const NO_RARITY = "Not recorded";

// Rarities with how many cards have each, most common first.
export function countRarities(cards) {
  const counts = new Map();
  for (const card of cards) counts.set(card.rarity || NO_RARITY, (counts.get(card.rarity || NO_RARITY) || 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

export function filterCards(cards, text, rarity = "") {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  return cards.filter(card => {
    const all = `${card.name} ${card.setName} ${card.setCode} ${card.number} ${card.treatments.join(" ")} ${card.rarity || ""}`.toLowerCase();
    return (!rarity || (card.rarity || NO_RARITY) === rarity) && words.every(word => all.includes(word));
  });
}
