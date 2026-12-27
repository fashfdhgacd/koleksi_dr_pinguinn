/**
 * Browser side of /api/player-log for players outside src/components/video/player.tsx (today: the
 * Videy player, src/components/video/videy-player.tsx). Same rules as player.tsx's logPlayerEvent:
 * one beacon per video+event per browser session, sharing the same sessionStorage list
 * ("kdp-plog"), unsampled, sendBeacon first and a keepalive fetch as fallback. So a Videy play costs
 * exactly what a play on any other host costs: one D1 upsert per video+event per session.
 */

export type PlayerLogEvent =
  | "start2"
  | "slow2"
  | "fail2"
  | "pop_fire"
  | "pop_ok"
  | "pop_block"
  | "popc_fire"
  | "popc_ok"
  | "popc_block"
  | "pop_n1"
  | "pop_n2"
  | "pop_n3"
  | "pop_n4"
  | "pop_n5"
  | "pop_n6"
  | "pop_x1"
  | "pop_x2"
  | "pop_x3"
  | "pop_x4"
  | "pop_x5"
  | "pop_x6"
  | "pop_h1"
  | "pop_h2"
  | "pop_h3"
  | "pop_h4"
  | "pop_h5"
  | "pop_h6"
  | "pop_w1"
  | "pop_w2"
  | "pop_w3"
  | "pop_w4"
  | "pop_w5"
  | "pop_w6"
  | "pop_f1"
  | "pop_f2"
  | "tap_e"
  | "tap_r"
  | "pre_req"
  | "pre_fill"
  | "pre_done"
  | "pre_skip";
export type PlayerLogHost = "IndoAV" | "UserBokep" | "Streamtape" | "Putarin" | "Videy" | "Arsip" | "Lainnya";

const LOG_KEY = "kdp-plog";
const loggedMem = new Set<string>();

export function sendPlayerLog(id: string, host: PlayerLogHost, event: PlayerLogEvent): void {
  if (typeof window === "undefined" || !id) return;
  const tag = `${id}|${event}`;
  if (loggedMem.has(tag)) return;
  loggedMem.add(tag);
  try {
    const seen = JSON.parse(window.sessionStorage.getItem(LOG_KEY) || "[]") as string[];
    if (Array.isArray(seen)) {
      if (seen.includes(tag)) return;
      seen.push(tag);
      window.sessionStorage.setItem(LOG_KEY, JSON.stringify(seen.slice(-300)));
    }
  } catch {
    /* private mode: the in-memory set still limits this page */
  }
  const body = JSON.stringify({ id, host, event });
  try {
    if (typeof navigator.sendBeacon === "function" && navigator.sendBeacon("/api/player-log", body)) return;
  } catch {
    /* fall back to fetch */
  }
  void fetch("/api/player-log", {
    method: "POST",
    body,
    keepalive: true,
    headers: { "content-type": "text/plain;charset=UTF-8" },
  }).catch(() => undefined);
}
