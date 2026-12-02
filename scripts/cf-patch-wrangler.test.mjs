import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const patchScript = join(root, "scripts/cf-patch-wrangler.mjs");

test("wrangler.toml samples logs at 5% with traces disabled", () => {
  const toml = readFileSync(join(root, "wrangler.toml"), "utf8");
  assert.match(toml, /\[observability\]/);
  assert.match(toml, /\[observability\.logs\]/);
  assert.match(toml, /\[observability\.traces\]/);
  assert.match(toml, /head_sampling_rate\s*=\s*0\.05/);
  assert.match(toml, /invocation_logs\s*=\s*true/);
  assert.doesNotMatch(toml, /head_sampling_rate\s*=\s*0\.1\b/);
  const traces = toml.split("[observability.traces]")[1] || "";
  assert.match(traces, /enabled\s*=\s*false/);
});

test("cf-patch overwrites generated wrangler.json to 5% logs and no traces", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "cf-patch-obs-"));
  const outDir = join(tmp, ".output/server");
  mkdirSync(outDir, { recursive: true });
  writeFileSync(
    join(outDir, "wrangler.json"),
    JSON.stringify({
      name: "test-worker",
      observability: {
        enabled: true,
        head_sampling_rate: 1,
        logs: { enabled: true, invocation_logs: true, head_sampling_rate: 1 },
        traces: { enabled: true, head_sampling_rate: 1 },
      },
    }),
  );
  await execFileAsync(process.execPath, [patchScript], { cwd: tmp });
  const j = JSON.parse(readFileSync(join(outDir, "wrangler.json"), "utf8"));
  assert.equal(j.observability.enabled, true);
  assert.equal(j.observability.head_sampling_rate, 0.05);
  assert.equal(j.observability.logs.enabled, true);
  assert.equal(j.observability.logs.invocation_logs, true);
  assert.equal(j.observability.logs.head_sampling_rate, 0.05);
  assert.equal(j.observability.traces.enabled, false);
});
