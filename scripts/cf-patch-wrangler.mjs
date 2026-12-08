#!/usr/bin/env node
/**
 * Nitro cloudflare-module writes .output/server/wrangler.json and may omit
 * nodejs_compat — without it, CF rejects the upload (node:fs from pg/pglite).
 * Also keep custom domain routes / observability from being wiped when possible.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const paths = [
  join(root, ".output/server/wrangler.json"),
  join(root, ".wrangler/deploy/config.json"),
];

for (const p of paths) {
  if (!existsSync(p)) {
    console.log("[cf-patch] skip (missing)", p);
    continue;
  }
  let raw = readFileSync(p, "utf8");
  let j;
  try {
    j = JSON.parse(raw);
  } catch {
    console.log("[cf-patch] skip (not json)", p);
    continue;
  }

  // Ensure nodejs_compat
  const flags = new Set([
    ...(Array.isArray(j.compatibility_flags) ? j.compatibility_flags : []),
    "nodejs_compat",
  ]);
  j.compatibility_flags = [...flags];

  // 2026-09-27+: nodejs_compat / node:fs tersedia di Workers
  j.compatibility_date = "2026-09-27";

  // Ensure ANALYTICS_KV binding survives Nitro rewrite
  const kvId = "8c809729ccd64e5da6e9cb7dd62fb40b";
  const need = [
    { binding: "ANALYTICS_KV", id: kvId },
    { binding: "DR_PINGUIN_ANALYTICS", id: kvId },
  ];
  const existing = Array.isArray(j.kv_namespaces) ? j.kv_namespaces : [];
  const byBind = new Map(existing.map((x) => [x.binding, x]));
  for (const n of need) byBind.set(n.binding, n);
  j.kv_namespaces = [...byBind.values()];

  // Deploy version for the edge cache key (scripts/cf-worker-entry.mjs): a new deploy never serves
  // HTML cached by the previous one, which points to hashed /assets files that no longer exist.
  // This is a binding (the version id Cloudflare gives each deploy), not an env var.
  if (!j.version_metadata) j.version_metadata = { binding: "CF_VERSION_METADATA" };

  // Cron trigger for the upload-queue flush (scripts/cf-worker-entry.mjs `scheduled`). A trigger, not
  // an env var. Hourly: heartbeat + upload-queue flush (KV flag bot:queue:on, kill switch "0").
  j.triggers = { ...(j.triggers || {}), crons: ["7 * * * *"] };

  // Don't wipe routes — if empty, leave a note; CF dashboard routes may still apply
  // if we avoid sending empty routes array. Delete empty routes key.
  if (Array.isArray(j.routes) && j.routes.length === 0) {
    delete j.routes;
  }

  // Observability (pricing from 1 Dec 2026): Paid includes 50 GB ingested and
  // 10 GB-month storage per account billing cycle, shared by koleksi-dr-pinguinn,
  // videy-hub, and videqsss. Storage charges start around 43 GB ingested
  // (7-day retention). Always overwrite the generated file so a previous 10%
  // or traces-on setting cannot stick. 5% head sampling keeps invocation logs
  // useful and well under the allowance even if request volume grows. Traces
  // stay off — they share the same quota, and observability.enabled = true may
  // start enabling them automatically in a later compatibility_date.
  const LOG_SAMPLING = 0.05;
  j.observability = {
    enabled: true,
    head_sampling_rate: LOG_SAMPLING,
    logs: {
      enabled: true,
      invocation_logs: true,
      head_sampling_rate: LOG_SAMPLING,
    },
    traces: { enabled: false },
  };

  writeFileSync(p, JSON.stringify(j, null, 2) + "\n");
  console.log(
    "[cf-patch] updated",
    p,
    "flags=",
    j.compatibility_flags.join(","),
    "date=",
    j.compatibility_date,
  );
}
