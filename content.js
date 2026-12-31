(() => {
  // Product codes printed on cards whose games have no database lookup here (OP05-119, GD06-066).
  const CODE = /\b(?:OP|EB|ST|PRB|GD|BT|EX)\d{2,3}-\d{3}\b/i;
  const GAMES = [["pokemon", /pok[eé]mon/i], ["magic", /magic[\s:-]*the[\s-]gathering|\bmagic\b|\bmtg\b/i], ["gundam", /gundam/i], ["onepiece", /one[\s-]piece/i]];

  const detectGame = text => GAMES.find(([, pattern]) => pattern.test(text))?.[0] || null;

  function detect() {
    const tcgplayer = location.hostname === "www.tcgplayer.com" ? location.pathname.match(/^\/product\/(\d+)(?:\/([^/?]+))?/i) : null;
    const isProduct = Boolean(tcgplayer) || /\/products\//.test(location.pathname);
    const heading = document.querySelector("h1")?.textContent || "";
    const metaTitle = document.querySelector('meta[property="og:title"]')?.content || "";
    const title = (heading || (tcgplayer ? "" : metaTitle || document.title) || "").replace(/\s+/g, " ").replace(/\s*[|–—-]\s*TCGplayer.*$/i, "").trim();
    // Prefer the product's own words. Page menus mention every game the shop sells.
    const crumbs = [...document.querySelectorAll('nav[aria-label*="readcrumb" i], .breadcrumb, .breadcrumbs')].map(node => node.innerText).join(" ");
    const slug = (tcgplayer?.[2] || "").replace(/-/g, " ");
    const game = detectGame(slug) || detectGame(title) || detectGame(crumbs)
      || (/\b[A-Z]{0,4}\d{1,3}\s*\/\s*[A-Z]{0,4}\d{1,3}\b/.test(title) ? "pokemon" : null);
    const code = `${title} ${metaTitle} ${location.pathname}`.match(CODE);
    return {
      isProduct, game, title: title || null,
      cardNumber: code && game !== "magic" && game !== "pokemon" ? code[0].toUpperCase() : null,
      tcgplayerProductId: tcgplayer?.[1] || null
    };
  }

  // The page script only reports a detected reference when the extension asks.
  // It never inserts UI, runs a search, or changes the retailer page.
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "GET_DETECTED_CARD") sendResponse({ ok: true, ...detect() });
  });
})();
