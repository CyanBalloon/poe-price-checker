# Developing PoE Price Checker

Use Node.js 24, npm and Git on Windows. The desktop build compiles its hotkey helper with the Windows .NET Framework C# compiler.

## Run the desktop app

From the checkout you want to run, open a PowerShell terminal and launch:

```powershell
.\dev_standalone.bat
```

The launcher installs missing dependencies, generates the item indexes, and starts Electron with this checkout’s Vite server. Each checkout uses its own development profile in `main/dist/dev-profile`. Press Ctrl+C in the terminal to end the session.

The first socketed PoE1 preview loads the 213 × 175 socket sheet directly from GGG’s CDN. The installer includes only the URL. If the sheet is unavailable or its dimensions change, the preview draws the sockets and links locally. To test with a local sheet, place it at `renderer/local-art/poe1-sockets.png` and set `VITE_POE1_SOCKET_SPRITE=/local-art/poe1-sockets.png` in `renderer/.env.development.local`.

## Build the Windows release

```powershell
npm ci --prefix renderer
npm ci --prefix main
npm run build --prefix renderer
npm run build --prefix main
npm run package --prefix main -- --win --x64 --publish never
```

The installer, portable executable, installer blockmap and update manifest are in `main/dist/`. The unpacked application in `main/dist/win-unpacked/` runs the same packaged code.

After a fix, run `.\build_dist.bat` from the checkout you want to use. It builds and packages the app, updates **PoE Price Checker (Latest)** in the Start menu, and restarts that copy if it was running. To deploy an already packaged portable build, run `.\scripts\update-latest-shortcut.ps1 -PortablePath <path-to-portable-exe>`. The script keeps the previous executable as `poe-price-checker.previous.bak`.

Run `npm run check:toolbar --prefix main -- "dist/win-unpacked/PoE Price Checker.exe" dist/toolbar-previews` before publishing a toolbar change. The check renders the packaged app offscreen with a temporary profile, checks the logo and title at five window widths in both games, and saves screenshots for visual review. Use `withOffscreenApp` from `main/build/offscreen-app.mjs` for other packaged UI checks so they leave desktop focus, hotkeys, and the running app alone.

## Refresh PoE2 trade data

See the [PoE2 1.0 coverage notes](POE2-1.0.md) for the source snapshot and known exceptions. From the repository root, use Python 3.10 or newer with network access and the renderer dependencies installed.

```powershell
python scripts/update-exchange-items.py --game poe2
python scripts/update-poe2-items.py
python scripts/update-poe2-stats.py
npm run make-index-files
npm run test --prefix renderer -- --run
```

Refresh exchange names first so the item generator can resolve exchange-only entries. To reuse item downloads during development, pass `--cache <directory>` to the item generator. Start with an empty directory for a new patch. The stats generator combines curated aliases in `dataParser/output` with live trade translations. For a new passive tree, update the pinned tree revision in `scripts/update-poe2-stats.py` and review the recipe count before packaging.

## Local PoE1 item effects

The Windows app detects the standalone game archive or a Steam library. For a custom installation, choose the game folder under **Settings → Appearance → PoE 1 item animations**. The switch defaults to on. Turning it off immediately uses static item art and preserves the cache. The worker opens the game files read-only and translates effects in memory using the tools listed in `main/build/effect-tools/NOTICE.txt`.

The app saves finished preview frames under `local-item-effects` in the Electron user profile. Each installation has a random AES-256-GCM key wrapped by Windows DPAPI. The 64 MiB frame cache is tied to the game and app versions. Cached frames can display while live rendering starts or supply the still image for reduced motion.

The worker also saves an encrypted index for each PoE1 installation. It contains bundle locations and file lookup metadata. On later launches the worker checks the game archive's file identity, size and timestamps before reusing the index. Patching or replacing the standalone archive or Steam bundle index triggers a rebuild on the next use. Updating the checker alone preserves the index.

```powershell
npm run check:effect-cache --prefix main
npm run check:local-effects --prefix main -- "dist/win-unpacked/PoE Price Checker.exe"
```

The second check uses an installed copy of PoE1 and runs the packaged app twice offscreen with a temporary profile.

## Preview the project site

```powershell
npm ci --prefix docs
npm run docs:dev --prefix docs
```

Use `npm run docs:build --prefix docs` to generate the static site for GitHub Pages.

### App download counter

The homepage and README badge share the filename rules in `docs/.vitepress/app-downloads.mjs`. They sum GitHub’s download counts for the Windows installer, portable edition and original executable across public releases. Repeat downloads and full executable updates count. Update manifests, block maps, helper programs and source archives are excluded.

The homepage checks GitHub on load and every five minutes while visible. If a request fails, the last successful count stays visible. The Pages workflow also checks every 15 minutes and skips scheduled deployments when the badge is unchanged. The static count and [README badge](https://poe2pricechecker.com/app-downloads.svg) come from the same build. GitHub can cache the badge.

Run `node --test docs/tests/app-downloads.test.mjs` to check the rules. Run `node docs/scripts/download-badge.mjs` to generate the SVG locally. To preview the static count, set `VITE_APP_DOWNLOADS` to the reported integer before building the site.
