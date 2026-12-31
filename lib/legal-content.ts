import { getChain } from "@/config/chains";
import type { ShopConfig } from "@/config/schema";

/** Last substantive change to the legal text below. Bump it when the wording changes. */
export const LEGAL_EFFECTIVE_DATE = "31 December 2026";
export const MORAPAY_CONTACT = "hi@morapay.io";

export type LegalSection = { id: string; title: string; paragraphs?: string[]; bullets?: string[] };

/** Facts each shop fills into the shared text. */
export function legalFacts(shop: ShopConfig) {
  const tickers = [shop.token.ticker, ...shop.extraTokens.filter((t) => !t.comingSoon).map((t) => t.ticker)];
  const uniqueTickers = Array.from(new Set(tickers.map((t) => `$${t}`)));
  const chains = Array.from(
    new Set([shop.token.chainId, ...shop.extraTokens.map((t) => t.chainId)].map((id) => getChain(id)?.name).filter(Boolean))
  ) as string[];
  const currencies = Array.from(new Set(shop.countries.list.filter((c) => c.enabled).map((c) => c.currency)));
  const operator = shop.legal?.operatorName?.trim() || `the $${shop.token.ticker} community`;
  const contact = shop.legal?.contactEmail?.trim() || MORAPAY_CONTACT;
  return {
    operator,
    contact,
    desk: shop.telegram.deskUrl,
    tokens: listJoin(uniqueTickers),
    chains: listJoin(chains),
    currencies: listJoin(currencies),
    sells: Boolean(shop.sell.enabled || shop.extraTokens.some((t) => t.sell?.enabled)),
    site: shop.siteUrl.replace(/^https?:\/\//, "").replace(/\/$/, ""),
  };
}

function listJoin(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

export function termsSections(shop: ShopConfig): LegalSection[] {
  const f = legalFacts(shop);
  return [
    {
      id: "about",
      title: "1. About these terms",
      paragraphs: [
        `These terms apply when you use ${f.site} (the "Shop") to buy${f.sells ? " or sell" : ""} ${f.tokens}. The Shop is run by ${f.operator} ("we", "us"). Payments, identity checks and token delivery are processed by Morapay (morapay.io), our payment provider.`,
        "By placing an order you agree to these terms and to our Privacy notice. If you do not agree, do not use the Shop.",
      ],
    },
    {
      id: "eligibility",
      title: "2. Who can use the Shop",
      bullets: [
        "You must be at least 18 years old and able to enter into a binding agreement.",
        "You must use the Shop for yourself, with your own payment account and a wallet you control.",
        "You must not be located in, or a resident of, a country or territory under sanctions, or be listed on a sanctions list.",
        "We or Morapay may ask you to verify your identity, your phone number or your payment account before an order is processed. Orders that cannot be verified may be held, refused or refunded.",
      ],
    },
    {
      id: "orders",
      title: "3. How buying works",
      bullets: [
        `You pay in ${f.currencies} by mobile money or bank transfer, as offered for your country.`,
        "Before you confirm, the quote shows what you pay and the amount of tokens you will receive. The price you see includes all fees.",
        "Quotes are valid for a short time. If a quote expires before you pay, you will be asked to confirm a new one.",
        `Tokens are sent to the wallet address you enter on the network shown (${f.chains}). Delivery usually takes a few minutes after your payment is confirmed, but can take longer when a payment or blockchain network is slow.`,
        "If the market moves and we cannot deliver at least the amount you were quoted, your order is held while we review it. We will either complete it with your agreement or refund you.",
        "Order sizes have minimum and maximum limits. Quotes can be shown for any amount, but orders outside the limits are refused.",
      ],
    },
    ...(f.sells
      ? [
          {
            id: "selling",
            title: "4. How selling works",
            bullets: [
              "When you sell, you send the exact token amount shown to the deposit address we give you, on the network shown, before the time limit.",
              "Once your deposit is confirmed on the blockchain, we pay you in local currency to the mobile money or bank account you entered, after checking the account name.",
              "Deposits that are late, short, on the wrong network or of the wrong token may not be processed automatically. Contact us with your order reference and we will review them. Tokens sent to the wrong network or address may be lost.",
            ],
          } as LegalSection,
        ]
      : []),
    {
      id: "wallet",
      title: `${f.sells ? "5" : "4"}. Your wallet and payment details`,
      bullets: [
        "You are responsible for entering a correct wallet address that can receive the token on the network shown, and correct payment details.",
        "Blockchain transfers cannot be reversed. We cannot recover tokens sent to an address you entered by mistake.",
        "Keep your wallet keys and recovery phrase safe. We never ask for them.",
      ],
    },
    {
      id: "refunds",
      title: `${f.sells ? "6" : "5"}. Failed orders and refunds`,
      bullets: [
        "If your payment is taken but we cannot deliver your tokens, we refund the amount you paid to the account you paid from, or deliver once the issue is resolved.",
        "If a payment fails or expires before it is completed, nothing is taken and no order is created.",
        "Completed deliveries cannot be cancelled or refunded, because blockchain transfers are final.",
      ],
    },
    {
      id: "risks",
      title: `${f.sells ? "7" : "6"}. Risks you should understand`,
      bullets: [
        "Crypto assets are highly volatile. You can lose some or all of the money you spend.",
        "Community and meme tokens are especially risky. They may have little liquidity, no guaranteed value and no issuer that will buy them back.",
        "Prices can change between your quote and delivery, and you may not be able to sell later at the price you paid.",
        "Crypto assets are not legal tender, are not bank deposits and are not covered by any deposit protection scheme.",
        "Nothing on the Shop is financial, investment, tax or legal advice. Only spend what you can afford to lose.",
      ],
    },
    {
      id: "use",
      title: `${f.sells ? "8" : "7"}. Acceptable use`,
      paragraphs: [
        "You must not use the Shop for fraud, money laundering, terrorist financing, sanctions evasion, or with funds or accounts that are not yours. We and Morapay may monitor orders, hold or refuse any order, and report suspicious activity to the authorities as the law requires.",
      ],
    },
    {
      id: "liability",
      title: `${f.sells ? "9" : "8"}. Our responsibility to you`,
      bullets: [
        "We will provide the Shop with reasonable skill and care and act honestly and fairly towards you.",
        "We are not responsible for losses caused by price movements, by mistakes in the details you entered, or by events outside our reasonable control, such as outages of mobile money, banks or blockchain networks.",
        "Nothing in these terms limits liability for fraud, gross negligence or anything that cannot be limited by law.",
      ],
    },
    {
      id: "complaints",
      title: `${f.sells ? "10" : "9"}. Help and complaints`,
      paragraphs: [
        `For help with an order, contact us on the Telegram desk (${f.desk}) or by email at ${f.contact}, with your order reference.`,
        "To make a complaint, email us with your order reference and what happened. We acknowledge complaints in writing within 1 business day, keep you updated, and aim to resolve them within 10 business days. Making a complaint is free.",
      ],
    },
    {
      id: "changes",
      title: `${f.sells ? "11" : "10"}. Changes and governing law`,
      paragraphs: [
        "We may update these terms. The date below shows when they last changed. Changes apply to orders placed after the update; we will give notice on the Shop before any material change.",
        "These terms are governed by the laws of Ghana, and the courts of Ghana have jurisdiction, without removing any rights you have under the laws of the country where you live.",
      ],
    },
  ];
}

export function privacySections(shop: ShopConfig): LegalSection[] {
  const f = legalFacts(shop);
  return [
    {
      id: "who",
      title: "1. Who we are",
      paragraphs: [
        `This notice explains how ${f.site} (the "Shop"), run by ${f.operator}, and Morapay (morapay.io), which processes payments, identity checks and token delivery for the Shop, use your personal data when you buy${f.sells ? " or sell" : ""} ${f.tokens}.`,
        `For questions or requests about your data, contact ${f.contact}.`,
      ],
    },
    {
      id: "collect",
      title: "2. What we collect",
      bullets: [
        "Payment details: your phone number and mobile money network, or your bank and account number, and the account holder name returned by the bank or network.",
        "Order details: amounts, currency, the token and network, your wallet address, quotes, order references and status.",
        "Identity information, where verification is required: your name, date of birth, ID document and selfie, collected by Morapay's identity provider.",
        "Contact details you give us, such as an email address or Telegram username when you ask for help.",
        "Technical data: IP address, device and browser details, and security logs. The Shop may keep your last wallet address and order reference on your device so you can track your order.",
      ],
    },
    {
      id: "use",
      title: "3. How we use it",
      bullets: [
        "To quote, process and deliver your order and to pay you when you sell.",
        "To verify your identity and payment account, prevent fraud and meet anti-money laundering and sanctions obligations.",
        "To answer questions and handle complaints.",
        "To keep the Shop secure and to understand how it is used, using aggregated data that does not include names or phone numbers.",
      ],
      paragraphs: [
        "We use your data because it is needed to provide the service you asked for, to meet our legal obligations, or for our legitimate interest in running a safe service. We do not sell your personal data, and we do not use it for advertising.",
      ],
    },
    {
      id: "share",
      title: "4. Who we share it with",
      bullets: [
        "Morapay, which processes your payment, checks and delivery.",
        "Payment partners that move the money: mobile money operators, banks and licensed payment and exchange providers.",
        "Morapay's identity verification provider, when verification is needed.",
        "Authorities and regulators, when the law requires it.",
      ],
      paragraphs: [
        "Your wallet address and token transfers are recorded on a public blockchain, which anyone can see and which cannot be deleted. Some of our partners process data outside Ghana; where they do, we require appropriate protections for your data.",
      ],
    },
    {
      id: "keep",
      title: "5. How long we keep it",
      paragraphs: [
        "We keep order and identity records for at least five years after the transaction, and up to seven years, as anti-money laundering laws require. Other data is kept only as long as needed for the purposes above, then deleted or anonymised.",
      ],
    },
    {
      id: "security",
      title: "6. Security",
      paragraphs: [
        "Data is encrypted in transit, access is limited to people who need it, and account numbers and phone numbers are masked in our internal tools. No system is completely secure, so please keep your own devices and wallet safe.",
      ],
    },
    {
      id: "rights",
      title: "7. Your rights",
      bullets: [
        "Ask for a copy of the personal data we hold about you.",
        "Ask us to correct data that is wrong.",
        "Ask us to delete data, unless we must keep it by law.",
        "Object to or ask us to limit how we use your data.",
        "Complain to the Data Protection Commission of Ghana if you are not satisfied with how we handled your data.",
      ],
      paragraphs: [`To use these rights, email ${f.contact}. We reply within one month.`],
    },
    {
      id: "children",
      title: "8. Children",
      paragraphs: ["The Shop is not for anyone under 18, and we do not knowingly collect data from children."],
    },
    {
      id: "changes",
      title: "9. Changes to this notice",
      paragraphs: ["We may update this notice. The date below shows when it last changed."],
    },
  ];
}
