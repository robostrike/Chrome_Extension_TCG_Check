// Lowest in-stock price per finish and currency. Only confirmed matches count, so a wrong card can't win.
export function bestPrices(products) {
  const variants = products.flatMap(product => (product.variants || [])
    .filter(variant => Number.isFinite(variant.price) && variant.price > 0)
    .map(variant => ({
      ...variant, storeName: product.storeName, storeId: product.storeId, productTitle: product.title, productUrl: product.url,
      match: product.match, currency: product.currency || "Currency not reported"
    })));
  variants.sort((a, b) => a.available !== b.available ? (a.available ? -1 : 1) : a.price - b.price);
  const best = new Map();
  for (const variant of variants) {
    const key = `${variant.finish}|${variant.currency}`;
    if (variant.available && variant.match === "exact" && !best.has(key)) best.set(key, variant);
  }
  return { variants, best: [...best.values()] };
}
