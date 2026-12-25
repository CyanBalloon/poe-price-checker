# PoE2 1.0 price checker coverage

This snapshot covers the December 25, 2026 trade data through 1.0.1 Hotfix 3. It focuses on changes that affect item identification, pricing and comparisons. The release also adds campaign content and playable classes. Their tradeable equipment, skills and modifiers are included here. [Release FAQ](https://pathofexile2.com/en/news/93) · [1.0 patch notes](https://pathofexile2.com/community/post/683) · [Item filter changes](https://pathofexile2.com/en/news/1420) · [1.0.1 patch notes](https://pathofexile2.com/community/post/24252) · [Hotfix 3](https://pathofexile2.com/community/post/25208)

## What changed in the checker

| In the game | In the checker |
| --- | --- |
| Conquerors of Wraeclast | New profiles and expired leagues use the active challenge league. Valid Standard, Hardcore and private league choices are preserved. |
| One-handed and two-handed swords, daggers and traps | Compare similar weapons or select an exact base. The checker reads elemental damage, DPS, granted skills and sockets. |
| Targes, tower shields and crest shields | Each class has a separate trade filter. The checker uses the copied base's defences and total augment sockets. |
| Runeforged, Runemastered and legacy variants | Item Search separates variants of the same unique. Pasting an ambiguous translated name opens a base chooser. |
| Forgemarks, Bloodmarks and Runic Ward | The checker selects the applicable equipment slot, distinguishes named marks and reads multiline rolls. |
| New gems, runes, idols, bloodvials, essences and crafting materials | Item Search can open ordinary or bulk listings even when the price feed has no estimate. Gem searches retain the copied level. |
| New passive allocations | Matching by passive ID supplies the liquid recipe when the name is unambiguous. |

The 1.0.1 refresh includes Toxic Residue, Scattered Fragments, Gatecrasher, Zalatl's Ire, Goldshaper, Bat Idol, Enriched Crimson and Bloodstone amulets, Bloodbound Essence and Essence of the Sanguar. Runeforged Exquisite Vest uses the updated 340 base evasion.

## Data and checks

- The item refresh resolved 3,576 base and gem names, including exchange-only entries, and 850 unique and base combinations across 527 unique names. A generated clipboard check covered all 4,416 named or base entries in the English trade snapshot after excluding placeholders. [GGG items](https://www.pathofexile.com/api/trade2/data/items) · [GGG filters](https://www.pathofexile.com/api/trade2/data/filters) · [RePoE game data](https://repoe-fork.github.io/poe2/)
- The checker tracks 729 exchange names. It uses 640 bulk trade identifiers and keeps roll-sensitive items such as waystones on listing searches. Availability and prices depend on the selected league. [GGG bulk data](https://www.pathofexile.com/api/trade2/data/static) · [GGG leagues](https://www.pathofexile.com/api/trade2/data/leagues)
- The generator checks every trade ID against its regional catalogue. Eight locales exposed 9,552 IDs each. Traditional Chinese exposed 7,112. Indexed IDs measure search coverage. Clipboard tests exercise representative rolls and all unique and base combinations in all nine supported languages. [GGG trade stats](https://www.pathofexile.com/api/trade2/data/stats)
- The passive tree yielded 963 verified recipes. In English, Strike True and Devastation each identify two passives. The checker searches both matching IDs and hides the ambiguous recipe. [Passive tree export](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/4565cdc831ca446750b17095cd60c135c72c1a65/src/TreeData/1_0/tree.json)

## Limits

Of 316 listed socketables, 311 have a directly matched effect. Aldur's Legacy and Masterwork Rune transform another item or rune. Legacy of Alkem Eira, Legacy of Ervig's Cane and Legacy of Rondel de Ezo lack an exact effect match in the trade snapshot. All five remain searchable as items. [RePoE augment data](https://repoe-fork.github.io/poe2/augments.min.json)

The packaged Windows app was checked offscreen using a temporary profile, pasted item text and live listings. In-game hotkeys were not exercised. See [the refresh instructions](DEVELOPING.md#refresh-poe2-trade-data) for the data generation and test commands.
