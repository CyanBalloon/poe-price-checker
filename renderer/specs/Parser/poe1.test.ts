import { parseClipboard } from "@/parser";
import { AppConfig } from "@/web/Config";
import { init, switchGameData, itemCatalogue, CLIENT_STRINGS, ITEM_BY_REF, STAT_BY_MATCH_STR, TRADE_TAG_TO_REF } from "@/assets/data/index";
import { indexCatalogue, searchCatalogue } from "@/assets/data/item-catalogue";
import { exchangeItem } from "@/web/item-search/exchange-item";
import { getDetailsId } from "@/web/price-check/trends/getDetailsId";
import { UncutSkillGem } from "./items";
import { describe, expect, it, beforeAll, vi } from "vitest";
import { setupTests } from "@specs/vitest.setup";
import { Host } from "@/web/background/IPC";
import { usePoeninja } from "@/web/background/Prices";
import { useLeagues } from "@/web/background/Leagues";
import { loadPoe1Prices, poe1PriceKey } from "@/web/background/Poe1Prices";
import { createFilters } from "@/web/price-check/filters/create-item-filters";
import { createExactStatFilters, initUiModFilters } from "@/web/price-check/filters/create-stat-filters";
import { modifierComparison } from "@/web/price-check/filters/filter-comparison";
import { groupModifierFilters } from "@/web/price-check/filters/modifier-groups";
import { createPresets } from "@/web/price-check/filters/create-presets";
import { createTradeRequest, requestTradeResultList } from "@/web/price-check/trade/pathofexile-trade";
import { RateLimiter } from "@/web/price-check/trade/RateLimiter";
import { apiToSatisfySearch } from "@/web/price-check/trade/common";
import { currencyIcon } from "@/web/ui/currency-icons";
import { matchingTradeIcon } from "@/web/background/ImageFetcher";
import { itemIconKey, legacyItemIcon } from "@ipc/item-icons";
import { selectGame } from "@/web/background/Game";

const itemText = `Item Class: Boots
Rarity: Rare
Pandemonium Track
Clasped Boots
--------
Evasion Rating: 75 (augmented)
Energy Shield: 16 (augmented)
--------
Requirements:
Level: 57
Dex: 27
Int: 27
--------
Sockets: B 
--------
Item Level: 85
--------
{ Prefix Modifier "Unworldly" (Tier: 5) — Defences, Evasion, Energy Shield }
48(43-55)% increased Evasion and Energy Shield
{ Prefix Modifier "Stout" (Tier: 5) — Life }
+56(55-69) to maximum Life
{ Suffix Modifier "of the Lightning" (Tier: 2) — Elemental, Lightning, Resistance }
+44(42-45)% to Lightning Resistance
{ Suffix Modifier "of the Magma" (Tier: 2) — Elemental, Fire, Resistance }
+44(42-45)% to Fire Resistance
{ Suffix Modifier "of the Ice" (Tier: 2) — Elemental, Cold, Resistance }
+44(42-45)% to Cold Resistance`;

describe("POE1 Parser", () => {
  beforeAll(async () => {
    setupTests({ game: "poe1" });
    await init("en", "poe1");
  });

  const options = {
    league: "Standard",
    currency: undefined,
    listingType: undefined,
    collapseListings: "app",
    activateStockFilter: true,
    autoFillEmptyAugmentSockets: false,
    exact: true,
    useEn: true,
  } as const;

  it.each([
    ['{ Rare-only Prefix Modifier "Stout" (Tier: 1) }', '+56(55-69) to maximum Life', 'explicit.stat_3299347043', 56, "Prefix"],
    ['{ Rare-only Suffix Modifier (Tier: 1) }', '+23(20-24)% to Item Rarity', 'explicit.stat_3917489142', 23, "Suffix"],
    ['{ Suffix Modifier "of Rarity" (Tier: 1) }', '23(20-24)% increased Rarity of Items found', 'explicit.stat_3917489142', 23, "Suffix"],
    ['{ Suffix Modifier "of Rarity" (Tier: 1) }', '+23(20-24)% to Item Rarity from Slain Rare or Unique Enemies', 'explicit.stat_2161689853', 23, "Suffix"],
    ['{ Suffix Modifier "of the Hive" (Tier: 1) }', '+32(30-35)% to Item Rarity from Hiveborn Monsters', 'explicit.stat_3967804254', 32, "Suffix"],
    ['{ Searing Exarch Implicit Modifier (Greater) }', '+16(15-19)% to Item Rarity', 'implicit.stat_3917489142', 16, "Implicit"],
    ['{ Vestigial Implicit Modifier }', 'Natural inhabitants of this area have been removed', 'implicit.stat_2656027173', undefined, "Implicit"],
    ['{ Master Crafted Suffix Modifier }', 'Non-Aura Skills Cost no Mana or Life while Focused', 'crafted.stat_849152640', undefined, "Crafted"],
  ] as const)("makes %s searchable for the copied stat %s", (header, text, id, value, groupName) => {
    const clipboard = itemText.split("{ Prefix Modifier")[0] + header + "\n" + text;
    const item = parseClipboard(clipboard)._unsafeUnwrap();
    expect(item.unknownModifiers).toEqual([]);
    const { presets, active } = createPresets(item, { ...options, searchStatRange: 0, defaultAllSelected: false });
    const { stats, filters } = presets.find(preset => preset.id === active)!;
    const groups = groupModifierFilters(stats, item.rarity);
    const filter = groups.find(group => group.label === groupName)?.filters.find(mod => mod.tradeId.includes(id));
    expect(filter).toBeDefined();
    expect(filter?.roll?.value).toBe(value);
    if (groupName === "Suffix") expect(filter?.disabled).toBe(false);
    if (header.startsWith("{ Rare-only")) expect(filter?.sources[0].modifier.info.isRareOnly).toBe(true);

    for (const stat of stats) stat.disabled = stat !== filter;
    const query = createTradeRequest(filters, stats, item).query;
    expect(query.stats[0].filters).toContainEqual(expect.objectContaining({ id, disabled: false }));
  });

  it.each([
    ["Ethereal Knives", "(...)", "explicit.indexable_skill_80"],
    ["Arctic Armour", "(…)", "explicit.indexable_skill_81"],
    ["Ethereal Knives", "", "explicit.indexable_skill_80"],
  ])("searches Replica Dragonfang's Flight for the copied %s gem modifier with marker %s", (skill, marker, id) => {
    const item = parseClipboard(`Item Class: Amulets
Rarity: Unique
Replica Dragonfang's Flight
Onyx Amulet
--------
Requirements:
Level: 56
--------
Item Level: 85
--------
Allocates Essence Infusion (enchant)
--------
{ Implicit Modifier — Attribute }
+14(10-16) to all Attributes
(Attributes are Strength, Dexterity, and Intelligence)
--------
{ Unique Modifier }
+3 to Level of all ${skill}${marker} Gems
{ Unique Modifier — Elemental, Resistance }
+6(5-10)% to all Elemental Resistances
{ Unique Modifier }
7(5-10)% increased Reservation Efficiency of Skills
{ Unique Modifier }
Items and Gems have 10(10-5)% reduced Attribute Requirements
(Attributes are Strength, Dexterity, and Intelligence)
--------
"Did we make this? Why do we have no record of it?
We were warned that there would be consequences..."
- Administrator Qotra`)._unsafeUnwrap();
    expect(item.unknownModifiers).toEqual([]);
    const { active, presets } = createPresets(item, {
      ...options, searchStatRange: 10, defaultAllSelected: false, includeSourceModifiers: true,
    });
    const { filters, stats } = presets.find(preset => preset.id === active)!;
    expect(stats.find(stat => stat.tradeId.includes(id))).toMatchObject({
      disabled: false, roll: { value: 3 },
    });
    const { query } = createTradeRequest(filters, stats, item);
    expect(query.name).toBe("Replica Dragonfang's Flight");
    expect(query.stats[0].filters).toContainEqual(expect.objectContaining({ id, disabled: false }));
  });

  it("keeps the copied Rare-only Mirage suffix active in a PoE1 map search", () => {
    const item = parseClipboard(`Item Class: Maps
Rarity: Rare
Steel Course
Map (Tier 16)
--------
Atlas Drops: +46% (augmented)
Item Rarity: +28% (augmented)
Monster Pack Size: +18% (augmented)
--------
Item Level: 83
--------
Monster Level: 83
--------
{ Prefix Modifier "Ceremonial" (Tier: 1) }
Area contains many Totems — Unscalable Value
{ Prefix Modifier "Multifarious" (Tier: 1) }
Area has increased monster variety — Unscalable Value
{ Rare-only Suffix Modifier "of Zarokh" (Tier: 1) }
Area contains a Mirage
{ Suffix Modifier "of Giants" (Tier: 1) }
Monsters have 100% increased Area of Effect
--------
Travel to a Map of this tier or lower by using this in a personal Map Device. Maps can only be used once. `)._unsafeUnwrap();
    expect(item.unknownModifiers).toEqual([]);
    const { presets: [{ filters, stats }] } = createPresets(item, {
      ...options, searchStatRange: 10, defaultAllSelected: false, includeSourceModifiers: true,
    });
    const suffixes = groupModifierFilters(stats, item.rarity).find(group => group.label === "Suffix")?.filters;
    const id = "explicit.stat_2436559047";
    const mirage = suffixes?.find(filter => filter.tradeId.includes(id));
    expect(mirage).toMatchObject({ disabled: false, roll: undefined });
    expect(mirage?.sources[0].modifier.info).toMatchObject({ name: "of Zarokh", tier: 1, generation: "suffix", isRareOnly: true });
    expect(stats.filter(filter => !filter.disabled).map(filter => filter.tradeId)).toEqual([[id]]);
    expect(createTradeRequest(filters, stats, item).query.stats[0].filters)
      .toContainEqual(expect.objectContaining({ id, disabled: false }));
  });

  it("searches a PoE1 imbued gem with its built-in support", () => {
    const item = parseClipboard(`Item Class: Skill Gems
Rarity: Gem
Righteous Fire
--------
Spell, AoE, Fire
Level: 20 (Max)
--------
Supported by Level 1 \u200bCast when Damage Taken`)._unsafeUnwrap();
    const { presets: [{ filters, stats }] } = createPresets(item, { ...options, searchStatRange: 10, defaultAllSelected: false });
    const id = "imbued.pseudo_built_in_support|2842604691";
    expect(item.statsByType[0]?.type).toBe("imbued");
    expect(groupModifierFilters(stats, item.rarity).find(group => group.label === "Skills")?.filters[0]).toMatchObject({
      tradeId: [id], disabled: false,
    });
    expect(createTradeRequest(filters, stats, item).query.stats[0].filters).toContainEqual(expect.objectContaining({ id }));
  });

  it("price checks a Foulborn unique with its replacement modifier selected", () => {
    const text = `Item Class: Claws
Rarity: Unique
Foulborn Hand of Wisdom and Action
Imperial Claw
--------
Claw
Physical Damage: 25-65
Critical Strike Chance: 7.00%
Attacks per Second: 1.60
Weapon Range: 1.1 metres
--------
Requirements:
Level: 68
Dex: 131
Int: 95
--------
Sockets: W R
--------
Item Level: 85
--------
{ Implicit Modifier — Life, Attack }
Grants 46 Life per Enemy Hit
--------
{ Unique Modifier — Damage, Elemental, Lightning, Attack }
Adds 1 to 12 Lightning Damage to Attacks with this Weapon per 10 Intelligence
{ Unique Modifier — Attack, Speed }
1% increased Attack Speed per 25 Dexterity
{ Unique Modifier — Attribute }
11(8-12)% increased Intelligence
{ Unique Modifier — Attribute }
9(8-12)% increased Dexterity
{ Foulborn Unique Modifier — Attribute }
9(8-12)% increased Strength
--------
She thinks and we act.
She acts and we think.
Fragments of the whole that washes clean the skies.`;
    const item = parseClipboard(text)._unsafeUnwrap();
    expect(item).toMatchObject({
      name: "Foulborn Hand of Wisdom and Action",
      isFoulborn: true,
      info: { refName: "Hand of Wisdom and Action", unique: { base: "Imperial Claw" } },
      unknownModifiers: [],
    });
    expect(getDetailsId(item)).toBeUndefined();
    const { presets: [preset] } = createPresets(item, { ...options, searchStatRange: 10, defaultAllSelected: false });
    expect(preset.stats.find(stat => stat.statRef === "#% increased Strength")).toMatchObject({
      tag: "mutated", disabled: false, roll: { value: 9 },
    });
    const groups = groupModifierFilters(preset.stats, item.rarity);
    const foulborn = groups.find(group => group.label === "Foulborn modifiers");
    expect(foulborn?.filters.map(filter => filter.statRef)).toEqual(["#% increased Strength"]);
    expect(foulborn?.filters.filter(filter => !filter.disabled)).toHaveLength(1);
    const regular = groups.find(group => group.label === "Unique modifiers");
    expect(regular?.filters.map(filter => filter.statRef)).toContain("#% increased Dexterity");
    const { query } = createTradeRequest(preset.filters, preset.stats, item);
    expect(query.name).toBe("Hand of Wisdom and Action");
    expect(query.filters.misc_filters?.filters.mutated).toEqual({ option: "true" });
    expect(query.stats[0].filters).toContainEqual(expect.objectContaining({ id: "explicit.stat_734614379" }));

    const ordinary = parseClipboard(text.replace("Foulborn Hand", "Hand")
      .replace("{ Foulborn Unique Modifier — Attribute }\n9(8-12)% increased Strength\n", ""))._unsafeUnwrap();
    expect(ordinary.isFoulborn).toBeUndefined();
    expect(createTradeRequest(createFilters(ordinary, options), [], ordinary).query.filters.misc_filters?.filters.mutated).toBeUndefined();
    const ordinaryFilters = initUiModFilters(ordinary, { searchStatRange: 10, defaultAllSelected: false });
    expect(groupModifierFilters(ordinaryFilters, ordinary.rarity).some(group => group.label === "Foulborn modifiers")).toBe(false);
  });

  it("uses the corrupted Frenzy Charge implicit when searching Volkuur's Guidance", () => {
    const item = parseClipboard(`Item Class: Gloves
Rarity: Unique
Volkuur's Guidance
Zealot Gloves
--------
Armour: 89
Energy Shield: 18
--------
Requirements:
Level: 60
Str: 34
Int: 34
--------
Sockets: W-R W
--------
Item Level: 83
--------
{ Corruption Implicit Modifier }
+1 to Maximum Frenzy Charges
--------
{ Unique Modifier — Chaos, Ailment }
Your Lightning Damage can Poison — Unscalable Value
(Poison deals Chaos Damage over time, based on the base Physical and Chaos Damage of the Skill. Multiple instances of Poison stack)
{ Unique Modifier — Chaos, Ailment }
Lightning Skills have 20% chance to Poison on Hit
(Poison deals Chaos Damage over time, based on the base Physical and Chaos Damage of the Skill. Multiple instances of Poison stack)
{ Unique Modifier — Life }
+55(50-70) to maximum Life
{ Unique Modifier — Damage, Elemental, Lightning, Attack, Caster }
Adds 2(1-3) to 42(42-47) Lightning Damage to Spells and Attacks
{ Unique Modifier — Elemental, Lightning, Resistance }
+34(30-40)% to Lightning Resistance
{ Unique Modifier — Chaos, Ailment }
50% less Poison Duration
--------
You do not cease to be when you die
any more than the caterpillar ceases to be when it cocoons.
Come, let me show you.
--------
Corrupted`)._unsafeUnwrap();
    expect(item.isCorrupted).toBe(true);
    const modifier = item.newMods.find(mod => mod.info.generation === "corrupted");
    expect(modifier).toMatchObject({ info: { type: "implicit" } });

    const { presets: [preset] } = createPresets(item, {
      ...options, searchStatRange: 10, defaultAllSelected: false, includeSourceModifiers: true,
    });
    const implicit = preset.stats.find(stat => stat.statRef === "+# to Maximum Frenzy Charges");
    expect(implicit).toMatchObject({ tradeId: ["implicit.stat_4078695"], disabled: true });
    implicit!.disabled = false;

    const { query } = createTradeRequest(preset.filters, preset.stats, item);
    expect(query.filters.misc_filters?.filters.corrupted).toEqual({ option: "true" });
    expect(query.stats[0].filters).toContainEqual(expect.objectContaining({ id: "implicit.stat_4078695", disabled: false }));
    expect(query.stats[0].filters).not.toContainEqual(expect.objectContaining({ id: "explicit.stat_4078695" }));
  });

  it("offers both Marble Amulet uniques and checks the selected unidentified Bonemeld", () => {
    const rawText = [
      "Item Class: Amulets", "Rarity: Unique", "Marble Amulet", "--------",
      "Item Level: 85", "--------", "{ Implicit Modifier — Life }",
      "Regenerate 1.78(1.4-2)% of Life per second", "--------", "Unidentified",
    ].join("\r\n");
    const parsed = parseClipboard(rawText)._unsafeUnwrap();
    expect(parsed).toMatchObject({ isUnidentified: true, itemLevel: 85, info: { namespace: "ITEM", refName: "Marble Amulet" } });
    expect(parsed.newMods[0].stats[0].roll?.value).toBe(1.78);
    const matches = itemCatalogue.value.uniquesByBase.get(parsed.info.refName)!;
    expect([...matches.keys()].sort()).toEqual(["Bloodgrip", "Bonemeld"]);
    expect(matches.get("Bloodgrip")!.icon).not.toBe(matches.get("Bonemeld")!.icon);
    const selected = { ...parsed, info: matches.get("Bonemeld")! };
    expect(getDetailsId(selected)).toEqual({ ns: "UNIQUE", name: "Bonemeld", variant: "Marble Amulet" });
    const query = createTradeRequest(createFilters(selected, options), [], selected).query;
    expect(query.name).toBe("Bonemeld");
    expect(query.filters.misc_filters?.filters.identified?.option).toBe("false");
  });

  it("indexes alternate bases separately and includes uniques from the trade catalogue", () => {
    const lookup = itemCatalogue.value.uniquesByBase;
    expect(lookup.get("Coral Amulet")?.get("Bloodgrip")?.unique?.base).toBe("Coral Amulet");
    expect(lookup.get("Unset Ring")?.get("Angler's Plait")?.unique?.base).toBe("Unset Ring");
    expect(lookup.get("Marble Amulet")?.has("Angler's Plait")).toBe(false);
  });

  it("recognizes the localized PoE1 unidentified marker and resolves the translated base", async () => {
    await switchGameData("poe1", "ru");
    try {
      const base = ITEM_BY_REF("ITEM", "Marble Amulet")![0];
      const text = [CLIENT_STRINGS.ITEM_CLASS + "Амулеты", CLIENT_STRINGS.RARITY + CLIENT_STRINGS.RARITY_UNIQUE,
        base.name, "--------", String(CLIENT_STRINGS.UNIDENTIFIED)].join("\n");
      const item = parseClipboard(text)._unsafeUnwrap();
      expect(item.isUnidentified).toBe(true);
      expect(itemCatalogue.value.uniquesByBase.get(item.info.refName)?.get("Bonemeld")?.name).toBe(ITEM_BY_REF("UNIQUE", "Bonemeld")![0].name);
    } finally {
      await switchGameData("poe1", "en");
    }
  });

  function visceraClipboard(name: string, slot: string, mod: string, advanced = true) {
    return [
      CLIENT_STRINGS.ITEM_CLASS + "Viscera\n" + name, slot, CLIENT_STRINGS.ITEM_LEVEL + "83",
      (advanced ? "{ " + CLIENT_STRINGS.IMPLICIT_MODIFIER + " }\n" : "") + mod,
      "Take this to the Wickerman in a town or hideout to attach it.",
    ].join("\n--------\n");
  }

  it.each([
    ["Flaming Furnace", "Torso", "16(15-20)% chance to inflict Fire Exposure on Hit\n(Fire Exposure applies -10% to Fire Resistance for 4 seconds)", 16, 15, 20, "implicit.stat_3602667353", "Flaming Furnace"],
    ["Greater Defaced Bust", "Head", "98(75-100)% chance to gain an Endurance Charge when you Stun an Enemy with a Melee Hit", 98, 75, 100, "implicit.stat_4067960074", "Defaced Bust"],
  ] as const)("price checks the copied roll on %s", (name, slot, text, value, min, max, id, base) => {
    const item = parseClipboard(visceraClipboard(name, slot, text))._unsafeUnwrap();
    expect(item.category).toBe("Viscera");
    expect(item.rarity).toBeUndefined();
    expect(item.itemLevel).toBe(83);
    expect(item.unknownModifiers).toEqual([]);
    expect(item.newMods[0].stats[0].roll).toMatchObject({ value, min, max });
    expect(getDetailsId(item)).toEqual({ ns: "ITEM", name, variant: item.info.viscera!.implicits[0].variant });
    const { presets: [{ filters, stats }] } = createPresets(item, {
      ...options, searchStatRange: 0, defaultAllSelected: false,
    });
    const implicit = groupModifierFilters(stats, item.rarity).find(group => group.label === "Implicit")?.filters[0];
    expect(implicit).toMatchObject({ tradeId: [id], disabled: false, roll: { value } });
    const query = createTradeRequest(filters, stats, item).query;
    expect(query.type).toBe(base);
    expect(query.term).toBe(name === base ? undefined : name);
    expect(query.stats[0].filters).toContainEqual(expect.objectContaining({ id, disabled: false }));
    implicit!.disabled = true;
    expect(createTradeRequest(filters, stats, item).query.stats[0].filters)
      .toContainEqual(expect.objectContaining({ id, disabled: true }));
  });

  it("searches all three copied implicits on the Coven Queen's Crown", () => {
    const item = parseClipboard(`Item Class: Viscera
Coven Queen's Crown
--------
Head
--------
Item Level: 85
--------
{ Implicit Modifier }
Increases and Reductions to Light Radius also apply to Life Regeneration Rate at 8(8-12)% value
{ Implicit Modifier }
8(8-10)% increased bonuses gained from Equipped Gloves
{ Implicit Modifier }
Trigger Level 1 \u200bLesser Raise Spiders on Kill
--------
Sinew cleft from bone, the crown was placed atop her head,
eyes alight with shadow. In the gloom, the gathered witches
whispered reverence to the first and last Queen of Umbra.
--------
Take this to the Wickerman in a town or hideout to attach it.`)._unsafeUnwrap();
    expect(item.unknownModifiers).toEqual([]);
    const { presets: [{ filters, stats }] } = createPresets(item, {
      ...options, searchStatRange: 10, defaultAllSelected: false, includeSourceModifiers: true,
    });
    const ids = ["implicit.stat_3708520172", "implicit.stat_3971521684", "implicit.stat_32458272"];
    const implicits = groupModifierFilters(stats, item.rarity).find(group => group.label === "Implicit");
    expect(implicits?.filters.filter(filter => !filter.disabled).flatMap(filter => filter.tradeId)).toEqual(ids);
    const query = createTradeRequest(filters, stats, item).query;
    expect(query.type).toBe("Coven Queen's Crown");
    expect(query.stats[0].filters.filter(filter => !filter.disabled).map(filter => filter.id)).toEqual(ids);
    expect(query.stats[0].filters).toContainEqual(expect.objectContaining({ id: ids[2], value: { min: 100 }, disabled: false }));
  });

  it.each(["en", "ru", "ko", "cmn-Hant"])("recognizes and selects every bundled Viscera implicit in %s", async language => {
    await switchGameData("poe1", language);
    try {
      checkVisceraCatalogue();
    } finally {
      if (language !== "en") await switchGameData("poe1", "en");
    }
  });

  function checkVisceraCatalogue() {
    const catalogue = [...itemCatalogue.value.entries.values()].filter(item => item.viscera);
    expect(new Set(catalogue.map(item => item.viscera!.base)).size).toBe(164);
    expect(catalogue).toHaveLength(426);
    const failures: string[] = [];
    for (const entry of catalogue) {
      for (const implicit of entry.viscera!.implicits) {
        const plain = implicit.text.replace(/\((-?\d+(?:\.\d+)?)[–~-]-?\d+(?:\.\d+)?\)/g, "$1");
        const advanced = implicit.text.replace(/\((-?\d+(?:\.\d+)?)[–~-](-?\d+(?:\.\d+)?)\)/g, "$1($1-$2)");
        for (const [mode, rolled] of [["plain", plain], ["advanced", advanced]]) {
          const item = parseClipboard(visceraClipboard(entry.name, entry.viscera!.slot, rolled, mode === "advanced")).unwrapOr(null);
          const context = mode + " / " + entry.name + " / " + rolled;
          if (item?.info.refName !== entry.refName || item.unknownModifiers.length || !item.statsByType.length ||
            item.statsByType.some(stat => stat.type !== "implicit" || !stat.stat.trade.ids.implicit?.length) ||
            getDetailsId(item)?.variant !== implicit.variant) {
            failures.push(context + " / " + JSON.stringify(item?.unknownModifiers));
            continue;
          }
          const { presets: [{ filters, stats }] } = createPresets(item, {
            ...options, searchStatRange: 10, defaultAllSelected: false, includeSourceModifiers: true,
          });
          const query = createTradeRequest(filters, stats, item).query;
          const searchableIds = new Set(query.stats.flatMap(group => group.filters)
            .filter(filter => !filter.disabled).map(filter => filter.id));
          if (item.statsByType.some(stat => !stat.stat.trade.ids.implicit!.some(id => searchableIds.has(id)))) {
            failures.push(context + " is missing a selected implicit in the trade request");
          }
        }
      }
    }
    expect(failures).toEqual([]);
  }

  it("matches the market variant for a guaranteed Endurance Charge roll", () => {
    const text = "Gain an Endurance Charge when you Stun an Enemy with a Melee Hit";
    const item = parseClipboard(visceraClipboard("Greater Defaced Bust", "Head", text))._unsafeUnwrap();
    expect(getDetailsId(item, [{ text, variant: text }])?.variant).toBe(text);
    expect(item.statsByType[0].stat.trade.ids.implicit).toEqual(["implicit.stat_4067960074"]);
  });

  it.each([
    ["Grants Summon Harbinger of Directions", "implicit", "implicit.effect_2959432267"],
    ["Area contains a buried Pandemonium Sentinel", "fractured", "fractured.stat_70969043"],
    ["Area contains a Mirror of Delirium", "fractured", "fractured.stat_2398157267"],
    ["Your Maps contain a Mirror of Delirium", "fractured", "fractured.stat_2398157267"],
    ["Delirium Reward Type: Abyss Items", "explicit", "explicit.delirium_reward_abyss"],
    ["Delirium Reward Type: Labyrinth Items", "explicit", "explicit.delirium_reward_labyrinth"],
  ] as const)("indexes %s as a searchable %s modifier", (text, type, id) => {
    expect(STAT_BY_MATCH_STR(text, type)?.stat.trade.ids[type]).toContain(id);
  });

  it("resolves localized Viscera, including two heads with the same Russian name", async () => {
    try {
      for (const language of ["ru", "ko", "cmn-Hant"]) {
        await switchGameData("poe1", language);
        const names = language === "ru" ? ["Greater Defaced Bust", "Bandit Witch's Head", "Witch's Head"] : ["Greater Defaced Bust"];
        for (const name of names) {
          const entry = ITEM_BY_REF("ITEM", name)![0];
          const { slot, implicits } = entry.viscera!;
          const roll = implicits[0].text.replace(/\((-?\d+(?:\.\d+)?)[–~-]-?\d+(?:\.\d+)?\)/g, "$1");
          const text = [CLIENT_STRINGS.ITEM_CLASS + "Viscera\n" + entry.name, slot, CLIENT_STRINGS.ITEM_LEVEL + "83", roll].join("\n--------\n");
          const item = parseClipboard(text)._unsafeUnwrap();
          expect(item.info.refName).toBe(name);
          expect(item.unknownModifiers).toEqual([]);
          expect(getDetailsId(item)?.variant).toBe(implicits[0].variant);
        }
      }
    } finally {
      await switchGameData("poe1", "en");
    }
  });

  it("searches the 3.30 catalogue before prices arrive and ranks exact names first", () => {
    const index = indexCatalogue(itemCatalogue.value.entries.values());
    for (const [query, expected] of [
      ["hunters exalted orb", "Hunter's Exalted Orb"],
      [" ducat   Merrick’s ", "Merrick's Ducat"],
      ["flaming goat hoof", "Flaming Goat Hoof"],
      ["chart (abyssal plain)", "Chart (Abyssal Plain)"],
      ["chaos orb", "Chaos Orb"],
    ]) {
      const matches = searchCatalogue(index, query);
      expect(matches[0]?.refName).toBe(expected);
      expect(matches.filter(item => item.refName === expected)).toHaveLength(1);
    }
    expect(searchCatalogue(index, "or")).toEqual([]);
    expect(searchCatalogue(index, "orb")).toHaveLength(50);
  });

  it("routes copied currency, fragments and cards using exchange membership", () => {
    for (const [itemClass, rarity, name] of [
      ["Stackable Currency", "Currency", "Hunter's Exalted Orb"],
      ["Stackable Currency", "Currency", "Merrick's Ducat"],
      ["Map Fragments", "Normal", "Sacrifice at Dusk"],
      ["Divination Cards", "Divination Card", "A Chilling Wind"],
    ]) {
      const parsed = parseClipboard(["Item Class: " + itemClass, "Rarity: " + rarity, name, "--------", "Stack Size: 1/10"].join("\n"))._unsafeUnwrap();
      expect(exchangeItem(parsed)?.refName).toBe(name);
    }
    expect(exchangeItem(parseClipboard(itemText)._unsafeUnwrap())).toBeUndefined();
  });

  it("uses localized catalogue names and switches to PoE2 exchange gem levels", async () => {
    try {
      await switchGameData("poe1", "ru");
      const name = ITEM_BY_REF("ITEM", "Hunter's Exalted Orb")![0].name;
      expect(name).not.toBe("Hunter's Exalted Orb");
      expect(searchCatalogue(indexCatalogue(itemCatalogue.value.entries.values()), name)[0]?.refName).toBe("Hunter's Exalted Orb");
      await switchGameData("poe2", "en");
      AppConfig().game = "poe2";
      expect(itemCatalogue.value.exchange.has("Merrick's Ducat")).toBe(false);
      expect(exchangeItem(parseClipboard(UncutSkillGem.rawText)._unsafeUnwrap())?.refName).toBe("Uncut Skill Gem (Level 19)");
    } finally {
      AppConfig().game = "poe1";
      await switchGameData("poe1", "en");
    }
  });

  it("parses gear, advanced modifiers, and PoE 1 pseudo stats", () => {
    const item = parseClipboard(itemText).unwrapOr(null);
    expect(item?.info.refName).toBe("Clasped Boots");
    expect(item?.statsByType).toHaveLength(5);
    expect(item?.requires).toEqual({ level: 57, str: 0, dex: 27, int: 27 });
    expect(item?.augmentSockets).toBeUndefined();
    const stats = initUiModFilters(item!, { searchStatRange: 10, defaultAllSelected: false });
    expect(stats.some((stat) => stat.tradeId.includes("pseudo.pseudo_total_elemental_resistance"))).toBe(true);
  });

  it("selects tier 1 prefixes and suffixes in both presets, including stats with pseudo totals", () => {
    const gear = itemText
      .replace('"Stout" (Tier: 5)', '"Stout" (Tier: 1)')
      .replace('"of the Magma" (Tier: 2)', '"of the Magma" (Tier: 1)');
    const item = parseClipboard(gear)._unsafeUnwrap();
    const opts = { searchStatRange: 10, defaultAllSelected: false, includeSourceModifiers: true };
    for (const stats of [initUiModFilters(item, opts), createExactStatFilters(item, item.statsByType, opts)]) {
      const groups = groupModifierFilters(stats, item.rarity);
      const life = groups.find(group => group.label === "Prefix")?.filters.find(filter => filter.statRef === "+# to maximum Life");
      const fire = groups.find(group => group.label === "Suffix")?.filters.find(filter => filter.statRef === "+#% to Fire Resistance");
      expect(life?.disabled).toBe(false);
      expect(fire?.disabled).toBe(false);
      const query = createTradeRequest(createFilters(item, options), stats, item).query;
      const enabledIds = query.stats.filter(group => !group.disabled)
        .flatMap(group => group.filters.filter(filter => !filter.disabled).map(filter => filter.id));
      expect(enabledIds).toEqual(expect.arrayContaining([life!.tradeId[0], fire!.tradeId[0]]));
      expect(stats.some(filter => !filter.disabled && filter.statRef === "+#% to Cold Resistance")).toBe(false);
    }
  });

  it("orders equipment properties and affixes while keeping the initial search intact", () => {
    const item = parseClipboard(itemText.replace('{ Prefix Modifier "Unworldly"',
      '21% increased Elemental Damage (implicit)\n--------\n{ Prefix Modifier "Unworldly"'))._unsafeUnwrap();
    const opts = { searchStatRange: 10, defaultAllSelected: false };
    const initial = initUiModFilters(item, opts);
    const filters = initUiModFilters(item, { ...opts, includeSourceModifiers: true });
    const groups = groupModifierFilters(filters, item.rarity);
    expect(groups.map(group => group.label)).toEqual(["Pseudo stats", "Base", "Implicit", "Prefix", "Suffix"]);
    expect(groups[1].filters.map(filter => filter.statRef)).toContain("Evasion Rating: #");
    expect(groups[3].filters.map(filter => filter.statRef)).toContain("+# to maximum Life");
    expect(groups[4].filters.map(filter => filter.statRef)).toEqual([
      "+#% to Lightning Resistance", "+#% to Fire Resistance", "+#% to Cold Resistance",
    ]);
    const selectedIds = (stats: typeof filters) => stats.filter(stat => !stat.disabled).flatMap(stat => stat.tradeId);
    expect(selectedIds(filters)).toEqual(selectedIds(initial));
    const itemFilters = createFilters(item, options);
    const activeTradeStats = (stats: typeof filters) => createTradeRequest(itemFilters, stats, item).query.stats
      .filter(group => !group.disabled).flatMap(group => group.filters.filter(filter => !filter.disabled));
    expect(activeTradeStats(filters)).toEqual(activeTradeStats(initial));
    const fire = groups[4].filters.find(filter => filter.statRef === "+#% to Fire Resistance")!;
    fire.disabled = false;
    expect(selectedIds(filters)).toContain(fire.tradeId[0]);
    expect(activeTradeStats(filters).map(filter => filter.id)).toContain(fire.tradeId[0]);

    const plain = parseClipboard(itemText.replace(/^\{[^\n]+\}\n/gm, "").replace(/\([\d-]+\)/g, ""))._unsafeUnwrap();
    const plainGroups = groupModifierFilters(initUiModFilters(plain, { ...opts, includeSourceModifiers: true }), plain.rarity);
    expect(plainGroups.map(group => group.label)).toContain("Explicit modifiers");
    expect(plainGroups.map(group => group.label)).not.toContain("Prefix");
  });

  it.each([
    ["plain copy", "+20 to maximum Life (crafted)", "+# to maximum Life", undefined],
    ["master-crafted prefix", '{ Master Crafted Prefix Modifier "Haku\'s" (Rank: 1) — Life }\n+20 to maximum Life', "+# to maximum Life", "prefix"],
    ["master-crafted suffix", '{ Master Crafted Suffix Modifier "of Craft" (Rank: 1) — Resistance }\n+20% to Fire Resistance', "+#% to Fire Resistance", "suffix"],
    ["crafted prefix", '{ Crafted Prefix Modifier "Haku\'s" (Rank: 1) — Life }\n+20 to maximum Life', "+# to maximum Life", "prefix"],
  ])("shows the actual craft in its own group for a %s", (_label, craft, statRef, generation) => {
    const base = itemText.split('{ Prefix Modifier "Unworldly"')[0];
    const item = parseClipboard(base + "+44% to Cold Resistance\n--------\n" + craft)._unsafeUnwrap();
    const opts = { searchStatRange: 10, defaultAllSelected: false, includeSourceModifiers: true };
    const crafted = item.statsByType.find(stat => stat.type === "crafted");
    expect(crafted?.sources[0].modifier.info.generation).toBe(generation);
    const stats = initUiModFilters(item, opts);
    const groups = groupModifierFilters(stats, item.rarity);
    const craftFilters = groups.find(group => group.label === "Crafted")?.filters;
    expect(craftFilters?.map(filter => filter.statRef)).toEqual([statRef]);
    expect(craftFilters![0].tradeId[0]).toMatch(/^crafted\./);
    expect(groups.find(group => group.label === "Explicit modifiers")?.filters.map(filter => filter.statRef))
      .toEqual(["+#% to Cold Resistance"]);
    const exact = createExactStatFilters(item, item.statsByType, opts);
    expect(groupModifierFilters(exact, item.rarity).find(group => group.label === "Crafted")?.filters[0])
      .toMatchObject({ statRef, disabled: true });
  });

  it.each([
    ["+20 to maximum Life (fractured)", "+# to maximum Life"],
    ['{ Fractured Prefix Modifier "Stout" (Tier: 5) — Life }\n+56(55-69) to maximum Life', "+# to maximum Life"],
    ['{ Fractured Suffix Modifier "of the Magma" (Tier: 2) — Resistance }\n+44(42-45)% to Fire Resistance', "+#% to Fire Resistance"],
  ])("groups a confirmed fracture once in both presets: %s", (fracture, statRef) => {
    const base = itemText.split('{ Prefix Modifier "Unworldly"')[0];
    const item = parseClipboard(base + "+44% to Cold Resistance\n+20% to Lightning Resistance (crafted)\n--------\n" + fracture)._unsafeUnwrap();
    const opts = { searchStatRange: 10, defaultAllSelected: false, includeSourceModifiers: true };
    for (const stats of [initUiModFilters(item, opts), createExactStatFilters(item, item.statsByType, opts)]) {
      const groups = groupModifierFilters(stats.filter(filter => !filter.hidden || !filter.disabled), item.rarity);
      const rows = groups.find(group => group.label === "Fractured")?.filters;
      expect(rows?.map(filter => filter.statRef)).toEqual([statRef]);
      expect(rows![0].tradeId[0]).toMatch(/^fractured\./);
      expect(stats.filter(filter => filter.statRef === statRef)).toHaveLength(1);
      expect(groups.find(group => group.label === "Crafted")?.filters.map(filter => filter.statRef))
        .toEqual(["+#% to Lightning Resistance"]);
    }
  });

  it("does not infer a fractured group from an item flag", () => {
    const item = { ...parseClipboard(itemText)._unsafeUnwrap(), isFractured: true };
    const opts = { searchStatRange: 10, defaultAllSelected: false, includeSourceModifiers: true };
    for (const stats of [initUiModFilters(item, opts), createExactStatFilters(item, item.statsByType, opts)]) {
      expect(groupModifierFilters(stats, item.rarity).some(group => group.label === "Fractured")).toBe(false);
    }
  });

  it("keeps PoE 1 requirements and unique flavour text out of modifier warnings", () => {
    const ringText = [
      "Item Class: Rings", "Rarity: Unique", "Polaric Devastation", "Opal Ring",
      "--------",
      "Requirements:", "Level: 80",
      "--------",
      "Item Level: 81",
      "--------",
      "21% increased Elemental Damage (implicit)",
      "--------",
      "25% increased Global Critical Strike Chance",
      "--------",
      "Those that escaped the annihilating light",
      "sank eternally into crushing darkness.",
      "--------",
      "Corrupted",
    ].join("\n");

    const ring = parseClipboard(ringText)._unsafeUnwrap();
    expect(ring.info.refName).toBe("Polaric Devastation");
    expect(ring.requires?.level).toBe(80);
    expect(ring.statsByType).toHaveLength(2);
    expect(ring.unknownModifiers).toEqual([]);
    const filters = initUiModFilters(ring, { searchStatRange: 10, defaultAllSelected: false });
    expect(groupModifierFilters(filters, ring.rarity).map(group => group.label))
      .toEqual(["Implicit", "Unique modifiers"]);

    const ringWithUnknownModifier = parseClipboard(
      ringText.replace("25% increased Global Critical Strike Chance", [
        "{ Unique Modifier }",
        "Unrecognized modifier from a future patch",
      ].join("\n")),
    )._unsafeUnwrap();
    expect(ringWithUnknownModifier.unknownModifiers.map((mod) => mod.text))
      .toEqual(["Unrecognized modifier from a future patch"]);
  });

  it("builds linked socket, item level, and influence filters", () => {
    const gear = itemText.replace("Sockets: B ", "Sockets: B-B-B-W-R G") + "\n--------\nShaper Item";
    const item = parseClipboard(gear)._unsafeUnwrap();
    expect(item.gemSockets).toEqual({ number: 6, linked: 5, white: 1 });
    const filters = createFilters(item, options);
    expect(filters.whiteSockets).toEqual({ value: 1, disabled: true });
    expect(filters.itemLevel).toBeDefined();
    filters.itemLevel = { value: item.itemLevel!, disabled: false };
    const request = createTradeRequest(filters, [], item);
    expect(request.query.filters).toMatchObject({
      misc_filters: { filters: { ilvl: { min: 85 } } },
      socket_filters: { filters: { links: { min: 5 } } },
    });
    expect(request.query.filters).not.toHaveProperty("socket_filters.filters.sockets");
    expect(request.query.stats[0].filters.map(({ id }) => id)).toContain("pseudo.pseudo_has_shaper_influence");

    filters.whiteSockets!.disabled = false;
    expect(createTradeRequest(filters, [], item).query.filters)
      .toHaveProperty("socket_filters.filters.sockets.w", 1);
  });

  const mapInfluences = [
    "implicit.stat_1792283443|1", "implicit.stat_1792283443|2",
    "implicit.stat_3624393862|1", "implicit.stat_3624393862|2",
    "implicit.stat_3624393862|3", "implicit.stat_3624393862|4",
    "implicit.stat_2563183002|1", "implicit.stat_2563183002|2",
    "implicit.stat_2563183002|3", "implicit.stat_2563183002|4",
    "implicit.stat_2696470877",
  ];

  function expectMapInfluences(query: ReturnType<typeof createTradeRequest>["query"], present: string[]) {
    const required = query.stats[0].filters.filter(filter => !filter.disabled && mapInfluences.includes(filter.id));
    expect(required.map(filter => filter.id)).toEqual(present);
    expect(query.stats.find(group => group.type === "not")?.filters)
      .toEqual(mapInfluences.filter(id => !present.includes(id)).map(id => ({ id })));
  }

  it("parses map tiers in nameplates and adds PoE 1 map filters", () => {
    const item = parseClipboard("Item Class: Maps\nRarity: Normal\nMap (Tier 16)\n--------\nItem Level: 83")._unsafeUnwrap();
    expect(item.mapTier).toBe(16);
    const request = createTradeRequest(createFilters(item, options), [], item);
    expect(request.query.type).toEqual({ option: "Map", discriminator: "map" });
    expect(request.query.filters.map_filters?.filters).toMatchObject({
      map_tier: { min: 16, max: 16 },
      map_blighted: { option: "false" },
    });
    expect(request.query.filters.misc_filters?.filters.corrupted).toEqual({ option: "false" });
    expectMapInfluences(request.query, []);
  });

  it.each([
    ["Originator only", "Normal", ["Area is Influenced by the Originator's Memories — Unscalable Value"],
      ["implicit.stat_2696470877"]],
    ["Elder and Eradicator", "Rare", [
      "Area is influenced by The Elder — Unscalable Value",
      "Map is occupied by The Eradicator(...) — Unscalable Value",
    ], ["implicit.stat_1792283443|2", "implicit.stat_3624393862|2"]],
  ])("matches exactly the copied map's influences for %s", (_label, rarity, implicits, present) => {
    const item = parseClipboard([
      "Item Class: Maps", "Rarity: " + rarity, "Map (Tier 16)", "--------", "Item Level: 84",
      "--------", "Monster Level: 83", "--------", "{ Implicit Modifier }", ...implicits,
      ...(rarity === "Rare" ? ["--------", "Unidentified"] : []),
      "--------", "Travel to a Map of this tier or lower by using this in a personal Map Device. Maps can only be used once.",
    ].join("\n"))._unsafeUnwrap();
    expect(item.unknownModifiers).toEqual([]);
    const { presets: [preset] } = createPresets(item, { ...options, searchStatRange: 10, defaultAllSelected: false });
    expectMapInfluences(createTradeRequest(preset.filters, preset.stats, item).query, present);
  });

  it("prices a Tier 16 Planar Challenge by its rewards and influence, with optional affixes", () => {
    const item = parseClipboard([
      "Item Class: Maps", "Rarity: Rare", "Planar Challenge", "Map (Tier 16)", "--------",
      "Monster Level: 83", "Atlas Drops: +84% (augmented)", "Item Rarity: +51% (augmented)",
      "Monster Pack Size: +32% (augmented)", "More Maps: +35% (augmented)", "--------",
      "Item Level: 83", "--------", "{ Implicit Modifier }",
      "Area is Influenced by the Originator's Memories", "--------",
      '{ Prefix Modifier "Abundant" (Tier: 1) }', "41% increased number of Rare Monsters",
      '{ Suffix Modifier "of Frenzy" (Tier: 1) }', "Monsters have +1 to Maximum Frenzy Charges",
    ].join("\r\n"))._unsafeUnwrap();
    const { presets: [preset] } = createPresets(item, { ...options, searchStatRange: 10, defaultAllSelected: false });
    expect(item).toMatchObject({ mapTier: 16, areaLevel: 83, itemLevel: 83 });
    expect(item.unknownModifiers).toEqual([]);
    expect(apiToSatisfySearch(item, preset.stats, preset.filters)).toBe("trade");
    expect(exchangeItem(item)).toBeUndefined();
    const groups = groupModifierFilters(preset.stats, item.rarity);
    expect(groups.map(group => group.label)).toEqual(["Map influence", "Prefix", "Suffix"]);
    expect(preset.stats.filter(stat => !stat.disabled).map(stat => stat.tradeId[0])).toEqual(["implicit.stat_2696470877"]);
    const request = () => createTradeRequest(preset.filters, preset.stats, item).query;
    const query = request();
    expect(query.filters.map_filters?.filters).toMatchObject({
      map_tier: { min: 16, max: 16 }, map_bonus: { min: 84 }, map_iir: { min: 51 }, map_packsize: { min: 32 },
    });
    expect(query.filters.map_filters?.filters).not.toHaveProperty("area_level");
    expect(query.stats[0].filters.filter(stat => !stat.disabled)).toEqual([
      expect.objectContaining({ id: "pseudo.pseudo_map_more_map_drops", value: { min: 35 } }),
      expect.objectContaining({ id: "implicit.stat_2696470877" }),
    ]);
    expectMapInfluences(query, ["implicit.stat_2696470877"]);
    preset.filters.mapRewards!.find(reward => reward.key === "MAP_MORE_MAPS")!.disabled = true;
    preset.filters.mapRewards!.find(reward => reward.key === "MAP_ATLAS_DROPS")!.value = 70;
    groups[1].filters[0].disabled = false;
    expect(request().filters.map_filters?.filters.map_bonus).toEqual({ min: 70 });
    expect(request().stats[0].filters.filter(stat => !stat.disabled).map(stat => stat.id))
      .toEqual(["implicit.stat_2696470877", "explicit.stat_3126771445"]);
  });

  it("prices the copied corrupted Empyrean Abyss without selecting its T1 affixes", () => {
    const item = parseClipboard(`Item Class: Maps
Rarity: Rare
Empyrean Abyss
Map (Tier 16)
--------
Atlas Drops: +49% (augmented)
Item Rarity: +29% (augmented)
Monster Pack Size: +19% (augmented)
--------
Item Level: 85
--------
Monster Level: 83
--------
{ Prefix Modifier "Mirrored" (Tier: 1) — Damage, Elemental }
Rare Monsters have Elemental Thorns reflecting 1500 Elemental Damage
{ Prefix Modifier "Multifarious" (Tier: 1) }
Area has increased monster variety — Unscalable Value
{ Prefix Modifier "Fleet" (Tier: 1) — Attack, Caster, Speed }
26(25-30)% increased Monster Movement Speed
40(35-45)% increased Monster Attack Speed
45(35-45)% increased Monster Cast Speed
{ Suffix Modifier "of Carnage" (Tier: 1) }
Monsters Maim on Hit with Attacks
(Maimed enemies have 30% reduced Movement Speed)
--------
Travel to a Map of this tier or lower by using this in a personal Map Device. Maps can only be used once.
--------
Corrupted`)._unsafeUnwrap();
    expect(item).toMatchObject({ mapTier: 16, itemLevel: 85, areaLevel: 83, isCorrupted: true });
    expect(item.unknownModifiers).toEqual([]);
    const { presets: [preset] } = createPresets(item, { ...options, searchStatRange: 10, defaultAllSelected: false });
    const groups = groupModifierFilters(preset.stats, item.rarity);
    expect(groups.map(group => group.label)).toEqual(["Prefix", "Suffix"]);
    expect(new Set(preset.stats.flatMap(stat => stat.sources.map(source => source.modifier.info.name))))
      .toEqual(new Set(["Mirrored", "Multifarious", "Fleet", "of Carnage"]));
    const query = createTradeRequest(preset.filters, preset.stats, item).query;
    expect(query.filters.map_filters?.filters).toMatchObject({
      map_tier: { min: 16, max: 16 }, map_bonus: { min: 49 }, map_iir: { min: 29 }, map_packsize: { min: 19 },
    });
    expect(query.stats[0].filters.filter(stat => !stat.disabled)).toEqual([]);
    expectMapInfluences(query, []);
    expect(query.filters.map_filters?.filters).not.toHaveProperty("area_level");
    expect(query.filters.misc_filters?.filters ?? {}).not.toHaveProperty("ilvl");
    expect(query.filters.misc_filters?.filters.corrupted).toEqual({ option: "true" });
    preset.filters.corrupted!.disabled = true;
    const anyCorruption = createTradeRequest(preset.filters, preset.stats, item).query;
    expect(anyCorruption.filters.misc_filters?.filters.corrupted).toBeUndefined();
    expect(anyCorruption.filters.map_filters?.filters).toEqual(query.filters.map_filters?.filters);
  });

  it("keeps legacy quantity separate from Atlas Drops and preserves individual reward and influence types", () => {
    const item = parseClipboard([
      "Item Class: Maps", "Rarity: Normal", "Map (Tier 16)", "--------", "Item Quantity: +80%",
      "More Currency: +90%", "--------", "More Scarabs: +40%", "More Divination Cards: +30%",
      "--------", "Area is influenced by The Elder", "Map is occupied by The Purifier",
    ].join("\n"))._unsafeUnwrap();
    const { presets: [preset] } = createPresets(item, { ...options, searchStatRange: 10, defaultAllSelected: false });
    const query = createTradeRequest(preset.filters, preset.stats, item).query;
    expect(query.filters.map_filters?.filters.map_iiq).toEqual({ min: 80 });
    expect(query.filters.map_filters?.filters).not.toHaveProperty("map_bonus");
    expect(query.stats[0].filters.filter(stat => !stat.disabled)).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "pseudo.pseudo_map_more_currency_drops", value: { min: 90 } }),
      expect.objectContaining({ id: "pseudo.pseudo_map_more_scarab_drops", value: { min: 40 } }),
      expect.objectContaining({ id: "pseudo.pseudo_map_more_card_drops", value: { min: 30 } }),
      expect.objectContaining({ id: "implicit.stat_1792283443|2" }),
      expect.objectContaining({ id: "implicit.stat_3624393862|4" }),
    ]));
    expectMapInfluences(query, ["implicit.stat_1792283443|2", "implicit.stat_3624393862|4"]);
  });

  it.each([true, false])("keeps a Conqueror citadel's influence in the map search with advanced text %s", (advanced) => {
    const item = parseClipboard([
      "Item Class: Maps", "Rarity: Rare", "Conquered Map", "Map (Tier 16)", "--------",
      "Item Level: 83", "--------", ...(advanced ? ["{ Implicit Modifier }"] : []), "Map contains Baran's Citadel",
      "Item Quantity increases amount of Rewards Baran drops by 20% of its value",
    ].join("\n"))._unsafeUnwrap();
    const { presets: [preset] } = createPresets(item, { ...options, searchStatRange: 10, defaultAllSelected: false });
    expectMapInfluences(createTradeRequest(preset.filters, preset.stats, item).query, ["implicit.stat_2563183002|1"]);
  });

  it("uses the gem level and quality without support sockets", () => {
    const item = parseClipboard("Item Class: Skill Gems\nRarity: Gem\nFireball\n--------\nLevel: 21 (Max)\nQuality: +20%\n--------\nCorrupted")._unsafeUnwrap();
    expect(item.gemLevel).toBe(21);
    const request = createTradeRequest(createFilters(item, options), [], item);
    expect(request.query.filters.misc_filters?.filters).toMatchObject({
      gem_level: { min: 21 }, quality: { min: 20 }, corrupted: { option: "true" },
    });
  });

  const chronicle = `Item Class: Misc Map Items
Rarity: Currency
Chronicle of Atzoatl
--------
Area Level: 83
--------
Open Rooms:
Halls
Corruption Chamber (Tier 1)
Hall of Legends (Tier 3)
Chamber of Iron (Tier 3)
Hybridisation Chamber (Tier 3)
Gemcutter's Workshop (Tier 1)
Shrine of Empowerment (Tier 1)
Chasm
Atlas of Worlds (Tier 3)
Vault (Tier 1)
Obstructed Rooms:
Tombs
Apex of Atzoatl
--------
"The Architects intended to research supposed 'Obelisks Beyond Time,' but the Vaal fell before the first obtained monolith was so much as measured." - Icius Perandus, Antiquities Collection, Crystal Shard
--------
Right click this item to view the Temple of Atzoatl.
Can be used in a personal Map Device to open portals to the Temple of Atzoatl in the present day.
--------
Note: ~b/o 19 chaos`;

  it("selects the preferred rooms present on the copied Chronicle and searches for Open Room", () => {
    const item = parseClipboard(chronicle)._unsafeUnwrap();
    const { presets: [preset] } = createPresets(item, { ...options, searchStatRange: 10, defaultAllSelected: false });
    const openRooms = () => createTradeRequest(preset.filters, preset.stats, item).query.stats[0].filters
      .filter(filter => !filter.disabled).map(({ id, value }) => ({ id, value }));

    expect(item.areaLevel).toBe(83);
    expect(item.statsByType.find(calc => calc.stat.ref === "Has Room: Apex of Atzoatl")?.sources[0].contributes?.option).toBe(2);
    expect(apiToSatisfySearch(item, preset.stats, preset.filters)).toBe("trade");
    expect(openRooms()).toEqual([
      { id: "pseudo.pseudo_temple_cartography_room_3", value: { option: 1 } },
      { id: "pseudo.pseudo_temple_apex", value: { option: 1 } },
    ]);
    const apex = preset.stats.find(filter => filter.statRef === "Has Room: Apex of Atzoatl")!;
    expect(modifierComparison(apex, item)).toEqual({ label: "Apex of Atzoatl", onItem: "Obstructed", search: "Open room" });
    const tombs = preset.stats.find(filter => filter.statRef === "Has Room: Tombs")!;
    expect(tombs.disabled).toBe(true);
    tombs.disabled = false;
    expect(openRooms()).toContainEqual({ id: "pseudo.pseudo_temple_tombs", value: { option: 1 } });
  });

  it("preselects both tier-three upgrade rooms when they are present", () => {
    const item = parseClipboard(chronicle
      .replace("Corruption Chamber (Tier 1)", "Locus of Corruption (Tier 3)")
      .replace("Gemcutter's Workshop (Tier 1)", "Doryani's Institute (Tier 3)"))._unsafeUnwrap();
    const { presets: [preset] } = createPresets(item, { ...options, searchStatRange: 10, defaultAllSelected: false });
    const enabled = preset.stats.filter(filter => !filter.disabled);
    expect(enabled.map(filter => filter.tradeId[0])).toEqual([
      "pseudo.pseudo_temple_corruption_room_3",
      "pseudo.pseudo_temple_gem_room_3",
      "pseudo.pseudo_temple_cartography_room_3",
      "pseudo.pseudo_temple_apex",
    ]);
    expect(enabled.map(filter => filter.option?.value)).toEqual([1, 1, 1, 1]);
  });

  it("selects bulk exchange for PoE 1 currency", () => {
    const item = parseClipboard("Item Class: Stackable Currency\nRarity: Currency\nOrb of Fusing\n--------\nStack Size: 15/20")._unsafeUnwrap();
    expect(item.stackSize?.value).toBe(15);
    expect(apiToSatisfySearch(item, [], createFilters(item, options))).toBe("bulk");
    expect(TRADE_TAG_TO_REF.get("fusing")).toBe("Orb of Fusing");
  });

  it("sends searches to the correct API and isolates same-league results", async () => {
    const item = parseClipboard(itemText)._unsafeUnwrap();
    const body = createTradeRequest(createFilters(item, options), [], item);
    const proxy = vi.mocked(Host.proxy);
    const wait = vi.spyOn(RateLimiter, "waitMulti").mockResolvedValue();
    proxy.mockResolvedValueOnce(new Response(JSON.stringify({ id: "poe1", result: [], total: 0 })));
    proxy.mockResolvedValueOnce(new Response(JSON.stringify({ id: "poe2", result: [], total: 0 })));
    expect((await requestTradeResultList(body, "Hardcore Example")).id).toBe("poe1");
    AppConfig().game = "poe2";
    try {
      expect((await requestTradeResultList(body, "Hardcore Example")).id).toBe("poe2");
      expect(proxy).toHaveBeenCalledWith("www.pathofexile.com/api/trade/search/Hardcore%20Example", expect.anything());
      expect(proxy).toHaveBeenCalledWith("www.pathofexile.com/api/trade2/search/Hardcore%20Example", expect.anything());
    } finally {
      AppConfig().game = "poe1";
      wait.mockRestore();
    }
  });

  it("restores game-specific data and league preferences", async () => {
    const proxy = vi.mocked(Host.proxy);
    const respond = (id: string) => new Response(JSON.stringify({ result: [{ id, text: id }] }));
    proxy.mockImplementation(async (url) => {
      if (String(url).endsWith("trade/data/leagues")) return respond("PoE 1 League");
      if (String(url).endsWith("trade2/data/leagues")) return respond("PoE 2 League");
      return new Response(JSON.stringify({ result: [] }));
    });
    AppConfig().leagueId = "PoE 1 League";
    AppConfig().leagueByGame = { poe2: "PoE 2 League" };
    try {
      expect(await selectGame("poe2")).toBe(true);
      expect(AppConfig().leagueId).toBe("PoE 2 League");
      expect(ITEM_BY_REF("ITEM", "Orb of Fusing")).toBeUndefined();
      expect(await selectGame("poe1")).toBe(true);
      expect(AppConfig().leagueId).toBe("PoE 1 League");
      expect(ITEM_BY_REF("ITEM", "Orb of Fusing")?.[0].tradeTag).toBe("fusing");
      expect(await switchGameData("poe1", "de")).toBe(true);
      expect(parseClipboard(itemText).isOk()).toBe(true);
    } finally {
      proxy.mockRestore();
    }
  });

  it("isolates original artwork and legacy icon caches across games", async () => {
    const poe1Icon = ITEM_BY_REF("ITEM", "Chaos Orb")![0].icon!;
    expect(currencyIcon("c")).toBe("/images/poe1/chaos.png");
    expect(legacyItemIcon(poe1Icon, "poe1")).toBe(poe1Icon);
    expect(legacyItemIcon(poe1Icon, "poe2")).toBeUndefined();
    expect(itemIconKey("poe1", "ITEM", "Chaos Orb")).not.toBe(itemIconKey("poe2", "ITEM", "Chaos Orb"));
    expect(itemIconKey("poe1", "ITEM", "Fireball")).not.toBe(itemIconKey("poe1", "GEM", "Fireball"));
    try {
      await switchGameData("poe2", "en");
      AppConfig().game = "poe2";
      const poe2Icon = ITEM_BY_REF("ITEM", "Chaos Orb")![0].icon!;
      expect(poe2Icon).not.toBe(poe1Icon);
      expect(currencyIcon("chaos")).toBe("/images/poe2/chaos.png");
      expect(legacyItemIcon(poe2Icon, "poe2")).toBe(poe2Icon);
      expect(legacyItemIcon(poe2Icon, "poe1")).toBeUndefined();
    } finally {
      await switchGameData("poe1", "en");
      AppConfig().game = "poe1";
    }
  });

  it("keeps relaxed trade matches from supplying artwork for a different item", () => {
    const listing = { frameType: 3, baseType: "Opal Ring", name: "Polaric Devastation", icon: "/polaric.png" };
    expect(matchingTradeIcon(listing, "UNIQUE", ["Polaric Devastation"])).toBe(listing.icon);
    expect(matchingTradeIcon(listing, "UNIQUE", ["Circle of Fear"])).toBeUndefined();
    expect(matchingTradeIcon(listing, "ITEM", ["Opal Ring"])).toBeUndefined();
    expect(matchingTradeIcon({ ...listing, frameType: 2 }, "ITEM", ["Opal Ring"])).toBe(listing.icon);
  });

  it("loads localized PoE 1 names and properties", async () => {
    expect(await switchGameData("poe1", "ru")).toBe(true);
    try {
      const item = parseClipboard("Класс предмета: Камни умений\nРедкость: Камень\nОгненный шар\n--------\nУровень: 20")._unsafeUnwrap();
      expect(item.info.refName).toBe("Fireball");
      expect(item.gemLevel).toBe(20);
    } finally {
      await switchGameData("poe1", "en");
    }
  });

  it("uses raw chaos values for PoE1 estimates, ranges, and seller equivalents", async () => {
    const chaos = "Metadata/Items/Currency/CurrencyRerollRare";
    const divine = "Metadata/Items/Currency/CurrencyModValues";
    const exalted = "Metadata/Items/Currency/CurrencyAddModToRare";
    const proxy = vi.mocked(Host.proxy);
    proxy.mockImplementation(async (url) => {
      if (String(url).endsWith("/data/leagues")) {
        return new Response(JSON.stringify({ result: [{ id: "Standard", text: "Standard" }] }));
      }
      if (String(url).startsWith("web.poecdn.com/")) return Response.json({ markets: [
        { league: "Standard", market_pair: [chaos, divine], volume_traded: { [chaos]: 1500, [divine]: 10 } },
        { league: "Standard", market_pair: [chaos, exalted], volume_traded: { [chaos]: 120, [exalted]: 10 } },
      ] });
      return Response.json({ lines: [] });
    });
    try {
      await useLeagues().load();
      const prices = usePoeninja();
      await prices.forceLoad();
      expect(prices.xchgRateCurrency.value?.id).toBe("chaos");
      expect(prices.findPriceByQuery({ ns: "ITEM", name: "Divine Orb" })?.primaryValue).toBe(150);
      const display = (value: number | [number, number]) => prices.displayPrice(prices.autoCurrency(value));
      expect(display(149.99).primary.currency).toBe("chaos");
      expect(display(149.99).chaosEquivalent).toBeUndefined();
      expect(display(150).primary).toEqual({ min: 1, max: 1, currency: "div" });
      expect(display(370).primary.min).toBeCloseTo(2.4667);
      expect(display(370).chaosEquivalent?.min).toBe(370);
      expect(display([120, 180]).primary.currency).toBe("chaos");
      expect(display([150, 300]).primary).toEqual({ min: 1, max: 2, currency: "div" });
      expect(prices.autoCurrency([0.4, 370])).toEqual({ min: 0.4, max: 370, currency: "chaos" });
      expect(prices.cachedCurrencyByQuery({ ns: "ITEM", name: "Divine Orb" }, 3))
        .toEqual({ min: 450, max: 450, currency: "chaos" });
    } finally {
      proxy.mockRestore();
    }
  });

  it("uses PoE1 Exchange pairs and keeps stash pricing for gem variants", async () => {
    const league = "Hardcore Example";
    const chaos = "Metadata/Items/Currency/CurrencyRerollRare";
    const divine = "Metadata/Items/Currency/CurrencyModValues";
    const hunter = "Metadata/Items/AtlasExiles/AddModToRareHunter";
    const ducat = "Metadata/Items/Deepwater/DeepwaterAbyssCurrency";
    const doctor = "Metadata/Items/DivinationCards/DivinationCardTheDoctor";
    const proxy = vi.mocked(Host.proxy);
    proxy.mockImplementation(async (url) => {
      const request = new URL("https://" + url);
      if (request.hostname === "web.poecdn.com") return Response.json({ markets: [
        { league, market_pair: [chaos, divine], volume_traded: { [chaos]: 1500, [divine]: 10 } },
        { league, market_pair: [hunter, chaos], volume_traded: { [hunter]: 12, [chaos]: 3600 } },
        { league, market_pair: [hunter, divine], volume_traded: { [hunter]: 100, [divine]: 100 } },
        { league, market_pair: [ducat, divine], volume_traded: { [ducat]: 200, [divine]: 10 } },
        { league, market_pair: [doctor, divine], volume_traded: { [doctor]: 6, [divine]: 18 } },
      ] });
      expect(request.searchParams.get("league")).toBe(league);
      expect(request.pathname).toContain("/stash/");
      const category = request.searchParams.get("type");
      const lines = category === "Currency"
        ? [{ currencyTypeName: "Divine Orb", chaosEquivalent: 100, detailsId: "divine-orb" }]
        : category === "SkillGem"
          ? [{ name: "Fireball", gemLevel: 21, gemQuality: 20, corrupted: true, chaosValue: 75, detailsId: "fireball-21-20c" }]
          : [];
      return Response.json({ lines });
    });
    try {
      const { prices } = await loadPoe1Prices(league, new AbortController().signal);
      expect(prices.get(poe1PriceKey({ ns: "ITEM", name: "Hunter's Exalted Orb" }))).toMatchObject({ chaos: 300, cx: true });
      expect(prices.get(poe1PriceKey({ ns: "ITEM", name: "Merrick's Ducat" }))).toMatchObject({ chaos: 7.5, cx: true });
      expect(prices.get(poe1PriceKey({ ns: "DIVINATION_CARD", name: "The Doctor" }))).toMatchObject({ chaos: 450, cx: true });
      expect(prices.get(poe1PriceKey({ ns: "ITEM", name: "Divine Orb" }))).toMatchObject({ chaos: 150, cx: true });
      expect(prices.get(poe1PriceKey({ ns: "GEM", name: "Fireball", variant: "21/20c" }))).toMatchObject({
        chaos: 75,
        url: "https://poe.ninja/poe1/economy/examplehc/skill-gems/fireball-21-20c",
      });
    } finally {
      proxy.mockRestore();
    }
  });

  it("prices Originator's Exalted Orb only from Exchange data in the selected league", async () => {
    const name = "Originator's Exalted Orb";
    const orb = "Metadata/Items/Currency/CurrencyAddModToRareOriginator";
    const chaos = "Metadata/Items/Currency/CurrencyRerollRare";
    const key = poe1PriceKey({ ns: "ITEM", name });
    const now = vi.spyOn(Date, "now").mockReturnValue(Date.UTC(2026, 10, 23, 22, 12));
    const previousHour = Date.UTC(2026, 10, 23, 20) / 1000;
    let officialAvailable = true;
    const proxy = vi.mocked(Host.proxy);
    proxy.mockImplementation(async endpoint => {
      const request = new URL("https://" + endpoint);
      if (request.hostname === "web.poecdn.com") {
        return Response.json({ markets: [
          { league: "Standard", market_pair: [orb, chaos], volume_traded: { [orb]: 10, [chaos]: 300 } },
          { league: "Covens", market_pair: [orb, chaos], volume_traded: {
            [orb]: 10, [chaos]: officialAvailable && request.pathname.endsWith("/" + previousHour) ? 197 : 0,
          } },
        ] });
      }
      const lines = request.pathname.includes("/stash/") && request.searchParams.get("type") === "Currency"
        ? [{ currencyTypeName: name, chaosEquivalent: 3, detailsId: "originators-exalted-orb" }]
        : [];
      return Response.json({ lines });
    });
    try {
      const signal = new AbortController().signal;
      const { prices } = await loadPoe1Prices("Covens", signal);
      expect(prices.get(key)).toMatchObject({
        chaos: 19.7, cx: true, exchangeHour: previousHour,
        url: "https://web.poecdn.com/api/currency-exchange/" + previousHour,
      });
      officialAvailable = false;
      expect((await loadPoe1Prices("Covens", signal)).prices.has(key)).toBe(false);
    } finally {
      proxy.mockRestore();
      now.mockRestore();
    }
  });
});
