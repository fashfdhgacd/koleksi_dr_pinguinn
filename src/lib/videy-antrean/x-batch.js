/** Shared by the local extension, owner endpoint and seed-only collector. No network or storage. */
import { VIDEY_ANTREAN } from "./config.js";
import { isVideyId, videyIdFromUrl, videyWatchUrl } from "./core.js";
import { uploadRejectReason, uploadWarnReason } from "../bot/title-guard.js";
import { titleHold } from "../bot/title-hold.js";
import { isLockedMinorId, lockedMinorReason, schoolReason } from "../catalog/minor-lock.js";
import { minorContentReason } from "../catalog/minor-detector.js";
import { detectMinor } from "../catalog/minor-context.js";
import { uploadModeration } from "../catalog/moderation.js";

export const X_MAX = VIDEY_ANTREAN.checksPerRunMax;
export const X_BYTES = 1_500_000;
const WEEK = 7 * 86400_000;
const POST = /^https:\/\/x\.com\/([a-zA-Z0-9_]{1,15})\/status\/[1-9]\d{0,19}$/;
const OWN = /koleksidrpinguin|videyy\.icu|videqsss\.icu/i;
const RISK = /teen|underage|school|sekolah|bocil|remaja|pelajar|siswi|seragam|abg|(?:^|[^a-z])(?:sma|smk|smp|sd|minor|kids?|child|anak|jailbait|loli|preteen|leaks?|bocor|tersebar|disebar|hidden.cam|nonconsensual|revenge)(?:[^a-z]|$)/i;

/** @typedef {{id:string,caption:string,channel:string,at:string,post:string}} XItem */

/** @param {string} text */
function unsafe(text) {
  const t = text.normalize("NFKC").replace(/\p{Cf}/gu, "").replace(/_/g, " ");
  if (OWN.test(t) || RISK.test(t) || uploadRejectReason(t) || uploadWarnReason(t, "videy") ||
      lockedMinorReason(t) || schoolReason(t) || minorContentReason(t) || detectMinor(t).verdict !== "clear") return true;
  const mod = uploadModeration(t, { category: "videy" });
  return Boolean(mod.hide || mod.review || titleHold(t));
}

/**
 * Screen the full text before removing URLs. Persist only canonical Videy links,
 * never tracking parameters, unresolved short links, or an arbitrary external URL.
 * @param {unknown} input
 * @param {number} [now]
 * @returns {{items:XItem[], denied:string[]}}
 */
export function readXPost(input, now = Date.now()) {
  const empty = { items: [], denied: [] };
  if (!input || typeof input !== "object") return empty;
  const { post, at, caption, displayName = "" } = /** @type {Record<string,unknown>} */ (input);
  if (typeof post !== "string" || typeof at !== "string" || typeof caption !== "string" ||
      typeof displayName !== "string" || displayName.length > 200 || caption.length > 25000) return empty;
  const match = POST.exec(post);
  const stamp = Date.parse(at);
  if (!match || !Number.isFinite(stamp) || stamp > now || stamp < now - WEEK) return empty;
  const channel = "x/" + match[1];
  const ids = new Set();
  let unknown = false;
  const text = caption.replace(/https?:\/\/[^\s<>"']+/gi, (url) => {
    const id = videyIdFromUrl(url.replace(/[),.;!]+$/g, ""), VIDEY_ANTREAN.idWrapperHosts);
    if (!id) unknown = true;
    else ids.add(id);
    return " ";
  }).trim();
  if (!ids.size) return empty;
  // Do not let a clean repost launder a flagged ID within the same batch.
  if (unsafe(caption) || unsafe(channel + " " + displayName) || (text && unsafe(text))) {
    return { items: [], denied: [...ids] };
  }
  if (unknown || /\bt\.co\/|\b[\w.+-]+@[\w.-]+\.\w+|\b(?:token|password|api_key)=/i.test(text)) return empty;
  const items = [...ids].filter((id) => !isLockedMinorId(id)).map((id) => ({
    id, caption: [text, videyWatchUrl(id)].filter(Boolean).join("\n"),
    at: new Date(stamp).toISOString(), channel, post,
  }));
  return { items, denied: [] };
}

/** Reject mismatched IDs, foreign fields and spoofed channels from untrusted file uploads.
 * @param {unknown[]} rows @param {number} [now] @returns {XItem[]} */
export function screenXItems(rows, now = Date.now()) {
  /** @type {Map<string,XItem>} */
  const kept = new Map();
  const denied = new Set();
  for (const raw of rows) {
    if (!raw || typeof raw !== "object") continue;
    const { id, channel } = /** @type {Record<string,unknown>} */ (raw);
    if (typeof id !== "string" || !isVideyId(id)) continue;
    const result = readXPost(raw, now);
    for (const blocked of result.denied) denied.add(blocked.toLowerCase());
    const item = result.items.find((entry) => entry.id === id && entry.channel === channel);
    if (item && !kept.has(id.toLowerCase())) kept.set(id.toLowerCase(), item);
  }
  return [...kept].filter(([key]) => !denied.has(key)).map(([, item]) => item);
}
