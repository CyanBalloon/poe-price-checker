import { beforeAll, describe, expect, it } from "vitest";
import { init, switchGameData } from "@/assets/data";
import { ItemCategory, parseClipboard } from "@/parser";
import { ModifierType } from "@/parser/modifiers";
import { tryParseTranslation } from "@/parser/stat-translations";
import { createPresets } from "@/web/price-check/filters/create-presets";
import { createTradeRequest } from "@/web/price-check/trade/pathofexile-trade";
import { createTestCreateOptions } from "@specs/helper";
import { setupTests } from "@specs/vitest.setup";

function parsedStat(string: string, type: ModifierType) {
  return tryParseTranslation({ string, unscalable: false }, type, undefined);
}

function checkItem(itemClass: string, base: string, mods: string) {
  const item = parseClipboard(`Item Class: ${itemClass}
Rarity: Rare
Storm Call
${base}
--------
Item Level: 82
--------
${mods}`)._unsafeUnwrap();
  expect(item.unknownModifiers).toEqual([]);
  const { presets, active } = createPresets(item, {
    ...createTestCreateOptions(), defaultAllSelected: true, includeSourceModifiers: true,
  });
  const preset = presets.find(p => p.id === active)!;
  const query = createTradeRequest(preset.filters, preset.stats, item).query;
  return { item, preset, ids: query.stats.flatMap(group => group.filters.map(f => f.id)) };
}

describe("PoE2 full release trade modifiers", () => {
  beforeAll(async () => {
    setupTests();
    await init("en", "poe2");
  });

  it.each([
    [ModifierType.Explicit, "21% increased Damage with Swords", "explicit.stat_83050999", 21],
    [ModifierType.Fractured, "14% increased Damage with Daggers", "fractured.stat_3586984690", 14],
    [ModifierType.Desecrated, "+3 to Level of all Trap Skills", "desecrated.stat_239953100", 3],
    [ModifierType.Skill, "Grants Skill: Level 16 Conduit", "skill.trap_lightning_beam", 16],
    [ModifierType.Augment, "20% reduced Movement Speed Penalty while Readied", "rune.stat_227374493", -20],
    [ModifierType.Augment, "+0.3 metres to Dodge Roll distance", "rune.stat_258119672", 0.3],
    [ModifierType.Augment, "Intimidate Enemies on Block for 4 seconds", "rune.stat_3703496511", 4],
    [ModifierType.Augment, "Traps have 8% Surpassing Chance to Rearm", "rune.stat_138409382", 8],
    [ModifierType.Implicit, "Ready Stance has 15% less Movement Speed Penalty", "implicit.stat_3596849253", -15],
    [ModifierType.Explicit, "Flasks gain 0.61(0.56-0.62) charges per Second", "explicit.stat_731781020", 0.61],
  ] as const)("indexes %s — %s", (type, text, id, value) => {
    const stat = parsedStat(text, type);
    expect(stat?.stat.trade.ids[type]).toContain(id);
    expect(stat?.roll?.value).toBe(value);
  });

  it("retains every roll on multiline Runic Ward modifiers", () => {
    const stat = parsedStat("Lose 20% of current Runic Ward when Effect ends to gain\n30% of that amount as Guard for 4 seconds", ModifierType.Explicit);
    expect(stat?.stat.trade.ids.explicit).toEqual(["explicit.stat_555644318"]);
    expect(stat?.roll?.values).toEqual([20, 30, 4]);
  });

  it("submits new passive allocations and Bloodmarks exactly once", () => {
    const { ids, preset } = checkItem("Amulets", "Gold Amulet", "Allocates Spirit of Daresso (enchant)\n--------\nBloodmarked by Sevira");
    expect(ids).toContain("enchant.stat_2954116742|46565");
    expect(ids).toContain("explicit.forgemarked|14");
    expect(ids.some(id => id.split("|").length > 2)).toBe(false);
    expect(preset.stats.find(s => s.option?.value === 46565)?.oils).toEqual([
      "Concentrated Liquid Suffering", "Liquid Envy", "Concentrated Liquid Isolation",
    ]);
  });

  it("includes Potent Liquid recipes for new amulet allocations", () => {
    const { preset } = checkItem("Amulets", "Gold Amulet", "Allocates Unfettered (enchant)");
    expect(preset.stats.find(s => s.option?.value === 10169)?.oils).toEqual([
      "Potent Liquid Contempt", "Liquid Envy", "Liquid Despair",
    ]);
  });

  it("searches both matching passive hashes when the clipboard name is ambiguous", () => {
    const { ids, preset } = checkItem("Amulets", "Gold Amulet", "Allocates Strike True (enchant)");
    expect(ids).toContain("enchant.stat_2954116742|45177");
    expect(ids).toContain("enchant.stat_2954116742|19183");
    expect(preset.stats.find(s => s.text === "Allocates Strike True")?.oils).toBeUndefined();
  });

  it("keeps distinct skill options separate from each other and from their numeric rolls", () => {
    const { ids, preset } = checkItem("Jewels", "Ruby", "+1 to Level of all Cast on Critical Skills\n+2 to Level of all Blade Conduit Skills");
    expect(ids).toContain("explicit.stat_448592698|1");
    expect(ids).toContain("explicit.stat_448592698|265");
    expect(preset.stats.find(stat => stat.option?.value === 1)?.roll?.value).toBe(1);
    expect(preset.stats.find(stat => stat.option?.value === 265)?.roll?.value).toBe(2);
  });

  it.each([
    ["Rings", "Iron Ring", ItemCategory.Ring, "Greater Forgemark", 8],
    ["Boots", "Iron Greaves", ItemCategory.Boots, "Greater Forgemark", 5],
    ["Staves", "Ashen Staff", ItemCategory.Staff, "Perfect Forgemark", 3],
    ["Jewels", "Ruby", ItemCategory.Jewel, "Forgemark", 10],
  ] as const)("selects only the Forgemark applicable to %s", (itemClass, base, category, text, id) => {
    const result = checkItem(itemClass, base, text);
    expect(result.item.category).toBe(category);
    expect(result.ids.filter(key => key.includes("forgemarked"))).toEqual(["explicit.forgemarked|" + id]);
  });

  it("uses the same Bloodmark ID across localized clipboards", async () => {
    for (const [language, text] of Object.entries({
      en: "Bloodmarked by Komaki", ru: "Кровавая метка Комаки", es: "Marcado por la sangre de Komaki",
      "cmn-Hant": "科馬凱的鮮血標記", ja: "コマキのブラッドマーク", ko: "코마키의 피의 징표",
      pt: "Marcado de Sangue por Komaki", de: "Blutspur von Komaki", fr: "Marquée de sang par Komaki",
    })) {
      await switchGameData("poe2", language);
      const stat = parsedStat(text, ModifierType.Explicit);
      expect(stat?.stat.ref, language).toBe("Bloodmarked by Komaki");
      expect(stat?.stat.trade.ids.explicit, language).toEqual(["explicit.forgemarked|11"]);
    }
    await switchGameData("poe2", "en");
  });
});
