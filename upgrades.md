# Upgrades for future builds

## Open

- [ ] Confirm Chrome sync between two real computers.
- [ ] Auto-detect cards on stores that aren't built in.
- [ ] Refresh the Gundam and One Piece lists automatically each day. For now, run `npm run update-cards`.

## Done in 3.4.0

- [x] A permanent extension ID, so settings no longer depend on the folder. Moving to this version resets settings once.
- [x] Regional store lists for Canada and the United States, updated from GitHub without a new version.
- [x] Add any Shopify store from its own page.
- [x] TCGplayer prices in your own currency.
- [x] Stores and settings copied through Chrome sync. Still to confirm on two computers.

## Done in 3.3.0

- [x] Download button and Windows install/update script in the README.
- [x] A release published automatically when the version changes.
- [x] An update notice in the side panel.
- [x] Save and load the store list, to back it up or share it.

## Done in 3.2.0

- [x] Rarity filter in the picture picker, for every game. One extra request covers all Pokémon versions.
- [x] Card details, pictures and TCGplayer prices for Gundam and One Piece, with each version (Alternate Art, Manga, SP, LR+) matched separately.
- [x] TCGplayer prices in Canadian dollars, with the US price on hover.
- [x] Fixed: "Wanted Poster" cards were discarded as posters.

## Done in 3.1.0

### Choose the card from pictures before searching stores

Example: `Mega Rayquaza` offers four Delta Reign cards (#084, #100, #138, #141), and no store is contacted until one is picked.

- [x] Larger pictures, two per row, with an Enlarge button.
- [x] Versions grouped by set, newest first, with the text filter kept.
- [x] A placeholder when no picture is available.
- [x] Related names in their own section, such as `Rayquaza ex` when searching `Rayquaza`.
- [x] A "Change version" button on the results. "Keep current version" returns to them without searching again.
- [x] Card details and TCGplayer prices shown before the stores are checked.
- [x] Card lists: choose all versions first, then every card is searched in one go.

### Bug: `Cannot read properties of undefined (reading 'forEach')`

Likely cause: a 3.0.0 side panel talking to a 2.0.0 background script that Chrome was still running.

- [x] Every background reply carries its version. A mismatch shows "The extension was updated. Reload it to continue." with a reload button.
- [x] Replies are checked for completeness before they are displayed.
- [x] A `Mega Rayquaza` test that expects a choice of cards.
