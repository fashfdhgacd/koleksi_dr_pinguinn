#!/usr/bin/env node
// Laporan manual read-only D1: dari mana pengunjung datang (referrer persis, halaman masuk, negara) per sumber.
// Untuk memilih saluran trafik berdasarkan bukti. Hasil: data/traffic-referrers.json + Job Summary.
import { writeFile, appendFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { SOURCE_CASE, D1_DATABASE_ID, wibDayStartMs } from "./traffic-monitor.mjs";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const SOURCES = ["other", "google", "yandex", "brave", "tube_ref", "direct", "internal", "justpaste"];

function range(fromDay, toDay) {
  if (!DAY.test(fromDay) || !DAY.test(toDay)) throw new Error("hari tidak valid");
  return [wibDayStartMs(fromDay), wibDayStartMs(toDay) + 86400000];
}

/** First-touch per visitor per hari WIB, lalu hitung per sumber x kunci (refhost | path | country). */
export function breakdownSql(key, fromDay, toDay) {
  if (!["refhost", "path", "country"].includes(key)) throw new Error("key tidak valid");
  const [from, to] = range(fromDay, toDay);
  const col = key === "refhost" ? "substr(r,1,60)" : key === "path" ? "substr(p,1,80)" : "c";
  return `with f as (select visitor_id, lower(coalesce(referrer,'')) r, coalesce(path,'') p, coalesce(country,'?') c, min(created_at) t
 from analytics_events where created_at >= ${from} and created_at < ${to} and visitor_id is not null
 group by visitor_id, date((created_at+25200000)/1000,'unixepoch')),
s as (select ${SOURCE_CASE} src, ${col} k from f)
select src, k, count(*) v from s where src in (${SOURCES.map((x) => `'${x}'`).join(",")}) group by src, k order by src, v desc`;
}

/** Ambil N teratas per sumber dari baris yang sudah terurut. */
export function topPerSource(rows, n = 25) {
  const out = {};
  for (const r of rows) {
    const list = (out[r.src] ||= []);
    if (list.length < n) list.push([r.k, Number(r.v) || 0]);
  }
  return out;
}

async function d1(sql, { token, accountId }) {
  const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${D1_DATABASE_ID}/query`;
  const res = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ sql }),
    signal: AbortSignal.timeout(90_000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.success) throw new Error(`D1 HTTP ${res.status}: ${JSON.stringify(body.errors || body).slice(0, 300)}`);
  return body.result?.[0]?.results || [];
}

export async function main(env = process.env) {
  const token = (env.CLOUDFLARE_API_TOKEN || "").trim();
  const accountId = (env.CLOUDFLARE_ACCOUNT_ID || "").trim();
  if (!token || !accountId) {
    console.log("::warning::Secret Cloudflare belum diisi; tidak ada query.");
    return;
  }
  const to = env.TO_DAY || new Date(Date.now() + 7 * 3600000 - 86400000).toISOString().slice(0, 10);
  const from = env.FROM_DAY || new Date(Date.parse(`${to}T00:00:00Z`) - 13 * 86400000).toISOString().slice(0, 10);
  const c = { token, accountId };
  const out = { from, to };
  for (const key of ["refhost", "path", "country"]) out[key] = topPerSource(await d1(breakdownSql(key, from, to), c));
  await writeFile("data/traffic-referrers.json", JSON.stringify(out, null, 1) + "\n");
  if (env.GITHUB_STEP_SUMMARY) {
    const lines = [`## Sumber pengunjung ${from} s/d ${to} (first-touch per hari)`];
    for (const key of ["refhost", "path", "country"])
      for (const [src, list] of Object.entries(out[key]))
        lines.push(`\n### ${src} / ${key}\n`, ...list.slice(0, 15).map(([k, v]) => `- ${v} ${k || "(kosong)"}`));
    await appendFile(env.GITHUB_STEP_SUMMARY, lines.join("\n") + "\n");
  }
  console.log("ok");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e.message || e);
    process.exit(1);
  });
}
