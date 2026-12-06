import { ghana, nigeria } from "@/config/markets";
import type { ShopConfigInput } from "@/config/schema";
import { envSiteUrl } from "@/lib/site-url";

/**
 * Native TRX and USDT (TRC-20) on Tron, internal chainId 728126428 (core lists it under the Tron system address id).
 * Buys deliver over NEAR Intents (core needs NEAR_INTENTS_ENABLED); core's floor is $10 of USDC sent.
 * Sells: the customer's own Tron wallet is the refund address; the swap leg needs about $105 or more.
 */
const trxConfig = {
  shopId: "trx",
  siteUrl: envSiteUrl("https://trx.morapay.shop"),
  layout: "transaction-only",
  token: {
    name: "TRX",
    ticker: "TRX",
    chainId: 728126428,
    contract: "T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb",
    decimals: 6,
    logo: "/brand/trx/logo.svg",
    description: "Buy TRX on Tron with mobile money or bank transfer.",
    explorerTokenUrl: "https://tronscan.org/",
  },
  extraTokens: [
    {
      name: "Tether USD",
      ticker: "USDT",
      chainId: 728126428,
      contract: "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t",
      decimals: 6,
      logo: "/brand/trx/usdt.svg",
      description: "Buy USDT on Tron with mobile money or bank transfer.",
      explorerTokenUrl: "https://tronscan.org/#/token20/TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t",
      label: "USDT · Tron",
      buy: {
        enabled: true,
        // Route floor: core's $20 NEAR Intents minimum for USDT on Tron, with headroom; core sets the max.
        caps: {
          GHS: { minFiat: 350 },
          NGN: { minFiat: 36000 },
        },
      },
      sell: { enabled: true, minToken: 110, maxToken: 5000 },
    },
  ],
  brand: {
    accent: "#EB0029",
    favicon: "/brand/trx/favicon.svg",
    accentText: "#FFFFFF",
    heroBg: "#FFFFFF",
    overridePrimary: true,
    headline: "Buy TRX",
  },
  countries: {
    default: "GH",
    list: [
      // Route floors for TRX (core's $10 NEAR Intents minimum, with headroom); core sets the max.
      ghana({ caps: { minFiat: 150 } }),
      nigeria({ caps: { minFiat: 16000 } }),
    ],
  },
  sell: { enabled: true, minToken: 370, maxToken: 16000 },
  fees: { showFeeLine: true },
  telegram: {
    deskUrl: "https://t.me/morapay",
  },
  attribution: { utmSource: "trx" },
  socials: {},
  altBuyLinks: [],
  faqExtra: [],
  analytics: {},
} satisfies ShopConfigInput;

export default trxConfig;
