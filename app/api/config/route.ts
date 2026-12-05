import { getShopConfig, getCachedRampConfig, getHealth, offeredShopTokens } from "@/lib/shop-runtime";
import { mergeCountries } from "@/lib/merge-methods";
import { liveBuyRange, type LiveBuyRange } from "@/lib/buy-limits";
import { clientIp } from "@/lib/ratelimit";
import { jsonOk, jsonErr } from "@/lib/api-response";
import { detectCountry } from "@/lib/geo";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const shop = getShopConfig();
    const live = await getCachedRampConfig();
    const health = await getHealth();
    const url = new URL(req.url);
    const detected = detectCountry({
      queryCountry: url.searchParams.get("country"),
      headers: req.headers,
      config: shop,
    });

    // Primary first. An extra token is listed only in the directions core offers it right now.
    const offered = (await offeredShopTokens()).filter(
      (t) => t.primary || t.comingSoon || t.buyAvailable || t.sellAvailable,
    );

    // Live buy range per buyable token and currency: core's /ramp/limits for that token (cached
    // 60 s), narrowed by config floors. The order route enforces the same numbers.
    const currencies = [
      ...new Set(shop.countries.list.filter((c) => c.enabled).map((c) => c.currency.toUpperCase())),
    ];
    const buyable = health.fallback ? [] : offered.filter((t) => t.buyAvailable && !t.comingSoon);
    const ctx = { buyerIp: clientIp(req.headers) };
    const ranges = new Map<string, Record<string, LiveBuyRange>>(
      await Promise.all(
        buyable.map(async (t) => {
          const entries = await Promise.all(
            currencies.map(async (cur) => [cur, await liveBuyRange(shop, t, cur, ctx)] as const),
          );
          return [t.ticker, Object.fromEntries(entries)] as const;
        }),
      ),
    );
    const openTicker = offered.find((t) => !t.comingSoon && t.buyAvailable)?.ticker;
    const countries = mergeCountries(shop, live, "buy", openTicker ? ranges.get(openTicker) : undefined);

    const tokens = offered
      .map((t) => ({
        ticker: t.ticker,
        comingSoon: t.comingSoon,
        name: t.name,
        label: t.label,
        hint: t.hint,
        chainId: t.chainId,
        chainName: t.chainName,
        contract: t.contract,
        decimals: t.decimals,
        logo: t.logo,
        buy: t.buyAvailable,
        sell: t.sellAvailable,
        ...rangeFields(ranges.get(t.ticker)),
        sellMinToken: t.sellMinToken,
        sellMaxToken: t.sellMaxToken,
      }));

    return jsonOk({
      shopId: shop.shopId,
      token: {
        name: shop.token.name,
        ticker: shop.token.ticker,
        chainId: shop.token.chainId,
        contract: shop.token.contract,
        decimals: shop.token.decimals,
        logo: shop.token.logo,
      },
      tokens,
      sellEnabled: shop.sell.enabled,
      brand: {
        accent: shop.brand.accent,
        headline: shop.brand.headline,
        subline: shop.brand.subline,
      },
      defaultCountry: shop.countries.default,
      detectedCountry: detected.code,
      detectedNote: detected.note,
      countries,
      fallback: health.fallback,
      fallbackReason: health.reason,
      setupRequired: health.setupRequired === true,
      merchantSigning: health.merchantSigning,
      fees: shop.fees,
      telegram: {
        deskUrl: shop.telegram.deskUrl,
        communityUrl: shop.telegram.communityUrl,
      },
    });
  } catch (err) {
    return jsonErr(err, 500);
  }
}

/** A token's live buy range per currency, and why a currency can't be bought right now. */
function rangeFields(byCurrency: Record<string, LiveBuyRange> | undefined) {
  if (!byCurrency) return {};
  const buyLimits: Record<string, { minFiat: number; maxFiat: number }> = {};
  const buyUnavailable: Record<string, string> = {};
  for (const [cur, r] of Object.entries(byCurrency)) {
    if (r.ok) buyLimits[cur] = r.range;
    else buyUnavailable[cur] = r.error.message;
  }
  return { buyLimits, ...(Object.keys(buyUnavailable).length ? { buyUnavailable } : {}) };
}
