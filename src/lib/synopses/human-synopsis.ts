/**
 * Natural, human-sounding 1-paragraph watch synopses (ID / MS / EN).
 *
 * Every video gets a unique, editorial 3-4 sentence paragraph (~50-85 words) built
 * deterministically from its real facts (title, category, duration, upload date,
 * optional tags/source) using independent FNV-1a hash salts for opening, middle
 * context, topical/pacing nuance, and closing note.
 *
 * Rules:
 * - Never invents facts: missing duration or date simply picks phrasing that fits.
 * - Plain text only (no HTML, no links, no /cari/ paths).
 * - Hard-filters banned names (e.g. "Andini Permata").
 * - Pure module (no imports) so offline scripts and Worker SSR share exact text.
 */
export type SynopsisLanguage = "id" | "ms" | "en";

const BANNED_NAME_RE = /andini[\W_]*permata/gi;

function sanitizeText(raw: unknown): string {
  return String(raw || "")
    .replace(BANNED_NAME_RE, "")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Legacy export kept for compatibility with existing callers/tests. */
export const HUMAN_SYNOPSIS_TEMPLATES: Record<SynopsisLanguage, readonly string[]> = {
  id: [
    "“{title}” hadir di rak {category} dengan durasi {duration}.",
    "Berjalan selama {duration}, “{title}” menjadi salah satu tontonan di kategori {category}.",
    "Masuk arsip pada {date}, “{title}” melengkapi deretan {category} sepanjang {duration}.",
    "Di sudut koleksi {category}, “{title}” menawarkan sajian yang langsung bisa dinikmati.",
    "Kalau sedang menjelajahi kategori {category}, “{title}” layak masuk daftar putar kamu.",
    "Ditambahkan ke katalog pada {date}, “{title}” meramaikan pilihan di rak {category}.",
  ],
  ms: [
    "“{title}” hadir di bahagian {category} dengan tempoh {duration}.",
    "Berlangsung selama {duration}, “{title}” menjadi antara pilihan menarik di kategori {category}.",
    "Mula tersenarai pada {date}, “{title}” melengkapkan arkib {category} sepanjang {duration}.",
    "Di ruangan {category}, “{title}” menawarkan tontonan santai yang sedia dimainkan.",
    "Kalau sedang mencari pilihan di kategori {category}, “{title}” antara yang sesuai dicuba.",
    "Dimuat naik ke katalog pada {date}, “{title}” menambah warna pada koleksi {category}.",
  ],
  en: [
    "“{title}” lands in the {category} section with a {duration} runtime.",
    "Running {duration}, “{title}” stands out among the recent picks under {category}.",
    "Added to the archive on {date}, “{title}” brings {duration} of {category} footage.",
    "Tucked inside the {category} shelf, “{title}” is ready whenever you want a straightforward watch.",
    "If you are browsing {category} tonight, “{title}” is an easy pick to cue up next.",
    "Joining the catalog on {date}, “{title}” rounds out the current {category} lineup.",
  ],
};

/** FNV-1a 32-bit, stable across runs and runtimes. */
export function synopsisHash(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return h >>> 0;
}

function pick<T>(seed: string, list: readonly T[]): T {
  let h = synopsisHash(seed);
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return list[(h >>> 0) % list.length]!;
}

/** 0-based indexes of legacy templates usable with the available facts. */
export function eligibleSynopsisTemplates(hasDuration: boolean, hasDate: boolean): number[] {
  const out: number[] = [];
  if (hasDuration) out.push(0, 1);
  if (hasDuration && hasDate) out.push(2);
  out.push(3, 4);
  if (hasDate) out.push(5);
  return out;
}

export function synopsisTemplateIndex(id: string, hasDuration: boolean, hasDate: boolean): number {
  const eligible = eligibleSynopsisTemplates(hasDuration, hasDate);
  return eligible[synopsisHash(String(id) + "|synopsis") % eligible.length]!;
}

const UNITS: Record<SynopsisLanguage, [string, string, string]> = {
  id: ["jam", "menit", "detik"],
  ms: ["jam", "minit", "saat"],
  en: ["hour", "minute", "second"],
};

/** Spoken duration ("13 menit 10 detik", "13 minit 10 saat", "13 minutes 10 seconds"), "" if not real. */
export function synopsisDuration(seconds: unknown, language: SynopsisLanguage): string {
  const total = typeof seconds === "number" ? Math.floor(seconds) : NaN;
  if (!Number.isFinite(total) || total <= 0) return "";
  const parts = [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60];
  const units = UNITS[language];
  return parts
    .map((n, i) => (n ? n + " " + units[i] + (language === "en" && n !== 1 ? "s" : "") : ""))
    .filter(Boolean)
    .join(" ");
}

function toMs(raw: unknown): number | undefined {
  if (raw == null || raw === "") return undefined;
  let ms: number;
  if (typeof raw === "number") ms = raw < 1e12 ? raw * 1000 : raw;
  else if (typeof raw === "string") {
    const s = raw.trim();
    if (/^\d{10,13}$/.test(s)) {
      const n = Number(s);
      ms = n < 1e12 ? n * 1000 : n;
    } else if (/^\d{4}-\d\d-\d\d$/.test(s)) ms = Date.parse(s + "T00:00:00Z");
    else ms = Date.parse(s);
  } else return undefined;
  if (!Number.isFinite(ms) || ms <= 0 || ms > Date.now() + 86400000) return undefined;
  return ms;
}

const DATE_LOCALE: Record<SynopsisLanguage, string> = { id: "id-ID", ms: "ms-MY", en: "en-GB" };

/** Long date in the page language ("20 Oktober 2026", "20 October 2026"), "" if no real date. */
export function synopsisDate(raw: unknown, language: SynopsisLanguage): string {
  const ms = toMs(raw);
  if (ms === undefined) return "";
  try {
    return new Intl.DateTimeFormat(DATE_LOCALE[language], {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "Asia/Jakarta",
    }).format(new Date(ms));
  } catch {
    return "";
  }
}

type DurationBucket = "short" | "mid" | "long" | "extended" | "unknown";

function durationBucket(seconds: unknown): DurationBucket {
  const n = typeof seconds === "number" ? Math.floor(seconds) : NaN;
  if (!Number.isFinite(n) || n <= 0) return "unknown";
  if (n < 180) return "short";
  if (n < 720) return "mid";
  if (n < 1800) return "long";
  return "extended";
}

type TopicCue =
  | "hijab"
  | "amateur"
  | "jav"
  | "ai"
  | "malay"
  | "live"
  | "solo"
  | "couple"
  | "viral"
  | "general";

function detectTopic(title: string, category: string, tags: readonly string[]): TopicCue {
  const hay = [title, category, ...tags].join(" ").toLowerCase();
  if (/\b(?:ai\s*drama|ai\s*indo|ai-plus|kecerdasan buatan|render)\b/.test(hay)) return "ai";
  if (/\b(?:jav|jepang|jepun|japanese|[a-z]{2,6}-\d{3,5})\b/.test(hay)) return "jav";
  if (/\b(?:hijab|jilbab|tudung|bertudung|ukhti)\b/.test(hay)) return "hijab";
  if (/\b(?:malay|melayu|malaysia|awek|bohsia|singapore|sg)\b/.test(hay)) return "malay";
  if (/\b(?:live|siaran langsung|streaming|bigo|mango|dreamlive)\b/.test(hay)) return "live";
  if (/\b(?:colmek|solo|masturb|sendirian|selfie)\b/.test(hay)) return "solo";
  if (/\b(?:amatir|amateur|homemade|rekam sendiri|privat|kosan|hotel|oyo)\b/.test(hay)) return "amateur";
  if (/\b(?:viral|trending|ramai|heboh|tiktok|twitter|x)\b/.test(hay)) return "viral";
  if (/\b(?:pasangan|couple|pacar|istri|suami|selingkuh|wot)\b/.test(hay)) return "couple";
  return "general";
}

function cleanTags(tags: readonly string[] | null | undefined, title: string, category: string): string[] {
  if (!Array.isArray(tags) || tags.length === 0) return [];
  const lowTitle = title.toLowerCase();
  const lowCat = category.toLowerCase();
  const skip = new Set(["bokep", "indo", "lainnya", "umum", "video", "drpinguin", "dr pinguin", "dewasa", "adult"]);
  const out: string[] = [];
  for (const raw of tags) {
    const t = sanitizeText(raw).replaceAll("-", " ").toLowerCase();
    if (!t || t.length < 3 || t.length > 26) continue;
    if (skip.has(t) || t === lowCat || lowTitle.includes(t)) continue;
    if (!/^[a-z0-9 ]+$/.test(t)) continue;
    if (!out.includes(t)) out.push(t);
    if (out.length >= 2) break;
  }
  return out;
}

type CopyCtx = {
  title: string;
  category: string;
  duration: string;
  date: string;
  bucket: DurationBucket;
  topic: TopicCue;
  extraTags: string[];
};

const OPENINGS: Record<SynopsisLanguage, readonly ((c: CopyCtx) => string)[]> = {
  id: [
    (c) =>
      c.duration
        ? `“${c.title}” jadi salah satu tontonan di rak ${c.category} yang cukup enak diikuti dari awal sampai akhir selama ${c.duration}.`
        : `“${c.title}” masuk jajaran koleksi ${c.category} dengan pembawaan yang langsung terasa akrab sejak menit pertama.`,
    (c) =>
      c.date
        ? `Sejak masuk katalog pada ${c.date}, “${c.title}” ikut meramaikan pilihan di kategori ${c.category} buat penonton yang mencari suasana berbeda.`
        : `Kalau kamu lagi menyusuri kategori ${c.category}, “${c.title}” menawarkan sudut pandang yang santai dan nggak bertele-tele.`,
    (c) =>
      c.duration
        ? `Dengan alur sepanjang ${c.duration}, “${c.title}” menghadirkan nuansa khas ${c.category} yang mengalir natural tanpa terasa dipaksakan.`
        : `Di tengah deretan tontonan ${c.category}, “${c.title}” punya daya tarik tersendiri yang bikin penasaran buat ditonton tuntas.`,
    (c) =>
      `Buat penikmat rak ${c.category}, “${c.title}” hadir sebagai pilihan yang pas ketika ingin langsung masuk ke inti tontonan tanpa banyak basa-basi.`,
    (c) =>
      c.duration && c.date
        ? `Terarsip sejak ${c.date} dengan durasi ${c.duration}, “${c.title}” memperkaya variasi tontonan dewasa di bagian ${c.category}.`
        : `“${c.title}” melengkapi koleksi ${c.category} dengan ritme yang enak diikuti, baik saat santai maupun sekadar cari selingan singkat.`,
    (c) =>
      `Nama judul “${c.title}” cukup jelas menggambarkan arah ceritanya, sehingga penonton ${c.category} bisa langsung tahu nuansa apa yang bakal ditemui.`,
    (c) =>
      c.duration
        ? `Berjalan utuh selama ${c.duration}, “${c.title}” menyuguhkan dinamika khas ${c.category} yang terasa dekat dan nggak kaku.`
        : `Hadir di baris koleksi ${c.category}, “${c.title}” menyajikan momen yang dikemas ringan namun tetap fokus pada adegan utamanya.`,
    (c) =>
      `Salah satu judul yang sering dilirik di kategori ${c.category} adalah “${c.title}”, terutama buat yang menyukai gaya penyajian apa adanya.`,
  ],
  ms: [
    (c) =>
      c.duration
        ? `“${c.title}” menjadi antara tontonan di bahagian ${c.category} yang sedap diikuti dari mula hingga tamat sepanjang ${c.duration}.`
        : `“${c.title}” tersenarai dalam bahagian ${c.category} dengan suasana yang terasa bersahaja sejak detik pertama.`,
    (c) =>
      c.date
        ? `Sejak dimasukkan ke arkib pada ${c.date}, “${c.title}” turut mewarnai senarai ${c.category} untuk penonton yang mahukan kelainan.`
        : `Jika anda sedang melayari kategori ${c.category}, “${c.title}” tampil dengan gaya penceritaan yang ringkas dan terus kepada inti.`,
    (c) =>
      c.duration
        ? `Dengan tempoh ${c.duration}, “${c.title}” membawakan rentak khas ${c.category} yang mengalir tenang tanpa terasa tergesa-gesa.`
        : `Di antara deretan klip ${c.category}, “${c.title}” mempunyai tarikan tersendiri yang membuatkan penonton ingin menonton sampai habis.`,
    (c) =>
      `Bagi penggemar koleksi ${c.category}, “${c.title}” merupakan pilihan sesuai apabila mahu terus menonton tanpa perlu mencari lama.`,
    (c) =>
      c.duration && c.date
        ? `Direkodkan dalam katalog pada ${c.date} dengan durasi ${c.duration}, “${c.title}” menambah variasi tontonan dewasa di rak ${c.category}.`
        : `“${c.title}” melengkapkan arkib ${c.category} dengan tempo yang selesa, sesuai untuk tontonan santai pada waktu lapang.`,
    (c) =>
      `Tajuk “${c.title}” sudah cukup memberi bayangan jelas tentang arah klip ini, memudahkan peminat ${c.category} memilih mengikut selera.`,
    (c) =>
      c.duration
        ? `Berlangsung selama ${c.duration}, “${c.title}” mengetengahkan suasana ${c.category} yang terasa dekat dan semula jadi.`
        : `Tersimpan kemas di bahagian ${c.category}, “${c.title}” menumpukan perhatian pada momen utama tanpa banyak gangguan.`,
    (c) =>
      `Antara tajuk yang sering menarik perhatian di kategori ${c.category} ialah “${c.title}”, lebih-lebih lagi bagi yang gemarkan gaya spontan.`,
  ],
  en: [
    (c) =>
      c.duration
        ? `“${c.title}” sits comfortably in the ${c.category} lineup, giving viewers a ${c.duration} watch that settles into its rhythm right away.`
        : `“${c.title}” joins the ${c.category} shelf with an unhurried, down-to-earth tone that gets straight to the point.`,
    (c) =>
      c.date
        ? `Added to the catalog on ${c.date}, “${c.title}” brings a fresh angle to the ${c.category} section for anyone browsing beyond the usual picks.`
        : `If you are scrolling through ${c.category} looking for something straightforward, “${c.title}” keeps the focus cleanly on the main moment.`,
    (c) =>
      c.duration
        ? `Spanning ${c.duration}, “${c.title}” leans into the signature feel of ${c.category} without dragging out the setup.`
        : `Among the current ${c.category} uploads, “${c.title}” carries an easygoing pace that holds attention from start to finish.`,
    (c) =>
      `For regulars of the ${c.category} section, “${c.title}” is a solid pick when you want something direct and natural rather than over-staged.`,
    (c) =>
      c.duration && c.date
        ? `Archived on ${c.date} with a ${c.duration} runtime, “${c.title}” rounds out the adult ${c.category} selection with a grounded feel.`
        : `“${c.title}” fits right into the ${c.category} archive, offering a relaxed watch that works well whether you have a few minutes or a full break.`,
    (c) =>
      `The title “${c.title}” sets expectations clearly up front, so ${c.category} fans know the exact mood before hitting play.`,
    (c) =>
      c.duration
        ? `Playing out over ${c.duration}, “${c.title}” delivers a candid ${c.category} session with steady pacing throughout.`
        : `Filed under ${c.category}, “${c.title}” keeps things candid and uncluttered from the opening frame.`,
    (c) =>
      `One of the more approachable entries in ${c.category}, “${c.title}” appeals to viewers who prefer authentic energy over heavy editing.`,
  ],
};

const TOPIC_SENTENCES: Record<SynopsisLanguage, Record<TopicCue, readonly string[]>> = {
  id: {
    hijab: [
      "Nuansa busana tertutup yang kontras dengan suasana intim menjadi ciri utama yang banyak dicari penonton di tema ini.",
      "Gaya penampilan berhijab yang tetap tampil santai di depan kamera memberi warna khas yang membedakannya dari klip biasa.",
    ],
    amateur: [
      "Kesan rekaman rumahan yang apa adanya membuat suasananya terasa lebih dekat, tanpa polesan studio yang berlebihan.",
      "Pengambilan gambar bergaya amatir seperti ini memang sering jadi favorit karena ekspresi dan interaksinya terlihat lebih jujur.",
    ],
    jav: [
      "Ciri khas produksi Jepang yang rapi dalam menata pencahayaan dan sudut kamera terasa menonjol sepanjang adegan.",
      "Buat yang terbiasa dengan gaya JAV, alur bertahap dan detail ekspresinya memberi pengalaman nonton yang lebih utuh.",
    ],
    ai: [
      "Sentuhan visual AI membuat detail gambar dan alur dramanya tampil halus, cocok untuk penikmat eksperimen sinematik modern.",
      "Perpaduan konsep drama dan hasil render AI menghadirkan estetika tersendiri yang jarang ditemui di rekaman biasa.",
    ],
    malay: [
      "Logat serta gaya santai khas serumpun Melayu memberi kedekatan tersendiri yang banyak dicari penonton kawasan Asia Tenggara.",
      "Atmosfer lokal Melayu yang kental membuat interaksi di dalamnya terasa akrab sekaligus segar buat diikuti.",
    ],
    live: [
      "Atmosfer siaran langsung yang spontan membuat setiap momen terasa mengalir tanpa skenario kaku.",
      "Gaya interaksi live seperti ini menarik karena reaksinya terjadi seketika dan terasa lebih hidup.",
    ],
    solo: [
      "Fokus penuh pada satu pemeran membuat setiap detail gestur dan ekspresi tersorot lebih dekat tanpa distraksi.",
      "Konsep solo yang intim memberi ruang bagi penonton untuk menikmati tempo pelan dengan sudut pandang yang personal.",
    ],
    couple: [
      "Chemistry dan interaksi dua arah di antara pasangan menjadi poros utama yang menjaga tensi tontonan tetap hangat.",
      "Dinamika pasangan yang terasa luwes bikin pergantian momen dari obrolan ringan sampai puncak adegan mengalir mulus.",
    ],
    viral: [
      "Judul bertema viral seperti ini kerap ramai diburu karena potongan ceritanya sudah lebih dulu jadi bahan perbincangan.",
      "Daya tarik klip yang sempat ramai dibahas biasanya ada pada momen tak terduga yang langsung mencuri perhatian.",
    ],
    general: [
      "Penyajiannya dibuat sederhana agar penonton bisa langsung menikmati suasana tanpa harus menunggu pemanasan yang terlalu panjang.",
      "Dari sudut pandang sampai tempo gambarnya, semuanya mengalir cukup natural untuk ukuran koleksi dewasa harian.",
    ],
  },
  ms: {
    hijab: [
      "Gaya bertudung yang kelihatan santai di hadapan kamera memberikan tarikan tersendiri yang sering menjadi carian peminat tema ini.",
      "Kontras penampilan sopan dengan suasana peribadi menjadikan klip bertema ini terasa berbeza daripada tontonan biasa.",
    ],
    amateur: [
      "Sentuhan rakaman sendiri yang bersahaja menjadikan suasananya lebih asli, tanpa susunan studio yang terlalu dibuat-buat.",
      "Klip bergaya amatur sebegini sering menjadi pilihan kerana reaksi dan perbualannya kelihatan jauh lebih jujur.",
    ],
    jav: [
      "Kualiti suntingan ala Jepun dengan pencahayaan kemas dan sudut kamera teratur jelas menaikkan mutu tontonan.",
      "Bagi peminat gaya JAV, susunan babak yang bertahap memberi pengalaman menonton yang lebih lengkap.",
    ],
    ai: [
      "Visual janaan AI memberikan perincian gambar yang licin serta suasana drama moden yang sukar didapati pada rakaman biasa.",
      "Gabungan jalan cerita ringkas dan kemasan grafik AI menjadikan klip ini sesuai untuk mereka yang mencari gaya baharu.",
    ],
    malay: [
      "Lenggang bahasa dan suasana tempatan Melayu memberikan rasa dekat yang amat digemari penonton di Malaysia dan rantau sekitar.",
      "Nuansa Melayu yang santai menjadikan setiap interaksi dalam klip ini terasa lebih mesra dan bersahaja.",
    ],
    live: [
      "Suasana siaran langsung yang spontan membuatkan perjalanan klip terasa hidup dan tidak terikat pada skrip.",
      "Gaya rakaman live menarik diikuti kerana setiap reaksi berlaku secara semula jadi pada waktu itu juga.",
    ],
    solo: [
      "Tumpuan penuh pada seorang pelakon membolehkan ekspresi dan gerak geri dilihat dengan lebih jelas tanpa gangguan.",
      "Pendekatan solo yang dekat memberi rentak tontonan yang lebih peribadi dan santai.",
    ],
    couple: [
      "Keserasian antara pasangan menjadi nadi utama yang mengekalkan suasana mesra sepanjang rakaman.",
      "Interaksi dua hala yang selesa membuatkan peralihan dari awal hingga kemuncak terasa lancar.",
    ],
    viral: [
      "Klip yang pernah tular seperti ini lazimnya cepat dicari kerana sebahagian penonton sudah mendengar perbualannya di media sosial.",
      "Tarikan utama bahan tular terletak pada momen spontan yang pantas mencuri tumpuan sejak awal.",
    ],
    general: [
      "Susunan rakamannya ringkas supaya penonton boleh terus menghayati suasana tanpa perlu menunggu lama.",
      "Dari segi rentak dan sudut gambar, persembahannya terasa sekata serta mudah dinikmati bila-bila masa.",
    ],
  },
  en: {
    hijab: [
      "The contrast between modest styling and a private setting gives this theme the distinct appeal many viewers look for.",
      "Keeping the look relaxed and natural on camera adds a personal touch that sets it apart from generic clips.",
    ],
    amateur: [
      "Its homemade, unpolished camera feel keeps the mood grounded and far closer to real life than a glossy studio shoot.",
      "Amateur-style recordings like this stay popular because the expressions and pacing come across as genuinely candid.",
    ],
    jav: [
      "Clean Japanese production values—steady framing, soft lighting, and deliberate pacing—give the scene a polished finish.",
      "Viewers who enjoy JAV will appreciate how the sequence builds gradually instead of rushing past the details.",
    ],
    ai: [
      "Smooth AI-rendered visuals and stylized framing give the drama a modern polish that stands out from everyday uploads.",
      "Blending narrative atmosphere with crisp AI imagery makes this a neat change of pace for fans of digital erotica.",
    ],
    malay: [
      "The Southeast Asian setting and everyday Malay vibe give the footage an authentic regional flavor prized by overseas viewers.",
      "Relaxed local dialogue and familiar nuances make the interaction feel natural rather than scripted.",
    ],
    live: [
      "Captured with the spontaneous energy of a live broadcast, the clip unfolds in real time without stiff retakes.",
      "Live-stream sessions hold a different kind of charm since reactions happen on the fly and keep the mood lively.",
    ],
    solo: [
      "Keeping the camera on a single performer lets every expression and subtle shift in pace stay front and center.",
      "A focused solo frame creates an intimate, unhurried atmosphere that is easy to settle into.",
    ],
    couple: [
      "Easy chemistry between the pair anchors the scene, letting the energy build naturally instead of feeling rehearsed.",
      "Genuine back-and-forth interaction keeps the momentum warm from the opening moments right through the highlight.",
    ],
    viral: [
      "Viral clips like this draw steady curiosity from viewers tracking down the full context behind a widely shared moment.",
      "Much of the appeal comes from the unscripted turn of events that got people talking in the first place.",
    ],
    general: [
      "The framing stays clean and straightforward, letting the mood carry the watch without unnecessary distractions.",
      "Its steady pacing and uncluttered presentation make it an easy addition to any late-night browse.",
    ],
  },
};

const PACING_SENTENCES: Record<SynopsisLanguage, Record<DurationBucket, readonly ((c: CopyCtx) => string)[]>> = {
  id: {
    short: [
      (c) => `Durasinya yang ringkas (${c.duration}) pas buat tontonan cepat saat cuma punya waktu luang beberapa menit.`,
      () => "Karena temponya singkat dan padat, klip ini langsung menuju momen inti tanpa perlu banyak lompat garis waktu.",
    ],
    mid: [
      (c) => `Dengan panjang ${c.duration}, ritmenya terasa pas—cukup lega buat dinikmati tanpa terasa terlalu pendek.`,
      () => "Panjang durasinya berada di titik nyaman, memberi cukup ruang untuk menikmati alur dari pembuka hingga penutup.",
    ],
    long: [
      (c) => `Durasi panjang ${c.duration} memberi keleluasaan lebih buat mengikuti perkembangan adegan secara santai.`,
      () => "Karena jalan ceritanya cukup panjang, kamu bisa menikmati transisi tiap bagian tanpa terasa terpotong tiba-tiba.",
    ],
    extended: [
      (c) => `Rekaman penuh selama ${c.duration} ini cocok buat kamu yang memang mencari tontonan panjang dan tuntas dalam satu halaman.`,
      () => "Dengan durasi ekstra panjang, setiap fase adegan tersaji utuh sehingga puas ditonton saat sedang benar-benar santai.",
    ],
    unknown: [
      (c) =>
        c.date
          ? `Tersimpan rapi sejak ${c.date}, halaman ini juga dilengkapi pilihan video sejenis di rak ${c.category} kalau kamu mau lanjut maraton.`
          : `Di halaman ini kamu juga bisa sekalian menemukan rekomendasi lain dari rak ${c.category} yang seirama.`,
      (c) =>
        c.extraTags.length > 0
          ? `Nuansa ${c.extraTags.join(" dan ")} yang melekat di dalamnya makin memperkaya pilihan buat penggemar tema serupa.`
          : `Susunan katalognya memudahkan kamu berpindah ke koleksi ${c.category} lainnya setelah selesai menonton.`,
    ],
  },
  ms: {
    short: [
      (c) => `Tempoh ringkas ${c.duration} menjadikannya sesuai untuk tontonan pantas apabila hanya ada beberapa minit terluang.`,
      () => "Kerana durasinya padat dan terus ke sasaran, anda tidak perlu melangkau jauh untuk melihat bahagian utama.",
    ],
    mid: [
      (c) => `Dengan panjang ${c.duration}, rentaknya terasa seimbang—tidak terlalu singkat dan selesa ditonton hingga selesai.`,
      () => "Durasi pertengahan seperti ini memberi ruang mencukupi untuk menghayati perjalanan klip dari awal sampai akhir.",
    ],
    long: [
      (c) => `Durasi ${c.duration} yang lebih panjang memberi keselesaan untuk mengikuti setiap perkembangan babak dengan tenang.`,
      () => "Dengan masa tayangan yang luas, peralihan setiap bahagian terasa lebih teratur tanpa terputus mengejut.",
    ],
    extended: [
      (c) => `Rakaman penuh sepanjang ${c.duration} ini memang kena bagi penonton yang mencari tontonan panjang dan puas dalam satu sesi.`,
      () => "Tempoh tayangan yang panjang membolehkan keseluruhan suasana dinikmati sepenuhnya ketika waktu santai.",
    ],
    unknown: [
      (c) =>
        c.date
          ? `Tersimpan sejak ${c.date}, halaman ini turut menyertakan cadangan klip seumpama di bahagian ${c.category}.`
          : `Di bawah pemain video ini, tersedia juga pilihan lain dari kategori ${c.category} yang serasi untuk diteruskan.`,
      (c) =>
        c.extraTags.length > 0
          ? `Elemen ${c.extraTags.join(" dan ")} yang ada padanya turut membantu peminat tema berkaitan menemui tontonan tepat.`
          : `Susunan raknya memudahkan anda menyambung ke tajuk ${c.category} lain selepas tamat menonton.`,
    ],
  },
  en: {
    short: [
      (c) => `At a brisk ${c.duration}, it works best as a quick watch when you want the highlight right away without a long buildup.`,
      () => "Its compact length keeps things punchy, getting straight to the main moment with zero filler.",
    ],
    mid: [
      (c) => `Clocking in at ${c.duration}, the runtime hits a comfortable sweet spot—long enough to enjoy without dragging.`,
      () => "The mid-length runtime leaves plenty of breathing room for the scene to unfold naturally from start to finish.",
    ],
    long: [
      (c) => `With a generous ${c.duration} runtime, there is plenty of time to settle in and follow the full progression at an easy pace.`,
      () => "The longer cut lets every transition play out smoothly instead of cutting away right as things pick up.",
    ],
    extended: [
      (c) => `This full-length ${c.duration} session is built for viewers who prefer an unhurried, complete watch in a single sitting.`,
      () => "Because it runs well past the usual short clip, you get the complete arc from opening setup to closing scene.",
    ],
    unknown: [
      (c) =>
        c.date
          ? `Kept in the archive since ${c.date}, this page also pairs it with related ${c.category} picks right below the player.`
          : `Related ${c.category} uploads sit just beneath the player if you feel like queueing up another similar clip.`,
      (c) =>
        c.extraTags.length > 0
          ? `Touches of ${c.extraTags.join(" and ")} round out the vibe for anyone hunting down this specific niche.`
          : `Once it wraps up, browsing straight into neighboring ${c.category} clips takes only a single tap.`,
    ],
  },
};

const CLOSINGS: Record<SynopsisLanguage, readonly ((c: CopyCtx) => string)[]> = {
  id: [
    () => "Pemutarnya siap jalan langsung di browser HP maupun desktop tanpa perlu daftar akun, khusus untuk penonton dewasa 18+.",
    () => "Kamu bisa memutarnya langsung dari layar ponsel dengan nyaman dan tanpa proses ribet, khusus usia 18 tahun ke atas.",
    (c) => `Tinggal tekan putar untuk langsung menonton, lalu jelajahi pilihan ${c.category} lainnya di bawah kalau masih ingin lanjut.`,
    () => "Aksesnya langsung terbuka di halaman ini tanpa wajib unduh aplikasi, ditujukan khusus bagi audiens dewasa 18+.",
    () => "Cukup klik play kapan pun sempat, dengan tampilan ringan yang tetap lancar dibuka lewat koneksi seluler.",
    (c) => `Cocok disimpan sebagai tontonan santai malam ini—semua klip di rak ${c.category} ini khusus untuk penonton 18+.`,
    () => "Tidak perlu login atau langkah berbelit; cukup putar langsung di peramban favorit kamu dan pastikan sudah berusia 18+.",
    () => "Halaman ini dirancang ringkas supaya kamu bisa fokus menonton dengan nyaman dari perangkat apa saja.",
  ],
  ms: [
    () => "Pemain video sedia dimainkan terus melalui pelayar telefon atau komputer tanpa perlu daftar akaun, khas untuk penonton 18+.",
    () => "Anda boleh menekan main dengan selesa dari skrin telefon tanpa langkah rumit, khusus untuk golongan dewasa 18 tahun ke atas.",
    (c) => `Tekan main untuk terus menonton, dan terokai lagi pilihan ${c.category} berkaitan di bawah jika mahu menyambung.`,
    () => "Tontonan boleh dimulakan terus di halaman ini tanpa muat turun tambahan, disediakan khas untuk khalayak dewasa 18+.",
    () => "Klik main bila-bila masa lapang dengan paparan ringan yang kekal lancar pada rangkaian mudah alih.",
    (c) => `Pilihan santai yang mudah diakses pada bila-bila masa—keseluruhan rak ${c.category} ini khusus untuk penonton 18+.`,
    () => "Tiada pendaftaran diperlukan; hanya strim terus dalam pelayar pilihan anda dan pastikan berumur 18 tahun ke atas.",
    () => "Susun atur halaman ini dikekalkan kemas agar pengalaman menonton terasa selesa di mana-mana peranti.",
  ],
  en: [
    () => "It streams directly in mobile and desktop browsers with no account required, strictly for adult viewers aged 18 and over.",
    () => "Hit play whenever you are ready—no sign-up hoops or extra downloads, intended solely for an 18+ audience.",
    (c) => `Tap play to start streaming right here, then explore more ${c.category} picks below if you want to keep watching.`,
    () => "Playback opens cleanly on this page across phones and laptops alike, reserved for viewers 18 years and older.",
    () => "Lightweight streaming keeps loading quick even on mobile data, so you can jump in without friction.",
    (c) => `An easy late-night stream whenever the mood strikes—everything in this ${c.category} section is for 18+ adults only.`,
    () => "Skip the registration wall and stream straight in your browser; please make sure you are at least 18 before watching.",
    () => "The player stays responsive and uncluttered so you can focus on the clip from any screen.",
  ],
};

export type HumanSynopsisInput = {
  id: string;
  title: string;
  category?: string | null;
  duration?: number | null;
  date?: string | number | null;
  tags?: readonly string[] | null;
  source?: string | null;
};

/**
 * Natural 1-paragraph human-sounding SEO synopsis (~50-85 words, 3-4 sentences) for one video
 * in one language, or "" when title, category, or id is missing.
 */
export function humanSynopsis(input: HumanSynopsisInput, language: SynopsisLanguage): string {
  const title = sanitizeText(input.title);
  const category = sanitizeText(input.category);
  const id = String(input.id || "").trim();
  if (!title || !category || !id) return "";
  const lang: SynopsisLanguage = language === "ms" || language === "en" ? language : "id";
  const duration = synopsisDuration(input.duration, lang);
  const date = synopsisDate(input.date, lang);
  const bucket = durationBucket(input.duration);
  const extraTags = cleanTags(input.tags, title, category);
  const topic = detectTopic(title, category, extraTags);
  const ctx: CopyCtx = { title, category, duration, date, bucket, topic, extraTags };

  const s1 = pick("open|" + lang + "|" + id, OPENINGS[lang])(ctx);
  const s2 = pick("topic|" + lang + "|" + id, TOPIC_SENTENCES[lang][topic]);
  const s3 = pick("pace|" + lang + "|" + id, PACING_SENTENCES[lang][bucket])(ctx);
  const s4 = pick("close|" + lang + "|" + id, CLOSINGS[lang])(ctx);

  const text = sanitizeText([s1, s2, s3, s4].join(" "));
  return /\{(?:title|category|duration|date)\}/.test(text) ? "" : text;
}

/**
 * Category name used inside a synopsis. Brand-style labels ("drpinguin videy",
 * "Koleksi Dr. Pinguin Bokep") become the plain names the SEO copy already uses.
 */
export function synopsisCategoryLabel(label?: string | null): string {
  const t = sanitizeText(label);
  const key = t.toLowerCase();
  if (key === "videy" || key === "drpinguin videy") return "Videy";
  if (!key || key === "bokep" || key === "lainnya" || key === "indo" || /pinguin|penguin/i.test(t))
    return "Indo";
  return t;
}
