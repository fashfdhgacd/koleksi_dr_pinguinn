/**
 * Pure helpers for scripts/post-graph.mjs (tested in scripts/graph-post.test.mjs).
 * No network, no secrets.
 *
 * Publishes rich-HTML foreign-language roundups (alternating Malay /ms and English /en — 100%
 * non-Indonesian traffic focus) on graph.org via the keyless Telegraph-compatible API
 * (https://api.graph.org). Pages carry <meta name="robots" content="index, follow"> on graph.org,
 * work in regions where telegra.ph is restricted, and link verified live watch pages + hubs.
 */
import {
  ORIGIN,
  contentLooksSafe,
  dateLabel,
  emptyState,
  normalizeState,
  pickRoundup,
  recordPost,
} from "./paste-roundup-lib.mjs";

export { ORIGIN, contentLooksSafe, emptyState, normalizeState, pickRoundup, recordPost };

export const GRAPH_API = "https://api.graph.org";
export const SOURCE = "graph";
export const AUTHOR_NAME = "Koleksi Dr. Pinguin";
/** 100% foreign-targeted lanes: alternating Malay (MY/SG #1 market) and English (US/EU/global). */
export const GRAPH_LANES = ["ms", "en"];

export function nextGraphLane(state) {
  const c = Number.isInteger(state?.laneCursor) && state.laneCursor >= 0 ? state.laneCursor : 0;
  return GRAPH_LANES[c % GRAPH_LANES.length];
}

export function graphSiteUrl(path, lane = "ms") {
  const L = lane === "en" ? "en" : "ms";
  const q = new URLSearchParams({ utm_source: SOURCE, utm_medium: "article", utm_campaign: "organic" });
  const prefix = L === "en" ? "/en" : "/ms";
  if (path === "" || path === "/") return `${ORIGIN}${prefix}?${q}`;
  return `${ORIGIN}${prefix}${path}?${q}`;
}

export function graphWatchUrl(item, lane = "ms") {
  const slug = item.slug && /^[a-z0-9-]+$/.test(item.slug) ? `/${item.slug}` : "";
  return graphSiteUrl(`/watch/${encodeURIComponent(item.id)}${slug}`, lane);
}

const COPY = {
  ms: {
    titles: [
      (n, d) => `Pilihan Video Melayu & Asia (${n} Klip) – ${d}`,
      (n, d) => `${n} Koleksi Video Melayu & Indonesia Terkini ${d}`,
      (n, d) => `Senarai Tontonan 18+ Melayu & Asia (${n} Tajuk) – ${d}`,
    ],
    intros: [
      (n) => `Himpunan ${n} klip dewasa 18+ Melayu, Indonesia dan Asia daripada Koleksi Dr. Pinguin yang boleh terus ditonton melalui pelayar telefon atau komputer tanpa perlu daftar akaun. Semua pelakon adalah dewasa.`,
      (n) => `Ringkasan harian ${n} video pilihan 18+ dalam katalog Melayu dan serumpun. Setiap pautan disemak aktif sebelum diterbitkan supaya terus main di pelayar tanpa muat turun fail.`,
    ],
    listHead: "Senarai Video Pilihan",
    hubsHead: "Kategori & Koleksi Popular",
    homeLabel: "Buka katalog penuh Koleksi Dr. Pinguin (Bahasa Melayu)",
    otherNote: "English edition: ",
    otherLabel: "Watch the English catalog on Koleksi Dr. Pinguin",
    otherLane: "en",
  },
  en: {
    titles: [
      (n, d) => `Asian & Malay Amateur Picks (${n} Clips) – ${d}`,
      (n, d) => `${n} Fresh Indonesian, Malay & JAV Streams – ${d}`,
      (n, d) => `Daily Southeast Asian 18+ Roundup (${n} Videos) – ${d}`,
    ],
    intros: [
      (n) => `A fresh list of ${n} adult (18+) Malay, Indonesian, and Asian clips from Koleksi Dr. Pinguin. Every link is checked live and streams straight in your mobile or desktop browser with no sign-up required. Consenting adults only.`,
      (n) => `Here are ${n} newly checked 18+ streams from the Malay, Indonesian, and JAV shelves—fast to open on mobile without installing any app or creating an account.`,
    ],
    listHead: "Featured Clips",
    hubsHead: "Browse Shelves & Hubs",
    homeLabel: "Explore the full English catalog on Koleksi Dr. Pinguin",
    otherNote: "Versi Bahasa Melayu: ",
    otherLabel: "Buka katalog Melayu Koleksi Dr. Pinguin",
    otherLane: "ms",
  },
};

function a(href, text) {
  return { tag: "a", attrs: { href }, children: [text] };
}

/**
 * Build a Graph.org Telegraph-format page ({ title, content, plainText, lane, authorUrl }).
 * Text + links only (never embeds video thumbnails).
 */
export function buildGraphPage(items, { lane = "ms", now = new Date(), hubs = [], index = 0 } = {}) {
  const L = lane === "en" ? "en" : "ms";
  const c = COPY[L];
  const n = items.length;
  const d = dateLabel(now, L);
  const title = c.titles[index % c.titles.length](n, d);
  const intro = c.intros[index % c.intros.length](n);

  const listItems = items.map((it) => ({
    tag: "li",
    children: [a(graphWatchUrl(it, L), it.title)],
  }));

  const content = [
    { tag: "p", children: [intro] },
    { tag: "h3", children: [c.listHead] },
    { tag: "ul", children: listItems },
  ];

  if (hubs.length > 0) {
    content.push({ tag: "h4", children: [c.hubsHead] });
    content.push({
      tag: "ul",
      children: hubs.map((h) => ({
        tag: "li",
        children: [a(graphSiteUrl(h.path, L), h.label)],
      })),
    });
  }

  content.push({
    tag: "p",
    children: [a(graphSiteUrl("/", L), c.homeLabel)],
  });
  content.push({
    tag: "p",
    children: [c.otherNote, a(graphSiteUrl("/", c.otherLane), c.otherLabel)],
  });

  const plainText = [
    title,
    intro,
    ...items.map((it) => it.title),
    ...hubs.map((h) => h.label),
  ].join("\n");

  return {
    title,
    content,
    plainText,
    lane: L,
    authorUrl: `${ORIGIN}/${L}`,
  };
}
