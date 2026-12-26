import { Shell } from "@/components/layout/shell";
import { SafeBoundary } from "@/components/safe-boundary";
import { EmptyState } from "@/components/states/feed-states";
import { VideoGrid } from "@/components/video/video-grid";
import type { VideoCard } from "@/lib/catalog/types";
import type { PublicLanguage } from "@/lib/public-locale";
import { DURATION_HUBS, rollingHubMonths } from "@/lib/catalog/seo-hubs-meta";

type Props = {
  language: PublicLanguage;
  h1: string;
  intro: string;
  items: VideoCard[];
  total: number;
  activePath: string;
};

export function SeoHubPage({ language, h1, intro, items, total, activePath }: Props) {
  const [curMonth, prevMonth] = rollingHubMonths();
  const isEn = language === "en";
  const quickLinks = isEn
    ? [
        { href: DURATION_HUBS.long.enPath, label: "Long Videos (15+ min)" },
        { href: DURATION_HUBS.short.enPath, label: "Short Clips (<3 min)" },
        { href: `/en/best/${curMonth}`, label: `Best of ${curMonth}` },
        { href: `/en/best/${prevMonth}`, label: `Best of ${prevMonth}` },
      ]
    : [
        { href: DURATION_HUBS.long.msPath, label: language === "ms" ? "Durasi Panjang (15+ minit)" : "Durasi Panjang (15+ menit)" },
        { href: DURATION_HUBS.short.msPath, label: language === "ms" ? "Klip Ringkas (<3 minit)" : "Klip Singkat (<3 menit)" },
        { href: `/ms/terbaik/${curMonth}`, label: `Terbaik ${curMonth}` },
        { href: `/ms/terbaik/${prevMonth}`, label: `Terbaik ${prevMonth}` },
      ];

  return (
    <Shell>
      <div className="mx-auto max-w-7xl px-3 py-5 sm:px-6">
        <header className="mb-5 space-y-2">
          <h1 className="font-display text-2xl font-bold tracking-tight text-foreground sm:text-3xl">{h1}</h1>
          <p className="max-w-3xl text-sm leading-relaxed text-muted">{intro}</p>
          <nav aria-label="Hubs" className="flex flex-wrap gap-2 pt-2">
            {quickLinks.map((lnk) => {
              const active = activePath === lnk.href;
              return (
                <a
                  key={lnk.href}
                  href={lnk.href}
                  className={
                    active
                      ? "rounded-lg border border-primary/60 bg-primary/15 px-3 py-1.5 text-xs font-medium text-foreground"
                      : "rounded-lg border border-border bg-secondary/50 px-3 py-1.5 text-xs text-muted hover:border-foreground/30 hover:text-foreground"
                  }
                >
                  {lnk.label}
                </a>
              );
            })}
          </nav>
          <p className="text-xs text-muted">
            {isEn ? `${total.toLocaleString("en-US")} videos matched` : `${total.toLocaleString("id-ID")} video tersedia`}
          </p>
        </header>

        <SafeBoundary>
          {items.length > 0 ? <VideoGrid items={items} /> : <EmptyState />}
        </SafeBoundary>
      </div>
    </Shell>
  );
}
