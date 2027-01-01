// Inti penjaga biaya + bot boros (Jan 1, 2027). Dipakai cron Worker (scripts/cf-worker-entry.mjs, token
// CF_GUARD_TOKEN disimpan sebagai secret Worker) dan scripts/cf-guard.mjs (GitHub Actions, cek manual).
const ACCOUNT = "1ef0240f16747fd792f70e13c29790e0";
const ZONE = "0ce71bcdff0b0d793d243ad9b394de9a";
const RULESET = "f39e233e33a44a9da91ed342d2a5cfcb";
const BLOCK_RULE = "022b1a78f35e43cdb5978ffab03f44ba";
const SCRIPT = "koleksi-dr-pinguinn";
// Target biaya: <= $20/bulan total -> ~26.000 CPU-detik/hari; target internal 15.000.
const CPU_DAY_LIMIT = 26000;
const BOT_SHARE = 0.08;
const BOT_MIN_CPU_S = 300;
// Jangan pernah diblok otomatis: mesin pencari, preview sosial, bot milik sendiri.
const NEVER_BLOCK =
  /google|bingbot|bingpreview|msnbot|adidxbot|yandex|baidu|duckduck|applebot|slurp|yahoo|naver|seznam|qwant|ecosia|facebookexternalhit|facebot|twitterbot|telegrambot|whatsapp|discordbot|slackbot|linkedinbot|pinterest|redditbot|skypeuripreview|cloudflare|koleksi-|github|uptime|indexnow|feedfetcher|mediapartners|adsbot|trafficstars|exoclick/i;
const BOTLIKE = /bot|crawl|spider|search|scrap|fetch|slurp|archiver|preview|python|curl|wget|go-http|java\/|httpclient|axios|node-fetch|headless/i;


async function cf(TOKEN, path, init = {}) {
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

async function cpuLastDay({ TOKEN, log, problems }) {
  const end = new Date();
  const start = new Date(end.getTime() - 24 * 3600e3);
  const query = `query($a:String!,$s:Time!,$e:Time!){viewer{accounts(filter:{accountTag:$a}){workersInvocationsAdaptive(limit:100,filter:{scriptName:"${SCRIPT}",datetime_geq:$s,datetime_lt:$e}){sum{requests cpuTimeUs errors}}}}}`;
  const r = await cf(TOKEN, "/graphql", { method: "POST", body: JSON.stringify({ query, variables: { a: ACCOUNT, s: start.toISOString(), e: end.toISOString() } }) });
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
  const overS = Math.max(0, cpu - 30e6 / 1000 / 30); // 30 juta ms/bulan gratis = 1.000 detik CPU/hari
  const dollarsMonth = 5 + (overS * 1000 * 30 * 0.02) / 1e6;
  log(`CPU 24 jam: ${Math.round(cpu).toLocaleString("id-ID")} detik · ${req.toLocaleString("id-ID")} request · ${err} error · perkiraan ~$${dollarsMonth.toFixed(1)}/bulan`);
  if (cpu > CPU_DAY_LIMIT) problems.push(`CPU 24 jam ${Math.round(cpu)} detik > batas ${CPU_DAY_LIMIT} (perkiraan ~$${dollarsMonth.toFixed(1)}/bulan)`);
}

async function topAgents({ TOKEN, log }) {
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
  const r = await cf(TOKEN, `/accounts/${ACCOUNT}/workers/observability/telemetry/query`, { method: "POST", body: JSON.stringify(body) });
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

async function autoBlock({ TOKEN, log, problems, DRY }, bots) {
  if (!bots.length) {
    log("Bot boros baru: tidak ada ✅");
    return;
  }
  const rs = await cf(TOKEN, `/zones/${ZONE}/rulesets/${RULESET}`);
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
  const up = await cf(TOKEN, `/zones/${ZONE}/rulesets/${RULESET}/rules/${BLOCK_RULE}`, {
    method: "PATCH",
    body: JSON.stringify({ action: "block", expression: next, description: rule.description || "block-ai-scrapers", enabled: true }),
  });
  if (up.ok) {
    log(`🚫 Otomatis diblok: ${add.join(", ")}`);
    problems.push(`Info: bot boros otomatis diblok di WAF: ${add.join(", ")} (hapus dari aturan block-ai-scrapers kalau salah)`);
  } else problems.push(`Gagal blok ${add.join(", ")}: status ${up.status}`);
}


/** @returns {Promise<{notes: string[], problems: string[]}>} */
export async function runCostAndBotGuard(TOKEN, { dry = false } = {}) {
  const notes = [];
  const problems = [];
  const log = (s) => {
    console.log(s);
    notes.push(s);
  };
  if (!TOKEN) return { notes: ["token kosong"], problems };
  const ctx = { TOKEN, log, problems, DRY: dry };
  await cpuLastDay(ctx);
  await autoBlock(ctx, await topAgents(ctx));
  return { notes, problems };
}
