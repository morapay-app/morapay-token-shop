import { describe, expect, it } from "vitest";
import trx from "@/examples/trx.config";
import xrp from "@/examples/xrp.config";
import { ShopConfigSchema, lintShopConfig } from "@/config/schema";
import { getChain } from "@/config/chains";
import { chainKindSpec } from "@/config/chain-kinds";
import { merchantCoreTokenAddress } from "@/lib/morapay/core-token";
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
