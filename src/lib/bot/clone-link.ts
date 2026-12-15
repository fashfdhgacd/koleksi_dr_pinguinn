/**
 * Clone Link (/pemilik): the owner pastes links to videos HE picked; nothing here searches for links.
 *  - Vidara / Byse / DoodStream: the host's own clone API copies the file into the owner's account
 *    (no re-upload, no owner bandwidth). The new file code then goes through the normal upload flow.
 *  - Xvideos / Xhamster page: sent to LuluStream remote URL upload (async); the Lulu file code is
 *    published by the same upload flow once Lulu reports it ready (clone-lulu-check).
 *  - LuluStream links: its API refuses clone, so the owner clones those in the Lulu dashboard.
 * Keys: Worker secrets VIDARA_API_KEY, BYSE_API_KEY, DOOD_API_KEY, LULU_API_KEY. Never logged.
 */
import { DRP_ID_PREFIX, drpCodeFromUrl, drpKindOfUrl } from "../catalog/drp-hosts.js";
import { lockedMinorReason, reviewHitReason, schoolReason } from "../catalog/minor-lock.js";
import { detectMinor, schoolReviewCue } from "../catalog/minor-context.js";
import { cleanUploadTitle } from "./title-brand.js";
import { uploadRejectReason } from "./title-guard.js";

export type CloneKind = "vidara" | "byse" | "dood" | "lulu" | "xvideos" | "xhamster" | "";
export type CloneKeys = { vidara: string; byse: string; dood: string; lulu: string };
type TransferResult = { ok: true; code: string } | { ok: false; error: string; unconfirmed?: boolean };

export const CLONE_MAX_LINKS = 50;
export const CLONE_DISCOVERY_LIMIT = 250;
export const CLONE_FINDINGS_NAME = "clone-link-findings";

export type CloneCandidate = { key: string; url: string; title: string; sourceUrl: string };

/** Embed domains the catalog already uses for the owner's own accounts. */
export const CLONE_EMBED_HOST = { vidara: "vidara.to", byse: "bysejikuar.com", dood: "playmogo.com", lulu: "lplaygo.com" };

/** Extra words the owner wants hard-blocked on cloned titles (on top of the catalog's minor rules). */
const EXTRA_MINOR =
  /(?:^|[^\p{L}\p{N}])(?:teens?|teenagers?|abg|bocil|bcl|sd|smp|sma|siswi|siswa|sekolah|pelajar|schools?|schoolgirls?|underage|under\s*age|minors?|loli|lolita|child|kids?)(?=$|[^\p{L}\p{N}])/iu;
/** Non-consent / leak themes: never cloned. */
const NON_CONSENT =
  /(?:^|[^\p{L}\p{N}])(?:leak(?:ed|s)?|hidden\s*cams?|hiddencam|spy\s*cams?|spycam|voyeur|bocor(?:an)?|rekaman\s+diam[-\s]?diam|diam[-\s]?diam|ngintip|drunk|mabuk|sleeping|asleep|tidur|pingsan|forced|paksa|dipaksa|rape|perkosa|diperkosa|unconscious|candid)(?=$|[^\p{L}\p{N}])/iu;

/**
 * Hard block ("" = ok): only clear dangers. Catalog minor locks / detector "minor" verdict, explicit
 * minor or school words, explicit non-consent / leak / hidden-cam words.
 * @param {unknown} title
 * @returns {string}
 */
export function cloneBlockReason(title: unknown): string {
  const t = String(title || "").trim();
  if (!t) return "";
  const hit = (re: RegExp) => {
    const m = t.match(re);
    return m ? m[0].replace(/^[^\p{L}\p{N}]+/u, "").trim() : "";
  };
  const extra = hit(EXTRA_MINOR);
  if (extra) return "kata terlarang: " + extra;
  const nc = hit(NON_CONSENT);
  if (nc) return "tema tanpa persetujuan/bocoran: " + nc;
  const reject = uploadRejectReason(t);
  if (reject) return "kata terlarang: " + reject;
  const locked = lockedMinorReason(t);
  if (locked) return "aturan minor: " + locked.replace(/^locked:/, "");
  const det = detectMinor(t) as { verdict: string; reason: string };
  if (det && det.verdict === "minor") return "detector: " + det.reason;
  return "";
}

/**
 * Milder cue ("" = none): NOT blocked, shown as a warning so the owner decides.
 * @param {unknown} title
 * @returns {string}
 */
export function cloneWarnReason(title: unknown): string {
  const t = String(title || "").trim();
  if (!t) return "";
  const review = reviewHitReason(t);
  if (review) return "perlu dicek: " + review;
  const school = schoolReason(t.toLowerCase());
  if (school) return "perlu dicek: " + school;
  const det = detectMinor(t) as { verdict: string; reason: string };
  if (det && det.verdict === "review") return det.reason;
  const cue = schoolReviewCue(t);
  if (cue) return "perlu dicek: " + cue;
  return "";
}

const XV_RE = /^(?:[a-z0-9-]+\.)*(?:xvideos\d*\.[a-z]{2,}|xnxx\.[a-z]{2,})$/i;
const XH_RE = /^(?:[a-z0-9-]+\.)*xhamster\d*\.[a-z]{2,}$/i;

/**
 * @param {string} url
 * @returns {{ kind: "vidara" | "byse" | "dood" | "lulu" | "xvideos" | "xhamster" | "", code: string, url: string }}
 */
export function classifyCloneLink(url: string): { kind: CloneKind; code: string; url: string } {
  let u: URL;
  try {
    u = new URL(String(url || "").trim());
  } catch {
    return { kind: "", code: "", url: String(url || "") };
  }
  const host = u.hostname.toLowerCase();
  if (XV_RE.test(host) && !/xnxx/i.test(host)) {
    const ok = /^\/video[.\d]/i.test(u.pathname);
    return { kind: ok ? "xvideos" : "", code: ok ? u.pathname.split("/")[1] : "", url: u.href };
  }
  if (XH_RE.test(host)) {
    const ok = /^\/videos\/[^/]+/i.test(u.pathname);
    return { kind: ok ? "xhamster" : "", code: ok ? u.pathname.split("/")[2] : "", url: u.href };
  }
  const k = drpKindOfUrl(u.href) as string;
  if (k === "vidara" || k === "byse" || k === "dood" || k === "lulu") {
    const code = drpCodeFromUrl(u.href);
    return { kind: code ? (k as CloneKind) : "", code, url: u.href };
  }
  return { kind: "", code: "", url: u.href };
}

/** Unique http(s) links from pasted text, in order; capped at CLONE_MAX_LINKS. */
export function parseCloneInput(text: unknown) {
  const all = String(text || "").match(/https?:\/\/[^\s<>"']+/gi) || [];
  const seen = new Set<string>();
  const links: string[] = [];
  for (const raw of all) {
    const l = raw.replace(/[),.;]+$/, "");
    if (seen.has(l)) continue;
    seen.add(l);
    links.push(l);
  }
  return { links: links.slice(0, CLONE_MAX_LINKS), dropped: Math.max(0, links.length - CLONE_MAX_LINKS) };
}

/** Catalog id the owner's copy gets (vd-/by-/dd-/lu- + code). */
export function cloneCatalogId(kind: string, code: string): string {
  const p = (DRP_ID_PREFIX as Record<string, string>)[kind];
  return p && code ? p + code : "";
}

/** Embed link for the owner's own copy. */
export function cloneEmbedUrl(kind: string, code: string): string {
  const h = (CLONE_EMBED_HOST as Record<string, string>)[kind];
  return h && code ? "https://" + h + "/e/" + code : "";
}

/** Source-dedupe key (same source link never cloned twice). */
export function cloneSourceKey(kind: string, code: string): string {
  return kind + ":" + String(code || "").toLowerCase();
}

function discoveryUrl(value: unknown): URL | null {
  if (typeof value !== "string" || value.length > 2_048) return null;
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.port) return null;
    url.hash = "";
    return url;
  } catch {
    return null;
  }
}

/** Only hosts with server-side copy support go into the bot's review list. */
export function normalizeCloneCandidate(value: unknown): (CloneCandidate & { catalogId: string }) | null {
  if (!value || typeof value !== "object") return null;
  const input = value as { url?: unknown; title?: unknown; sourceUrl?: unknown };
  const url = discoveryUrl(input.url);
  const source = discoveryUrl(input.sourceUrl);
  if (!url || source?.protocol !== "https:") return null;
  const { kind, code } = classifyCloneLink(url.href);
  if (kind !== "vidara" && kind !== "byse" && kind !== "dood") return null;
  const title = typeof input.title === "string" ? input.title.slice(0, 2_000).normalize("NFKC") : "";
  if (cloneBlockReason(title)) return null;
  url.protocol = "https:";
  url.search = "";
  return {
    key: cloneSourceKey(kind, code),
    url: url.href,
    title: cleanUploadTitle(title.replace(/https?:\/\/[^\s<>"']+/gi, " ")).slice(0, 100).trim(),
    sourceUrl: source.href,
    catalogId: cloneCatalogId(kind, code).toLowerCase(),
  };
}

/** Host clone error -> short Indonesian reason. */
export function cloneErrorText(msg: unknown, status?: number): string {
  const m = String(msg || "").toLowerCase();
  if (/clon/.test(m) && /(disabl|not allow|forbid|denied by)/.test(m)) return "clone dinonaktifkan oleh pengupload";
  if (/no file|not found|access denied|encoding not completed/.test(m)) return "file tidak ada / tidak bisa di-clone (mungkin dinonaktifkan pengupload atau belum selesai encode)";
  if (/key|auth|login/.test(m) && /(invalid|wrong|bad)/.test(m)) return "API key host salah";
  if (!m) return "gagal (HTTP " + (status || "?") + ")";
  return "gagal: " + String(msg).slice(0, 120);
}

/** Title from an Xvideos / Xhamster page (og:title, else <title>), site suffix removed. */
export function pageTitleFromHtml(html: unknown): string {
  const s = String(html || "");
  const og = s.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) || s.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i);
  const tt = s.match(/<title[^>]*>([^<]+)<\/title>/i);
  let t = (og && og[1]) || (tt && tt[1]) || "";
  t = t
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s*[-|]\s*(?:XVIDEOS\.COM|xHamster(?:\.com)?|XNXX\.COM)\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
  return t;
}

async function getJson(url: string, timeoutMs = 25000): Promise<{ status: number; json: any }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { redirect: "follow", signal: ctrl.signal, headers: { "user-agent": "koleksidrpinguin-clone/1" } });
    return { status: r.status, json: await r.json().catch(() => null) };
  } catch {
    return { status: 0, json: null };
  } finally {
    clearTimeout(timer);
  }
}

/** Title of a file in the owner's account (or a public one when the host allows it). "" if unknown. */
export async function hostFileTitle(kind: string, code: string, keys: CloneKeys): Promise<{ title: string; ok: boolean; canplay?: boolean }> {
  const c = encodeURIComponent(code);
  let res: Awaited<ReturnType<typeof getJson>>;
  if (kind === "vidara" && keys.vidara) res = await getJson("https://api.vidara.so/v1/video/info?api_key=" + encodeURIComponent(keys.vidara) + "&filecode=" + c, 12000);
  else if (kind === "byse" && keys.byse) res = await getJson("https://api.byse.sx/file/info?key=" + encodeURIComponent(keys.byse) + "&file_code=" + c, 12000);
  else if (kind === "dood" && keys.dood) res = await getJson("https://doodapi.com/api/file/info?key=" + encodeURIComponent(keys.dood) + "&file_code=" + c, 12000);
  else if (kind === "lulu" && keys.lulu) res = await getJson("https://api.lulustream.com/api/file/info?key=" + encodeURIComponent(keys.lulu) + "&file_code=" + c, 12000);
  else return { title: "", ok: false };
  const row = Array.isArray(res.json?.result) ? res.json.result[0] : null;
  if (!row || (row.status && Number(row.status) !== 200 && row.status !== "active")) return { title: "", ok: false };
  const title = String(row.video_title || row.file_title || row.title || "").trim();
  return { title, ok: Boolean(row.file_code || row.filecode), canplay: row.canplay === undefined ? true : Number(row.canplay) === 1 };
}

function transferUnconfirmed(httpStatus: number, apiStatus: unknown): boolean {
  const status = Number(apiStatus);
  return httpStatus === 0 || httpStatus >= 500
    || (httpStatus >= 200 && httpStatus < 300 && (!status || status < 400));
}

function cloneTransferFailure(response: { status: number; json: any }): TransferResult {
  if (transferUnconfirmed(response.status, response.json?.status)) {
    return { ok: false, error: "Hasil clone belum dikonfirmasi oleh host.", unconfirmed: true };
  }
  return { ok: false, error: cloneErrorText(response.json?.msg, response.status) };
}

/**
 * One clone call. Returns { ok, code } (new file code in the owner's account) or { ok:false, error }.
 * @param {"vidara" | "byse" | "dood"} kind
 */
export async function cloneOnHost(kind: "vidara" | "byse" | "dood", code: string, keys: CloneKeys): Promise<TransferResult> {
  const c = encodeURIComponent(code);
  if (kind === "vidara") {
    if (!keys.vidara) return { ok: false, error: "API key Vidara belum dipasang" };
    const r = await getJson("https://api.vidara.so/v1/video/clone?api_key=" + encodeURIComponent(keys.vidara) + "&filecode=" + c);
    const nc = r.json?.result?.filecode;
    if (r.status === 200 && Number(r.json?.status) === 200 && nc) return { ok: true, code: String(nc) };
    return cloneTransferFailure(r);
  }
  if (kind === "byse") {
    if (!keys.byse) return { ok: false, error: "API key Byse belum dipasang" };
    const r = await getJson("https://api.byse.sx/file/clone?key=" + encodeURIComponent(keys.byse) + "&file_code=" + c);
    const nc = r.json?.result?.file_code || r.json?.result?.filecode;
    if (Number(r.json?.status) === 200 && nc) return { ok: true, code: String(nc) };
    return cloneTransferFailure(r);
  }
  if (kind === "dood") {
    if (!keys.dood) return { ok: false, error: "API key DoodStream belum dipasang" };
    const r = await getJson("https://doodapi.com/api/file/clone?key=" + encodeURIComponent(keys.dood) + "&file_code=" + c);
    const nc = r.json?.result?.filecode;
    if (Number(r.json?.status) === 200 && nc) return { ok: true, code: String(nc) };
    return cloneTransferFailure(r);
  }
  return { ok: false, error: "host tidak didukung" };
}

/** Page title of an Xvideos / Xhamster video ("" when the page can't be read). */
export async function fetchPageTitle(url: string): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const r = await fetch(url, {
      redirect: "follow",
      signal: ctrl.signal,
      headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36", "accept-language": "en-US,en;q=0.8" },
    });
    if (!r.ok) return "";
    return pageTitleFromHtml((await r.text()).slice(0, 300000));
  } catch {
    return "";
  } finally {
    clearTimeout(timer);
  }
}

/** LuluStream remote URL upload. Returns { ok, code } (future file code) or { ok:false, error }. */
export async function luluUrlUpload(url: string, keys: CloneKeys): Promise<TransferResult> {
  if (!keys.lulu) return { ok: false, error: "API key LuluStream belum dipasang" };
  const r = await getJson("https://api.lulustream.com/api/upload/url?key=" + encodeURIComponent(keys.lulu) + "&file_adult=1&url=" + encodeURIComponent(url));
  const nc = r.json?.result?.filecode;
  if (Number(r.json?.status) === 200 && nc) return { ok: true, code: String(nc) };
  if (/already in upload queue/i.test(String(r.json?.msg || ""))) {
    return { ok: false, error: "Link sudah ada di antrean upload LuluStream.", unconfirmed: true };
  }
  if (transferUnconfirmed(r.status, r.json?.status)) {
    return { ok: false, error: "Hasil upload belum dikonfirmasi oleh LuluStream.", unconfirmed: true };
  }
  return { ok: false, error: "LuluStream " + cloneErrorText(r.json?.msg, r.status) };
}

/** Lulu remote-upload queue: Map file_code -> { status, progress }. */
export async function luluUrlQueue(keys: CloneKeys): Promise<Map<string, { status: string; progress: number }>> {
  const out = new Map<string, { status: string; progress: number }>();
  if (!keys.lulu) return out;
  const r = await getJson("https://api.lulustream.com/api/file/url_uploads?key=" + encodeURIComponent(keys.lulu), 15000);
  for (const row of Array.isArray(r.json?.result) ? r.json.result : []) {
    const code = String(row?.file_code || "");
    if (code) out.set(code, { status: String(row.status || ""), progress: Number(row.progress) || 0 });
  }
  return out;
}

export function cloneKeys(env: Record<string, string | undefined>): CloneKeys {
  const g = (k: string) => String(env?.[k] || "").trim();
  return { vidara: g("VIDARA_API_KEY"), byse: g("BYSE_API_KEY"), dood: g("DOOD_API_KEY"), lulu: g("LULU_API_KEY") };
}
