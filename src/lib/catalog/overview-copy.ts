import type { PublicLanguage } from "../public-locale.ts";

type Copy = { heading: string; intro: string; description: string; title?: string };
const catalog: Record<string, Record<PublicLanguage, Copy>> = {
  "/": {
    // 2026-12-04: GSC homepage queries (90 days) are mostly the brand ("bokep dr pinguin" 428 impressions,
    // "koleksidrpinguin.com" 620), plus "bokep videy indo", "kumpulan bokep ai indonesia", "bokep indoav",
    // "koleksi bokep indo". The catalog mixes Indo, Videy, JAV, AI, Malaysia and hentai, so the H1 no
    // longer says "Indo" only. The title already carries the brand, so no "| Koleksi Dr. Pinguin" suffix.
    id: { heading: "Koleksi Dr. Pinguin: Bokep Indo, Videy, JAV & AI Terbaru", intro: "Bokep Dr Pinguin mengumpulkan bokep Indo, Videy Indo, JAV, bokep AI drama, Malaysia, dan hentai dalam satu katalog. Videonya berasal dari IndoAV, UserBokep, Videy, dan sumber lain. Judul baru masuk setiap hari dan bisa diputar langsung di HP. Khusus dewasa 18+.", description: "Bokep Dr Pinguin: # video bokep Indo, Videy Indo, JAV, AI drama, Malaysia dan hentai terbaru di koleksidrpinguin.com. Update setiap hari, khusus 18+." },
    ms: { heading: "Koleksi Dr. Pinguin: Video Indo, Melayu, JAV & AI", intro: "Koleksi Dr. Pinguin menghimpunkan video Indonesia, Melayu Malaysia, Videy, JAV, drama AI, dan hentai dalam satu katalog. Video datang daripada IndoAV, UserBokep, Videy, dan sumber lain. Tajuk baharu ditambah setiap hari dan boleh ditonton terus di telefon. Untuk dewasa 18+ sahaja.", description: "Koleksi Dr. Pinguin: # video Indonesia, Melayu, Videy, JAV, drama AI dan hentai terkini di koleksidrpinguin.com. Dikemas kini setiap hari, untuk 18+ sahaja." },
    en: { heading: "Koleksi Dr. Pinguin: Indo, Malay, JAV & AI Videos", intro: "Koleksi Dr. Pinguin collects Indonesian, Malay, Videy, JAV, AI drama, and hentai videos in one catalogue. Videos come from IndoAV, UserBokep, Videy, and other hosts. New titles are added every day and play directly on your phone. Adults 18+ only.", description: "Koleksi Dr. Pinguin: # Indonesian, Malay, Videy, JAV, AI drama and hentai videos on koleksidrpinguin.com, newest first. Updated daily, adults 18+ only." },
  },
  "/kategori/videy": {
    // 2026-11-30: GSC 2–29 Nov on /kategori/videy. Visible <title>/<meta> come from here
    // (LocaleHead + listingDocument), not category-seo.ts. Title adds the high-impression
    // "videyindo" spelling; H1 stays "Bokep Videy Indo Terbaru". Count is the live total.
    id: { heading: "Bokep Videy Indo Terbaru", title: "Bokep Videy Indo & Videyindo Terbaru", intro: "Di sini video Videy dikumpulkan dalam satu daftar. Mulai dari judul terbaru, atau buka pilihan Videy Indo paling ditonton untuk melihat yang sedang ramai.", description: "Bokep Videy Indo dan Videyindo terbaru di Koleksi Dr. Pinguin. Ada # video Videy, diurut dari yang baru masuk, bisa ditonton di HP. 18+." },
    ms: { heading: "Video Videy Indo Terkini", title: "Video Videy Indo & Videyindo Terkini", intro: "Semak tajuk dalam koleksi Videy, daripada klip Indonesia yang baru disenaraikan hingga pilihan ramai. Pautan paling banyak ditonton turut tersedia di bawah.", description: "Video Videy Indo dan Videyindo terkini di Koleksi Dr. Pinguin. Ada # video Videy, disusun dari yang terbaharu, boleh ditonton di telefon. 18+." },
    en: { heading: "Latest Videy Videos", title: "Latest Videy Indo & Videyindo Videos", intro: "Find Videy titles in one place, including clips from Indonesia. Start with the latest additions or follow the most-watched link to explore popular titles.", description: "Latest Videy Indo and Videyindo videos on Koleksi Dr. Pinguin. # Videy videos, listed newest first, watch on your phone. 18+." },
  },
  "/kategori/malaysia": {
    id: { heading: "Video Melayu Malaysia Terbaru", intro: "Telusuri video Malaysia dengan judul Melayu dan Indonesia dalam satu kategori. Gunakan judul di setiap kartu untuk memilih video yang ingin dibuka.", description: "Jelajahi # video Malaysia dan temukan judul Melayu terbaru di Koleksi Dr. Pinguin. Katalog diperbarui setiap hari. Lihat daftar lengkapnya di kategori ini." },
    ms: { heading: "Video Melayu Malaysia Terkini", intro: "Cari video Melayu dalam koleksi Malaysia, termasuk pilihan bertudung. Semak tajuk pada kad video atau selak halaman seterusnya untuk pilihan lain.", description: "Terokai # video Malaysia dan cari tajuk Melayu terkini, termasuk pilihan bertudung. Katalog dikemas kini setiap hari. Lihat senarai di Koleksi Dr. Pinguin." },
    en: { heading: "Latest Malaysian and Malay Videos", intro: "Explore the Malaysian collection by title, including Malay-language listings. Browse the cards below to see what has been added to this category.", description: "Discover the latest Malay titles in a collection of # Malaysian videos. The catalogue is updated daily. Browse the listings and open a title for details." },
  },
  "/kategori/jav": {
    id: { heading: "JAV Sub Indo Terbaru", intro: "Cari video Jepang lewat kode JAV atau nama yang tercantum pada judul. Cek keterangan masing-masing video untuk informasi subtitle.", description: "Telusuri # video JAV dan cari judul Jepang terbaru lewat kode atau nama artis. Katalog diperbarui setiap hari. Periksa keterangan subtitle pada tiap judul." },
    ms: { heading: "Video JAV Jepun Terkini", intro: "Jika anda tahu kod JAV, gunakan kod itu untuk mencari tajuk Jepun yang sepadan. Semak butiran setiap video untuk maklumat sari kata.", description: "Semak # video JAV Jepun dan cari keluaran terkini mengikut kod atau nama pelakon. Katalog dikemas kini setiap hari. Lihat butiran sari kata pada tajuk itu." },
    en: { heading: "Latest Japanese JAV Videos", intro: "Browse Japanese releases or search for a familiar JAV code. Check the individual title for subtitle information before choosing a video.", description: "Search # Japanese JAV videos for the latest titles by release code or performer. The catalogue is updated daily. Check each listing for subtitle details." },
  },
  "/kategori/hentai": {
    id: { heading: "Video Hentai Terbaru", intro: "Jelajahi katalog animasi dewasa dan pilih seri dari judul yang tertera. Untuk video berseri, nomor episode membantu menemukan bagian yang ingin ditonton.", description: "Temukan seri dan episode hentai terbaru dalam koleksi # video animasi dewasa. Katalog diperbarui setiap hari. Cari judul seri atau telusuri daftar episodenya." },
    ms: { heading: "Siri Hentai dan Episod Terkini", intro: "Lihat pilihan animasi dewasa mengikut tajuk siri. Jika tajuk menyertakan nombor episod, gunakan nombor itu untuk menyambung tontonan anda.", description: "Cari siri hentai terkini dalam senarai # video animasi dewasa. Katalog dikemas kini setiap hari. Semak tajuk dan nombor episod untuk cari episod seterusnya." },
    en: { heading: "Latest Hentai Series and Episodes", intro: "Browse adult animation by series title. Episode numbers in the listings make it easier to find the next part of a series you already follow.", description: "Explore the latest hentai series in a catalogue of # animations. Updated daily, the listings include series titles and episode numbers where listed." },
  },
};

export function overviewCopy(path: string, language: PublicLanguage, total?: number) {
  const entry = catalog[path]?.[language];
  if (!entry || total === undefined || !Number.isSafeInteger(total) || total < 0) return null;
  const head = entry.title || entry.heading;
  return { ...entry, title: /Koleksi Dr\. Pinguin/.test(head) ? head : head + " | Koleksi Dr. Pinguin",
    description: entry.description.replace("#", total.toLocaleString(language)) };
}
