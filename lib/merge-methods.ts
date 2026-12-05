import type { ShopConfig, PaymentMethod, CountryConfig } from "@/config/schema";
import type { RampConfig } from "@/lib/morapay/ramp";
import type { FiatRange } from "@/lib/quote-amount-bounds";
import type { LiveBuyRange } from "@/lib/buy-limits";

export type MergedMethod = PaymentMethod & {
  selectable: boolean;
  comingSoon: boolean;
};

export type MergedCountry = {
  code: string;
  currency: string;
  enabledInConfig: boolean;
  liveSupported: boolean;
  selectable: boolean;
  quickAmounts?: number[];
  caps?: CountryConfig["caps"];
  methods: MergedMethod[];
  /** Live range for the shop's open token: core's /ramp/limits, narrowed by config floors. */
  buyLimits?: FiatRange;
  /** Set instead of buyLimits while core cannot take buys in this currency (or limits can't be read). */
  buyUnavailable?: string;
};

function corridorFor(live: RampConfig, currency: string) {
  const cur = currency.toLowerCase();
  return live.fiatCorridors.find((c) => c.currency.toLowerCase() === cur);
}

/**
 * Method is selectable only if config.enabled AND currency in live
 * supportedCurrencies AND method kind in corridor onrampPaymentMethods.
 */
export function mergeCountries(
  shop: ShopConfig,
  live: RampConfig | null,
  direction: "buy" | "sell" = "buy",
  /** Live buy range per currency (upper-case) for the open token; never the config caps alone. */
  liveBuy?: Record<string, LiveBuyRange>,
): MergedCountry[] {
  const supported = new Set(
    (live?.supportedCurrencies ?? []).map((c) => c.toLowerCase()),
  );

  return shop.countries.list.map((country) => {
    const corridor = live ? corridorFor(live, country.currency) : undefined;
    const liveSupported = supported.has(country.currency.toLowerCase());
    const methodList =
      direction === "buy"
        ? corridor?.onrampPaymentMethods ?? []
        : corridor?.offrampPayoutMethods ?? [];
    const liveMethods = new Set(methodList.map((m) => m.toLowerCase()));

    const methods: MergedMethod[] = country.methods.map((m) => {
      const kindLive = liveMethods.has(m.kind);
      const selectable =
        country.enabled && m.enabled && liveSupported && kindLive;
      return {
        ...m,
        selectable,
        comingSoon: !selectable,
      };
    });

    const buyRange = liveBuy?.[country.currency.toUpperCase()];

    return {
      code: country.code,
      currency: country.currency,
      enabledInConfig: country.enabled,
      liveSupported,
      selectable: country.enabled && liveSupported,
      quickAmounts: country.quickAmounts,
      caps: country.caps,
      methods,
      ...(buyRange?.ok ? { buyLimits: buyRange.range } : {}),
      ...(buyRange && !buyRange.ok ? { buyUnavailable: buyRange.error.message } : {}),
    };
  });
}
