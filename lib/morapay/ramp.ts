import { z } from "zod";
import { walletAddressesEqual } from "@/lib/validate/address";
import { getChain } from "@/config/chains";
import { chainKindSpec, isNativeAsset } from "@/config/chain-kinds";
import { merchantCoreTokenAddress } from "@/lib/morapay/core-token";
import { morapayFetch } from "./client";
import {
  mergeOfframpDeposit,
  offrampDepositError,
  parseOfframpDeposit,
  type OfframpDeposit,
} from "./offramp-deposit";

export const OnrampTargetSchema = z.object({
  chainId: z.number(),
  chainCode: z.string().optional(),
  symbol: z.string(),
  tokenAddress: z.string(),
  decimals: z.number(),
  /** Admin-listed tokens carry per-direction switches; absent = both directions. */
  buyEnabled: z.boolean().optional(),
  sellEnabled: z.boolean().optional(),
});

export const FiatCorridorSchema = z.object({
  currency: z.string(),
  country: z.string().optional(),
  buyLimits: z
    .object({
      minFiat: z.number(),
      maxFiat: z.number(),
    })
    .optional(),
  onrampPaymentMethods: z.array(z.string()).default([]),
  offrampPayoutMethods: z.array(z.string()).default([]),
});

export const RampConfigSchema = z.object({
  supportedCurrencies: z.array(z.string()).default([]),
  fiatCorridors: z.array(FiatCorridorSchema).default([]),
  supportedOnrampTargets: z.array(OnrampTargetSchema).default([]),
  supportedOfframpSources: z.array(OnrampTargetSchema).default([]),
  limits: z
    .object({
      sell: z
        .object({
          token: z.string().optional(),
          minToken: z.number().optional(),
          maxToken: z.number().optional(),
        })
        .optional(),
    })
    .optional(),
});

export type RampConfig = z.infer<typeof RampConfigSchema>;

export const QuoteSchema = z.object({
  quoteId: z.string(),
  expiresAt: z.string(),
  exchangeRate: z.string().optional(),
  /** Settlement value of the order in US dollars, after fees. */
  usdValue: z.string().optional(),
  basePrice: z.union([z.string(), z.number()]).optional(),
  input: z.object({
    amount: z.string(),
    currency: z.string(),
  }),
  output: z.object({
    amount: z.string(),
    currency: z.string(),
    chain: z.string().optional(),
  }),
  fees: z
    .object({
      networkFee: z.union([z.string(), z.number()]).optional(),
      platformFee: z.union([z.string(), z.number()]).optional(),
      totalFee: z.union([z.string(), z.number()]).optional(),
    })
    .optional(),
  feeCapture: z.unknown().optional(),
});

export type Quote = z.infer<typeof QuoteSchema>;

export const InstitutionSchema = z.object({
  code: z.string(),
  name: z.string(),
  kind: z.enum(["bank", "mobile_money"]).or(z.string()),
});

export const BanksResponseSchema = z.object({
  currency: z.string().optional(),
  country: z.string().optional(),
  institutions: z.array(InstitutionSchema).default([]),
});

const MERCHANT_RAMP = "/api/v1/merchant/ramp";

export type MorapayCallContext = {
  buyerIp?: string;
};

function normalizeRampConfig(data: unknown): RampConfig {
  const raw = data as Record<string, unknown>;
  if (raw.supportedOnrampTargets) return RampConfigSchema.parse(data);
  return RampConfigSchema.parse({
    supportedCurrencies:
      (raw.supportedCurrencies as string[]) ??
      // Merchant v1 /ramp/config returns `currencies` (public ramp used `supportedCurrencies`).
      (raw.currencies as string[]) ??
      (Array.isArray(raw.corridors)
        ? (raw.corridors as { currency: string }[]).map((c) => c.currency)
        : undefined) ??
      [],
    fiatCorridors: raw.fiatCorridors ?? raw.corridors ?? [],
    supportedOnrampTargets: raw.supportedOnrampTargets ?? raw.onrampTargets ?? [],
    supportedOfframpSources: raw.supportedOfframpSources ?? [],
    limits: raw.limits,
  });
}

export type RampTransaction = Record<string, unknown> & {
  merchantReference?: unknown;
  merchant_reference?: unknown;
  status?: unknown;
  bankDeposit?: unknown;
  bank_deposit?: unknown;
  payment?: unknown;
  paymentInstructions?: unknown;
  depositAddress?: unknown;
  deposit_address?: unknown;
  deposit?: unknown;
  destinationWallet?: unknown;
};

function normalizeTransaction(tx: Record<string, unknown>): RampTransaction {
  const reference = tx.reference ?? tx.merchantReference ?? tx.merchant_reference;
  return {
    ...tx,
    merchantReference: reference,
    merchant_reference: reference,
    status: tx.status ?? tx.state,
    fromAmount: tx.fromAmount ?? tx.fiatAmount ?? tx.amount,
    fiatAmount: tx.fiatAmount ?? tx.amount,
    fiatCurrency: tx.fiatCurrency ?? tx.currency,
    wallet_address: tx.wallet_address ?? tx.destinationWallet,
  };
}

export async function getRampConfig(ctx: MorapayCallContext = {}): Promise<RampConfig> {
  const data = await morapayFetch<unknown>(`${MERCHANT_RAMP}/config`, {
    buyerIp: ctx.buyerIp,
  });
  const raw = (data ?? {}) as Record<string, unknown>;
  if (raw.supportedOnrampTargets || raw.onrampTargets) {
    return normalizeRampConfig(data);
  }
  // Merchant v1 /ramp/config has no token list: buy targets / sell sources come from
  // GET /ramp/tokens (same hub asset list the public ramp exposed as supportedOnrampTargets).
  const tokens = await morapayFetch<unknown>(`${MERCHANT_RAMP}/tokens`, {
    buyerIp: ctx.buyerIp,
  });
  const list = Array.isArray(tokens) ? tokens : [];
  return normalizeRampConfig({
    ...raw,
    supportedCurrencies: raw.supportedCurrencies ?? raw.currencies ?? [],
    supportedOnrampTargets: list,
    supportedOfframpSources: raw.supportedOfframpSources ?? list,
  });
}

const RampBuyLimitsSchema = z.object({
  buy: z.object({ minFiat: z.coerce.number().nonnegative(), maxFiat: z.coerce.number().positive() }),
});

/**
 * Core's live buy range for one currency (GET /ramp/limits). With a token (ticker + chain id) core
 * narrows it to that token's own liquidity range and admin cap: the same numbers its quotes and
 * orders enforce. Throws MorapayApiError (core answers 503 while no GHS provider can take a buy).
 */
export async function getRampBuyLimits(
  currency: string,
  token?: { symbol: string; chainId: number },
  ctx: MorapayCallContext = {},
): Promise<{ minFiat: number; maxFiat: number }> {
  const data = await morapayFetch<unknown>(`${MERCHANT_RAMP}/limits`, {
    searchParams: {
      currency: currency.toUpperCase(),
      token: token?.symbol.toUpperCase(),
      network: token ? String(token.chainId) : undefined,
    },
    buyerIp: ctx.buyerIp,
    timeoutMs: 10_000,
  });
  const { buy } = RampBuyLimitsSchema.parse(data);
  return { minFiat: buy.minFiat, maxFiat: buy.maxFiat };
}

export async function getBanks(currency: string, ctx: MorapayCallContext = {}) {
  const data = await morapayFetch<unknown>(`${MERCHANT_RAMP}/banks`, {
    searchParams: { currency: currency.toLowerCase() },
    buyerIp: ctx.buyerIp,
  });
  return BanksResponseSchema.parse(data);
}

const AccountNameSchema = z.object({ account_name: z.string() });

/** Name on a Nigerian bank account (NUBAN). Core's route is public and unsigned. */
export async function resolveBankAccountName(
  input: { accountNumber: string; bankCode: string },
  ctx: MorapayCallContext = {},
): Promise<string> {
  const data = await morapayFetch<unknown>("/api/public/ramp/banks/resolve", {
    searchParams: { account_number: input.accountNumber, bank_code: input.bankCode },
    buyerIp: ctx.buyerIp,
    requireSigning: false,
    timeoutMs: 15_000,
  });
  return AccountNameSchema.parse(data).account_name.trim();
}

/**
 * Token-shop quote: signed POST /api/v1/quotes/checkout (Morapay quotes API).
 * Fiat-only merchant ramp quote does not return per-token payout rows.
 */
export async function getQuote(
  input: {
    action: "ONRAMP" | "OFFRAMP";
    inputAmount: string;
    inputCurrency: string;
    outputCurrency: string;
    chain: string | number;
    /** Token contract (buy target / sell source) — disambiguates symbols across chains. */
    tokenAddress?: string;
  },
  ctx: MorapayCallContext = {},
): Promise<Quote> {
  if (input.action === "ONRAMP") {
    // Server-priced buy quote from the merchant ramp pricing engine (signed). The legacy
    // /api/v1/quotes/checkout route is not exposed on api.morapay.io.
    const targetTokenAddress =
      input.tokenAddress != null && input.tokenAddress !== ""
        ? merchantCoreTokenAddress(Number(input.chain), input.tokenAddress)
        : undefined;
    const body = {
      direction: "onramp",
      currency: input.inputCurrency.toLowerCase(),
      amount: String(input.inputAmount),
      targetChainId: Number(input.chain),
      targetTokenSymbol: input.outputCurrency.toUpperCase(),
      ...(targetTokenAddress ? { targetTokenAddress } : {}),
    };
    const data = await morapayFetch<Record<string, unknown>>(
      `${MERCHANT_RAMP}/quote`,
      { method: "POST", body, buyerIp: ctx.buyerIp },
    );
    const target = (data.target ?? {}) as Record<string, unknown>;
    const estimated = target.estimatedAmount;
    if (estimated == null || String(estimated) === "") {
      throw new Error("No buy quote for this token and chain.");
    }
    return QuoteSchema.parse({
      quoteId: String(data.quoteId ?? data.id ?? `onramp_${Date.now()}`),
      expiresAt: String(
        data.expiresAt ?? new Date(Date.now() + 5 * 60_000).toISOString(),
      ),
      exchangeRate:
        typeof data.rateLabel === "string" ? data.rateLabel : undefined,
      ...(data.usdValue != null && String(data.usdValue) !== "" ? { usdValue: String(data.usdValue) } : {}),
      input: {
        amount: String(data.customerAmount ?? data.amount ?? input.inputAmount),
        currency: input.inputCurrency.toUpperCase(),
      },
      output: {
        amount: String(estimated),
        currency: String(target.symbol ?? input.outputCurrency).toUpperCase(),
        chain: String(target.chainId ?? input.chain),
      },
      feeCapture: data.merchantFee ?? undefined,
    });
  }

  const sourceTokenAddress =
    input.tokenAddress != null
      ? merchantCoreTokenAddress(Number(input.chain), input.tokenAddress)
      : undefined;
  const body = {
    direction: "offramp",
    currency: input.outputCurrency.toLowerCase(),
    amount: String(input.inputAmount),
    // Merchant ramp quote: a sell's token is the *source* asset.
    sourceTokenSymbol: input.inputCurrency.toUpperCase(),
    sourceChainId: Number(input.chain),
    ...(sourceTokenAddress ? { sourceTokenAddress } : {}),
  };
  const data = await morapayFetch<Record<string, unknown>>(
    `${MERCHANT_RAMP}/quote`,
    { method: "POST", body, buyerIp: ctx.buyerIp },
  );
  return QuoteSchema.parse({
    quoteId: String(data.quoteId ?? data.id ?? "offramp_quote"),
    expiresAt: String(
      data.expiresAt ?? new Date(Date.now() + 5 * 60_000).toISOString(),
    ),
    input: {
      amount: String(input.inputAmount),
      currency: input.inputCurrency.toUpperCase(),
    },
    output: {
      amount: String(data.customerAmount ?? data.quotedAmount ?? data.amount ?? "0"),
      currency: input.outputCurrency.toUpperCase(),
      chain: String(input.chain),
    },
    feeCapture: data.merchantFee,
  });
}

export function buildQuoteBody(input: {
  action: "ONRAMP" | "OFFRAMP";
  inputAmount: string;
  inputCurrency: string;
  outputCurrency: string;
  chain: string | number;
}) {
  return {
    action: input.action,
    inputAmount: String(input.inputAmount),
    inputCurrency: input.inputCurrency.toUpperCase(),
    outputCurrency: input.outputCurrency.toUpperCase(),
    chain: String(input.chain),
  };
}

export type InitiateOnrampBody = {
  currency: string;
  fiat_amount: string;
  payout_wallet_address: string;
  wallet_address: string;
  customer_name?: string;
  customer_email?: string;
  client_channel: "browser";
  target_chain_id: string;
  target_token_symbol: string;
  target_token_address?: string;
  quoted_to_amount: string;
  phone_number?: string;
  network_provider?: string;
  referral_code?: string;
  turnstileToken?: string;
  payment_method?: "mobile_money" | "bank_transfer" | "bank" | "card";
  /** XRPL destination tag for exchange / tagged receive addresses */
  payout_destination_tag?: number;
  /** The customer confirmed the destination is their smart-contract wallet (core still refuses plain contracts). */
  allow_contract_recipient?: boolean;
  /** NGN bank buys: the paying account (required by core). */
  payer_bank_code?: string;
  payer_account_number?: string;
};

export function buildInitiateOnrampPayload(
  body: InitiateOnrampBody,
): Record<string, unknown> {
  const paymentMethod =
    body.payment_method === "bank_transfer" || body.payment_method === "bank"
      ? "bank"
      : body.payment_method === "card"
        ? "card"
        : "mobile_money";

  const targetTokenAddress =
    body.target_token_address != null && body.target_token_address !== ""
      ? merchantCoreTokenAddress(
          Number(body.target_chain_id),
          body.target_token_address,
        )
      : undefined;

  const payload: Record<string, unknown> = {
    currency: body.currency.toLowerCase(),
    amount: body.fiat_amount,
    destinationWallet: body.payout_wallet_address,
    walletAddress: body.wallet_address,
    paymentMethod,
    phoneNumber: body.phone_number,
    networkProvider: body.network_provider,
    customerName: body.customer_name,
    customerEmail: body.customer_email,
    clientChannel: body.client_channel,
    targetChainId: body.target_chain_id,
    targetTokenSymbol: body.target_token_symbol,
    ...(targetTokenAddress ? { targetTokenAddress } : {}),
    quotedToAmount: body.quoted_to_amount,
    referralCode: body.referral_code,
    turnstileToken: body.turnstileToken,
    ...(body.allow_contract_recipient === true ? { allowContractRecipient: true } : {}),
    shopId: process.env.SHOP_ID,
  };

  if (body.payer_bank_code && body.payer_account_number) {
    payload.payerBankCode = body.payer_bank_code;
    payload.payerAccountNumber = body.payer_account_number;
  }

  if (body.payout_destination_tag != null) {
    payload.payoutDestinationTag = body.payout_destination_tag;
  }

  return payload;
}

export async function initiateOnramp(
  body: InitiateOnrampBody,
  ctx: MorapayCallContext = {},
) {
  const payload: Record<string, unknown> = {
    ...buildInitiateOnrampPayload(body),
    clientIp: ctx.buyerIp,
  };

  const data = await morapayFetch<Record<string, unknown>>(
    `${MERCHANT_RAMP}/onramp`,
    { method: "POST", body: payload, timeoutMs: 60_000, buyerIp: ctx.buyerIp },
  );

  const payment = data.payment as Record<string, unknown> | undefined;

  return {
    ...data,
    merchantReference: data.reference ?? data.merchantReference,
    momoPromptSent: data.momoPromptSent ?? payment?.momoPromptSent,
    requiresOtp: data.requiresOtp ?? payment?.requiresOtp,
    paymentInstructions: data.paymentInstructions ?? data.payment,
    order_secret: data.orderSecret ?? data.order_secret,
  } as Record<string, unknown>;
}

export async function sendMobileMoney(
  merchantReference: string,
  body: {
    wallet_address: string;
    phone_number: string;
    network_provider: string;
    order_secret?: string;
  },
  ctx: MorapayCallContext = {},
) {
  // Documented gap: no dedicated MoMo re-prompt route in merchant-ramp.md —
  // this path mirrors the public flow for merchants that enable it server-side.
  const data = await morapayFetch<Record<string, unknown>>(
    `${MERCHANT_RAMP}/transactions/${encodeURIComponent(merchantReference)}/mobile-money`,
    { method: "POST", body, timeoutMs: 60_000, buyerIp: ctx.buyerIp },
  );
  return {
    ...data,
    requiresOtp: data.requiresOtp,
    paymentInstructions: data.paymentInstructions ?? data.payment,
  };
}

export async function verifyOtp(
  body: {
    wallet_address: string;
    merchant_reference: string;
    otp: string;
  },
  ctx: MorapayCallContext = {},
) {
  return morapayFetch<Record<string, unknown>>(
    `${MERCHANT_RAMP}/transactions/${encodeURIComponent(body.merchant_reference)}/otp`,
    {
      method: "POST",
      body: { otp: body.otp, walletAddress: body.wallet_address },
      timeoutMs: 60_000,
      buyerIp: ctx.buyerIp,
    },
  );
}

export async function confirmOnramp(
  merchantReference: string,
  body: { wallet_address: string },
  ctx: MorapayCallContext = {},
) {
  const tx = await getTransaction(merchantReference, body.wallet_address, ctx);
  return {
    ...tx,
    bankDeposit: tx.bankDeposit ?? tx.bank_deposit ?? tx.payment,
  };
}

export async function getTransaction(
  merchantReference: string,
  walletAddress: string,
  ctx: MorapayCallContext = {},
) {
  const data = await morapayFetch<Record<string, unknown>>(
    `${MERCHANT_RAMP}/transactions/${encodeURIComponent(merchantReference)}`,
    {
      searchParams: walletAddress ? { wallet_address: walletAddress } : undefined,
      buyerIp: ctx.buyerIp,
    },
  );
  return normalizeTransaction(data);
}

export async function listTransactions(
  walletAddress: string,
  limit = 10,
  ctx: MorapayCallContext = {},
  chainId?: number,
) {
  const data = await morapayFetch<unknown>(`${MERCHANT_RAMP}/transactions`, {
    searchParams: { limit: String(limit), wallet_address: walletAddress },
    buyerIp: ctx.buyerIp,
  });
  // Always filter by wallet: the merchant list is business-wide, so never return other buyers' orders.
  const envelope = data as { items?: unknown[]; data?: unknown[] };
  const items = Array.isArray(data) ? data : (envelope.items ?? envelope.data ?? []);
  return (items as Record<string, unknown>[])
    .map(normalizeTransaction)
    .filter((tx) => {
      if (!walletAddress) return true;
      const txWallet = String(tx.wallet_address ?? tx.destinationWallet ?? "");
      return chainId != null
        ? walletAddressesEqual(txWallet, walletAddress, chainId)
        : txWallet.toLowerCase() === walletAddress.toLowerCase();
    });
}

export function buildInitiateOfframpPayload(
  body: Record<string, unknown>,
): Record<string, unknown> {
  const chainId = Number(body.source_chain_id ?? body.sourceChainId ?? 0);
  const symbol = String(
    body.source_token_symbol ?? body.sourceTokenSymbol ?? "",
  ).toUpperCase();
  const rawContract = body.source_token_address ?? body.sourceTokenAddress;
  const contract =
    rawContract != null && String(rawContract) !== ""
      ? String(rawContract)
      : undefined;
  const sourceTokenAddress =
    contract != null
      ? merchantCoreTokenAddress(chainId, contract)
      : undefined;

  const payload: Record<string, unknown> = {
    currency: String(body.currency ?? "").toLowerCase(),
    amount: String(body.token_amount ?? body.amount ?? ""),
    destinationWallet: body.wallet_address,
    bankCode: body.bank_code ?? body.bankCode,
    accountNumber: body.account_number ?? body.accountNumber,
    customerName: body.customer_name,
    sourceChainId: chainId,
    sourceTokenSymbol: symbol,
    referralCode: body.referral_code,
    turnstileToken: body.turnstileToken,
    clientChannel: body.client_channel,
  };

  if (sourceTokenAddress) {
    payload.sourceTokenAddress = sourceTokenAddress;
  }
  // Tron sells go through a swap provider that refunds to the customer's own Tron address: the
  // wallet they send from (already validated as a Tron address for this chain).
  if (getChain(chainId)?.kind === "tron" && typeof body.wallet_address === "string" && body.wallet_address) {
    payload.refundAddress = body.wallet_address;
  }

  return payload;
}

export async function initiateOfframp(
  body: Record<string, unknown>,
  ctx: MorapayCallContext = {},
) {
  const payload = {
    ...buildInitiateOfframpPayload(body),
    clientIp: ctx.buyerIp,
  };

  const data = await morapayFetch<Record<string, unknown>>(
    `${MERCHANT_RAMP}/offramp`,
    { method: "POST", body: payload, timeoutMs: 60_000, buyerIp: ctx.buyerIp },
  );
  const info = parseOfframpDeposit(data);
  return {
    ...data,
    merchantReference: data.reference ?? data.merchantReference,
    ...info,
    depositAddress: info.depositAddress || undefined,
  } as Record<string, unknown>;
}

export async function confirmOfframp(
  ref: string,
  body: { wallet_address: string },
  ctx: MorapayCallContext = {},
) {
  const tx = await getTransaction(ref, body.wallet_address, ctx);
  const info = parseOfframpDeposit(tx);
  return {
    ...tx,
    ...info,
    depositAddress: info.depositAddress || undefined,
    deposit_address: info.depositAddress || undefined,
    deposit_destination_tag: info.depositDestinationTag,
  };
}

export async function hubForward(
  ref: string,
  body: { wallet_address: string; deposit_tx_hash: string },
  ctx: MorapayCallContext = {},
) {
  return morapayFetch<Record<string, unknown>>(
    `${MERCHANT_RAMP}/transactions/${encodeURIComponent(ref)}/hub-forward`,
    { method: "POST", body, timeoutMs: 60_000, buyerIp: ctx.buyerIp },
  );
}

export function isTokenSupported(
  config: RampConfig,
  chainId: number,
  tokenAddress: string,
): boolean {
  const needle = tokenAddress.toLowerCase();
  const spec = chainKindSpec(getChain(chainId));
  // The coin may be listed under another id or only by symbol; a token on the same chain may not.
  const native = isNativeAsset(spec, tokenAddress) ? spec.native : undefined;
  return config.supportedOnrampTargets.some((t) => {
    if (t.chainId !== chainId) return false;
    const listed = t.tokenAddress.toLowerCase();
    return (
      listed === needle ||
      native?.listedAs?.includes(listed) === true ||
      (native?.listedSymbol != null && t.symbol.toUpperCase() === native.listedSymbol)
    );
  });
}

/** Which directions core offers this token in right now (not listed = neither). */
export function tokenDirections(
  config: RampConfig,
  chainId: number,
  tokenAddress: string,
): { buy: boolean; sell: boolean } {
  if (!isTokenSupported(config, chainId, tokenAddress)) return { buy: false, sell: false };
  const needle = tokenAddress.toLowerCase();
  const listed = config.supportedOnrampTargets.find(
    (t) => t.chainId === chainId && t.tokenAddress.toLowerCase() === needle,
  );
  return { buy: listed?.buyEnabled !== false, sell: listed?.sellEnabled !== false };
}

/** Deposit instructions from a transaction read, gaps filled from the initiate response. */
export function parseOfframpDepositInfo(
  confirmed: Record<string, unknown>,
  initiated?: Record<string, unknown>,
): OfframpDeposit {
  const primary = parseOfframpDeposit(confirmed);
  return initiated ? mergeOfframpDeposit(primary, parseOfframpDeposit(initiated)) : primary;
}

export { offrampDepositError };
