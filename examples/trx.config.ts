import { ghana, nigeria } from "@/config/markets";
import type { ShopConfigInput } from "@/config/schema";
import { envSiteUrl } from "@/lib/site-url";

/**
 * Native TRX on Tron, internal chainId 728126428 (core lists it under the Tron system address id).
 * Buys deliver over NEAR Intents (core needs NEAR_INTENTS_ENABLED); core's floor is $10 of USDC sent.
 * Sells stay off until core takes the Tron refund address on merchant sells.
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
  brand: {
    accent: "#EB0029",
    accentText: "#FFFFFF",
    heroBg: "#FFFFFF",
    overridePrimary: true,
    headline: "Buy TRX",
  },
  countries: {
    default: "GH",
    list: [
      ghana({ caps: { minFiat: 150, maxFiat: 2900 } }),
      nigeria({ caps: { minFiat: 16000, maxFiat: 5000000 } }),
    ],
  },
  sell: { enabled: false },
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
