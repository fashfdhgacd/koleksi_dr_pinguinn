#!/usr/bin/env node
/**
 * Offline generator for unique watch-page synopses (public/synopses/<shard>.json).
 *
 * Picks the top priority videos from the same public list the watch sitemap uses
 * (listSitemapWatchEntries: hidden / blocked / gone / thin Videy pages are already out), ordered by
 * views, and writes one Indonesian synopsis per video. Every sentence only restates facts that are in
 * the catalog (title, category, source host, duration, tags); nothing about the content is invented.
 *
 * Safety: a video is skipped when its title trips the minor-content checks (minor detector, minor
 * lock, school), and a synopsis is only written when isSafeManualDescription() accepts it and the
 * minor detector finds nothing in it.
 *
 * Output is a static asset (ASSETS binding), never imported by Worker code, so the Worker bundle
 * does not grow. Shard name = FNV-1a hash of the id mod 64, two hex digits (src/lib/synopses/synopsis-store.ts).
 *
 * Usage: node scripts/generate-synopses.mjs [--count 1000] [--dry]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = path.join(ROOT, "public", "synopses");
const SHARD_COUNT = 64;
const args = process.argv.slice(2);
const COUNT = args.includes("--count") ? Number(args[args.indexOf("--count") + 1]) : 1000;
const DRY = args.includes("--dry");

export function synopsisShardName(id) {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return ((h >>> 0) % SHARD_COUNT).toString(16).padStart(2, "0");
}

function hash(seed) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return Math.abs(h | 0);
}
const pick = (seed, list) => list[hash(seed) % list.length];

function cleanTitle(raw) {
  let t = String(raw || "").replace(/_+/g, " ").trim();
  t = t.replace(/\s*[([]\s*(koleksi\s+)?dr\.?\s*pinguin[^)\]]*[)\]]\s*/gi, " ");
  for (let i = 0; i < 3; i++) t = t.replace(/[\s\-–—|:·,]*\b(koleksi\s+)?dr\.?\s*pinguin(\.com)?\s*$/i, "");
  t = t.replace(/\s*[-–|]\s*koleksidrpinguin\.com\s*$/i, "");
  t = t.replace(/\s*[-–|]*\s*(?:collection|koleksi)\s+dr\.?\s*(?:p(?:i|e)nguin|harimau)\b.*$/i, "");
  return t.replace(/\s+/g, " ").replace(/^[\s\-–|]+|[\s\-–|]+$/g, "").trim();
}

function durationWords(seconds) {
  const units = [
    [Math.floor(seconds / 3600), "jam"],
    [Math.floor(seconds / 60) % 60, "menit"],
    [seconds % 60, "detik"],
  ];
  return units.filter(([value]) => value).map(([value, unit]) => `${value} ${unit}`).join(" ");
}

// A cue describes the wording of the title, not an observation about the footage.
// The short notes distinguish a label, a setting and a narrative premise.
const NOTES = [
  [/\b(?:liburan|berlibur)\b/i, "Waktu liburan menjadi latar bagi kegiatan yang diceritakan di sini."],
  [/\b(?:nginep|menginap)\b/i, "Ada pula rencana bermalam yang tersirat lewat penyebutan kegiatan menginap."],
  [/\b(?:jalan jalan|jalan-jalan)\b/i, "Acara jalan-jalan menjadi titik berangkat untuk cerita ini."],
  [/\b(?:servis|service) komputer\b/i, "Urusan servis komputer menjadi bagian dari keseharian yang diangkat dalam cerita."],
  [/\b(?:jaga toko)\b/i, "Tugas menjaga toko menjadi titik awal dari situasi yang digambarkan di sini."],
  [/\b(?:masak|memasak)\b/i, "Salah satu kegiatan sehari-hari yang disinggung dalam cerita ini adalah memasak."],
  [/\b(?:baru bangun|bangun tidur)\b/i, "Waktu yang disorot adalah sesaat setelah terbangun."],
  [/\bcurhat\b/i, "Sebuah curhat memberi titik berangkat yang personal pada cerita ini."],
  [/\bcheck[ -]?in\b/i, "Ajakan untuk check-in menjadi pokok cerita yang diperkenalkan sejak judul."],
  [/\bkenalan\b/i, "Perkenalan menjadi awal dari situasi yang digambarkan di sini."],
  [/\bkompilasi\b/i, "Sebutan kompilasi menandakan kumpulan cuplikan yang disatukan dalam satu judul."],
  [/\bprank\b/i, "Kata “prank” memberi petunjuk tentang unsur keisengan dalam premisnya."],
  [/\b(?:challenge|tantangan)\b/i, "Konsep tantangan menjadi benang merah yang diangkat lewat judulnya."],
  [/\b(?:joget|tarian|dance)\b/i, "Gerak tari menjadi salah satu hal yang disorot lewat judulnya."],
  [/\b(?:pijat|pijit|massage)\b/i, "Pijat menjadi bagian dari situasi yang diperkenalkan dalam judul."],
  [/\b(?:selingkuh|perselingkuhan)\b/i, "Perselingkuhan menjadi pokok persoalan yang menghubungkan para tokoh dalam cerita ini."],
  [/\b(?:percakapan|ngobrol|obrolan)\b/i, "Obrolan di antara para tokoh mendapat perhatian khusus, sampai disebut langsung dalam judul."],
  [/\b(?:video call|vcs)\b/i, "Panggilan video menjadi penghubung bagi orang-orang yang disebut dalam judul."],
  [/\b(?:telepon|telpon|nelpon)\b/i, "Sebuah panggilan telepon ikut mewarnai situasi yang digambarkan dalam judul."],
  [/\b(?:tiktok|tiktokers?)\b/i, [
    "Nama TikTok muncul sebagai rujukan media sosial dalam judulnya.",
    "Kaitan dengan media sosial tampak lewat penyebutan TikTok dalam judul.",
    "TikTok menjadi salah satu rujukan yang menyertai nama video ini.",
  ]],
  [/\b(?:selebgram|instagram)\b/i, "Ada kaitan dengan dunia Instagram yang disebut langsung dalam judul."],
  [/\b(?:live|livestream|siaran langsung)\b/i, [
    "Istilah “live” di sini merujuk pada format siaran langsung.",
    "Sebutan siaran langsung memberi petunjuk tentang format yang diangkat dalam rekaman ini.",
    "Siaran langsung menjadi salah satu unsur yang ditonjolkan lewat penamaan video.",
  ]],
  [/\b(?:ojol|ojek online)\b/i, "Dunia ojek online menjadi bagian dari latar keseharian yang diangkat dalam judul."],
  [/\b(?:outdoor|luar ruangan)\b/i, "Latar di ruang terbuka menjadi salah satu ciri yang ditonjolkan."],
  [/\b(?:kaca ?mata)\b/i, "Kacamata menjadi aksesori yang secara khusus disebut untuk menggambarkan penampilan."],
  [/\b(?:pasutri|suami istri)\b/i, "Hubungan sepasang suami istri menjadi inti dari premis yang diperkenalkan."],
  [/\b(?:teman|temen|sahabat)\b/i, [
    "Hubungan pertemanan memberi konteks pada situasi yang diceritakan di sini.",
    "Lingkaran pertemanan turut menjadi bagian dari kisah dalam rekaman ini.",
    "Cerita ini menyinggung seorang teman, salah satu petunjuk mengenai hubungan antartokohnya.",
  ]],
  [/\b(?:pacar|pacarnya|pacaran)\b/i, [
    "Hubungan pacaran menjadi latar bagi situasi yang diangkat di sini.",
    "Cerita ini berkisar pada sepasang kekasih dan hubungan di antara keduanya.",
    "Penyebutan pacar memberi petunjuk tentang hubungan dua orang dalam cerita ini.",
    "Salah satu tokoh yang mendapat sorotan dalam judul ini adalah sang pacar.",
    "Yang menghubungkan keduanya dalam cerita ini adalah status mereka sebagai pasangan kekasih.",
  ]],
  [/\bmantan\b/i, "Sosok mantan membawa unsur hubungan masa lalu ke dalam cerita."],
  [/\b(?:tetangga|tetangganya)\b/i, "Kedekatan tempat tinggal tersirat lewat penyebutan tetangga dalam judulnya."],
  [/\b(?:melayu|malay)\b/i, "Sebutan Melayu menjadi penanda yang dipakai dalam judul video ini."],
  [/\b(?:AI|artificial intelligence)\b/i, "Judulnya secara khusus menyertakan label AI, singkatan dari kecerdasan buatan."],
  [/\b(?:pertama kali|pertamakali)\b/i, "Pengalaman pertama menjadi sudut pandang yang ditawarkan oleh judulnya."],
  [/\b(?:aku|saya|gue|gua|gw)\b/i, "Pilihan kata ganti orang pertama membuat judulnya terdengar seperti pengakuan langsung."],
  [/\b(?:kamu|lu|elo|kau)\b/i, "Sapaan orang kedua memberi kesan bahwa kalimat ini ditujukan langsung kepada seseorang."],
  [/\b(?:eh|malah|ternyata|justru)\b/i, "Susunan kalimatnya mempertemukan kesan awal dengan sesuatu yang tak terduga."],
  [/\b(?:pengen|ingin|mau|minta)\b/i, [
    "Ada keinginan yang diutarakan secara langsung dalam pilihan kata pada judulnya.",
    "Judul ini memakai bahasa sehari-hari untuk menyampaikan sebuah keinginan.",
    "Ungkapan keinginan menjadi bagian dari kalimat yang dipilih sebagai judul.",
  ]],
  [/\b(?:sambil|sembari)\b/i, "Dua kegiatan dihubungkan dalam satu kalimat sebagai hal yang berlangsung bersamaan."],
  [/\b(?:sampai|sampe|hingga)\b/i, [
    "Pilihan katanya memberi petunjuk tentang sejauh mana kejadian itu berlangsung.",
    "Dalam satu kalimat, judul ini merangkai awal kejadian dengan kelanjutannya.",
    "Ada penekanan pada bagaimana sebuah kejadian berlanjut dalam penggalan cerita ini.",
  ]],
  [/\b(?:janda|duda)\b/i, "Status hubungan menjadi salah satu petunjuk tentang tokoh yang diperkenalkan di sini."],
  [/\b(?:istri|isteri|suami)\b/i, [
    "Ikatan pernikahan menjadi salah satu unsur yang memberi konteks pada cerita.",
    "Kisah ini menyinggung kehidupan berumah tangga lewat penyebutan pasangan yang sudah menikah.",
    "Hubungan dalam pernikahan ikut membentuk latar cerita yang diperkenalkan di sini.",
  ]],
  [/\b(?:malam minggu|malam pertama|bulan madu)\b/i, "Waktu kejadian menjadi bagian dari cara judul ini memperkenalkan ceritanya."],
  [/\b(?:kangen|rindu)\b/i, "Rasa rindu memberi warna pada cara cerita ini diperkenalkan."],
  [/\b(?:ditinggal|tinggalin)\b/i, "Situasi ketika seseorang ditinggalkan menjadi bagian dari pokok cerita."],
  [/\b(?:tante)\b/i, [
    "Sapaan “tante” dipakai untuk memperkenalkan tokoh perempuan dalam judul ini.",
    "Perempuan yang menjadi sorotan diperkenalkan lewat sapaan sehari-hari “tante”.",
    "Salah satu ciri bahasa dalam judulnya adalah pemakaian kata sapaan “tante”.",
    "Sosok perempuan di sini digambarkan dengan sebutan informal “tante”.",
    "Judul ini menggunakan panggilan “tante” untuk menyebut salah satu tokohnya.",
  ]],
  [/\b(?:berdua|duaan)\b/i, "Kata yang merujuk pada kebersamaan dua orang memberi gambaran tentang situasinya."],
  [/\b(?:bareng|bersama)\b/i, "Pilihan kata yang akrab menekankan kegiatan yang dilakukan bersama orang lain."],
  [/\b(?:viral)\b/i, [
    "Kata “viral” ikut melekat pada judul yang digunakan dalam katalog.",
    "Salah satu penanda yang langsung terlihat dalam judulnya adalah sebutan “viral”.",
    "Judulnya juga memuat label “viral” yang menyertai nama rekaman ini.",
    "Sebutan “viral” muncul di judul sebagai penanda tambahan untuk video ini.",
  ]],
];

const GENERIC = new Set(["telegram", "bokep", "indo", "videy", "byse", "doodstream", "lulustream",
  "streamtape", "putarin", "vidara", "mxdrop", "indoav", "userbokep", "viral", "cantik", "lainnya", "umum"]);
const list = new Intl.ListFormat("id", { type: "conjunction" });
const words = (s) => s.trim().split(/\s+/).length;

function tagWords(tags, title, category) {
  const names = tags.map((tag) => tag.trim().toLowerCase().replaceAll("-", " "));
  return [...new Set(names)].filter((tag) =>
    /^[a-z][a-z ]{1,30}$/.test(tag) && !GENERIC.has(tag) &&
    !title.toLowerCase().includes(tag) && category.toLowerCase() !== tag,
  ).slice(0, 3);
}

function notesFor(title) {
  const notes = [];
  const part = title.match(/\b(episode|part|bagian)\s*#?\s*(\d+)\b/i);
  if (part) {
    const unit = part[1].toLowerCase() === "episode" ? "episode" : "bagian";
    notes.push(`Penanda “${part[0]}” menunjukkan posisi video ini sebagai ${unit} ke-${Number(part[2])} dalam rangkaian tersebut.`);
  }
  const marker = title.match(/\((360|480|720|1080|2160)p?\)$/i);
  const place = title.match(/\bdi\s*(mobil|hotel|dapur|kamar mandi|pantai|kantor|kebun|belakang rumah|lapangan|kosan|kamar|rumah|jalan|kolam renang|hutan|sawah|taman|kasur|sofa)\b/i);
  if (place) {
    const location = place[1].toLowerCase();
    notes.push(pick(title, [
      `Keterangan tempat dalam judul membawa kita ke satu latar yang spesifik, yakni di ${location}.`,
      `Judulnya menempatkan kejadian tersebut di ${location}, satu detail yang memberi konteks pada ceritanya.`,
      `Tempatnya disebut secara langsung dalam penggalan “${place[0]}”, yang memberi gambaran tentang latar rekaman ini.`,
    ]));
  }
  const clothing = title.match(/\b(?:jilbab|hijab|tudung|(?:baju )?kebaya|baju|dress|kaos|rok|lingerie)(?:\s+(?:hitam|merah|coklat|putih|biru|kuning|ungu|hijau|pink|abu abu|panjang|pendek))?\b/i);
  if (clothing) {
    const garment = clothing[0].toLowerCase();
    notes.push(pick(title + "|outfit", [
      `Penampilan tokohnya digambarkan lewat satu detail busana, yakni ${garment}.`,
      `Dari segi penampilan, ${garment} menjadi ciri yang paling jelas disebutkan.`,
      `Kata “${clothing[0]}” memberi gambaran singkat tentang busana yang dikenakan.`,
      `Soal busana, perhatian langsung tertuju pada ${garment} yang disebut dalam judul.`,
      `Ada pula petunjuk visual lewat penyebutan ${garment} sebagai bagian dari penampilan.`,
    ]));
  }
  if (title.endsWith("?")) notes.push("Kalimat tanya itu membiarkan jawabannya terbuka dan memberi judul ini nada percakapan.");
  for (const [pattern, note] of NOTES) {
    const hit = title.match(pattern);
    if (hit) notes.push(Array.isArray(note) ? pick(title + hit[0], note) : note);
    if (notes.length >= 3) break;
  }
  if (marker) notes.push(pick(title + "|label", [
    `Judul lengkap rekaman ini diakhiri dengan angka ${marker[1]} dalam tanda kurung.`,
    `Tepat di belakang nama videonya tercantum penanda ${marker[0]}.`,
    `Ada satu penanda tambahan pada nama video, yakni angka ${marker[1]} di bagian akhir.`,
    `Angka ${marker[1]} dalam tanda kurung melengkapi judul yang tercatat di katalog.`,
  ]));
  return notes;
}

// Specific readings are keyed by the exact cleaned title. An owner rename
// invalidates the line automatically. Durations and hosts always come from data.
const PREMISES = new Map([
  ["jilbab selingkuh", "Dua kata merangkum pokok cerita ini. Yang pertama menggambarkan penampilan, sementara yang kedua mengungkap konflik dalam sebuah hubungan, yaitu perselingkuhan."],
  ["Brother musang challenge (480)", "Apa tantangan yang dimaksud dengan “musang”? Judul berbahasa campuran ini menyandingkan kata itu dengan “Brother” dan “challenge”, lalu ditutup dengan angka 480 dalam tanda kurung."],
  ["Lena - Masa Liburan Enaknya Buat Adu Mekanik", "Apa yang enak dilakukan saat liburan? Dalam judul yang menyebut nama Lena ini, jawabannya datang lewat ungkapan santai “adu mekanik”. Dua kata itu menjadi inti permainan bahasa dalam judulnya."],
  ["Kenalan di Tiktok Langsung Main Ke OYO", "Dari perkenalan di TikTok, ceritanya langsung beralih ke kunjungan ke OYO. Kata “langsung” merangkum jarak antara perkenalan lewat media sosial dan pertemuan yang jadi pokok cerita."],
  ["Ajak Pacar Baru Check-in Dihotel", "Hubungan yang masih baru dan ajakan untuk check-in menjadi dua unsur utama ceritanya. Hotel dipilih sebagai tempat tujuan pasangan itu, sementara siapa yang mengajukan ide tersebut dibiarkan terbuka."],
  ["Awalnya Curhat Dibelakang Rumah Eh Kok Lama Lama Dibuka", "Mulanya hanya curhat di belakang rumah. Di tengah kalimat, seruan “eh kok” mengubah nada cerita. Ada kesan heran pada apa yang terjadi pelan-pelan sesudah obrolan itu dimulai."],
  ["Baby Suji - Baju Kebaya Coklat (720)", "Kebaya berwarna cokelat menjadi ciri yang paling mudah dikenali dari judul ini. Nama Baby Suji muncul di depan, disusul deskripsi singkat busananya dan angka 720 dalam tanda kurung."],
  ["Main di Hotel 3", "Hotel menjadi satu-satunya tempat yang disebut. Kata “main” membiarkan kegiatannya terbuka untuk ditafsirkan, sementara angka tiga di akhir memberi penanda khusus pada judul yang hanya terdiri dari empat kata itu."],
  ["MIA TIKTOK 2", "Nama Mia ditulis berdampingan dengan TikTok, lalu diikuti angka dua. Ketiga unsur itu menjadi penanda untuk membedakan rekaman ini saat menelusuri koleksi yang berkaitan dengan media sosial."],
  ["Salma Timezone Blunder Viral", "Ada dua nama yang langsung menarik perhatian, Salma dan Timezone. Kata “blunder” menyiratkan adanya sebuah kekeliruan, tetapi judul singkat ini membiarkan bentuk kekeliruan itu menjadi pertanyaan terbuka."],
  ["di oyo sama pacar percakapan", "Obrolan sepasang kekasih menjadi titik perhatian dalam rekaman ini. OYO memberi petunjuk tentang tempatnya, sedangkan penyebutan pacar menjelaskan hubungan antara orang yang terlibat dalam percakapan tersebut."],
]);

const STYLE_COUNT = 12;

function render(video, notes, extra, style) {
  const { title, source, category, duration } = video;
  const time = durationWords(duration);
  const name = `“${title}”`;
  const sections = list.format([category, ...video.related.slice(0, 3)]);
  const angle = notes.join(" ");
  const credits = [
    [`${name} masuk dalam pilihan video ${category} dari ${source}.`, `Dari awal sampai akhir, rekaman ini berlangsung selama ${time}.`],
    [`Di ${source}, video ${name} berdurasi ${time}.`, `Dalam katalog, judul ini berada di bawah kategori ${category}.`],
    [`${name} merupakan salah satu judul dalam koleksi ${category}.`, `Versi yang tersedia di sini bersumber dari ${source} dengan durasi ${time}.`],
    [`Dengan durasi ${time}, ${name} termasuk dalam koleksi video ${source}.`, `Kategori utama untuk rekaman ini adalah ${category}.`],
    [`Di antara judul dalam kategori ${category} ada ${name}.`, `Video dari ${source} ini memiliki waktu putar keseluruhan ${time}.`],
    [`${source} menjadi sumber untuk video berjudul ${name}.`, `Video sepanjang ${time} tersebut dikelompokkan bersama judul lain dalam kategori ${category}.`],
    [`Salah satu rekaman ${source} yang masuk dalam kategori ${category} adalah ${name}.`, `Waktu putar keseluruhannya mencapai ${time}.`],
    [`${name} berdurasi ${time} dari awal sampai akhir.`, `Judul ini bersumber dari ${source} dan menjadi bagian dari koleksi video dalam kategori ${category}.`],
  ];
  if (style < credits.length) {
    const [intro, closing] = credits[style];
    return [intro, angle, closing, extra].filter(Boolean).join(" ");
  }
  const tag = video.tags.length ? ` Tag yang menyertai rekaman ini meliputi ${list.format(video.tags)}.` : "";
  const classification = video.related.length
    ? `Dengan ${category} sebagai kategori utama, video ini juga tercantum dalam koleksi ${list.format(video.related.slice(0, 3))}.`
    : `Video ini menjadi bagian dari koleksi ${category}.`;
  return [
    `${angle} Itulah gambaran singkat dari ${name}, video berdurasi ${time} yang bersumber dari ${source}. ${classification}`,
    `${name} adalah rekaman ${source} sepanjang ${time}. ${angle} ${classification}`,
    `${angle} Dalam katalog, judul lengkapnya adalah ${name}. Rekaman dari ${source} ini berdurasi ${time} dan tercantum di bagian ${sections}.`,
    `${name} berasal dari ${source} dengan waktu putar ${time}. ${angle} ${classification}`,
  ][style - credits.length] + tag;
}

function context(video) {
  const { related, tags, title, id } = video;
  const extra = list.format(related.slice(0, 3));
  if (extra && tags.length) {
    const labels = list.format(tags);
    return pick(id + "both", [
      `Video ini juga masuk dalam koleksi ${extra} dan memiliki tag ${labels}.`,
      `Selain tampil di bagian ${extra}, judul ini juga diberi penanda ${labels}.`,
      `Tag ${labels} melengkapi keterangan video yang juga tercantum dalam koleksi ${extra}.`,
    ]);
  }
  if (extra) return pick(title + "sections", [
    `Koleksi ${extra} juga memuat rekaman yang sama.`,
    `Judul ini juga muncul di bagian ${extra}, berdampingan dengan video lain dalam koleksi tersebut.`,
    `Di luar kategori utamanya, video ini turut masuk dalam pilihan ${extra}.`,
    `Selain di ${video.category}, rekaman ini dapat ditemukan dalam koleksi ${extra}.`,
    `Rekaman yang sama tercantum pula dalam daftar video ${extra}.`,
  ]);
  if (!tags.length) return "";
  return `Dalam katalog, judul ini juga bisa dikenali lewat penanda ${list.format(tags)}.`;
}

const firstSentence = (text) => text.split(/[.!?]\s+/u, 1)[0];

function buildSynopsis(video, openings) {
  const premise = PREMISES.get(video.title);
  const notes = premise ? [premise] : notesFor(video.title);
  if (!notes.length) return "";
  const extra = context(video);
  const start = hash(video.id + "|style") % STYLE_COUNT;
  for (let size = Math.min(2, notes.length); size <= Math.min(3, notes.length); size++) {
    for (let offset = 0; offset < STYLE_COUNT; offset++) {
      const style = (start + offset) % STYLE_COUNT;
      const text = render(video, notes.slice(0, size), extra, style);
      if (words(text) < 50 || words(text) > 110) continue;
      if (openings.has(firstSentence(text))) continue;
      return text;
    }
  }
  return "";
}

async function main() {
  if (!Number.isSafeInteger(COUNT) || COUNT < 1) throw new Error("Invalid --count");
  const server = await createServer({ root: ROOT, server: { middlewareMode: true }, appType: "custom", logLevel: "error" });
  try {
    const { listSitemapWatchEntries } = await server.ssrLoadModule("/src/lib/catalog/sitemap-entries.ts");
    const { isSafeManualDescription } = await server.ssrLoadModule("/src/lib/seo.ts");
    const { minorContentReason } = await server.ssrLoadModule("/src/lib/catalog/minor-detector.js");
    const lock = await server.ssrLoadModule("/src/lib/catalog/minor-lock.js");
    const { isPublicHidden, isCatalogBlocked, isLockedMinor, loadItems } = await server.ssrLoadModule("/src/lib/catalog/local-cache.ts");
    const { findCategory } = await server.ssrLoadModule("/src/lib/catalog/categories.ts");
    const { excludedFromOverview } = await server.ssrLoadModule("/src/lib/catalog/overview-exclusions.ts");
    const entries = await listSitemapWatchEntries();
    const { byId, bySlug } = await loadItems();
    // Use the actual public category memberships, including owner-assigned extras.
    const sections = new Map();
    for (const [slug, members] of bySlug) {
      const label = findCategory(slug)?.label;
      if (!label || slug === "bokep") continue;
      for (const { id } of members) {
        if (!sections.has(id)) sections.set(id, new Set());
        sections.get(id).add(label);
      }
    }
    // Additional editorial exclusions apply only to offline candidates.
    const sensitive = /\b(?:college|ponakan|keponakan|bocil|siswi|siswa|mahasisw[ai]|sekolah|murid|pelajar|seragam|kampus|paksa|dipaksa|pingsan|tidur|bocor|kesebar|tersebar|kesakitan|mabuk|perkosa|diperkosa|brondong|berondong|anak|incest|tiri|kakak|kaka|dedek|dede|adik|adek|sd|muda belia|gadis kecil|hijab kecil|smp|sma|smk|abg|bocah|remaja|cilik|bawah umur|belia|teens?)(?:nya|ku|mu)?\b/i;
    function safe(text) {
      return isSafeManualDescription(text) && !minorContentReason(text) && !lock.lockedMinorReason(text)
        && !lock.schoolReason(text) && !lock.isHardMinorWording(text)
        && !sensitive.test(text);
    }

    const out = new Map();
    const openings = new Set();
    let scanned = 0;
    const seen = new Set();
    // listSitemapWatchEntries already breaks equal view counts by lastmod and ID.
    for (const item of entries) {
      scanned++;
      const { id, duration, source } = item;
      const raw = byId.get(id);
      if (!raw || isLockedMinor(raw) || raw.hidden || item.description || !duration || !source || !item.category ||
          !/^[a-zA-Z0-9_-]{3,64}$/.test(id) || lock.isLockedMinorId(id) || isCatalogBlocked(id) ||
          excludedFromOverview(id, item.title) || await isPublicHidden(id)) continue;
      const title = cleanTitle(item.title);
      const category = findCategory(item.category)?.label;
      const tags = Array.isArray(raw.tags) ? raw.tags.filter((t) => typeof t === "string") : [];
      if (!category || !title || /https?:|www\.|[<>]|\.com\b|\*\*|collection dr|\b(?:penguin|pinguin)\b/i.test(title)) continue;
      if (![item.title, title, category, source, ...tags].every(safe) || !safe([title, category, ...tags].join(" "))) continue;
      const related = [...(sections.get(id) || [])].filter((label) => label !== category);
      if (!related.every(safe)) continue;
      const key = title.toLowerCase();
      if (seen.has(key)) continue;
      const labels = related.map((label) => label.toLowerCase());
      const uniqueTags = tagWords(tags, title, category).filter((tag) => !labels.includes(tag));
      const text = buildSynopsis({ id, duration, source, title, category, related, tags: uniqueTags }, openings);
      if (!text || !safe(text)) continue;
      openings.add(firstSentence(text));
      seen.add(key);
      out.set(id, text);
      if (out.size === COUNT) break;
    }
    const counts = [...out.values()].map(words);
    console.log({ written: out.size, scanned, minWords: Math.min(...counts), maxWords: Math.max(...counts) });
    if (out.size !== COUNT) throw new Error("Insufficient eligible entries. Existing shards preserved.");
    if (DRY) return;
    const shards = Array.from({length: SHARD_COUNT}, () => new Map());
    for (const [id, text] of out) shards[parseInt(synopsisShardName(id), 16)].set(id, text);
    fs.mkdirSync(OUT_DIR, { recursive: true });
    for (const [index, shard] of shards.entries()) {
      const name = index.toString(16).padStart(2, "0") + ".json";
      const sorted = Object.fromEntries([...shard].sort(([a], [b]) => a.localeCompare(b)));
      fs.writeFileSync(path.join(OUT_DIR, name), JSON.stringify(sorted, null, 1) + "\n");
    }
  } finally {
    await server.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
