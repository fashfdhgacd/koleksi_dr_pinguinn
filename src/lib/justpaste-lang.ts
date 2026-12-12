/**
 * Overseas lanes for the justpaste.it auto-poster: English (US/EU/global) and Malay (MY/SG) copy,
 * localized watch/home/hub URL prefixes and theme names. Pure data, no imports, no network.
 * The Indonesian lane (default) keeps living in justpaste-post.ts.
 *
 * Every string here is plain adult-catalog copy: no emoji, no directory links, no claims about
 * traffic or ranking, and at most one "18+" mention in an intro and in a closing.
 */
export type Lang = "id" | "en" | "ms";
export const LANGS: readonly Lang[] = ["id", "en", "ms"];

/** Locale path prefix of the public site (sitemap lists /watch, /ms/watch and /en/watch copies). */
export const LOCALE_PREFIX: Record<Lang, string> = { id: "", en: "/en", ms: "/ms" };

/** Home page per language (bare "/" would 301 to /ms for everybody). */
export const HOME_PATH: Record<Lang, string> = { id: "/id", en: "/en/home", ms: "/ms" };

export type CopyPool = {
  titles: string[];
  intros: string[];
  closings: string[];
  firstHeadings: string[];
  themeHeadings: string[];
  promoTops: string[];
  promoClosings: string[];
};

export const EN_POOL: CopyPool = {
  titles: [
    "Indonesian Porn Videos {date}: {n} New {cat1} & {cat2} Clips",
    "{n} New Asian Porn Videos: Indonesian, Malay & JAV ({date})",
    "Free Indonesian Porn Update {date}: {short1} and More",
    "Indonesian Hijab, MILF & Amateur Videos: {date} Update",
    "Watch {short1} and {n} More Indonesian Videos ({year})",
    "Asian Amateur & JAV Videos {date}: {n} New Titles",
    "New Indonesian {cat1} and {cat2} Videos, {date} ({n} clips)",
    "Koleksi Dr. Pinguin {date}: {n} Indonesian, Malay & JAV Videos",
    "Indonesian Viral Videos {date}: {short1}, {short2} and More",
    "{n} Asian Porn Videos Added {date}: Indonesian, Malaysian, Japanese",
    "Today's New Indonesian Videos ({date}): {short1} plus {n} More",
    "Indonesian Porn {year}: {short1}, {short2} & {n} New Clips",
    "JAV, Indonesian and Malay Videos {date}: {n} Fresh Picks",
    "Best New Indonesian Amateur Videos {date} ({n} titles)",
    "Indonesian MILF and Hijab Videos {date}: {short1} + {n} More",
    "Fresh Asian Videos {date}: {n} Indonesian & Malaysian Clips",
  ],
  intros: [
    "New today: {title1}, {title2} and {title3}. {n} Indonesian, Malay and Asian videos in total, playable right in your browser. Adults only, 18+.",
    "{n} fresh clips from the Koleksi Dr. Pinguin catalog, including {title1} and {title2}. No account needed. 18+.",
    "Looking for Indonesian or Malay videos? This list has {title1}, {title2}, {title3} and {n} titles overall. Adults only, 18+.",
    "Today's update ({date}) adds {n} videos. A few of them: {title1}, {title2}, {title3}. Tap a title to watch. 18+.",
    "From {title1} to {title2}: {n} new {cat1} and {cat2} videos, all streaming in the browser, no signup. Adults only, 18+.",
    "One page, {n} titles. The newest are {title1}, {title2} and {title3}. Works on phone and desktop. 18+.",
    "Fresh Indonesian, Malaysian and Japanese uploads for {date}, such as {title1} and {title2}. Every title links straight to the player. 18+.",
    "Here are {n} new picks from the catalog, led by {title1}. Also in the list: {title2} and {title3}. Adults only, 18+.",
    "Asian video roundup for {date}: {title1}, {title2}, {title3} and many more. {n} titles, free to watch in the browser. 18+.",
    "This update covers {n} videos, with {title1} and {title2} near the top. Open any title to start playing. Adults only, 18+.",
    "If you like {cat1} and {cat2} videos, start with {title1} or {title2}. {n} titles are listed below. 18+.",
    "Catalog update, {date}: {n} videos including {title1}, {title2} and {title3}. Streams in your browser. 18+.",
  ],
  closings: [
    "More titles are waiting at koleksidrpinguin.com, and the catalog grows almost every day. 18+.",
    "Want the full catalog? Continue at koleksidrpinguin.com. Adults only, 18+.",
    "Every link above opens the player at koleksidrpinguin.com. Come back tomorrow for new titles. 18+.",
    "The main site is koleksidrpinguin.com. It plays in the browser, no app needed. Adults only, 18+.",
    "This list is only a sample of what is new. Browse the rest at koleksidrpinguin.com. 18+.",
    "That was {n} titles for now. More are listed at koleksidrpinguin.com. Adults only, 18+.",
    "Bookmark koleksidrpinguin.com to see the next update. Adults only, 18+.",
    "Keep watching at koleksidrpinguin.com, the official home of Koleksi Dr. Pinguin. 18+.",
  ],
  firstHeadings: [
    "New today: {date}",
    "Fresh picks from Koleksi Dr. Pinguin",
    "Start here",
    "{n} new titles",
    "Latest additions",
    "Update for {date}",
  ],
  themeHeadings: [
    "More {theme} videos",
    "{theme} picks continue",
    "Next up: {theme}",
    "Still more {theme}",
    "{theme} videos, continued",
    "Keep watching: {theme}",
  ],
  promoTops: [
    "Also at {videyy} and {videqsss}. Telegram: {telegram}.",
    "More sites: {videyy} · {videqsss}. Telegram channel: {telegram}.",
    "Mirrors {videyy} and {videqsss}, plus Telegram {telegram}.",
    "Find us on {videyy}, {videqsss} and Telegram {telegram}.",
  ],
  promoClosings: [
    "Sister sites: {videyy} and {videqsss}. Telegram: {telegram}. Bluesky: {bluesky}. MyVidster: {myvidster}.",
    "Follow along on Telegram {telegram}, Bluesky {bluesky} and MyVidster {myvidster}. More sites: {videyy} · {videqsss}.",
    "Official channels: {telegram}, {bluesky}, {myvidster}. Other sites: {videyy} and {videqsss}.",
    "More from us: {videyy}, {videqsss}, Telegram {telegram}, Bluesky {bluesky}, MyVidster {myvidster}.",
  ],
};

export const MS_POOL: CopyPool = {
  titles: [
    "Video Melayu & Indo Terkini {date}: {n} Video Baru",
    "{n} Video Dewasa Melayu, Indo & JAV Terkini ({date})",
    "Tonton Video Melayu Viral {date}: {short1} dan Lagi",
    "Koleksi Video Hijab, Tudung & Indo Viral {date}",
    "Video Melayu dan Indo {year}: {short1} serta {n} Video Lain",
    "Kemas Kini {date}: {n} Video {cat1} dan {cat2} Terbaru",
    "Koleksi Dr. Pinguin {date}: {n} Video Melayu, Indo & JAV",
    "Video Viral Malaysia & Indo {date}: {short1}, {short2} dan Banyak Lagi",
    "{n} Video Asia Terbaru {date}: Melayu, Indo, Jepun",
    "Senarai Video Dewasa Terkini {date} ({n} judul)",
    "Tonton {short1} dan {n} Video Lain ({year})",
    "Video JAV, Indo dan Melayu {date}: {n} Pilihan Baharu",
  ],
  intros: [
    "Baru hari ini: {title1}, {title2} dan {title3}. Jumlah {n} video Melayu, Indo dan Asia, boleh ditonton terus dalam pelayar. Hanya untuk dewasa 18+.",
    "{n} klip baharu daripada katalog Koleksi Dr. Pinguin, termasuk {title1} dan {title2}. Tanpa akaun. 18+.",
    "Cari video Melayu atau Indo yang terkini? Senarai ini ada {title1}, {title2}, {title3} dan {n} judul keseluruhan. Hanya untuk dewasa 18+.",
    "Kemas kini {date} menambah {n} video. Antaranya {title1}, {title2} dan {title3}. Klik judul untuk menonton. 18+.",
    "Dari {title1} hingga {title2}: {n} video {cat1} dan {cat2} baharu, terus main di pelayar tanpa daftar. Hanya untuk dewasa 18+.",
    "Satu halaman, {n} judul. Yang terbaru ialah {title1}, {title2} dan {title3}. Boleh dibuka di telefon dan komputer. 18+.",
    "Muat naik baharu untuk {date}, contohnya {title1} dan {title2}. Setiap judul terus ke pemain video. 18+.",
    "Berikut {n} pilihan baharu dari katalog, dipimpin {title1}. Turut ada {title2} dan {title3}. Hanya untuk dewasa 18+.",
  ],
  closings: [
    "Lebih banyak judul menanti di koleksidrpinguin.com, katalog ditambah hampir setiap hari. 18+.",
    "Mahu katalog penuh? Teruskan ke koleksidrpinguin.com. Hanya untuk dewasa 18+.",
    "Semua pautan di atas membuka pemain di koleksidrpinguin.com. Datang semula esok untuk judul baharu. 18+.",
    "Laman utama ialah koleksidrpinguin.com, main terus dalam pelayar tanpa aplikasi. Hanya untuk dewasa 18+.",
    "Senarai ini hanya sebahagian yang baharu. Layari yang lain di koleksidrpinguin.com. 18+.",
    "Itu {n} judul buat masa ini. Selebihnya di koleksidrpinguin.com. Hanya untuk dewasa 18+.",
    "Simpan koleksidrpinguin.com untuk kemas kini seterusnya. Hanya untuk dewasa 18+.",
    "Terus menonton di koleksidrpinguin.com, laman rasmi Koleksi Dr. Pinguin. 18+.",
  ],
  firstHeadings: [
    "Baru hari ini: {date}",
    "Pilihan terkini Koleksi Dr. Pinguin",
    "Mula di sini",
    "{n} judul terkini",
    "Tambahan terkini",
    "Kemas kini {date}",
  ],
  themeHeadings: [
    "Lagi video {theme}",
    "Sambungan {theme}",
    "Seterusnya: {theme}",
    "Masih ada lagi {theme}",
    "Video {theme} berikutnya",
    "Terus tonton: {theme}",
  ],
  promoTops: [
    "Juga di {videyy} dan {videqsss}. Telegram: {telegram}.",
    "Laman lain: {videyy} · {videqsss}. Saluran Telegram: {telegram}.",
    "Cermin {videyy} dan {videqsss}, serta Telegram {telegram}.",
    "Kami juga ada di {videyy}, {videqsss} dan Telegram {telegram}.",
  ],
  promoClosings: [
    "Laman saudara: {videyy} dan {videqsss}. Telegram: {telegram}. Bluesky: {bluesky}. MyVidster: {myvidster}.",
    "Ikuti di Telegram {telegram}, Bluesky {bluesky} dan MyVidster {myvidster}. Laman lain: {videyy} · {videqsss}.",
    "Saluran rasmi: {telegram}, {bluesky}, {myvidster}. Laman lain: {videyy} dan {videqsss}.",
    "Lagi daripada kami: {videyy}, {videqsss}, Telegram {telegram}, Bluesky {bluesky}, MyVidster {myvidster}.",
  ],
};

/** Theme (from itemTheme) -> display name in the post copy. Unknown themes keep their own name. */
export const THEME_NAMES: Record<Exclude<Lang, "id">, Record<string, string>> = {
  en: {
    Hijab: "Hijab", Tante: "MILF", Viral: "Viral", JAV: "JAV", AI: "AI", Malaysia: "Malaysian", Chindo: "Chinese-Indonesian",
    TikTok: "TikTok", "Kelas Bintang": "Star-class", Videy: "Amateur", Indo: "Indonesian", Hentai: "Hentai", Live: "Live",
    Selingkuh: "Cheating", Percakapan: "Chat", Amatir: "Amateur", Istri: "Wife", "Open BO": "Indonesian", Selebgram: "Influencer",
    Colmek: "Solo", Tobrut: "Busty",
  },
  ms: {
    Hijab: "Hijab", Tante: "MILF", Viral: "Viral", JAV: "JAV", AI: "AI", Malaysia: "Malaysia", Chindo: "Chindo",
    TikTok: "TikTok", "Kelas Bintang": "Kelas Bintang", Videy: "Amatur", Indo: "Indo", Hentai: "Hentai", Live: "Live",
    Selingkuh: "Curang", Percakapan: "Perbualan", Amatir: "Amatur", Istri: "Isteri", "Open BO": "Indo", Selebgram: "Selebgram",
    Colmek: "Solo", Tobrut: "Busty",
  },
};

export function themeName(theme: string, lang: Lang): string {
  if (lang === "id") return theme;
  return THEME_NAMES[lang][theme] || theme;
}

/** Placeholder hook titles when the batch has fewer real titles than the copy wants. */
export const HOOK_FALLBACK: Record<Lang, string> = { id: "judul terbaru", en: "the latest titles", ms: "judul terkini" };

export const HUB_HEADING: Record<Lang, string> = {
  id: "Jelajahi kategori lain",
  en: "Browse more categories",
  ms: "Layari kategori lain",
};

/** Theme -> catalog category slug (/kategori/<slug>, /en/kategori/<slug>, /ms/kategori/<slug>). */
export const HUB_CATEGORY: Record<string, { slug: string; id: string; en: string; ms: string }> = {
  Hijab: { slug: "jilbab", id: "Video hijab dan jilbab", en: "Hijab and jilbab videos", ms: "Video hijab dan tudung" },
  Tante: { slug: "tante", id: "Video tante dan MILF", en: "MILF and mature videos", ms: "Video MILF dan matang" },
  Viral: { slug: "viral", id: "Video viral", en: "Viral videos", ms: "Video viral" },
  JAV: { slug: "jav", id: "Video JAV", en: "JAV videos", ms: "Video JAV" },
  Malaysia: { slug: "malaysia", id: "Video Malaysia", en: "Malaysian videos", ms: "Video Malaysia" },
  Amatir: { slug: "amatir", id: "Video amatir", en: "Amateur videos", ms: "Video amatur" },
  Chindo: { slug: "chindo", id: "Video Chindo", en: "Chinese-Indonesian videos", ms: "Video Chindo" },
};

/** Hand-written English landing pages (/en/<slug>) that beat the generic category page for a theme. */
export const EN_LANDING_FOR_THEME: Record<string, { path: string; label: string }> = {
  Hijab: { path: "/en/indo-hijab", label: "Indonesian hijab videos" },
  Tante: { path: "/en/indonesian-milf", label: "Indonesian MILF and mature videos" },
  Amatir: { path: "/en/indonesian-amateur", label: "Indonesian amateur videos" },
  Videy: { path: "/en/indonesian-amateur", label: "Indonesian amateur videos" },
  Viral: { path: "/en/indo-viral", label: "Viral Indonesian videos" },
};

/** Themes offered as hub links when the batch itself does not cover enough of them. */
export const HUB_DEFAULT_THEMES = ["Hijab", "Tante", "Viral", "JAV"] as const;
