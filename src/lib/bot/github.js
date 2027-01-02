import { chunkFileName, feedBase, indexFileName } from "../catalog/chunk-contract.js";

/**
 * @typedef {"TOKEN" | "OWNER" | "REPO" | "BRANCH" | "DATA_PREFIX"} GithubSetting
 * @typedef {Partial<Record<`${"GITHUB" | "GH"}_${GithubSetting}`, string>>} GithubEnv
 * @typedef {{id?: string | number, embed?: string, direct?: string, video_url?: string}} VideoRecord
 * @typedef {Record<string, string>} Posters
 * @typedef {Map<string, VideoRecord[] | string[] | Posters>} StagedFiles
 * @typedef {{posters?: Posters, knownKeys?: any, skipCi?: boolean}} BatchOptions
 * @typedef {{encoding?: string, content?: string, download_url?: string | null}} FileResponse
 */

/** @type {Record<string, string>} */
const X = {
  "videos.json": "videos-latest.json",
  "putarin.json": "putarin-latest.json",
  "campur.json": "campur-latest.json",
};
/** @param {unknown} t */
function B(t) {
  return String(t || "")
    .trim()
    .replace(/^GH_(?:TOKEN|OWNER|REPO|BRANCH)\s*=\s*/i, "")
    .trim();
}
/** @param {GithubEnv} t */
function G(t) {
  const e = B(t.GITHUB_TOKEN || t.GH_TOKEN || ""),
    n = B(t.GITHUB_OWNER || t.GH_OWNER || "") || "fashfdhgacd";
  let s = B(t.GITHUB_REPO || t.GH_REPO || "") || "koleksi_dr_pinguinn";
  (s === "koleksi_dr_pinguin" || s === "koleksi-dr-pinguin") &&
    (s = "koleksi_dr_pinguinn");
  const i = B(t.GITHUB_BRANCH || t.GH_BRANCH || "main") || "main",
    c =
      B(t.GITHUB_DATA_PREFIX || t.GH_DATA_PREFIX || "data").replace(
        /\/$/,
        "",
      ) || "data";
  return { token: e, owner: n, repo: s, branch: i, prefix: c };
}
/** @param {string} t */
function H(t) {
  return {
    Authorization: `Bearer ${t}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "kdp-telegram-bot",
  };
}
/**
 * @param {string} t
 * @param {string} e
 */
function L(t, e) {
  return `${t}/${e}`.replace(/\/+/g, "/");
}
// Chunk naming is shared with the site loader and build guard (src/lib/catalog/chunk-contract.js).
/** @param {string} t */
function O(t) {
  return feedBase(t);
}
/** @param {string} t */
function I(t) {
  return indexFileName(t);
}
/**
 * @param {string} t
 * @param {number} e
 */
function j(t, e) {
  return chunkFileName(t, e);
}
/** @param {string} t */
function V(t) {
  return X[t] || t;
}
/** @param {VideoRecord} t */
function K(t) {
  return String(t?.id || "")
    .toLowerCase()
    .trim();
}
/** @param {VideoRecord} t */
function F(t) {
  const e = String(t?.embed || t?.direct || t?.video_url || "")
      .toLowerCase()
      .trim(),
    n = e.match(/\/(?:e|v|d|f|watch)\/([a-z0-9_-]+)/i);
  return n ? n[1].toLowerCase() : e;
}
/**
 * @param {GithubEnv} t
 * @param {string} e
 * @param {string} [ref]
 */
async function z(t, e, ref) {
  const { token: n, owner: s, repo: i, branch: b0, prefix: l } = G(t);
  const c = ref || b0;
  if (!n || !s || !i) return { ok: !1, status: 0, body: null };
  const f = L(l, e),
    u = `https://api.github.com/repos/${s}/${i}/contents/${f}?ref=${encodeURIComponent(c)}`,
    r = await fetch(u, { headers: H(n) });
  if (r.status === 404) return { ok: !0, status: 404, body: null, path: f };
  if (!r.ok) {
    const g = await r.text();
    return {
      ok: !1,
      status: r.status,
      body: null,
      error: g.slice(0, 200),
      path: f,
    };
  }
  return { ok: !0, status: 200, body: await r.json(), path: f };
}
/**
 * @param {string} t
 * @param {FileResponse|null} e
 */
async function W(t, e) {
  if (!e) return "";
  if (e.encoding === "base64" && e.content)
    return Buffer.from(e.content.replace(/\n/g, ""), "base64").toString("utf8");
  if (e.download_url) {
    let n = await fetch(e.download_url, {
      headers: {
        Authorization: `Bearer ${t}`,
        "User-Agent": "kdp-telegram-bot",
        Accept: "application/vnd.github.raw",
      },
    });
    return (
      n.ok ||
        (n = await fetch(e.download_url, {
          headers: { "User-Agent": "kdp-telegram-bot" },
        })),
      n.ok ? await n.text() : ""
    );
  }
  return "";
}
/**
 * @param {GithubEnv} t
 * @param {string} e
 * @param {string} [ref]
 */
async function S(t, e, ref) {
  const { token: n } = G(t),
    s = await z(t, e, ref);
  if (!s.ok)
    return {
      ok: !1,
      items: [],
      sha: null,
      reason: s.error || `GET ${s.status}`,
    };
  if (s.status === 404) return { ok: !0, items: [], sha: null, missing: !0 };
  const i = await W(n, s.body);
  let c = [];
  try {
    const l = JSON.parse(i || "[]");
    c = Array.isArray(l) ? l : [];
  } catch {
    // A corrupt chunk must not read as empty: the caller would rewrite it and lose videos.
    return { ok: !1, items: [], sha: null, reason: `invalid_json ${e}` };
  }
  return { ok: !0, items: c, sha: s.body?.sha || null, missing: !1 };
}
/**
 * @param {GithubEnv} t
 * @param {string} e
 * @param {unknown[]} n
 * @param {string|null} [s]
 * @param {boolean} [blind409]
 */
async function T(t, e, n, s, blind409 = !1) {
  const { token: i, owner: c, repo: l, branch: f, prefix: u } = G(t);
  if (!i || !c || !l) return { skipped: !0 };
  const r = L(u, e),
    g = JSON.stringify(n, null, 2) + "\n",
    w = `https://api.github.com/repos/${c}/${l}/contents/${r}`;
  let y = s;
  if (!y) {
    const d = await fetch(`${w}?ref=${encodeURIComponent(f)}`, {
      headers: H(i),
    });
    d.ok && (y = (await d.json()).sha);
  }
  /** @type {{message: string, content: string, branch: string, sha?: string}} */
  const $ = {
    message: `bot: update ${e}`,
    content: Buffer.from(g, "utf8").toString("base64"),
    branch: f,
  };
  y && ($.sha = y);
  const b = await fetch(w, {
    method: "PUT",
    headers: { ...H(i), "Content-Type": "application/json" },
    body: JSON.stringify($),
  });
  if ((b.status === 409 || b.status === 422) && !blind409) {
    // sha moved under us (another writer). Never resend stale content: the caller re-reads,
    // re-merges and retries (upsertVideosBatch).
    const d = await b.text();
    if (b.status === 409 || /sha/i.test(d)) {
      /** @type {Error & {conflict?: boolean}} */
      const err = new Error(`GitHub PUT ${e} ${b.status} conflict: ${d.slice(0, 200)}`);
      err.conflict = !0;
      throw err;
    }
    throw new Error(`GitHub PUT ${e} ${b.status}: ${d.slice(0, 250)}`);
  }
  if (b.status === 409) {
    const d = await fetch(`${w}?ref=${encodeURIComponent(f)}`, {
      headers: H(i),
    });
    if (d.ok) {
      const _ = await d.json(),
        x = { ...$, sha: _.sha },
        A = await fetch(w, {
          method: "PUT",
          headers: { ...H(i), "Content-Type": "application/json" },
          body: JSON.stringify(x),
        });
      if (!A.ok) {
        const N = await A.text();
        throw new Error(
          `GitHub PUT ${e} ${A.status} (after 409): ${N.slice(0, 250)}`,
        );
      }
      return {
        skipped: !1,
        path: r,
        bytes: Buffer.byteLength(g, "utf8"),
        retried409: !0,
      };
    }
  }
  if (!b.ok) {
    const d = await b.text();
    throw new Error(`GitHub PUT ${e} ${b.status}: ${d.slice(0, 250)}`);
  }
  return { skipped: !1, path: r, bytes: Buffer.byteLength(g, "utf8") };
}
// Never commit an index that points at a chunk which is not on GitHub (site would miss it).
// A part is fine when it is staged in this same commit or already exists at the base commit.
/**
 * @param {GithubEnv} t
 * @param {string} e
 * @param {string[]} parts
 * @param {StagedFiles} staged
 * @param {string} ref
 */
async function stageIndex(t, e, parts, staged, ref) {
  for (const part of parts) {
    if (staged.has(part)) continue;
    const r = await S(t, part, ref);
    if (!r.ok || r.missing) throw new Error(`index_part_missing ${part}: ${r.reason || "404"}`);
  }
  staged.set(I(e), parts);
}

/* ---------- One commit per upload (git data API) ----------
 * All files of one upload (chunks, index, latest-posters.json) land in a single commit:
 * read everything at the branch head commit, build one tree on top of it, then move the ref
 * with force:false. If another writer moved the branch meanwhile, GitHub rejects the
 * fast-forward and we throw `conflict`, so upsertVideosBatch re-reads and re-merges.
 */
/**
 * @param {GithubEnv} t
 * @param {"GET"|"POST"|"PATCH"} method
 * @param {string} path
 * @param {object} [body]
 */
async function ghJson(t, method, path, body) {
  const { token: n, owner: s, repo: i } = G(t);
  const r = await fetch(`https://api.github.com/repos/${s}/${i}${path}`, {
    method,
    headers: { ...H(n), ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : void 0,
  });
  const text = await r.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { ok: r.ok, status: r.status, json, text };
}
/** @param {GithubEnv} t */
async function headCommit(t) {
  const { branch: f } = G(t);
  const ref = await ghJson(t, "GET", `/git/ref/heads/${encodeURIComponent(f)}`);
  const sha = ref.json?.object?.sha;
  if (!ref.ok || !sha) throw new Error(`GitHub ref ${f} ${ref.status}: ${ref.text.slice(0, 200)}`);
  const c = await ghJson(t, "GET", `/git/commits/${sha}`);
  const tree = c.json?.tree?.sha;
  if (!c.ok || !tree) throw new Error(`GitHub commit ${sha} ${c.status}: ${c.text.slice(0, 200)}`);
  return { sha, tree };
}
/**
 * @param {GithubEnv} t
 * @param {Awaited<ReturnType<typeof headCommit>>} head
 * @param {StagedFiles} staged
 * @param {string} message
 */
async function commitFiles(t, head, staged, message) {
  const { branch: f, prefix: u } = G(t);
  const tree = [];
  let bytes = 0;
  for (const [name, data] of staged) {
    const content = JSON.stringify(data, null, 2) + "\n";
    bytes += Buffer.byteLength(content, "utf8");
    tree.push({ path: L(u, name), mode: "100644", type: "blob", content });
  }
  const tr = await ghJson(t, "POST", "/git/trees", { base_tree: head.tree, tree });
  if (!tr.ok || !tr.json?.sha) throw new Error(`GitHub tree ${tr.status}: ${tr.text.slice(0, 250)}`);
  const cm = await ghJson(t, "POST", "/git/commits", { message, tree: tr.json.sha, parents: [head.sha] });
  if (!cm.ok || !cm.json?.sha) throw new Error(`GitHub commit ${cm.status}: ${cm.text.slice(0, 250)}`);
  const up = await ghJson(t, "PATCH", `/git/refs/heads/${encodeURIComponent(f)}`, { sha: cm.json.sha, force: !1 });
  if (!up.ok) {
    if (up.status === 409 || up.status === 422) {
      /** @type {Error & {conflict?: boolean}} */
      const err = new Error(`GitHub ref ${f} ${up.status} conflict: ${up.text.slice(0, 200)}`);
      err.conflict = !0;
      throw err;
    }
    throw new Error(`GitHub ref ${f} ${up.status}: ${up.text.slice(0, 250)}`);
  }
  return { sha: cm.json.sha, files: [...staged.keys()], bytes };
}
const POSTERS_FILE = "latest-posters.json";
/** @param {unknown} p */
function posterEntries(p) {
  /** @type {Posters} */
  const out = {};
  if (!p || typeof p !== "object" || Array.isArray(p)) return out;
  for (const [k, v] of Object.entries(p)) {
    const id = String(k || "").trim(),
      url = String(v || "").trim();
    if (/^[A-Za-z0-9_-]{4,64}$/.test(id) && /^https:\/\//i.test(url)) out[id] = url;
  }
  return out;
}
// Stage the poster-map merge into the same commit; returns counts or null when nothing changes.
/**
 * @param {GithubEnv} t
 * @param {Posters|undefined} posters
 * @param {StagedFiles} staged
 * @param {string} ref
 */
async function stagePosters(t, posters, staged, ref) {
  const inc = posterEntries(posters);
  if (!Object.keys(inc).length) return null;
  const { token: n } = G(t);
  const g = await z(t, POSTERS_FILE, ref);
  if (!g.ok) throw new Error(`poster_map_read ${g.status}: ${g.error || ""}`);
  /** @type {Posters | null} */
  let cur = {};
  if (g.status !== 404) {
    try {
      const v = JSON.parse((await W(n, g.body)) || "{}");
      cur = v && typeof v === "object" && !Array.isArray(v) ? v : null;
    } catch {
      cur = null;
    }
    // A corrupt map must not read as empty: rewriting it would drop every stored poster.
    if (!cur) throw new Error("poster_map_invalid_json");
  }
  const next = { ...cur };
  let added = 0,
    updated = 0;
  for (const [id, url] of Object.entries(inc)) {
    if (!next[id]) (next[id] = url), (added += 1);
    else if (next[id] !== url) (next[id] = url), (updated += 1);
  }
  if (!added && !updated) return { added: 0, updated: 0, total: Object.keys(next).length };
  staged.set(POSTERS_FILE, next);
  return { added, updated, total: Object.keys(next).length };
}
/**
 * @param {GithubEnv} t
 * @param {string} e
 * @param {string} [ref]
 */
async function M(t, e, ref) {
  const n = I(e),
    s = await S(t, n, ref);
  return s.ok
    ? s.missing || !Array.isArray(s.items) || !s.items.length
      ? { ok: !0, parts: [j(O(e), 1)], sha: s.sha, missing: !0 }
      : {
          ok: !0,
          parts: s.items.map(String),
          sha: s.sha,
          missing: !1,
        }
    : { ok: !1, parts: [j(O(e), 1)], sha: null, reason: s.reason };
}
/**
 * @param {GithubEnv} t
 * @param {string} e
 */
export async function fetchJsonFromGithub(t, e) {
  const { token: n, owner: s, repo: i } = G(t);
  if (!n || !s || !i)
    return { ok: !1, items: [], sha: null, reason: "missing_github_env" };
  if (/-index\.json$/i.test(e) || /-p\d+\.json$/i.test(e)) return S(t, e);
  const c = await M(t, e);
  if (!c.ok) return { ok: !1, items: [], sha: null, reason: c.reason };
  const l = [];
  let f = null;
  for (const u of c.parts) {
    const r = await S(t, u);
    r.ok && (r.sha && (f = r.sha), r.items?.length && l.push(...r.items));
  }
  if (!l.length) {
    const u = await S(t, e);
    if (u.ok && u.items.length)
      return { ok: !0, items: u.items, sha: u.sha, pathName: e };
  }
  return { ok: !0, items: l, sha: f, pathName: e, parts: c.parts };
}
async function blockedIdsForIngest() {
  try {
    const mod = await import("../catalog/catalog-block-runtime.ts");
    return await mod.ingestBlockedIds();
  } catch {
    return new Set();
  }
}
/**
 * @param {GithubEnv} t
 * @param {string} e
 * @param {VideoRecord[]} n
 * @param {BatchOptions} [opts]
 */
async function upsertVideosBatchOnce(t, e, n, opts) {
  const { token: s, owner: i, repo: c } = G(t);
  if (!s || !i || !c)
    return {
      ok: !1,
      created: 0,
      skipped: 0,
      updated: 0,
      file: null,
      total: 0,
      errors: ["missing_github_env"],
    };
  const l = Array.isArray(n) ? n.filter(Boolean) : [];
  if (!l.length)
    return {
      ok: !0,
      created: 0,
      skipped: 0,
      updated: 0,
      file: null,
      total: 0,
      errors: [],
    };
  e = V(e);
  const head = await headCommit(t),
    f = O(e),
    u = await M(t, e, head.sha);
  if (!u.ok)
    return {
      ok: !1,
      created: 0,
      skipped: 0,
      updated: 0,
      file: null,
      total: 0,
      errors: [u.reason || "index_read_failed"],
    };
  let r = u.parts.slice();
  r.length || (r = [j(f, 1)]);
  const g = new Map(),
    w = new Set(),
    y = new Set(),
    $ = [];
  // Memory (Dec 30, 2026): reading every chunk from GitHub (8 x ~800 KB as base64 JSON) on top of the
  // catalog already in the isolate ran the Worker out of memory (128 MB) on panel uploads. When the
  // caller passes the deployed catalog's keys (opts.knownKeys), only the active chunk and the last
  // rotated one (uploads since the last deploy can sit there) are read; older chunks are covered by
  // the catalog. Without knownKeys (scripts, cron) every chunk is read as before.
  const known = opts?.knownKeys;
  const useKnown = Boolean(known && known.ids instanceof Set && known.ids.size > 0);
  if (useKnown) {
    for (const k of known.ids) w.add(k);
    if (known.embeds instanceof Set) for (const k of known.embeds) y.add(k);
  }
  for (const a of useKnown ? r.slice(0, 2) : r) {
    const o = await S(t, a, head.sha);
    if (!o.ok) {
      $.push(`${a}: ${o.reason || "read_failed"}`);
      continue;
    }
    g.set(a, { items: a === r[0] ? o.items.slice() : [], sha: o.sha });
    for (const h of o.items) {
      const C = K(h),
        E = F(h);
      (C && w.add(C), E && y.add(E));
    }
  }
  let b = 0,
    d = 0;
  const _ = $.slice();
  const x = [];
  const A = new Set();
  const N = new Set();
  const blockedList = [];
  const blocked = await blockedIdsForIngest();
  for (const a of l) {
    const o = K(a),
      h = F(a),
      rawId = String(a?.id || "").trim();
    if ((rawId && blocked.has(rawId)) || (o && blocked.has(o))) {
      d += 1;
      blockedList.push(rawId || o);
      continue;
    }
    if ((o && (w.has(o) || A.has(o))) || (h && (y.has(h) || N.has(h)))) {
      d += 1;
      continue;
    }
    (o && A.add(o), h && N.add(h), x.push(a));
  }
  if (!x.length) {
    const a = r[0],
      o = g.get(a);
    return {
      ok: !0,
      created: 0,
      skipped: d,
      updated: 0,
      file: a,
      total: o?.items?.length || 0,
      errors: _,
      blockedIds: blockedList,
      results: l.map(() => ({ action: "skipped", reason: "duplicate" })),
    };
  }
  const U = x.slice().reverse();
  let p = r[0],
    k = g.get(p);
  if (!k) {
    const a = await S(t, p, head.sha);
    if (!a.ok)
      return {
        ok: !1,
        created: 0,
        skipped: d,
        updated: 0,
        file: p,
        total: 0,
        errors: [..._, a.reason || "active_read_failed"],
      };
    k = { items: a.items.slice(), sha: a.sha };
  }
  let m = k.items.slice();
  m = U.concat(m);
  let J = JSON.stringify(m, null, 2) + "\n",
    P = Buffer.byteLength(J, "utf8"),
    R = null,
    posterRes = null,
    commit = null;
  const staged = new Map();
  try {
    if (P > 85e4 && k.items.length > 0) {
      const a = r.length + 1,
        o = j(f, a),
        h = k.items.slice();
      staged.set(o, h);
      m = U.slice();
      staged.set(p, m);
      const C = [p, o, ...r.slice(1).filter((E) => E !== o && E !== p)];
      await stageIndex(t, e, C, staged, head.sha);
      R = o;
    } else {
      staged.set(p, m);
      if (u.missing || u.parts[0] !== p) {
        const a = [p, ...r.filter((o) => o !== p)];
        await stageIndex(t, e, a, staged, head.sha);
      }
    }
    posterRes = await stagePosters(t, opts?.posters, staged, head.sha);
    commit = await commitFiles(
      t,
      head,
      staged,
      `bot: upload ${U.length} video${U.length === 1 ? "" : "s"} to ${p}${R ? ` (rotate ${R})` : ""} [skip ci]`, // Jan 2, 2027: every upload waits for the 6-hourly page rebuild (scheduled-deploy.yml)
    );
  } catch (a) {
    if (isConflict(a)) throw a;
    const o = a instanceof Error ? a.message : String(a);
    return {
      ok: !1,
      created: 0,
      skipped: d,
      updated: 0,
      file: p,
      total: k.items.length,
      errors: [..._, o],
      rotated: R,
      blockedIds: blockedList,
    };
  }
  return (
    (b = U.length),
    {
      ok: !0,
      created: b,
      skipped: d,
      updated: 0,
      file: p,
      total: m.length,
      errors: _,
      rotated: R,
      records: U,
      commit: commit?.sha,
      posters: posterRes,
      blockedIds: blockedList,
    }
  );
}
/**
 * @param {GithubEnv} t
 * @param {string} e
 * @param {VideoRecord} n
 */
export async function upsertVideoToGithub(t, e, n) {
  const s = await upsertVideosBatch(t, e, [n]);
  return s.ok
    ? s.created > 0
      ? {
          ok: !0,
          action: "created",
          file: s.file,
          rotated: s.rotated || void 0,
          total: s.total,
          record: s.records?.[0] || n,
        }
      : {
          ok: !0,
          action: "skipped",
          file: s.file,
          total: s.total,
          record: n,
          reason: "duplicate",
        }
    : { ok: !1, reason: s.errors?.[0] || "batch_failed" };
}
/**
 * @param {GithubEnv} t
 * @param {string} e
 * @param {string} n
 * @param {string|null} [s]
 */
export async function pushJsonToGithub(t, e, n, s) {
  let i = [];
  try {
    const l = JSON.parse(n);
    i = Array.isArray(l) ? l : [];
  } catch {
    throw new Error("pushJsonToGithub: content bukan JSON array");
  }
  const c = Buffer.byteLength(n, "utf8");
  if (c > 85e4)
    throw new Error(
      `File terlalu besar (${c} byte). Pakai upsertVideoToGithub agar di-chunk.`,
    );
  return T(t, e, i, s, !0);
}

/* ---------- Safe concurrent writes (409 fix) ----------
 * Bursts of Telegram uploads can write the same feed file at once. A 409/sha conflict used to
 * resend the stale merged content with the new sha, silently dropping the other writer's videos.
 * Now: a best-effort KV lock per file (existing ANALYTICS_KV binding), and on conflict the whole
 * batch is re-read, re-deduped and re-merged, up to 5 attempts with jittered backoff.
 */
/**
 * @param {unknown} error
 * @returns {error is Error & {conflict: true}}
 */
function isConflict(error) {
  return error instanceof Error && "conflict" in error && error.conflict === true;
}

const LOCK_PREFIX = "bot:lock:";
const LOCK_TTL_S = 60; // KV minimum TTL
const LOCK_WAIT_MS = 20_000;
const MAX_ATTEMPTS = 5;

/** @param {number} ms */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** @param {number} attempt */
const jitter = (attempt) => 400 * 2 ** attempt + Math.floor(Math.random() * 600);

async function kv() {
  try {
    const m = await import("@/lib/owner-analytics-shared");
    return { get: m.optionalKvGet, put: m.optionalKvPut };
  } catch {
    return null;
  }
}

/** @param {string} fileName */
async function acquireLock(fileName) {
  const k = await kv();
  if (!k) return null;
  const key = LOCK_PREFIX + fileName;
  const me = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const until = Date.now() + LOCK_WAIT_MS;
  while (Date.now() < until) {
    const cur = await k.get(key);
    let held = !1;
    if (cur) {
      const at = Number(String(cur).split("-")[0]) || 0;
      held = Date.now() - at < LOCK_TTL_S * 1000;
    }
    if (!held) {
      await k.put(key, me, LOCK_TTL_S);
      await sleep(150);
      // KV is eventually consistent: this is a best-effort guard; the 409 re-merge is the real safety.
      if ((await k.get(key)) === me) return { key, me, k };
    }
    await sleep(500 + Math.floor(Math.random() * 500));
  }
  return null; // proceed without the lock; conflicts are still re-merged
}

/** @param {Awaited<ReturnType<typeof acquireLock>>} lock */
async function releaseLock(lock) {
  if (!lock) return;
  try {
    if ((await lock.k.get(lock.key)) === lock.me) await lock.k.put(lock.key, "0-free", LOCK_TTL_S);
  } catch {
    /* expires anyway */
  }
}

/**
 * @param {GithubEnv} t
 * @param {string} e
 * @param {VideoRecord[]} n
 * @param {BatchOptions} [opts]
 */
export async function upsertVideosBatch(t, e, n, opts) {
  const file = V(e);
  const lock = await acquireLock(file);
  try {
    let last = null;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      try {
        return await upsertVideosBatchOnce(t, e, n, opts);
      } catch (err) {
        if (!isConflict(err)) throw err;
        last = err;
        await sleep(jitter(attempt));
      }
    }
    return {
      ok: !1,
      created: 0,
      skipped: 0,
      updated: 0,
      file,
      total: 0,
      errors: [`conflict after ${MAX_ATTEMPTS} attempts: ${last?.message || ""}`],
    };
  } finally {
    await releaseLock(lock);
  }
}
/**
 * One deploy for a whole panel batch (Jan 1, 2027, CPU cost): the panel sends every part but the last
 * with skipCi, so Workers Builds skips them; this empty commit (same tree) starts the one deploy when
 * the last part itself committed nothing (all skipped/failed) or the batch stopped half-way.
 * @param {GithubEnv} t
 * @param {string} message
 */
export async function deployNow(t, message) {
  const { branch: f } = G(t);
  const head = await headCommit(t);
  const cm = await ghJson(t, "POST", "/git/commits", { message, tree: head.tree, parents: [head.sha] });
  if (!cm.ok || !cm.json?.sha) throw new Error(`GitHub commit ${cm.status}: ${cm.text.slice(0, 250)}`);
  const up = await ghJson(t, "PATCH", `/git/refs/heads/${encodeURIComponent(f)}`, { sha: cm.json.sha, force: !1 });
  if (!up.ok) throw new Error(`GitHub ref ${f} ${up.status}: ${up.text.slice(0, 250)}`);
  return cm.json.sha;
}
