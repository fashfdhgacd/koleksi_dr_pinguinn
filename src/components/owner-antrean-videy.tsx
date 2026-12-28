"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fmt, ownerToast, wibDateTime } from "@/components/owner-dashboard-shared";
import { APPROVE_CHUNK, REVIEW_SIZES } from "@/lib/videy-antrean/decide.js";
import { X_BYTES, X_MAX } from "@/lib/videy-antrean/x-batch.js";

/**
 * /pemilik tab "Antrean Videy": links the collector bot found on public Telegram channels.
 * Separate from Kiriman penonton, held uploads and normal uploads. Nothing here is public until
 * approved. Videy has no poster image, so each card previews the video file itself straight from
 * cdn.videy.co (a frame at 2s, loaded only when the card is on screen, never through our Worker).
 * A preview that decodes is proof the file is alive. A 30s timeout is unverified (not Mati).
 * Only a real media error may mark the file Mati, never a Worker-only check.
 */

type QueueFilter = "all" | "unedited" | "edited";
type ReviewMode = "fokus" | "grid";
type PlaybackSpeed = 1 | 1.5 | 2;

type Item = {
  id: string;
  num?: number;
  title: string;
  titleEdited?: boolean;
  caption: string;
  hasCaption?: boolean;
  channel: string;
  post: number;
  at: number;
  category: string;
  flagged: boolean;
  gay?: boolean;
  reason: string;
  file: string;
};

type ListData = {
  ok: boolean;
  pending: number;
  flagged: number;
  edited?: number;
  unedited?: number;
  filter?: QueueFilter;
  filteredTotal?: number;
  today: number;
  approvedToday: number;
  dailyCap: number;
  dailyCapMax: number;
  batchSize: number;
  batch: number;
  batches: number;
  items: Item[];
  channels: { name: string; lastRun: number | null; lastOk: number | null; error: string | null; added: number }[];
};

type Mark = "mati" | "gagal";

type UndoState = {
  token: number;
  kind: "reject" | "approve";
  message: string;
  snapshot?: {
    item: Item;
    title: string;
    index: number;
    wasEdited: boolean;
  };
};

/**
 * Title drafts typed by the owner, kept in this browser's localStorage per Videy id, so a refresh
 * right after typing never loses them. Each draft is also saved to D1 (action "save-title");
 * synced = D1 confirmed that exact text. Drafts are removed once the item is approved/rejected.
 */
const TITLE_DRAFT_PREFIX = "kdp:antrean-videy:title:";
const MODE_STORAGE_KEY = "kdp:antrean-videy:mode";
const SPEED_STORAGE_KEY = "kdp:antrean-videy:speed";
const MUTED_STORAGE_KEY = "kdp:antrean-videy:muted";
const JUMP_POINTS = [15, 35, 60, 85] as const;
const SPEEDS: PlaybackSpeed[] = [1, 1.5, 2];

type TitleDraft = { t: string; synced: boolean };
function readTitleDraft(id: string): TitleDraft | null {
  try {
    const raw = window.localStorage.getItem(TITLE_DRAFT_PREFIX + id);
    if (!raw) return null;
    const v = JSON.parse(raw) as { t?: unknown; synced?: unknown };
    return typeof v?.t === "string" ? { t: v.t, synced: Boolean(v.synced) } : null;
  } catch {
    return null;
  }
}
function writeTitleDraft(id: string, t: string, synced: boolean) {
  try {
    window.localStorage.setItem(TITLE_DRAFT_PREFIX + id, JSON.stringify({ t, synced: synced ? 1 : 0 }));
  } catch {
    /* storage blocked: D1 save still runs */
  }
}
function clearTitleDraft(id: string) {
  try {
    window.localStorage.removeItem(TITLE_DRAFT_PREFIX + id);
  } catch {
    /* ignore */
  }
}

const focusRing = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2dd4bf]";
const CATEGORY_NAME: Record<string, string> = { videy: "Videy", jilbab: "Jilbab", ojol: "Ojol", hotel: "Hotel", selingkuh: "Selingkuh" };

const WEB_SOURCE: Record<string, string> = { bsky: "Bluesky", reddit: "Reddit", lemmy: "Lemmy", nostr: "Nostr", masto: "Mastodon" };
/** Plain label for where a link came from: t.me/<channel> for Telegram, "Bluesky · handle" for the others. */
function sourceLabel(channel: string): string {
  const [head, ...rest] = String(channel || "").split("/");
  const name = WEB_SOURCE[head];
  if (!name && (head === "seed" || head === "x" || head === "tumblr")) return rest.length ? `Seed · ${rest.join("/")}` : "Seed (X/Tumblr)";
  if (!name) return channel ? `t.me/${channel}` : "";
  return rest.length ? `${name} · ${rest.join("/")}` : name;
}
function isWebSource(channel: string): boolean {
  return Boolean(WEB_SOURCE[String(channel || "").split("/")[0]]);
}

/** Hard cap so a dropped connection can never leave a button stuck on "Menerbitkan…" forever. */
const CALL_TIMEOUT_MS = 25_000;

async function call<T>(secret: string, body: Record<string, unknown>, timeoutMs = CALL_TIMEOUT_MS): Promise<(T & { _status?: number }) | null> {
  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    const res = await fetch("/api/antrean-videy", {
      method: "POST",
      headers: { "content-type": "application/json", "x-online-key": secret },
      body: JSON.stringify(body),
      cache: "no-store",
      signal: ctrl?.signal,
    });
    const data = (await res.json().catch(() => null)) as (T & { _status?: number }) | null;
    if (data && typeof data === "object") return { ...data, _status: res.status };
    return { _status: res.status } as T & { _status?: number };
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function ago(ms: number): string {
  if (!ms) return "";
  const min = Math.max(0, Math.round((Date.now() - ms) / 60000));
  if (min < 60) return `${min} menit lalu`;
  const h = Math.round(min / 60);
  if (h < 48) return `${h} jam lalu`;
  return `${Math.round(h / 24)} hari lalu`;
}

function Check({ on, onClick, label, disabled }: { on: boolean; onClick: () => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={`grid size-6 shrink-0 place-items-center rounded-md border transition disabled:opacity-40 ${focusRing} ${
        on ? "border-[#2dd4bf] bg-[#2dd4bf]" : "border-white/25 bg-black/50"
      }`}
    >
      {on ? (
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
          <path d="M2.2 6.2 4.8 8.8 9.8 3.4" stroke="#09090b" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      ) : null}
    </button>
  );
}

/** Frame preview from the videy file itself (no proxy). Mounts only when near the screen. */
function VideyFrame({
  file,
  onReady,
  className,
  compact,
}: {
  file: string;
  onReady?: (ok: boolean, how: "decode" | "error" | "timeout") => void;
  className?: string;
  compact?: boolean;
}) {
  const box = useRef<HTMLDivElement | null>(null);
  const [near, setNear] = useState(false);
  const [state, setState] = useState<"wait" | "ok" | "fail">("wait");
  const ready = useRef(onReady);
  ready.current = onReady;

  useEffect(() => {
    const el = box.current;
    if (!el || near) return;
    if (typeof IntersectionObserver === "undefined") {
      setNear(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNear(true);
          io.disconnect();
        }
      },
      { rootMargin: "300px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [near]);

  useEffect(() => {
    if (!near || state !== "wait") return;
    // No frame after 30s: show gray, but a timeout alone is not enough to mark Mati.
    const t = window.setTimeout(() => {
      setState("fail");
      ready.current?.(false, "timeout");
    }, 30_000);
    return () => window.clearTimeout(t);
  }, [near, state]);

  return (
    <div ref={box} className={className || "absolute inset-0 bg-[#1f2023]"}>
      {near && state !== "fail" ? (
        <video
          src={`${file}#t=2`}
          preload="metadata"
          muted
          playsInline
          disablePictureInPicture
          tabIndex={-1}
          aria-hidden="true"
          onLoadedData={() => {
            setState("ok");
            ready.current?.(true, "decode");
          }}
          onError={() => {
            setState("fail");
            ready.current?.(false, "error");
          }}
          className={`pointer-events-none absolute inset-0 size-full object-cover transition-opacity ${state === "ok" ? "opacity-100" : "opacity-0"}`}
        />
      ) : null}
      {state === "fail" && !compact ? (
        <span className="absolute inset-x-0 bottom-2 text-center text-[11px] text-zinc-500">Pratinjau tidak ada</span>
      ) : null}
    </div>
  );
}

const btn =
  "inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 py-2 text-[13px] text-zinc-200 hover:border-[#2dd4bf]/40 hover:bg-white/[0.06] disabled:opacity-50";
function toggleCls(active: boolean): string {
  const base = "shrink-0 whitespace-nowrap rounded-full border px-2.5 py-1 text-[13px]";
  return active
    ? `${base} border-[#2dd4bf] bg-[#2dd4bf] font-medium text-zinc-950`
    : `${base} border-white/[0.12] bg-transparent text-zinc-400 hover:text-zinc-200`;
}
function timeWib(ms: number): string {
  if (!ms) return "";
  try {
    return new Date(ms).toLocaleString("id-ID", {
      timeZone: "Asia/Jakarta",
      hour: "2-digit",
      minute: "2-digit",
      day: "numeric",
      month: "short",
    });
  } catch {
    return "";
  }
}

type HistoryStatus = "approved" | "rejected" | "dead";
type HistoryItem = {
  id: string;
  title: string;
  channel: string;
  post: number;
  status: HistoryStatus;
  reason: string;
  at: number;
  file: string;
  watch: string;
  pending?: boolean;
};
type HistoryCounts = Record<HistoryStatus, { total: number; today: number }>;
const HISTORY_FILTERS: { id: HistoryStatus; label: string }[] = [
  { id: "approved", label: "Disetujui" },
  { id: "rejected", label: "Ditolak" },
  { id: "dead", label: "Mati" },
];

function HistoryBadge({ status }: { status: HistoryStatus }) {
  if (status === "rejected") {
    return (
      <span className="inline-flex items-center rounded-full bg-amber-400/10 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-amber-100 ring-1 ring-amber-300/30">
        Ditolak
      </span>
    );
  }
  if (status === "dead") {
    return (
      <span className="inline-flex items-center rounded-full bg-red-500/15 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-red-200 ring-1 ring-red-400/40">
        Mati
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full bg-[#2dd4bf]/10 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-[#5eead4] ring-1 ring-[#2dd4bf]/30">
      Disetujui
    </span>
  );
}

function HistoryPanel({ secret }: { secret: string }) {
  const [status, setStatus] = useState<HistoryStatus>("approved");
  const [items, setItems] = useState<HistoryItem[]>([]);
  const [counts, setCounts] = useState<HistoryCounts>({ approved: { total: 0, today: 0 }, rejected: { total: 0, today: 0 }, dead: { total: 0, today: 0 } });
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(
    async (st: HistoryStatus, offset: number, append: boolean) => {
      setBusy(append ? "more" : "load");
      setError("");
      const d = await call<{
        ok?: boolean;
        pageSize?: number;
        counts?: HistoryCounts;
        items?: HistoryItem[];
      }>(secret, { action: "history", status: st, offset });
      setBusy("");
      if (!d?.ok) {
        setError("Gagal memuat riwayat.");
        return;
      }
      setCounts(d.counts || { approved: { total: 0, today: 0 }, rejected: { total: 0, today: 0 }, dead: { total: 0, today: 0 } });
      setItems((cur) => (append ? [...cur, ...(d.items || [])] : d.items || []));
      setLoaded(true);
    },
    [secret],
  );

  useEffect(() => {
    setNote("");
    void load(status, 0, false);
  }, [status, load]);

  const reported = useRef(new Set<string>());
  async function reportAlive(id: string) {
    if (reported.current.has(id)) return;
    reported.current.add(id);
    const d = await call<{ ok?: boolean; status?: string }>(secret, { action: "frame", id, ok: true, how: "decode" });
    if (d?.status !== "restored") return;
    setItems((cur) => cur.filter((it) => it.id !== id));
    setCounts((c) => ({
      ...c,
      dead: { ...c.dead, total: Math.max(0, c.dead.total - 1) },
    }));
    setNote("Video masih hidup dan dikembalikan ke Antrean.");
  }

  async function restore(item: HistoryItem) {
    setBusy(item.id);
    setError("");
    setNote("");
    const d = await call<{ ok?: boolean; results?: { id: string; status: string; hint?: string }[] }>(secret, {
      action: "restore",
      ids: [item.id],
    });
    setBusy("");
    if (!d?.ok) {
      setError("Gagal mengembalikan video.");
      return;
    }
    const r = d.results?.find((x) => x.id.toLowerCase() === item.id.toLowerCase());
    setItems((cur) => cur.filter((it) => it.id !== item.id));
    setCounts((c) => ({
      ...c,
      [item.status]: { ...c[item.status], total: Math.max(0, c[item.status].total - 1) },
    }));
    setNote(r?.hint === "unverified" ? "Dikembalikan ke Antrean (belum bisa dipastikan dari server)." : "Dikembalikan ke Antrean.");
  }

  const total = counts[status]?.total || 0;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-1.5 px-1">
        {HISTORY_FILTERS.map((f) => (
          <button key={f.id} type="button" className={toggleCls(status === f.id)} onClick={() => setStatus(f.id)}>
            {f.label} {fmt(counts[f.id]?.total || 0)}
            {counts[f.id]?.today ? ` (hari ini +${fmt(counts[f.id].today)})` : ""}
          </button>
        ))}
        <button
          type="button"
          className={`${btn} ml-auto px-2.5 py-1 text-[12px]`}
          disabled={busy !== ""}
          onClick={() => void load(status, 0, false)}
        >
          Muat ulang
        </button>
      </div>
      {error ? <p className="px-1 text-[13px] text-red-400">{error}</p> : null}
      {note ? <p role="status" className="px-1 text-[13px] text-zinc-400">{note}</p> : null}
      {busy === "load" && !loaded ? <p className="px-1 text-[13px] text-zinc-500">Memuat riwayat…</p> : null}
      {loaded && !items.length && busy !== "load" ? <p className="px-1 text-[13px] text-zinc-500">Belum ada riwayat di sini.</p> : null}
      {items.length ? (
        <ul className="flex flex-col gap-2">
          {items.map((r) => (
            <li key={r.id} className="rounded-xl border border-white/[0.07] bg-[#101214] p-3">
              <div className="flex items-start gap-3">
                <div className="relative h-14 w-24 shrink-0 overflow-hidden rounded-lg bg-[#1c1d22]">
                  <VideyFrame
                    file={r.file}
                    compact
                    onReady={r.status === "dead" ? (ok) => { if (ok) void reportAlive(r.id); } : undefined}
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <HistoryBadge status={r.status} />
                    {r.watch ? (
                      <a
                        href={r.watch}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-w-0 flex-1 truncate text-[13px] font-medium text-zinc-100 hover:text-[#5eead4]"
                      >
                        {r.title}
                      </a>
                    ) : (
                      <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-zinc-100">{r.title}</span>
                    )}
                    {r.pending ? (
                      <span className="shrink-0 rounded-full border border-white/10 px-2 py-0.5 text-[11px] text-zinc-400">
                        Menunggu tayang
                      </span>
                    ) : null}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-zinc-500">
                    <span className="font-mono">{r.id}</span>
                    <span>
                      {r.channel ? sourceLabel(r.channel) : "—"}
                      {r.at ? ` · ${timeWib(r.at)}` : ""}
                    </span>
                  </div>
                </div>
              </div>
              {r.status === "rejected" || r.status === "dead" ? (
                <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:pl-[6.75rem]">
                  <button type="button" className={btn} disabled={busy !== ""} onClick={() => void restore(r)}>
                    {busy === r.id ? "Memeriksa…" : r.status === "dead" ? "Kembalikan ke antrean" : "Batalkan"}
                  </button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {items.length > 0 && items.length < total ? (
        <button type="button" className={`${btn} mt-2 w-full py-2`} disabled={busy !== ""} onClick={() => void load(status, items.length, true)}>
          {busy === "more" ? "Memuat…" : `Muat lagi (${fmt(items.length)} dari ${fmt(total)})`}
        </button>
      ) : null}
    </div>
  );
}

export function OwnerAntreanVidey({ secret }: { secret: string }) {
  const [data, setData] = useState<ListData | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [batch, setBatch] = useState(1);
  const batchRef = useRef(1);
  const [filter, setFilter] = useState<QueueFilter>("unedited");
  const filterRef = useRef<QueueFilter>("unedited");
  const [mode, setMode] = useState<ReviewMode>("fokus");
  const [focusIndex, setFocusIndex] = useState(0);
  const [sessionDone, setSessionDone] = useState(0);
  const [speed, setSpeed] = useState<PlaybackSpeed>(1);
  const [videoMuted, setVideoMuted] = useState(false);
  const [lastJump, setLastJump] = useState<number | null>(null);
  const [progress, setProgress] = useState(0);
  const [progressTotal, setProgressTotal] = useState(0);
  const pageSize = useRef<number | undefined>(undefined);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [marks, setMarks] = useState<Record<string, Mark>>({});
  const [itemReasons, setItemReasons] = useState<Record<string, string>>({});
  const [playing, setPlaying] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const xFile = useRef<HTMLInputElement>(null);
  const [xLink, setXLink] = useState("");
  const [capDraft, setCapDraft] = useState("");
  const [view, setView] = useState<"antrean" | "riwayat">("antrean");
  const [undoToast, setUndoToast] = useState<UndoState | null>(null);

  const aliveIds = useRef<Set<string>>(new Set());
  const frameSent = useRef<Set<string>>(new Set());
  const titlesRef = useRef<Record<string, string>>({});
  const serverTitles = useRef<Record<string, string>>({});
  const initialTitles = useRef<Record<string, string>>({});
  const saveTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const savedFlash = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  // One in-flight save-title request per video id; newer text typed meanwhile is sent once after it finishes.
  const inflightSave = useRef<Record<string, { title: string; promise: Promise<boolean> }>>({});
  const resaveAfter = useRef<Record<string, boolean>>({});
  // Which ids are already counted as Sudah Diedit (a ref, so optimistic count updates are exact).
  const editedFlag = useRef<Record<string, boolean>>({});
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const focusVideoRef = useRef<HTMLVideoElement | null>(null);
  const focusTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [titleSave, setTitleSave] = useState<Record<string, "saving" | "saved" | "local" | "error">>({});

  // Restore saved review preferences from localStorage after mount (SSR-safe).
  useEffect(() => {
    try {
      const m = window.localStorage.getItem(MODE_STORAGE_KEY);
      if (m === "grid" || m === "fokus") setMode(m);
      const sp = Number(window.localStorage.getItem(SPEED_STORAGE_KEY));
      if (sp === 1 || sp === 1.5 || sp === 2) setSpeed(sp);
      const mt = window.localStorage.getItem(MUTED_STORAGE_KEY);
      if (mt === "1") setVideoMuted(true);
    } catch {
      /* ignore */
    }
  }, []);

  function switchMode(next: ReviewMode) {
    setMode(next);
    try {
      window.localStorage.setItem(MODE_STORAGE_KEY, next);
    } catch {
      /* ignore */
    }
  }

  function changeSpeed(next: PlaybackSpeed) {
    setSpeed(next);
    if (focusVideoRef.current) focusVideoRef.current.playbackRate = next;
    try {
      window.localStorage.setItem(SPEED_STORAGE_KEY, String(next));
    } catch {
      /* ignore */
    }
  }

  function toggleMute() {
    setVideoMuted((cur) => {
      const next = !cur;
      if (focusVideoRef.current) focusVideoRef.current.muted = next;
      try {
        window.localStorage.setItem(MUTED_STORAGE_KEY, next ? "1" : "0");
      } catch {
        /* ignore */
      }
      return next;
    });
  }

  const showUndoToast = useCallback((next: Omit<UndoState, "token">) => {
    if (undoTimer.current) clearTimeout(undoTimer.current);
    const token = Date.now();
    setUndoToast({ ...next, token });
    undoTimer.current = setTimeout(() => {
      setUndoToast((cur) => (cur?.token === token ? null : cur));
    }, 5000);
  }, []);

  useEffect(() => {
    return () => {
      if (undoTimer.current) clearTimeout(undoTimer.current);
    };
  }, []);

  const onFrame = useCallback(
    (id: string, ok: boolean, how: "decode" | "error" | "timeout") => {
      if (ok) {
        aliveIds.current.add(id);
        if (frameSent.current.has(`ok:${id}`)) return;
        frameSent.current.add(`ok:${id}`);
        void call(secret, { action: "frame", id, ok: true, how: "decode" });
        return;
      }
      if (how !== "error") return;
      if (frameSent.current.has(`err:${id}`)) return;
      frameSent.current.add(`err:${id}`);
      void call<{ ok?: boolean; status?: string }>(secret, { action: "frame", id, ok: false, how: "error" }).then((r) => {
        if (r?.status !== "mati") return;
        setMarks((m) => ({ ...m, [id]: "mati" }));
        setSel((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      });
    },
    [secret],
  );

  // Only the newest load() may apply its response (rapid tab switches can't be overwritten by an older reply).
  const loadSeq = useRef(0);
  const loadedFilter = useRef<QueueFilter | null>(null);

  const load = useCallback(
    async (b: number, batchSize = pageSize.current, nextFilter: QueueFilter = filterRef.current) => {
      const seq = ++loadSeq.current;
      setError("");
      setBusy("list");
      if (loadedFilter.current !== nextFilter) {
        // Switching tab: drop the previous tab's rows so a stale list/empty state is never shown.
        setItems([]);
        setSel(new Set());
      }
      filterRef.current = nextFilter;
      setFilter(nextFilter);
      let d: (ListData & { _status?: number }) | null = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        if (attempt) await sleep(400);
        d = await call<ListData>(secret, { action: "list", batch: b, batchSize, filter: nextFilter }, 15_000);
        if (d?.ok) break;
        // Retry once only for transient failures (network drop, timeout, 5xx, non-JSON edge error).
        const transient = !d || !d._status || d._status >= 500 || d._status === 429;
        if (!transient) break;
      }
      if (seq !== loadSeq.current) return;
      setBusy("");
      if (!d?.ok) {
        const why = d?._status ? ` (HTTP ${d._status})` : "";
        setError(`Gagal memuat antrean${why}. Coba muat ulang.`);
        return;
      }
      loadedFilter.current = nextFilter;
      setData(d);
      setItems(d.items);
      setFocusIndex(0);
      setLastJump(null);
      pageSize.current = d.batchSize;
      setBatch(d.batch);
      batchRef.current = d.batch;
      setCapDraft(String(d.dailyCap));
      serverTitles.current = Object.fromEntries(d.items.map((i) => [i.id, i.title]));
      for (const i of d.items) editedFlag.current[i.id] = Boolean(i.titleEdited);
      initialTitles.current = Object.fromEntries(d.items.map((i) => [i.id, i.title]));
      const merged: Record<string, string> = {};
      const resend: string[] = [];
      for (const i of d.items) {
        const draft = readTitleDraft(i.id);
        if (draft && !draft.synced && draft.t.trim()) {
          // Typed here but D1 never confirmed it (refresh right after typing, or save failed): keep it and save again.
          merged[i.id] = draft.t;
          if (draft.t.trim() !== i.title) resend.push(i.id);
          else writeTitleDraft(i.id, draft.t, true);
        } else {
          // No draft, or a draft D1 already confirmed: the server copy wins (it may be edited on another device).
          merged[i.id] = i.title;
          if (draft && draft.t !== i.title) clearTitleDraft(i.id);
        }
      }
      titlesRef.current = merged;
      setTitles(merged);
      setTitleSave({});
      resend.forEach((id) => void saveTitleRef.current(id));
      // Contextual Grid selection starts empty so the bulk bar stays hidden until items are chosen.
      setSel(new Set());
      setMarks({});
      setItemReasons({});
      aliveIds.current = new Set();
      frameSent.current = new Set();
      setPlaying("");
    },
    [secret],
  );

  useEffect(() => {
    if (secret) void load(1);
  }, [secret, load]);

  const saveTitleRef = useRef<(id: string, force?: boolean) => Promise<boolean>>(async () => false);
  // Mark a video as "Sudah Diedit" right away (before D1 answers) so tab counts never lag behind the list.
  const markEditedNow = useCallback((id: string, title: string) => {
    const first = editedFlag.current[id] !== true;
    editedFlag.current[id] = true;
    setItems((cur) => cur.map((it) => (it.id === id ? { ...it, title: title || it.title, titleEdited: true } : it)));
    if (first) {
      setData((prev) =>
        prev
          ? {
              ...prev,
              edited: (prev.edited ?? 0) + 1,
              unedited: Math.max(0, (prev.unedited ?? prev.pending) - 1),
            }
          : prev,
      );
    }
  }, []);

  const saveTitle = useCallback(
    async (id: string, force = false): Promise<boolean> => {
      const timer = saveTimers.current[id];
      if (timer) clearTimeout(timer);
      delete saveTimers.current[id];
      const typed = titlesRef.current[id] ?? "";
      const title = typed.trim();
      if (!title) return false;
      const running = inflightSave.current[id];
      if (running) {
        // Same text already on its way: share that request instead of sending a duplicate.
        if (running.title === title) return running.promise;
        // Different (newer) text: send it once, after the current request finishes.
        resaveAfter.current[id] = true;
        await running.promise;
        if (!resaveAfter.current[id]) return true;
        delete resaveAfter.current[id];
        return saveTitleRef.current(id, force);
      }
      const alreadySynced =
        !force &&
        title === (serverTitles.current[id] ?? "").trim() &&
        readTitleDraft(id)?.synced !== false;
      if (alreadySynced) {
        writeTitleDraft(id, typed, true);
        return true;
      }
      setTitleSave((m) => ({ ...m, [id]: "saving" }));
      const promise = (async (): Promise<boolean> => {
        const d = await call<{ ok?: boolean; title?: string; titleEdited?: boolean; flagged?: boolean; reason?: string; error?: string }>(secret, {
          action: "save-title",
          id,
          title,
        });
        if (d?.ok && typeof d.title === "string") {
          serverTitles.current[id] = d.title;
          const current = titlesRef.current[id] ?? "";
          // Only mark synced if nothing newer was typed while the request was running.
          if (current.trim() === title) {
            writeTitleDraft(id, d.title, true);
            if (current !== d.title) {
              titlesRef.current = { ...titlesRef.current, [id]: d.title };
              setTitles((t) => ({ ...t, [id]: d.title as string }));
            }
          }
          // Counts were already moved optimistically; only adjust if this id was not counted yet.
          if (editedFlag.current[id] !== true) {
            editedFlag.current[id] = true;
            setData((prev) =>
              prev ? { ...prev, edited: (prev.edited ?? 0) + 1, unedited: Math.max(0, (prev.unedited ?? prev.pending) - 1) } : prev,
            );
          }
          setItems((cur) =>
            cur.map((it) => {
              if (it.id !== id) return it;
              return {
                ...it,
                title: current.trim() === title ? (d.title as string) : it.title,
                titleEdited: true,
                flagged: d.flagged ? true : it.flagged,
                reason: d.flagged && !it.flagged ? d.reason || it.reason : it.reason,
              };
            }),
          );
          setTitleSave((m) => ({ ...m, [id]: "saved" }));
          if (savedFlash.current[id]) clearTimeout(savedFlash.current[id]);
          savedFlash.current[id] = setTimeout(() => {
            setTitleSave((m) => {
              if (m[id] !== "saved") return m;
              const next = { ...m };
              delete next[id];
              return next;
            });
          }, 2000);
          return true;
        }
        // Item already approved/rejected elsewhere: drop the stale draft.
        if (d?.error === "not_in_queue") clearTitleDraft(id);
        // Otherwise the draft stays unsynced in localStorage and is retried on the next load.
        setTitleSave((m) => ({ ...m, [id]: d?.error === "not_in_queue" ? "error" : "local" }));
        return false;
      })();
      inflightSave.current[id] = { title, promise };
      try {
        return await promise;
      } finally {
        if (inflightSave.current[id]?.promise === promise) delete inflightSave.current[id];
      }
    },
    [secret],
  );

  // Background save with one automatic retry; warns only if D1 still refuses.
  const saveTitleBackground = useCallback(async (id: string) => {
    let ok = await saveTitleRef.current(id);
    if (!ok) {
      await sleep(1200);
      ok = await saveTitleRef.current(id);
    }
    // Gone from the queue (approved/rejected meanwhile): nothing to warn about.
    if (!ok && !readTitleDraft(id)) return false;
    if (!ok) ownerToast("Judul belum tersimpan ke server. Tersimpan di browser ini dan dicoba lagi otomatis.", "error");
    return ok;
  }, []);

  saveTitleRef.current = saveTitle;

  function editTitle(id: string, value: string) {
    titlesRef.current = { ...titlesRef.current, [id]: value };
    writeTitleDraft(id, value, false);
    setTitles((t) => ({ ...t, [id]: value }));
    setTitleSave((m) => ({ ...m, [id]: "local" }));
    if (saveTimers.current[id]) clearTimeout(saveTimers.current[id]);
    saveTimers.current[id] = setTimeout(() => {
      const t = (titlesRef.current[id] ?? "").trim();
      if (t && (t !== (serverTitles.current[id] ?? "").trim() || readTitleDraft(id)?.synced === false)) markEditedNow(id, t);
      void saveTitle(id);
    }, 600);
  }

  // Leaving the page: push any draft still waiting on its debounce to D1.
  useEffect(() => {
    const flush = () => {
      Object.keys(saveTimers.current).forEach((id) => void saveTitle(id));
    };
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [saveTitle]);

  const live = useMemo(() => items.filter((i) => !marks[i.id] || marks[i.id] === "gagal"), [items, marks]);
  const selectable = useMemo(() => live.filter((i) => !i.flagged), [live]);
  const selected = live.filter((i) => sel.has(i.id));
  const allOn = selectable.length > 0 && selectable.every((i) => sel.has(i.id));

  const safeIndex = items.length ? Math.min(focusIndex, items.length - 1) : 0;
  const currentItem = items[safeIndex] ?? null;
  const nextItem = items[safeIndex + 1] ?? null;

  // Keep focusIndex in bounds when items shrink
  useEffect(() => {
    if (focusIndex >= items.length && items.length > 0) {
      setFocusIndex(items.length - 1);
    }
  }, [items.length, focusIndex]);

  // Apply persisted speed/muted whenever the active focus video changes
  useEffect(() => {
    const el = focusVideoRef.current;
    if (!el) return;
    el.playbackRate = speed;
    el.muted = videoMuted;
  }, [currentItem?.id, speed, videoMuted]);

  function toggle(id: string) {
    setSel((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSel(allOn ? new Set() : new Set(selectable.map((i) => i.id)));
  }

  const approveList = useCallback(
    async (targets: { id: string; title: string; titleEdited?: boolean }[], opts?: { singleFocus?: boolean }): Promise<{ ok: number; editedLeft: number | null }> => {
      if (!targets.length) return { ok: 0, editedLeft: null };
      setProgress(0);
      setProgressTotal(targets.length);
      setBusy(opts?.singleFocus ? "approve-one" : "approve");
      setNote("");
      setError("");
      let ok = 0;
      let mati = 0;
      let gagal = 0;
      const reasons: Record<string, string> = {};
      const nextMarks: Record<string, Mark> = { ...marks };
      const doneIds = new Set<string>();
      const editedLookup = new Map(targets.map((t) => [t.id, Boolean(t.titleEdited)]));
      let removedEdited = 0;
      let removedUnedited = 0;

      try {
      for (let i = 0; i < targets.length; i += APPROVE_CHUNK) {
        const chunk = targets.slice(i, i + APPROVE_CHUNK);
        const chunkAlive = new Set(chunk.map((it) => it.id).filter((id) => aliveIds.current.has(id)));
        // Mode Fokus: if the player already decoded this video, tell the server so it skips the slow CDN probe.
        const fv = focusVideoRef.current;
        if (opts?.singleFocus && fv && fv.readyState >= 2 && chunk.length === 1) chunkAlive.add(chunk[0].id);
        const d = await call<{ ok?: boolean; results?: { id: string; status: "ok" | "mati" | "gagal" | "retry"; text?: string }[] }>(secret, {
          action: "approve",
          items: chunk.map((it) => ({ id: it.id, title: (titlesRef.current[it.id] ?? it.title).trim() || it.title })),
          aliveIds: [...chunkAlive],
        });
        setProgress(i + chunk.length);
        const results = d?.results || [];
        if (!results.length) {
          gagal += chunk.length;
          chunk.forEach((it) => {
            nextMarks[it.id] = "gagal";
            reasons[it.id] = "Belum bisa dipastikan, coba lagi";
          });
          continue;
        }
        for (const r of results) {
          if (r.status === "ok") {
            ok += 1;
            doneIds.add(r.id);
            if (editedLookup.get(r.id)) removedEdited += 1;
            else removedUnedited += 1;
          } else if (r.status === "mati") {
            mati += 1;
            nextMarks[r.id] = "mati";
            reasons[r.id] = r.text || "Mati";
            if (editedLookup.get(r.id)) removedEdited += 1;
            else removedUnedited += 1;
          } else {
            gagal += 1;
            nextMarks[r.id] = "gagal";
            reasons[r.id] = r.text || (r.status === "retry" ? "Belum bisa dipastikan, coba lagi" : "Gagal, coba lagi");
          }
        }
      }

      doneIds.forEach((id) => clearTitleDraft(id));
      setMarks(nextMarks);
      setItemReasons((prev) => ({ ...prev, ...reasons }));
      setItems((cur) => cur.filter((it) => !doneIds.has(it.id)));
      setSel((cur) => new Set([...cur].filter((id) => !doneIds.has(id) && nextMarks[id] !== "mati")));
      setData((d) =>
        d
          ? {
              ...d,
              pending: Math.max(0, d.pending - ok - mati),
              edited: Math.max(0, (d.edited ?? 0) - removedEdited),
              unedited: Math.max(0, (d.unedited ?? d.pending) - removedUnedited),
              approvedToday: d.approvedToday + ok,
            }
          : d,
      );
      if (ok > 0) setSessionDone((n) => n + ok);
      setLastJump(null);

      if (opts?.singleFocus && ok > 0) {
        showUndoToast({ kind: "approve", message: "Disetujui & diterbitkan ke katalog" });
      } else {
        const parts = [`${ok} masuk katalog`, mati ? `${mati} mati (tidak ditayangkan)` : "", gagal ? `${gagal} belum selesai, coba lagi` : ""].filter(Boolean);
        setNote(parts.join(", ") + ".");
        ownerToast(parts.join(", ") + ".", gagal ? "error" : "ok");
      }
      } catch {
        setError("Gagal menerbitkan, coba lagi.");
      } finally {
        // Never leave the button stuck on "Menerbitkan…".
        setBusy("");
      }

      // Re-sync counts with the server so "Sudah Diedit (N)" is never stale after publishing.
      // Single approvals keep the current rows/position; bulk publishes take the server rows for this tab.
      const syncFilter = filterRef.current;
      const seq = loadSeq.current;
      const fresh = await call<ListData>(secret, { action: "list", batch: batchRef.current, batchSize: pageSize.current, filter: syncFilter }, 15_000);
      if (fresh?.ok && seq === loadSeq.current && syncFilter === filterRef.current) {
        setData(fresh);
        if (!opts?.singleFocus) {
          loadedFilter.current = syncFilter;
          setItems(fresh.items);
          setBatch(fresh.batch);
          batchRef.current = fresh.batch;
          setFocusIndex(0);
        }
        return { ok, editedLeft: fresh.edited ?? 0 };
      }
      return { ok, editedLeft: null };
    },
    [marks, secret, showUndoToast],
  );

  async function approveSelected() {
    await approveList(selected.map((it) => ({ id: it.id, title: titlesRef.current[it.id] ?? it.title, titleEdited: it.titleEdited })));
  }

  async function publishAllEdited() {
    const count = data?.edited ?? 0;
    if (count <= 0) return;
    if (!window.confirm(`Terbitkan semua ${fmt(count)} video yang sudah diedit ke katalog?`)) return;
    setBusy("approve");
    setError("");
    const res = await call<{ ok?: boolean; items?: { id: string; title: string; flagged?: boolean }[] }>(secret, { action: "list-edited" });
    if (!res?.ok || !res.items?.length) {
      setBusy("");
      setError("Gagal mengambil daftar video yang sudah diedit.");
      return;
    }
    const list = res.items.map((r) => ({ id: r.id, title: (titlesRef.current[r.id] ?? r.title).trim() || r.title, titleEdited: true }));
    const wasEditedTab = filterRef.current === "edited";
    const result = await approveList(list);
    // Don't strand the owner on an empty "Sudah Diedit" tab: go to "Belum Diedit" once nothing edited is left.
    if (wasEditedTab && filterRef.current === "edited" && (result.editedLeft === 0 || (result.editedLeft === null && (data?.edited ?? 0) === 0))) {
      await load(1, pageSize.current, "unedited");
    }
  }

  async function rejectSelected() {
    if (!selected.length) return;
    if (!window.confirm(`Tolak ${selected.length} video? Video yang ditolak tidak akan muncul lagi.`)) return;
    setBusy("reject");
    const ids = selected.map((i) => i.id);
    const editedRemoved = selected.filter((i) => i.titleEdited).length;
    const uneditedRemoved = selected.length - editedRemoved;
    let removed = 0;
    for (let i = 0; i < ids.length; i += 80) {
      const d = await call<{ ok?: boolean; removed?: number }>(secret, { action: "reject", ids: ids.slice(i, i + 80) });
      if (!d?.ok) {
        setBusy("");
        setError("Gagal menolak.");
        return;
      }
      removed += Number(d.removed) || 0;
    }
    const gone = new Set(ids);
    ids.forEach((id) => clearTitleDraft(id));
    setItems((cur) => cur.filter((it) => !gone.has(it.id)));
    setSel(new Set());
    setData((d) =>
      d
        ? {
            ...d,
            pending: Math.max(0, d.pending - removed),
            edited: Math.max(0, (d.edited ?? 0) - editedRemoved),
            unedited: Math.max(0, (d.unedited ?? d.pending) - uneditedRemoved),
          }
        : d,
    );
    setSessionDone((n) => n + removed);
    setBusy("");
    setNote(`${removed} ditolak.`);
  }

  // Optimistic single reject in Mode Fokus with 5-second "Urungkan" toast
  const rejectFocusItem = useCallback(
    (item: Item, idx: number) => {
      if (busy !== "") return;
      const savedTitle = (titlesRef.current[item.id] ?? item.title).trim() || item.title;
      const wasEdited = Boolean(item.titleEdited);
      const snapshot = { item: { ...item, title: savedTitle }, title: savedTitle, index: idx, wasEdited };

      // Optimistic removal without scroll jump
      clearTitleDraft(item.id);
      setItems((cur) => cur.filter((it) => it.id !== item.id));
      setSel((cur) => {
        const next = new Set(cur);
        next.delete(item.id);
        return next;
      });
      setData((d) =>
        d
          ? {
              ...d,
              pending: Math.max(0, d.pending - 1),
              edited: wasEdited ? Math.max(0, (d.edited ?? 0) - 1) : d.edited,
              unedited: !wasEdited ? Math.max(0, (d.unedited ?? d.pending) - 1) : d.unedited,
            }
          : d,
      );
      setSessionDone((n) => n + 1);
      setLastJump(null);
      showUndoToast({ kind: "reject", message: "Video ditolak", snapshot });

      void call<{ ok?: boolean; removed?: number }>(secret, { action: "reject", ids: [item.id] }).then((res) => {
        if (res?.ok) return;
        // Revert optimistic removal on network failure
        setItems((cur) => {
          if (cur.some((it) => it.id === item.id)) return cur;
          const next = [...cur];
          next.splice(Math.min(idx, next.length), 0, snapshot.item);
          return next;
        });
        setData((d) =>
          d
            ? {
                ...d,
                pending: d.pending + 1,
                edited: wasEdited ? (d.edited ?? 0) + 1 : d.edited,
                unedited: !wasEdited ? (d.unedited ?? 0) + 1 : d.unedited,
              }
            : d,
        );
        setSessionDone((n) => Math.max(0, n - 1));
        setUndoToast(null);
        setError("Gagal menolak video, coba lagi.");
      });
    },
    [busy, secret, showUndoToast],
  );

  const handleUndoReject = useCallback(async () => {
    const snap = undoToast?.snapshot;
    if (!snap) return;
    if (undoTimer.current) clearTimeout(undoTimer.current);
    setUndoToast(null);
    const d = await call<{ ok?: boolean; restored?: boolean }>(secret, {
      action: "undo-reject",
      item: {
        id: snap.item.id,
        num: snap.item.num,
        title: snap.title,
        titleEdited: snap.wasEdited,
        caption: snap.item.caption,
        channel: snap.item.channel,
        post: snap.item.post,
        at: snap.item.at,
        category: snap.item.category,
        flagged: snap.item.flagged,
        gay: snap.item.gay,
        reason: snap.item.reason,
      },
    });
    if (!d?.ok) {
      setError("Gagal membatalkan penolakan. Cek tab Riwayat → Ditolak.");
      return;
    }
    titlesRef.current = { ...titlesRef.current, [snap.item.id]: snap.title };
    serverTitles.current[snap.item.id] = snap.title;
    setTitles((t) => ({ ...t, [snap.item.id]: snap.title }));
    setItems((cur) => {
      if (cur.some((it) => it.id === snap.item.id)) return cur;
      const next = [...cur];
      const pos = Math.min(snap.index, next.length);
      next.splice(pos, 0, snap.item);
      return next;
    });
    setFocusIndex(snap.index);
    setData((prev) =>
      prev
        ? {
            ...prev,
            pending: prev.pending + 1,
            edited: snap.wasEdited ? (prev.edited ?? 0) + 1 : prev.edited,
            unedited: !snap.wasEdited ? (prev.unedited ?? 0) + 1 : prev.unedited,
          }
        : prev,
    );
    setSessionDone((n) => Math.max(0, n - 1));
    ownerToast("Penolakan dibatalkan.", "ok");
  }, [secret, undoToast]);

  const advanceFocus = useCallback(
    (delta: number) => {
      setLastJump(null);
      setFocusIndex((cur) => Math.max(0, Math.min(items.length - 1, cur + delta)));
    },
    [items.length],
  );

  const handleFocusSaveAndNext = useCallback(
    (item: Item) => {
      const id = item.id;
      // Enter / Simpan Judul: cancel the pending 600 ms autosave so it can't fire a second request.
      const timer = saveTimers.current[id];
      if (timer) clearTimeout(timer);
      delete saveTimers.current[id];
      const typed = titlesRef.current[id] ?? item.title;
      const title = typed.trim();
      if (!title) return;
      const draft = readTitleDraft(id);
      const unchanged = title === (serverTitles.current[id] ?? "").trim() && draft?.synced !== false;
      const wasEdited = editedFlag.current[id] === true || Boolean(item.titleEdited);
      if (!unchanged) {
        writeTitleDraft(id, typed, false);
        markEditedNow(id, title);
      }
      initialTitles.current[id] = typed;
      setSessionDone((n) => n + 1);
      setLastJump(null);
      // Advance immediately; the D1 save runs in the background (deduped per video id).
      if (filterRef.current === "unedited" && (!unchanged || wasEdited)) {
        setItems((cur) => cur.filter((it) => it.id !== id));
      } else {
        setFocusIndex((cur) => Math.min(items.length - 1, cur + 1));
      }
      if (!unchanged) void saveTitleBackground(id);
    },
    [items.length, markEditedNow, saveTitleBackground],
  );

  const handleFocusApprove = useCallback(
    async (item: Item) => {
      const currentTitle = (titlesRef.current[item.id] ?? item.title).trim() || item.title;
      const pendingTimer = saveTimers.current[item.id];
      if (pendingTimer) clearTimeout(pendingTimer);
      delete saveTimers.current[item.id];
      await approveList([{ id: item.id, title: currentTitle, titleEdited: item.titleEdited }], { singleFocus: true });
    },
    [approveList],
  );

  function jumpToPercent(pct: number) {
    const el = focusVideoRef.current;
    if (!el || !Number.isFinite(el.duration) || el.duration <= 0) return;
    el.currentTime = (el.duration * pct) / 100;
    setLastJump(pct);
  }

  // Global keyboard shortcuts in Mode Fokus
  useEffect(() => {
    if (view !== "antrean" || mode !== "fokus") return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inField =
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable);

      if (inField) {
        if (e.key === "Escape") target.blur();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const key = e.key.toLowerCase();
      if (key === "z" && undoToast?.kind === "reject" && undoToast.snapshot) {
        e.preventDefault();
        void handleUndoReject();
        return;
      }
      if (!currentItem) return;

      if (e.code === "Space") {
        e.preventDefault();
        const v = focusVideoRef.current;
        if (v) {
          if (v.paused) void v.play().catch(() => {});
          else v.pause();
        }
      } else if (e.key === "ArrowLeft" || key === "j") {
        e.preventDefault();
        const v = focusVideoRef.current;
        if (v) v.currentTime = Math.max(0, v.currentTime - 5);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        const v = focusVideoRef.current;
        if (v && Number.isFinite(v.duration)) v.currentTime = Math.min(v.duration, v.currentTime + 5);
      } else if (key === "t") {
        e.preventDefault();
        focusTextareaRef.current?.focus();
        focusTextareaRef.current?.select();
      } else if (key === "a") {
        e.preventDefault();
        if (busy === "" && marks[currentItem.id] !== "mati") void handleFocusApprove(currentItem);
      } else if (key === "l") {
        e.preventDefault();
        advanceFocus(1);
      } else if (key === "x") {
        e.preventDefault();
        if (busy === "") rejectFocusItem(currentItem, safeIndex);
      } else if (key === "n") {
        e.preventDefault();
        advanceFocus(1);
      } else if (key === "p") {
        e.preventDefault();
        advanceFocus(-1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [view, mode, currentItem, safeIndex, busy, marks, undoToast, handleUndoReject, handleFocusApprove, rejectFocusItem, advanceFocus]);

  async function saveCap() {
    setBusy("cap");
    const d = await call<{ ok?: boolean; dailyCap?: number }>(secret, { action: "settings", dailyCap: Number(capDraft) });
    setBusy("");
    if (!d?.ok) {
      setError("Gagal menyimpan batas.");
      return;
    }
    setCapDraft(String(d.dailyCap));
    setData((cur) => (cur ? { ...cur, dailyCap: Number(d.dailyCap) } : cur));
    ownerToast(`Batas per hari: ${d.dailyCap}.`, "ok");
  }

  async function importX(file: File) {
    setNote("");
    setError("");
    setXLink("");
    setBusy("import-x");
    try {
      if (file.size > X_BYTES) return setError("Berkas terlalu besar. Pilih lebih sedikit link.");
      const { items } = JSON.parse(await file.text()) ?? {};
      if (!Array.isArray(items) || !items.length || items.length > X_MAX) return setError("Berkas X kosong atau melebihi batas.");
      if (!window.confirm("Kirim " + items.length + " kandidat untuk disaring? ID, keterangan, akun, waktu dan URL postingan yang lolos akan disimpan di riwayat GitHub PUBLIK. Lanjutkan hanya jika punya izin berbagi dan semua pihak sudah dipastikan dewasa serta setuju.")) return;
      const result = await call<{ ok: boolean; count?: number; url?: string; error?: string }>(
        secret, { action: "import-x", items, confirmPublic: true }, 65000,
      );
      if (result?.url) setXLink(result.url);
      if (result?.ok) {
        setNote(result.count ? result.count + " kandidat baru di PR. Setelah CI hijau dan PR digabung, bot akan memeriksa link." : "Tidak ada link baru yang lolos pemeriksaan.");
      } else if (result?.error === "pr_unconfirmed") {
        setError("Branch sudah dibuat. Periksa atau buka PR lewat tautan GitHub.");
      } else if (!result || result.error === "seed_failed") {
        setError("PR belum terkonfirmasi. Periksa branch dan PR GitHub sebelum mencoba kembali.");
      } else if (result.error === "github_token_unavailable") {
        setError("Akses GitHub untuk bot belum tersedia.");
      } else {
        setError("Impor gagal. Periksa berkas X dan akses pemilik.");
      }
    } catch {
      setError("Berkas JSON dari ekstensi tidak terbaca.");
    } finally {
      setBusy("");
    }
  }

  async function startCollector() {
    setBusy("start");
    setError("");
    setNote("");
    const result = await call<{ ok: boolean; error?: string; status?: number }>(secret, { action: "start" });
    setBusy("");
    if (result?.ok) {
      setNote("Permintaan pengumpulan dikirim.");
    } else if (result?.error === "backlog") {
      setError("Antrean penuh. Selesaikan sebagian review dulu.");
    } else if (result?.error === "github_token_unavailable") {
      setError("Akses GitHub untuk bot belum tersedia.");
    } else if (!result || result.error === "github_dispatch_unconfirmed") {
      setError("Belum ada konfirmasi dari GitHub. Periksa Actions sebelum mencoba lagi.");
    } else {
      setError(`Gagal menjadwalkan bot${result.status ? ` (GitHub ${result.status})` : ""}.`);
    }
  }

  const size = data?.batchSize || 100;
  const filteredTotal = !data
    ? 0
    : filter === "edited"
      ? (data.edited ?? 0)
      : filter === "unedited"
        ? (data.unedited ?? data.pending)
        : data.pending;
  const batchShown = data && loadedFilter.current === filter ? batch : 1;
  const totalBatches = Math.max(1, Math.ceil(filteredTotal / size));
  const lastBatchCount = Math.max(0, filteredTotal - (totalBatches - 1) * size);
  const editedTotal = data?.edited ?? 0;
  const uneditedTotal = data?.unedited ?? Math.max(0, (data?.pending ?? 0) - editedTotal);

  const currentDead = currentItem ? marks[currentItem.id] === "mati" : false;
  const currentTitle = currentItem ? (titles[currentItem.id] ?? currentItem.title) : "";

  return (
    <div className="flex flex-col gap-3">
      <style>{`@keyframes kdpUndoShrink{from{transform:scaleX(1)}to{transform:scaleX(0)}}`}</style>

      {/* Tier 1: Header & Primary Mode */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] pb-3">
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-lg font-semibold tracking-tight text-zinc-50">Antrean Videy</h2>
            <div className="inline-flex rounded-lg border border-white/[0.07] bg-[#101214] p-0.5 text-xs" role="tablist" aria-label="Tampilan Antrean Videy">
              <button
                type="button"
                role="tab"
                aria-selected={view === "antrean"}
                onClick={() => setView("antrean")}
                className={`rounded-md px-2.5 py-1 font-medium transition ${focusRing} ${
                  view === "antrean" ? "bg-[#2dd4bf]/15 text-[#5eead4] ring-1 ring-[#2dd4bf]/40" : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Antrean{data ? ` (${fmt(data.pending)})` : ""}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={view === "riwayat"}
                onClick={() => setView("riwayat")}
                className={`rounded-md px-2.5 py-1 font-medium transition ${focusRing} ${
                  view === "riwayat" ? "bg-[#2dd4bf]/15 text-[#5eead4] ring-1 ring-[#2dd4bf]/40" : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Riwayat
              </button>
            </div>
          </div>
          <p className="text-xs tabular-nums text-zinc-400">
            {data
              ? `Sisa ${fmt(data.pending)} · Sudah diedit: ${fmt(editedTotal)} · Sesi ini: ${fmt(sessionDone)} selesai`
              : "Memuat…"}
          </p>
        </div>

        {view === "antrean" ? (
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-white/10 bg-[#101214] p-0.5 text-xs" role="group" aria-label="Mode review">
              <button
                type="button"
                onClick={() => switchMode("fokus")}
                className={`rounded-md px-2.5 py-1 font-medium transition ${focusRing} ${
                  mode === "fokus" ? "border border-[#2dd4bf]/40 bg-[#2dd4bf]/15 text-[#5eead4]" : "border border-transparent text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Mode Fokus
              </button>
              <button
                type="button"
                onClick={() => switchMode("grid")}
                className={`rounded-md px-2.5 py-1 font-medium transition ${focusRing} ${
                  mode === "grid" ? "border border-[#2dd4bf]/40 bg-[#2dd4bf]/15 text-[#5eead4]" : "border border-transparent text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Grid
              </button>
            </div>
            <button
              type="button"
              onClick={() => void load(batch, pageSize.current, filter)}
              disabled={busy !== ""}
              className={`rounded-lg border border-white/10 bg-[#1a1a1e] px-2.5 py-1.5 text-xs text-zinc-200 hover:bg-white/[0.06] disabled:opacity-50 ${focusRing}`}
            >
              Muat ulang
            </button>
            <input type="file" ref={xFile} accept=".json,application/json" hidden onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) void importX(file);
            }} />
            <button
              type="button"
              onClick={() => xFile.current?.click()}
              disabled={busy !== ""}
              className="rounded-lg border border-white/10 bg-[#1a1a1e] px-2.5 py-1.5 text-xs text-zinc-200 disabled:opacity-50"
            >
              {busy === "import-x" ? "Memeriksa…" : "Impor X"}
            </button>
            <button
              type="button"
              onClick={() => void startCollector()}
              disabled={busy !== ""}
              className={`rounded-lg border border-[#2dd4bf]/40 bg-[#1a1a1e] px-2.5 py-1.5 text-xs text-[#5eead4] hover:bg-[#2dd4bf]/10 disabled:opacity-50 ${focusRing}`}
            >
              {busy === "start" ? "Menjadwalkan…" : "Jalankan bot"}
            </button>
          </div>
        ) : null}
      </div>

      {view === "riwayat" ? (
        <HistoryPanel secret={secret} />
      ) : (
        <>
          {/* Tier 2: Filter Tabs + Bulk Publish Edited + Compact Batch Stepper */}
          <div className="flex flex-wrap items-center justify-between gap-2 py-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: "unedited" as QueueFilter, label: "Belum Diedit", count: uneditedTotal },
                  { id: "edited" as QueueFilter, label: "Sudah Diedit", count: editedTotal },
                  { id: "all" as QueueFilter, label: "Semua", count: data?.pending ?? 0 },
                ]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  disabled={busy !== ""}
                  onClick={() => void load(1, pageSize.current, tab.id)}
                  className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium tabular-nums transition disabled:opacity-50 ${focusRing} ${
                    filter === tab.id
                      ? "border-[#2dd4bf] bg-[#2dd4bf]/15 text-[#5eead4]"
                      : "border-transparent text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {tab.label} ({fmt(tab.count)})
                </button>
              ))}

              {editedTotal > 0 ? (
                <button
                  type="button"
                  disabled={busy !== ""}
                  onClick={() => void publishAllEdited()}
                  className={`rounded-lg border border-[#2dd4bf]/50 bg-[#2dd4bf]/10 px-3 py-1.5 text-xs font-medium text-[#5eead4] hover:bg-[#2dd4bf]/20 disabled:opacity-50 ${focusRing}`}
                >
                  {busy === "approve" && progressTotal > 0
                    ? `Menerbitkan ${progress}/${progressTotal}…`
                    : `Terbitkan Semua Sudah Diedit (${fmt(editedTotal)})`}
                </button>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {mode === "grid" ? (
                <label className="mr-1.5 flex items-center gap-1.5 text-xs font-medium text-zinc-300">
                  <Check on={allOn} onClick={toggleAll} label="Pilih semua" disabled={!selectable.length} />
                  <span>Pilih semua</span>
                </label>
              ) : null}
              <button
                type="button"
                aria-label="Batch sebelumnya"
                disabled={busy !== "" || batch <= 1}
                onClick={() => void load(batch - 1, pageSize.current, filter)}
                className={`rounded-lg border border-white/10 bg-[#1a1a1e] px-2 py-1.5 text-xs text-zinc-200 hover:bg-white/[0.06] disabled:opacity-40 ${focusRing}`}
              >
                ←
              </button>
              <select
                aria-label="Pilih batch"
                disabled={busy !== "" || !data}
                value={Math.min(batchShown, totalBatches)}
                onChange={(e) => void load(Number(e.target.value), pageSize.current, filter)}
                className={`rounded-lg border border-white/10 bg-[#1a1a1e] px-2 py-1.5 text-xs tabular-nums text-zinc-200 ${focusRing}`}
              >
                {Array.from({ length: totalBatches }, (_, i) => i + 1).map((b) => (
                  <option key={b} value={b}>
                    Batch {b} ({b === totalBatches ? lastBatchCount : size})
                  </option>
                ))}
              </select>
              <button
                type="button"
                aria-label="Batch berikutnya"
                disabled={busy !== "" || batch >= totalBatches}
                onClick={() => void load(batch + 1, pageSize.current, filter)}
                className={`rounded-lg border border-white/10 bg-[#1a1a1e] px-2 py-1.5 text-xs text-zinc-200 hover:bg-white/[0.06] disabled:opacity-40 ${focusRing}`}
              >
                →
              </button>
              <select
                aria-label="Jumlah video per batch"
                disabled={busy !== "" || !data}
                value={size}
                onChange={(e) => void load(1, Number(e.target.value), filter)}
                className={`rounded-lg border border-white/10 bg-[#1a1a1e] px-2 py-1.5 text-xs tabular-nums text-zinc-200 ${focusRing}`}
              >
                {REVIEW_SIZES.map((n) => (
                  <option key={n} value={n}>
                    {n}/batch
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Contextual Bulk Bar (Grid Mode only, visible when selected.length > 0) */}
          {mode === "grid" && selected.length > 0 ? (
            <div className="sticky top-2 z-20 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-[#2dd4bf]/30 bg-[#101214]/95 px-3.5 py-2.5 shadow-lg shadow-black/50 backdrop-blur">
              <span className="text-[13px] font-medium tabular-nums text-zinc-200">{fmt(selected.length)} dipilih</span>
              <button
                type="button"
                onClick={() => setSel(new Set())}
                className="text-xs text-zinc-400 hover:text-zinc-200"
              >
                Batal pilih
              </button>
              <div className="flex w-full gap-2 sm:ml-auto sm:w-auto">
                <button
                  type="button"
                  disabled={busy !== "" || !selected.length}
                  onClick={() => void approveSelected()}
                  className={`min-h-9 flex-1 rounded-lg border border-[#2dd4bf] bg-[#2dd4bf] px-3.5 text-xs font-semibold text-zinc-950 disabled:opacity-50 sm:flex-none ${focusRing}`}
                >
                  {busy === "approve" ? `Diproses ${progress}/${progressTotal || selected.length}` : "Setujui terpilih"}
                </button>
                <button
                  type="button"
                  disabled={busy !== "" || !selected.length}
                  onClick={() => void rejectSelected()}
                  className={`min-h-9 flex-1 rounded-lg border border-red-400/40 px-3.5 text-xs font-semibold text-red-200 hover:bg-red-500/15 disabled:opacity-50 sm:flex-none ${focusRing}`}
                >
                  {busy === "reject" ? "Menolak…" : "Tolak terpilih"}
                </button>
              </div>
            </div>
          ) : null}

          {error ? <p className="px-1 text-[13px] text-red-400">{error}</p> : null}
          {note ? <p role="status" className="px-1 text-[13px] text-zinc-400">{note}</p> : null}

          {xLink ? <a className="text-sm text-teal-300 underline" href={xLink} target="_blank" rel="noreferrer">Lihat di GitHub</a> : null}

          {error && !items.length && busy !== "list" ? (
            <div className="rounded-xl border border-red-400/30 bg-[#101214] p-6 text-center">
              <p className="text-sm text-red-300">{error}</p>
              <button
                type="button"
                onClick={() => void load(1, pageSize.current, filter)}
                className={`mt-3 rounded-lg border border-[#2dd4bf]/40 bg-[#2dd4bf]/10 px-3 py-1.5 text-xs font-medium text-[#5eead4] ${focusRing}`}
              >
                Coba Muat Ulang
              </button>
            </div>
          ) : busy === "list" && !items.length ? (
            <p className="px-1 text-[13px] text-zinc-500">Memuat antrean…</p>
          ) : data && !items.length && !error ? (
            <div className="rounded-xl border border-white/[0.07] bg-[#101214] p-6 text-center">
              <p className="text-sm text-zinc-300">
                {filter === "edited"
                  ? "Belum ada video di tab Sudah Diedit."
                  : filter === "unedited"
                    ? "Semua video di batch ini sudah diedit!"
                    : "Tidak ada video yang menunggu di batch ini."}
              </p>
              {filter !== "all" && (data.pending ?? 0) > 0 ? (
                <button
                  type="button"
                  onClick={() => void load(1, pageSize.current, "all")}
                  className={`mt-3 rounded-lg border border-[#2dd4bf]/40 bg-[#2dd4bf]/10 px-3 py-1.5 text-xs font-medium text-[#5eead4] ${focusRing}`}
                >
                  Lihat Semua ({fmt(data.pending)})
                </button>
              ) : null}
            </div>
          ) : null}

          {/* MODE FOKUS (Desktop 8/4 Split + Mobile Sticky Bottom Bar) */}
          {mode === "fokus" && currentItem ? (
            <div className="flex flex-col gap-3">
              <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
                {/* Left: Player Card (8 cols) */}
                <div
                  className={`overflow-hidden rounded-xl border lg:col-span-8 ${
                    currentDead
                      ? "border-white/[0.05] bg-[#0d0e10] opacity-75"
                      : currentItem.flagged
                        ? "border-amber-400/45 bg-[#141210]"
                        : "border-white/[0.07] bg-[#101214]"
                  }`}
                >
                  {currentDead ? (
                    <div className="border-b border-red-400/30 bg-red-500/20 px-3 py-1.5 text-xs font-medium text-red-200">
                      Video mati — file tidak dapat diputar
                    </div>
                  ) : null}
                  <div className="flex aspect-video max-h-[62vh] w-full items-center justify-center bg-black">
                    <video
                      ref={focusVideoRef}
                      key={currentItem.id}
                      src={currentItem.file}
                      controls
                      playsInline
                      preload="auto"
                      muted={videoMuted}
                      onLoadedMetadata={(e) => {
                        e.currentTarget.playbackRate = speed;
                        e.currentTarget.muted = videoMuted;
                      }}
                      onLoadedData={() => onFrame(currentItem.id, true, "decode")}
                      onError={() => onFrame(currentItem.id, false, "error")}
                      onVolumeChange={(e) => {
                        const m = e.currentTarget.muted;
                        if (m !== videoMuted) {
                          setVideoMuted(m);
                          try {
                            window.localStorage.setItem(MUTED_STORAGE_KEY, m ? "1" : "0");
                          } catch {
                            /* ignore */
                          }
                        }
                      }}
                      className="h-full w-full object-contain"
                    />
                  </div>
                  {/* Lightly preload next video's metadata */}
                  {nextItem && marks[nextItem.id] !== "mati" ? (
                    <video
                      key={`preload-${nextItem.id}`}
                      src={nextItem.file}
                      preload="metadata"
                      muted
                      playsInline
                      aria-hidden="true"
                      className="hidden"
                    />
                  ) : null}

                  {/* Docked Quick-Jump + Speed Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.07] bg-[#0c0d0f] px-3 py-2">
                    <div className="flex items-center gap-1.5 overflow-x-auto">
                      <span className="hidden text-[11px] text-zinc-500 sm:inline">Lompat:</span>
                      {JUMP_POINTS.map((pct) => (
                        <button
                          key={pct}
                          type="button"
                          disabled={currentDead}
                          onClick={() => jumpToPercent(pct)}
                          className={`rounded-md border px-2.5 py-1 text-xs font-medium tabular-nums transition disabled:opacity-40 ${focusRing} ${
                            lastJump === pct
                              ? "border-[#2dd4bf]/50 bg-[#2dd4bf]/15 text-[#5eead4]"
                              : "border-white/[0.08] bg-[#1a1a1e] text-zinc-300 hover:border-[#2dd4bf]/40 hover:bg-[#2dd4bf]/10 hover:text-zinc-50"
                          }`}
                        >
                          {pct}%
                        </button>
                      ))}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <div className="inline-flex items-center rounded-lg border border-white/[0.08] bg-[#1a1a1e] p-0.5" role="group" aria-label="Kecepatan putar">
                        {SPEEDS.map((sp) => (
                          <button
                            key={sp}
                            type="button"
                            onClick={() => changeSpeed(sp)}
                            className={`rounded-md px-2 py-0.5 text-xs font-medium tabular-nums transition ${focusRing} ${
                              speed === sp ? "bg-[#2dd4bf] font-semibold text-zinc-950" : "text-zinc-400 hover:text-zinc-200"
                            }`}
                          >
                            {sp}x
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={toggleMute}
                        aria-label={videoMuted ? "Nyalakan suara" : "Bisukan suara"}
                        className={`rounded-lg border px-2 py-1 text-xs font-medium transition ${focusRing} ${
                          videoMuted
                            ? "border-amber-400/40 bg-amber-400/10 text-amber-200"
                            : "border-white/[0.08] bg-[#1a1a1e] text-zinc-300 hover:text-zinc-50"
                        }`}
                      >
                        {videoMuted ? "Bisu" : "Suara"}
                      </button>
                    </div>
                  </div>
                </div>

                {/* Right: Titling & Decision Panel (4 cols, sticky) */}
                <div className="flex flex-col gap-3.5 rounded-xl border border-white/[0.07] bg-[#101214] p-4 lg:sticky lg:top-4 lg:col-span-4">
                  {/* Card Header */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-medium tabular-nums text-zinc-400">
                        Video {safeIndex + 1} / {items.length}
                      </span>
                      {currentItem.flagged ? (
                        <span className="rounded-full bg-amber-400/15 px-2 py-0.5 text-[11px] font-semibold text-amber-200 ring-1 ring-amber-400/35">
                          Flag
                        </span>
                      ) : currentItem.titleEdited ? (
                        <span className="rounded-full bg-[#2dd4bf]/15 px-2 py-0.5 text-[11px] font-semibold text-[#5eead4] ring-1 ring-[#2dd4bf]/35">
                          Sudah diedit
                        </span>
                      ) : (
                        <span className="rounded-full bg-white/[0.06] px-2 py-0.5 text-[11px] font-medium text-zinc-400">
                          Belum diedit
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-label="Video sebelumnya"
                        disabled={safeIndex <= 0}
                        onClick={() => advanceFocus(-1)}
                        className={`rounded-md border border-white/10 bg-[#1a1a1e] px-2 py-1 text-xs text-zinc-200 hover:bg-white/[0.06] disabled:opacity-40 ${focusRing}`}
                      >
                        ←
                      </button>
                      <button
                        type="button"
                        aria-label="Video berikutnya"
                        disabled={safeIndex >= items.length - 1}
                        onClick={() => advanceFocus(1)}
                        className={`rounded-md border border-white/10 bg-[#1a1a1e] px-2 py-1 text-xs text-zinc-200 hover:bg-white/[0.06] disabled:opacity-40 ${focusRing}`}
                      >
                        →
                      </button>
                    </div>
                  </div>

                  {/* Title Editor */}
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="fokus-title-input" className="text-xs font-medium text-zinc-300">
                        Judul Video
                      </label>
                      <span className="text-[11px] font-medium">
                        {titleSave[currentItem.id] === "saving" ? (
                          <span className="text-zinc-400">Menyimpan…</span>
                        ) : titleSave[currentItem.id] === "local" ? (
                          <span className="text-amber-300">• Belum disimpan</span>
                        ) : titleSave[currentItem.id] === "error" ? (
                          <span className="text-red-300">Gagal simpan</span>
                        ) : titleSave[currentItem.id] === "saved" || currentItem.titleEdited ? (
                          <span className="text-[#5eead4]">✓ Tersimpan</span>
                        ) : null}
                      </span>
                    </div>
                    <textarea
                      id="fokus-title-input"
                      ref={focusTextareaRef}
                      rows={3}
                      maxLength={120}
                      disabled={currentDead}
                      value={currentTitle}
                      onChange={(e) => editTitle(currentItem.id, e.target.value)}
                      onBlur={() => void saveTitle(currentItem.id)}
                      onKeyDown={(e) => {
                        if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                        if (e.ctrlKey || e.metaKey) {
                          e.preventDefault();
                          e.stopPropagation();
                          if (busy === "" && !currentDead) void handleFocusApprove(currentItem);
                          return;
                        }
                        if (!e.shiftKey) {
                          e.preventDefault();
                          e.stopPropagation();
                          if (!currentDead && currentTitle.trim()) void handleFocusSaveAndNext(currentItem);
                        }
                      }}
                      placeholder="Ketik judul video…"
                      className="w-full resize-none rounded-lg border border-white/10 bg-[#1a1a1e] px-3 py-2 text-sm font-medium leading-snug text-zinc-50 outline-none placeholder:text-zinc-500 focus:border-[#2dd4bf]/60 disabled:opacity-50"
                    />

                    {/* Compact metadata row */}
                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 pt-0.5 text-[11px] text-zinc-500">
                      <span className="font-mono">{currentItem.id}</span>
                      <div className="flex items-center gap-1.5">
                        {currentItem.gay ? <span className="uppercase tracking-wide text-zinc-500">gay</span> : null}
                        {isWebSource(currentItem.channel) ? (
                          <span className="truncate" title={currentItem.at ? wibDateTime(currentItem.at) : ""}>
                            {sourceLabel(currentItem.channel)} · {ago(currentItem.at)}
                          </span>
                        ) : (
                          <a
                            href={currentItem.post ? `https://t.me/${currentItem.channel}/${currentItem.post}` : `https://t.me/s/${currentItem.channel}`}
                            target="_blank"
                            rel="noopener noreferrer nofollow"
                            className="truncate hover:text-zinc-300"
                            title={currentItem.at ? wibDateTime(currentItem.at) : ""}
                          >
                            t.me/{currentItem.channel} · {ago(currentItem.at)}
                          </a>
                        )}
                        <span className="rounded-full bg-[#2dd4bf]/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#5eead4] ring-1 ring-[#2dd4bf]/30">
                          {CATEGORY_NAME[currentItem.category] || currentItem.category || "Videy"}
                        </span>
                      </div>
                    </div>

                    {currentItem.flagged ? (
                      <p className="rounded-lg border border-amber-400/30 bg-amber-400/10 px-2.5 py-1.5 text-[11px] leading-snug text-amber-200">
                        Cek dulu: judul mengandung kata sensitif ({currentItem.reason})
                      </p>
                    ) : null}
                    {marks[currentItem.id] === "gagal" ? (
                      <p className="text-[11px] text-red-300">{itemReasons[currentItem.id] || "Belum bisa dipastikan, coba lagi"}</p>
                    ) : null}
                  </div>

                  {/* 3-Zone Misclick-Proof Button Stack */}
                  <div className="flex flex-col gap-2">
                    {/* Zone 1: Primary (label stays "Setujui Langsung"; an edited title is sent along with the approval) */}
                    <button
                      type="button"
                      disabled={busy !== "" || currentDead}
                      onClick={() => void handleFocusApprove(currentItem)}
                      className={`h-10 w-full rounded-lg bg-[#2dd4bf] text-sm font-semibold text-zinc-950 transition hover:bg-[#5eead4] disabled:opacity-50 ${focusRing}`}
                    >
                      {busy === "approve-one" ? "Menerbitkan…" : "Setujui Langsung"}
                    </button>

                    {/* Zone 2: Secondary Row (labels stay steady while typing) */}
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={busy !== "" || currentDead || !currentTitle.trim()}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => handleFocusSaveAndNext(currentItem)}
                        className={`h-9 rounded-lg border border-[#2dd4bf]/40 bg-[#1a1a1e] px-2 text-xs font-medium text-[#5eead4] transition hover:bg-[#2dd4bf]/15 disabled:opacity-50 ${focusRing}`}
                      >
                        Simpan Judul
                      </button>
                      <button
                        type="button"
                        disabled={safeIndex >= items.length - 1}
                        onClick={() => advanceFocus(1)}
                        className={`h-9 rounded-lg border border-white/10 bg-[#1a1a1e] px-2 text-xs font-medium text-zinc-200 transition hover:bg-white/[0.06] disabled:opacity-40 ${focusRing}`}
                      >
                        Lewati →
                      </button>
                    </div>

                    {/* Zone 3: Danger Zone (physically separated) */}
                    <div className="mt-0.5 border-t border-white/[0.07] pt-3">
                      <button
                        type="button"
                        disabled={busy !== ""}
                        onClick={() => rejectFocusItem(currentItem, safeIndex)}
                        className={`h-9 w-full rounded-lg border border-red-400/40 text-xs font-medium text-red-200 transition hover:border-red-400/60 hover:bg-red-500/15 disabled:opacity-50 ${focusRing}`}
                      >
                        Tolak Video
                      </button>
                    </div>
                  </div>

                  {/* Quiet Shortcut Footer (desktop only) */}
                  <p className="hidden flex-wrap justify-center gap-x-2.5 gap-y-1 pt-1 text-center text-[11px] text-zinc-500 lg:flex">
                    <span>Space Play</span>
                    <span>·</span>
                    <span>←/→ ±5d</span>
                    <span>·</span>
                    <span>Enter Simpan</span>
                    <span>·</span>
                    <span>Ctrl+Enter Terbitkan</span>
                    <span>·</span>
                    <span>A Setujui</span>
                    <span>·</span>
                    <span>L Lewati</span>
                    <span>·</span>
                    <span>X Tolak</span>
                    <span>·</span>
                    <span>Z Urungkan</span>
                  </p>
                </div>
              </div>

              {/* Mobile Sticky Bottom Action Bar (< lg) */}
              <div className="sticky bottom-0 z-20 -mx-2 flex items-center gap-2 border-t border-white/[0.07] bg-[#101214]/95 px-3 py-2.5 backdrop-blur lg:hidden">
                <button
                  type="button"
                  disabled={busy !== ""}
                  onClick={() => rejectFocusItem(currentItem, safeIndex)}
                  className={`h-10 rounded-lg border border-red-400/40 px-3 text-xs font-medium text-red-200 hover:bg-red-500/15 disabled:opacity-50 ${focusRing}`}
                >
                  Tolak
                </button>
                <button
                  type="button"
                  disabled={safeIndex >= items.length - 1}
                  onClick={() => advanceFocus(1)}
                  className={`h-10 rounded-lg border border-white/10 bg-[#1a1a1e] px-3 text-xs font-medium text-zinc-200 disabled:opacity-40 ${focusRing}`}
                >
                  Lewati
                </button>
                <button
                  type="button"
                  disabled={busy !== "" || currentDead}
                  onClick={() => void handleFocusApprove(currentItem)}
                  className={`h-10 flex-1 rounded-lg bg-[#2dd4bf] px-3 text-xs font-semibold text-zinc-950 disabled:opacity-50 ${focusRing}`}
                >
                  {busy === "approve-one" ? "Menerbitkan…" : "Setujui Langsung"}
                </button>
              </div>
            </div>
          ) : null}

          {/* GRID MODE */}
          {mode === "grid" ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {items.map((it) => {
                const mark = marks[it.id];
                const open = playing === it.id;
                const dead = mark === "mati";
                return (
                  <article
                    key={it.id}
                    className={`relative flex flex-col overflow-hidden rounded-xl border ${open ? "sm:col-span-2 lg:col-span-3" : ""} ${
                      dead
                        ? "border-white/[0.05] bg-[#0d0e10] opacity-60"
                        : it.flagged
                          ? "border-amber-400/45 bg-[#141210]"
                          : "border-white/[0.07] bg-[#101214]"
                    }`}
                  >
                    <div className={`relative bg-gradient-to-br from-[#1c1d22] to-[#0c0d10] ${open ? "aspect-video lg:aspect-[2.35/1]" : "aspect-video"}`}>
                      {open ? (
                        <video
                          src={it.file}
                          controls
                          autoPlay
                          playsInline
                          preload="metadata"
                          className="absolute inset-0 size-full bg-black object-contain"
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => !dead && setPlaying(it.id)}
                          aria-label={`Putar ${titles[it.id] || it.title}`}
                          className={`absolute inset-0 ${focusRing}`}
                        >
                          <VideyFrame file={it.file} onReady={(ok, how) => onFrame(it.id, ok, how)} />
                          <span className="absolute left-1/2 top-1/2 grid size-11 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-white/15 bg-black/60">
                            <svg width="16" height="16" viewBox="0 0 16 16" fill="#f4f4f5" aria-hidden="true">
                              <path d="M5.5 3.4v9.2L13 8 5.5 3.4z" />
                            </svg>
                          </span>
                        </button>
                      )}
                      <span className="absolute left-2 top-2 rounded-md bg-black/60 p-1">
                        <Check on={sel.has(it.id)} onClick={() => toggle(it.id)} label={`Pilih ${it.id}`} disabled={dead || busy !== ""} />
                      </span>
                      {it.titleEdited && !open && !dead ? (
                        <span className="absolute right-2 top-2 rounded-full bg-[#2dd4bf]/20 px-2 py-0.5 text-[10px] font-semibold text-[#5eead4] ring-1 ring-[#2dd4bf]/40">
                          Diedit
                        </span>
                      ) : null}
                      {open ? (
                        <button
                          type="button"
                          onClick={() => setPlaying("")}
                          className={`absolute right-2 top-2 rounded-full border border-[#2dd4bf]/30 bg-black/70 px-2.5 py-1 text-[11px] font-medium text-[#5eead4] ${focusRing}`}
                        >
                          Tutup
                        </button>
                      ) : null}
                      {dead ? (
                        <span className="absolute right-2 top-2 rounded-full bg-black/75 px-2.5 py-1 text-[11px] font-semibold text-red-300">Mati</span>
                      ) : null}
                    </div>
                    <div className="flex flex-1 flex-col gap-2 p-2.5">
                      <div className="flex items-stretch gap-1.5">
                        <input
                          value={titles[it.id] ?? it.title}
                          onChange={(e) => editTitle(it.id, e.target.value)}
                          onBlur={() => void saveTitle(it.id)}
                          onKeyDown={(e) => {
                            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                            e.preventDefault();
                            e.stopPropagation();
                            void saveTitle(it.id);
                            e.currentTarget.blur();
                          }}
                          disabled={dead}
                          maxLength={120}
                          enterKeyHint="done"
                          aria-label="Judul"
                          className="min-w-0 flex-1 rounded-lg border border-white/10 bg-[#1a1a1e] px-2.5 py-1.5 text-[13px] font-medium text-zinc-50 outline-none focus:border-[#2dd4bf]/60"
                        />
                        <button
                          type="button"
                          disabled={dead || !(titles[it.id] ?? it.title).trim()}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => void saveTitle(it.id)}
                          aria-label={"Simpan judul " + it.id}
                          className={
                            "shrink-0 whitespace-nowrap rounded-lg border px-2 text-[11px] font-semibold transition disabled:opacity-40 sm:px-2.5 sm:text-[12px] " +
                            focusRing +
                            " " +
                            (titleSave[it.id] === "saved"
                              ? "border-emerald-400/50 bg-emerald-400/15 text-emerald-200"
                              : "border-[#2dd4bf]/40 bg-[#2dd4bf]/10 text-[#5eead4] hover:bg-[#2dd4bf]/20")
                          }
                        >
                          {titleSave[it.id] === "saved" ? "✓ Tersimpan" : titleSave[it.id] === "saving" ? "Menyimpan…" : "Simpan Judul"}
                        </button>
                      </div>
                      {titleSave[it.id] === "local" ? (
                        <p className="text-[11px] text-amber-300/90">• Belum disimpan ke server</p>
                      ) : titleSave[it.id] === "error" ? (
                        <p className="text-[11px] text-red-300">Video ini sudah tidak ada di antrean.</p>
                      ) : null}
                      <p className="truncate font-mono text-[11px] text-zinc-500">{it.id}</p>
                      {it.flagged ? <p className="text-[11px] leading-snug text-amber-200/90">Cek dulu: judul mengandung kata sensitif ({it.reason})</p> : null}
                      {mark === "gagal" ? <p className="text-[11px] text-red-300">{itemReasons[it.id] || "Belum bisa dipastikan, coba lagi"}</p> : null}
                      <div className="flex items-center justify-between gap-2">
                        {it.gay ? <span className="shrink-0 text-[10px] uppercase tracking-wide text-zinc-500">gay</span> : null}
                        {isWebSource(it.channel) ? (
                          <span className="min-w-0 truncate text-[11px] text-zinc-500" title={it.at ? wibDateTime(it.at) : ""}>
                            {sourceLabel(it.channel)} · {ago(it.at)}
                          </span>
                        ) : (
                          <a
                            href={it.post ? `https://t.me/${it.channel}/${it.post}` : `https://t.me/s/${it.channel}`}
                            target="_blank"
                            rel="noopener noreferrer nofollow"
                            className="min-w-0 truncate text-[11px] text-zinc-500 hover:text-zinc-300"
                            title={it.at ? wibDateTime(it.at) : ""}
                          >
                            t.me/{it.channel} · {ago(it.at)}
                          </a>
                        )}
                        <span className="shrink-0 rounded-full bg-[#2dd4bf]/10 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-[#5eead4] ring-1 ring-[#2dd4bf]/30">
                          {CATEGORY_NAME[it.category] || it.category || "Videy"}
                        </span>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : null}

          <p className="px-1 text-[12px] text-zinc-500">Link mati, duplikat, dan yang pernah ditolak otomatis disembunyikan.</p>

          <div className="rounded-xl border border-white/[0.07] bg-[#101214] p-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="antrean-cap" className="text-[13px] font-medium text-zinc-200">
                Batas harian otomatis (tanpa batas jumlah; 0 = jeda)
              </label>
              <input
                id="antrean-cap"
                type="number"
                inputMode="numeric"
                min={0}
                max={data?.dailyCapMax || 500}
                value={capDraft}
                onChange={(e) => setCapDraft(e.target.value)}
                className="w-24 rounded-lg border border-white/10 bg-[#1a1a1e] px-2.5 py-1.5 text-[13px] tabular-nums text-zinc-50 outline-none focus:border-[#2dd4bf]/60"
              />
              <button
                type="button"
                disabled={busy !== "" || capDraft === String(data?.dailyCap ?? "")}
                onClick={() => void saveCap()}
                className={`rounded-lg border border-white/10 px-3 py-1.5 text-[13px] text-zinc-200 disabled:opacity-40 ${focusRing}`}
              >
                Simpan
              </button>
            </div>
            <p className="mt-1.5 text-[12px] text-zinc-500">Tanpa batas jumlah per hari sejak 19 Des 2026. Isi 0 untuk menjeda jadwal.</p>
            {data?.channels?.length ? (
              <details className="mt-2 text-[12px] text-zinc-500">
                <summary className="cursor-pointer text-zinc-400">Sumber ({data.channels.length})</summary>
                <ul className="mt-1.5 flex flex-col gap-1">
                  {data.channels.map((c) => (
                    <li key={c.name} className="flex flex-wrap justify-between gap-2">
                      <span>{sourceLabel(c.name)}</span>
                      <span className={c.error ? "text-amber-300" : ""}>
                        {c.error ? "gagal dibaca terakhir" : `oke ${c.lastOk ? ago(c.lastOk) : ""}`} · total {fmt(c.added)}
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </div>
        </>
      )}

      {/* 5-Second "Urungkan" (Undo) Toast */}
      {undoToast ? (
        <div
          key={undoToast.token}
          role="status"
          aria-live="polite"
          className="fixed bottom-16 right-4 z-50 w-[calc(100vw-2rem)] max-w-sm overflow-hidden rounded-xl border border-white/15 bg-[#181a1f] shadow-2xl shadow-black/60 lg:bottom-5 lg:right-5"
        >
          <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
            <div className="flex min-w-0 items-center gap-2">
              <span className={`size-2 shrink-0 rounded-full ${undoToast.kind === "reject" ? "bg-red-400" : "bg-[#2dd4bf]"}`} />
              <span className="truncate text-xs font-medium text-zinc-200">{undoToast.message}</span>
            </div>
            {undoToast.kind === "reject" && undoToast.snapshot ? (
              <button
                type="button"
                onClick={() => void handleUndoReject()}
                className={`shrink-0 rounded-md border border-[#2dd4bf]/35 bg-[#2dd4bf]/15 px-2.5 py-1 text-xs font-semibold text-[#5eead4] hover:bg-[#2dd4bf]/25 ${focusRing}`}
              >
                Urungkan
              </button>
            ) : null}
          </div>
          <div className="h-0.5 w-full bg-white/[0.06]">
            <div
              className={`h-full origin-left ${undoToast.kind === "reject" ? "bg-red-400/80" : "bg-[#2dd4bf]"}`}
              style={{ animation: "kdpUndoShrink 5s linear forwards" }}
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}
