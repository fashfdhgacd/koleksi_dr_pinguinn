// Penjaga situs, bagian GitHub Actions (Jan 1, 2027; gratis, tiap 6 jam): cek keamanan dasar (API owner tanpa
// kunci = 403, /.env dan /wp-login.php diblok, beranda hidup). Cek biaya CPU + blok bot boros jalan di cron
// Worker (scripts/lib/cf-guard-lib.mjs, secret Worker CF_GUARD_TOKEN); di sini ikut jalan cuma kalau secret
// GitHub CF_GUARD_TOKEN diisi. Masalah -> issue "🛡️ Penjaga situs" (notifikasi email GitHub).
import { appendFileSync } from "node:fs";
import { runCostAndBotGuard } from "./lib/cf-guard-lib.mjs";

const TOKEN = process.env.CLOUDFLARE_API_TOKEN || "";
const SITE = "https://koleksidrpinguin.com";
const DRY = process.argv.includes("--dry-run") || process.env.DRY_RUN === "1";
const notes = [];
const problems = [];
const log = (s) => {
  console.log(s);
  notes.push(s);
};

async function securityChecks() {
  const checks = [
    ["API owner tanpa kunci", `${SITE}/api/owner-tools`, { method: "POST", headers: { "content-type": "application/json" }, body: "{\"action\":\"hidden-list\"}" }, (s) => s === 403],
    ["Path /.env diblok", `${SITE}/.env`, {}, (s) => s === 403],
    ["Path /wp-login.php diblok", `${SITE}/wp-login.php`, {}, (s) => s === 403],
    ["Beranda hidup", `${SITE}/ms`, {}, (s) => s === 200],
  ];
  for (const [name, url, init, good] of checks) {
    let s = 0;
    try {
      s = (await fetch(url, { ...init, redirect: "manual", headers: { "user-agent": "koleksi-guard/1.0 (+github-actions)", ...(init.headers || {}) }, signal: AbortSignal.timeout(20000) })).status;
    } catch {
      s = 0;
    }
    const ok = good(s);
    log(`${ok ? "✅" : "❌"} ${name}: ${s}`);
    if (!ok) problems.push(`${name}: status ${s}`);
  }
}

async function report() {
  const summary = [`## 🛡️ Penjaga situs`, "", ...notes.map((n) => `- ${n}`), "", problems.length ? "### Perlu dicek" : "Semua aman ✅", ...problems.map((p) => `- ${p}`)].join("\n");
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + "\n");
  const gh = process.env.GITHUB_TOKEN, repo = process.env.GITHUB_REPOSITORY;
  if (!gh || !repo || DRY) return;
  const api = (p, init = {}) => fetch(`https://api.github.com/repos/${repo}${p}`, { ...init, headers: { authorization: `Bearer ${gh}`, accept: "application/vnd.github+json", ...(init.headers || {}) } });
  const title = "🛡️ Penjaga situs";
  const open = await (await api(`/issues?state=open&labels=penjaga&per_page=5`)).json().catch(() => []);
  const existing = Array.isArray(open) ? open.find((i) => i.title === title) : null;
  const serious = problems.filter((p) => !p.startsWith("Info:"));
  if (problems.length) {
    if (existing) await api(`/issues/${existing.number}/comments`, { method: "POST", body: JSON.stringify({ body: summary }) });
    else await api(`/issues`, { method: "POST", body: JSON.stringify({ title, body: summary, labels: ["penjaga"] }) });
  } else if (existing && !serious.length) {
    await api(`/issues/${existing.number}/comments`, { method: "POST", body: JSON.stringify({ body: "Sudah aman lagi ✅\n\n" + summary }) });
    await api(`/issues/${existing.number}`, { method: "PATCH", body: JSON.stringify({ state: "closed" }) });
  }
}

if (!TOKEN) log("Cek biaya + bot boros jalan di cron Worker tiap 6 jam (secret Worker CF_GUARD_TOKEN); di sini cuma cek keamanan.");
else {
  const r = await runCostAndBotGuard(TOKEN, { dry: DRY });
  notes.push(...r.notes);
  problems.push(...r.problems);
}
await securityChecks();
await report();
