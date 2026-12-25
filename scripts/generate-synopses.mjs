#!/usr/bin/env node
// Offline only. Run with Node 24, optionally --dry to audit without writing.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { SHARD_COUNT, synopsisShardName } from "../src/lib/synopses/synopsis-store.ts";
import { humanSynopsis, synopsisCategoryLabel } from "../src/lib/synopses/human-synopsis.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = path.join(ROOT, "public", "synopses");

const DRY = process.argv.includes("--dry");
function hash(seed) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return Math.abs(h | 0);
}
const pick = (seed, list) => list[hash(seed) % list.length];

function cleanTitle(raw) {
  let t = String(raw || "")
    .replace(/_+/g, " ")
    .trim();
  t = t.replace(/\s*[([]\s*(koleksi\s+)?dr\.?\s*pinguin[^)\]]*[)\]]\s*/gi, " ");
  for (let i = 0; i < 3; i++)
    t = t.replace(/[\s\-–—|:·,]*\b(koleksi\s+)?dr\.?\s*pinguin(\.com)?\s*$/i, "");
  t = t.replace(/\s*[-–|]\s*koleksidrpinguin\.com\s*$/i, "");
  t = t.replace(/\s*[-–|]*\s*(?:collection|koleksi)\s+dr\.?\s*(?:p(?:i|e)nguin|harimau)\b.*$/i, "");
  return t
    .replace(/\s+/g, " ")
    .replace(/^[\s\-–|]+|[\s\-–|]+$/g, "")
    .trim();
}

function durationWords(seconds) {
  const units = [
    [Math.floor(seconds / 3600), "jam"],
    [Math.floor(seconds / 60) % 60, "menit"],
    [seconds % 60, "detik"],
  ];
  return units
    .filter(([value]) => value)
    .map(([value, unit]) => `${value} ${unit}`)
    .join(" ");
}

const GENERIC = new Set([
  "telegram",
  "bokep",
  "indo",
  "videy",
  "byse",
  "doodstream",
  "lulustream",
  "streamtape",
  "putarin",
  "vidara",
  "mxdrop",
  "indoav",
  "userbokep",
  "viral",
  "cantik",
  "lainnya",
  "umum",
  "folder",
  "series",
  "dood",
]);
const list = new Intl.ListFormat("id", { type: "conjunction" });

function tagWords(tags, title, category) {
  const names = tags.map((tag) => tag.trim().toLowerCase().replaceAll("-", " "));
  return [...new Set(names)]
    .filter(
      (tag) =>
        /^[a-z][a-z ]{1,30}$/.test(tag) &&
        !GENERIC.has(tag) &&
        !title.toLowerCase().includes(tag) &&
        category.toLowerCase() !== tag,
    )
    .slice(0, 3);
}

// Specific readings are keyed by the exact cleaned title. An owner rename
// invalidates the line automatically. Durations and hosts always come from data.
const PREMISES = new Map([
  [
    "jilbab selingkuh",
    "Dua kata merangkum pokok cerita ini. Yang pertama menggambarkan penampilan, sementara yang kedua mengungkap konflik dalam sebuah hubungan, yaitu perselingkuhan.",
  ],
  [
    "Brother musang challenge (480)",
    "Apa tantangan yang dimaksud dengan “musang”? Judul berbahasa campuran ini menyandingkan kata itu dengan “Brother” dan “challenge”, lalu ditutup dengan angka 480 dalam tanda kurung.",
  ],
  [
    "Lena - Masa Liburan Enaknya Buat Adu Mekanik",
    "Apa yang enak dilakukan saat liburan? Dalam judul yang menyebut nama Lena ini, jawabannya datang lewat ungkapan santai “adu mekanik”. Dua kata itu menjadi inti permainan bahasa dalam judulnya.",
  ],
  [
    "Kenalan di Tiktok Langsung Main Ke OYO",
    "Dari perkenalan di TikTok, ceritanya langsung beralih ke kunjungan ke OYO. Kata “langsung” merangkum jarak antara perkenalan lewat media sosial dan pertemuan yang jadi pokok cerita.",
  ],
  [
    "Ajak Pacar Baru Check-in Dihotel",
    "Hubungan yang masih baru dan ajakan untuk check-in menjadi dua unsur utama ceritanya. Hotel dipilih sebagai tempat tujuan pasangan itu, sementara siapa yang mengajukan ide tersebut dibiarkan terbuka.",
  ],
  [
    "Awalnya Curhat Dibelakang Rumah Eh Kok Lama Lama Dibuka",
    "Mulanya hanya curhat di belakang rumah. Di tengah kalimat, seruan “eh kok” mengubah nada cerita. Ada kesan heran pada apa yang terjadi pelan-pelan sesudah obrolan itu dimulai.",
  ],
  [
    "Baby Suji - Baju Kebaya Coklat (720)",
    "Kebaya berwarna cokelat menjadi ciri yang paling mudah dikenali dari judul ini. Nama Baby Suji muncul di depan, disusul deskripsi singkat busananya dan angka 720 dalam tanda kurung.",
  ],
  [
    "Main di Hotel 3",
    "Hotel menjadi satu-satunya tempat yang disebut. Kata “main” membiarkan kegiatannya terbuka untuk ditafsirkan, sementara angka tiga di akhir memberi penanda khusus pada judul yang hanya terdiri dari empat kata itu.",
  ],
  [
    "MIA TIKTOK 2",
    "Nama Mia ditulis berdampingan dengan TikTok, lalu diikuti angka dua. Ketiga unsur itu menjadi penanda untuk membedakan rekaman ini saat menelusuri koleksi yang berkaitan dengan media sosial.",
  ],
  [
    "Salma Timezone Blunder Viral",
    "Ada dua nama yang langsung menarik perhatian, Salma dan Timezone. Kata “blunder” menyiratkan adanya sebuah kekeliruan, tetapi judul singkat ini membiarkan bentuk kekeliruan itu menjadi pertanyaan terbuka.",
  ],
  [
    "di oyo sama pacar percakapan",
    "Obrolan sepasang kekasih menjadi titik perhatian dalam rekaman ini. OYO memberi petunjuk tentang tempatnya, sedangkan penyebutan pacar menjelaskan hubungan antara orang yang terlibat dalam percakapan tersebut.",
  ],
]);

// Read cues as wording, never as a claim about identity or events in the footage.
const englishPremises = new Map([
  [
    "Sa Kwarto Ni Gf Nangyare",
    "The phrase “Sa Kwarto Ni Gf” places this account in a girlfriend’s room. The title gives away the location while leaving the event itself open.",
  ],
  [
    "Kenalan di Tiktok Langsung Main Ke OYO",
    "An introduction on TikTok leads straight to a visit to OYO. One Indonesian word, “langsung”, captures the quick change from an online acquaintance to a meeting in person.",
  ],
  [
    "Lena - Masa Liburan Enaknya Buat Adu Mekanik",
    "What would Lena do with time off? The title offers a playful answer in the Indonesian phrase “adu mekanik”, a challenge to put skills to the test.",
  ],
  [
    "Ajak Pacar Baru Check-in Dihotel",
    "The relationship is new, and so is the invitation to check into a hotel. The title leaves it open which partner suggested the visit.",
  ],
  [
    "Awalnya Curhat Dibelakang Rumah Eh Kok Lama Lama Dibuka",
    "It starts with a heart-to-heart behind the house. Then comes “eh kok”, an Indonesian expression of surprise that shifts the tone as the conversation unfolds.",
  ],
  [
    "Baby Suji - Baju Kebaya Coklat (720)",
    "A brown kebaya is the distinguishing detail in this portrait of Baby Suji. The original title pairs the name with a brief description of the outfit and the number 720.",
  ],
]);
PREMISES.set(
  "Sa Kwarto Ni Gf Nangyare",
  "Kamar sang pacar menjadi latar cerita ini. Ungkapan “Sa Kwarto Ni Gf” langsung memberi tahu tempatnya, sementara hal yang terjadi di sana masih menjadi pertanyaan.",
);
const cues = [
  [
    /\b(?:cosplayer|cosplay)\b/i,
    "Penampilan yang terinspirasi oleh tokoh fiksi menjadi pokok tema cosplay dalam judul ini.",
    "The cosplay reference draws attention to an appearance inspired by a fictional character.",
  ],
  [
    /\b(?:rame[- ]rame|ramai[- ]ramai)\b/i,
    "Ungkapan “$” mengisyaratkan suasana berkelompok tanpa merinci jumlah orang yang terlibat.",
    "The expression “$” suggests a group setting without specifying the number of people involved.",
  ],
  [
    /\b(?:kompilasi|compilation|kumpulan)\b/i,
    "Beberapa cuplikan dihimpun dalam satu tayangan. Sebutan “$” pada judul memperkenalkan format kumpulan ini.",
    "The term “$” presents the item as a collection of clips grouped together in one recording.",
  ],
  [
    /\b(?:homemade|buatan sendiri|rekam sendiri)\b/i,
    "Pembuatnya memakai istilah “$” untuk menggambarkan gaya rekaman yang dekat dengan video rumahan.",
    "The description “$” suggests a home recording style, a specific detail about the way the title presents the video.",
  ],
  [
    /\b(?:AI|kecerdasan buatan)\b/i,
    "Penanda “$” menghubungkan judul ini dengan karya yang memakai teknologi kecerdasan buatan.",
    "The label “$” connects this entry with work described as using artificial intelligence.",
  ],
  [
    /\b(?:bersama|bareng|berdua|duaan|berduaan)\b/i,
    "Yang ditekankan adalah momen bersama. Pilihan kata “$” memberi kesan bahwa pengalaman itu dibagi dengan orang lain.",
    "The expression “$” puts an emphasis on company and suggests an experience shared with someone else.",
  ],
  [
    /\b(?:masak|memasak|jaga toko|jualan|pulang kerja|kerja lembur|lembur|workout|olahraga|joget|berenang|mandi)\b/i,
    "Kisahnya berangkat dari kegiatan sehari-hari yang disebut secara khusus dalam judul, yaitu “$”.",
    "An everyday activity gives the premise its point of departure, captured in the original expression “$”.",
  ],
  [
    /\b(?:today|tonight|yesterday|morning|pagi hari|hari ini|semalam)\b/i,
    "Ungkapan waktu “$” memberi kesan seperti sebuah catatan singkat tentang satu momen tertentu.",
    "The time reference “$” gives this title the feel of a brief diary entry about a particular moment.",
  ],
  [
    /\b(?:you|your|kamu|anda|lu|kau|elo)\b/i,
    "Lewat sapaan “$”, kalimatnya terasa seperti potongan percakapan yang ditujukan langsung kepada lawan bicara.",
    "The direct address “$” gives the title the sound of a line spoken to someone in conversation.",
  ],
  [
    /\b(?:want|mau|ingin|pengen|minta)\b/i,
    "Ada keinginan yang diutarakan secara langsung. Ungkapan “$” membuat permintaan itu terasa seperti bagian dari obrolan.",
    "The word “$” puts a wish or request at the centre of the premise, in the language of everyday conversation.",
  ],
  [
    /\b(?:cantik|ganteng|pretty|beautiful|beautifully)\b/i,
    "Kesan pertama yang disampaikan lewat kata “$” berkaitan dengan daya tarik penampilan seseorang.",
    "The description “$” puts a first impression of someone’s appearance at the centre of the title.",
  ],
  [
    /\b(?:suka|sukanya|senang|favorit|favourite|favorite)\b/i,
    "Soal selera pribadi ikut diangkat di sini lewat ungkapan “$” yang menandai sesuatu yang disukai.",
    "The expression “$” draws attention to a personal preference, giving the description a subjective point of view.",
  ],
  [
    /\b(?:season|musim)\s*\d+\b/i,
    "Nomor musim juga disebutkan. Penanda “$” membedakan rangkaian ini dari bagian cerita dengan nama seri yang sama.",
    "The season is specified as “$”, distinguishing this run of episodes within the larger series.",
  ],
  [
    /\b(?:the animation|animasi|animation)\b/i,
    "Keterangan “$” melengkapi nama karya dan memperkenalkan format animasi yang dipakai dalam penamaan versi ini.",
    "The words “$” identify this as the animated version in the original naming of the work.",
  ],
  [
    /\b(?:subtitle indonesia|sub indo|sub indonesia|sub indo(nesia)?|indo sub)\b/i,
    "Keterangan “$” menandai versi yang diberi label takarir bahasa Indonesia dalam koleksi ini.",
    "The label “$” identifies the edition listed with Indonesian subtitles.",
  ],

  [
    /\b(?:curhat|curahan hati)\b/i,
    "Ada sesuatu yang ingin diceritakan secara pribadi. Kata “curhat” menjadi titik awal obrolan itu.",
    "The Indonesian word “curhat” sets a personal tone. It means opening up to someone about a private concern.",
  ],
  [
    /\b(?:kenalan|berkenalan)\b/i,
    "Semuanya berawal dari perkenalan, saat dua orang baru mulai saling mengenal.",
    "An introduction gives the story its starting point, just as two people are getting to know one another.",
  ],
  [
    /\b(?:percakapan|ngobrol|obrolan)\b/i,
    "Apa yang dibicarakan? Obrolan menjadi bagian penting dari premisnya, meski isi percakapan itu sendiri masih terbuka.",
    "Conversation takes a central place here. The title draws attention to an exchange without quoting the full conversation.",
  ],
  [
    /\b(?:mantan)\b/i,
    "Satu hubungan sudah berakhir, tetapi sosok dari masa lalu itu kembali menjadi pokok cerita.",
    "A past relationship gives the premise its starting point, with a former partner back in focus.",
  ],
  [
    /\b(?:pacar|pacarnya|pacaran|kekasih|ayang)\b/i,
    "Hubungan sepasang kekasih menjadi benang merahnya. Sebutan yang dipakai untuk pasangan itu adalah “$”.",
    "The story centres on a romantic relationship. The original wording uses “$” to bring that relationship into focus.",
  ],
  [
    /\b(?:teman|temen|sahabat|temennya|temannya)\b/i,
    "Hubungan pertemanan memberi konteks pada kisah ini. Sosok yang ikut disebut sejak awal adalah seorang teman.",
    "Friendship is part of the setup. The word “$” introduces someone from a familiar social circle.",
  ],
  [
    /\b(?:tetangga|tetangganya)\b/i,
    "Ada sosok dari lingkungan rumah yang ikut disebut dalam cerita ini, yaitu seorang tetangga.",
    "The premise stays close to home, bringing a neighbour into the picture through the word “$”.",
  ],
  [
    /\b(?:liburan|berlibur|jalan[- ]jalan)\b/i,
    "Waktu luang di luar rutinitas sehari-hari menjadi latarnya, lewat ungkapan “$”.",
    "A break from the daily routine frames the premise. The phrase “$” introduces the idea of time away.",
  ],
  [
    /\b(?:pertama kali|pertamakali)\b/i,
    "Bagaimana rasanya mencoba sesuatu untuk pertama kali? Rasa penasaran itu muncul lewat kata “$”.",
    "What happens the first time? The phrase “$” puts the emphasis on an unfamiliar experience.",
  ],
  [
    /\b(?:selingkuh|perselingkuhan)\b/i,
    "Perselingkuhan menjadi sumber konflik dalam kisah ini. Pertanyaan tentang kesetiaan pasangan muncul sejak awal.",
    "Infidelity drives the conflict in the premise, raising a question of trust between partners from the outset.",
  ],
  [
    /\b(?:video call|vcs|telepon|nelpon)\b/i,
    "Ada percakapan yang berlangsung lewat sambungan jarak jauh, seperti tersirat dari istilah “$”.",
    "The reference to “$” adds distance to the exchange, suggesting a call rather than a face-to-face conversation.",
  ],
  [
    /\b(?:tiktok|instagram|hot51|tevi|mango live|bigo|selebgram)\b/i,
    "Dunia media sosial ikut masuk ke dalam cerita lewat penyebutan “$”.",
    "The reference to “$” places the title in the world of social media and online personalities.",
  ],
  [
    /\b(?:live|livestream|siaran langsung)\b/i,
    "Sebutan “$” mengaitkan rekaman ini dengan siaran langsung. Di sini, siaran itu tercatat sebagai video yang bisa diputar kembali.",
    "The label “$” connects this entry with live broadcasting. The catalogue presents it as a recording available for replay.",
  ],
  [
    /\b(?:malay|melayu|malaysia|china|indo|indonesia|jepang|japanese|korea|bali|bandung|jakarta|surabaya)\b/i,
    "Sebutan “$” memberi konteks pada judul asli, tanpa memastikan di mana rekaman itu dibuat.",
    "The reference to “$” provides a regional cue without establishing where the recording was made.",
  ],
  [
    /\b(?:tantangan|challenge|prank)\b/i,
    "Istilah “$” membuat orang bertanya-tanya bagaimana tanggapan mereka yang terlibat. Hasil akhirnya masih menjadi pertanyaan.",
    "The word “$” sets up a question about the response it will draw, leaving the outcome open.",
  ],
  [
    /\b(?:ojol|ojek online)\b/i,
    "Layanan ojek daring ikut menjadi bagian dari keseharian yang diceritakan di sini.",
    "The Indonesian expression “$” refers to app-based motorcycle taxis, giving the premise an everyday transport connection.",
  ],
  [
    /\b(?:baru bangun|pagi|siang|sore|malam minggu|tengah malam|malam|bulan madu)\b/i,
    "Kapan kisah ini berlangsung? Ungkapan “$” menjadi petunjuk waktu yang menyertai cerita.",
    "There is a time reference in the original phrasing. The expression “$” helps frame when the story takes place.",
  ],
  [
    /\b(?:pov|aku|saya|gue|gua|gw|ku)\b/i,
    "Penggunaan “$” memberi kesan cerita yang disampaikan langsung dari sudut pandang pribadi.",
    "The expression “$” gives the premise a personal perspective and a more conversational voice.",
  ],
  [
    /\b(?:ternyata|malah|eh kok|justru)\b/i,
    "Ada yang meleset dari dugaan awal. Ungkapan “$” menandai perubahan arah cerita itu.",
    "The expression “$” signals a change of direction, introducing a contrast with what was initially expected.",
  ],
  [
    /\b(?:sambil|sembari)\b/i,
    "Kata “$” menghubungkan dua kegiatan yang diceritakan berlangsung pada waktu yang sama.",
    "The word “$” connects two activities, suggesting that one takes place while the other is underway.",
  ],
  [
    /\b(?:rindu|kangen)\b/i,
    "Rasa rindu menjadi inti ungkapan “$” yang memberi nada personal pada cerita.",
    "The word “$” conveys the feeling of missing someone, adding a personal note to the premise.",
  ],
  [
    /\b(?:tante|janda|duda|istri|suami|pasutri)\b/i,
    "Sosok yang menjadi perhatian di sini diperkenalkan dengan sebutan “$”.",
    "The original title introduces a character through the term “$”, a clue to how the story frames that person.",
  ],
  [
    /\b(?:viral|trending)\b/i,
    "Kata “$” melekat pada nama video ini sebagai bagian dari judul aslinya, terlepas dari jumlah penayangan saat ini.",
    "The term “$” belongs to the original title and does not describe the current viewing figures.",
  ],
];
const english = new Intl.ListFormat("en");
const dates = ["id-ID", "en-GB"].map(
  (locale) => new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "Asia/Jakarta" }),
);
const places = {
  mobil: "a car",
  hotel: "a hotel",
  dapur: "a kitchen",
  "kamar mandi": "a bathroom",
  pantai: "a beach",
  kantor: "an office",
  kebun: "a garden",
  "belakang rumah": "the back of a house",
  kosan: "a rented room",
  kamar: "a room",
  rumah: "a house",
  jalan: "a street",
  "kolam renang": "a swimming pool",
  hutan: "a forest",
  sawah: "a rice field",
  taman: "a park",
  sofa: "a sofa",
  lift: "a lift",
  bali: "Bali",
};
const locationPattern = new RegExp("\\bdi\\s*(" + Object.keys(places).join("|") + ")\\b", "i");
const garment =
  /\b(?:daster|batik|blus|jilbab|hijab|tudung|(?:baju )?kebaya|baju|dress|kaos|rok|lingerie|kacamata|kaca mata)(?:\s+(?:hitam|merah|coklat|putih|biru|kuning|ungu|hijau|pink|abu abu|panjang|pendek))?\b/i;

function clues(title) {
  const lines = [];
  const place = title.match(locationPattern)?.[1]?.toLowerCase();
  if (place)
    lines.push([
      pick(title, [
        "Di mana kisahnya berlangsung? Judulnya langsung menyebut satu tempat, yaitu di " +
          place +
          ".",
        "Cerita ini mengambil latar di " + place + ", salah satu detail yang disebut sejak awal.",
        "Keterangan tempatnya cukup spesifik. Kisah ini berlatar di " + place + ".",
      ]),
      "The setting is " +
        places[place] +
        ", identified in the original Indonesian wording as “" +
        place +
        "”.",
    ]);
  const outfit = title.match(garment)?.[0];
  if (outfit)
    lines.push([
      pick(title, [
        "Dari segi penampilan, yang paling ditonjolkan adalah " + outfit.toLowerCase() + ".",
        "Satu detail penampilan yang langsung disebut dalam judulnya adalah " +
          outfit.toLowerCase() +
          ".",
        "Ada satu petunjuk tentang penampilan tokohnya, yakni " + outfit.toLowerCase() + ".",
      ]),
      "A detail of the look stands out in the original wording, which specifically mentions “" +
        outfit +
        "”.",
    ]);
  for (const [pattern, id, en] of cues) {
    const hit = title.match(pattern)?.[0];
    if (hit) lines.push([id.replace("$", hit), en.replace("$", hit)]);
  }
  return lines;
}

function clock(s) {
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60]
    .map((n, i) => (n ? n + " " + ["hour", "minute", "second"][i] + (n === 1 ? "" : "s") : ""))
    .filter(Boolean)
    .join(" ");
}

const partRe = /\b(episod(?:es?)?|eps?|part|bagian|vol(?:ume)?)\.?\s*#?\s*(\d{1,4})\b/i;
const phrases = (t) => t.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
function signature(t) {
  return t.replace(partRe, " ").replace(/\s+/g, " ").trim().toLowerCase();
}

// Use only eligible peers. No other video's name or ID enters the paragraph.
function indexContext(videos) {
  const groups = new Map(),
    series = new Map(),
    sources = new Map();
  for (const v of videos) {
    const g = groups.get(v.category) ?? { times: [], terms: new Map() };
    if (v.duration) g.times.push(v.duration);
    for (const key of new Set(phrases(v.title))) g.terms.set(key, (g.terms.get(key) || 0) + 1);
    groups.set(v.category, g);
    if (v.duration) {
      const key = v.source + "|" + v.category;
      const times = sources.get(key) ?? [];
      times.push(v.duration);
      sources.set(key, times);
      v.times = times;
    }
    const part = v.title.match(partRe);
    if (part) {
      const key = v.category + "|" + part[1].toLowerCase() + "|" + signature(v.title);
      const numbers = series.get(key) ?? new Set();
      numbers.add(+part[2]);
      series.set(key, numbers);
      v.numbers = numbers;
    }
  }
  for (const g of groups.values()) g.times.sort((a, b) => a - b);
  for (const times of sources.values()) times.sort((a, b) => a - b);
  return groups;
}

function contextLines(v, g) {
  const { id, title, source, category, duration, related, tags, published } = v;
  const part = title.match(partRe);
  const lines = [];
  if (part) {
    const n = +part[2],
      label = /^ep/i.test(part[1]) ? "episode" : "bagian";
    const others = [...v.numbers]
      .filter((x) => x !== n)
      .sort((a, b) => Math.abs(a - n) - Math.abs(b - n) || a - b)
      .slice(0, 4)
      .sort((a, b) => a - b)
      .map(String);
    lines.push([
      "Penanda “" +
        part[0] +
        "” menempatkan judul ini pada " +
        label +
        " ke-" +
        n +
        " dalam rangkaiannya.",
      "The original numbering, “" +
        part[0] +
        "”, identifies this as " +
        (label === "episode" ? "episode" : "part") +
        " " +
        n +
        " in the sequence.",
    ]);
    if (others.length)
      lines.push([
        "Dalam rangkaian dengan nama yang sama di " +
          category +
          ", ada pula " +
          label +
          " bernomor " +
          list.format(others) +
          ".",
        "The same series is also listed in " +
          category +
          " under the numbers " +
          english.format(others) +
          ".",
      ]);
  }
  const code = title.match(/\b[A-Z]{2,8}[-_]\d{2,6}\b/i)?.[0] || title.match(/^\d{3,6}(?= )/)?.[0];
  if (code)
    lines.push([
      "Kode “" +
        code +
        "” turut tercantum dalam nama rekaman, penanda yang membedakannya dari judul lain dengan tema serupa.",
      "The code “" +
        code +
        "” forms part of the listing and distinguishes this entry from similarly named videos.",
    ]);
  if (related.length)
    lines.push(
      pick(id + "related", [
        [
          "Selain di " +
            category +
            ", video ini juga masuk dalam koleksi " +
            list.format(related) +
            ".",
          "The video also appears in the " +
            english.format(related) +
            " section" +
            (related.length > 1 ? "s" : "") +
            " of the catalogue.",
        ],
        [
          "Ada kaitan dengan koleksi lain juga. Judul yang sama tercantum di bagian " +
            list.format(related) +
            ".",
          "The catalogue cross-lists the same recording under " + english.format(related) + ".",
        ],
        [
          "Di luar kategori utamanya, rekaman ini juga tercatat di bawah label " +
            list.format(related) +
            ".",
          "Beyond its main category, the same entry carries the additional labels " +
            english.format(related) +
            ".",
        ],
      ]),
    );
  if (tags.length)
    lines.push([
      "Petunjuk lain tentang tema rekaman ini datang dari tag " + list.format(tags) + ".",
      "The additional tags " +
        english.format(tags) +
        " give a little more context to the subject of this recording.",
    ]);
  if (published) {
    const d = dates.map((f) => f.format(new Date(published)));
    lines.push(
      pick(id + "date", [
        [
          "Judul ini masuk ke katalog Koleksi Dr. Pinguin pada " + d[0] + ".",
          "Koleksi Dr. Pinguin lists " + d[1] + " as the publication date on this site.",
        ],
        [
          "Di Koleksi Dr. Pinguin, tanggal publikasi yang tercatat untuk video ini adalah " +
            d[0] +
            ".",
          "The entry joined the Koleksi Dr. Pinguin catalogue on " + d[1] + ".",
        ],
        [
          "Dalam arsip Koleksi Dr. Pinguin, video tersebut termasuk dalam terbitan tanggal " +
            d[0] +
            ".",
          "In the archive at Koleksi Dr. Pinguin, this title appears among the entries dated " +
            d[1] +
            ".",
        ],
      ]),
    );
  }
  if (duration && g.times.length >= 8) {
    const mid = g.times[Math.floor(g.times.length / 2)];
    const longer = duration > mid;
    const rel = longer ? "lebih panjang" : "lebih pendek",
      compare = longer ? "longer" : "shorter";
    if (duration !== mid)
      lines.push(
        pick(id + "range", [
          [
            "Dalam pilihan " +
              category +
              " ini, durasinya " +
              rel +
              " dari setidaknya separuh video yang waktu putarnya tercatat.",
            "It runs " +
              compare +
              " than at least half of the timed videos in this " +
              category +
              " selection.",
          ],
          [
            "Jika diurutkan menurut lama pemutaran, rekaman ini masuk ke separuh " +
              (longer ? "atas" : "bawah") +
              " daftar " +
              category +
              " yang memiliki data durasi.",
            "Ranked by length, it falls in the " +
              (longer ? "upper" : "lower") +
              " half of the timed recordings in this " +
              category +
              " selection.",
          ],
          [
            "Untuk ukuran rekaman di bagian " +
              category +
              ", durasi itu termasuk " +
              (longer ? "panjang" : "singkat") +
              ". Setidaknya separuh video dengan durasi tercatat punya waktu putar yang " +
              (longer ? "lebih pendek" : "lebih panjang") +
              ".",
            "By the standards of the timed " +
              category +
              " entries here, this is one of the " +
              compare +
              " recordings. Its length falls " +
              (longer ? "above" : "below") +
              " the midpoint of the ordered list.",
          ],
          [
            "Dari pilihan " +
              category +
              " yang diketahui durasinya, sedikitnya separuh " +
              (longer ? "selesai lebih cepat" : "berlangsung lebih lama") +
              " daripada rekaman ini.",
            "At least half of the timed titles selected for " +
              category +
              " run " +
              (longer ? "shorter" : "longer") +
              " than this one.",
          ],
          [
            "Kalau dibandingkan dengan judul lain di " +
              category +
              " yang memiliki catatan waktu putar, video ini berada di kelompok dengan durasi " +
              rel +
              ".",
            "Compared with the other timed entries in this " +
              category +
              " collection, the video sits on the " +
              compare +
              " side.",
          ],
        ]),
      );
  }
  const rare = phrases(title).filter(
    (w) => w.length >= 5 && /\p{L}/u.test(w) && g.terms.get(w) === 1,
  );
  if (rare.length && g.terms.size > 30 && !duration && !part) {
    const word = rare.sort((a, b) => b.length - a.length)[0];
    lines.push([
      "Di antara judul " +
        category +
        " dalam pilihan ini, hanya rekaman ini yang menyebut kata “" +
        word +
        "”.",
      "Among the " +
        category +
        " titles in this selection, this is the only one to use the word “" +
        word +
        "”.",
    ]);
  }
  if (!published && !duration)
    lines.push([
      "Panjang rekaman untuk edisi ini belum dicantumkan di katalog.",
      "No running time has been listed for this version of the recording.",
    ]);
  return lines;
}

// Supply context from matching catalogue fields when a short title has few cues.
const categoryNotes = {
  "AI Drama": [
    "Di sini, penanda AI menjelaskan jenis drama yang dipilih untuk koleksi ini. Penomoran pada masing-masing seri mengikuti judul aslinya.",
    "The AI label identifies the type of drama collected in this section. Individual series retain the numbering of their original titles.",
  ],
  Hentai: [
    "Di bagian ini, rekaman dikelompokkan berdasarkan genre animasi dewasa. Nama karya dipertahankan sesuai ejaan pada daftar aslinya.",
    "This section groups titles in the adult animation genre, keeping the original spelling of the work in the catalogue.",
  ],
  Jav: [
    "Pilihan JAV di Koleksi Dr. Pinguin menghimpun video dewasa Jepang. Nama tiap edisi mengikuti judul yang tercantum pada daftar video.",
    "The JAV selection at Koleksi Dr. Pinguin brings together Japanese adult titles, with each entry filed under the name of its listed edition.",
  ],
  Amatir: [
    "Koleksi Amatir menyatukan rekaman dengan beragam tema berdasarkan gaya video rumahan. Sebutan itu merujuk pada kategori tayangan, terlepas dari siapa yang membuatnya.",
    "The Amatir collection groups recordings by their amateur or home video style. The label describes a catalogue category without identifying the people behind the camera.",
  ],
  Jilbab: [
    "Jilbab menjadi penghubung dengan rekaman lain di bagian ini. Pengelompokan tersebut menyoroti busana tokoh, sementara judul masing-masing mengenalkan situasi yang berbeda.",
    "This collection groups entries by a detail of dress, the headscarf known in Indonesian as a jilbab. Each title supplies its own setting or subject.",
  ],
  Live: [
    "Di sini, Live adalah nama koleksi untuk rekaman siaran. Tanggal yang menyertai video di katalog merujuk pada publikasinya di situs ini.",
    "Live is the name of the collection for recorded broadcasts. A catalogue date refers to publication on this site.",
  ],
  Percakapan: [
    "Dalam pilihan Percakapan, unsur yang menghubungkan berbagai judul adalah obrolan antartokoh. Rekaman ini berada di antara tayangan dengan fokus tersebut.",
    "The Percakapan selection draws together videos where conversation is a point of interest, placing the exchange between people in focus.",
  ],
};
// A short title can share vocabulary with other parts of the public catalogue.
// Report only actual matches. Never infer a plot, performer or a shared series from a keyword.
function topicIndex(videos) {
  const index = new Map();
  for (const { title, category } of videos) {
    for (const token of new Set(phrases(title))) {
      if (
        token.length < 4 ||
        GENERIC.has(token) ||
        !/^\p{L}+$/u.test(token) ||
        /^(?:dengan|yang|sama|episode|episodes|part|untuk|this|with|have|just|that|from|lagi|video|dari|banget|bikin|jadi|sampai|sampe|terbaru|full|dalam|karena|while|sudah|seperti|koleksi|sendiri|baru|buat|lebih|terus|langsung|pake|rame)$/.test(
          token,
        )
      )
        continue;
      const set = index.get(token) ?? new Set();
      set.add(category);
      index.set(token, set);
    }
  }
  return index;
}

function linksFor(v, index) {
  const lines = [];
  const tokens = phrases(v.title).filter((t) => index.get(t)?.size > 1);
  const key = tokens.sort(
    (a, b) => index.get(a).size - index.get(b).size || b.length - a.length,
  )[0];
  if (key) {
    const other = [...index.get(key)]
      .filter((c) => c !== v.category)
      .sort()
      .slice(0, 2);
    lines.push(
      pick(v.id + "match", [
        [
          "Ada benang merah dengan koleksi " +
            list.format(other) +
            ". Kata “" +
            key +
            "” juga muncul dalam judul video di bagian tersebut.",
          "The word “" +
            key +
            "” also occurs in titles filed under " +
            english.format(other) +
            ", connecting the wording here with other parts of the collection.",
        ],
        [
          "Sebutan “" +
            key +
            "” menghubungkan judul ini dengan pilihan di bagian lain. Di katalog, kata itu juga muncul pada judul dalam kategori " +
            list.format(other) +
            ".",
          "The phrase “" +
            key +
            "” links this entry to the " +
            english.format(other) +
            " selection, where it also appears in the wording of other titles.",
        ],
        [
          "Tema di bagian " +
            v.category +
            " terkadang bersinggungan dengan koleksi lain. Misalnya, kata “" +
            key +
            "” di sini juga dipakai dalam judul di bagian " +
            list.format(other) +
            ".",
          "There is a small overlap with " +
            english.format(other) +
            " in the wording of the title. Both this entry and others there use the term “" +
            key +
            "”.",
        ],
      ]),
    );
  }
  if (v.source === "Videy")
    lines.push([
      "Nama Videy di sini merujuk pada layanan pemutaran. Kumpulan ini mempertemukan klip dari sumber yang sama dengan berbagai gaya penamaan, termasuk penggalan kalimat seperti judul di atas.",
      "The Videy collection groups clips by playback service. Entries from the same source keep a variety of original names, including short captions like the one used here.",
    ]);
  return lines;
}

function supplement(v, lang, index) {
  const { title, source, category, duration, published } = v;
  const lines = [];
  const cut = title.match(/\((360|480|720|1080|2160)p?\)$/i);
  if (cut)
    lines.push([
      "Angka " +
        cut[1] +
        " dalam tanda kurung menandai versi yang tercantum di katalog. Resolusi pemutaran bergantung pada berkas yang tersedia dari " +
        source +
        ".",
      "The number " +
        cut[1] +
        " in parentheses identifies the listed edition. The actual playback resolution depends on the file available from " +
        source +
        ".",
    ]);
  lines.push(...linksFor(v, index));
  if (categoryNotes[category]) lines.push(categoryNotes[category]);
  if (!duration && published)
    lines.push([
      "Tanggal tersebut menandai kapan video masuk ke koleksi, terpisah dari waktu pembuatannya. Durasi untuk versi ini belum dicantumkan oleh katalog.",
      "That date marks publication in this collection, independently of when the recording was made. The listing gives no running time for this version.",
    ]);
  const suffix = title.match(/\((\d{1,2})\)$/)?.[1];
  if (suffix)
    lines.unshift([
      "Angka " +
        suffix +
        " dalam tanda kurung menjadi bagian dari nama rekaman ini. Dalam daftar video dari " +
        source +
        ", penomoran tersebut membedakan edisi yang tercatat di sini, tanpa keterangan lebih lanjut tentang urutan ceritanya.",
      "The number " +
        suffix +
        " in parentheses is part of the original name. It identifies this particular listing without establishing a sequence of events.",
    ]);
  if (duration) {
    const min = v.times[0],
      max = v.times.at(-1);
    if (min !== max)
      lines.push([
        "Sebagai pembanding, di antara rekaman " +
          source +
          " yang dipilih untuk bagian " +
          category +
          " ini, durasi terpendek yang tercatat adalah " +
          durationWords(min) +
          " dan yang terpanjang mencapai " +
          durationWords(max) +
          ".",
        "For comparison, the timed recordings from " +
          source +
          " in this selection of " +
          category +
          " entries range from " +
          clock(min) +
          " to " +
          clock(max) +
          " in length.",
      ]);
  } else if (published) {
    const day = new Date(published);
    const weekday = (locale) =>
      new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "Asia/Jakarta" }).format(day);
    lines.push([
      "Dalam kalender publikasi Koleksi Dr. Pinguin, rekaman dari " +
        source +
        " ini berada di antara judul yang masuk pada hari " +
        weekday("id-ID") +
        " waktu Indonesia bagian barat.",
      "In the publication calendar, this entry from " +
        source +
        " falls among the " +
        weekday("en-GB") +
        " listings for " +
        category +
        ".",
    ]);
  }
  return lines.map((p) => p[lang]);
}

const count = (s) => s.trim().split(/\s+/u).length;
function write(v, lang, details, context, index) {
  const { title, category, source, duration, id } = v;
  const t = "“" + title + "”";
  const time = duration ? (lang ? clock(duration) : durationWords(duration)) : "";
  const intro = pick(id + "style" + lang, [
    [
      t + " menjadi bagian dari koleksi " + category + " di Koleksi Dr. Pinguin.",
      t + " is part of the " + category + " collection at Koleksi Dr. Pinguin.",
    ],
    [
      "Di antara pilihan video dalam kategori " +
        category +
        ", ada satu judul dari " +
        source +
        " yang bernama " +
        t +
        ".",
      "One of the " +
        source +
        " recordings in the " +
        category +
        " collection is listed under the original title " +
        t +
        ".",
    ],
    [
      "Koleksi Dr. Pinguin menempatkan " + t + " dalam kategori " + category + ".",
      "Koleksi Dr. Pinguin files " + t + " under the heading " + category + ".",
    ],
    [
      "Dalam koleksi " + category + ", rekaman ini dikenal dengan judul " + t + ".",
      "In the " +
        category +
        " collection, this recording appears under its original name, " +
        t +
        ".",
    ],
    [
      "Salah satu judul yang berasal dari " +
        source +
        " di bagian " +
        category +
        " adalah " +
        t +
        ".",
      "From the " +
        category +
        " section comes " +
        t +
        ", a recording listed with " +
        source +
        " as its source.",
    ],
  ])[lang];
  const hasSource = intro.replace(t, "").includes(source);
  let main = [intro];
  const premise = (lang ? englishPremises : PREMISES).get(title);
  const observations = premise ? [premise] : details.slice(0, 3).map((pair) => pair[lang]);
  if (observations.length && hash(id + "order") % 2) main.unshift(observations.shift());
  main.push(...observations);
  let tail = [];
  if (time)
    tail.push(
      pick(id + "run", [
        [
          "Durasi " +
            (hasSource ? "rekaman ini" : "rekaman dari " + source) +
            " adalah " +
            time +
            ".",
          "The recording" + (hasSource ? "" : " from " + source) + " runs for " + time + ".",
        ],
        [
          "Dari awal hingga akhir, video " +
            (hasSource ? "ini" : "dari " + source + " ini") +
            " berlangsung selama " +
            time +
            ".",
          "From start to finish, the video" +
            (hasSource ? "" : " on " + source) +
            " lasts " +
            time +
            ".",
        ],
        [
          "Waktu putar yang tercatat untuk " +
            (hasSource ? "video ini" : "versi dari " + source) +
            " mencapai " +
            time +
            ".",
          "The listed running time for " +
            (hasSource ? "this video" : "the version on " + source) +
            " is " +
            time +
            ".",
        ],
      ])[lang],
    );
  else if (!hasSource)
    tail.push(
      lang
        ? "The version available here comes from " + source + "."
        : "Versi yang tersedia di halaman tonton ini berasal dari " + source + ".",
    );
  const min = lang ? 70 : 80,
    max = lang ? 120 : 130;
  for (const pair of context) {
    if (count([...main, ...tail].join(" ")) >= min) break;
    if (count([...main, ...tail, pair[lang]].join(" ")) <= max) tail.push(pair[lang]);
  }
  for (const text of supplement(v, lang, index)) {
    if (count([...main, ...tail].join(" ")) >= min) break;
    tail.push(text);
  }
  while (count([...main, ...tail].join(" ")) > max && main.length > 1 && main.at(-1) !== intro)
    main.pop();
  const body =
    main.join(" ") + (tail.length ? (main.length > 1 ? "\n\n" : " ") + tail.join(" ") : "");
  return body.trim();
}

export function informative(title) {
  if (
    !title ||
    /\b(?=[a-z0-9]{12,}\b)(?=[a-z0-9]*[0-9])(?=[a-z0-9]*[a-z])[a-z0-9]+/i.test(title) ||
    /^(?:video viral videy terbaru|video videy lagi rame|videy viral hari ini|videy indo lagi rame|videy lagi rame|link videy viral hari ini|video viral videy hari ini|koleksi videy|bokep videy indo)\s*#?\d+$/i.test(
      title,
    ) ||
    /https?:|www\.|[<>]|\.com\b|\*\*|collection dr|\b(?:penguin|pinguin)\b|\.(mp4|mov|mkv|webm)\b|@\w/i.test(
      title,
    )
  )
    return false;
  const relevant = phrases(title).filter(
    (w) =>
      /\p{L}/u.test(w) &&
      !GENERIC.has(w) &&
      !/^(?:video|link|terbaru|full|hd|part|episode|eps?|baru|the|and|dari|yang|dan|di|ke|ini|nya|a|of|for|to)$/.test(
        w,
      ),
  );
  return (
    relevant.length >= 2 || /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]{4}/u.test(title)
  );
}

export function syncShards(rows, dir = OUT_DIR, dry = false) {
  const buckets = Array.from({ length: SHARD_COUNT }, () => new Map());
  for (const [id, value] of rows) buckets[parseInt(synopsisShardName(id), 16)].set(id, value);
  if (!dry) fs.mkdirSync(dir, { recursive: true });
  let changed = 0;
  for (const [i, bucket] of buckets.entries()) {
    const file = path.join(dir, i.toString(16).padStart(2, "0") + ".json");
    const next =
      JSON.stringify(
        Object.fromEntries([...bucket].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
        null,
        1,
      ) + "\n";
    if (fs.existsSync(file) && fs.readFileSync(file, "utf8") === next) continue;
    changed++;
    if (!dry) fs.writeFileSync(file, next);
  }
  return changed;
}

async function main() {
  const server = await createServer({
    root: ROOT,
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true },
    appType: "custom",
    logLevel: "error",
  });
  try {
    const { listSitemapWatchEntries } = await server.ssrLoadModule(
      "/src/lib/catalog/sitemap-entries.ts",
    );
    const { isSafeManualDescription } = await server.ssrLoadModule("/src/lib/seo.ts");
    const { minorContentReason } = await server.ssrLoadModule("/src/lib/catalog/minor-detector.js");
    const lock = await server.ssrLoadModule("/src/lib/catalog/minor-lock.js");
    const { isPublicHidden, isCatalogBlocked, isLockedMinor, loadItems } =
      await server.ssrLoadModule("/src/lib/catalog/local-cache.ts");
    const { findCategory } = await server.ssrLoadModule("/src/lib/catalog/categories.ts");
    const { excludedFromOverview } = await server.ssrLoadModule(
      "/src/lib/catalog/overview-exclusions.ts",
    );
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
    const sensitive =
      /\b(?:santri(?:wati)?|pesantren|pramuka|smu|smpn?|sman?|smkn?|sekolahan|student|students|pupil|schoolgirls?|schoolboys?|college|ponakan|keponakan|bocil|siswi|siswa|mahasisw[ai]|sekolah|murid|pelajar|seragam|kampus|paksa|dipaksa|pingsan|tidur|bocor|kesebar|tersebar|kesakitan|mabuk|perkosa|diperkosa|brondong|berondong|anak|incest|tiri|kakak|kaka|dedek|dede|adik|adek|sd|muda belia|gadis kecil|hijab kecil|smp|sma|smk|abg|bocah|remaja|cilik|bawah umur|belia|teens?|school|schoolgirl|schoolboy|teenage|teenager|underage|child|kids?|loli|shota|rape|forced|leaked|hidden cam|spycam)(?:nya|ku|mu)?\b/i;
    function safe(text) {
      return (
        isSafeManualDescription(text) &&
        !minorContentReason(text) &&
        !lock.lockedMinorReason(text) &&
        !lock.schoolReason(text) &&
        !lock.isHardMinorWording(text) &&
        !sensitive.test(text)
      );
    }
    const videos = [];
    for (const item of entries) {
      const { id, duration, source } = item;
      const raw = byId.get(id);
      if (
        !raw ||
        isLockedMinor(raw) ||
        raw.hidden ||
        item.description ||
        !source ||
        !item.category ||
        !/^[a-zA-Z0-9_-]{3,64}$/.test(id) ||
        lock.isLockedMinorId(id) ||
        isCatalogBlocked(id) ||
        excludedFromOverview(id, item.title) ||
        (await isPublicHidden(id))
      )
        continue;
      const title = cleanTitle(item.title);
      const category = findCategory(item.category)?.label;
      const tags = Array.isArray(raw.tags) ? raw.tags.filter((t) => typeof t === "string") : [];
      if (!category || !informative(title)) continue;
      if (
        ![item.title, raw.title || item.title, title, category, source, ...tags].every(safe) ||
        !safe([title, category, ...tags].join(" "))
      )
        continue;
      const related = [...(sections.get(id) || [])].filter((label) => label !== category).sort();
      if (!related.every(safe)) continue;
      const labels = related.map((label) => label.toLowerCase());
      const uniqueTags = tagWords(tags, title, category).filter((tag) => !labels.includes(tag));

      // Same publication date the watch page shows (createdAt ?? date ?? bundled fallback date).
      const published = item.published;
      videos.push({
        id,
        title,
        category,
        source,
        duration,
        published,
        related: related.slice(0, 3),
        tags: uniqueTags,
      });
    }
    const rows = new Map();
    let noDuration = 0;
    for (const v of videos) {
      // Human templates (ID / MS / EN), same module the watch page runtime uses.
      const facts = {
        id: v.id,
        title: v.title,
        category: synopsisCategoryLabel(v.category),
        duration: v.duration,
        date: v.published,
      };
      const id = humanSynopsis(facts, "id"),
        ms = humanSynopsis(facts, "ms"),
        en = humanSynopsis(facts, "en");
      if (!id || !ms || !en || ![id, ms, en].every(safe)) continue;
      if (!v.duration) noDuration++;
      rows.set(v.id, { id, ms, en });
    }
    if (!rows.size) throw new Error("No eligible entries. Check catalogue before deleting assets.");
    console.log({
      entries: entries.length,
      eligible: videos.length,
      written: rows.size,
      noDuration,
      changed: syncShards(rows, OUT_DIR, DRY),
    });
  } finally {
    await server.close();
  }
}

/**
 * Daily incremental duration backfill for new live videos (public/durations.json).
 * Runs after the synopsis sync on GitHub Actions ("Sync public synopses"), commits its own
 * result, and never fails this script: errors and the hard timeout are only warnings.
 */
async function backfillNewDurations() {
  if (DRY || process.env.GITHUB_ACTIONS !== "true" || process.env.DURATION_BACKFILL === "0") return;
  try {
    const { spawnSync } = await import("node:child_process");
    const r = spawnSync("python3", ["scripts/duration-incremental.py", "--commit"], {
      cwd: ROOT,
      stdio: "inherit",
      timeout: 360_000,
    });
    if (r.error || r.status) console.warn("duration backfill skipped:", r.error?.message || `exit ${r.status}`);
  } catch (error) {
    console.warn("duration backfill skipped:", error);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main()
    .catch((error) => {
      console.error(error);
      process.exitCode = 1;
    })
    .finally(backfillNewDurations);
}
