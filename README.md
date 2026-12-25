# <img src="docs/public/images/poe-price-checker.png" width="64" height="32" alt=""> PoE Price Checker

[![Windows app downloads across all GitHub releases](https://poe2pricechecker.com/app-downloads.svg)](https://github.com/CyanBalloon/poe-price-checker/releases "Installer and portable downloads, including repeat downloads and full app updates. Excludes updater metadata.")

**A free, open-source item price checker for Path of Exile 1 (PoE1) and Path of Exile 2 (PoE2).** Hover over an item and press **Ctrl+D** to compare its rolls with trade listings for your league. The price checker opens in its own Windows desktop window.

[**Download for Windows x64**](https://github.com/CyanBalloon/poe-price-checker/releases/download/v1.1.21/poe-price-checker-setup-1.1.21.exe) · [Portable edition](https://github.com/CyanBalloon/poe-price-checker/releases/download/v1.1.21/poe-price-checker-1.1.21.exe) · [Website](https://poe2pricechecker.com/) · [v1.1.21 release notes](https://github.com/CyanBalloon/poe-price-checker/releases/tag/v1.1.21)

**New in v1.1.21** · Both Windows editions include [PoE2 1.0 and Conquerors of Wraeclast support](#poe2-10-and-conquerors-of-wraeclast).

[![A Warlord-influenced Astral Plate in the PoE1 Price Check tab, with modifier filters and sample trade listings](docs/public/images/poe1-warlord-price.webp)](docs/public/images/poe1-warlord-price.webp)

*Doom Carapace, a Warlord-influenced Astral Plate in PoE1. The Price Check screenshot uses sample prices.*

## Your first price check

1. Run the installer, or open the portable executable directly. Choose **PoE 1** or **PoE 2** at the top right, then select your league.
2. Hover over an item in game and press **Ctrl+D**. If you already have the item text, use **Paste item** in the app.
3. Exchange items open in **Item Search** with the item selected. For gear, expand a modifier group, select the rolls you want to match, and apply the filters. Open **Trade** to see the search on the official trade site.

For a worked example, follow the [PoE1 guide to chaos, divines and modifier filters](https://poe2pricechecker.com/poe1-price-checker/) or the [PoE2 guide to checking gear and looking up uniques](https://poe2pricechecker.com/poe2-price-checker/).

Open **Settings → Application** to check for updates, download them, and restart. The installed and portable Windows editions both update in place. Turn off **Automatic updates** to choose when to download. Portable users on v1.1.1 or earlier need to replace their executable once to get the in-app updater.

## PoE2 1.0 and Conquerors of Wraeclast

Choose **PoE 2** and check the league in the toolbar. The checker remembers each game’s league separately. The update covers trade changes through **1.0.1 Hotfix 3** in all nine supported PoE2 languages.

- **Compare unique variants.** Search for `Winter's Bite` in **Item Search** and select both Glass Shank and Runeforged Glass Shank. Choose **Check listings** on the base that matches yours. Runemastered and legacy variants also have separate entries.
- **Price rare gear.** Compare swords, daggers and traps by DPS, sockets and granted skills. Targes, tower shields and crest shields each have their own trade category. You can also filter by Forgemarks, Bloodmarks and Runic Ward modifiers.
- **Find new drops.** Look up Toxic Residue, Bat Idol or Crimson Iron by name. If you see **No estimate**, use **Check listings** to see what sellers are asking in your league.

[![PoE2 Item Search comparing the Glass Shank and Runeforged Glass Shank versions of Winter’s Bite](docs/public/images/poe2-variants.webp)](docs/public/images/poe2-variants.webp)

*Winter’s Bite in Conquerors of Wraeclast. Prices reflect the market when the screenshot was taken.*

See the [PoE2 guide](https://poe2pricechecker.com/poe2-price-checker/) for a worked example and the [1.0 coverage notes](POE2-1.0.md) for data sources, regional differences and known exceptions.

## What changes when you switch games?

| | Path of Exile 1 | Path of Exile 2 |
| --- | --- | --- |
| Prices | Estimates below one Divine Orb use chaos. At one Divine Orb or more, the divine price comes first with its chaos equivalent underneath. | Uses the PoE2 economy and exchange rates for the selected league. |
| Items and artwork | PoE1 base types, uniques, currency icons and Lioneye’s Watch. | PoE2 item data, currency icons and The Lantern Crossing. |
| Trade | Searches the PoE1 PC market. | Searches the PoE2 market. |

Each game remembers its own league. **Price Check** shows the selected count for each modifier group and lets you select or clear a whole group at once. Crafted and fractured groups appear when the item has those modifiers. In **Item Search**, matches stay on the left while you compare selected prices on the right.

| Item Search in PoE1 | The Lantern Crossing in PoE2 |
| --- | --- |
| [![PoE1 search matches beside selected items showing Divine and Chaos Orb prices](docs/public/images/poe1-search.webp)](docs/public/images/poe1-search.webp) | [![PoE2 welcome page with the lantern-lit crossing](docs/public/images/poe2-welcome.webp)](docs/public/images/poe2-welcome.webp) |

Select any screenshot to open it at full size.

## Language and settings

On Windows, PoE1 item previews can show inventory effects from your installed game. **Settings → Appearance → PoE 1 item animations** is on by default. Use **Choose folder** for a custom game install. The first preview builds a local index that later launches reuse until the game files change.

On Windows, the **Auto-clicker** switch is under **Settings → Shortcuts**. It starts off for fresh installs and upgrades from v1.1.0. Enabling it requires confirming a warning about the Path of Exile Terms of Use.

Choose the language that matches your game client in **Settings**. Both games include clipboard data for English, Russian, Traditional Chinese and Korean. PoE2 also supports French, German, Japanese, Portuguese and Spanish. Other PoE1 language selections use the English data.

Closing the window leaves the app in the system tray. Choose **Quit** from its tray menu to exit.

## Run from source

With Node.js 24 installed, clone the repository and launch the development build from PowerShell.

```powershell
git clone https://github.com/CyanBalloon/poe-price-checker.git
cd poe-price-checker
.\dev_standalone.bat
```

The launcher installs dependencies on first use. For production packaging and the website preview, see the [development guide](DEVELOPING.md).

## Credits

This project builds on [Exiled Exchange 2](https://github.com/Kvan7/Exiled-Exchange-2) and [Awakened PoE Trade](https://github.com/SnosMe/awakened-poe-trade). Trade listings come from the official Path of Exile trade service. Exchange prices use completed hourly trades from [GGG's Currency Exchange API](https://www.pathofexile.com/developer/docs/reference#currencyexchange). Other market estimates come from [poe.ninja](https://poe.ninja/). Exchange item identities use [RePoE's game data exports](https://github.com/repoe-fork). Developers can refresh those identities with `python scripts/update-exchange-items.py`. Path of Exile and its game artwork belong to Grinding Gear Games. The project code is available under the [MIT license](LICENSE).

The Windows icon is a gold loupe with a red gem. Beside the app title, the belt is Grinding Gear Games’ [Mageblood inventory artwork](https://web.poecdn.com/image/Art/2DItems/Belts/InjectorBelt.png).
