import { cleanDisplayTitle, editorialWatchDescription, isSafeManualDescription, manualDescription, numberedVideyDescription, withoutDomainSuffix } from "@/lib/seo";
import type { VideoDetail } from "@/lib/catalog/types";
import type { PublicLanguage } from "@/lib/public-locale";
import { findCategory } from "@/lib/catalog/categories";
import { humanSynopsis, synopsisCategoryLabel } from "@/lib/synopses/human-synopsis";

export function watchSummary(item: VideoDetail, language: PublicLanguage, translate: (text: string) => string): string {
  // Owner-written text (/pemilik) always wins. Owner text is Indonesian: shown on id/ms, never on
  // English pages (same rule as publicWatchDescription in seo.ts).
  const owner = language === "en" ? "" : manualDescription(item);
  if (owner) return owner;
  // Human synopsis from the 18 approved templates (ID / MS / EN), picked by a stable hash of the
  // video id. Computed from the page's own facts, so every watch page gets it right away and in
  // its own language (the stored shard is only a fallback).
  const human = humanSynopsis(
    {
      id: item.id,
      title: cleanDisplayTitle(withoutDomainSuffix(item.title)),
      category: synopsisCategoryLabel(findCategory(item.category)?.label || item.category),
      duration: item.duration,
      date: item.uploadDate,
    },
    language,
  );
  if (human && isSafeManualDescription(human)) return human;
  // Offline unique synopsis (public/synopses shard), attached by the watch loader when present.
  const synopsis = (item.synopsis || "").trim();
  if (synopsis) return synopsis;
  const authored = (language === "en" ? "" : editorialWatchDescription(item)) || numberedVideyDescription(item, language);
  if (authored) return authored;

  const title = cleanDisplayTitle(withoutDomainSuffix(item.title));
  const category = item.category?.trim();
  const label = category ? translate(category) : "";
  const facts = [];
  if (item.duration && item.duration > 0) {
    const seconds = Math.floor(item.duration);
    const unit = (value: number, unit: "minute" | "second") =>
      new Intl.NumberFormat(language, { style: "unit", unit, unitDisplay: "long" }).format(value);
    const parts = [];
    if (seconds >= 60) parts.push(unit(Math.floor(seconds / 60), "minute"));
    if (seconds % 60) parts.push(unit(seconds % 60, "second"));
    if (parts.length) facts.push(parts.join(" "));
  }
  if (item.quality?.trim() && item.quality !== "—") facts.push(item.quality.trim());
  const detail = facts.length ? ` (${facts.join(", ")})` : "";
  const opener = label ? translate("Tonton “{title}” dalam koleksi {category}{detail}.")
    : translate("Tonton “{title}”{detail}.");
  const values: Record<string, string> = { title, category: label, detail };
  const summary = opener.replace(/\{(title|category|detail)\}/g, (_, key: string) => values[key]);
  return item.episodes && item.episodes.length > 1
    ? summary + " " + translate("Pilih episode lain dari daftar seri di halaman ini.")
    : summary;
}
