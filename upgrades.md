# Upgrades for future builds

## Open

- [ ] Rarity filter in the picture picker. Pokémon search results don't include rarity, so this needs an extra lookup per card.
- [ ] Card details and TCGplayer prices for Gundam and One Piece, which have no card database here yet.
- [ ] Show TCGplayer prices in Canadian dollars beside the store prices.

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
