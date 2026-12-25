import { afterEach, expect, it, vi } from "vitest";
import { setupTests } from "@specs/vitest.setup";
import { init, itemCatalogue } from "@/assets/data";
import { catalogueItem, comparisonKey, indexCatalogue, searchCatalogue } from "@/assets/data/item-catalogue";
import { ItemCategory, ItemRarity, parseClipboard } from "@/parser";
import { createVirtualItem } from "@/parser/ParsedItem";
import { AppConfig } from "@/web/Config";
import { Host } from "@/web/background/IPC";
import { getDynamicIcon } from "@/web/background/ImageFetcher";
import { useLeagues } from "@/web/background/Leagues";
import { usePoeninja } from "@/web/background/Prices";
import { useTradeData } from "@/web/background/TradeData";
import { createFilters } from "@/web/price-check/filters/create-item-filters";
import { createTradeRequest } from "@/web/price-check/trade/pathofexile-trade";
import { getDetailsId } from "@/web/price-check/trends/getDetailsId";

const challenge = "Conquerors of Wraeclast";
const hc = "HC " + challenge;
const leagues = [challenge, hc, "Standard", "Hardcore"];
function leagueResponse(ids = leagues) {
  return Response.json({ result: ids.map(id => ({ id, realm: "poe2", text: id })) });
}

const proxy = vi.mocked(Host.proxy);
afterEach(() => proxy.mockReset());

it.each([
  [undefined, challenge],
  ["Return of the Ancients", challenge],
  ["Standard", "Standard"],
  [hc, hc],
  ["Custom (PL77825)", "Custom (PL77825)"],
])("selects the live league while preserving a valid choice (%s)", async (leagueId, expected) => {
  setupTests({ leagueId });
  proxy.mockImplementation(async () => leagueResponse());
  const state = useLeagues();
  await state.load();
  expect(proxy).toHaveBeenCalledWith("www.pathofexile.com/api/trade2/data/leagues");
  expect(state.selectedId.value).toBe(expected);
});

it("finds the challenge league if permanent and hardcore listings come first", async () => {
  setupTests();
  proxy.mockResolvedValueOnce(leagueResponse(["Hardcore", "Standard", hc, challenge]));
  await useLeagues().load();
  expect(AppConfig().leagueByGame?.poe2).toBe(challenge);
});

it("looks for art for new items in the selected league", async () => {
  setupTests({ leagueId: challenge });
  proxy.mockImplementation(async () => Response.json({ result: [] }));
  await getDynamicIcon("Crimson Iron", "ITEM");
  expect(proxy).toHaveBeenCalledWith(
    "www.pathofexile.com/api/trade2/search/poe2/Conquerors%20of%20Wraeclast",
    expect.objectContaining({ method: "POST" }),
  );
  AppConfig().leagueId = hc;
  await getDynamicIcon("Crimson Iron", "ITEM");
  expect(proxy).toHaveBeenLastCalledWith(
    "www.pathofexile.com/api/trade2/search/poe2/HC%20Conquerors%20of%20Wraeclast",
    expect.anything(),
  );
});

it("normalizes signed rolls and zero-width spaces in live trade fallback stats", async () => {
  setupTests();
  const stat = { id: "explicit.stat_test", text: "+# to Level of all \u200bDagger Skills" };
  proxy.mockImplementation(async url => Response.json({
    result: String(url).endsWith("/stats")
      ? [{ id: "explicit", entries: [stat] }]
      : [{ entries: [{ type: "Glass Shank" }] }],
  }));
  const trade = useTradeData().forGame("poe2");
  await trade.load(true);
  expect(trade.tradeStatData.value.get("# to Level of all Dagger Skills")?.explicit).toEqual([stat.id]);
});

it("compares exact PoE2 unique bases and preserves legacy discriminators on trade", async () => {
  setupTests();
  await init("en");
  const { entries, uniquesByBase } = itemCatalogue.value;
  const index = indexCatalogue(entries.values(), uniquesByBase);
  const name = "Winter's Bite";
  expect(searchCatalogue(index.filter(row => row.item.refName === name), "rune")).toHaveLength(0);
  expect(searchCatalogue(index, "winters bi").filter(item => item.refName === name)).toHaveLength(1);
  const versions = searchCatalogue(index, name).filter(item => item.refName === name);
  expect(versions.map(item => item.unique?.base).sort()).toEqual(["Glass Shank", "Runeforged Glass Shank"]);
  expect(new Set(versions.map(item => comparisonKey(item, "poe2"))).size).toBe(2);
  expect(new Set(versions.map(item => comparisonKey(item, "poe1"))).size).toBe(1);
  expect(searchCatalogue(index, "winters bite runeforged")[0]?.unique?.base).toBe("Runeforged Glass Shank");

  const legacy = searchCatalogue(index, "beetlebite legacy velour").find(item => item.unique?.base === "Velour Shoes")!;
  expect(legacy.tradeDisc).toBe("legacy");
  const item = parseClipboard(["Item Class: Boots", "Rarity: Unique", legacy.name, legacy.unique!.base].join("\n"))._unsafeUnwrap();
  expect(getDetailsId(item)?.variant).toBe("Velour Shoes");
  const filters = createFilters(item, {
    league: challenge, useEn: true, exact: true, currency: undefined, listingType: "any",
    collapseListings: "app", activateStockFilter: false, autoFillEmptyAugmentSockets: false,
  });
  expect(createTradeRequest(filters, [], item).query).toMatchObject({
    name: { option: "Beetlebite", discriminator: "legacy" },
    type: { option: "Velour Shoes", discriminator: "legacy" },
  });
});

it("quotes Conquerors currencies, lineage gems and variants in the chosen economy", async () => {
  setupTests({ leagueId: hc });
  await init("en");
  const divine = "Metadata/Items/Currency/CurrencyModValues";
  const offers = [
    ["Metadata/Items/Currency/ConquerorsReforgeWeaponLow", "Crimson Iron", "ITEM"],
    ["Metadata/Items/Currency/ConquerorsReforgeVampireJewel", "Bloodstone of Sevira", "ITEM"],
    ["Metadata/Items/Currency/Conquerors/MarakethKey", "Sevira's Second Signet", "ITEM"],
    ["Metadata/Items/SoulCores/RuneOfTheAncients16", "Rune of Liberation", "ITEM"],
    ["Metadata/Items/Gems/SupportGemSevirasMalice", "Sevira's Malice", "GEM"],
    ["Metadata/Items/Gem/SupportGemFreezefork", "Sin's Lament", "GEM"],
  ];
  const type = "UniqueFlasks";
  const name = "Cradle of Blood";
  const variant = "Anemic Flask";
  const detailsId = "cradle-of-blood-anemic-flask";
  proxy.mockImplementation(async input => {
    const url = String(input);
    if (url.endsWith("/data/leagues")) return leagueResponse();
    if (url.startsWith("web.poecdn.com/")) {
      return Response.json({ markets: [challenge, hc].flatMap(league => offers.map(([id]) => ({
        league, market_pair: [divine, id], volume_traded: { [divine]: league === hc ? 1 : 5, [id]: 10 },
      }))) });
    }
    if (url.endsWith("/namespaceMap.json")) {
      return Response.json({ schemaVersion: 1, map: [{ ns: "UNIQUE", cx: false, url: "unique-flasks", type }] });
    }
    return Response.json({ itemOverviews: [{ type, lines: [
      { name, variant, primaryValue: 2, detailsId, sparkline: { totalChange: 0, data: [] } },
    ] }] });
  });
  await useLeagues().load();
  const market = usePoeninja();
  await market.forceLoad();
  for (const [, name, ns] of offers) {
    expect(itemCatalogue.value.exchange.has(name), name).toBe(true);
    expect(market.findPriceByQuery({ ns, name }), name).toMatchObject({ cx: true, primaryValue: 0.1 });
  }
  const flask = createVirtualItem({
    category: ItemCategory.Flask, rarity: ItemRarity.Unique,
    info: { ...catalogueItem({ name, namespace: "UNIQUE" }), unique: { base: variant } },
  });
  expect(proxy).toHaveBeenCalledWith("api.exiledexchange2.dev/proxy/leaguehc/overviewData.json", expect.anything());
  expect(market.findPriceByQuery(getDetailsId(flask)!)).toMatchObject({
    primaryValue: 2, url: "https://poe.ninja/poe2/economy/conquerorsofwraeclasthc/unique-flasks/" + detailsId,
  });
  const tablet = createVirtualItem({
    category: ItemCategory.Tablet, rarity: ItemRarity.Rare,
    info: catalogueItem({ name: "Ritual Tablet", namespace: "ITEM" }),
  });
  expect(getDetailsId(tablet)).toEqual({ ns: "ITEM", name: "Ritual Tablet", variant: "Rare" });
});
