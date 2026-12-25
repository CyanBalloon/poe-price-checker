"""Refresh PoE2 clipboard matchers from the official trade catalog for every locale.

Run from the checkout, then run npm run make-index-files. The dataParser output
provides the curated clipboard aliases, roll direction and pseudo references.
Always rebuild from it so removed variants don't accumulate.
"""

import argparse
from collections import defaultdict
import json
from pathlib import Path
import re
import sys
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "dataParser/src"))
from constants.urls import LANG_URLS

# GGG passive data, exported by Path of Building for PoE2 1.0.1.
TREE_URL = (
    "https://raw.githubusercontent.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/"
    "4565cdc831ca446750b17095cd60c135c72c1a65/src/TreeData/1_0/tree.json"
)
# Match the app's index order in filters/pseudo/anointments.ts.
EMOTIONS = "Ire Guilt Greed Paranoia Envy Disgust Despair Fear Suffering Isolation Contempt Ferocity Melancholy".split()


def download(url):
    with urlopen(Request(url, headers={"User-Agent": "PoE-Price-Checker"}), timeout=45) as response:
        return response.read()


def anointments(snapshots, english):
    raw = (snapshots / "poe2-passive-tree.json").read_bytes() if snapshots else download(TREE_URL)
    recipes = {}
    for skill, node in json.loads(raw)["nodes"].items():
        key = "enchant.stat_2954116742|" + skill
        if node.get("recipe") and "Allocates " + node["name"].strip() in english.get(key, []):
            recipes[int(skill)] = ",".join(str(EMOTIONS.index(x)) for x in node["recipe"])
    return recipes


def catalog(language, snapshots):
    if snapshots:
        payload = (snapshots / f"poe-stats-{language}.json").read_bytes()
    else:
        payload = download(LANG_URLS[language] + "/api/trade2/data/stats")

    texts = defaultdict(list)
    for group in json.loads(payload)["result"]:
        for entry in group["entries"]:
            # e.g. entry.type is "augment" but the ID and lookup key use "rune".
            key = entry["id"]
            if not key.startswith(group["id"] + "."):
                raise ValueError(f"Unexpected trade id {key} in {group['id']}")
            text = entry["text"].replace("+#", "#").replace("\u200b", "").strip()
            if text and text not in texts[key]:
                texts[key].append(text)
    if not all(any(key.startswith(kind + ".") for key in texts) for kind in ("explicit", "rune", "skill", "enchant")):
        raise ValueError(f"Incomplete trade catalog for {language}")
    return texts


def add_id(stat, key):
    kind = key.split(".", 1)[0]
    ids = stat["trade"]["ids"].setdefault(kind, [])
    if key not in ids:
        ids.append(key)


def english_aliases(stat):
    """Trade uses a single direction and singular units even for other rolls."""
    opposite = {"increased": "reduced", "more": "less", "faster": "slower"}
    existing = {m["string"] for m in stat["matchers"]}
    for matcher in list(stat["matchers"]):
        text = matcher["string"]
        plural = re.sub(r"# (metre|second|charge|Charge|Stack|target|Projectile|bolt)\b", r"# \1s", text)
        if plural not in existing:
            stat["matchers"].append({"string": plural})
            existing.add(plural)
        if not stat["trade"].get("inverted"):
            negative = re.sub(r"#% (increased|more|faster)\b", lambda m: "#% " + opposite[m[1]], text)
            if negative not in existing:
                stat["matchers"].append({"string": negative, "negate": True})
                existing.add(negative)


def build(language, texts, english, recipes):
    base = ROOT / "dataParser/output" / language / "stats.ndjson"
    curated = [json.loads(line) for line in base.read_text("utf-8").splitlines() if line]
    known = set()
    sources = {}
    by_suffix = {}
    options = {}
    baseline = []
    for stat in curated:
        trade = stat["trade"]
        ids = trade["ids"] or {}
        trade["ids"] = {}
        for group in ids.values():
            for key in group:
                if trade.get("option"):
                    options[key.split(".")[1]] = stat
                elif key in texts:
                    add_id(stat, key)
                    sources[key] = stat
                    by_suffix[key.split(".", 1)[1]] = stat
                    for matcher in stat["matchers"]:
                        known.add((key, matcher["string"]))
        if not trade.get("option") and (not ids or trade["ids"]):
            baseline.append(stat)

    # A matcher with an option gets a bare id. The trade query appends its
    # numerical value exactly once. Other variants keep the fully qualified id.
    # Some passives (e.g. Strike True) and skills have the same clipboard
    # name but different hashes. In that case keep full IDs for an OR query
    # and avoid displaying an arbitrary instilling recipe.
    option_values = defaultdict(set)
    for key, translations in texts.items():
        stem, _, value = key.partition("|")
        option_key = stem.split(".")[1]
        if value and option_key in options:
            for text in translations:
                option_values[option_key, text].add(value)
    variants = {}
    additions = {}
    for key, translations in sorted(texts.items()):
        stem, _, value = key.partition("|")
        option_key = stem.split(".")[1]
        option = options.get(option_key) if value else None
        for index, text in enumerate(translations):
            if option and len(option_values[option_key, text]) == 1:
                number = int(value)
                identity = option["ref"], number, text
                matcher = {"string": text, "value": number}
                if option["ref"] == "Allocates #" and number in recipes:
                    matcher["oils"] = recipes[number]
                row = variants.setdefault(identity, {
                    **option, "matchers": [matcher], "trade": {"option": True, "ids": {}},
                })
                add_id(row, stem)
                continue
            if (key, text) in known or (key.startswith("pseudo.") and key in sources):
                continue
            names = english.get(key, translations)
            ref = names[min(index, len(names) - 1)]
            # Trade adds disambiguating labels that aren't on the clipboard.
            if re.search(r" \((Local|Global|Jewellery|Armour|Weapons|Jewel|Gold Piles|Tablets|Charm|Flask)\)$", ref):
                ref = re.sub(r" \([^()]+\)$", "", ref)
                text = re.sub(r"\s*[(（][^()（）]+[)）]$", "", text)
            if (key, text) in known:
                continue
            # Carry aliases and roll metadata across types when an existing
            # stat is newly available on runes, fractured items or crafts.
            other = by_suffix.get(key.split(".", 1)[1])
            if other and any(m["string"] == text for m in other["matchers"]):
                add_id(other, key)
                continue
            source = sources.get(key, {})
            ref = source.get("ref", ref)
            penalty = "Movement Speed Penalty" in ref or "increased Effect of Non-Damaging Ailments on you" in ref
            row = additions.setdefault((ref, text), {
                "ref": ref, "better": source.get("better", -1 if penalty else 1), "matchers": [{"string": text}],
                "trade": {"ids": {}},
            })
            if source.get("dp"):
                row["dp"] = True
            if source.get("trade", {}).get("inverted"):
                row["trade"]["inverted"] = True
            add_id(row, key)

    # Group options with the same available modifier types, avoiding cross-products
    # such as an enchant-only passive being sent as a fractured modifier.
    groups = {}
    for row in variants.values():
        group = row["ref"], tuple(row["trade"]["ids"])
        target = groups.setdefault(group, {**row, "matchers": []})
        target["matchers"].extend(row["matchers"])
    if language == "en":
        for row in additions.values():
            english_aliases(row)
    yield from baseline
    yield from groups.values()
    yield from additions.values()


def update(snapshots):
    catalogs = {lang: catalog(lang, snapshots) for lang in LANG_URLS}
    recipes = anointments(snapshots, catalogs["en"])
    print(f"{len(recipes)} verified passive recipes")
    for lang, texts in catalogs.items():
        records = list(build(lang, texts, catalogs["en"], recipes))
        ids = {
            key + ("|" + str(matcher["value"]) if row["trade"].get("option") else "")
            for row in records for group in row["trade"]["ids"].values()
            for key in group for matcher in row["matchers"]
        }
        missing = set(texts) - ids
        if missing or ids - set(texts):
            raise ValueError(f"{lang}: missing {sorted(missing)}, invalid {sorted(ids - set(texts))}")
        target = ROOT / "renderer/public/data" / lang / "stats.ndjson"
        target.write_text("".join(json.dumps(row, ensure_ascii=False) + "\n" for row in records), encoding="utf-8")
        print(f"{lang}: {len(ids)} trade ids, {len(records)} records")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--snapshots", type=Path, help="Read poe-stats-<locale>.json and poe2-passive-tree.json from this folder")
    update(parser.parse_args().snapshots)
