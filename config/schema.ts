import { z } from "zod";
import { getChain } from "./chains";
import { chainKindSpec, isNativeAsset } from "./chain-kinds";

const hexColor = z.string().regex(/^#([0-9a-f]{6})$/i);

export const CultureBlockSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("quote"),
    text: z.string().min(1).max(280),
    by: z.string().max(80).optional(),
  }),
  z.object({
    type: z.literal("blurb"),
    title: z.string().min(1).max(80),
    body: z.string().min(1).max(420),
  }),
  z.object({
    type: z.literal("pulse"),
    label: z.string().min(1).max(60),
    detail: z.string().min(1).max(160),
    href: z.string().url().optional(),
  }),
  z.object({
    type: z.literal("post"),
    title: z.string().min(1).max(100),
    body: z.string().min(1).max(320),
    source: z.string().max(40).optional(),
    href: z.string().url().optional(),
  }),
  z.object({
    type: z.literal("cta"),
    label: z.string().min(1).max(60),
    href: z.string().url(),
  }),
]);

export const PaymentMethodSchema = z.object({
  id: z.string(),
  kind: z.enum(["mobile_money", "bank_transfer", "card"]),
  label: z.string(),
  enabled: z.boolean(),
  networkProvider: z.string().optional(),
  institutionCode: z.string().optional(),
  phonePrefixes: z.array(z.string()).optional(),
  logo: z.string().optional(),
});

export const CountrySchema = z.object({
  code: z.string().length(2),
  currency: z.string().length(3),
  enabled: z.boolean(),
  quickAmounts: z.array(z.number()).optional(),
  /**
   * Narrows core's live buy range (GET /ramp/limits), never widens it. Core's max applies unless
   * `hardMaxFiat` opts in to a stricter one; `minFiat` is a floor for a route minimum.
   */
  caps: z
    .object({
      minFiat: z.number().positive().optional(),
      hardMaxFiat: z.number().positive().optional(),
      dailyMaxFiat: z.number().optional(),
    })
    .strict()
    .optional(),
  methods: z.array(PaymentMethodSchema),
});

export const TokenSchema = z.object({
  name: z.string().min(1),
  ticker: z.string().min(1),
  chainId: z.number().int(),
  contract: z.string().min(1),
  decimals: z.number().int(),
  logo: z.string(),
  description: z.string().max(280),
  explorerTokenUrl: z.string().url().optional(),
  /** Shown in the picker as "soon", never selectable; buys and sells are refused. */
  comingSoon: z.boolean().optional(),
});

/** Per-token buy floor / opt-in stricter max, inside core's live range for that token. */
const FiatCapsSchema = z
  .object({ minFiat: z.number().positive().optional(), hardMaxFiat: z.number().positive().optional() })
  .strict();

export const ExtraTokenSchema = TokenSchema.extend({
  /** Short picker label (e.g. "PCM · Optimism"). Defaults to the ticker. */
  label: z.string().min(1).max(24).optional(),
  /** Tooltip under the picker: chain, wallet type. */
  hint: z.string().max(160).optional(),
  buy: z
    .object({
      enabled: z.boolean().default(true),
      /** Per-currency floor / stricter max (e.g. { GHS: { minFiat } }); narrows core's range for this token. */
      caps: z.record(z.string().length(3), FiatCapsSchema).default({}),
    })
    .default({ enabled: true, caps: {} }),
  sell: z
    .object({
      enabled: z.boolean().default(true),
      minToken: z.number().positive().optional(),
      maxToken: z.number().positive().optional(),
    })
    .default({ enabled: true }),
});

/** Contract shape must match the chain kind (0x… on EVM, the native id on XRPL / Pi). */
function checkTokenContract(
  token: z.infer<typeof TokenSchema>,
  path: (string | number)[],
  ctx: z.RefinementCtx,
  requireKnownChain = false,
): void {
  const chain = getChain(token.chainId);
  if (!chain) {
    if (requireKnownChain) ctx.addIssue({ code: "custom", message: `Unknown chain ${token.chainId}`, path: [...path, "chainId"] });
    return;
  }
  const contract = token.contract;
  if (chain.kind === "evm" && !/^0x[a-fA-F0-9]{40}$/.test(contract)) {
    ctx.addIssue({
      code: "custom",
      message: "EVM token.contract must be a 0x-prefixed 20-byte hex address",
      path: [...path, "contract"],
    });
  }
  const spec = chainKindSpec(chain);
  const native = spec.native;
  if (native && !isNativeAsset(spec, contract) && spec.tokens?.contract.test(contract)) return;
  if (native) {
    if (contract.toLowerCase() !== native.contract.toLowerCase()) {
      ctx.addIssue({
        code: "custom",
        message: `${native.label} native asset token.contract must be "${native.contract}"`,
        path: [...path, "contract"],
      });
    }
    if (native.decimals != null && token.decimals !== native.decimals) {
      ctx.addIssue({
        code: "custom",
        message: `${native.label} uses ${native.decimals} decimals`,
        path: [...path, "decimals"],
      });
    }
  }
}

export const ShopConfigSchema = z
  .object({
    shopId: z.string().regex(/^[a-z0-9-]{2,40}$/),
    siteUrl: z.string().url(),
    token: TokenSchema,
    /**
     * More tokens this shop offers beside `token` (picker in buy and sell; `token` stays the
     * default). Omit for a single-token shop. Server routes only ever use these entries.
     */
    extraTokens: z.array(ExtraTokenSchema).max(4).default([]),
    brand: z.object({
      accent: hexColor,
      accentText: z.string().optional(),
      heroBg: z.string().optional(),
      heroImage: z.string().optional(),
      /** Public path to favicon (e.g. /brand/wikicat/favicon.ico). Omit to auto-detect public/brand/<shopId>/favicon.ico. */
      favicon: z.string().regex(/^\//).optional(),
      /** Theme: see config/themes.ts. Omit for the culture stage (when set) or the classic hero. */
      layoutVariant: z
        .enum(["default", "culture", "wikicat", "simple", "pi"])
        .optional(),
      /** Share image design. Omit for the generic one. */
      ogImage: z.enum(["xrp", "pi"]).optional(),
      overridePrimary: z.boolean().default(false),
      headline: z.string().default("Buy ${ticker} with mobile money or bank"),
      subline: z.string().optional(),
    }),
    /**
     * `transaction-only`: home and /sell show only the buy/sell card, centred, with no hero,
     * stage, sections or footer. `full` (default) is the normal shop page.
     */
    layout: z.enum(["full", "transaction-only"]).default("full"),
    /** Replaces the community defaults in lib/shop-copy.ts. */
    copy: z
      .object({
        /** FAQ: "What is this?" */
        about: z.string().optional(),
        /** FAQ: "Who runs this site?" */
        operator: z.string().optional(),
        /** Risk disclaimer. */
        risk: z.string().optional(),
      })
      .default({}),
    countries: z.object({
      default: z.string().length(2),
      list: z.array(CountrySchema).min(1),
    }),
    sell: z.object({
      enabled: z.boolean().default(false),
      minToken: z.number().optional(),
      maxToken: z.number().optional(),
    }),
    fees: z.object({
      showFeeLine: z.boolean().default(true),
      note: z.string().optional(),
    }),
    /** Shown in the Terms and Privacy pages. Defaults: the token community, and Morapay's contact email. */
    legal: z
      .object({
        operatorName: z.string().min(1).max(120).optional(),
        contactEmail: z.string().email().optional(),
      })
      .default({}),
    telegram: z.object({
      deskUrl: z.string().url(),
      communityUrl: z.string().url().optional(),
      supportHandle: z.string().optional(),
    }),
    attribution: z.object({
      referralCode: z
        .string()
        .regex(/^MP-[A-Z0-9]{6}$/)
        .optional(),
      utmSource: z.string().optional(),
    }),
    socials: z.record(z.string(), z.string().url()).default({}),
    altBuyLinks: z
      .array(
        z.object({
          label: z.string(),
          url: z.string().url(),
          note: z.string().optional(),
        }),
      )
      .default([]),
    /**
     * Token-culture rails around the buy widget. When set, the shop stage
     * reads as that token's page (story, quotes, market pulse, posts) instead
     * of a generic Morapay shell. Reusable for every shop.
     */
    culture: z
      .object({
        enabled: z.boolean().default(true),
        homeUrl: z.string().url().optional(),
        stageBg: z.string().optional(),
        stageText: z.string().optional(),
        accent: hexColor.optional(),
        brandLine: z.string().min(1),
        roar: z.string().optional(),
        marquee: z.array(z.string()).default([]),
        visual: z.string().optional(),
        left: z.array(CultureBlockSchema).default([]),
        right: z.array(CultureBlockSchema).default([]),
      })
      .optional(),
    faqExtra: z
      .array(z.object({ q: z.string(), a: z.string() }))
      .default([]),
    analytics: z
      .object({ plausibleDomain: z.string().optional() })
      .default({}),
  })
  .superRefine((cfg, ctx) => {
    cfg.countries.list.forEach((country, index) => {
      const caps = country.caps;
      if (caps?.minFiat != null && caps.hardMaxFiat != null && caps.minFiat > caps.hardMaxFiat) {
        ctx.addIssue({ code: "custom", message: `${country.code} minFiat is above hardMaxFiat`, path: ["countries", "list", index, "caps"] });
      }
    });
    for (const country of cfg.countries.list) {
      if (!country.enabled) continue;
      for (const method of country.methods) {
        if (method.enabled && !country.enabled) {
          ctx.addIssue({
            code: "custom",
            message: `Method ${method.id} enabled in disabled country ${country.code}`,
            path: ["countries", "list"],
          });
        }
      }
    }
    if (!cfg.telegram.deskUrl) {
      ctx.addIssue({
        code: "custom",
        message: "telegram.deskUrl is required",
        path: ["telegram", "deskUrl"],
      });
    }

    checkTokenContract(cfg.token, ["token"], ctx);
    const tickers = new Set([cfg.token.ticker.toUpperCase()]);
    cfg.extraTokens.forEach((extra, index) => {
      checkTokenContract(extra, ["extraTokens", index], ctx, true);
      const ticker = extra.ticker.toUpperCase();
      if (tickers.has(ticker)) {
        ctx.addIssue({ code: "custom", message: `Ticker ${ticker} is listed twice`, path: ["extraTokens", index, "ticker"] });
      }
      tickers.add(ticker);
      const { minToken, maxToken } = extra.sell;
      if (minToken != null && maxToken != null && minToken > maxToken) {
        ctx.addIssue({ code: "custom", message: "sell.minToken is above sell.maxToken", path: ["extraTokens", index, "sell"] });
      }
      for (const [currency, caps] of Object.entries(extra.buy.caps)) {
        if (caps.minFiat != null && caps.hardMaxFiat != null && caps.minFiat > caps.hardMaxFiat) {
          ctx.addIssue({ code: "custom", message: `${currency} minFiat is above hardMaxFiat`, path: ["extraTokens", index, "buy", "caps", currency] });
        }
      }
    });
  });

export type ShopConfig = z.infer<typeof ShopConfigSchema>;
export type ShopConfigInput = z.input<typeof ShopConfigSchema>;
export type ShopTokenConfig = z.infer<typeof TokenSchema>;
export type ExtraTokenConfig = z.infer<typeof ExtraTokenSchema>;
export type PaymentMethod = z.infer<typeof PaymentMethodSchema>;
export type CountryConfig = z.infer<typeof CountrySchema>;

/** Banned marketing words (section 12). */
export const BANNED_COPY = [
  "moon",
  "100x",
  "guaranteed",
  "profit",
  "get rich",
  "risk-free",
  "to the moon",
  "pump",
  "lambo",
  "don't miss out",
  "last chance",
] as const;

export function lintCopy(text: string): string[] {
  const lower = text.toLowerCase();
  return BANNED_COPY.filter((w) => lower.includes(w));
}

export function lintShopConfig(cfg: ShopConfigInput): string[] {
  const cultureBlobs =
    cfg.culture == null
      ? []
      : [
          cfg.culture.brandLine,
          cfg.culture.roar ?? "",
          ...(cfg.culture.marquee ?? []),
          ...(cfg.culture.left ?? []).flatMap((b) => cultureBlockText(b)),
          ...(cfg.culture.right ?? []).flatMap((b) => cultureBlockText(b)),
        ];
  const blobs: string[] = [
    cfg.token.description,
    ...(cfg.extraTokens ?? []).flatMap((t) => [t.description, t.label ?? "", t.hint ?? ""]),
    cfg.brand.headline ?? "",
    cfg.brand.subline ?? "",
    cfg.copy?.about ?? "",
    cfg.copy?.operator ?? "",
    cfg.copy?.risk ?? "",
    ...(cfg.faqExtra ?? []).flatMap((f) => [f.q, f.a]),
    ...cultureBlobs,
  ];
  const hits: string[] = [];
  for (const blob of blobs) {
    hits.push(...lintCopy(blob));
  }
  return [...new Set(hits)];
}

function cultureBlockText(
  block: z.input<typeof CultureBlockSchema>,
): string[] {
  switch (block.type) {
    case "quote":
      return [block.text, block.by ?? ""];
    case "blurb":
      return [block.title, block.body];
    case "pulse":
      return [block.label, block.detail];
    case "post":
      return [block.title, block.body, block.source ?? ""];
    case "cta":
      return [block.label];
  }
}

export type CultureBlock = z.infer<typeof CultureBlockSchema>;
