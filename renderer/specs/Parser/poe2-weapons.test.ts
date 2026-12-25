import { beforeAll, describe, expect, it } from "vitest";
import { init, ITEM_BY_REF } from "@/assets/data";
import { ItemCategory, parseClipboard } from "@/parser";
import { ItemEditorType } from "@/parser/meta";
import { createPresets } from "@/web/price-check/filters/create-presets";
import { selectAugmentEffectByItemCategory } from "@/web/price-check/filters/fill-augments";
import { getItemEditorType } from "@/web/price-check/filters/util";
import { createTradeRequest } from "@/web/price-check/trade/pathofexile-trade";
import { setupTests } from "@specs/vitest.setup";

function priceCheck(clipboard: string) {
  const item = parseClipboard(clipboard)._unsafeUnwrap();
  const { presets, active } = createPresets(item, {
    league: "Conquerors of Wraeclast", currency: undefined, listingType: undefined,
    collapseListings: "app", activateStockFilter: true, autoFillEmptyAugmentSockets: false,
    useEn: true, searchStatRange: 25, defaultAllSelected: false, includeSourceModifiers: true,
  });
  const preset = presets.find(preset => preset.id === active)!;
  const query = () => createTradeRequest(preset.filters, preset.stats, item).query;
  return { item, preset, query };
}

describe("PoE2 full release equipment", () => {
  beforeAll(async () => {
    setupTests({ game: "poe2" });
    await init("en", "poe2");
  });

  it.each([
    ["One Hand Swords", "Sickle Sword", ItemCategory.OneHandedSword, "weapon.onesword", 1],
    ["Two Hand Swords", "Corroded Longsword", ItemCategory.TwoHandedSword, "weapon.twosword", 2],
    ["Daggers", "Glass Shank", ItemCategory.Dagger, "weapon.dagger", 1],
    ["Traps", "Basket Trap", ItemCategory.Trap, "weapon.trap", 2],
  ] as const)("prices %s by physical DPS or exact base and offers martial augments", (group, base, category, id, sockets) => {
    const { item, preset, query } = priceCheck(`Item Class: ${group}
Rarity: Rare
Doom Fang
${base}
--------
Quality: +20% (augmented)
Physical Damage: 100-200 (augmented)
Critical Hit Chance: 7.00%
Attacks per Second: 1.60
--------
Sockets: ${sockets === 2 ? "S S" : "S"}
--------
Item Level: 82`);
    expect(item.category).toBe(category);
    expect(item.augmentSockets).toEqual({ current: sockets, normal: sockets, empty: sockets });
    expect(getItemEditorType(item)).toBe(ItemEditorType.Augment);
    const rune = ITEM_BY_REF("ITEM", "Iron Rune")![0];
    expect(selectAugmentEffectByItemCategory(category, rune.augment)?.string).toBe("#% increased Physical Damage");
    expect(preset.stats.find(s => s.tradeId[0] === "item.physical_dps")).toMatchObject({
      disabled: false, roll: { value: 240 },
    });
    expect(query().filters.type_filters?.filters.category?.option).toBe(id);
    expect(query().filters.equipment_filters?.filters.pdps?.min).toBeGreaterThan(0);
    preset.filters.searchRelaxed!.disabled = true;
    expect(query().type).toBe(base);
  });

  it("keeps innate elemental damage alongside added damage without double counting", () => {
    const { item, preset } = priceCheck(`Item Class: Daggers
Rarity: Rare
Tempest Fang
Storm Dagger
--------
Physical Damage: 11-60
Elemental Damage: 6-10 (cold), 5-25 (lightning)
Critical Hit Chance: 10.00%
Attacks per Second: 2.00
--------
Item Level: 80
--------
Adds 6 to 10 Cold Damage`);
    expect(item).toMatchObject({ weaponCOLD: 8, weaponLIGHTNING: 15, weaponELEMENTAL: 23 });
    const dps = preset.stats.find(s => s.tradeId[0] === "item.elemental_dps")!;
    expect(dps.additionalInfo?.elementalInfo).toMatchObject({
      "item.has_elemental_affix": { value: 46 },
      "item.has_elemental_cold_affix": { value: 16 },
      "item.has_elemental_lightning_affix": { value: 30 },
    });
  });

  it("skips the built-in trap attack while preserving a searchable granted skill", () => {
    const { item, preset } = priceCheck(`Item Class: Traps
Rarity: Rare
Storm Bite
Voltaic Trap
--------
Physical Damage: 25-75
Lightning Damage: 8-26 (lightning)
Critical Hit Chance: 10.00%
Attacks per Second: 1.60
--------
Item Level: 82
--------
Grants Skill: Shrapnel Trap
Grants Skill: Level 19 Conduit`);
    expect(item.unknownModifiers).toEqual([]);
    expect(item.weaponLIGHTNING).toBe(17);
    expect(preset.stats.find(s => s.tradeId.includes("skill.trap_lightning_beam"))?.roll?.value).toBe(19);
  });

  it("keeps charms on their exact base by default and limits broader searches to charms", () => {
    const { item, preset, query } = priceCheck("Item Class: Charms\nRarity: Magic\nAmethyst Charm of the Bear\n--------\nItem Level: 80");
    expect(item.category).toBe(ItemCategory.Charm);
    expect(query().type).toBe("Amethyst Charm");
    preset.filters.searchRelaxed!.disabled = false;
    expect(query().filters.type_filters?.filters.category?.option).toBe("flask.charm");
  });
});
