// DomesticVids: static second site (Cloudflare Pages, Rp0). Built from this repo's catalog data.
// Content: IndoAV / Userbokep / Vidara / Byse uploads since 2026-12-01 that have a poster and are not hidden,
// blocked or dead. Titles are translated to English once with Workers AI (CF_AI_TOKEN + CF_ACCOUNT_ID, set on
// the Pages project) and cached by re-reading the previous deploy's /titles-en.json. Node built-ins only.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const OUT = path.join(ROOT, "dist-dv");
const SITE = (process.env.DV_SITE || "https://koleksidrpinguin.site").replace(/\/$/, "");
const SINCE = "2026-12-01";
const SOURCES = new Set(["IndoAV", "Userbokep", "Vidara", "Byse"]);
const HOST_RE = /indoav|userbokep|vidara|bysejikuar|byse/i;
const MINOR_RE = /\b(teen|teens|teenager|student|students|school|schoolgirl|schoolboy|underage|minor|child|children|kid|kids|young girl|little girl|loli|lolita|pelajar|siswi|siswa|smp|sma|sd|abg|bocil|pramuka)\b/i;
const MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

const CATS = {
  bokep: "Indonesian", "ai-plus": "AI Plus", jilbab: "Hijab", amatir: "Amateur", malaysia: "Malay", chindo: "Chinese-Indo",
  tante: "MILF", istri: "Wife", selingkuh: "Cheating", tobrut: "Busty", gangbang: "Group", viral: "Viral", percakapan: "Dirty Talk",
  colmek: "Solo", selebgram: "Influencer", sepong: "Oral", kosan: "Boarding House", ojol: "Driver", live: "Live Show", "open-bo": "Escort",
};
const catName = (c) => CATS[c] || String(c || "Indonesian").replace(/-/g, " ").replace(/\b\w/g, (m) => m.toUpperCase());
// Extra categories read from the title (Indonesian source + English), so one video can sit in several.
const TAGS = [
  ["Hijab", /hijab|jilbab|tudung|syumil|kerudung/], ["Chinese-Indo", /chindo/], ["Malay", /\bmalay|\bmly\b|melayu|malaysia|\bawek/],
  ["MILF", /\bmilf|\btante|\bmother|\bmom\b|\bibunya\b/], ["Wife", /isteri|\bistri|\bwife|\bwives|binor/], ["Girlfriend", /\bpacar|girlfriend|\blover\b|kekasih/],
  ["Solo", /colmek|masturbat|\bsolo\b/], ["Busty", /tobrut|busty|\btits\b|\bboobs/], ["Oral", /sepong|nyepong|blowjob|\bhisap|\boral\b/],
  ["Threesome", /threesome|gangbang|\b3some/], ["Live Show", /\blive\b|siaran|\bbigo\b/], ["Video Call", /jarak jauh|long distance|\bvcs\b|video call/],
  ["Car", /\bcar\b|\bmobil\b|\bkereta\b|\btruck|\btrak\b/], ["Outdoor", /outdoor|gunung|mountain|hutan|kebun|pantai|beach/], ["Bathroom", /\bmandi|bathroom|shower/],
  ["Viral", /viral|tiktok/], ["Dirty Talk", /percakapan|dirty talk/], ["Western", /blonde|brunette|redhead|\bbbc\b/], ["Series", /episod|\bpart\s?\d|\bdrama\b/],
  ["Creampie", /\bcrot\b|creampie|\bmani\b/], ["BBW", /\bbbw\b|gemuk|montok|\bpulen\b/], ["Influencer", /selebgram|tiktokers|influencer|\btalent\b/], ["Asian", /myanmar|\basia\b|\bthai\b|vietnam/],
];
const tagsFor = (v) => { const h = `${v.src} ${v.en}`.toLowerCase(); const out = [catName(v.cat)]; for (const [n, re] of TAGS) if (re.test(h) && !out.includes(n)) out.push(n); return out; };
const catSlug = (c) => catName(c).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

const readJson = (p, d) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return d; } };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const slugify = (s) => String(s).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "video";
const cleanTitle = (t) => String(t || "").replace(/\s*[-|–]\s*koleksidrpinguin\.com\s*$/i, "").replace(/\(?\s*koleksi\s*dr\.?\s*pinguin[^)]*\)?/ig, " ").replace(/koleksidrpinguin(\.com)?/ig, " ").replace(/\s+/g, " ").trim();
const fmtDate = (d) => { const x = new Date(d + "T00:00:00Z"); return isNaN(x) ? "" : x.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }); };
const fmtDur = (s) => { s = Math.round(Number(s) || 0); if (!s) return ""; const m = Math.floor(s / 60), r = s % 60; return `${m}:${String(r).padStart(2, "0")}`; };

// The source's trailing episode/part number must survive translation (an early build cut "Episode 07" to "Episode 0").
function keepNumber(src, en) {
  const m = String(src).match(/(\d+)\s*$/);
  if (!m) return en;
  const n = String(Number(m[1]));
  const e = String(en).trim();
  const t = e.match(/(\d+)\s*$/);
  if (t && String(Number(t[1])) === n) return e;
  return `${t ? e.slice(0, t.index).trim() : e} ${n}`.replace(/\s+/g, " ").trim();
}

async function getJson(url) {
  try { const r = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { "user-agent": "domesticvids-build" } }); return r.ok ? await r.json() : null; } catch { return null; }
}

function loadCatalog() {
  const dir = path.join(ROOT, "data");
  const files = fs.readdirSync(dir).filter((f) => /^videos(-latest(-p\d+)?)?\.json$/.test(f));
  const byId = new Map();
  for (const f of files) {
    const j = readJson(path.join(dir, f), []);
    for (const v of Array.isArray(j) ? j : j.videos || []) {
      if (!v || !v.id) continue;
      const prev = byId.get(v.id);
      if (!prev || String(v.updated_at || "") >= String(prev.updated_at || "")) byId.set(v.id, v);
    }
  }
  return [...byId.values()];
}

async function translate(items, cache) {
  const token = process.env.CF_AI_TOKEN, acct = process.env.CF_ACCOUNT_ID;
  const need = items.filter((v) => !v.en && !(cache[v.id] && cache[v.id].src === v.src));
  for (const v of items) if (cache[v.id] && cache[v.id].src === v.src) v.en = cache[v.id].en;
  if (!need.length) return 0;
  if (!token || !acct) { console.log(`[dv] no AI token, ${need.length} titles stay untranslated this build`); return 0; }
  const sys = "You translate Indonesian/Malay adult video titles into short, natural English titles for an 18+ site. Keep names and numbers. Translate slang by meaning (tudung/jilbab=hijab, mly=Malaysian, tante=MILF, ojol=ride-hailing driver, colmek=masturbating, sange=horny, janda=widow, chindo=Chinese-Indonesian, tobrut=busty). Never mention teens, students, school, uniforms or age. Keep each title under 80 characters and always keep the episode or part number at the end. Title Case. Reply with ONLY a JSON array of strings, same order and length as the input.";
  let done = 0;
  for (let i = 0; i < need.length && i < 900; i += 30) {
    const chunk = need.slice(i, i + 30);
    try {
      const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${acct}/ai/run/${MODEL}`, {
        method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ messages: [{ role: "system", content: sys }, { role: "user", content: JSON.stringify(chunk.map((v) => v.src)) }], max_tokens: 1500, temperature: 0.2 }),
        signal: AbortSignal.timeout(60000),
      });
      const j = await r.json().catch(() => null);
      let arr = j?.result?.response;
      if (typeof arr === "string") { const m = arr.match(/\[[\s\S]*\]/); arr = m ? JSON.parse(m[0]) : null; }
      if (!Array.isArray(arr) || arr.length !== chunk.length) { console.log("[dv] AI batch skipped", r.status); continue; }
      chunk.forEach((v, k) => { const en = String(arr[k] || "").replace(/\s+/g, " ").trim().slice(0, 140); if (en && !MINOR_RE.test(en)) { v.en = en; done++; } });
    } catch (e) { console.log("[dv] AI error", String(e?.message || e).slice(0, 120)); }
  }
  return done;
}

const CSS_V = Date.now().toString(36);
const FONTS = `<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,700;12..96,800&family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">`;
const ICON = {
  save: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M6 3h12v18l-6-4-6 4z"/></svg>',
  share: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7"/><path d="M12 3v12M7 8l5-5 5 5"/></svg>',
  grid: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/></svg>',
  home: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 3 3 10.5V21h6.5v-6h5v6H21V10.5z"/></svg>',
  search: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  back: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M15 5l-7 7 7 7"/></svg>',
  play: '<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>',
  chev: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M9 5l7 7-7 7"/></svg>',
};
const nav = (on) => `<nav class="nav">${[["/", "home", "Home"], ["/browse/", "grid", "Browse"], ["/saved/", "save", "Saved"]].map(([h, i, l]) => `<a href="${h}" class="nv${on === l ? " on" : ""}">${ICON[i]}<span>${l}</span></a>`).join("")}</nav>`;
const gate = `<div id="gate" hidden><div class="gbox"><div class="wm"><span class="lm"></span>Domestic<i>Vids</i></div><h2>Adults only <span class="b18">18+</span></h2><p>This site contains sexually explicit videos. By entering you confirm you are 18 or older and that viewing adult content is legal where you live.</p><button id="gate-ok">I am 18 or older, enter</button><a href="https://www.google.com" class="gno">Leave</a></div></div>`;
function page({ title, desc, canonical, body, head = "", cls = "", scripts = [] }) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(title)}</title><meta name="description" content="${esc(desc)}"><link rel="canonical" href="${SITE}${canonical}"><meta name="rating" content="adult"><meta name="rating" content="RTA-5042-1996-1400-1577-RTA">
<meta name="theme-color" content="#000"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:url" content="${SITE}${canonical}"><meta property="og:site_name" content="DomesticVids">
<link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="manifest" href="/manifest.webmanifest"><link rel="apple-touch-icon" href="/favicon.svg">${FONTS}<link rel="stylesheet" href="/app.css?v=${CSS_V}">${head}</head>
<body class="${cls}">${body}${gate}<script src="/app.js?v=${CSS_V}" defer></script>${scripts.join("")}<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='{"token":"095274fdf632445dbe844dc02db26e3e"}'></script></body></html>`;
}

function fmtViews(n) { n = Number(n) || 0; return n >= 1e6 ? (n / 1e6).toFixed(n < 1e7 ? 1 : 0).replace(/\.0$/, "") + "M" : n >= 1e3 ? (n / 1e3).toFixed(n < 1e4 ? 1 : 0).replace(/\.0$/, "") + "K" : String(n); }

function write(rel, content) { const p = path.join(OUT, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content); }

async function main() {
  const [hidden, prevTitles] = await Promise.all([getJson("https://koleksidrpinguin.com/api/hidden-ids?views=1"), getJson(`${SITE}/titles-en.json`)]);
  const hiddenIds = new Set(hidden?.ids || []);
  const block = new Set(Object.keys(readJson(path.join(ROOT, "src/lib/catalog/catalog-blocklist.json"), {}).ids || {}));
  const dead = new Set(Object.keys(readJson(path.join(ROOT, "src/lib/catalog/dead-sources.json"), {}).gone || {}));
  const cache = (prevTitles && typeof prevTitles === "object" && !Array.isArray(prevTitles)) ? prevTitles : {};

  let items = loadCatalog().filter((v) => {
    if (!SOURCES.has(v.source) && !HOST_RE.test(String(v.embed || ""))) return false;
    if (String(v.date || "") < SINCE) return false;
    if (v.hidden || v.title_hold || v.review_reason) return false;
    if (hiddenIds.has(v.id) || block.has(v.id) || dead.has(v.code) || dead.has(v.id)) return false;
    if (!/^https:\/\//.test(String(v.poster || v.thumbnail || ""))) return false;
    if (!/^https:\/\//.test(String(v.embed || ""))) return false;
    return true;
  }).map((v) => {
    const src = cleanTitle(v.title);
    const generic = !src || /^(bokep|video|koleksi)?\s*\d+$/i.test(src) || /^koleksi\s*dr/i.test(String(v.title));
    const num = (String(v.title).match(/(\d+)(?!.*\d)/) || [])[1] || "";
    return { id: v.id, src, en: generic ? `Indonesian Amateur Video ${num}`.trim() : "", poster: v.poster || v.thumbnail, embed: v.embed, source: v.source, cat: v.category || "bokep", date: String(v.date).slice(0, 10), dur: v.duration || 0, upd: v.updated_at || v.date };
  }).filter((v) => !MINOR_RE.test(v.src));

  // Same video uploaded to two hosts (owner keeps backups): show it once, extra hosts become "Server 2/3".
  const twins = new Map();
  items = items.filter((v) => {
    const k = v.src.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    v.alts = [];
    if (!k) return true;
    const a = twins.get(k);
    if (!a) { twins.set(k, v); return true; }
    (a.twinIds ||= []).push(v.id);
    if (a.embed !== v.embed && a.alts.length < 2) a.alts.push(v.embed);
    if (!a.dur && v.dur) a.dur = v.dur;
    return false;
  });

  // Views come from the main site (same video ids): own pageviews, twins added together.
  const VA = hidden?.views?.all || {}, VW = hidden?.views?.week || {};
  for (const v of items) { const ids = [v.id, ...(v.twinIds || [])]; v.views = ids.reduce((t, i) => t + (Number(VA[i]) || 0), 0); v.week = ids.reduce((t, i) => t + (Number(VW[i]) || 0), 0); }
  console.log(`[dv] views from main site: ${items.filter((v) => v.views > 0).length} videos have views`);
  const n = await translate(items, cache);
  for (const v of items) { if (!v.en) v.en = v.src; v.en = keepNumber(v.src, v.en); v.slug = `${slugify(v.en)}-${v.id.toLowerCase()}`; }
  items.sort((a, b) => b.date.localeCompare(a.date) || a.en.localeCompare(b.en, "en", { numeric: true }));
  console.log(`[dv] ${items.length} videos, ${n} newly translated`);

  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  for (const f of ["app.css", "app.js", "favicon.svg", "manifest.webmanifest"]) fs.copyFileSync(path.join(HERE, f), path.join(OUT, f));

  const titles = {};
  for (const v of items) titles[v.id] = { src: v.src, en: v.en };
  for (const [id, t] of Object.entries(cache)) if (!titles[id]) titles[id] = t; // keep for re-appearing items
  write("titles-en.json", JSON.stringify(titles));
  for (const v of items) v.tags = tagsFor(v);
  const mini = items.map((v) => ({ i: v.id, t: v.en, p: v.poster, g: v.tags, n: v.date, cn: catName(v.cat), cs: catSlug(v.cat), d: fmtDate(v.date).replace(/, \d{4}$/, ""), u: `/v/${v.slug}/`, l: fmtDur(v.dur), v: v.views || 0, w: v.week || 0 }));
  write("feed.json", JSON.stringify(mini));

  const cats = {};
  for (const v of items) for (const t of v.tags) (cats[t] ||= []).push(v);
  for (const v of items) v.tags = v.tags.filter((t, k) => k === 0 || cats[t].length >= 3);
  const catList = Object.entries(cats).filter(([c, l]) => l.length >= 3 || items.some((v) => catName(v.cat) === c)).sort((a, b) => b[1].length - a[1].length);
  const tabs = ["For you", "Trending", "Latest", ...catList.slice(0, 8).map(([c]) => c)];

  // Feed (home)
  const first = mini.slice(0, 3);
  write("index.html", page({
    title: "DomesticVids – Indonesian & Malay Amateur Videos",
    desc: `Swipe through ${items.length} Indonesian and Malaysian amateur videos. New videos every day.`,
    canonical: "/", cls: "feedpage",
    head: first[0] ? `<link rel="preload" as="image" href="${esc(first[0].p)}">` : "",
    body: `<div class="apph"><header class="fh"><a href="/" class="wm"><span class="lm"></span>Domestic<i>Vids</i></a><a href="/browse/" class="ib" aria-label="Search">${ICON.search}</a></header>
<div class="tabs" id="tabs">${tabs.map((t, k) => `<button data-tab="${esc(k < 3 ? t : catList[k - 3][0])}"${k === 0 ? ' class="on"' : ""}>${esc(t)}</button>`).join("")}</div></div>
<aside class="side"><a href="/" class="wm"><span class="lm"></span>Domestic<i>Vids</i></a><span class="b18">18+</span>
<nav class="sidetabs" id="sidetabs">${tabs.map((t, k) => `<button data-tab="${esc(k < 3 ? t : catList[k - 3][0])}"${k === 0 ? ' class="on"' : ""}>${esc(t)}</button>`).join("")}</nav>
<div class="sidelinks"><a href="/browse/">${ICON.grid}Browse all</a><a href="/saved/">${ICON.save}Saved</a></div>
<div class="ptags"><div class="plbl">Popular tags</div>${catList.slice(8, 20).map(([c]) => `<a href="/c/${catSlug(c)}/">${esc(c)}</a>`).join("")}</div>
<p class="keys">↑ ↓ or J K to move · Enter to watch</p></aside>
<main id="feed" class="feed" data-total="${items.length}"></main>
<aside class="trend"><b>Just added</b>${mini.slice(1, 9).map((x) => `<a class="un" href="${x.u}"><span class="utw"><img class="ut" src="${esc(x.p)}" alt="" loading="lazy" decoding="async">${x.l ? `<em>${esc(x.l)}</em>` : ""}</span><div><div class="x">${esc(x.t)}</div><div class="y">${esc(x.cn)}${x.d ? ` · ${esc(x.d)}` : ""}</div></div></a>`).join("")}</aside>
<noscript><ul class="nolist">${mini.slice(0, 60).map((v) => `<li><a href="${v.u}">${esc(v.t)}</a></li>`).join("")}</ul></noscript>
${nav("Home")}`,
  }));

  // Watch pages
  for (const v of items) {
    const rank = (x) => x.tags.filter((t) => v.tags.includes(t)).length;
    const same = items.filter((x) => x.id !== v.id && x.en !== v.en && rank(x) > 0).sort((a, b) => rank(b) - rank(a)).slice(0, 30);
    const idx = items.indexOf(v);
    // Series: "... Episode 01" -> "... Episode 02" first; otherwise the next newer-listed video.
    const em = v.en.match(/^(.*?)(\d+)\s*$/);
    const epNext = em ? items.find((x) => x.id !== v.id && x.en.match(/^(.*?)(\d+)\s*$/)?.[1] === em[1] && Number(x.en.match(/(\d+)\s*$/)[1]) === Number(em[2]) + 1) : null;
    const next = epNext || items.slice(idx + 1).find((x) => x.en !== v.en) || items.find((x) => x.id !== v.id && x.en !== v.en);
    const series = em ? items.filter((x) => x.en.match(/^(.*?)(\d+)\s*$/)?.[1] === em[1]).sort((a, b) => Number(a.en.match(/(\d+)\s*$/)[1]) - Number(b.en.match(/(\d+)\s*$/)[1])) : [];
    const epRow = series.length > 1 ? `<div class="eps"><div class="epl">${esc(em[1].trim())} · ${series.length} episodes</div><div class="epr">${series.map((x) => { const no = x.en.match(/(\d+)\s*$/)[1].padStart(2, "0"); return x.id === v.id ? `<span class="ep on">${no}</span>` : `<a class="ep" href="/v/${x.slug}/">${no}</a>`; }).join("")}</div></div>` : "";
    const upNext = [next, ...same.filter((x) => x.id !== next?.id).slice(0, 7)].filter(Boolean).slice(0, 8);
    const desc = `${v.en} – ${catName(v.cat)} video on DomesticVids. Watch free, no sign-up.`;
    const ld = { "@context": "https://schema.org", "@type": "VideoObject", name: v.en, description: desc, thumbnailUrl: [v.poster], uploadDate: `${v.date}T00:00:00+07:00`, embedUrl: v.embed, isFamilyFriendly: false, ...(v.dur ? { duration: `PT${Math.round(v.dur)}S` } : {}) };
    write(`v/${v.slug}/index.html`, page({
      title: `${v.en} – DomesticVids`, desc, canonical: `/v/${v.slug}/`, cls: "watchpage",
      head: `<meta property="og:image" content="${esc(v.poster)}"><meta property="og:type" content="video.other"><script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>`,
      body: `<header class="wh"><a href="/" class="ib" aria-label="Back to feed">${ICON.back}</a><a href="/" class="wm"><span class="lm"></span>Domestic<i>Vids</i></a><button class="ib js-share2" aria-label="Share">${ICON.share}</button></header>
<a href="/" class="dback">${ICON.back}Back to feed</a>
<div class="pl" id="player" data-embed="${esc(v.embed)}"><img class="plbg" src="${esc(v.poster)}" alt="" decoding="async"><img class="plfg" src="${esc(v.poster)}" alt="" decoding="async"><button class="pb" id="play" aria-label="Play video">${ICON.play}</button>${v.dur ? `<span class="srv">${fmtDur(v.dur)}</span>` : ""}</div>
${v.alts.length ? `<div class="servers" id="servers"><span>Server</span>${[v.embed, ...v.alts].map((e, k) => `<button data-embed="${esc(e)}"${k === 0 ? ' class="on"' : ""}>${k + 1}</button>`).join("")}</div>` : ""}
<div class="wb"><h1 class="wt">${esc(v.en)}</h1><div class="wm2">${v.views ? `${fmtViews(v.views)} views · ` : ""}${esc(catName(v.cat))}${v.dur ? ` · ${fmtDur(v.dur)}` : ""} · ${fmtDate(v.date)}</div>
<div class="chips">${v.tags.slice(0, 5).map((t) => `<a class="chip" href="/c/${catSlug(t)}/">${esc(t)}</a>`).join("")}</div>
${epRow}<div class="acts" data-id="${esc(v.id)}" data-title="${esc(v.en)}" data-poster="${esc(v.poster)}" data-url="/v/${v.slug}/"><button class="ac js-save">${ICON.save}<span>Save</span></button><button class="ac js-share">${ICON.share}<span>Share</span></button><a class="ac" href="/c/${catSlug(v.cat)}/">${ICON.grid}<span>Similar</span></a></div></div>
<div class="upn"><div class="sh"><b>Up next</b><a href="/">Back to feed</a></div>
${upNext.map((x, k) => `<a class="un" href="/v/${x.slug}/"><span class="utw"><img class="ut" src="${esc(x.poster)}" alt="" loading="lazy" decoding="async">${x.dur ? `<em>${fmtDur(x.dur)}</em>` : ""}</span><div>${k === 0 ? '<div class="nx">NEXT</div>' : ""}<div class="x">${esc(x.en)}</div><div class="y">${esc(catName(x.cat))} · ${fmtDate(x.date).replace(/, \d{4}$/, "")}</div></div></a>`).join("")}</div>
<div class="pad"></div>${nav("")}`,
    }));
  }

  // Category pages
  for (const [c, list] of catList) {
    write(`c/${catSlug(c)}/index.html`, page({
      title: `${catName(c)} Videos – DomesticVids`, desc: `${list.length} ${catName(c)} videos from Indonesia and Malaysia. Updated daily.`, canonical: `/c/${catSlug(c)}/`, cls: "listpage",
      body: `<header class="lh"><a href="/browse/" class="ib" aria-label="Back">${ICON.back}</a><h1>${esc(catName(c))}</h1><span>${list.length} videos</span></header>
<div class="grid2">${list.map((x) => `<a class="gc" href="/v/${x.slug}/"><span class="gt"><img src="${esc(x.poster)}" alt="" loading="lazy" decoding="async">${x.dur ? `<em>${fmtDur(x.dur)}</em>` : ""}</span><b>${esc(x.en)}</b><small>${fmtDate(x.date)}</small></a>`).join("")}</div>
<div class="pad"></div>${nav("Browse")}`,
    }));
  }

  // Browse
  write("browse/index.html", page({
    title: "Browse – DomesticVids", desc: `Browse ${items.length} videos by category or search.`, canonical: "/browse/", cls: "browsepage",
    body: `<div class="bh"><h1>Browse</h1></div><label class="sr">${ICON.search}<input id="q" type="search" placeholder="Search ${items.length} videos" autocomplete="off"></label>
<div id="results" class="grid2" hidden></div>
<div id="catsec"><div class="lbl">Categories</div><div class="tiles">${catList.map(([c, list], k) => `<a class="tl${k === 0 ? " big" : ""}" href="/c/${catSlug(c)}/"><img src="${esc(list[0].poster)}" alt="" loading="lazy" decoding="async"><span class="n"><b>${esc(catName(c))}</b><span>${list.length} videos</span></span>${k === 0 ? `<span class="ar">${ICON.chev}</span>` : ""}</a>`).join("")}</div></div>
<div class="pad"></div>${nav("Browse")}`,
  }));

  write("saved/index.html", page({
    title: "Saved – DomesticVids", desc: "Your saved videos.", canonical: "/saved/", cls: "savedpage",
    head: '<meta name="robots" content="noindex">',
    body: `<div class="bh"><h1>Saved</h1><p class="sub">Saved on this device only. No account needed.</p></div><div id="saved" class="grid2"></div><div id="saved-empty" class="empty" hidden><span class="lm big"></span><p>Nothing saved yet.</p><p class="sub">Tap the bookmark, or double-tap a video, and it shows up here.</p><a class="cta" href="/">Back to feed</a></div><div class="pad"></div>${nav("Saved")}`,
  }));

  // Old links to a merged twin (same video on another server) land on 404: send them to the kept page.
  const moved = {};
  for (const v of items) { moved[v.id.toLowerCase()] = v.slug; for (const t of v.twinIds || []) moved[t.toLowerCase()] = v.slug; }
  write("moved.json", JSON.stringify(moved));
  const movedJs = `<script>(function(){var p=location.pathname.toLowerCase().replace(/\\/+$/,"");if(p.indexOf("/v/")!==0)return;fetch("/moved.json").then(function(r){return r.json()}).then(function(j){for(var k in j){if(p.slice(-k.length-1)==="-"+k){location.replace("/v/"+j[k]+"/");return}}}).catch(function(){})})()</script>`;
  write("404.html", page({ title: "Not found – DomesticVids", desc: "Page not found.", canonical: "/404", cls: "browsepage", head: '<meta name="robots" content="noindex">' + movedJs, body: `<div class="bh"><h1>Not found</h1><p class="sub">This video may have been removed.</p></div><a class="cta" href="/">Back to feed</a>${nav("")}` }));

  const urls = ["/", "/browse/", ...catList.map(([c]) => `/c/${catSlug(c)}/`), ...items.map((v) => `/v/${v.slug}/`)];
  write("sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((u) => `<url><loc>${SITE}${u}</loc></url>`).join("")}</urlset>`);
  write("robots.txt", `User-agent: *\nAllow: /\nDisallow: /saved/\nSitemap: ${SITE}/sitemap.xml\n`);
  write("_headers", `/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n  Rating: RTA-5042-1996-1400-1577-RTA\n/app.*\n  Cache-Control: public, max-age=31536000, immutable\n/feed.json\n  Cache-Control: public, max-age=300\n`);
  console.log(`[dv] wrote ${urls.length} pages to dist-dv`);
}

main().catch((e) => { console.error(e); process.exit(1); });
