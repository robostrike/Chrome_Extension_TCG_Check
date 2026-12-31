# TCG Price Checker v3

A local Chrome Manifest V3 extension for manual and automatic trading-card price comparison.

## Install or update

**Windows: [download install.bat](https://github.com/robostrike/Chrome_Extension_TCG_Check/releases/latest/download/install.bat)** and double-click it. It downloads the latest version and copies the folder's location for you.

Windows may say it "protected your PC", because the file isn't signed. [Read the file](install.bat) first if you like, then choose **More info** and **Run anyway**.

The first time only, finish in Chrome:

1. Type `chrome://extensions` in the address bar and press Enter. GitHub can't link to that page.
2. Turn on **Developer mode** at the top right.
3. Click **Load unpacked**, paste the folder location, and click **Select Folder**.
4. Pin **TCG Price Checker** from Chrome's Extensions menu.

**To update**, run `install.bat` again, then press the Reload arrow on the extension at `chrome://extensions`. The side panel tells you when a new version is out. Your stores and settings are kept.

**Mac, Linux or ChromeOS: [download the zip](https://github.com/robostrike/Chrome_Extension_TCG_Check/releases/latest/download/tcg-price-checker.zip)**, extract it somewhere permanent, and follow the same steps with the `tcg-price-checker` folder. To update, replace the contents of that same folder. Your settings are kept.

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

TCGplayer prices are converted to your currency at the daily European Central Bank rate; hover over them for the US price. They come from the card databases, not from TCGplayer directly.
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

## Known store problems

As of December 2026, Sequence Gaming's website is closed, and Rednails 2 blocked automated searches in testing. The results link to a blocked store's own search page.

## Your stores

The first time you open the panel, choose where you shop (Canada, the United States, or both) and which currency to show TCGplayer prices in. You can change both later in the **Stores** section.

Your choices stay in your own browser and are kept when the extension updates. You can also:

- turn any store on or off
- add any Shopify store: open its website, right-click the page and choose **Add this store to TCG Price Checker**. The **Add the store I'm viewing** button does the same when Chrome shares the page's address
- **Save list** to a file, as a backup or to send to a friend, and **Load list** from one. Loading shows the changes first

If you use Chrome sync, your stores and settings should also reach your other computers with the extension installed. Chrome asks for permission once on each computer for stores that aren't built in.

Only Shopify stores work. The extension checks a store before adding it.

## Add a store for everyone

Add it to `regions.json` and push to `main`. No new version is needed: everyone who shops in that region is offered the store within a day.

```json
{ "id": "us-example-cards", "name": "Example Cards", "url": "https://example.com", "region": "US" }
```

- `id` must be unique, and must never change or be reused.
- `url` is the homepage only, starting with `https://`.
- To add a country, add it to `regions` with its two-letter code and currency.
- To retire a store, add its `id` to `closed`.

The original Canadian stores are in `stores.js` and `manifest.json`, so they need no extra permission.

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

## Publishing a version

Never change `key` in `manifest.json`: it gives the extension its permanent ID, and a new one would reset everyone's settings.

Change `version` in `manifest.json` and `VERSION` in `protocol.js`, then push to `main`. GitHub runs the tests and publishes the download, and everyone's side panel shows the update notice within about half a day.

## Tests

When you change the version in `manifest.json`, change `VERSION` in `protocol.js` too. The panel uses it to notice an outdated background script.

Run `npm test` (Node 20 or later). The fixtures are real store results, so add an example there when a store's format is misread.

## Debugging

- Side panel: right-click the side panel and choose **Inspect**.
- Service worker: `chrome://extensions` → TCG Price Checker → **Service worker** → Inspect.
- Content script: open the retailer page, press F12, and inspect the Console.
- After editing files, return to `chrome://extensions` and click the extension's Reload icon.
