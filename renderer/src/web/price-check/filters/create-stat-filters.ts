import {
  ParsedItem,
  ItemRarity,
  ItemCategory,
  itemIsModifiable,
} from "@/parser";
import { ACCESSORY, WEAPON, ARMOUR } from "@/parser/meta";
import { isTimelessSeedId } from "@/parser/timeless-jewel";
import {
  ModifierType,
  StatCalculated,
  StatRoll,
  type StatSource,
  statSourcesTotal,
  translateStatWithRoll,
} from "@/parser/modifiers";
import { percentRoll, percentRollDelta, roundRoll } from "./util";
import {
  FilterTag,
  ItemHasEmptyModifier,
  StatFilter,
  StatFilterRoll,
} from "./interfaces";
import { filterPseudo } from "./pseudo";
import { applyRules as applyAtzoatlRules } from "./pseudo/atzoatl-rules";
import { applyRules as applyMirroredTabletRules } from "./pseudo/reflection-rules";
import { applyRules as applyMissingFracturedRules } from "./pseudo/missing-fractured-rules";
import { filterItemProp, filterBasePercentile } from "./pseudo/item-property";
import { decodeOils, applyAnointmentRules } from "./pseudo/anointments";
import { StatBetter, CLIENT_STRINGS } from "@/assets/data";
import { explicitModifierCount, maxUsefulItemLevel } from "./common";
import { getMaxSockets } from "@/parser/Parser";

export interface FiltersCreationContext {
  readonly item: ParsedItem;
  readonly searchInRange: number;
  filters: StatFilter[];
  statsByType: StatCalculated[];
}

export function createExactStatFilters(
  item: ParsedItem,
  statsByType: StatCalculated[],
  opts: { searchStatRange: number; defaultAllSelected: boolean; includeSourceModifiers?: boolean },
): StatFilter[] {
  performance.mark("create-exact-filters-start");
  if (item.mapBlighted || item.category === ItemCategory.Invitation) return [];
  if (
    item.isUnidentified &&
    item.rarity === ItemRarity.Unique &&
    !item.isSynthesised
  )
    return [];

  const keepByType = [
    ModifierType.Pseudo,
    ModifierType.Fractured,
    ModifierType.Desecrated,
    ModifierType.Enchant,
    ModifierType.Necropolis,
    ModifierType.Sanctum,
    ModifierType.Skill,
    ModifierType.Imbued,
    ModifierType.Scourge,
  ];

  if (
    !item.influences.length &&
    !item.isFractured &&
    item.category !== ItemCategory.Tincture
  ) {
    keepByType.push(ModifierType.Implicit);
  }

  if (
    (item.rarity === ItemRarity.Magic ||
      (item.rarity === ItemRarity.Rare &&
        explicitModifierCount(item).total < 5)) &&
    item.category !== ItemCategory.ClusterJewel &&
    item.category !== ItemCategory.Map &&
    item.category !== ItemCategory.HeistContract &&
    item.category !== ItemCategory.HeistBlueprint &&
    item.category !== ItemCategory.Sentinel
  ) {
    keepByType.push(ModifierType.Explicit);
  }

  if (item.category === ItemCategory.Flask || opts.includeSourceModifiers) {
    keepByType.push(ModifierType.Crafted);
  }
  let searchInRange = Math.min(2, opts.searchStatRange);
  if (item.category === ItemCategory.Tablet) {
    searchInRange = 0;
  }

  const ctx: FiltersCreationContext = {
    item,
    searchInRange,
    filters: [],
    statsByType: statsByType.filter((calc) =>
      keepByType.includes(calc.type) || hasTierOneAffix(calc.sources) || calc.stat.trade.ids[calc.type]?.some(isTimelessSeedId),
    ),
  };

  // want to get "uses remaining" pseudo for tablets
  if (item.category === ItemCategory.Tablet) {
    filterPseudo(ctx);
  }
  // filterBasePercentile(ctx);

  ctx.filters.push(
    ...ctx.statsByType.map((mod) =>
      calculatedStatToFilter(mod, ctx.searchInRange, item),
    ),
  );

  if (item.info.refName === "Chronicle of Atzoatl") {
    applyAtzoatlRules(ctx.filters);
    return ctx.filters;
  }
  if (item.info.refName === "Mirrored Tablet") {
    applyMirroredTabletRules(ctx.filters);
    return ctx.filters;
  }

  for (const filter of ctx.filters) {
    // show all mods for exact
    filter.hidden = undefined;
    if (filter.tradeId.some(isTimelessSeedId)) continue;

    if (item.category !== ItemCategory.Flask && filter.sources.length &&
        filter.sources.every(source => source.modifier.info.type === ModifierType.Crafted)) {
      // Keep removable crafts optional when searching for a crafting base.
      filter.disabled = true;
      continue;
    }

    // skip these
    if (
      // Should select only fractured explicit
      (ctx.item.isFractured && filter.tag === FilterTag.Explicit) ||
      // Dont show implicit for tablets
      (item.category === ItemCategory.Tablet &&
        filter.tag === FilterTag.Implicit)
    ) {
      continue;
    }

    if (item.category === ItemCategory.Tablet) {
      filter.disabled = false;
    } else if (filter.tag === FilterTag.Explicit) {
      filter.disabled = !filter.sources.some(
        (source) =>
          (source.modifier.info.tier != null && source.modifier.info.tier <= 2) ||
          item.rarity === ItemRarity.Magic,
      );
    } else if (filter.tag !== FilterTag.Property) {
      filter.disabled = false;
    }

    if (filter.statRef === "# uses remaining") {
      filter.roll!.min = filter.roll!.value;
      filter.roll!.default.min = filter.roll!.value;
      filter.roll!.default.max = filter.roll!.value;
    }
  }

  // fractured but no mods are actually fractured
  // game bug associated with this is fixed, nearly no cost to keeping this though
  if (
    !opts.includeSourceModifiers &&
    ctx.item.isFractured &&
    !ctx.filters.some((f) => f.tag === FilterTag.Fractured)
  ) {
    const explicitStats = statsByType
      .filter((calc) => calc.type === ModifierType.Explicit)
      .map((mod) => calculatedStatToFilter(mod, ctx.searchInRange, item));
    applyMissingFracturedRules(ctx.filters, explicitStats);
  }

  const hasEmptyModifier = showHasEmptyModifier(ctx);
  if (hasEmptyModifier !== false) {
    const roll = hasEmptyModifier.counts[hasEmptyModifier.empty];
    ctx.filters.push({
      tradeId: ["item.has_empty_modifier"],
      text: "# Empty Modifier",
      statRef: "# Empty Modifier",
      disabled: false,
      tag: FilterTag.Pseudo,
      sources: [],
      option: {
        value: hasEmptyModifier.empty,
      },
      additionalInfo: {
        emptyModifierInfo: hasEmptyModifier.counts,
      },
      roll: {
        value: roll,
        min: roll,
        max: undefined,
        default: { min: roll, max: roll },
        dp: false,
        isNegated: false,
      },
    });
  }

  if (item.category === ItemCategory.ClusterJewel) {
    applyClusterJewelRules(ctx.filters);
  } else if (item.category === ItemCategory.Flask) {
    applyFlaskRules(ctx.filters);
  } else if (
    item.category === ItemCategory.MemoryLine ||
    item.category === ItemCategory.SanctumRelic ||
    item.category === ItemCategory.Charm ||
    item.category === ItemCategory.Relic
  ) {
    enableAllFilters(ctx.filters);
  }

  if (opts.defaultAllSelected) {
    enableAllFilters(ctx.filters);
  }

  selectTierOneAffixes(ctx.filters);
  return ctx.filters;
}

export function initUiModFilters(
  item: ParsedItem,
  opts: {
    searchStatRange: number;
    defaultAllSelected: boolean;
    includeSourceModifiers?: boolean;
  },
): StatFilter[] {
  performance.mark("create-ui-filters-start");
  const ctx: FiltersCreationContext = {
    item,
    filters: [],
    searchInRange:
      item.rarity === ItemRarity.Normal ? 100 : opts.searchStatRange,
    statsByType: item.statsByType.map((calc) => {
      if (
        ((calc.type === ModifierType.Fractured && !opts.includeSourceModifiers) ||
          calc.type === ModifierType.Desecrated) &&
        calc.stat.trade.ids[ModifierType.Explicit]
      ) {
        return { ...calc, type: ModifierType.Explicit };
      } else {
        return calc;
      }
    }),
  };

  const individualStats = ctx.statsByType;
  if (item.info.refName !== "Split Personality") {
    filterItemProp(ctx);
    // TODO: see if there are other options here, don't want to include trade site uniques with random augments
    if (item.rarity !== ItemRarity.Unique || !getMaxSockets(item)) {
      filterPseudo(ctx);
    }
    if (item.info.refName === "Emperor's Vigilance") {
      filterBasePercentile(ctx);
    }
  }

  // The property and pseudo builders consume their component stats.
  const consumedStats = individualStats.filter(stat =>
    (opts.includeSourceModifiers || hasTierOneAffix(stat.sources) ||
      stat.sources.some(source => source.modifier.info.isFoulborn)) &&
    !ctx.statsByType.includes(stat),
  );

  if (itemIsModifiable(item)) {
    ctx.statsByType = ctx.statsByType.filter(
      (mod) =>
        mod.type !== ModifierType.Fractured &&
        mod.type !== ModifierType.Desecrated,
    );
    ctx.statsByType.push(
      ...item.statsByType.filter(
        (mod) =>
          mod.type === ModifierType.Fractured ||
          mod.type === ModifierType.Desecrated,
      ),
    );
  }

  if (item.isVeiled) {
    ctx.statsByType = ctx.statsByType.filter(
      (mod) => mod.type !== ModifierType.Veiled,
    );
  }

  ctx.filters.push(
    ...ctx.statsByType.map((mod) =>
      calculatedStatToFilter(mod, ctx.searchInRange, item),
    ),
  );

  if (item.isVeiled) {
    ctx.filters.forEach((filter) => {
      filter.disabled = true;
    });
  }

  finalFilterTweaks(ctx, opts.includeSourceModifiers);

  if (opts.defaultAllSelected) {
    enableAllFilters(ctx.filters);
  }

  const usedIds = new Set(ctx.filters.flatMap(filter => filter.tradeId));
  for (const stat of consumedStats) {
    const filter = calculatedStatToFilter(stat, ctx.searchInRange, item);
    if (!filter.tradeId.length || filter.tradeId.some(id => usedIds.has(id))) continue;
    // Keep the individual modifier available alongside any calculated total.
    if (!filter.sources.some(source => source.modifier.info.isFoulborn)) filter.disabled = true;
    ctx.filters.push(filter);
    for (const id of filter.tradeId) usedIds.add(id);
  }

  selectTierOneAffixes(ctx.filters);
  return ctx.filters;
}

function hasTierOneAffix(sources: readonly StatSource[]) {
  return sources.some(({ modifier: { info } }) =>
    info.tier === 1 && (info.generation === "prefix" || info.generation === "suffix"),
  );
}

function selectTierOneAffixes(filters: StatFilter[]) {
  for (const filter of filters) {
    if (!filter.tradeId.length || filter.tag === FilterTag.Pseudo || filter.tag === FilterTag.Property) continue;
    // The unfractured equivalent is also offered in some presets. Select the actual roll.
    if (filter.tag === FilterTag.Explicit && filter.sources.every(({ modifier }) =>
      modifier.info.type === ModifierType.Fractured || modifier.info.type === ModifierType.Desecrated,
    )) continue;
    if (hasTierOneAffix(filter.sources)) filter.disabled = false;
  }
}

export function shortRollToFilter(
  roll: StatRoll,
  percent: number,
  item: ParsedItem,
): StatFilterRoll {
  // NOTE: assuming no dp since currently only for ele rolls
  const dp = false;
  const filterBounds = {
    min: percentRoll(roll.min, -0, Math.floor, dp),
    max: percentRoll(roll.max, +0, Math.ceil, dp),
  };
  const filterDefault = {
    min: item.rarity === ItemRarity.Unique
      ? roll.value
      : percentRoll(roll.value, -percent, Math.floor, dp),
    max: percentRoll(roll.value, +percent, Math.ceil, dp),
  };

  filterDefault.min = Math.max(filterDefault.min, filterBounds.min);
  filterDefault.max = Math.min(filterDefault.max, filterBounds.max);

  const filterRoll = {
    value: roundRoll(roll.value, dp),
    min: undefined,
    max: undefined,
    default: filterDefault,
    bounds:
      item.rarity === ItemRarity.Unique && roll.min !== roll.max
        ? filterBounds
        : undefined,
    dp,
    // NOTE: currently only for ele rolls so we know it's not negated
    isNegated: false,
    tradeInvert: false,
  };
  // NOTE: currently only for ele rolls so we know better is 1
  filterFillMinMax(filterRoll, 1);
  return filterRoll;
}

/**
 * Unified variant stat ID map.
 * Maps each variant trade stat ID to its label (e.g., "Local", "Jewel", "Gold Piles", "Global").
 * When a stat has multiple trade IDs, IDs found in this map are the "variant" version,
 * and IDs NOT found are the "base" version.
 */
const VARIANT_STAT_IDS = new Map<string, { label: string }>([
  // === Local variants ===
  // # to maximum Energy Shield (Local)
  ["explicit.stat_4052037485", { label: "Local" }],
  ["fractured.stat_4052037485", { label: "Local" }],
  ["rune.stat_4052037485", { label: "Local" }],
  ["desecrated.stat_4052037485", { label: "Local" }],
  // # to Evasion Rating (Local)
  ["explicit.stat_53045048", { label: "Local" }],
  ["fractured.stat_53045048", { label: "Local" }],
  ["rune.stat_53045048", { label: "Local" }],
  ["desecrated.stat_53045048", { label: "Local" }],
  // # to Accuracy Rating (Local)
  ["explicit.stat_691932474", { label: "Local" }],
  ["fractured.stat_691932474", { label: "Local" }],
  ["crafted.stat_691932474", { label: "Local" }],
  ["rune.stat_691932474", { label: "Local" }],
  ["desecrated.stat_691932474", { label: "Local" }],
  // #% increased Evasion Rating (Local)
  ["explicit.stat_124859000", { label: "Local" }],
  ["fractured.stat_124859000", { label: "Local" }],
  ["crafted.stat_124859000", { label: "Local" }],
  ["enchant.stat_124859000", { label: "Local" }],
  ["desecrated.stat_124859000", { label: "Local" }],
  // # to Armour (Local)
  ["explicit.stat_3484657501", { label: "Local" }],
  ["fractured.stat_3484657501", { label: "Local" }],
  ["rune.stat_3484657501", { label: "Local" }],
  ["desecrated.stat_3484657501", { label: "Local" }],
  // #% increased Armour (Local)
  ["explicit.stat_1062208444", { label: "Local" }],
  ["fractured.stat_1062208444", { label: "Local" }],
  ["crafted.stat_1062208444", { label: "Local" }],
  ["enchant.stat_1062208444", { label: "Local" }],
  ["desecrated.stat_1062208444", { label: "Local" }],
  // #% increased Attack Speed (Local)
  ["explicit.stat_210067635", { label: "Local" }],
  ["fractured.stat_210067635", { label: "Local" }],
  ["crafted.stat_210067635", { label: "Local" }],
  ["enchant.stat_210067635", { label: "Local" }],
  ["rune.stat_210067635", { label: "Local" }],
  ["desecrated.stat_210067635", { label: "Local" }],
  // #% increased Block chance (Local)
  ["explicit.stat_2481353198", { label: "Local" }],
  ["fractured.stat_2481353198", { label: "Local" }],
  ["crafted.stat_2481353198", { label: "Local" }],
  ["enchant.stat_2481353198", { label: "Local" }],
  ["rune.stat_2481353198", { label: "Local" }],
  ["desecrated.stat_2481353198", { label: "Local" }],
  // Implicit local (Movement Speed)
  ["implicit.stat_1574531783", { label: "Local" }],

  // === Jewel variants ===
  // Recover #% of maximum Mana on Kill (Jewel)
  ["explicit.stat_1604736568", { label: "Jewel" }],
  ["fractured.stat_1604736568", { label: "Jewel" }],
  ["crafted.stat_1604736568", { label: "Jewel" }],
  ["desecrated.stat_1604736568", { label: "Jewel" }],

  // === Gold Piles variant ===
  // #% increased Gold found in this Area (Gold Piles)
  ["explicit.stat_1276056105", { label: "Gold Piles" }],

  // === Global variant ===
  // # Charm Slot (Global)
  ["explicit.stat_554899692", { label: "Global" }],
]);

/**
 * Auto-detect whether a stat should default to its "Local" variant
 * based on the item's category and properties.
 */
function shouldUseLocalVariant(statRef: string, item: ParsedItem): boolean {
  const isArmour = item.category && ARMOUR.has(item.category);
  if (statRef.includes("Armour") && (item.armourAR || isArmour)) return true;
  if (statRef.includes("Evasion") && (item.armourEV || isArmour)) return true;
  if ((statRef.includes("Energy Shield") || statRef.toLowerCase().includes("energy shield")) && (item.armourES || isArmour)) return true;
  if (statRef.includes("Ward") && (item.armourRW || isArmour)) return true;
  if (statRef.includes("Block") && (item.armourBLOCK || isArmour)) return true;

  if (item.category && WEAPON.has(item.category)) {
    if (statRef.includes("Attack Speed")) return true;
    if (statRef.includes("Critical Strike Chance")) return true;
    if (statRef.includes("Physical Damage")) return true;
    if (statRef.startsWith("Adds ") && statRef.includes(" Damage") && !statRef.includes("to Spells") && !statRef.includes("to Attacks")) return true;
  }

  return false;
}

/**
 * Auto-detect whether a stat should default to a non-Local variant
 * based on the variant label and item context.
 */
function shouldUseVariantByDefault(label: string, statRef: string, item: ParsedItem): boolean {
  switch (label) {
    case "Local":
      return shouldUseLocalVariant(statRef, item);
    case "Jewel":
      return item.category === ItemCategory.Jewel
        || item.category === ItemCategory.AbyssJewel
        || item.category === ItemCategory.ClusterJewel;
    default:
      // For unknown variant types (Gold Piles, Global, etc.), don't auto-select
      return false;
  }
}

interface TradeIdsResult {
  ids: string[];
  variantId?: string;
  baseId?: string;
  variantLabel?: string;
  useVariant?: boolean;
}

// GGG qualifies Forgemarks by equipment slot, but copied modifiers omit
// "(Weapons)", "(Armour)" and similar trade-site suffixes.
function forgemarkOptions(category: ItemCategory | undefined): number[] {
  if (category && WEAPON.has(category)) return [1, 2, 3, 17];
  if (category && ARMOUR.has(category)) return [4, 5, 6, 18];
  if (category && ACCESSORY.has(category)) return [7, 8, 9, 19];
  if (category === ItemCategory.Jewel) return [10];
  return [];
}

function getTradeIds(
  stat: StatCalculated,
  type: ModifierType,
  item: ParsedItem
): TradeIdsResult {
  const ids = stat.stat.trade.ids[
    type === ModifierType.AddedAugment ? ModifierType.Augment : type
  ] ?? (type === ModifierType.Fractured ? stat.stat.trade.ids.explicit : undefined) ?? [];

  if (ids.length > 1) {
    if (ids.every(id => id.includes(".forgemarked|"))) {
      const options = forgemarkOptions(item.category);
      const specific = ids.filter(id => options.includes(Number(id.split("|")[1])));
      if (specific.length) return { ids: specific };
    }
    // Find which ID is the variant and which is the base
    const variantEntry = ids.find(id => VARIANT_STAT_IDS.has(id));
    const baseEntry = ids.find(id => !VARIANT_STAT_IDS.has(id));

    if (variantEntry && baseEntry) {
      const variantInfo = VARIANT_STAT_IDS.get(variantEntry)!;
      const useVariant = shouldUseVariantByDefault(variantInfo.label, stat.stat.ref, item);

      return {
        ids: [useVariant ? variantEntry : baseEntry],
        variantId: variantEntry,
        baseId: baseEntry,
        variantLabel: variantInfo.label,
        useVariant,
      };
    }
  }

  return { ids };
}

export function calculatedStatToFilter(
  calc: StatCalculated,
  percent: number,
  item: ParsedItem,
  disabled: boolean = true,
): StatFilter {
  let { stat, sources, type } = calc;

  const nonAugmentSources = sources.filter(s => s.modifier.info.type !== ModifierType.Augment && s.modifier.info.type !== ModifierType.AddedAugment);

  if (nonAugmentSources.length > 1 && stat.trade.ids[ModifierType.Pseudo] &&
      !(([ModifierType.Crafted, ModifierType.Fractured].includes(type) || hasTierOneAffix(sources)) &&
        stat.trade.ids[type]?.length)) {
    type = ModifierType.Pseudo;
  }

  let filter: StatFilter;

  const roll = statSourcesTotal(
    calc.sources,
    item.info.refName === "Mirrored Tablet" ? "max" : "sum",
  );
  const translation = translateStatWithRoll(calc, roll);

  const tradeIdsInfo = getTradeIds({ ...calc, type }, type, item);

  if (stat.trade.option) {
    filter = {
      tradeId: tradeIdsInfo.ids,
      tradeIdVariant: tradeIdsInfo.variantId,
      tradeIdBase: tradeIdsInfo.baseId,
      variantLabel: tradeIdsInfo.variantLabel,
      useVariant: tradeIdsInfo.useVariant,
      statRef: stat.ref,
      text:
        (roll?.option === roll?.value
          ? sources[0].stat.translation.string
          : translation.string) +
        (tradeIdsInfo.variantLabel ? ` (${tradeIdsInfo.useVariant ? tradeIdsInfo.variantLabel : "Base"})` : ""),
      tag:
        type === ModifierType.Enchant ? FilterTag.Enchant : FilterTag.Variant,
      oils: decodeOils(calc),
      sources,
      option: {
        value: sources[0]?.contributes?.option ?? sources[0]?.stat?.roll?.option ?? 0,
      },
      disabled: false,
    };
  }

  filter ??= {
    tradeId: tradeIdsInfo.ids,
    tradeIdVariant: tradeIdsInfo.variantId,
    tradeIdBase: tradeIdsInfo.baseId,
    variantLabel: tradeIdsInfo.variantLabel,
    useVariant: tradeIdsInfo.useVariant,
    statRef: stat.ref,
    text: translation.string +
      (tradeIdsInfo.variantLabel ? ` (${tradeIdsInfo.useVariant ? tradeIdsInfo.variantLabel : "Base"})` : ""),
    tag: type as unknown as FilterTag,
    oils: decodeOils(calc),
    sources,
    roll: undefined,
    disabled,
  };

  if (type === ModifierType.Implicit) {
    if (sources.some((s) => s.modifier.info.generation === "eldritch")) {
      filter.tag = FilterTag.Eldritch;
    } else if (item.isSynthesised) {
      filter.tag = FilterTag.Synthesised;
    }
  } else if (type === ModifierType.Explicit) {
    if (
      item.rarity === ItemRarity.Unique &&
      sources.some((s) => s.modifier.info.generation === "mutated")
    ) {
      filter.tag = FilterTag.Mutated;
    }

    if (sources.some(source => source.modifier.info.isFoulborn)) {
      filter.disabled = !filter.tradeId.length;
    } else if (item.info.unique?.fixedStats) {
      const fixedStats = item.info.unique.fixedStats;
      if (!fixedStats.includes(filter.statRef)) {
        filter.tag = FilterTag.Variant;
      }
    } else if (
      sources.some((s) =>
        CLIENT_STRINGS.DELVE_MODS.includes(s.modifier.info.name!),
      )
    ) {
      filter.tag = FilterTag.Delve;
    } else if (
      sources.some((s) =>
        CLIENT_STRINGS.VEILED_MODS.includes(s.modifier.info.name!),
      )
    ) {
      // can't drop from ground, so don't show
      // filter.tag = FilterTag.Unveiled
    } else if (
      sources.some((s) =>
        CLIENT_STRINGS.INCURSION_MODS.includes(s.modifier.info.name!),
      )
    ) {
      filter.tag = FilterTag.Incursion;
    }
  } else if (type === ModifierType.Enchant) {
    if (
      (item.isCorrupted &&
        sources.filter((s) => !s.stat.stat.ref.includes("Allocates")).length &&
        item.category !== ItemCategory.Map &&
        item.category !== ItemCategory.Waystone) ||
      sources.some((s) => s.modifier.info.generation === "corrupted")
    ) {
      filter.tag = FilterTag.Corrupted;
    }
  }

  if (roll && filter.tradeId.some(isTimelessSeedId)) {
    // Timeless seeds identify a passive tree layout. Adjacent values are different layouts.
    const value = roll.value;
    filter.roll = { value, min: value, max: value, default: { min: value, max: value }, dp: false, isNegated: false };
    filter.disabled = false;
    return filter;
  }

  // A selected skill can have an option ID equal to its actual level bonus.
  if (roll && (!filter.option || roll.option !== roll.value || sources[0].stat.translation.string.includes("#"))) {
    // Determine goodness first
    let goodness: number | undefined;
    if (calc.stat.better !== StatBetter.NotComparable) {
      if (roll.min === roll.max) {
        goodness = 1;
      } else {
        goodness = (roll.value - roll.min) / (roll.max - roll.min);
        if (calc.stat.better === StatBetter.NegativeRoll) {
          goodness = 1 - goodness;
        }
      }
    }

    if (
      (item.rarity === ItemRarity.Magic &&
        (item.isUnmodifiable || !itemIsModifiable(item))) ||
      stat.ref === "Has # Charm Slot"
    ) {
      percent = 0;
    } else if (
      item.rarity === ItemRarity.Unique ||
      (item.rarity === ItemRarity.Magic &&
        (item.category === ItemCategory.Jewel ||
          item.category === ItemCategory.Tablet)) ||
      calc.sources.some(
        ({ modifier }) =>
          modifier.info.tier === 1 &&
          modifier.info.type === ModifierType.Fractured,
      )
    ) {
      const perfectRoll =
        (calc.stat.better === StatBetter.PositiveRoll &&
          roll.value >= roll.max) ||
        (calc.stat.better === StatBetter.NegativeRoll &&
          roll.value <= roll.min);
      if (perfectRoll) {
        percent = 0;
      }
    }

    const dp =
      calc.stat.dp ||
      calc.sources.some(
        (s) => s.stat.stat.ref === calc.stat.ref && s.stat.roll!.dp,
      );

    const filterBounds = {
      min: percentRoll(roll.min, -0, Math.floor, dp),
      max: percentRoll(roll.max, +0, Math.ceil, dp),
    };

    const filterDefault =
      calc.stat.better === StatBetter.NotComparable
        ? { min: roll.value, max: roll.value }
        : item.rarity === ItemRarity.Unique
          ? {
            min: calc.stat.better === StatBetter.PositiveRoll
              ? roll.value
              : percentRollDelta(
                roll.value,
                roll.max - roll.min,
                -percent,
                Math.floor,
                dp,
              ),
            max: calc.stat.better === StatBetter.NegativeRoll
              ? roll.value
              : percentRollDelta(
                roll.value,
                roll.max - roll.min,
                +percent,
                Math.ceil,
                dp,
              ),
          }
          : {
            min: percentRoll(roll.value, -percent, Math.floor, dp),
            max: percentRoll(roll.value, +percent, Math.ceil, dp),
          };

    filterDefault.min = Math.max(filterDefault.min, filterBounds.min);
    filterDefault.max = Math.min(filterDefault.max, filterBounds.max);

    filter.roll = {
      value: roundRoll(roll.value, dp),
      min: undefined,
      max: undefined,
      default: filterDefault,
      bounds:
        item.rarity === ItemRarity.Unique &&
          roll.min !== roll.max &&
          calc.stat.better !== StatBetter.NotComparable
          ? filterBounds
          : undefined,
      dp,
      isNegated: false,
      tradeInvert: calc.stat.trade.inverted,
      goodness,
    };

    let usedBetter = calc.stat.better;
    if (
      stat.trade.ids.pseudo?.length === 1 &&
      stat.trade.ids.pseudo[0] === "item.reload_time"
    ) {
      usedBetter = StatBetter.NegativeRoll;
    }

    filterFillMinMax(filter.roll, usedBetter);

    if (translation.negate) {
      filterAdjustmentForNegate(filter.roll);
    }
  }

  hideNotVariableStat(filter, item);

  return filter;
}

function hideNotVariableStat(filter: StatFilter, item: ParsedItem) {
  if (item.rarity !== ItemRarity.Unique) return;
  if (filter.tag === FilterTag.Implicit && item.category === ItemCategory.Jewel)
    return;
  if (
    (filter.tag !== FilterTag.Implicit &&
      filter.tag !== FilterTag.Explicit &&
      filter.tag !== FilterTag.Pseudo) ||
    (filter.tag === FilterTag.Pseudo &&
      filter.sources.some((s) => s.modifier.info.type === ModifierType.Enchant))
  )
    return;

  if (!filter.roll) {
    filter.hidden = "filters.hide_const_roll";
  } else if (!filter.roll.bounds && item.rarity === ItemRarity.Unique) {
    filter.roll.min = undefined;
    filter.roll.max = undefined;
    filter.hidden = "filters.hide_const_roll";
  }
}

function filterFillMinMax(
  roll: NonNullable<StatFilter["roll"]>,
  better: StatBetter,
) {
  switch (better) {
    case StatBetter.PositiveRoll:
      roll.min = roll.default.min;
      break;
    case StatBetter.NegativeRoll:
      roll.max = roll.default.max;
      break;
    case StatBetter.NotComparable:
      roll.min = roll.default.min;
      roll.max = roll.default.max;
      break;
  }
}

function filterAdjustmentForNegate(roll: NonNullable<StatFilter["roll"]>) {
  roll.tradeInvert = !roll.tradeInvert;
  roll.isNegated = true;
  const swap = JSON.parse(JSON.stringify(roll)) as typeof roll;

  if (swap.bounds && roll.bounds) {
    roll.bounds.min = -1 * swap.bounds.max;
    roll.bounds.max = -1 * swap.bounds.min;
  }

  roll.default.min = -1 * swap.default.max;
  roll.default.max = -1 * swap.default.min;

  roll.value = -1 * swap.value;
  roll.min = typeof swap.max === "number" ? -1 * swap.max : undefined;
  roll.max = typeof swap.min === "number" ? -1 * swap.min : undefined;
}

export function finalFilterTweaks(ctx: FiltersCreationContext, includeSourceModifiers = false) {
  const { item } = ctx;

  if (
    item.category === ItemCategory.ClusterJewel &&
    item.rarity !== ItemRarity.Unique
  ) {
    applyClusterJewelRules(ctx.filters);
  } else if (item.category === ItemCategory.Flask) {
    applyFlaskRules(ctx.filters);
  }

  if (
    item.info.refName !== "Morior Invictus" &&
    item.info.refName !== "Darkness Enthroned"
  ) {
    hideAllAugments(ctx.filters);
  }

  const hasEmptyModifier = showHasEmptyModifier(ctx);
  if (hasEmptyModifier !== false) {
    const roll = hasEmptyModifier.counts[hasEmptyModifier.empty];
    ctx.filters.push({
      tradeId: ["item.has_empty_modifier"],
      text: "# Empty Modifier",
      statRef: "# Empty Modifier",
      disabled: true,
      tag: FilterTag.Pseudo,
      sources: [],
      option: {
        value: hasEmptyModifier.empty,
      },
      additionalInfo: {
        emptyModifierInfo: hasEmptyModifier.counts,
      },
      roll: {
        value: roll,
        min: roll,
        max: undefined,
        default: { min: roll, max: roll },
        dp: false,
        isNegated: false,
      },
    });
  }

  if (
    item.category === ItemCategory.Amulet ||
    item.category === ItemCategory.Ring
  ) {
    applyAnointmentRules(ctx.filters, ctx.item);
  }

  for (const filter of ctx.filters) {
    if (
      (filter.tag === FilterTag.Fractured && !includeSourceModifiers) ||
      filter.tag === FilterTag.Desecrated
    ) {
      const mod = ctx.item.statsByType.find(
        (mod) => mod.stat.ref === filter.statRef,
      )!;
      if (mod.stat.trade.ids[ModifierType.Explicit]) {
        // hide only if fractured or desecrated mod has corresponding explicit variant
        filter.hidden = "filters.hide_for_crafting";
      }
    } else if (filter.tag === FilterTag.Skill && filter.roll) {
      // TODO: enable ilvl for these guys if over 80 i think
      filter.disabled = filter.roll.value < 19;
      if (filter.disabled) {
        filter.hidden = "filters.hide_not_max_level";
      }
    }
    if (ctx.item.category === ItemCategory.Map) {
      if (
        filter.tag !== FilterTag.Property &&
        filter.tag !== FilterTag.Desecrated
      ) {
        filter.disabled = true;
        if (!includeSourceModifiers || filter.tag !== FilterTag.Fractured) {
          filter.hidden = "filters.hide_for_map";
        }
      }
    }
  }

  if (
    item.rarity === ItemRarity.Magic &&
    itemIsModifiable(item) &&
    item.itemLevel &&
    maxUsefulItemLevel(item.category) - 3 > item.itemLevel
  ) {
    ctx.filters.push({
      tradeId: ["item.rarity_magic"],
      text: "Rarity: Magic",
      statRef: "Rarity: Magic",
      disabled: true,
      hidden: "filters.hide_low_ilvl",
      tag: FilterTag.Pseudo,
      sources: [],
    });
  }

  if (
    item.rarity === ItemRarity.Unique ||
    item.category === ItemCategory.Relic
  ) {
    enableAllFilters(ctx.filters);
  }
}

function applyClusterJewelRules(filters: StatFilter[]) {
  for (const filter of filters) {
    if (filter.statRef === "# Added Passive Skills are Jewel Sockets") {
      filter.hidden = "filters.hide_const_roll";
      filter.disabled = true;
    }

    // https://www.poewiki.net/wiki/Cluster_Jewel#Optimal_passive_skill_amounts
    if (filter.statRef === "Adds # Passive Skills") {
      filter.disabled = false;

      // 4 is [_, 5]
      if (filter.roll!.value === 4) {
        filter.roll!.max = 5;
        // 5 is [5, 5]
      } else if (filter.roll!.value === 5) {
        filter.roll!.min = filter.roll!.default.min;
        // 3, 6, 10, 11, 12 are [n, _]
      } else if (
        filter.roll!.value === 3 ||
        filter.roll!.value === 6 ||
        filter.roll!.value === 10 ||
        filter.roll!.value === 11 ||
        filter.roll!.value === 12
      ) {
        filter.roll!.min = filter.roll!.default.min;
        filter.roll!.max = undefined;
      }
      // else 2, 8, 9 are [_ , n]
    }
  }
}

function applyFlaskRules(filters: StatFilter[]) {
  const usedEnkindling = filters.find(
    (filter) => filter.statRef === "Gains no Charges during Flask Effect",
  );
  for (const filter of filters) {
    if (filter.tag === FilterTag.Enchant && !usedEnkindling) {
      filter.hidden = "hide_harvest_and_instilling";
      filter.disabled = true;
    }
  }
}

function hideAllAugments(filters: StatFilter[]) {
  for (const filter of filters) {
    if (
      filter.tag === FilterTag.Augment ||
      filter.tag === FilterTag.AddedAugment
    ) {
      if (filter.roll || filter.tag === FilterTag.AddedAugment) {
        continue;
      }

      // disable all
      filter.disabled = true;

      // don't hide some specific ones
      if (
        filter.statRef ===
        "Destroys all Augment Sockets on the item to create a Jewel Socket"
      ) {
        continue;
      }

      // hide rest
      filter.hidden = "filters.hide_const_roll";
    }
  }
}

// TODO
// +1 Prefix Modifier allowed
// -1 Suffix Modifier allowed
function showHasEmptyModifier(ctx: FiltersCreationContext):
  | {
    empty: ItemHasEmptyModifier;
    counts: Record<ItemHasEmptyModifier, number>;
  }
  | false {
  const { item } = ctx;

  if (!itemIsModifiable(item) || item.category === ItemCategory.Map) {
    return false;
  }

  if (item.rarity === ItemRarity.Magic) {
    const { prefixes: magicPrefixes, suffixes: magicSuffixes, length: magicLength } =
      explicitModifierCount(item);
    if (magicLength === 2) {
      return false;
    }
    if (magicPrefixes > 0) {
      return {
        empty: ItemHasEmptyModifier.Suffix,
        counts: {
          [ItemHasEmptyModifier.Prefix]: 0,
          [ItemHasEmptyModifier.Suffix]: 1,
          [ItemHasEmptyModifier.Any]: 1,
        },
      };
    } else if (magicSuffixes > 0) {
      return {
        empty: ItemHasEmptyModifier.Prefix,
        counts: {
          [ItemHasEmptyModifier.Prefix]: 1,
          [ItemHasEmptyModifier.Suffix]: 0,
          [ItemHasEmptyModifier.Any]: 1,
        },
      };
    } else if (magicLength === 1) {
      return {
        empty: ItemHasEmptyModifier.Any,
        counts: {
          [ItemHasEmptyModifier.Prefix]: 0,
          [ItemHasEmptyModifier.Suffix]: 0,
          [ItemHasEmptyModifier.Any]: 1,
        },
      };
    }
    // magic but has no explicit mods (annulled to 0)
    return false;
  }

  if (item.rarity !== ItemRarity.Rare) {
    return false;
  }

  const { prefixes, suffixes, total } = explicitModifierCount(item);
  const maxAmount = itemMaxModifiersBySlot(item);

  if (total !== maxAmount[ItemHasEmptyModifier.Any] && total !== 0) {
    const empty =
      suffixes === maxAmount[ItemHasEmptyModifier.Suffix]
        ? ItemHasEmptyModifier.Prefix
        : prefixes === maxAmount[ItemHasEmptyModifier.Prefix]
          ? ItemHasEmptyModifier.Suffix
          : ItemHasEmptyModifier.Any;

    const counts = {
      [ItemHasEmptyModifier.Any]: maxAmount[ItemHasEmptyModifier.Any] - total,
      [ItemHasEmptyModifier.Prefix]:
        maxAmount[ItemHasEmptyModifier.Prefix] - prefixes,
      [ItemHasEmptyModifier.Suffix]:
        maxAmount[ItemHasEmptyModifier.Suffix] - suffixes,
    };

    return {
      empty,
      counts,
    };
  }

  return false;
}

function enableAllFilters(filters: StatFilter[]) {
  for (const filter of filters) {
    if (!filter.hidden) {
      filter.disabled = false;
    }
  }
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
function enableGoodRolledFilters(filters: StatFilter[], abovePct: number) {
  for (const filter of filters) {
    if (filter.hidden) continue;
    if (!filter.roll || filter.roll.goodness == null) {
      filter.disabled = false;
      continue;
    }

    if (filter.roll.goodness >= abovePct) {
      filter.disabled = false;
    }
  }
}

function itemMaxModifiersBySlot(item: ParsedItem) {
  let base;
  switch (item.category) {
    case ItemCategory.Jewel:
    case ItemCategory.Tablet:
    case ItemCategory.Relic:
    case ItemCategory.SanctumRelic:
      base = 2;
      break;
    default:
      base = 3;
      break;
  }

  const maxAmount = [2 * base, base, base];
  // TODO: change this to be programmatic based on implicits
  if (
    item.info.refName === "Dusk Amulet" ||
    item.info.refName === "Dusk Ring"
  ) {
    maxAmount[ItemHasEmptyModifier.Prefix] += 1;
    maxAmount[ItemHasEmptyModifier.Suffix] -= 1;
  } else if (
    item.info.refName === "Gloam Amulet" ||
    item.info.refName === "Gloam Ring"
  ) {
    maxAmount[ItemHasEmptyModifier.Prefix] -= 1;
    maxAmount[ItemHasEmptyModifier.Suffix] += 1;
  } else if (
    item.info.refName === "Penumbra Amulet" ||
    item.info.refName === "Penumbra Ring"
  ) {
    maxAmount[ItemHasEmptyModifier.Prefix] += 2;
    maxAmount[ItemHasEmptyModifier.Suffix] -= 2;
  } else if (
    item.info.refName === "Tenebrous Amulet" ||
    item.info.refName === "Tenebrous Ring"
  ) {
    maxAmount[ItemHasEmptyModifier.Prefix] -= 2;
    maxAmount[ItemHasEmptyModifier.Suffix] += 2;
  }

  return maxAmount;
}
