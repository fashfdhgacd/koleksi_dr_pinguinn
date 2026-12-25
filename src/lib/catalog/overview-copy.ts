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
    // 2026-12-06: GSC 6 Nov–5 Dec, all on this page at position 8–9: "bokep videyindo" 279 impressions,
    // "bokep videy indo" 251, "videy indo bokep" 163, "bokep videy" 153, "videyindo bokep" 149,
    // "bokepvidey" 76 (position 18), "bokep indo videyindo" 69, "videybokep" 16. About half of them come
    // from outside MY/ID/SG. Indonesian title leads with "videyindo" (the top query); Malay title uses the
    // same Indonesian words because Malaysian searchers type them. No instructional copy.
    id: { heading: "Bokep Videyindo & Videy Indo Terbaru", title: "Bokep Videyindo & Videy Indo Terbaru", intro: "Kumpulan bokep Videy Indo dalam satu katalog, diurut dari yang terbaru. Isinya kebanyakan video amatir dan viral Indonesia yang dulu beredar di Videy, dengan judul yang sudah dirapikan. Sering dicari juga sebagai videyindo, bokepvidey atau videy bokep.", description: "Bokep Videyindo dan Videy Indo terbaru di Koleksi Dr. Pinguin: # video Videy amatir dan viral Indonesia, diurut dari yang baru masuk. 18+." },
    ms: { heading: "Bokep Videy Indo & Videyindo Terkini", title: "Bokep Videy Indo & Videyindo Terkini", intro: "Koleksi bokep Videy Indo dalam satu katalog, disusun dari yang terbaharu. Kebanyakannya video amatur dan viral Indonesia yang pernah tersebar di Videy, dengan tajuk yang sudah dikemas kini.", description: "Bokep Videy Indo dan Videyindo terkini di Koleksi Dr. Pinguin: # video Videy amatur dan viral Indonesia, disusun dari yang terbaharu. 18+." },
    // GSC 6 Nov–5 Dec 2026: "videyindo porn" 34 impressions and "videyindo xxx" 9, mostly US, at position ~8 with 0 clicks.
    en: { heading: "Latest Videy Indo Videos", title: "Videy Indo & Videyindo Porn Videos", intro: "Indonesian Videy and Videyindo clips in one place, newest first. Mostly amateur and viral videos from Indonesia.", description: "Videy Indo and Videyindo porn videos on Koleksi Dr. Pinguin. # Indonesian Videy clips, newest first, streamable on your phone. 18+." },
  },
  "/kategori/ojol": {
    // 2026-12-06: GSC 6 Nov–5 Dec: "bokep ojol indo" (11 impressions, position 12), "bokep ojol terbaru" (5, 18),
    // "bokep ojol indonesia" (4, 20), "bokep indo prank ojol" (4, 8). The Malay page used a literal
    // translation ("Penunggang e-panggilan"); Malaysian searchers type "ojol" too. Indonesian title unchanged.
    id: { heading: "Bokep Ojol Indo Viral", title: "Bokep Ojol Indo Viral Terbaru 2026", intro: "Bokep ojol Indonesia terbaru, termasuk prank ojol dan video ojol yang lagi viral. Semua pemeran dewasa. Khusus 18+.", description: "Bokep ojol Indo viral terbaru 2026: # video prank ojol dan ojol Indonesia, diurut dari yang baru masuk, bisa diputar di HP. 18+." },
    ms: { heading: "Bokep Ojol Indo Terkini", title: "Bokep Ojol Indo Terkini - Prank Ojol", intro: "Video ojol Indonesia terkini, termasuk prank ojol dan klip yang sedang viral. Semua pemeran dewasa. Untuk 18+ sahaja.", description: "Bokep ojol Indo terkini: # video prank ojol dan ojol Indonesia, disusun dari yang terbaharu, boleh ditonton di telefon. 18+." },
    en: { heading: "Indonesian Ojol Videos", title: "Indonesian Ojol Videos - Prank Ojol", intro: "Indonesian ojol (ride-hailing) videos, including prank ojol and recent viral clips. All performers are adults. 18+ only.", description: "Indonesian ojol videos: # titles including prank ojol and viral clips, newest first, streamable on your phone. 18+." },
  },
  "/kategori/malaysia": {
    // 2026-12-06: GSC queries on this topic include "bokep malay rempit", "tudung mesum",
    // "bokep cewek malaysia", "awek rempit", "lucah melayu viral". Title/H1 for Indonesian stays
    // "Video Melayu Malaysia Terbaru". Malay title adds tudung and rempit. No instructional copy.
    id: { heading: "Video Melayu Malaysia Terbaru", intro: "Video Malaysia dan Melayu, termasuk awek bertudung, rempit, dan yang sedang viral. Katalog diperbarui setiap hari. Khusus dewasa 18+.", description: "Jelajahi # video Malaysia dan Melayu terbaru, termasuk tudung dan rempit, di Koleksi Dr. Pinguin. Katalog diperbarui setiap hari. 18+." },
    ms: { heading: "Video Melayu, Tudung & Rempit Terkini", intro: "Koleksi video Melayu dan Malaysia, termasuk awek bertudung, rempit, dan klip lucah yang viral. Tajuk baharu ditambah setiap hari. Untuk dewasa 18+ sahaja.", description: "Video Melayu Malaysia terkini: # tajuk, termasuk awek tudung, rempit, dan lucah viral. Dikemas kini setiap hari di Koleksi Dr. Pinguin. 18+." },
    en: { heading: "Latest Malay, Tudung and Rempit Videos", intro: "Malaysian and Malay videos, including tudung, rempit, and recent viral clips. New titles are added every day. Adults 18+ only.", description: "Latest Malay and Malaysian videos: # titles, including tudung and rempit, on Koleksi Dr. Pinguin. Updated daily. 18+." },
  },
  "/kategori/jilbab": {
    // 2026-12-06: GSC queries for this page are "bokep jilbab indo 2026", "bokep jilbab terbaru",
    // "bokep indo jilbab terbaru", "bokep jilbab 2026", "bokep hijab viral", "kumpulan bokep jilbab".
    // Indonesian title stays close to the current ranking wording.
    id: { heading: "Bokep Jilbab Indo Viral", title: "Bokep Jilbab Indo Viral 2026 - Video Hijab Terbaru", intro: "Kumpulan video jilbab dan hijab Indo terbaru, termasuk yang viral. Semua pemeran dewasa. Khusus 18+.", description: "Bokep jilbab Indo viral dan hijab terbaru: # video jilbab 2026 di Koleksi Dr. Pinguin. Katalog diperbarui setiap hari. 18+." },
    ms: { heading: "Video Jilbab dan Hijab Terkini", intro: "Kumpulan video jilbab dan hijab Indonesia yang terkini, termasuk yang viral. Semua pemeran dewasa. Untuk 18+ sahaja.", description: "Kumpulan video jilbab Indo dan hijab terkini: # tajuk viral dan terbaru di Koleksi Dr. Pinguin. 18+." },
    en: { heading: "Latest Hijab and Jilbab Videos", intro: "Indonesian hijab and jilbab videos, including recent viral titles. All performers are adults. 18+ only.", description: "Latest Indonesian hijab and jilbab videos: # titles on Koleksi Dr. Pinguin, updated daily. 18+." },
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
  "/kategori/ai-plus": {
    id: { heading: "Bokep Drama AI & China AI Terbaru", title: "Bokep Drama AI & Dracin AI Terbaru", intro: "Kumpulan bokep drama AI, drama China AI (dracin), dan AI Malaysia terbaru yang langsung bisa diputar di HP. Diperbarui setiap hari untuk penonton 18+.", description: "Tonton # video bokep drama AI dan dracin AI terbaru di Koleksi Dr. Pinguin, update harian dan lancar di HP. 18+." },
    ms: { heading: "Video Drama AI & China AI Terkini", title: "Video Drama AI & Malaysia AI Terkini", intro: "Koleksi video drama AI, drama China AI dan AI Melayu terkini yang sedia ditonton terus di telefon. Dikemas kini setiap hari untuk 18+ sahaja.", description: "Tonton # video drama AI, dracin AI dan AI Melayu terkini di Koleksi Dr. Pinguin, kemas kini harian di telefon. 18+." },
    en: { heading: "AI Drama & Asian AI Videos", title: "AI Drama & Chinese AI Porn Videos", intro: "Watch the latest AI drama, Chinese AI stories and Malay AI clips, updated daily and ready to stream on mobile.", description: "Watch # AI drama and Asian AI clips on Koleksi Dr. Pinguin, updated daily and mobile-ready. 18+." },
  },
  "/kategori/amatir": {
    id: { heading: "Bokep Amatir Indo Terbaru", title: "Bokep Amatir Indo & Viral Terbaru", intro: "Pilihan video bokep amatir Indonesia dan rekaman pasangan terbaru, langsung putar di HP tanpa daftar.", description: "Tonton # video bokep amatir Indo terbaru di Koleksi Dr. Pinguin, update harian dan lancar di HP. 18+." },
    ms: { heading: "Video Amatur Indo & Melayu Terkini", title: "Video Amatur Melayu & Indo Terkini", intro: "Himpunan rakaman amatur Melayu dan Indonesia terkini, mudah ditonton terus di telefon tanpa log masuk.", description: "Tonton # video amatur Melayu dan Indo terkini di Koleksi Dr. Pinguin, kemas kini harian di telefon. 18+." },
    en: { heading: "Indonesian & Asian Amateur Videos", title: "Asian & Indonesian Amateur Videos", intro: "Browse homemade Indonesian and Malay amateur clips, newest first and ready to play on mobile.", description: "Watch # Indonesian and Asian amateur clips on Koleksi Dr. Pinguin, updated daily and mobile-ready. 18+." },
  },
  "/kategori/colmek": {
    id: { heading: "Video Colmek Indo Terbaru", title: "Bokep Colmek Indo Viral Terbaru", intro: "Koleksi video colmek Indo dan solo terbaru yang diurut dari unggahan paling baru, siap diputar di HP.", description: "Tonton # video colmek Indo viral terbaru di Koleksi Dr. Pinguin, update harian dan lancar di HP. 18+." },
    ms: { heading: "Video Solo Melayu & Indo Terkini", title: "Video Solo & Colmek Indo Terkini", intro: "Pilihan video solo Indonesia dan Melayu terkini, dikemas kini setiap hari dan sedia ditonton di telefon.", description: "Tonton # video solo dan colmek terkini di Koleksi Dr. Pinguin, kemas kini harian di telefon. 18+." },
    en: { heading: "Indonesian Solo Masturbation Videos", title: "Asian Solo & Masturbation Videos", intro: "Explore Indonesian and Asian solo clips, updated daily and ready to stream on your phone.", description: "Watch # Indonesian and Asian solo clips on Koleksi Dr. Pinguin, updated daily and mobile-ready. 18+." },
  },
  "/kategori/viral": {
    id: { heading: "Bokep Indo Viral Terbaru", title: "Bokep Indo & Melayu Viral Terbaru", intro: "Video viral Indonesia dan Malaysia yang sedang ramai dicari, diurut dari yang paling baru masuk.", description: "Tonton # video bokep Indo dan Melayu viral terbaru di Koleksi Dr. Pinguin, update harian di HP. 18+." },
    ms: { heading: "Video Tular Melayu & Indo Terkini", title: "Video Melayu & Indo Viral Terkini", intro: "Himpunan video tular Melayu dan Indonesia yang paling dicari, dikemas kini setiap hari untuk tontonan di telefon.", description: "Tonton # video tular Melayu dan Indo terkini di Koleksi Dr. Pinguin, kemas kini harian di telefon. 18+." },
    en: { heading: "Indonesian & Malay Viral Videos", title: "Indonesian & Malay Viral Videos", intro: "Watch trending Indonesian and Malay viral clips, newest first and ready to stream on mobile.", description: "Watch # Indonesian and Malay viral clips on Koleksi Dr. Pinguin, updated daily and mobile-ready. 18+." },
  },
};

export function overviewCopy(path: string, language: PublicLanguage, total?: number) {
  const entry = catalog[path]?.[language];
  if (!entry || total === undefined || !Number.isSafeInteger(total) || total < 0) return null;
  const head = entry.title || entry.heading;
  return { ...entry, title: /Koleksi Dr\. Pinguin/.test(head) ? head : head + " | Koleksi Dr. Pinguin",
    description: entry.description.replace("#", total.toLocaleString(language)) };
}
