"""Refresh the metadata IDs used to read GGG's Currency Exchange digests."""

import argparse
import json
import time
from pathlib import Path
from urllib.request import Request, urlopen


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "renderer/src/assets/data"
EXPORTS = {
    "poe1": "https://repoe-fork.github.io/base_items.json",
    "poe2": "https://repoe-fork.github.io/poe2/base_items.json",
}
BASE_CLASSES = {
    "AtlasCurrency", "Breachstone", "DelveSocketableCurrency",
    "DelveStackableSocketableCurrency", "Expedition2Logbooks", "ExpeditionLogbook",
    "IncubatorStackable", "LabyrinthMapItem", "Map", "MapFragment", "MapKey",
    "MiscMapItem", "Omen", "PinnacleKeyStackable", "PinnacleKey_OLD", "SoulCore",
    "StackableCurrency", "UncutReservationGemStackable", "UncutSkillGemStackable",
    "UncutSupportGemStackable", "VaultKey",
}
NAMESPACES = {"DivinationCard": "DIVINATION_CARD", "Support Skill Gem": "GEM"}


def fetch_json(url):
    with urlopen(Request(url, headers={"User-Agent": "PoE-Price-Checker"}), timeout=30) as response:
        return json.load(response)


def update_poe2_catalogue(items):
    # Trade's static list also contains bulk-only items, and omits lineage gems.
    # Retain previously traded names for illiquid markets between snapshots.
    path = ROOT / "renderer/public/data/exchange-items.json"
    names = set(json.loads(path.read_text(encoding="utf-8")))
    names.intersection_update(entry[0] for entry in items.values())
    current_hour = int(time.time() // 3600) * 3600
    for hour in [current_hour - 3600, current_hour - 7200]:
        digest = fetch_json(f"https://web.poecdn.com/api/currency-exchange/poe2/{hour}")
        for market in digest["markets"]:
            for item_id in market["market_pair"]:
                if item_id in items:
                    names.add(items[item_id][0])
    path.write_text(json.dumps(sorted(names), ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(f"poe2: {len(names)} exchange names")


def export_exchange_items(game, url):
    bases = fetch_json(url)

    # These are possible IDs. The trade catalogue and actual market pairs determine
    # whether an item is exchange-listed. This also retains older IDs used in Standard.
    items = {}
    for item_id, base in sorted(bases.items()):
        name = base["name"]
        item_class = base["item_class"]
        if not name or (item_class not in BASE_CLASSES and item_class not in NAMESPACES):
            continue
        namespace = NAMESPACES.get(item_class)
        items[item_id] = [name, namespace] if namespace else [name]

    if game == "poe2":
        update_poe2_catalogue(items)
    with (OUTPUT / f"exchange-ids-{game}.json").open("w", encoding="utf-8", newline="\n") as output:
        output.write("{\n")
        output.write(",\n".join(f"  {json.dumps(key)}: {json.dumps(value, ensure_ascii=False)}" for key, value in items.items()))
        output.write("\n}\n")
    print(f"{game}: {len(items)} item IDs")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--game", choices=EXPORTS)
    args = parser.parse_args()
    for game in [args.game] if args.game else EXPORTS:
        export_exchange_items(game, EXPORTS[game])
