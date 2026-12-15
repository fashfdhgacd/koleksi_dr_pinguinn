/**
 * Clone Link runner for /api/owner-tools (actions "clone-links" and "clone-lulu-check").
 * Owner-pasted links only. Results are one line per link: berhasil / gagal / diblokir / dilewati.
 */
import {
  CLONE_DISCOVERY_LIMIT,
  classifyCloneLink,
  cloneBlockReason,
  cloneCatalogId,
  cloneEmbedUrl,
  cloneKeys,
  cloneOnHost,
  cloneSourceKey,
  cloneWarnReason,
  fetchPageTitle,
  hostFileTitle,
  luluUrlQueue,
  luluUrlUpload,
  normalizeCloneCandidate,
  parseCloneInput,
  type CloneCandidate,
} from "@/lib/bot/clone-link";
import { cleanTitle } from "@/lib/bot/parse.js";
import type { D1DatabaseLike } from "@/lib/analytics-d1";
import { CloneArtifactError, readCloneArtifact, recentCloneArtifacts } from "@/lib/clone-link-artifact";
import {
  addCloneCandidates, addLuluPending, claimCloneSource, cloneDb, importedCloneArtifacts,
  listLuluPending, luluCounts, markSeen, releaseCloneSource, seenSources, setLuluStatus,
} from "@/lib/clone-link-store";

export type CloneRow = { link: string; host: string; status: "berhasil" | "gagal" | "diblokir" | "dilewati" | "diproses"; note: string; title?: string; id?: string };
type Upload = (text: string) => Promise<string>;

const HOST_LABEL: Record<string, string> = { vidara: "Vidara", byse: "Byse", dood: "DoodStream", lulu: "LuluStream", xvideos: "Xvideos", xhamster: "Xhamster" };

async function mapPool<T, R>(items: T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

async function catalogIdSet(): Promise<Set<string>> {
  try {
    const { loadItemsRaw } = await import("@/lib/catalog/local-cache");
    const cache = (await loadItemsRaw()) as { raw?: { id?: unknown }[]; items?: { id?: unknown }[] };
    const rows = cache.raw || cache.items || [];
    return new Set(rows.map((r) => String(r?.id || "").toLowerCase()).filter(Boolean));
  } catch {
    return new Set();
  }
}

async function queueCloneCandidates(db: D1DatabaseLike, input: unknown[], artifactId: number) {
  const items = new Map<string, CloneCandidate>();
  const known = await catalogIdSet();
  for (const value of input.slice(0, CLONE_DISCOVERY_LIMIT)) {
    const candidate = normalizeCloneCandidate(value);
    if (candidate && !known.has(candidate.catalogId) && !items.has(candidate.key)) {
      items.set(candidate.key, candidate);
    }
  }
  return addCloneCandidates(db, [...items.values()], artifactId);
}

export async function syncCloneFindings(db: D1DatabaseLike) {
  const token = String(process.env.GITHUB_TOKEN || process.env.GH_TOKEN || "").trim().replace(/^GH_TOKEN\s*=\s*/i, "");
  if (!token) throw new CloneArtifactError("Token GitHub untuk mengambil temuan belum tersedia.");
  const artifacts = await recentCloneArtifacts(token);
  const imported = await importedCloneArtifacts(db, artifacts.map((artifact) => artifact.id));
  let added = 0;
  for (const artifact of artifacts) {
    if (imported.has(artifact.id)) continue;
    const items = await readCloneArtifact(artifact, token);
    if (items) added += await queueCloneCandidates(db, items, artifact.id);
  }
  return { added, available: artifacts.length > 0 };
}

function lineFor(embed: string, title: string): string {
  const t = cleanTitle(title || "");
  return t && t !== "Video" ? embed + " " + t : embed;
}

export async function runCloneLinks(text: string, upload: Upload) {
  const { links, dropped } = parseCloneInput(text);
  if (!links.length) return { ok: false, error: "Tidak ada link." };
  const keys = cloneKeys(process.env as Record<string, string | undefined>);
  const db = await cloneDb().catch(() => null);
  if (!db) return { ok: false, error: "Riwayat clone belum bisa dibuka. Coba lagi nanti." };
  const classified = links.map((l) => classifyCloneLink(l));
  const srcKeys = classified.filter((c) => c.kind).map((c) => cloneSourceKey(c.kind, c.code));
  const seen = await seenSources(db, srcKeys);
  const known = await catalogIdSet();
  const toPublish: { row: CloneRow; line: string }[] = [];
  let luluSent = 0;

  const rows = await mapPool(classified, 5, async (c): Promise<CloneRow> => {
    const host = HOST_LABEL[c.kind] || "-";
    const base = { link: c.url, host };
    if (!c.kind) return { ...base, status: "gagal", note: "link tidak dikenal (pakai link Vidara, Byse, DoodStream, Xvideos, atau Xhamster)" };
    if (c.kind === "lulu") return { ...base, status: "gagal", note: "LuluStream harus clone manual di dashboard Lulu" };
    const src = cloneSourceKey(c.kind, c.code);
    const skip = (): CloneRow => {
      const id = seen.get(src);
      return { ...base, status: "dilewati", note: id ? "sudah tercatat di riwayat (" + id + ")" : "sudah tercatat di riwayat atau sedang diproses" };
    };
    if (seen.has(src)) return skip();

    const failedTransfer = async (result: { error: string; unconfirmed?: boolean }, title?: string): Promise<CloneRow> => {
      if (result.unconfirmed) {
        return { ...base, status: "diproses", note: result.error + " Cek akun " + host + ".", title };
      }
      await releaseCloneSource(db, src);
      return { ...base, status: "gagal", note: result.error, title };
    };

    if (c.kind === "xvideos" || c.kind === "xhamster") {
      const title = await fetchPageTitle(c.url);
      if (!title) return { ...base, status: "gagal", note: "judul halaman tidak terbaca, jadi tidak dikirim (cek link)" };
      const block = cloneBlockReason(title);
      if (block) {
        await claimCloneSource(db, src, "blocked");
        return { ...base, status: "diblokir", note: block, title };
      }
      const warn = cloneWarnReason(title);
      if (!(await claimCloneSource(db, src))) return skip();
      const up = await luluUrlUpload(c.url, keys);
      if (!up.ok) return failedTransfer(up, title);
      const recorded = await addLuluPending(db, { code: up.code, src, url: c.url, title, warn }).then(() => true, () => false);
      luluSent += 1;
      const note = recorded ? "masuk katalog otomatis setelah upload selesai" : "status gagal disimpan, cek akun LuluStream";
      return { ...base, status: "diproses", note: "dikirim ke LuluStream (lu-" + up.code + "), " + note + (warn ? " · ⚠️ " + warn : ""), title };
    }

    // Vidara / Byse / DoodStream: the owner's own copy is already on the site?
    const srcId = cloneCatalogId(c.kind, c.code);
    if (known.has(srcId.toLowerCase())) {
      await claimCloneSource(db, src, "catalog", srcId);
      return { ...base, status: "dilewati", note: "video ini sudah ada di web (" + srcId + ")" };
    }
    const pre = await hostFileTitle(c.kind, c.code, keys).catch(() => ({ title: "" }));
    const preBlock = cloneBlockReason(pre.title);
    if (preBlock) {
      await claimCloneSource(db, src, "blocked");
      return { ...base, status: "diblokir", note: preBlock, title: pre.title };
    }
    if (!(await claimCloneSource(db, src))) return skip();
    const cl = await cloneOnHost(c.kind as "vidara" | "byse" | "dood", c.code, keys);
    if (!cl.ok) return failedTransfer(cl);
    const newId = cloneCatalogId(c.kind, cl.code);
    const recorded = await markSeen(db, src, newId, "cloned").then(() => true, () => false);
    const post = await hostFileTitle(c.kind, cl.code, keys).catch(() => ({ title: "" }));
    const title = post.title || pre.title || "";
    const block = cloneBlockReason(title);
    if (block) {
      await markSeen(db, src, newId, "blocked").catch(() => undefined);
      return { ...base, status: "diblokir", note: block + " (file sudah ter-clone di akun, tapi tidak ditayangkan)", title, id: newId };
    }
    const warn = cloneWarnReason(title);
    const historyNote = recorded ? "" : " · status riwayat gagal diperbarui";
    const row: CloneRow = { ...base, status: "berhasil", note: "ter-clone jadi " + newId + (warn ? " · ⚠️ " + warn : "") + historyNote, title, id: newId };
    toPublish.push({ row, line: lineFor(cloneEmbedUrl(c.kind, cl.code), title) });
    return row;
  });

  let uploadText = "";
  if (toPublish.length) {
    try {
      uploadText = await upload(toPublish.map((p) => p.line).join("\n"));
    } catch (err) {
      uploadText = "Clone berhasil, tapi gagal masuk katalog: " + (err instanceof Error ? err.message : String(err)).slice(0, 160);
    }
  }
  const count = (s: CloneRow["status"]) => rows.filter((r) => r.status === s).length;
  const summary =
    "Berhasil " + count("berhasil") + " · Diproses Lulu " + luluSent + " · Gagal " + count("gagal") + " · Diblokir " + count("diblokir") + " · Dilewati " + count("dilewati") +
    (dropped ? " · " + dropped + " link lebih dari 50 tidak diproses" : "");
  return { ok: true, summary, rows, uploadText };
}

/** Publish finished Lulu remote uploads. One queue call + at most 20 file-info calls per run. */
export async function runLuluCheck(upload: Upload) {
  const db = await cloneDb().catch(() => null);
  if (!db) return { ok: false, error: "Database belum siap." };
  const keys = cloneKeys(process.env as Record<string, string | undefined>);
  const pending = await listLuluPending(db, 50);
  if (!pending.length) return { ok: true, text: "Tidak ada upload LuluStream yang menunggu.", counts: await luluCounts(db) };
  const queue = await luluUrlQueue(keys);
  const ready: { code: string; title: string }[] = [];
  let failed = 0;
  let waiting = 0;
  let infoCalls = 0;
  for (const p of pending) {
    const q = queue.get(p.code);
    if (q && /error/i.test(q.status)) {
      await setLuluStatus(db, p.code, "failed", "LuluStream gagal ambil video");
      failed += 1;
      continue;
    }
    if (q) {
      waiting += 1;
      continue;
    }
    if (infoCalls >= 20) {
      waiting += 1;
      continue;
    }
    infoCalls += 1;
    const info = await hostFileTitle("lulu", p.code, keys).catch(() => ({ ok: false, title: "" }));
    if (info.ok) {
      ready.push({ code: p.code, title: p.title });
    } else if (Date.now() - p.added_at > 2 * 86_400_000) {
      await setLuluStatus(db, p.code, "failed", "tidak muncul di LuluStream setelah 2 hari");
      failed += 1;
    } else waiting += 1;
  }
  let uploadText = "";
  if (ready.length) {
    uploadText = await upload(ready.map((r) => lineFor(cloneEmbedUrl("lulu", r.code), r.title)).join("\n"));
    for (const r of ready) await setLuluStatus(db, r.code, "published", "");
  }
  const text = "LuluStream: " + ready.length + " masuk katalog · " + waiting + " masih diproses · " + failed + " gagal." + (uploadText ? "\n\n" + uploadText : "");
  return { ok: true, text, counts: await luluCounts(db) };
}
