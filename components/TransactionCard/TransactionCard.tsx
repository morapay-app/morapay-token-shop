"use client";

import { useState } from "react";
import { BuyWidget } from "@/components/BuyWidget/BuyWidget";
import { SellWidget } from "@/components/SellWidget/SellWidget";
import { shopConfig } from "@/shop.config";

type Side = "buy" | "sell";

/** The whole page for `layout: "transaction-only"` shops: one centred buy/sell card. */
export function TransactionCard({ initial = "buy" }: { initial?: Side }) {
  const sellEnabled = shopConfig.sell.enabled;
  const [side, setSide] = useState<Side>(sellEnabled ? initial : "buy");
  const ticker = shopConfig.token.ticker;

  return (
    <main className="shop-transaction-only">
      <section className="tx-card morapay-widget-surface" aria-label={`${side === "buy" ? "Buy" : "Sell"} ${ticker}`}>
        <div className="tx-card-head">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={shopConfig.token.logo} alt="" width={28} height={28} className="tx-card-logo" />
          <span className="tx-card-ticker font-heading">{ticker}</span>
        </div>
        {sellEnabled ? (
          <div className="tx-card-tabs" role="tablist">
            {(["buy", "sell"] as const).map((value) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={side === value}
                className={side === value ? "tx-card-tab tx-card-tab-active" : "tx-card-tab"}
                onClick={() => setSide(value)}
              >
                {value === "buy" ? "Buy" : "Sell"}
              </button>
            ))}
          </div>
        ) : null}
        {side === "buy" ? <BuyWidget /> : <SellWidget />}
      </section>
    </main>
  );
}
