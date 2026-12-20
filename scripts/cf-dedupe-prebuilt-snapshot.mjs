#!/usr/bin/env node
// After `vite build`: the built Worker has two copies of local-cache (the _ssr bundle and the
// _chunks bundle), so the build-time catalog snapshot (src/lib/catalog/prebuilt-snapshot.js) would be
// uploaded twice and push the gzipped script close to the 10 MB Workers limit. Move the snapshot
// literal into one shared module (prebuilt-snapshot-data.mjs) that both copies import, so it is
// uploaded once. Runs before scripts/cf-patch-wrangler.mjs stamps the content key.
import { readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const dir = join(process.cwd(), ".output/server");
if (!existsSync(dir)) {
  console.log("[dedupe-snapshot] skip (no .output/server)");
  process.exit(0);
}
const MARK = 'var PREBUILT_SNAPSHOT = "';
const files = [];
for (const sub of ["", "_ssr", "_chunks"]) {
  const d = join(dir, sub);
  if (!existsSync(d)) continue;
  for (const name of readdirSync(d)) if (/\.(mjs|js)$/.test(name)) files.push(join(d, name));
}

function literalEnd(s, start) {
  // start: index of the opening quote
  let k = start + 1;
  while (k < s.length) {
    const c = s[k];
    if (c === "\\") { k += 2; continue; }
    if (c === '"') return k;
    k++;
  }
  throw new Error("unterminated snapshot literal");
}

let shared = null;
let moved = 0;
for (const f of files) {
  let s = readFileSync(f, "utf8");
  const i = s.indexOf(MARK);
  if (i < 0) continue;
  if (s.indexOf(MARK, i + 1) >= 0) throw new Error(`[dedupe-snapshot] more than one snapshot in ${f}`);
  const q = i + MARK.length - 1;
  const end = literalEnd(s, q);
  const literal = s.slice(q, end + 1);
  if (s[end + 1] !== ";") throw new Error(`[dedupe-snapshot] unexpected snapshot declaration in ${f}`);
  if (shared === null) shared = literal;
  else if (shared !== literal) throw new Error(`[dedupe-snapshot] snapshot copies differ in ${f}`);
  const rel = f.startsWith(join(dir, "_")) && f.slice(dir.length + 1).includes("/") ? "../" : "./";
  s = s.slice(0, i) + `import { PREBUILT_SNAPSHOT } from "${rel}prebuilt-snapshot-data.mjs";` + s.slice(end + 2);
  writeFileSync(f, s);
  moved++;
}
if (!moved) {
  console.log("[dedupe-snapshot] no build-time snapshot found (placeholder build)");
} else {
  writeFileSync(join(dir, "prebuilt-snapshot-data.mjs"), `export const PREBUILT_SNAPSHOT = ${shared};\n`);
  console.log(`[dedupe-snapshot] moved snapshot (${shared.length} chars) out of ${moved} module(s)`);
}
