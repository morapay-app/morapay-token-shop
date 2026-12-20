"use client";

import { useEffect, useState } from "react";
import { InstitutionPicker } from "@/components/SellWidget/InstitutionPicker";
import { AccountName } from "@/components/SellWidget/AccountName";
import type { AccountNameCheck } from "@/components/SellWidget/useAccountName";
import { sortInstitutions, type SellInstitution } from "@/lib/sell";

type Props = {
  bankCode: string;
  account: string;
  check: AccountNameCheck;
  onRetry: () => void;
  onBank: (code: string) => void;
  onAccount: (account: string) => void;
};

/** NGN buys: the bank account the customer pays from (core needs it to match the transfer). */
export function NgnPayerFields(props: Props) {
  const [banks, setBanks] = useState<SellInstitution[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/institutions?currency=ngn")
      .then((r) => r.json())
      .then((j) => {
        if (cancelled) return;
        const list = j.success ? sortInstitutions(j.data.institutions ?? []) : [];
        const onlyBanks = list.filter((i) => i.kind !== "mobile_money");
        setBanks(onlyBanks);
        setError(onlyBanks.length ? null : "Banks are unavailable. Try again.");
      })
      .catch(() => {
        if (!cancelled) {
          setBanks([]);
          setError("Banks are unavailable. Try again.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  return (
    <div className="space-y-3">
      <div>
        <InstitutionPicker
          id="payer-bank"
          label="Bank you pay from"
          institutions={banks ?? []}
          value={props.bankCode}
          onChange={props.onBank}
          loading={banks === null}
        />
        {error && (
          <p className="text-sm text-[var(--mp-warning-text)] mt-2" role="alert">
            {error}{" "}
            <button
              type="button"
              className="underline"
              onClick={() => {
                setBanks(null);
                setError(null);
                setAttempt((n) => n + 1);
              }}
            >
              Retry
            </button>
          </p>
        )}
      </div>
      <div>
        <label htmlFor="payer-account" className="label">
          Account number
        </label>
        <input
          id="payer-account"
          inputMode="numeric"
          autoComplete="off"
          className="field"
          maxLength={10}
          value={props.account}
          onChange={(e) => props.onAccount(e.target.value)}
          placeholder="0123456789"
          aria-describedby="sell-account-name"
        />
        <AccountName check={props.check} onRetry={props.onRetry} label="Account name" />
      </div>
    </div>
  );
}
