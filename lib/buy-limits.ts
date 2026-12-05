/**
 * Live buy limits. Core is the authority: its range for the currency AND the shop token (that
 * token's own liquidity range and admin cap). Config only adds a route floor (minFiat) or an
 * explicit stricter max (hardMaxFiat). The widget config and the order route both read this.
 */
import type { ShopConfig } from "@/config/schema";
import type { ShopToken } from "@/lib/shop-tokens";
import { getRampBuyLimits, type MorapayCallContext } from "@/lib/morapay/ramp";
import { MorapayApiError, asMorapayApiError } from "@/lib/morapay/client";
import { configBuyCaps, mergeBuyRange, type FiatRange } from "@/lib/quote-amount-bounds";

/** Fresh core answers are reused this long (same order as other config calls). */
export const BUY_LIMITS_TTL_MS = 60_000;
/** On a failed read, the last core range is used while younger than this; then buys fail closed. */
export const BUY_LIMITS_STALE_MS = 15 * 60_000;

export type LiveBuyRange =
  | { ok: true; range: FiatRange; stale: boolean }
  | { ok: false; error: MorapayApiError };

const cache = new Map<string, { at: number; range: FiatRange }>();
const inflight = new Map<string, Promise<LiveBuyRange>>();

export function __resetBuyLimitsCache() {
  cache.clear();
  inflight.clear();
}

export function buysUnavailableError(currency?: string): MorapayApiError {
  return new MorapayApiError({
    code: "limits.unavailable",
    message: `${currency ? `${currency.toUpperCase()} buys` : "Buys"} are unavailable right now. Try again shortly.`,
    status: 503,
  });
}

/** Core's own "no provider can take a buy" answer (GHS): shown as is, never replaced by a cached range. */
function isCoreBuysUnavailable(err: { status: number; message: string }): boolean {
  return err.status === 503 && /buys are unavailable/i.test(err.message);
}

async function readCore(currency: string, token: Pick<ShopToken, "ticker" | "chainId">, ctx: MorapayCallContext) {
  try {
    return await getRampBuyLimits(currency, { symbol: token.ticker, chainId: token.chainId }, ctx);
  } catch (err) {
    // Core does not list this token for limits (e.g. a coming-soon token): its plain currency range.
    if (asMorapayApiError(err)?.status === 400) return getRampBuyLimits(currency, undefined, ctx);
    throw err;
  }
}

/** Core's buy range for one currency and token: cached 60 s; last good range on a failed read. */
export async function coreBuyLimits(
  currency: string,
  token: Pick<ShopToken, "ticker" | "chainId">,
  ctx: MorapayCallContext = {},
  now = Date.now,
): Promise<LiveBuyRange> {
  const cur = currency.toUpperCase();
  const key = `${cur}:${token.ticker.toUpperCase()}:${token.chainId}`;
  const hit = cache.get(key);
  if (hit && now() - hit.at < BUY_LIMITS_TTL_MS) return { ok: true, range: hit.range, stale: false };
  const pending = inflight.get(key);
  if (pending) return pending;

  const run = (async (): Promise<LiveBuyRange> => {
    try {
      const range = await readCore(cur, token, ctx);
      cache.set(key, { at: now(), range });
      return { ok: true, range, stale: false };
    } catch (err) {
      const core = asMorapayApiError(err);
      if (core && isCoreBuysUnavailable(core)) {
        cache.delete(key);
        return { ok: false, error: new MorapayApiError(core) };
      }
      const last = cache.get(key);
      if (last && now() - last.at < BUY_LIMITS_STALE_MS) return { ok: true, range: last.range, stale: true };
      return { ok: false, error: buysUnavailableError(cur) };
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, run);
  return run;
}

/** The range a buy of `token` in `currency` must sit in now: core's, narrowed by config. */
export async function liveBuyRange(
  shop: Pick<ShopConfig, "countries">,
  token: Pick<ShopToken, "ticker" | "chainId" | "buyCaps">,
  currency: string,
  ctx: MorapayCallContext = {},
): Promise<LiveBuyRange> {
  const core = await coreBuyLimits(currency, token, ctx);
  if (!core.ok) return core;
  const range = mergeBuyRange(core.range, configBuyCaps(shop, currency, token));
  if (!range) return { ok: false, error: buysUnavailableError(currency) };
  return { ok: true, range, stale: core.stale };
}
