import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import { LEGAL_EFFECTIVE_DATE, type LegalSection } from "@/lib/legal-content";

export function LegalDocument({ title, intro, sections }: { title: string; intro: string; sections: LegalSection[] }) {
  return (
    <main>
      <Header />
      <article className="w-full max-w-[640px] mx-auto px-4 py-8 space-y-6">
        <header className="space-y-2">
          <h1 className="font-heading text-3xl font-bold">{title}</h1>
          <p className="text-sm text-[var(--mp-text-muted)]">Last updated {LEGAL_EFFECTIVE_DATE}</p>
          <p className="text-[15px] leading-relaxed">{intro}</p>
        </header>
        <nav aria-label="Contents" className="rounded-xl border border-[var(--mp-border,rgba(127,127,127,0.25))] p-4">
          <ol className="space-y-1 text-sm">
            {sections.map((s) => (
              <li key={s.id}>
                <a href={`#${s.id}`} className="hover:underline">
                  {s.title}
                </a>
              </li>
            ))}
          </ol>
        </nav>
        {sections.map((s) => (
          <section key={s.id} id={s.id} className="space-y-2 scroll-mt-20">
            <h2 className="font-heading text-lg font-semibold">{s.title}</h2>
            {s.paragraphs?.map((p, i) => (
              <p key={i} className="text-[15px] leading-relaxed">
                {p}
              </p>
            ))}
            {s.bullets ? (
              <ul className="list-disc pl-5 space-y-1.5 text-[15px] leading-relaxed">
                {s.bullets.map((b, i) => (
                  <li key={i}>{b}</li>
                ))}
              </ul>
            ) : null}
          </section>
        ))}
      </article>
      <Footer />
    </main>
  );
}
