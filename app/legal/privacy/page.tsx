import type { Metadata } from "next";
import { LegalDocument } from "@/components/LegalDocument";
import { privacySections } from "@/lib/legal-content";
import { shopConfig } from "@/shop.config";

export const metadata: Metadata = { title: "Privacy notice" };

export default function PrivacyPage() {
  return (
    <LegalDocument
      title="Privacy notice"
      intro="This notice explains what personal data we collect when you use this site, why we use it, who we share it with and the choices you have."
      sections={privacySections(shopConfig)}
    />
  );
}
