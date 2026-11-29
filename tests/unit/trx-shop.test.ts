import { describe, expect, it } from "vitest";
import trx from "@/examples/trx.config";
import xrp from "@/examples/xrp.config";
import { ShopConfigSchema, lintShopConfig } from "@/config/schema";
import { getChain } from "@/config/chains";
import { chainKindSpec } from "@/config/chain-kinds";
import { merchantCoreTokenAddress } from "@/lib/morapay/core-token";
import { isTokenSupported, type RampConfig } from "@/lib/morapay/ramp";
import { isValidTronAddress, validateWalletAddress } from "@/lib/validate/address";

describe("TRX shop", () => {
  it("is a valid transaction-only shop for native TRX on Tron, buy in GHS and NGN", () => {
    const shop = ShopConfigSchema.parse(trx);
    expect(lintShopConfig(trx)).toEqual([]);
    expect(shop.layout).toBe("transaction-only");
    expect(shop.token).toMatchObject({ ticker: "TRX", chainId: 728126428, decimals: 6 });
    expect(shop.countries.list.map((c) => c.currency)).toEqual(["GHS", "NGN"]);
    expect(getChain(728126428)?.kind).toBe("tron");
  });

  it("also offers USDT (TRC-20) on Tron for buys, sent to core with its contract", () => {
    const usdt = ShopConfigSchema.parse(trx).extraTokens.find((t) => t.ticker === "USDT");
    expect(usdt).toMatchObject({ chainId: 728126428, contract: "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t", decimals: 6 });
    expect(usdt?.buy.enabled).toBe(true);
    expect(usdt?.sell.enabled).toBe(true);
    expect(merchantCoreTokenAddress(728126428, "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t")).toBe("TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t");
  });

  it("a TRX listing does not make USDT on Tron supported, and the other way round", () => {
    const only = (symbol: string, tokenAddress: string) =>
      ({ supportedOnrampTargets: [{ chainId: 728126428, symbol, tokenAddress }] }) as unknown as RampConfig;
    const USDT = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
    expect(isTokenSupported(only("TRX", "native"), 728126428, trx.token.contract)).toBe(true);
    expect(isTokenSupported(only("TRX", "native"), 728126428, USDT)).toBe(false);
    expect(isTokenSupported(only("USDT", USDT), 728126428, USDT)).toBe(true);
    expect(isTokenSupported(only("USDT", USDT), 728126428, trx.token.contract)).toBe(false);
  });

  it("other shops keep the full layout", () => {
    expect(ShopConfigSchema.parse(xrp).layout).toBe("full");
  });

  it("sends native TRX to core without a token address (core resolves it from the symbol)", () => {
    expect(chainKindSpec(getChain(728126428)).native?.listedSymbol).toBe("TRX");
    expect(merchantCoreTokenAddress(728126428, trx.token.contract)).toBeUndefined();
  });

  it("validates Tron addresses with their checksum", () => {
    expect(isValidTronAddress("TLa2f6VPqDgRE67v1736s7bJ8Ray5wYjU7")).toBe(true);
    expect(isValidTronAddress("TLa2f6VPqDgRE67v1736s7bJ8Ray5wYjU8")).toBe(false);
    expect(isValidTronAddress("0x2527d02599ba641c19fea793cd0f167589a0f10d")).toBe(false);
    expect(validateWalletAddress("TLa2f6VPqDgRE67v1736s7bJ8Ray5wYjU7", 728126428)).toEqual({
      ok: true,
      normalized: "TLa2f6VPqDgRE67v1736s7bJ8Ray5wYjU7",
    });
    expect(validateWalletAddress(trx.token.contract, 728126428, trx.token.contract).ok).toBe(false);
    expect(validateWalletAddress("rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe", 728126428).ok).toBe(false);
  });
});

describe("TRX shop sells", () => {
  it("sends the customer's own Tron wallet as the refund address, only on Tron", async () => {
    const { buildInitiateOfframpPayload } = await import("@/lib/morapay/ramp");
    const tron = buildInitiateOfframpPayload({
      currency: "NGN", token_amount: "110", wallet_address: "TLa2f6VPqDgRE67v1736s7bJ8Ray5wYjU7",
      source_chain_id: 728126428, source_token_symbol: "USDT", source_token_address: "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t",
    });
    expect(tron.refundAddress).toBe("TLa2f6VPqDgRE67v1736s7bJ8Ray5wYjU7");
    expect(tron.sourceTokenAddress).toBe("TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t");
    const base = buildInitiateOfframpPayload({
      currency: "NGN", token_amount: "10", wallet_address: "0x2527d02599ba641c19fea793cd0f167589a0f10d",
      source_chain_id: 8453, source_token_symbol: "USDC",
    });
    expect(base.refundAddress).toBeUndefined();
  });
});
