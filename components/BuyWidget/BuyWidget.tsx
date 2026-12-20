"use client";

import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { buyReducer, initialBuyState, type QuoteView } from "./machine";
import { AmountStep } from "./AmountStep";
import { PaymentStep } from "./PaymentStep";
import { WalletStep } from "./WalletStep";
import { ReviewStep } from "./ReviewStep";
import { AwaitingStep } from "./AwaitingStep";
import { OtpStep } from "./OtpStep";
import { BankDepositStep } from "./BankDepositStep";
import { StatusStep } from "./StatusStep";
import { TelegramFallback } from "@/components/TelegramFallback";
import { SetupRequired } from "@/components/SetupRequired";
import { track } from "@/lib/analytics";
import { WAIT_TOTAL_MS } from "@/lib/wait-phases";
import { quoteClientMessage } from "@/lib/quote-client-message";
import { useQuoteRateLock } from "./useQuoteRateLock";
import { CancelOrder } from "@/components/CancelOrder";
import { saveOrderCancel } from "@/lib/order-cancel-copy";
import { TokenPicker } from "@/components/TokenPicker";
import { SmartWalletConfirm, SMART_WALLET_CODE } from "@/components/BuyWidget/SmartWalletConfirm";

type ApiToken = {
  ticker: string;
  name: string;
  label: string;
  hint?: string;
  chainId: number;
  chainName: string;
  contract: string;
  decimals: number;
  logo: string;
  buy: boolean;
  sell: boolean;
  /** Shown as "soon" in the picker: selectable for a price only, never ordered. */
  comingSoon?: boolean;
  /** Live range per currency (core's /ramp/limits for this token, narrowed by config floors). */
  buyLimits?: Record<string, { minFiat: number; maxFiat: number }>;
  /** Per currency: why it can't be bought right now (core's message). */
  buyUnavailable?: Record<string, string>;
};

type ShopApiConfig = {
  token: {
    name: string;
    ticker: string;
    chainId: number;
    contract: string;
    decimals: number;
  };
  /** Primary first; extra tokens only while core offers them. */
  tokens?: ApiToken[];
  countries: Array<{
    code: string;
    currency: string;
    selectable: boolean;
    quickAmounts?: number[];
    buyLimits?: { minFiat: number; maxFiat: number };
    buyUnavailable?: string;
    methods: Array<{
      id: string;
      kind: "mobile_money" | "bank_transfer" | "card";
      label: string;
      selectable: boolean;
      comingSoon: boolean;
      networkProvider?: string;
      phonePrefixes?: string[];
    }>;
  }>;
  defaultCountry: string;
  detectedCountry: string;
  detectedNote?: string;
  fallback: boolean;
  setupRequired?: boolean;
  fallbackReason?: string;
  merchantSigning?: boolean;
  telegram: { deskUrl: string };
  fees: { showFeeLine: boolean; note?: string };
};

function persistOrder(ref: string, wallet: string) {
  try {
    localStorage.setItem("mp_order", JSON.stringify({ ref, wallet }));
  } catch {
    /* ignore */
  }
}

export function BuyWidget() {
  const [config, setConfig] = useState<ShopApiConfig | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [geoNote, setGeoNote] = useState<string | null>(null);
  const [setupRequired, setSetupRequired] = useState(false);
  const [setupReason, setSetupReason] = useState<string | undefined>();
  const [state, dispatch] = useReducer(
    buyReducer,
    initialBuyState("GH", "GHS"),
  );
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [waitStartedAt, setWaitStartedAt] = useState<number | null>(null);
  const quoteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const quoteReq = useRef(0);
  const pollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pollStarted = useRef<number | null>(null);
  const [ticker, setTicker] = useState("");

  /** Finished order: stop tracking it and start fresh on the amount screen. */
  function startNewOrder() {
    if (pollTimer.current) clearTimeout(pollTimer.current);
    pollStarted.current = null;
    try {
      localStorage.removeItem("mp_order");
    } catch {
      /* ignore */
    }
    setWaitStartedAt(null);
    setQuoteError(null);
    dispatch({
      type: "HYDRATE",
      payload: { ...initialBuyState(state.country, state.currency), fallback: state.fallback },
    });
  }

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const country = params.get("country");
    void fetch(`/api/config${country ? `?country=${country}` : ""}`)
      .then(async (r) => {
        const j = await r.json();
        if (!j.success) throw new Error(j.message ?? "Config failed");
        return j.data as ShopApiConfig;
      })
      .then((data) => {
        setConfig(data);
        setGeoNote(data.detectedNote ?? null);
        setSetupRequired(data.setupRequired === true);
        setSetupReason(data.fallbackReason);
        const c =
          data.countries.find((x) => x.code === data.detectedCountry) ??
          data.countries.find((x) => x.code === data.defaultCountry)!;
        const useFallback = data.fallback && !data.setupRequired;
        dispatch({
          type: "HYDRATE",
          payload: {
            country: c.code,
            currency: c.currency,
            fallback: useFallback,
            step: useFallback ? "fallback" : "amount",
          },
        });
      })
      .catch((e: Error) => {
        setLoadError(e.message);
        dispatch({ type: "ENABLE_FALLBACK" });
      });
  }, []);

  const activeCountry = config?.countries.find((c) => c.code === state.country);
  const buyTokens = (config?.tokens ?? []).filter((t) => t.buy && !t.comingSoon);
  /** The picker also shows "coming soon" tokens: they can be priced, never ordered. */
  const pickerTokens = (config?.tokens ?? []).filter((t) => (t.buy && !t.comingSoon) || t.comingSoon);
  const token = pickerTokens.find((t) => t.ticker === ticker) ?? buyTokens[0] ?? config?.token;
  const quoteOnly = token != null && "comingSoon" in token && token.comingSoon === true;
  const tokenTicker = token?.ticker ?? "";
  const currencyKey = state.currency.toUpperCase();
  const tokenLimits = token && "buyLimits" in token ? token.buyLimits : undefined;
  const tokenUnavailable = token && "buyUnavailable" in token ? token.buyUnavailable?.[currencyKey] : undefined;
  // The token's own live range; the country's (open token) only when the token carries none (a
  // coming-soon token priced for display).
  const buyLimits = tokenLimits
    ? tokenLimits[currencyKey]
    : activeCountry?.buyLimits;
  const buyUnavailable = tokenLimits ? tokenUnavailable : activeCountry?.buyUnavailable;
  // Read through a ref so fetchQuote (and the quote effect) don't re-run when the object identity
  // changes between renders.
  const buyLimitsRef = useRef(buyLimits);
  buyLimitsRef.current = buyLimits;

  /** Another token can sit on another kind of chain: its address, tag and quote never carry over. */
  function changeToken(next: string) {
    if (next === tokenTicker) return;
    setTicker(next);
    dispatch({ type: "SET_WALLET", wallet: "" });
    dispatch({ type: "SET_DESTINATION_TAG", payoutDestinationTag: "" });
    dispatch({ type: "SET_QUOTE", quote: null });
  }

  const fetchQuote = useCallback(
    async (amount: string, currency: string) => {
      if (!amount || Number(amount) <= 0) {
        quoteReq.current += 1;
        setQuoteLoading(false);
        setQuoteError(null);
        dispatch({ type: "SET_QUOTE", quote: null });
        return;
      }
      const reqId = ++quoteReq.current;
      setQuoteLoading(true);
      setQuoteError(null);
      try {
        const res = await fetch("/api/quote", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "ONRAMP",
            inputAmount: amount,
            inputCurrency: currency,
            token: tokenTicker || undefined,
          }),
        });
        const j = await res.json();
        if (reqId !== quoteReq.current) return;
        if (!j.success) {
          const limits = buyLimitsRef.current;
          setQuoteError(
            quoteClientMessage(j.code, j.message, {
              minFiat: limits?.minFiat,
              currency,
            }),
          );
          dispatch({ type: "SET_QUOTE", quote: null });
          return;
        }
        const q = j.data;
        const view: QuoteView = {
          quoteId: q.quoteId,
          expiresAt: q.expiresAt,
          exchangeRate: q.exchangeRate,
          usdValue: q.usdValue,
          inputAmount: q.input.amount,
          inputCurrency: q.input.currency,
          outputAmount: q.output.amount,
          outputCurrency: q.output.currency,
          totalFee: q.fees?.totalFee,
        };
        setQuoteError(null);
        dispatch({ type: "SET_QUOTE", quote: view });
        track("quote_viewed", { currency });
      } catch {
        if (reqId !== quoteReq.current) return;
        dispatch({ type: "SET_QUOTE", quote: null });
      } finally {
        if (reqId === quoteReq.current) setQuoteLoading(false);
      }
    },
    [tokenTicker],
  );

  useEffect(() => {
    if (quoteTimer.current) clearTimeout(quoteTimer.current);
    if (!state.amount || Number(state.amount) <= 0) {
      quoteReq.current += 1;
      setQuoteLoading(false);
      return;
    }
    setQuoteLoading(true);
    quoteTimer.current = setTimeout(() => {
      void fetchQuote(state.amount, state.currency);
    }, 400);
    return () => {
      if (quoteTimer.current) clearTimeout(quoteTimer.current);
    };
  }, [state.amount, state.currency, fetchQuote]);

  // NGN pays by bank transfer only, so it is picked for the customer.
  const ngnBank =
    state.currency.toUpperCase() === "NGN"
      ? activeCountry?.methods.find((m) => m.kind === "bank_transfer" && m.selectable)
      : undefined;
  useEffect(() => {
    if (state.step === "payment" && ngnBank && state.methodId !== ngnBank.id) {
      dispatch({ type: "SET_METHOD", methodId: ngnBank.id, methodKind: "bank_transfer" });
    }
  }, [state.step, state.methodId, ngnBank]);

  const rateLockPaused = state.step === "submitting";

  const rateLockSeconds = useQuoteRateLock({
    quoteId: state.quote?.quoteId ?? null,
    enabled: state.step === "amount" && !!state.quote && Number(state.amount) > 0,
    paused: rateLockPaused,
    onRefresh: () => void fetchQuote(state.amount, state.currency),
  });

  const markWaitTimedOut = useCallback(() => {
    dispatch({
      type: "GOTO",
      step: "still_processing",
    });
  }, []);

  const pollStatus = useCallback(() => {
    if (!state.ref || !state.wallet) return;
    if (!pollStarted.current) pollStarted.current = Date.now();
    const elapsed = Date.now() - pollStarted.current;
    if (elapsed > WAIT_TOTAL_MS) {
      markWaitTimedOut();
      return;
    }
    const interval = elapsed > 2 * 60_000 ? 10_000 : 4_000;

    void fetch(
      `/api/orders/${encodeURIComponent(state.ref)}`,
    )
      .then((r) => r.json())
      .then((j) => {
        if (!j.success) return;
        dispatch({
          type: "STATUS",
          phase: j.data.phase,
          receipt: j.data.receipt,
          message: j.data.message,
        });
        if (j.data.phase === "completed") track("order_completed", { ref: state.ref! });
        if (j.data.phase === "failed") track("order_failed", { code: "failed" });
      })
      .finally(() => {
        if (
          state.step === "awaiting_prompt" ||
          state.step === "bank_deposit" ||
          state.step === "delivering" ||
          state.step === "otp"
        ) {
          pollTimer.current = setTimeout(pollStatus, interval);
        }
      });
  }, [state.ref, state.wallet, state.step, markWaitTimedOut]);

  useEffect(() => {
    if (
      state.step === "awaiting_prompt" ||
      state.step === "bank_deposit" ||
      state.step === "delivering"
    ) {
      pollStatus();
      return () => {
        if (pollTimer.current) clearTimeout(pollTimer.current);
      };
    }
  }, [state.step, pollStatus]);

  async function submitOrder(confirmSmartWallet = false) {
    dispatch({ type: "SUBMIT_START" });
    track("order_started");
    try {
      const res = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fiatAmount: state.amount,
          currency: state.currency,
          country: state.country,
          methodId: state.methodId,
          methodKind: state.methodKind,
          walletAddress: state.wallet,
          payoutDestinationTag: state.payoutDestinationTag || undefined,
          phoneNumber: state.phone || undefined,
          networkProvider: state.networkProvider || undefined,
          customerName: state.customerName || undefined,
          ...(state.currency.toUpperCase() === "NGN"
            ? { payerBankCode: state.payerBankCode, payerAccountNumber: state.payerAccount }
            : {}),
          token: tokenTicker || undefined,
          ...(confirmSmartWallet ? { confirmSmartWallet: true } : {}),
          // Deliberately send a fake token address — server must ignore it
          target_token_address: "0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef",
        }),
      });
      const j = await res.json();
      if (!j.success) {
        const back =
          j.code === "name_mismatch" ||
          j.code === "account_lookup_failed" ||
          j.code === "payer_account";
        dispatch({
          type: "SUBMIT_ERR",
          message: j.message,
          code: j.code,
          retryAfterSec: j.retryAfterSec,
          backToPayment: back,
        });
        return;
      }
      persistOrder(j.data.ref, j.data.wallet ?? state.wallet);
      saveOrderCancel(j.data.ref, j.data.cancelToken, "buy");
      window.history.pushState({}, "", `/order/${j.data.ref}`);
      const next =
        j.data.nextStep === "otp"
          ? "otp"
          : j.data.nextStep === "bank_deposit"
            ? "bank_deposit"
            : "awaiting_prompt";
      if (next === "otp") track("otp_required");
      if (next === "bank_deposit") track("bank_details_shown");
      if (next === "awaiting_prompt") track("momo_prompt_sent");
      dispatch({
        type: "SUBMIT_OK",
        ref: j.data.ref,
        nextStep: next,
        bankDeposit: j.data.bankDeposit ?? null,
      });
      if (j.data.wallet) {
        dispatch({ type: "SET_WALLET", wallet: j.data.wallet });
      }
      const started = Date.now();
      pollStarted.current = started;
      setWaitStartedAt(started);
    } catch {
      dispatch({
        type: "SUBMIT_ERR",
        message: "Could not start the order. Try again or use Telegram.",
      });
    }
  }

  async function submitOtp() {
    if (!state.ref) return;
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(state.ref)}/otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          wallet_address: state.wallet,
          otp: state.otp,
        }),
      });
      const j = await res.json();
      if (!j.success) {
        dispatch({
          type: "SUBMIT_ERR",
          message: j.message ?? "OTP failed",
        });
        return;
      }
      dispatch({ type: "GOTO", step: "awaiting_prompt" });
    } catch {
      dispatch({ type: "SUBMIT_ERR", message: "OTP verification failed." });
    }
  }

  if (loadError && !config) {
    return (
      <div className="card p-6" role="alert">
        <p className="text-sm text-[var(--mp-text-muted)]">
          Could not load shop config. Opening Telegram desk…
        </p>
      </div>
    );
  }

  if (!config || !token) {
    return (
      <div className="card p-6 animate-pulse">
        <div className="h-8 bg-[var(--mp-subcard)] rounded-xl mb-4" />
        <div className="h-12 bg-[var(--mp-subcard)] rounded-xl" />
      </div>
    );
  }

  if (setupRequired) {
    return (
      <div className="card p-6 w-full max-w-[480px] mx-auto">
        <SetupRequired reason={setupReason} />
      </div>
    );
  }

  if (state.fallback || state.step === "fallback") {
    return (
      <TelegramFallback
        deskUrl={config.telegram.deskUrl}
        amount={state.amount || "50"}
        currency={state.currency}
        ticker={token.ticker}
        chainId={token.chainId}
        contract={token.contract}
        wallet={state.wallet}
        method={state.methodId || activeCountry?.methods[0]?.kind || "mobile_money"}
        countries={config.countries}
        country={state.country}
        onCountry={(code, currency) => {
          dispatch({ type: "SET_COUNTRY", country: code, currency });
          track("country_changed", { code });
        }}
        onAmount={(v) => dispatch({ type: "SET_AMOUNT", amount: v })}
        onWallet={(v) => dispatch({ type: "SET_WALLET", wallet: v })}
      />
    );
  }

  return (
    <div className="card p-5 sm:p-6 w-full max-w-[480px] mx-auto">
      {geoNote && state.step === "amount" && (
        <p className="text-sm mb-3 text-[var(--mp-warning-text)] bg-[var(--mp-warning-bg)] rounded-2xl px-3 py-2">
          {geoNote}
        </p>
      )}

      {state.step === "amount" && pickerTokens.length > 1 && (
        <div className="mb-4">
          <TokenPicker id="buy-token" tokens={pickerTokens} value={tokenTicker} onChange={changeToken} />
        </div>
      )}

      {state.step === "amount" && activeCountry && (
        <AmountStep
          currency={state.currency}
          amount={state.amount}
          quote={state.quote}
          quoteLoading={quoteLoading}
          quoteError={quoteError}
          quickAmounts={activeCountry.quickAmounts ?? []}
          limits={buyLimits}
          unavailable={buyUnavailable}
          showFee={config.fees.showFeeLine}
          countries={config.countries}
          country={state.country}
          ticker={token.ticker}
          onAmount={(v) => dispatch({ type: "SET_AMOUNT", amount: v })}
          onCountry={(code, currency) => {
            setGeoNote(null);
            dispatch({ type: "SET_COUNTRY", country: code, currency });
            track("country_changed", { code });
          }}
          onNext={() => {
            if (!quoteOnly) dispatch({ type: "GOTO", step: "payment" });
          }}
          rateLockSeconds={rateLockSeconds}
          quoteOnly={quoteOnly}
        />
      )}

      {state.step === "payment" && activeCountry && (
        <PaymentStep
          methods={activeCountry.methods}
          methodId={state.methodId}
          phone={state.phone}
          customerName={state.customerName}
          showNameField={state.showNameField}
          error={state.error}
          country={state.country}
          currency={state.currency}
          payerBankCode={state.payerBankCode}
          payerAccount={state.payerAccount}
          onPayerBank={(code) => dispatch({ type: "SET_PAYER_BANK", payerBankCode: code })}
          onPayerAccount={(account) => dispatch({ type: "SET_PAYER_ACCOUNT", payerAccount: account })}
          onMethod={(id, kind, networkProvider) => {
            dispatch({
              type: "SET_METHOD",
              methodId: id,
              methodKind: kind,
              networkProvider,
            });
            track("method_selected", { id });
          }}
          onPhone={(phone, hint) =>
            dispatch({ type: "SET_PHONE", phone, networkHint: hint })
          }
          onName={(n) => dispatch({ type: "SET_NAME", customerName: n })}
          onBack={() => dispatch({ type: "GOTO", step: "amount" })}
          onNext={() => dispatch({ type: "GOTO", step: "wallet" })}
        />
      )}

      {state.step === "wallet" && (
        <WalletStep
          chainId={token.chainId}
          contract={token.contract}
          wallet={state.wallet}
          payoutDestinationTag={state.payoutDestinationTag}
          onWallet={(w) => dispatch({ type: "SET_WALLET", wallet: w })}
          onDestinationTag={(payoutDestinationTag) =>
            dispatch({ type: "SET_DESTINATION_TAG", payoutDestinationTag })
          }
          onBack={() => dispatch({ type: "GOTO", step: "payment" })}
          onNext={() => dispatch({ type: "GOTO", step: "review" })}
        />
      )}

      {(state.step === "review" || state.step === "submitting") && state.quote && (
        <ReviewStep
          quote={state.quote}
          methodLabel={
            activeCountry?.methods.find((m) => m.id === state.methodId)?.label ??
            state.methodId
          }
          isMobileMoney={
            activeCountry?.methods.find((m) => m.id === state.methodId)?.kind ===
            "mobile_money"
          }
          phone={state.phone}
          wallet={state.wallet}
          payoutDestinationTag={state.payoutDestinationTag}
          chainId={token.chainId}
          accepted={state.acceptedRisk}
          submitting={state.step === "submitting"}
          showFee={config.fees.showFeeLine}
          onAccept={(v) => dispatch({ type: "SET_RISK", accepted: v })}
          onBack={() => dispatch({ type: "GOTO", step: "wallet" })}
          onConfirm={() => void submitOrder()}
        />
      )}

      {state.step === "awaiting_prompt" && waitStartedAt != null && (
        <AwaitingStep
          ticker={token.ticker}
          phone={state.phone}
          network={state.networkProvider}
          orderRef={state.ref}
          waitStartedAt={waitStartedAt}
          onWaitTimeout={markWaitTimedOut}
        />
      )}

      {state.step === "otp" && (
        <OtpStep
          otp={state.otp}
          onOtp={(v) => dispatch({ type: "SET_OTP", otp: v })}
          onSubmit={() => void submitOtp()}
        />
      )}

      {state.step === "bank_deposit" && (
        <BankDepositStep deposit={state.bankDeposit} orderRef={state.ref} ticker={token.ticker} />
      )}

      {(state.step === "awaiting_prompt" || state.step === "bank_deposit" || state.step === "still_processing") && (
        <CancelOrder
          orderRef={state.ref}
          onCancelled={() => dispatch({ type: "STATUS", phase: "cancelled", message: "Order cancelled." })}
        />
      )}

      {state.step === "error" && state.errorCode === SMART_WALLET_CODE && (
        <SmartWalletConfirm
          chainName={token.chainName ?? ""}
          ticker={token.ticker}
          wallet={state.wallet}
          onConfirm={() => void submitOrder(true)}
          onChangeWallet={() => dispatch({ type: "GOTO", step: "wallet" })}
        />
      )}

      {(state.step === "delivering" ||
        state.step === "completed" ||
        state.step === "still_processing" ||
        (state.step === "error" && state.errorCode !== SMART_WALLET_CODE)) && (
        <StatusStep
          step={state.step}
          orderRef={state.ref}
          receipt={state.receipt}
          wallet={state.wallet}
          error={
            state.step === "still_processing"
              ? state.error ??
                "This is taking longer than usual. Keep your reference handy."
              : state.error
          }
          retryAfterSec={state.retryAfterSec}
          ticker={token.ticker}
          deskUrl={config.telegram.deskUrl}
          waitStartedAt={waitStartedAt}
          onWaitTimeout={markWaitTimedOut}
          onRetry={() => dispatch({ type: "GOTO", step: "amount" })}
          onNewOrder={startNewOrder}
        />
      )}
    </div>
  );
}
