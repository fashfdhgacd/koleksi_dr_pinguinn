#!/usr/bin/env node
// Sinkron pendapatan 3 jaringan iklan (TrafficStars, ExoClick, Adsterra; Adsterra menggantikan HilltopAds 2 Jan 2027) ke public/data/ad-revenue.json
// dan menjaga public/data/trafficstars.json (format lama, dipakai kartu TrafficStars & Statistik /pemilik).
// Dipanggil oleh .github/workflows/trafficstars-sync.yml (GitHub Actions, tanpa Grok Bot).
// Secret: TRAFFICSTARS_API_KEY (refresh token), EXOCLICK_API_TOKEN, ADSTERRA_API_KEY.
// Tiap jaringan dibungkus try/catch: kalau gagal, data lama jaringan itu dipertahankan (stale: true).
// File hanya ditulis kalau angkanya berubah (stempel waktu diabaikan saat membandingkan).
// Semua hari = hari UTC (sama seperti laporan TrafficStars yang sudah dipakai).
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

export const OUT_FILE = process.env.AD_REVENUE_FILE || "public/data/ad-revenue.json";
export const TS_FILE = process.env.TS_FILE || "public/data/trafficstars.json";
export const USD_IDR = 18000;
const DAY = 86_400_000;

export const ymd = (d) => d.toISOString().slice(0, 10);
const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const r2 = (n) => Math.round(num(n) * 100) / 100;
const r4 = (n) => Math.round(num(n) * 10000) / 10000;
const r6 = (n) => Math.round(num(n) * 1e6) / 1e6;
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ""));

/** Rentang ambil data: 31 hari terakhir atau awal bulan (mana yang lebih awal) s/d hari ini (UTC). */
export function dateRange(now = new Date()) {
  const to = ymd(now);
  const d31 = ymd(new Date(now.getTime() - 30 * DAY));
  const mStart = to.slice(0, 8) + "01";
  return { from: d31 < mStart ? d31 : mStart, to, monthStart: mStart };
}

export function shiftDay(date, n) {
  return ymd(new Date(Date.parse(date + "T00:00:00Z") + n * DAY));
}

function addDay(map, date, imp, clk, rev) {
  if (!isDate(date)) return;
  const p = map.get(date) ?? { impressions: 0, clicks: 0, revenue: 0 };
  p.impressions += num(imp);
  p.clicks += num(clk);
  p.revenue += num(rev);
  map.set(date, p);
}

function mapToDaily(map, from, to) {
  return [...map.entries()]
    .filter(([d]) => d >= from && d <= to)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([date, v]) => ({
      date,
      impressions: Math.round(v.impressions),
      clicks: Math.round(v.clicks),
      revenue: r6(v.revenue),
    }));
}

// ---------------- Parsers ----------------

/** TrafficStars by-day: array of { day, impressions, clicks, amount } (atau { response: [...] }). */
export function parseTrafficStarsDaily(report, from, to) {
  const rows = Array.isArray(report?.response) ? report.response : Array.isArray(report) ? report : null;
  if (!rows) throw new Error("TrafficStars by-day: format tak dikenal");
  const map = new Map();
  for (const r of rows) {
    const date = String(r?.day ?? r?.date ?? "").slice(0, 10);
    addDay(map, date, r?.impressions, r?.clicks, r?.amount ?? r?.earnings ?? r?.revenue);
  }
  return mapToDaily(map, from, to);
}

/** TrafficStars by-spot untuk satu hari: array of { spot_id, spot_name, impressions, clicks, amount }. */
export function parseTrafficStarsSpots(res) {
  const list = Array.isArray(res?.response) ? res.response : Array.isArray(res) ? res : null;
  if (!list) throw new Error("TrafficStars by-spot: format tak dikenal");
  const names = {};
  const spots = [];
  for (const r of list) {
    const id = String(r?.spot_id ?? "").trim();
    if (!id) continue;
    if (r.spot_name) names[id] = String(r.spot_name).replace(/^(koleksidrpinguin\.com\s+)+/i, "");
    const imp = Math.round(num(r.impressions));
    const clk = Math.round(num(r.clicks));
    const earn = r2(r.amount ?? r.earnings ?? r.revenue);
    if (imp || clk || earn) spots.push({ id, impressions: imp, clicks: clk, earnings: earn });
  }
  spots.sort((a, b) => b.impressions - a.impressions || a.id.localeCompare(b.id));
  return { names, spots };
}

/** ExoClick statistics: { result: [ { ddate | idzone, impressions, clicks, revenue, cpm } ] }. */
export function parseExoClickDaily(res, from, to) {
  const rows = Array.isArray(res?.result) ? res.result : Array.isArray(res) ? res : null;
  if (!rows) throw new Error("ExoClick date: format tak dikenal");
  const map = new Map();
  for (const r of rows) {
    const date = String(r?.ddate ?? r?.date ?? "").slice(0, 10);
    addDay(map, date, r?.impressions, r?.clicks, r?.revenue);
  }
  return mapToDaily(map, from, to);
}

export function parseExoClickZones(res) {
  const rows = Array.isArray(res?.result) ? res.result : Array.isArray(res) ? res : null;
  if (!rows) return [];
  const out = [];
  for (const r of rows) {
    const id = String(r?.idzone ?? r?.zone_id ?? r?.id ?? "").trim();
    if (!id) continue;
    out.push({
      id,
      name: r?.name ? String(r.name) : undefined,
      impressions: Math.round(num(r?.impressions)),
      clicks: Math.round(num(r?.clicks)),
      revenue: r6(r?.revenue),
    });
  }
  return out.sort((a, b) => b.revenue - a.revenue || b.impressions - a.impressions);
}

/**
 * HilltopAds listStats. Bentuk result:
 *  - [] (belum ada impresi)
 *  - { "2026-12-27": { impressions, revenue, cpm } }            (group=date)
 *  - [ { date, impressions, revenue, cpm } ]
 *  - { "7787401": { impressions, revenue } }                     (group=zoneId)
 *  - bertingkat: { "2026-12-27": { "7787401": {...} } } atau { "7787401": [ {date,...} ] }
 */
export function parseHilltopDaily(res, from, to) {
  if (res && res.status && res.status !== "success") {
    throw new Error(`HilltopAds listStats: status ${String(res.status).slice(0, 40)}`);
  }
  const result = res && typeof res === "object" && "result" in res ? res.result : res;
  const map = new Map();
  const isLeaf = (o) =>
    o && typeof o === "object" && !Array.isArray(o) && ("revenue" in o || "impressions" in o || "cpm" in o);
  const walk = (node, dateHint) => {
    if (node == null) return;
    if (Array.isArray(node)) {
      for (const r of node) {
        if (!r || typeof r !== "object") continue;
        const d = String(r.date ?? r.day ?? r.ddate ?? dateHint ?? "").slice(0, 10);
        if (isLeaf(r)) addDay(map, d, r.impressions, r.clicks, r.revenue);
        else walk(r, d);
      }
      return;
    }
    if (typeof node !== "object") return;
    if (isLeaf(node)) {
      const d = String(node.date ?? node.day ?? dateHint ?? "").slice(0, 10);
      addDay(map, d, node.impressions, node.clicks, node.revenue);
      return;
    }
    for (const [k, v] of Object.entries(node)) {
      const hint = isDate(k) ? k : dateHint;
      walk(v, hint);
    }
  };
  if (result != null && typeof result !== "object") throw new Error("HilltopAds listStats: format tak dikenal");
  walk(result, undefined);
  return mapToDaily(map, from, to);
}

/** HilltopAds group=zoneId -> zones[]. */
export function parseHilltopZones(res) {
  const result = res && typeof res === "object" && "result" in res ? res.result : res;
  const out = [];
  const push = (id, o) => {
    if (!o || typeof o !== "object") return;
    out.push({
      id: String(id),
      name: o.zoneName || o.name ? String(o.zoneName ?? o.name) : undefined,
      impressions: Math.round(num(o.impressions)),
      clicks: Math.round(num(o.clicks)),
      revenue: r6(o.revenue),
    });
  };
  if (Array.isArray(result)) {
    for (const r of result) {
      const id = r?.zoneId ?? r?.zone_id ?? r?.zone ?? r?.id;
      if (id != null) push(id, r);
    }
  } else if (result && typeof result === "object") {
    for (const [k, v] of Object.entries(result)) {
      if (Array.isArray(v)) {
        const agg = { impressions: 0, clicks: 0, revenue: 0 };
        for (const r of v) {
          agg.impressions += num(r?.impressions);
          agg.clicks += num(r?.clicks);
          agg.revenue += num(r?.revenue);
        }
        push(k, agg);
      } else if (v && typeof v === "object") {
        // bertingkat per tanggal? jumlahkan anak
        const vals = Object.values(v);
        if (!("revenue" in v) && !("impressions" in v) && vals.every((x) => x && typeof x === "object")) {
          const agg = { impressions: 0, clicks: 0, revenue: 0 };
          for (const r of vals) {
            agg.impressions += num(r?.impressions);
            agg.clicks += num(r?.clicks);
            agg.revenue += num(r?.revenue);
          }
          push(k, agg);
        } else push(k, v);
      }
    }
  }
  return out.sort((a, b) => b.revenue - a.revenue || b.impressions - a.impressions);
}

export function parseHilltopBalance(res) {
  const b = res?.result?.balance ?? res?.balance;
  if (b == null || !Number.isFinite(Number(b))) return null;
  return r6(b);
}

// ---------------- Metrics ----------------

/** Hitung ringkasan dari daily[]. Hari tanpa baris = 0. */
export function summarize(daily, today) {
  const list = Array.isArray(daily) ? daily : [];
  const by = new Map(list.map((d) => [d.date, d]));
  const yesterday = shiftDay(today, -1);
  const from7 = shiftDay(today, -6);
  const mStart = today.slice(0, 8) + "01";
  const inRange = (d, a, b) => d.date >= a && d.date <= b;
  const sum = (rows, k) => rows.reduce((s, d) => s + num(d[k]), 0);
  const l7 = list.filter((d) => inRange(d, from7, today));
  const rev7 = sum(l7, "revenue");
  const imp7 = sum(l7, "impressions");
  return {
    today_usd: r6(by.get(today)?.revenue),
    yesterday_usd: r6(by.get(yesterday)?.revenue),
    last7d_usd: r6(rev7),
    mtd_usd: r6(sum(list.filter((d) => inRange(d, mStart, today)), "revenue")),
    impressions_today: Math.round(num(by.get(today)?.impressions)),
    impressions_yesterday: Math.round(num(by.get(yesterday)?.impressions)),
    impressions_7d: Math.round(imp7),
    ecpm_7d: imp7 ? r4((rev7 / imp7) * 1000) : 0,
  };
}

export const NETWORKS = [
  { key: "trafficstars", name: "TrafficStars" },
  { key: "exoclick", name: "ExoClick" },
  { key: "adsterra", name: "Adsterra" },
];

/** Gabungkan 3 jaringan. Jaringan stale tetap ikut dijumlah (pakai data terakhirnya). */
export function combine(networks, today) {
  const map = new Map();
  for (const { key } of NETWORKS) {
    for (const d of networks?.[key]?.daily ?? []) addDay(map, d.date, d.impressions, d.clicks, d.revenue);
  }
  const daily = [...map.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([date, v]) => ({
      date,
      impressions: Math.round(v.impressions),
      clicks: Math.round(v.clicks),
      revenue: r6(v.revenue),
    }));
  const s = summarize(daily, today);
  let balance = null;
  for (const { key } of NETWORKS) {
    const b = networks?.[key]?.balance_usd;
    if (typeof b === "number") balance = (balance ?? 0) + b;
  }
  return {
    today_usd: s.today_usd,
    yesterday_usd: s.yesterday_usd,
    last7d_usd: s.last7d_usd,
    mtd_usd: s.mtd_usd,
    impressions_today: s.impressions_today,
    impressions_yesterday: s.impressions_yesterday,
    impressions_7d: s.impressions_7d,
    balance_usd: balance == null ? null : r6(balance),
    daily,
  };
}

/** Buang pesan error dari nilai rahasia. */
export function safeError(e, secrets = []) {
  let msg = String(e?.message || e || "error").slice(0, 300);
  for (const s of secrets) if (s && s.length >= 6) msg = msg.split(s).join("***");
  return msg.replace(/key=[^&\s]+/gi, "key=***").replace(/Bearer\s+[A-Za-z0-9._-]+/g, "Bearer ***");
}

/**
 * Gabungkan hasil fetch satu jaringan dengan data lama.
 * fresh = { daily, zones, balance_usd } atau null kalau gagal (error di errMsg).
 */
export function mergeNetwork(key, name, fresh, errMsg, prev, nowIso, today) {
  if (fresh) {
    return {
      name,
      status: "ok",
      stale: false,
      error: null,
      synced_at: nowIso,
      ...summarize(fresh.daily, today),
      balance_usd: fresh.balance_usd ?? (typeof prev?.balance_usd === "number" ? prev.balance_usd : null),
      daily: fresh.daily,
      zones: fresh.zones ?? prev?.zones ?? [],
    };
  }
  if (prev && Array.isArray(prev.daily)) {
    return {
      ...prev,
      name,
      status: "stale",
      stale: true,
      error: errMsg,
      // hitung ulang ringkasan relatif ke hari ini (hari berganti walau data lama)
      ...summarize(prev.daily, today),
    };
  }
  return {
    name,
    status: "error",
    stale: true,
    error: errMsg,
    synced_at: null,
    ...summarize([], today),
    balance_usd: null,
    daily: [],
    zones: [],
  };
}

/** Bandingkan isi tanpa stempel waktu. */
export function stableStringify(obj) {
  const strip = (v) => {
    if (Array.isArray(v)) return v.map(strip);
    if (v && typeof v === "object") {
      const o = {};
      for (const k of Object.keys(v).sort()) {
        if (k === "synced_at" || k === "updated_at" || k === "generated_at") continue;
        o[k] = strip(v[k]);
      }
      return o;
    }
    return v;
  };
  return JSON.stringify(strip(obj));
}

// ---------------- HTTP ----------------

async function fetchJson(url, init, label) {
  for (let attempt = 1; ; attempt++) {
    let res;
    try {
      res = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
    } catch (e) {
      if (attempt < 3) {
        await new Promise((r) => setTimeout(r, attempt * 4000));
        continue;
      }
      throw new Error(`${label}: ${e?.name || "fetch"} gagal`);
    }
    const text = await res.text();
    if (res.ok) {
      try {
        return JSON.parse(text);
      } catch {
        throw new Error(`${label}: respon bukan JSON (HTTP ${res.status})`);
      }
    }
    if ((res.status === 429 || res.status >= 500) && attempt < 3) {
      await new Promise((r) => setTimeout(r, attempt * 5000));
      continue;
    }
    throw new Error(`${label}: HTTP ${res.status} ${text.slice(0, 160)}`);
  }
}

async function readJson(file) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return null;
  }
}

// ---------------- Networks ----------------

async function trafficStarsToken(keys) {
  let lastErr = null;
  for (const key of keys) {
    try {
      const auth = await fetchJson(
        "https://api.trafficstars.com/v1/auth/token",
        {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: key }),
        },
        "TrafficStars auth/token",
      );
      if (auth?.access_token) return auth.access_token;
      lastErr = new Error("TrafficStars: tidak ada access_token");
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error("TrafficStars: secret belum diisi");
}

async function fetchTrafficStars(token, range) {
  const h = { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } };
  const rep = await fetchJson(
    `https://api.trafficstars.com/v1.1/publisher/custom/report/by-day?${new URLSearchParams({ date_from: range.from, date_to: range.to })}`,
    h,
    "TrafficStars by-day",
  );
  const daily = parseTrafficStarsDaily(rep, range.from, range.to);
  // Per spot per hari (format lama trafficstars.json), 14 hari terakhir.
  const from14 = shiftDay(range.to, -13);
  const spotNames = {};
  const spotDays = [];
  for (let d = from14; d <= range.to; d = shiftDay(d, 1)) {
    const res = await fetchJson(
      `https://api.trafficstars.com/v1.1/publisher/custom/report/by-spot?${new URLSearchParams({ date_from: d, date_to: d })}`,
      h,
      `TrafficStars by-spot ${d}`,
    );
    const { names, spots } = parseTrafficStarsSpots(res);
    Object.assign(spotNames, names);
    spotDays.push({ date: d, spots });
  }
  // Zona 7 hari terakhir untuk ad-revenue.json.
  const zones = new Map();
  for (const sd of spotDays.filter((x) => x.date >= shiftDay(range.to, -6))) {
    for (const s of sd.spots) {
      const z = zones.get(s.id) ?? { id: s.id, name: spotNames[s.id], impressions: 0, clicks: 0, revenue: 0 };
      z.impressions += s.impressions;
      z.clicks += s.clicks;
      z.revenue += s.earnings;
      zones.set(s.id, z);
    }
  }
  const zoneList = [...zones.values()]
    .map((z) => ({ ...z, revenue: r6(z.revenue) }))
    .sort((a, b) => b.revenue - a.revenue || b.impressions - a.impressions);
  return { daily, zones: zoneList, balance_usd: null, spotNames, spotDays, from14 };
}

async function fetchExoClick(apiToken, range) {
  const login = await fetchJson(
    "https://api.exoclick.com/v2/login",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ api_token: apiToken }),
    },
    "ExoClick login",
  );
  const jwt = login?.token;
  if (!jwt) throw new Error("ExoClick login: tidak ada token");
  const h = { headers: { Authorization: `Bearer ${jwt}`, Accept: "application/json" } };
  const q = new URLSearchParams({ "date-from": range.from, "date-to": range.to });
  const daily = parseExoClickDaily(
    await fetchJson(`https://api.exoclick.com/v2/statistics/p/date?${q}`, h, "ExoClick statistics/p/date"),
    range.from,
    range.to,
  );
  let zones = [];
  try {
    const q7 = new URLSearchParams({ "date-from": shiftDay(range.to, -6), "date-to": range.to });
    zones = parseExoClickZones(
      await fetchJson(`https://api.exoclick.com/v2/statistics/p/zone?${q7}`, h, "ExoClick statistics/p/zone"),
    );
  } catch (e) {
    console.log(`ExoClick zone dilewati: ${safeError(e, [apiToken, jwt])}`);
    zones = null;
  }
  let balance = null;
  for (const p of ["/v2/user", "/v2/payments/publisher"]) {
    try {
      const u = await fetchJson(`https://api.exoclick.com${p}`, h, `ExoClick ${p}`);
      const cand =
        u?.result?.balance ?? u?.balance ?? u?.result?.account_balance ?? u?.result?.publisher_balance ?? null;
      if (cand != null && Number.isFinite(Number(cand))) {
        balance = r6(cand);
        break;
      }
    } catch {}
  }
  return { daily, zones, balance_usd: balance };
}

/** Adsterra Smartlink_4 (direct link full-measure.org/4/3e4463...), the first popunder placement on
 * koleksidrpinguin.com (Jan 2, 2027). Kept so its days stay counted after the link change. */
export const ADSTERRA_PLACEMENT = "33132928";
/** Direct link the site opens now (card-popunder.ts ADSTERRA_DIRECT_LINK, since Jan 2, 2027 02:20 WIB).
 * Its placement id is looked up by this key in /smart-links.json and /placements.json. */
export const ADSTERRA_LINK_KEY = "0e86771e9b0ceea6ea0b0df4c848f77f";

/** Placement ids whose listing mentions the link key (any field: url, direct_url, code...). */
export function adsterraPlacementsFor(listings, key) {
  const ids = new Set();
  for (const res of listings) {
    const items = Array.isArray(res?.items) ? res.items : Array.isArray(res) ? res : [];
    for (const it of items) {
      if (!it || typeof it !== "object" || !JSON.stringify(it).includes(key)) continue;
      const id = it.placement_id ?? it.id;
      if (id != null && /^\d+$/.test(String(id))) ids.add(String(id));
    }
  }
  return [...ids];
}

/** Adsterra publisher stats.json (group_by=date): { items: [{ date, impression, clicks, revenue }] }. */
export function parseAdsterraDaily(res, from, to) {
  if (!res || typeof res !== "object" || !Array.isArray(res.items)) {
    throw new Error("Adsterra stats: format tak dikenal");
  }
  const map = new Map();
  for (const it of res.items) addDay(map, String(it?.date || "").slice(0, 10), it?.impression, it?.clicks, it?.revenue);
  return mapToDaily(map, from, to);
}

async function fetchAdsterra(key, range) {
  const headers = { "X-API-Key": key, accept: "application/json" };
  const base = "https://api3.adsterratools.com/publisher";
  const listings = [];
  for (const path of ["smart-links.json", "placements.json"]) {
    try {
      listings.push(await fetchJson(`${base}/${path}`, { headers }, `Adsterra ${path}`));
    } catch {}
  }
  const placements = [...new Set([ADSTERRA_PLACEMENT, ...adsterraPlacementsFor(listings, ADSTERRA_LINK_KEY)])];
  const map = new Map();
  for (const placement of placements) {
    const q = new URLSearchParams({ start_date: range.from, finish_date: range.to, group_by: "date", placement });
    const res = await fetchJson(`${base}/stats.json?${q}`, { headers }, "Adsterra stats");
    for (const d of parseAdsterraDaily(res, range.from, range.to)) addDay(map, d.date, d.impressions, d.clicks, d.revenue);
  }
  // Adsterra's publisher API has no balance endpoint.
  return { daily: mapToDaily(map, range.from, range.to), zones: [], balance_usd: null, placements };
}

// ---------------- trafficstars.json (format lama) ----------------

export function buildTrafficStarsFile(old, days, spotNames, spotDays, nowIso) {
  const out = {
    updatedAt: nowIso,
    currency: old?.currency || "USD",
    source: old?.source || "TrafficStars publisher report (UTC days)",
  };
  const body =
    "{\n" +
    `  "updatedAt": ${JSON.stringify(out.updatedAt)},\n` +
    `  "currency": ${JSON.stringify(out.currency)},\n` +
    `  "source": ${JSON.stringify(out.source)},\n` +
    '  "days": [\n' +
    days
      .map(
        (d) =>
          `    { "date": ${JSON.stringify(d.date)}, "impressions": ${d.impressions}, "clicks": ${d.clicks}, "earnings": ${d.earnings} }`,
      )
      .join(",\n") +
    "\n  ],\n" +
    `  "spotNames": ${JSON.stringify(spotNames)},\n` +
    '  "spots": [\n' +
    spotDays.map((d) => `    ${JSON.stringify(d)}`).join(",\n") +
    "\n  ]\n}\n";
  return body;
}

// ---------------- Main ----------------

export async function main(env = process.env, now = new Date()) {
  const range = dateRange(now);
  const today = range.to;
  const nowIso = now.toISOString().replace(/\.\d{3}Z$/, "Z");
  const prev = await readJson(OUT_FILE);
  const prevNets = prev?.networks ?? {};

  const tsKeys = [env.TRAFFICSTARS_API_KEY, env.TRAFFICSTARS_REFRESH_TOKEN].map((s) => (s || "").trim()).filter(Boolean);
  const exoKey = (env.EXOCLICK_API_TOKEN || "").trim();
  const adsKey = (env.ADSTERRA_API_KEY || "").trim();
  const secrets = [...tsKeys, exoKey, adsKey];

  const networks = {};
  let tsExtra = null;

  // TrafficStars
  try {
    if (!tsKeys.length) throw new Error("TrafficStars: secret TRAFFICSTARS_API_KEY belum diisi");
    const token = await trafficStarsToken(tsKeys);
    secrets.push(token);
    const r = await fetchTrafficStars(token, range);
    tsExtra = r;
    networks.trafficstars = mergeNetwork("trafficstars", "TrafficStars", r, null, prevNets.trafficstars, nowIso, today);
  } catch (e) {
    const msg = safeError(e, secrets);
    console.log(`TrafficStars gagal, pakai data lama: ${msg}`);
    networks.trafficstars = mergeNetwork("trafficstars", "TrafficStars", null, msg, prevNets.trafficstars, nowIso, today);
  }

  // ExoClick
  try {
    if (!exoKey) throw new Error("ExoClick: secret EXOCLICK_API_TOKEN belum diisi");
    const r = await fetchExoClick(exoKey, range);
    networks.exoclick = mergeNetwork("exoclick", "ExoClick", r, null, prevNets.exoclick, nowIso, today);
  } catch (e) {
    const msg = safeError(e, secrets);
    console.log(`ExoClick gagal, pakai data lama: ${msg}`);
    networks.exoclick = mergeNetwork("exoclick", "ExoClick", null, msg, prevNets.exoclick, nowIso, today);
  }

  // Adsterra (replaced HilltopAds on Jan 2, 2027; old hilltopads data is no longer carried)
  try {
    if (!adsKey) throw new Error("Adsterra: secret ADSTERRA_API_KEY belum diisi");
    const r = await fetchAdsterra(adsKey, range);
    networks.adsterra = mergeNetwork("adsterra", "Adsterra", r, null, prevNets.adsterra, nowIso, today);
  } catch (e) {
    const msg = safeError(e, secrets);
    console.log(`Adsterra gagal, pakai data lama: ${msg}`);
    networks.adsterra = mergeNetwork("adsterra", "Adsterra", null, msg, prevNets.adsterra, nowIso, today);
  }

  const out = {
    updated_at: nowIso,
    currency: "USD",
    usd_idr: USD_IDR,
    day_basis: "UTC",
    range: { from: range.from, to: range.to },
    combined: combine(networks, today),
    networks,
  };

  if (prev && stableStringify(prev) === stableStringify(out)) {
    console.log(`ad-revenue.json: tidak ada perubahan angka (${range.from}..${range.to}).`);
  } else {
    await writeFile(OUT_FILE, JSON.stringify(out, null, 2) + "\n");
    console.log(`Ditulis ${OUT_FILE}.`);
  }
  for (const { key, name } of NETWORKS) {
    const n = networks[key];
    console.log(
      `${name}: ${n.status}; hari ini $${n.today_usd}, kemarin $${n.yesterday_usd}, 7 hari $${n.last7d_usd}, MTD $${n.mtd_usd}, saldo ${n.balance_usd ?? "-"}`,
    );
  }
  const c = out.combined;
  console.log(`Gabungan: hari ini $${c.today_usd}, kemarin $${c.yesterday_usd}, 7 hari $${c.last7d_usd}, MTD $${c.mtd_usd}`);

  // trafficstars.json lama: hanya kalau TrafficStars berhasil.
  if (tsExtra) {
    const old = await readJson(TS_FILE);
    const days = tsExtra.daily
      .filter((d) => d.date >= tsExtra.from14)
      .map((d) => ({ date: d.date, impressions: d.impressions, clicks: d.clicks, earnings: r2(d.revenue) }));
    const spotNames = { ...(old?.spotNames || {}), ...tsExtra.spotNames };
    if (
      old &&
      JSON.stringify(old.days) === JSON.stringify(days) &&
      JSON.stringify(old.spots || null) === JSON.stringify(tsExtra.spotDays) &&
      JSON.stringify(old.spotNames || {}) === JSON.stringify(spotNames)
    ) {
      console.log("trafficstars.json: tidak ada perubahan.");
    } else {
      await writeFile(TS_FILE, buildTrafficStarsFile(old, days, spotNames, tsExtra.spotDays, nowIso));
      console.log(`Ditulis ${TS_FILE}: ${days.length} hari.`);
    }
  } else {
    console.log("trafficstars.json: tidak diubah (TrafficStars gagal).");
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(safeError(e));
    process.exit(1);
  });
}
