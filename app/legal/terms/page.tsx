import type { Metadata } from "next";
import { LegalDocument } from "@/components/LegalDocument";
import { legalFacts, termsSections } from "@/lib/legal-content";
import { shopConfig } from "@/shop.config";

export const metadata: Metadata = { title: "Terms of use" };

export default function TermsPage() {
  const f = legalFacts(shopConfig);
  return (
    <LegalDocument
      title="Terms of use"
      intro={`Please read these terms before you buy${f.sells ? " or sell" : ""} ${f.tokens} on this site. They explain how orders work, the risks involved and your rights.`}
      sections={termsSections(shopConfig)}
    />
  );
}
