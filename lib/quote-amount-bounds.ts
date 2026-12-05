import { belowMinimumAmountMessage } from "@/lib/quote-client-message";
import type { ShopConfig } from "@/config/schema";
import type { ShopToken } from "@/lib/shop-tokens";

export type FiatRange = { minFiat: number; maxFiat: number };

/** What a shop config may add to core's range: a route floor, and (opt-in only) a stricter max. */
export type ConfigBuyCaps = { minFiat?: number; hardMaxFiat?: number };

/** The config caps that apply to one buy: the country's, then the token's own for that currency. */
export function configBuyCaps(
  shop: Pick<ShopConfig, "countries">,
  currency: string,
  token?: Pick<ShopToken, "buyCaps">,
): ConfigBuyCaps[] {
  const cur = currency.toUpperCase();
  const country = shop.countries.list.find((c) => c.currency.toUpperCase() === cur);
  return [country?.caps, token?.buyCaps?.[cur]].filter((c): c is ConfigBuyCaps => c != null);
}

/**
 * Core's range, narrowed by config: min = the highest of core's min and any config floor; max =
 * core's max unless a config sets `hardMaxFiat` lower. Always inside core's range. Null when the
 * floors leave nothing (no buy possible in that currency now).
 */
export function mergeBuyRange(core: FiatRange, caps: ConfigBuyCaps[]): FiatRange | null {
  let minFiat = core.minFiat;
  let maxFiat = core.maxFiat;
  for (const c of caps) {
    if (c.minFiat != null) minFiat = Math.max(minFiat, c.minFiat);
    if (c.hardMaxFiat != null) maxFiat = Math.min(maxFiat, c.hardMaxFiat);
  }
  return minFiat <= maxFiat ? { minFiat, maxFiat } : null;
}

/** Refusal for a buy amount outside the live range; null when inside (or not a number). */
export function buyAmountRangeError(
  amount: string,
  currency: string,
  range: FiatRange,
): { code: string; message: string; status: number } | null {
  const amountNum = Number(amount);
  if (!Number.isFinite(amountNum)) return null;
  const cur = currency.toUpperCase();
  if (amountNum < range.minFiat) {
    return { code: "amount.below_min", message: belowMinimumAmountMessage(range.minFiat, cur), status: 400 };
  }
  if (amountNum > range.maxFiat) {
    return { code: "amount.above_max", message: `Amount must be at most ${range.maxFiat} ${cur}.`, status: 400 };
  }
  return null;
}
