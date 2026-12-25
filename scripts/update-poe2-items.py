"""Refresh the localized PoE2 item indexes from trade2 and RePoE game data.

Run after update-exchange-items.py. Supply --cache DIR to reuse a single
snapshot across runs. Use a fresh directory for each game patch.
"""
import argparse
import json
import re
import sys
from collections import defaultdict
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import quote
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "renderer/public/data"
sys.path.insert(0, str(ROOT / "dataParser/src"))
from constants.lang import LANGUAGES, LANGUAGES_NAMES
from constants.urls import LANG_URLS

REPOE = "https://repoe-fork.github.io/poe2/"
CATEGORIES = {
    "TrapTool": "Trap", "TowerShield": "Tower Shield", "CrestShield": "Crest Shield",
    "StackableCurrency": "Currency", "IncubatorStackable": "Incubator", "UtilityFlask": "Charm",
    "LifeFlask": "Flask", "ManaFlask": "Flask", "TowerAugmentation": "TowerAugment",
    "AtlasCurrency": "MapFragment", "Expedition2Logbooks": "ExpeditionLogbook",
    "PinnacleKeyStackable": "PinnacleKey", "PinnacleKey_OLD": "PinnacleKey",
    "ItemisedSanctum": "MiscMapItem", "UltimatumKey": "MiscMapItem", "Meta Skill Gem": "MetaSkillGem",
    "BrequelFruit": "Unknown", "AssassinCoin": "Unknown",
}
# Missing RePoE unique records. Paths verified on poe2db.tw/us/Unique_item.
UNIQUE_ART = {
    "Goldshaper": "Weapons/OneHandWeapons/OneHandMaces/Uniques/Goldshaper",
    "Anoint in Blood": "Currency/PrecursorTablets/PrecursorTabletVampireUnique1",
    "The Master's Reach": "Armours/Gloves/Uniques/Darkreach",
    "Mastered Domain": "Currency/PrecursorTablets/PrecursorTabletMasteredDomain",
}

MARTIAL = ["Bow", "Claw", "Crossbow", "Dagger", "Flail", "One Hand Axe", "One Hand Mace",
           "One Hand Sword", "Spear", "Talisman", "Trap", "Two Hand Axe", "Two Hand Mace",
           "Two Hand Sword", "Warstaff"]
SHIELDS = ["Shield", "Tower Shield", "Crest Shield", "Targe"]
ARMOUR = ["Helmet", "Body Armour", "Boots", "Gloves", "Buckler", "Focus", *SHIELDS]
CASTER = ["Staff", "Wand"]
TARGETS = {
    "Martial Weapon": MARTIAL, "Armour": ARMOUR, "Shield": SHIELDS, "Quarterstaff": ["Warstaff"],
    "Non-parrying Shields": ["Tower Shield", "Crest Shield"], "Buckler or Targe": ["Buckler", "Targe"],
    "Caster Weapon": [*CASTER, "Sceptre"], "Wand or Staff": CASTER,
    "Martial Or Caster Weapon": [*MARTIAL, *CASTER, "Sceptre"],
    "Martial Weapon Wand or Staff": [*MARTIAL, *CASTER],
    "All": [*MARTIAL, *CASTER, *ARMOUR, "Sceptre"],
    "Sword": ["One Hand Sword", "Two Hand Sword"],
    "One Hand Mace or Quarterstaff": ["One Hand Mace", "Warstaff"],
    "Crossbow Bow or Spear": ["Crossbow", "Bow", "Spear"],
    "Maces or Talisman": ["One Hand Mace", "Two Hand Mace", "Talisman"],
    "Quarterstaff or Spear": ["Warstaff", "Spear"],
}


def fetch(cache, name, url):
    path = cache / (name + ".json")
    if not path.exists():
        with urlopen(Request(url, headers={"User-Agent": "PoE-Price-Checker"}), timeout=45) as response:
            raw = response.read()
        result = json.loads(raw)
        path.write_bytes(raw)
        return result
    return json.loads(path.read_bytes())


def repoe(cache, lang, name):
    folder = "" if lang == "en" else quote(LANGUAGES_NAMES[lang]) + "/"
    return fetch(cache, f"{lang}-{name}", REPOE + folder + name + ".min.json")


def trade(cache, name, lang="en"):
    data = fetch(cache, f"{lang}-{name}", LANG_URLS[lang] + "/api/trade2/data/" + name)
    return data["result"]


def runes(cache, lang):
    entries = next(g["entries"] for g in trade(cache, "stats", lang) if g["id"] == "rune")
    return {r["id"]: r["text"].replace("+#", "#").replace("\u200b", "").strip() for r in entries}


def augment_templates(stats):
    # Match only placeholders in trade's own text. Some numbers, e.g. the
    # 25% on Bat Idol, are constants and must not be scaled as rolls.
    for stat_id, text in stats.items():
        if text.startswith("Bonded:"):
            continue
        text = re.sub(r" \((Local|Global)\)$", "", text)
        # Trade uses singular units for some variable rolls. Game data
        # inflects the same units according to the actual rune value.
        parts = [re.sub(r"\b(metre|second)s?\b", r"\1s?", re.escape(part)) for part in text.split("#")]
        pattern = r"([+-]?\d+(?:\.\d+)?)".join(parts)
        yield re.compile(pattern), stat_id, False
        for source, inverse in (("increased", "reduced"), ("faster", "slower"), ("more", "less")):
            if source in text:
                yield re.compile(pattern.replace(source, inverse)), stat_id, True


def augment_effects(augment, templates):
    for target, props in augment["categories"].items():
        for line in props.get("stat_text", []):
            text = re.sub(r"\[(?:[^]|]*\|)?([^]]+)\]", r"\1", line)
            text = text.replace("fire an additional Arrow", "fire 1 additional Arrows")
            for pattern, stat_id, negate in templates:
                match = pattern.fullmatch(text)
                if match:
                    values = [float(s) if "." in s else int(s) for s in match.groups()]
                    if negate:
                        values = [-value for value in values]
                    yield {"categories": TARGETS.get(target, [target]), "values": values, "tradeId": [stat_id]}
                    break


def item_art(record):
    path = record.get("visual_identity", {}).get("dds_file")
    if path:
        return REPOE + quote(path.removesuffix(".dds") + ".webp")
    return "%NOT_FOUND%"


def select_bases(bases, names):
    candidates = defaultdict(list)
    for key, item in bases.items():
        if item["name"] in names and item["item_class"] not in ("QuestItem", "HiddenItem"):
            candidates[item["name"]].append(key)

    def rank(key):
        row = bases[key]
        return (row["release_state"] != "released", "Quest" in key, "InProgress" in key,
                row["item_class"] == "Active Skill Gem",
                "OLD" in row["item_class"], key)

    return {name: min(candidates[name], key=rank) for name in sorted(names)}


def localized_uniques(groups, pairs, records):
    # GGG orders uniques by English name within each base. Don't zip entire
    # catalogues: different realms can have different item sets and counts.
    by_base = defaultdict(list)
    localized = defaultdict(list)
    for name, base in pairs:
        by_base[base].append(name)
    for group in groups:
        for entry in group["entries"]:
            if entry.get("name") and entry["name"] != "INCOMPLETE":
                localized[entry["type"]].append(entry["name"])
    result = {}
    for base, names in by_base.items():
        candidates = localized[records["ITEM", base, ""]["name"]]
        if len(names) == len(candidates):
            result.update(zip(names, candidates))
    return result


def refresh(cache):
    groups = trade(cache, "items")
    rows = [entry for g in groups for entry in g["entries"]]
    static = {s["text"]: s for g in trade(cache, "static") for s in g["entries"] if s["id"] != "sep"}
    listed = {r["type"] for r in rows} | set(static)
    names = listed | set(json.loads((DATA / "exchange-items.json").read_bytes()))
    bases = repoe(cache, "en", "base_items")
    selected = select_bases(bases, names)
    uniques = repoe(cache, "en", "uniques")
    unique_keys = {v["name"]: k for k, v in uniques.items() if not v.get("is_alternate_art")}
    pairs = {(r["name"], r["type"]): r.get("disc") for r in rows
             if r.get("name") and r["name"] != "INCOMPLETE"}
    if not pairs or not static or not {"gem", "weapon", "armour", "currency"} <= {g["id"] for g in groups}:
        raise ValueError("Incomplete PoE2 trade catalogue")
    icons = {i["name"]: i["icon"] for i in json.loads((DATA / "unique-items.json").read_bytes()) if i.get("icon")}
    for line in (DATA / "en/items.ndjson").read_bytes().splitlines():
        item = json.loads(line)
        if item.get("unique") and item["icon"] != "%NOT_FOUND%":
            icons.setdefault(item["refName"], item["icon"])
    english_stats = runes(cache, "en")
    templates = list(augment_templates(english_stats))
    augments = repoe(cache, "en", "augments")
    effects = {key: list(augment_effects(a, templates)) for key, a in augments.items()}
    print(f"{len(selected)} bases and gems, {len(pairs)} unique/base pairs, "
          f"{sum(bool(v) for v in effects.values())} socketables with matched effects")

    for lang in sorted(LANGUAGES):
        translated = repoe(cache, lang, "base_items")
        unique_names = repoe(cache, lang, "uniques")
        stats = runes(cache, lang)
        for stat_id, text in english_stats.items():
            if stat_id in stats and text.endswith((" (Global)", " (Local)")):
                stats[stat_id] = re.sub(r"\s*[(（][^()（）]+[)）]$", "", stats[stat_id])
        path = DATA / lang / "items.ndjson"
        # Keep historical bases and localization overrides for old items.
        records = {}
        for line in path.read_bytes().splitlines():
            item = json.loads(line)
            if item["namespace"] == "UNIQUE" and (item["refName"], item["unique"]["base"]) not in pairs:
                continue
            key = (item["namespace"], item["refName"], item.get("unique", {}).get("base", ""))
            records.setdefault(key, item)
            if item.get("tradeTag") and item["refName"] not in static:
                item.pop("tradeTag")

        for name, key in selected.items():
            row = bases[key]
            cls = row["item_class"]
            cat = "UncutSkillGem" if cls.startswith("Uncut") else CATEGORIES.get(cls, cls)
            ns = "GEM" if cls.endswith(" Skill Gem") else "ITEM"
            item = records.setdefault((ns, name, ""), {"refName": name, "namespace": ns})
            item["name"] = translated[key]["name"] or name
            item["w"], item["h"] = row["inventory_width"], row["inventory_height"]
            item.setdefault("tags", [tag for tag in row["tags"] if tag != "default"])
            item.setdefault("craftable", {})["category"] = cat
            if ns == "GEM":
                item.setdefault("gem", {})
            # Equipment-like items need listing searches for rolls, tiers and modifiers.
            if name in static and cat not in ("Map", "ExpeditionLogbook", "TowerAugment"):
                item["tradeTag"] = static[name]["id"]
            if item.get("icon", "%NOT_FOUND%") == "%NOT_FOUND%":
                image = static.get(name, {}).get("image")
                item["icon"] = "https://web.poecdn.com" + image if image else item_art(row)
            properties = row["properties"]
            armour = {tag: [properties[k]["min"], properties[k]["max"]]
                      for k, tag in [("armour", "ar"), ("evasion", "ev"), ("energy_shield", "es")]
                      if properties.get(k)}
            if armour:
                item["armour"] = armour
            if key in effects:
                if augments[key].get("limit"):
                    item["augmentLimit"] = int(augments[key]["limit"].split()[0])
                else:
                    item.pop("augmentLimit", None)
                item["augment"] = [dict(effect, string=stats[effect["tradeId"][0]])
                                   for effect in effects[key] if effect["tradeId"][0] in stats]

        fallback_names = localized_uniques(trade(cache, "items", lang), pairs, records)
        for (name, base), disc in pairs.items():
            key = unique_keys.get(name)
            parent = records["ITEM", base, ""]
            item = records.setdefault(("UNIQUE", name, base), {
                "refName": name, "namespace": "UNIQUE", "unique": {"base": base},
                "tags": parent["tags"], "w": parent["w"], "h": parent["h"],
            })
            if key:
                item["name"] = unique_names[key]["name"] or name
            else:
                item["name"] = fallback_names.get(name, item.get("name", name))
            if item.get("icon", "%NOT_FOUND%") == "%NOT_FOUND%":
                item["icon"] = item_art(uniques[key]) if key else "%NOT_FOUND%"
                if name in UNIQUE_ART:
                    item["icon"] = "https://cdn.poe2db.tw/image/Art/2DItems/" + UNIQUE_ART[name] + ".webp"
                if item["icon"] == "%NOT_FOUND%":
                    item["icon"] = icons.get(name, "%NOT_FOUND%")
            if disc:
                item["tradeDisc"] = disc
            else:
                item.pop("tradeDisc", None)

        for (ns, name, base), item in records.items():
            if ns != "UNIQUE" and name not in listed:
                item["unlisted"] = True
            else:
                item.pop("unlisted", None)

        # Index lookup walks consecutive variants. Prefer a current, unmodified
        # base over a historical or runemastered variant for a name-only search.
        def order(key):
            ns, name, base = key
            return (ns, name, (name, base) not in pairs, bool(records[key].get("tradeDisc")),
                    base.startswith(("Runeforged ", "Runemastered ")), base)

        output = "".join(json.dumps(records[k], ensure_ascii=False) + "\n" for k in sorted(records, key=order))
        path.write_text(output, encoding="utf-8", newline="\n")
        print(f"{lang}: {len(records)} items")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path)
    args = parser.parse_args()
    with TemporaryDirectory() as temp:
        cache = args.cache or Path(temp)
        cache.mkdir(exist_ok=True, parents=True)
        refresh(cache)
