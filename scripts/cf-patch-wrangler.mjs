#!/usr/bin/env node
/**
 * Nitro cloudflare-module writes .output/server/wrangler.json and may omit
 * nodejs_compat — without it, CF rejects the upload (node:fs from pg/pglite).
 * Also keep custom domain routes / observability from being wiped when possible.
 */
import { readFileSync, writeFileSync, existsSync, copyFileSync } from "node:fs";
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

  // Front entry (Jan 2027, CPU cost; scripts/cf-front.mjs): the Worker main becomes a tiny module that
  // serves the prebuilt pages (scripts/prerender.mjs) from ASSETS and only loads the app (index.mjs)
  // when a request needs it. The Worker runs first for pages so search/?page/owner requests and
  // hidden videos never get a prebuilt copy; hashed assets and images stay on the free asset path.
  const front = join(root, "scripts/cf-front.mjs");
  if (p.endsWith(join(".output", "server", "wrangler.json")) && existsSync(front) && process.env.KDP_FRONT !== "0") {
    copyFileSync(front, join(root, ".output/server/front.mjs"));
    j.main = "front.mjs";
    j.assets = {
      ...(j.assets || { binding: "ASSETS", directory: "../public" }),
      run_worker_first: ["/*", "!/assets/*", "!/videy-thumbs/*", "!/synopses/*", "!/icons/*", "!/ads/*", "!/data/*", "!/catalog-data/*"],
    };
  }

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

// Content key for the edge page cache and the catalog snapshot (CONTENT_KEY in
// scripts/cf-worker-entry.mjs and src/lib/catalog/build-snapshot-store.ts). Hash of every built
// server module, so it changes exactly when the worker's code or bundled data changes, and not on
// deploys that only add static files (videy-thumbs) or touch files the worker does not bundle.
// Left out: the list of static public files (names, etags, mtimes) that Nitro writes into
// index.mjs, and mtime lines, which change on every build.
async function stampContentKey() {
  const { createHash } = await import("node:crypto");
  const { readdirSync, statSync } = await import("node:fs");
  const dir = join(root, ".output/server");
  if (!existsSync(dir)) return;
  const files = [];
  const walk = (d) => {
    for (const name of readdirSync(d).sort()) {
      const f = join(d, name);
      if (statSync(f).isDirectory()) {
        if (name !== ".wrangler" && name !== "node_modules") walk(f);
      } else if (/\.(?:mjs|js|cjs|json|wasm)$/.test(name) && name !== "wrangler.json") files.push(f);
    }
  };
  walk(dir);
  const h = createHash("sha256");
  const targets = [];
  const hintTargets = [];
  for (const f of files) {
    let text = readFileSync(f, "utf8");
    if (text.includes("__KDP_CONTENT_KEY__")) targets.push(f);
    if (text.includes("__KDP_CATALOG_HINTS__")) hintTargets.push(f);
    if (/\.(?:mjs|js|cjs|json)$/.test(f)) {
      text = text.replace(/\/\/#region #nitro\/virtual\/public-assets-data[\s\S]*?\/\/#endregion/, "");
      text = text.replace(/^\s*"mtime": "[^"]*",?\n/gm, "");
      text = text.replaceAll("__KDP_CONTENT_KEY__", "");
      // A previous stamp (patch run twice) must not change the hash.
      for (const t of text.match(/\bCONTENT_KEY = "[a-f0-9]{16}"/g) || []) text = text.replace(t, 'CONTENT_KEY = ""');
    }
    h.update(f.slice(dir.length));
    h.update(text);
  }
  if (hintTargets.length) {
    const { buildCatalogHints } = await import("./build-catalog-hints.mjs");
    const digest = await buildCatalogHints(root);
    h.update(digest);
    for (const f of hintTargets) writeFileSync(f, readFileSync(f, "utf8").replaceAll("__KDP_CATALOG_HINTS__", digest));
  }
  const key = h.digest("hex").slice(0, 16);
  for (const f of targets) writeFileSync(f, readFileSync(f, "utf8").replaceAll("__KDP_CONTENT_KEY__", key));
  console.log("[cf-patch] content key", key, "stamped in", targets.length, "file(s)");
}
await stampContentKey();
