import { ParsedItem, ItemRarity, ItemCategory } from "@/parser";
import { SPECIAL_SUPPORT_GEM, floorToBracket } from "../filters/create-item-filters";
import { ACCESSORY, ARMOUR, WEAPON } from "@/parser/meta";
import { TRADE_TAG_TO_REF, type VisceraImplicit } from "@/assets/data";
import { AppConfig } from "@/web/Config";
import { ModifierType } from "@/parser/modifiers";
import { matchVisceraImplicit } from "@/parser/viscera";

export function getCurrencyDetailsId(id: string) {
  const coreCurrencies: Record<string, string> = {
    chaos: "Chaos Orb",
    exalted: "Exalted Orb",
    divine: "Divine Orb",
  };
  const refName = TRADE_TAG_TO_REF.get(id) ?? coreCurrencies[id];
  if (!refName) {
    // setting to not a value to get correct type
    return { ns: "nan ns", name: "nan item", variant: undefined };
  }
  return {
    ns: "ITEM",
    name: refName,
    variant: undefined,
  };
}

export function isValuableBasetype(item: ParsedItem): boolean {
  if (
    !(
      item.rarity === ItemRarity.Normal ||
      item.rarity === ItemRarity.Magic ||
      item.rarity === ItemRarity.Rare
    ) ||
    !item.category
  )
    return false;

  return (
    ACCESSORY.has(item.category) ||
    ARMOUR.has(item.category) ||
    WEAPON.has(item.category) ||
    item.category === ItemCategory.Quiver
  );
}

export function getDetailsId(item: ParsedItem, marketImplicits: VisceraImplicit[] = []) {
  // Foulborn prices are keyed by the combination of replacement modifiers.
  if (item.isFoulborn) return;
  if (item.info.viscera) {
    const stats = item.newMods.filter(mod => mod.info.type === ModifierType.Implicit).flatMap(mod => mod.stats);
    if (!stats.length || item.unknownModifiers.some(mod => mod.type === ModifierType.Implicit)) return;
    const reference = stats.map(stat => stat.stat.ref).join(" / ").replace(/\n/g, " / ");
    const matching = matchVisceraImplicit(item.info.viscera.implicits, stats) ?? matchVisceraImplicit(marketImplicits, stats);
    const variant = matching?.variant ?? reference;
    return { ns: item.info.namespace, name: item.info.refName, variant };
  }
  if (item.category === ItemCategory.Gem) {
    if (item.statsByType.some(stat => stat.type === ModifierType.Imbued)) return;
    return forSkillGem(item);
  }
  if (item.category === ItemCategory.Map && AppConfig()?.game === "poe1") {
    const name = item.mapBlighted ? item.mapBlighted + " " + item.info.refName : item.info.refName;
    return {
      ns: item.info.namespace,
      name,
      variant: item.rarity !== ItemRarity.Unique && item.mapTier ? "T" + item.mapTier : undefined,
    };
  }
  if (item.category === ItemCategory.Map) {
    return {
      ns: item.info.namespace,
      name: item.mapBlighted
        ? `${item.mapBlighted} ${item.info.refName}`
        : item.info.refName,
      variant: variant([
        `T${item.mapTier}`,
        item.rarity !== ItemRarity.Unique ? "Gen-18" : null,
      ]),
    };
  }
  if (item.rarity === ItemRarity.Unique) {
    return forUniqueItem(item);
  }
  if (AppConfig()?.game === "poe2" && item.category === ItemCategory.Tablet) {
    return { ns: item.info.namespace, name: item.info.refName, variant: item.rarity };
  }
  if (isValuableBasetype(item)) {
    return forBasetype(item);
  }
  if (item.info.refName === "Filled Coffin") {
    const stat = item.statsByType[0];
    const t = {
      ns: item.info.namespace,
      name: stat.stat.ref.replace(
        "#",
        String(stat.sources[0].contributes?.value),
      ),
      variant: floorToBracket(item.itemLevel!, [1, 70, 80, 84]).toString(),
    };
    console.log(t);
    return t;
  }
  return {
    ns: item.info.namespace,
    name: item.info.refName,
    variant: undefined,
  };
}


function forSkillGem(item: ParsedItem) {
  let variant: string | undefined;
  if (AppConfig()?.game === "poe1") {
    const special = SPECIAL_SUPPORT_GEM.includes(item.info.refName) || item.info.gem?.awakened;
    const level = item.gemLevel ?? 1;
    variant = String(special || level >= 20 ? level : 1);
    if (!special && item.quality) {
      variant += "/" + (item.quality >= 16 && item.quality <= 20 ? 20 : item.quality);
    }
    if (item.isCorrupted) variant += "c";
  }

  return {
    ns: item.info.namespace,
    name: item.info.refName,
    variant,
  };
}

function forBasetype(item: ParsedItem) {
  if (item.influences.length > 1) return;

  return {
    ns: item.info.namespace,
    name: item.info.refName,
    variant: variant([
      // item.itemLevel! >= 86 ? "86+" : String(item.itemLevel!),
      item.influences.length ? item.influences[0] : null,
    ]),
  };
}

function forUniqueItem(item: ParsedItem) {
  if (!item.info.unique) return;

  // PoE2 stash data distinguishes all unique bases, including flasks, relics
  // and runeforged versions of the same weapon.
  if (AppConfig()?.game === "poe2") {
    return { ns: item.info.namespace, name: item.info.refName, variant: item.info.unique.base };
  }

  return {
    ns: item.info.namespace,
    name: item.info.refName,
    variant: variant([
      getUniqueVariant(item) ?? null,
      item.category === ItemCategory.Flask
        ? null
        : item.category === ItemCategory.SanctumRelic
          ? "Relic"
          : item.info.unique.base,
      (item.gemSockets?.linked ?? 0) >= 5 ? item.gemSockets!.linked + "L" : null,
    ]),
  };
}

function variant(props: Array<string | null>): string | undefined {
  props = props.filter((p) => p != null);
  if (!props.length) return undefined;
  return props.join(", ");
}

function getUniqueVariant(item: ParsedItem) {
  function hasStat(item: ParsedItem, stat: string) {
    return item.statsByType.some((m) => m.stat.ref === stat);
  }

  const uniqueName = item.info.refName;

  if (uniqueName === "Vessel of Vinktar") {
    if (
      hasStat(
        item,
        "Adds # to # Lightning Damage to Attacks during Flask effect",
      )
    ) {
      return "Added Attacks";
    } else if (
      hasStat(
        item,
        "Adds # to # Lightning Damage to Spells during Flask effect",
      )
    ) {
      return "Added Spells";
    } else if (
      hasStat(
        item,
        "Damage Penetrates #% Lightning Resistance during Flask effect",
      )
    ) {
      return "Penetration";
    } else if (
      hasStat(
        item,
        "#% of Physical Damage Converted to Lightning during Flask effect",
      )
    ) {
      return "Conversion";
    }
  } else if (uniqueName === "Atziri's Splendour") {
    if (hasStat(item, "#% increased Armour, Evasion and Energy Shield")) {
      return "Armour/Evasion/ES";
    } else if (
      hasStat(item, "#% increased Evasion and Energy Shield") &&
      hasStat(item, "+# to maximum Energy Shield")
    ) {
      return "Evasion/ES";
    } else if (
      hasStat(item, "#% increased Evasion and Energy Shield") &&
      hasStat(item, "+# to maximum Life")
    ) {
      return "Evasion/ES/Life";
    } else if (
      hasStat(item, "#% increased Armour and Energy Shield") &&
      hasStat(item, "+# to maximum Energy Shield")
    ) {
      return "Armour/ES";
    } else if (
      hasStat(item, "#% increased Armour and Energy Shield") &&
      hasStat(item, "+# to maximum Life")
    ) {
      return "Armour/ES/Life";
    } else if (
      hasStat(item, "#% increased Armour and Evasion") &&
      hasStat(item, "+# to maximum Life")
    ) {
      return "Armour/Evasion";
    } else if (
      hasStat(item, "+# to maximum Energy Shield") &&
      hasStat(item, "#% increased Energy Shield")
    ) {
      return "ES";
    } else if (
      hasStat(item, "#% increased Evasion Rating") &&
      hasStat(item, "+# to maximum Life")
    ) {
      return "Evasion";
    } else if (
      hasStat(item, "#% increased Armour") &&
      hasStat(item, "+# to maximum Life")
    ) {
      return "Armour";
    }
  } else if (
    uniqueName === "Bubonic Trail" ||
    uniqueName === "Lightpoacher" ||
    uniqueName === "Shroud of the Lightless" ||
    uniqueName === "Tombfist"
  ) {
    const sockets = item.statsByType.find(
      (m) => m.type === "explicit" && m.stat.ref === "Has # Abyssal Sockets",
    );
    const roll = sockets?.sources[0]?.contributes?.value;
    if (roll === 2) {
      return "2 Jewels";
    } else if (roll === 1) {
      return "1 Jewel";
    }
  } else if (uniqueName === "Volkuur's Guidance") {
    if (hasStat(item, "Adds # to # Cold Damage to Spells and Attacks")) {
      return "Cold";
    } else if (hasStat(item, "Adds # to # Fire Damage to Spells and Attacks")) {
      return "Fire";
    } else if (
      hasStat(item, "Adds # to # Lightning Damage to Spells and Attacks")
    ) {
      return "Lightning";
    }
  } else if (uniqueName === "Yriel's Fostering") {
    if (
      hasStat(
        item,
        "Projectiles from Attacks have #% chance to Maim on Hit while\nyou have a Bestial Minion",
      )
    ) {
      return "Maim";
    } else if (
      hasStat(
        item,
        "Projectiles from Attacks have #% chance to Poison on Hit while\nyou have a Bestial Minion",
      )
    ) {
      return "Poison";
    } else if (
      hasStat(
        item,
        "Projectiles from Attacks have #% chance to inflict Bleeding on Hit while\nyou have a Bestial Minion",
      )
    ) {
      return "Bleeding";
    }
  } else if (uniqueName === "Doryani's Invitation") {
    if (hasStat(item, "#% increased Global Physical Damage")) {
      return "Physical";
    } else if (hasStat(item, "#% increased Fire Damage")) {
      return "Fire";
    } else if (hasStat(item, "#% increased Cold Damage")) {
      return "Cold";
    } else if (hasStat(item, "#% increased Lightning Damage")) {
      return "Lightning";
    }
  } else if (uniqueName === "Impresence") {
    if (hasStat(item, "Adds # to # Cold Damage")) {
      return "Cold";
    } else if (hasStat(item, "Adds # to # Chaos Damage")) {
      return "Chaos";
    } else if (hasStat(item, "Adds # to # Fire Damage")) {
      return "Fire";
    } else if (hasStat(item, "Adds # to # Lightning Damage")) {
      return "Lightning";
    } else if (hasStat(item, "Adds # to # Physical Damage")) {
      return "Physical";
    }
  } else if (uniqueName === "Voices") {
    const passives = item.statsByType.find(
      (m) => m.stat.ref === "Adds # Small Passive Skills which grant nothing",
    );
    const roll = passives?.sources[0]?.contributes?.value;
    if (roll === 7) {
      return "7 passives";
    } else if (roll === 5) {
      return "5 passives";
    } else if (roll === 3) {
      return "3 passives";
    }
  } else if (uniqueName === "The First Crest") {
    if (
      hasStat(
        item,
        "Aureus Coins are converted to Experience upon defeating the Herald of the Scourge",
      )
    ) {
      return "Experience";
    } else if (
      hasStat(
        item,
        "Aureus Coins are converted to Relics upon defeating the Herald of the Scourge",
      )
    ) {
      return "Relics";
    } else if (
      hasStat(
        item,
        "Aureus Coins are converted to Tainted Currency upon defeating the Herald of the Scourge",
      )
    ) {
      return "Tainted Currency";
    }
  }
  return null;
}
