# TCG Price Checker v3

A local Chrome Manifest V3 extension for manual and automatic trading-card price comparison.

## How a search works

1. `query.js` reads what you typed: `Charizard ex 199/165`, `DMU-107`, `Sheoldred, the Apocalypse (DMU) 107`, or just a name.
2. `catalog.js` finds the printing in a card database: Scryfall for Magic, TCGdex for Pokémon, and saved lists in `data/` for Gundam and One Piece. If several fit, you choose from pictures, with related names listed below.
3. The panel shows the chosen card with its TCGplayer prices, so you can review it while the stores are checked.
4. `adapters/shopify.js` searches each enabled store with wording specific to that printing.
5. `listing.js` reads each result into set, number, finish, language, grade and product type.
6. `matching.js` labels it:
   - **Exact**: TCGplayer ID, or name with set and number, agree.
   - **Likely**: the details agree but something is missing.
   - **Needs review**: only part of it could be checked.

Only exact, in-stock listings can become a "Lowest" price, and each finish is priced separately.
Gundam and One Piece versions (Alternate Art, Manga, SP, LR+) share one product code, so `versions.js` tells them apart by the store's wording.

TCGplayer prices are converted to Canadian dollars at the daily European Central Bank rate; hover over them for the US price. They come from the card databases, not from TCGplayer directly.
In a card list, choose all the versions first; the stores are then searched for the whole list.

## Search options

Open **Filters** beside the Single/Multiple tabs. The number on the button counts the options changed from their defaults.

- **Which printing**: the exact printing (default), or the cheapest of any printing.
- **Include Japanese** and **Include graded**: off by default. The results say how many listings were hidden.

Japanese Pokémon sets use their own numbers. To match one exactly, turn on the filter and type its number, such as `Charizard ex 201/165`.

## Gundam and One Piece card lists

The lists and their prices are only as new as the last update. To refresh them:

1. Run `npm run update-cards` (Node 20 or later, about 30 seconds).
2. Reload the extension from `chrome://extensions`.

The data comes from [TCGCSV](https://tcgcsv.com/docs), which updates once a day and asks apps to read a saved copy instead of calling it directly. Add `-- --force` to update twice in one day. The panel shows the price date once prices are over a week old.

## Stores

Stores are listed in `stores.js`. As of December 2026, Sequence Gaming's website is closed, and Rednails 2 blocked automated searches in testing. The results link to a blocked store's own search page.

## Windows installation

1. Download and extract `tcg-price-checker.zip`.
2. Open Google Chrome.
3. Visit `chrome://extensions`.
4. Turn on **Developer mode**.
5. Click **Load unpacked**.
6. Select the extracted `tcg-price-checker` folder (the folder containing `manifest.json`).
7. Pin **TCG Price Checker** from Chrome's Extensions menu.
8. Visit a supported store product page, or click the extension icon and enter a card number such as `GD06-066`.

## Add a Shopify store

1. Open `stores.js`.
2. Add a record with a unique `id`, display `name`, `origin`, `platform: "shopify"`, and `enabled: true`.
3. Add that domain to `host_permissions` in `manifest.json`.
4. Add that domain to the `matches` array in `manifest.json` if automatic page detection is wanted.
5. Reload the extension from `chrome://extensions`.

Example:

```js
{
  id: "example",
  name: "Example Cards",
  origin: "https://example.ca",
  platform: "shopify",
  enabled: true
}
```

## Testing retailer endpoints

For a Shopify retailer, try these URLs in a browser:

- `https://STORE-DOMAIN/search/suggest.json?q=GD06-066&resources[type]=product&resources[limit]=10`
- `https://STORE-DOMAIN/products/PRODUCT-HANDLE.js`

A store may block or customize these endpoints. If so, it needs a custom adapter.

## Important limitations

- Shopify Ajax API is not guaranteed to be enabled on every Shopify storefront or custom storefront.
- Product search can omit products that the retailer's search index does not return.
- Shopify search returns at most 10 products per request, so "any printing" can miss some versions of heavily reprinted cards.
- Store prices are not converted between currencies, and comparison ignores shipping, taxes, coupons, or condition.
- A variant named "Default" is not proof of Near Mint or any other condition.
- The extension does not buy products, add to cart, log in, or access customer information.
- Use reasonable request rates and comply with retailer terms and applicable laws.
- The included stores are starter examples, not an endorsement or guarantee of retailer API behavior.
- Stores share a request limit. After an HTTP 429, all store requests pause, then each is retried once.

## Tests

When you change the version in `manifest.json`, change `VERSION` in `protocol.js` too. The panel uses it to notice an outdated background script.

Run `npm test` (Node 20 or later). The fixtures are real store results, so add an example there when a store's format is misread.

## Debugging

- Side panel: right-click the side panel and choose **Inspect**.
- Service worker: `chrome://extensions` → TCG Price Checker → **Service worker** → Inspect.
- Content script: open the retailer page, press F12, and inspect the Console.
- After editing files, return to `chrome://extensions` and click the extension's Reload icon.
