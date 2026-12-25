import { beforeAll, expect, it } from "vitest";
import { CLIENT_STRINGS, init, ITEM_BY_REF, ITEMS_ITERATOR, loadUltraLateItems, switchGameData } from "@/assets/data";
import { ItemCategory, parseClipboard } from "@/parser";
import { createPresets } from "@/web/price-check/filters/create-presets";
import { handleApplyItemEdits } from "@/web/price-check/filters/fill-augments";
import { apiToSatisfySearch } from "@/web/price-check/trade/common";
import { createTradeRequest } from "@/web/price-check/trade/pathofexile-trade";
import { createTestCreateOptions } from "@specs/helper";
import { setupTests } from "@specs/vitest.setup";

beforeAll(async () => {
  setupTests({ game: "poe2" });
  await init("en", "poe2");
  loadUltraLateItems(() => true);
});

function check(header: string, details = "Item Level: 82") {
  const item = parseClipboard("Item Class: Equipment\nRarity: " + header + "\n--------\n" + details)._unsafeUnwrap();
  const { presets, active } = createPresets(item, {
    ...createTestCreateOptions(), league: "Conquerors of Wraeclast", includeSourceModifiers: true,
  });
  const preset = presets.find(preset => preset.id === active)!;
  const query = createTradeRequest(preset.filters, preset.stats, item).query;
  return { item, preset, query };
}

it("preserves every indexed unique and exact base through clipboard and listing searches", () => {
  const failures = [];
  for (const row of ITEMS_ITERATOR('"namespace"')) {
    if (!row.unique) continue;
    const { item, query } = check(["Unique", row.name, row.unique.base].join("\n"));
    const type = typeof query.type === "string" ? query.type : query.type?.option;
    const name = typeof query.name === "string" ? query.name : query.name?.option;
    if (name !== row.refName || type !== row.unique.base || item.info.tradeDisc !== row.tradeDisc || !item.category) {
      failures.push([row.refName, row.unique.base]);
    }
  }
  expect(failures).toEqual([]);
});

it.each([
  ["Defiant Tower Shield", ItemCategory.TowerShield, "armour.towershield"],
  ["Deified Crest Shield", ItemCategory.CrestShield, "armour.crestshield"],
  ["Aureate Targe", ItemCategory.Targe, "armour.targe"],
] as const)("filters %s by the new shield class and total sockets", (base, category, id) => {
  const { item, query } = check("Rare\nDoom Guard\n" + base, "Chance to Block: 25%\nArmour: 150\n--------\nSockets: S S\n--------\nItem Level: 82");
  expect(item.category).toBe(category);
  expect(query.filters.type_filters?.filters.category?.option).toBe(id);
  expect(query.filters.equipment_filters?.filters.total_augment_sockets?.min).toBe(2);
  expect(ITEM_BY_REF("ITEM", "Iron Rune")![0].augment?.some(effect => effect.categories.includes(category))).toBe(true);
});

it("keeps distinct runeforged defence values and magic base searches", () => {
  const { item, query } = check("Magic\nRuneforged Exquisite Vest of the Bear");
  expect(query.type).toBe("Runeforged Exquisite Vest");
  expect(item.info.armour?.ev).toEqual([340, 340]);
  expect(ITEM_BY_REF("ITEM", "Exquisite Vest")![0].armour?.ev).toEqual([425, 425]);
});

it.each(["Toxic Residue", "Scattered Fragments", "Blade of Night", "Fire Trap", "Cyclone"])(
  "keeps %s in the gem namespace and searches at the copied level", name => {
    const { item, query } = check("Gem\n" + name, "Level: 19\nQuality: +20%");
    expect(item.info.namespace).toBe("GEM");
    expect(query.type).toBe(name);
    expect(query.filters.misc_filters?.filters.gem_level?.min).toBe(19);
  },
);

it.each([
  ["Bloodvial of Eldra", "bloodvial-of-eldra"], ["Mark of Silas", "mark-of-silas"],
  ["Bat Idol", "bat-idol"], ["Bloodbound Essence", "bloodbound-essence"],
  ["Essence of the Sanguar", "essence-of-the-sanguar"], ["Rune of Liberation", "rune-of-acrobatics"],
])("uses the official bulk ID and stack for %s", (name, tag) => {
  const { item, preset } = check("Currency\n" + name, "Stack Size: 2/10");
  expect(item.info.tradeTag).toBe(tag);
  expect(item.stackSize?.value).toBe(2);
  expect(apiToSatisfySearch(item, preset.stats, preset.filters)).toBe("bulk");
});

it("does not double the effect of a limited rune in a two-socket trap", () => {
  const { item, preset } = check("Rare\nDoom Snare\nBasket Trap", "Sockets: S S\n--------\nItem Level: 82");
  handleApplyItemEdits(preset.stats, item, [], "Ancient Rune of Mechanism");
  const added = preset.stats.find(s => s.tradeId.includes("rune.stat_138409382"));
  expect(added?.roll?.value).toBe(15);
});

it("recognizes multiline stats on normal copy without consuming another modifier", () => {
  const { item } = check("Rare\nDoom Circle\nEnriched Crimson Amulet",
    "Item Level: 82\n--------\nLose 20% of current Runic Ward when Effect ends to gain\n30% of that amount as Guard for 4 seconds\n+35 to maximum Life");
  expect(item.unknownModifiers).toEqual([]);
  expect(item.statsByType).toHaveLength(2);
  expect(item.statsByType[0].stat.trade.ids.explicit).toContain("explicit.stat_555644318");
});

it("resolves localized unique names on their translated bases in every supported language", async () => {
  const failures: string[] = [];
  for (const lang of ["de", "es", "fr", "ru", "pt", "ja", "ko", "cmn-Hant", "en"]) {
    await switchGameData("poe2", lang);
    const { ITEM_CLASS, RARITY, RARITY_UNIQUE } = CLIENT_STRINGS;
    for (const row of ITEMS_ITERATOR('"namespace"')) {
      if (!row.unique) continue;
      const base = ITEM_BY_REF("ITEM", row.unique.base)![0].name;
      const text = [ITEM_CLASS + "Equipment", RARITY + RARITY_UNIQUE, row.name, base].join("\n");
      const item = parseClipboard(text).unwrapOr(null);
      const matches = item?.uniqueBaseChoices ?? (item ? [item.info] : []);
      if (!matches.some(match => match.refName === row.refName && match.unique?.base === row.unique?.base)) {
        failures.push([lang, row.refName, row.unique.base, item?.info.unique?.base].join(" / "));
      }
    }
  }
  expect(failures).toEqual([]);
});
