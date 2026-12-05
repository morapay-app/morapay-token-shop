/**
 * Live buy limits: core's /ramp/limits per currency AND shop token is the range; config adds only
 * floors (or an opt-in stricter max). The widget config and the order route read the same range;
 * the order route fails closed when core's range can't be read (never the old config caps).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

process.env.SHOP_ID = "trx";

const USDT = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
const WALLET = "TLa2f6VPqDgRE67v1736s7bJ8Ray5wYjU7";
const GHS_DOWN = "GHS buys are unavailable right now. Try again shortly.";

type Range = { minFiat: number; maxFiat: number };

const core = vi.hoisted(() => ({
  /** Core's live buy range per "CUR:TICKER" (as GET /ramp/limits?currency&token&network answers). */
  limits: {} as Record<string, Range>,
  /** Throw this instead of answering. */
  fail: null as null | { status: number; message: string; code?: string },
  getRampBuyLimits: vi.fn(),
  getQuote: vi.fn(),
  initiateOnramp: vi.fn(),
}));

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/morapay/merchant-config", () => ({
  merchantSigningEnabled: () => true,
  getMerchantConfigStatus: () => ({ ready: true }),
}));
vi.mock("@/lib/morapay/ramp", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/morapay/ramp")>();
  const { MorapayApiError } = await import("@/lib/morapay/client");
  core.getRampBuyLimits.mockImplementation(async (currency: string, token?: { symbol: string; chainId: number }) => {
    if (core.fail) throw new MorapayApiError(core.fail);
    const hit = core.limits[`${currency}:${token?.symbol ?? ""}`];
    if (!hit) throw new MorapayApiError({ code: "ramp.validation", message: "Unknown token", status: 400 });
    return hit;
  });
  return {
    ...actual,
    getRampConfig: async () => ({
      supportedCurrencies: ["GHS", "NGN"],
      fiatCorridors: [
        // The corridor's own (stale) range must no longer cap anything.
        { currency: "ghs", buyLimits: { minFiat: 50, maxFiat: 2900 }, onrampPaymentMethods: ["mobile_money"], offrampPayoutMethods: [] },
        { currency: "ngn", onrampPaymentMethods: ["bank_transfer"], offrampPayoutMethods: [] },
      ],
      supportedOnrampTargets: [
        { chainId: 728126428, symbol: "TRX", tokenAddress: "native", decimals: 6 },
        { chainId: 728126428, symbol: "USDT", tokenAddress: USDT, decimals: 6 },
      ],
      supportedOfframpSources: [],
    }),
    getRampBuyLimits: core.getRampBuyLimits,
    getQuote: core.getQuote,
    initiateOnramp: core.initiateOnramp,
    listTransactions: async () => [],
    sendMobileMoney: vi.fn(),
    confirmOnramp: vi.fn(),
  };
});

beforeEach(async () => {
  const { __resetRateLimitMemory } = await import("@/lib/ratelimit");
  __resetRateLimitMemory();
  delete process.env.UPSTASH_REDIS_REST_URL;
  core.fail = null;
  core.limits = {
    "GHS:TRX": { minFiat: 20, maxFiat: 9900 },
    "NGN:TRX": { minFiat: 3000, maxFiat: 5_000_000 },
    "GHS:USDT": { minFiat: 20, maxFiat: 5000 },
    "NGN:USDT": { minFiat: 3000, maxFiat: 5_000_000 },
    "GHS:": { minFiat: 20, maxFiat: 9900 },
  };
  core.getRampBuyLimits.mockClear();
  core.getQuote.mockReset().mockResolvedValue({
    quoteId: "q1",
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    input: { amount: "100", currency: "GHS" },
    output: { amount: "100", currency: "TRX" },
  });
  core.initiateOnramp.mockReset().mockResolvedValue({ merchantReference: "morapay_trx1", momoPromptSent: true });
});
afterEach(() => vi.resetModules());

async function order(fiatAmount: string, token?: string, currency = "GHS") {
  const { POST } = await import("@/app/api/orders/route");
  const res = await POST(
    new Request("https://trx.morapay.shop/api/orders", {
      method: "POST",
      headers: { "x-forwarded-for": "203.0.113.9", "content-type": "application/json" },
      body: JSON.stringify({
        fiatAmount,
        currency,
        country: currency === "GHS" ? "GH" : "NG",
        methodId: currency === "GHS" ? "momo_mtn" : "bank_transfer",
        methodKind: currency === "GHS" ? "mobile_money" : "bank_transfer",
        phoneNumber: "0244123456",
        walletAddress: WALLET,
        ...(token ? { token } : {}),
      }),
    }),
  );
  return { status: res.status, json: await res.json() };
}

describe("coreBuyLimits", () => {
  it("asks core for the shop token on its chain, and reuses the answer for 60 s", async () => {
    const { coreBuyLimits } = await import("@/lib/buy-limits");
    let t = 1_000_000;
    const now = () => t;
    const usdt = { ticker: "USDT", chainId: 728126428 };
    expect(await coreBuyLimits("ghs", usdt, {}, now)).toEqual({ ok: true, range: { minFiat: 20, maxFiat: 5000 }, stale: false });
    expect(core.getRampBuyLimits).toHaveBeenLastCalledWith("GHS", { symbol: "USDT", chainId: 728126428 }, {});
    t += 30_000;
    await coreBuyLimits("GHS", usdt, {}, now);
    expect(core.getRampBuyLimits).toHaveBeenCalledTimes(1);
    t += 31_000;
    core.limits["GHS:USDT"] = { minFiat: 20, maxFiat: 4000 };
    expect(await coreBuyLimits("GHS", usdt, {}, now)).toMatchObject({ ok: true, range: { maxFiat: 4000 } });
    expect(core.getRampBuyLimits).toHaveBeenCalledTimes(2);
  });

  it("falls back to core's plain currency range when core does not list the token for limits", async () => {
    const { coreBuyLimits } = await import("@/lib/buy-limits");
    expect(await coreBuyLimits("GHS", { ticker: "PI", chainId: 31415926 })).toMatchObject({ ok: true, range: { minFiat: 20, maxFiat: 9900 } });
    expect(core.getRampBuyLimits).toHaveBeenLastCalledWith("GHS", undefined, {});
  });

  it("on a failed read uses the last core range while recent, then fails closed", async () => {
    const { coreBuyLimits, BUY_LIMITS_TTL_MS, BUY_LIMITS_STALE_MS } = await import("@/lib/buy-limits");
    let t = 5_000_000;
    const now = () => t;
    const trx = { ticker: "TRX", chainId: 728126428 };
    await coreBuyLimits("GHS", trx, {}, now);
    core.fail = { status: 502, message: "Could not reach the payment service." };
    t += BUY_LIMITS_TTL_MS + 1;
    expect(await coreBuyLimits("GHS", trx, {}, now)).toEqual({ ok: true, range: { minFiat: 20, maxFiat: 9900 }, stale: true });
    t += BUY_LIMITS_STALE_MS;
    const closed = await coreBuyLimits("GHS", trx, {}, now);
    expect(closed.ok).toBe(false);
    if (!closed.ok) expect(closed.error).toMatchObject({ status: 503, message: GHS_DOWN });
    const never = await coreBuyLimits("NGN", trx, {}, now);
    expect(never.ok).toBe(false);
  });

  it("core's GHS outage answer is shown as is and drops the cached range", async () => {
    const { coreBuyLimits, BUY_LIMITS_TTL_MS } = await import("@/lib/buy-limits");
    let t = 9_000_000;
    const now = () => t;
    const trx = { ticker: "TRX", chainId: 728126428 };
    await coreBuyLimits("GHS", trx, {}, now);
    core.fail = { status: 503, code: "provider.unavailable", message: GHS_DOWN };
    t += BUY_LIMITS_TTL_MS + 1;
    const res = await coreBuyLimits("GHS", trx, {}, now);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatchObject({ status: 503, code: "provider.unavailable", message: GHS_DOWN });
  });
});

describe("order route enforces core's live range", { timeout: 30_000 }, () => {
  it("takes a TRX buy above the old 2900 cap, inside core's range", async () => {
    expect((await order("9000")).status).toBe(200);
    expect(core.initiateOnramp).toHaveBeenCalledTimes(1);
  });

  it("refuses outside core's range, with the range in the message", async () => {
    const over = await order("9950");
    expect(over).toMatchObject({ status: 400, json: { code: "amount.above_max", message: "Amount must be between 150 and 9900 GHS." } });
    // TRX's route floor (150) still applies above core's min (20).
    expect((await order("100")).json).toMatchObject({ code: "amount.below_min", message: "Amount must be between 150 and 9900 GHS." });
    expect(core.initiateOnramp).not.toHaveBeenCalled();
    expect(core.getQuote).not.toHaveBeenCalled();
  });

  it("uses the chosen token's own range (USDT: core max 5000, config floor 350)", async () => {
    expect((await order("6000", "USDT")).json).toMatchObject({ message: "Amount must be between 350 and 5000 GHS." });
    expect(core.getRampBuyLimits).toHaveBeenCalledWith("GHS", { symbol: "USDT", chainId: 728126428 }, expect.anything());
    expect((await order("6000")).status).toBe(200);
    expect(core.initiateOnramp).toHaveBeenLastCalledWith(expect.objectContaining({ target_token_symbol: "TRX" }), expect.anything());
  });

  it("fails closed when core's limits can't be read", async () => {
    core.fail = { status: 504, message: "The request timed out. Please try again." };
    const res = await order("500");
    expect(res).toMatchObject({ status: 503, json: { message: GHS_DOWN } });
    expect(core.initiateOnramp).not.toHaveBeenCalled();
  });

  it("surfaces core's message while GHS buys are unavailable", async () => {
    core.fail = { status: 503, code: "provider.unavailable", message: GHS_DOWN };
    expect(await order("500")).toMatchObject({ status: 503, json: { message: GHS_DOWN } });
    expect(core.initiateOnramp).not.toHaveBeenCalled();
  });

  it("refuses a currency that is not the chosen country's", async () => {
    const { POST } = await import("@/app/api/orders/route");
    const res = await POST(
      new Request("https://trx.morapay.shop/api/orders", {
        method: "POST",
        headers: { "x-forwarded-for": "203.0.113.9", "content-type": "application/json" },
        body: JSON.stringify({
          fiatAmount: "20000",
          currency: "NGN",
          country: "GH",
          methodId: "momo_mtn",
          methodKind: "mobile_money",
          phoneNumber: "0244123456",
          walletAddress: WALLET,
        }),
      }),
    );
    expect(res.status).toBe(400);
  });
});

describe("/api/config serves the live range", { timeout: 30_000 }, () => {
  it("per token and currency, and the open token's range on each country", async () => {
    const { GET } = await import("@/app/api/config/route");
    const json = await (await GET(new Request("https://trx.morapay.shop/api/config"))).json();
    const gh = json.data.countries.find((c: { code: string }) => c.code === "GH");
    expect(gh.buyLimits).toEqual({ minFiat: 150, maxFiat: 9900 });
    const byTicker = Object.fromEntries(json.data.tokens.map((t: { ticker: string }) => [t.ticker, t]));
    expect(byTicker.TRX.buyLimits).toEqual({ GHS: { minFiat: 150, maxFiat: 9900 }, NGN: { minFiat: 16000, maxFiat: 5_000_000 } });
    expect(byTicker.USDT.buyLimits).toEqual({ GHS: { minFiat: 350, maxFiat: 5000 }, NGN: { minFiat: 36000, maxFiat: 5_000_000 } });
  });

  it("marks a currency unavailable with core's message instead of a range", async () => {
    core.fail = { status: 503, code: "provider.unavailable", message: GHS_DOWN };
    const { GET } = await import("@/app/api/config/route");
    const json = await (await GET(new Request("https://trx.morapay.shop/api/config"))).json();
    const gh = json.data.countries.find((c: { code: string }) => c.code === "GH");
    expect(gh.buyLimits).toBeUndefined();
    expect(gh.buyUnavailable).toBe(GHS_DOWN);
    expect(json.data.tokens[0].buyUnavailable.GHS).toBe(GHS_DOWN);
  });
});

describe("quote route uses the same range", { timeout: 30_000 }, () => {
  it("refuses above core's token max before quoting", async () => {
    const { POST } = await import("@/app/api/quote/route");
    const res = await POST(
      new Request("https://trx.morapay.shop/api/quote", {
        method: "POST",
        headers: { "x-forwarded-for": "203.0.113.9", "content-type": "application/json" },
        body: JSON.stringify({ action: "ONRAMP", inputAmount: "6000", inputCurrency: "GHS", token: "USDT" }),
      }),
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "amount.above_max", message: "Amount must be at most 5000 GHS." });
    expect(core.getQuote).not.toHaveBeenCalled();
  });
});
