// Penjaga otomatis (Jan 1, 2027): jalan gratis di GitHub Actions tiap 6 jam, tanpa request berat ke situs.
// 1. Biaya: CPU Worker 24 jam terakhir (GraphQL). Lewat batas -> issue peringatan.
// 2. Bot boros: user-agent bot yang makan >= 8% CPU 6 jam terakhir (Workers Observability) dan bukan
//    mesin pencari penting -> otomatis ditambah ke aturan WAF block-ai-scrapers.
// 3. Keamanan: API owner tanpa kunci harus 403, path scanner (/.env, /wp-login.php) harus diblok.
// Hasil: ringkasan di tab Summary + issue "🛡️ Penjaga situs" (dibuka kalau ada masalah, ditutup kalau beres).
// Secret: CF_GUARD_TOKEN (fallback CLOUDFLARE_API_TOKEN) dengan izin (Account Analytics Read, Workers Observability Read, Zone WAF Edit) +
// CLOUDFLARE_ACCOUNT_ID. Izin yang kurang cuma bikin langkah itu dilewati (run tetap hijau).
import { appendFileSync } from "node:fs";

const TOKEN = process.env.CLOUDFLARE_API_TOKEN || "";
const ACCOUNT = process.env.CLOUDFLARE_ACCOUNT_ID || "1ef0240f16747fd792f70e13c29790e0";
const ZONE = "0ce71bcdff0b0d793d243ad9b394de9a";
const RULESET = "f39e233e33a44a9da91ed342d2a5cfcb";
const BLOCK_RULE = "022b1a78f35e43cdb5978ffab03f44ba";
const SCRIPT = "koleksi-dr-pinguinn";
const SITE = "https://koleksidrpinguin.com";
// Target biaya: <= $20/bulan total -> ~26.000 CPU-detik/hari; target internal 15.000.
const CPU_DAY_LIMIT = Number(process.env.CPU_DAY_LIMIT || 26000);
const BOT_SHARE = 0.08;
const BOT_MIN_CPU_S = 300;
// Jangan pernah diblok otomatis: mesin pencari, preview sosial, bot milik sendiri.
const NEVER_BLOCK =
  /google|bingbot|bingpreview|msnbot|adidxbot|yandex|baidu|duckduck|applebot|slurp|yahoo|naver|seznam|qwant|ecosia|facebookexternalhit|facebot|twitterbot|telegrambot|whatsapp|discordbot|slackbot|linkedinbot|pinterest|redditbot|skypeuripreview|cloudflare|koleksi-|github|uptime|indexnow|feedfetcher|mediapartners|adsbot|trafficstars|exoclick/i;
const BOTLIKE = /bot|crawl|spider|search|scrap|fetch|slurp|archiver|preview|python|curl|wget|go-http|java\/|httpclient|axios|node-fetch|headless/i;
const DRY = process.argv.includes("--dry-run") || process.env.DRY_RUN === "1";

const notes = [];
const problems = [];
const log = (s) => {
  console.log(s);
  notes.push(s);
};

async function cf(path, init = {}) {
  const r = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
    ...init,
    headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json", ...(init.headers || {}) },
  });
  let j = null;
  try {
    j = await r.json();
  } catch {
    j = null;
  }
  return { ok: r.ok && j?.success !== false && !j?.errors?.length, status: r.status, j };
}

async function cpuLastDay() {
  const end = new Date();
  const start = new Date(end.getTime() - 24 * 3600e3);
  const query = `query($a:String!,$s:Time!,$e:Time!){viewer{accounts(filter:{accountTag:$a}){workersInvocationsAdaptive(limit:100,filter:{scriptName:"${SCRIPT}",datetime_geq:$s,datetime_lt:$e}){sum{requests cpuTimeUs errors}}}}}`;
  const r = await cf("/graphql", { method: "POST", body: JSON.stringify({ query, variables: { a: ACCOUNT, s: start.toISOString(), e: end.toISOString() } }) });
  const rows = r.j?.data?.viewer?.accounts?.[0]?.workersInvocationsAdaptive;
  if (!Array.isArray(rows)) {
    log(`⚠️ CPU: tidak bisa dibaca (izin Account Analytics Read?) status ${r.status}`);
    return;
  }
  let cpu = 0, req = 0, err = 0;
  for (const x of rows) {
    cpu += x.sum.cpuTimeUs / 1e6;
    req += x.sum.requests;
    err += x.sum.errors;
  }
  const overS = Math.max(0, cpu - 1e6 / 30); // 30 juta ms/bulan gratis = ~1.000.000 ms/hari
  const dollarsMonth = 5 + (overS * 1000 * 30 * 0.02) / 1e6;
  log(`CPU 24 jam: ${Math.round(cpu).toLocaleString("id-ID")} detik · ${req.toLocaleString("id-ID")} request · ${err} error · perkiraan ~$${dollarsMonth.toFixed(1)}/bulan`);
  if (cpu > CPU_DAY_LIMIT) problems.push(`CPU 24 jam ${Math.round(cpu)} detik > batas ${CPU_DAY_LIMIT} (perkiraan ~$${dollarsMonth.toFixed(1)}/bulan)`);
}

async function topAgents() {
  const now = Date.now();
  const body = {
    queryId: "cf-guard-ua",
    timeframe: { from: now - 6 * 3600e3, to: now },
    view: "calculations",
    limit: 25,
    parameters: {
      datasets: ["cloudflare-workers"],
      filters: [{ key: "$metadata.service", operation: "eq", type: "string", value: SCRIPT }],
      calculations: [{ operator: "sum", key: "$workers.cpuTimeMs", keyType: "number", alias: "cpu" }],
      groupBys: [{ type: "string", value: "$workers.event.request.headers.user-agent" }],
      orderBy: { value: "cpu", order: "desc" },
    },
  };
  const r = await cf(`/accounts/${ACCOUNT}/workers/observability/telemetry/query`, { method: "POST", body: JSON.stringify(body) });
  const aggs = r.j?.result?.calculations?.[0]?.aggregates;
  if (!Array.isArray(aggs)) {
    log(`⚠️ Bot boros: log Worker tidak bisa dibaca (izin Workers Observability?) status ${r.status}`);
    return [];
  }
  const rows = aggs.map((a) => ({ ua: String(a.groups?.[0]?.value || ""), cpuS: Number(a.value || 0) / 1000 }));
  const total = rows.reduce((s, x) => s + x.cpuS, 0) || 1;
  log(`Top pemakai CPU 6 jam (${Math.round(total)} detik):`);
  for (const x of rows.slice(0, 6)) log(`  ${Math.round((x.cpuS / total) * 100)}% · ${x.ua.slice(0, 110) || "(tanpa UA)"}`);
  return rows
    .filter((x) => x.ua && x.cpuS >= BOT_MIN_CPU_S && x.cpuS / total >= BOT_SHARE)
    .filter((x) => BOTLIKE.test(x.ua) && !NEVER_BLOCK.test(x.ua))
    .map((x) => ({ ...x, token: botToken(x.ua) }))
    .filter((x) => x.token);
}

/** Nama bot yang stabil dari UA: "Foo-Search/1.0" -> "foo-search"; "(compatible; BarBot/2.1; +url)" -> "barbot". */
function botToken(ua) {
  const names = [...ua.matchAll(/([A-Za-z][A-Za-z0-9_.-]{2,40})\/\d/g)].map((m) => m[1].toLowerCase());
  const generic = new Set(["mozilla", "applewebkit", "chrome", "safari", "version", "gecko", "firefox", "mobile", "edg", "opr"]);
  const pick = names.find((n) => !generic.has(n) && BOTLIKE.test(n)) || names.find((n) => !generic.has(n));
  if (!pick || NEVER_BLOCK.test(pick) || pick.length < 4) return "";
  return pick.replace(/"/g, "");
}

async function autoBlock(bots) {
  if (!bots.length) {
    log("Bot boros baru: tidak ada ✅");
    return;
  }
  const rs = await cf(`/zones/${ZONE}/rulesets/${RULESET}`);
  const rule = rs.j?.result?.rules?.find((x) => x.id === BLOCK_RULE);
  if (!rule) {
    problems.push(`Bot boros ketemu (${bots.map((b) => b.token).join(", ")}) tapi aturan WAF tidak bisa dibaca (izin Zone WAF?)`);
    return;
  }
  const expr = String(rule.expression || "");
  const add = bots.map((b) => b.token).filter((t) => !expr.includes(`"${t}"`));
  if (!add.length) return log("Bot boros sudah diblok semua ✅");
  const next = [expr, ...add.map((t) => `(lower(http.user_agent) contains "${t}")`)].join(" or ");
  if (DRY) return log(`(dry-run) akan blok: ${add.join(", ")}`);
  const up = await cf(`/zones/${ZONE}/rulesets/${RULESET}/rules/${BLOCK_RULE}`, {
    method: "PATCH",
    body: JSON.stringify({ action: "block", expression: next, description: rule.description || "block-ai-scrapers", enabled: true }),
  });
  if (up.ok) {
    log(`🚫 Otomatis diblok: ${add.join(", ")}`);
    problems.push(`Info: bot boros otomatis diblok di WAF: ${add.join(", ")} (hapus dari aturan block-ai-scrapers kalau salah)`);
  } else problems.push(`Gagal blok ${add.join(", ")}: status ${up.status}`);
}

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

if (!TOKEN) log("⚠️ CLOUDFLARE_API_TOKEN kosong: cek biaya dan blok bot dilewati");
else {
  await cpuLastDay();
  await autoBlock(await topAgents());
}
await securityChecks();
await report();
