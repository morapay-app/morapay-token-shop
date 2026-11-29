import { describe, expect, it } from "vitest";
import { chipAmounts } from "@/components/BuyWidget/AmountStep";

describe("quick amount chips", () => {
  it("keep presets inside the limits", () => {
    expect(chipAmounts([50, 100, 200, 500], { minFiat: 50, maxFiat: 2900 })).toEqual([50, 100, 200, 500]);
  });
  it("start at the minimum when presets sit below it", () => {
    expect(chipAmounts([50, 100, 200, 500], { minFiat: 150, maxFiat: 2900 })).toEqual([150, 300, 600, 1500]);
    expect(chipAmounts([50, 100, 200, 500], { minFiat: 350, maxFiat: 2900 })).toEqual([350, 700, 1400]);
    expect(chipAmounts([5000, 10000, 25000, 50000], { minFiat: 16000, maxFiat: 5000000 })).toEqual([16000, 32000, 64000, 160000]);
  });
  it("leave presets alone without limits", () => {
    expect(chipAmounts([1, 2], undefined)).toEqual([1, 2]);
  });
});
