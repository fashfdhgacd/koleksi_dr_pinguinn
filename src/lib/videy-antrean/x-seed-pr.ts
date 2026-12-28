import { collectorCredential } from "./dispatch.ts";
import { type XItem } from "./x-batch.js";

const repo = "fashfdhgacd/koleksi_dr_pinguinn";
const file = "src/lib/videy-antrean/seed.json";
const web = "https://github.com/" + repo;

/** Append to a snapshot of main. Never PATCH an existing ref or accept paths/branches from the client. */
export async function openXSeedPr(items: XItem[]) {
  const token = collectorCredential();
  if (!token) return { ok: false, error: "github_token_unavailable" };
  let status = 0;
  let branch = "";
  let count = 0;
  async function github<T>(path: string, data?: object, raw = false): Promise<T> {
    status = 0;
    const response = await fetch("https://api.github.com/repos/" + repo + path, {
      method: data ? "POST" : "GET",
      headers: {
        Authorization: "Bearer " + token,
        Accept: raw ? "application/vnd.github.raw+json" : "application/vnd.github+json",
        "Content-Type": "application/json",
        "User-Agent": "kdp-videy-collector",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      body: data ? JSON.stringify(data) : undefined,
      redirect: "manual",
      signal: AbortSignal.timeout(10000),
    });
    status = response.status;
    if (!response.ok) throw new Error("GitHub request failed");
    return await response.json() as T;
  }
  try {
    const head = await github<{ sha: string; commit: { tree: { sha: string } } }>("/commits/main?per_page=1");
    const base = head.commit.tree.sha;
    if (!base || !head.sha) throw new Error("Missing base");
    const seed = await github<{ items: { id: string }[] }>("/contents/" + file + "?ref=" + head.sha, undefined, true);
    if (!Array.isArray(seed.items)) throw new Error("Invalid seed");
    const known = new Set(seed.items.map((it) => it.id.toLowerCase()));
    const fresh = items.filter((item) => !known.has(item.id.toLowerCase()));
    count = fresh.length;
    if (!count) return { ok: true, count };
    seed.items.push(...fresh);
    const message = "Antrean Videy · " + count + " kandidat X untuk ditinjau";
    const tree = await github<{ sha: string }>("/git/trees", {
      base_tree: base,
      tree: [{ path: file, type: "blob", mode: "100644", content: JSON.stringify(seed, null, 1) + "\n" }],
    });
    const commit = await github<{ sha: string }>("/git/commits", {
      message, tree: tree.sha, parents: [head.sha],
    });
    // Same candidate IDs on a retry always target the same branch, even after a timeout.
    const ids = fresh.map((it) => it.id.toLowerCase()).sort().join(",");
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ids));
    const name = "videy-x-" + Buffer.from(hash).toString("hex").slice(0, 24);
    await github("/git/refs", { ref: "refs/heads/" + name, sha: commit.sha });
    branch = name;
    const pr = await github<{ number: number }>("/pulls", {
      head: branch, base: "main", title: message,
      body: "Hanya menambah seed X. Tunggu CI hijau sebelum merge. Setelah merge, cek jumlah yang masuk di ringkasan Videy collector. Publikasi tetap perlu review pemilik.",
    });
    return { ok: true, count, url: web + "/pull/" + pr.number };
  } catch {
    if (branch) return { ok: false, error: "pr_unconfirmed", count, url: web + "/compare/main..." + branch };
    return { ok: false, error: "seed_failed", status };
  }
}
