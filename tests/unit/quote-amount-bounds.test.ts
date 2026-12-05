import { describe, expect, it } from "vitest";
import { buyAmountRangeError, configBuyCaps, mergeBuyRange } from "@/lib/quote-amount-bounds";
import { ShopConfigSchema } from "@/config/schema";
import { findShopToken } from "@/lib/shop-tokens";
import milanConfig from "@/examples/milan.config";
import trxConfig from "@/examples/trx.config";

const milan = ShopConfigSchema.parse(milanConfig);
const trx = ShopConfigSchema.parse(trxConfig);

describe("mergeBuyRange (core is the authority)", () => {
  it("core's max wins: config carries no max by default", () => {
    expect(mergeBuyRange({ minFiat: 20, maxFiat: 9900 }, configBuyCaps(milan, "GHS"))).toEqual({ minFiat: 20, maxFiat: 9900 });
    expect(mergeBuyRange({ minFiat: 20, maxFiat: 5740 }, [{ minFiat: 10 }])).toEqual({ minFiat: 20, maxFiat: 5740 });
  });

  it("a config min is a floor above core's min", () => {
    expect(mergeBuyRange({ minFiat: 20, maxFiat: 9900 }, configBuyCaps(trx, "GHS"))).toEqual({ minFiat: 150, maxFiat: 9900 });
    const usdt = findShopToken(trx, "USDT")!;
    expect(mergeBuyRange({ minFiat: 20, maxFiat: 9900 }, configBuyCaps(trx, "GHS", usdt))).toEqual({ minFiat: 350, maxFiat: 9900 });
    expect(mergeBuyRange({ minFiat: 3000, maxFiat: 5_000_000 }, configBuyCaps(trx, "NGN", usdt))).toEqual({
      minFiat: 36000,
      maxFiat: 5_000_000,
    });
  });

  it("an explicit hardMaxFiat caps lower, never higher than core", () => {
    expect(mergeBuyRange({ minFiat: 20, maxFiat: 9900 }, [{ hardMaxFiat: 1000 }])).toEqual({ minFiat: 20, maxFiat: 1000 });
    expect(mergeBuyRange({ minFiat: 20, maxFiat: 250 }, [{ hardMaxFiat: 1000 }])).toEqual({ minFiat: 20, maxFiat: 250 });
    expect(mergeBuyRange({ minFiat: 20, maxFiat: 9900 }, [{ hardMaxFiat: 5000 }, { hardMaxFiat: 2000 }])).toEqual({
      minFiat: 20,
      maxFiat: 2000,
    });
  });

  it("null when the floor sits above core's max", () => {
    expect(mergeBuyRange({ minFiat: 20, maxFiat: 250 }, [{ minFiat: 350 }])).toBeNull();
  });
});

describe("config caps schema", () => {
  it("refuses a bare maxFiat (it no longer caps) and a floor above hardMaxFiat", () => {
    const gh = milanConfig.countries.list[0]!;
    const withCaps = (caps: unknown) =>
      ShopConfigSchema.safeParse({ ...milanConfig, countries: { ...milanConfig.countries, list: [{ ...gh, caps }] } }).success;
    expect(withCaps({ minFiat: 50 })).toBe(true);
    expect(withCaps({ minFiat: 50, hardMaxFiat: 1000 })).toBe(true);
    expect(withCaps({ minFiat: 50, maxFiat: 2900 })).toBe(false);
    expect(withCaps({ minFiat: 2000, hardMaxFiat: 1000 })).toBe(false);
  });

  it("no shop config carries a stale max", async () => {
    for (const name of ["amem", "griot", "ipod", "milan", "pi", "trx", "wikicat", "xrp"]) {
      const shop = ShopConfigSchema.parse((await import(`@/examples/${name}.config.ts`)).default);
      for (const c of shop.countries.list) expect(c.caps?.hardMaxFiat).toBeUndefined();
      for (const t of shop.extraTokens) for (const caps of Object.values(t.buy.caps)) expect(caps.hardMaxFiat).toBeUndefined();
    }
  });
});

describe("buyAmountRangeError", () => {
  const range = { minFiat: 20, maxFiat: 5740 };
  it("returns below-min copy from the live range", () => {
    expect(buyAmountRangeError("10", "ghs", range)).toMatchObject({
      code: "amount.below_min",
      message: "Enter at least 20 GHS.",
      status: 400,
    });
  });
  it("refuses above core's max", () => {
    expect(buyAmountRangeError("6000", "GHS", range)).toMatchObject({ code: "amount.above_max", message: "Amount must be at most 5740 GHS." });
  });
  it("accepts amounts within the range", () => {
    expect(buyAmountRangeError("3000", "GHS", range)).toBeNull();
  });
});
