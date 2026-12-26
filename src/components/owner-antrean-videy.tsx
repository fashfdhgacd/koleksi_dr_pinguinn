"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fmt, ownerToast, wibDateTime } from "@/components/owner-dashboard-shared";
import { APPROVE_CHUNK, REVIEW_SIZES } from "@/lib/videy-antrean/decide.js";

/**
 * /pemilik tab "Antrean Videy": links the collector bot found on public Telegram channels.
 * Separate from Kiriman penonton, held uploads and normal uploads. Nothing here is public until
 * approved. Videy has no poster image, so each card previews the video file itself straight from
 * cdn.videy.co (a frame at 2s, loaded only when the card is on screen, never through our Worker).
 * A preview that decodes is proof the file is alive. A 30s timeout is unverified (not Mati).
 * Only a real media error may mark the file Mati, never a Worker-only check.
 */

type Item = {
  id: string;
  num?: number;
  title: string;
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

/**
 * Title drafts typed by the owner, kept in this browser's localStorage per Videy id, so a refresh
 * right after typing never loses them. Each draft is also saved to D1 (action "save-title");
 * synced = D1 confirmed that exact text. Drafts are removed once the item is approved/rejected.
 */
const TITLE_DRAFT_PREFIX = "kdp:antrean-videy:title:";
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

async function call<T>(secret: string, body: Record<string, unknown>): Promise<T | null> {
  try {
    const res = await fetch("/api/antrean-videy", {
      method: "POST",
      headers: { "content-type": "application/json", "x-online-key": secret },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    const data = (await res.json().catch(() => null)) as T | null;
    return data;
  } catch {
    return null;
  }
}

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
      dead: { total: Math.max(0, c.dead.total - 1), today: Math.max(0, c.dead.today - 1) },
    }));
    setNote("Pratinjau hidup, dikembalikan ke antrean.");
  }

  async function restore(row: HistoryItem) {
    if (!window.confirm(`Kembalikan "${row.title || row.id}" ke antrean?`)) return;
    setBusy(row.id);
    setNote("");
    const d = await call<{ ok?: boolean; results?: { id: string; status: "ok" | "mati" | "gagal"; hint?: string }[] }>(secret, {
      action: "restore",
      ids: [row.id],
    });
    setBusy("");
    const r = d?.results?.[0];
    if (!d?.ok || !r) {
      setError("Gagal mengembalikan video.");
      return;
    }
    if (r.status === "ok") {
      setItems((cur) => cur.filter((it) => it.id !== row.id));
      setCounts((c) => {
        const next = { ...c, [row.status]: { total: Math.max(0, c[row.status].total - 1), today: Math.max(0, c[row.status].today - 1) } };
        return next;
      });
      const msg = r.hint === "alive" ? "Kembali ke antrean (file hidup)." : "Kembali ke antrean, belum bisa dipastikan hidup. Cek pratinjaunya di antrean.";
      setNote(msg);
      ownerToast(msg, "ok");
    } else {
      setError("Gagal mengembalikan, coba lagi nanti.");
    }
  }

  const total = counts[status]?.total || 0;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="px-1 text-[12px] text-zinc-500">
          Hari ini {fmt(counts.approved.today)} disetujui · {fmt(counts.rejected.today)} ditolak · {fmt(counts.dead.today)} mati. Total {fmt(counts.approved.total)} · {fmt(counts.rejected.total)} · {fmt(counts.dead.total)}.
        </p>
        <button type="button" className={btn} disabled={busy === "load"} onClick={() => void load(status, 0, false)}>
          {busy === "load" ? "Memuat…" : "Muat ulang"}
        </button>
      </div>
      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filter riwayat">
        {HISTORY_FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            role="tab"
            aria-selected={status === f.id}
            className={toggleCls(status === f.id)}
            onClick={() => setStatus(f.id)}
          >
            {f.id === "dead" ? "Mati (dibuang bot)" : f.label} {fmt(counts[f.id].total)}
          </button>
        ))}
      </div>
      {error ? <p className="mt-2 text-[13px] text-red-400">{error}</p> : null}
      {note ? <p className="mt-2 text-[13px] text-zinc-400">{note}</p> : null}
      {!loaded && !error ? <p className="mt-3 text-sm text-zinc-400">Memuat…</p> : null}
      {loaded && !items.length ? <p className="mt-3 text-sm text-zinc-400">Belum ada.</p> : null}
      {items.length ? (
        <ul className="mt-3">
          {items.map((r) => (
            <li key={r.id} className="border-t border-white/[0.06] py-3">
              <div className="flex items-start gap-3">
                <div className="relative h-16 w-[4.5rem] shrink-0 overflow-hidden rounded-lg bg-zinc-900 sm:h-14 sm:w-24">
                  <VideyFrame
                    file={r.file}
                    compact
                    className="absolute inset-0 bg-zinc-900"
                    onReady={r.status === "dead" ? (ok) => ok && void reportAlive(r.id) : undefined}
                  />
                </div>
                <div className="min-w-0 flex-1">
                  {r.watch ? (
                    <a href={r.watch} target="_blank" rel="noopener" className="block">
                      <span className="line-clamp-2 text-[15px] font-medium leading-snug text-zinc-50">{r.title || r.id}</span>
                    </a>
                  ) : (
                    <span className="line-clamp-2 text-[15px] font-medium leading-snug text-zinc-50">{r.title || r.id}</span>
                  )}
                  <p className="mt-1 truncate font-mono text-[12px] text-zinc-500">{r.id}</p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <HistoryBadge status={r.status} />
                    {r.pending ? <span className="text-[12px] leading-snug text-amber-300/80">Menunggu tayang (maks. 1 jam)</span> : null}
                    <span className="text-[12px] leading-snug text-zinc-500">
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
  const [progress, setProgress] = useState(0);
  const pageSize = useRef<number | undefined>(undefined);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [marks, setMarks] = useState<Record<string, Mark>>({});
  const [itemReasons, setItemReasons] = useState<Record<string, string>>({});
  const [playing, setPlaying] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [capDraft, setCapDraft] = useState("");
  const [view, setView] = useState<"antrean" | "riwayat">("antrean");
  const aliveIds = useRef<Set<string>>(new Set());
  const frameSent = useRef<Set<string>>(new Set());
  const titlesRef = useRef<Record<string, string>>({});
  const serverTitles = useRef<Record<string, string>>({});
  const saveTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const savedFlash = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const [titleSave, setTitleSave] = useState<Record<string, "saving" | "saved" | "local" | "error">>({});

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

  const load = useCallback(
    async (b: number, batchSize = pageSize.current) => {
      setError("");
      setBusy("list");
      const d = await call<ListData>(secret, { action: "list", batch: b, batchSize });
      setBusy("");
      if (!d?.ok) {
        setError("Gagal memuat antrean.");
        return;
      }
      setData(d);
      setItems(d.items);
      pageSize.current = d.batchSize;
      setBatch(d.batch);
      setCapDraft(String(d.dailyCap));
      serverTitles.current = Object.fromEntries(d.items.map((i) => [i.id, i.title]));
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
      // Pre-tick only items without a yellow note; flagged ones must be ticked by hand.
      setSel(new Set(d.items.filter((i) => !i.flagged).map((i) => i.id)));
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

  const saveTitleRef = useRef<(id: string) => Promise<void>>(async () => {});
  const saveTitle = useCallback(
    async (id: string) => {
      const timer = saveTimers.current[id];
      if (timer) clearTimeout(timer);
      delete saveTimers.current[id];
      const typed = titlesRef.current[id] ?? "";
      const title = typed.trim();
      if (!title) return;
      if (title === (serverTitles.current[id] ?? "").trim() && readTitleDraft(id)?.synced !== false) {
        writeTitleDraft(id, typed, true);
        return;
      }
      setTitleSave((m) => ({ ...m, [id]: "saving" }));
      const d = await call<{ ok?: boolean; title?: string; flagged?: boolean; reason?: string; error?: string }>(secret, {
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
        if (d.flagged) setItems((cur) => cur.map((it) => (it.id === id && !it.flagged ? { ...it, flagged: true, reason: d.reason || it.reason } : it)));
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
        return;
      }
      // Item already approved/rejected elsewhere: drop the stale draft.
      if (d?.error === "not_in_queue") clearTitleDraft(id);
      // Otherwise the draft stays unsynced in localStorage and is retried on the next load.
      setTitleSave((m) => ({ ...m, [id]: d?.error === "not_in_queue" ? "error" : "local" }));
    },
    [secret],
  );

  saveTitleRef.current = saveTitle;

  function editTitle(id: string, value: string) {
    titlesRef.current = { ...titlesRef.current, [id]: value };
    writeTitleDraft(id, value, false);
    setTitles((t) => ({ ...t, [id]: value }));
    setTitleSave((m) => ({ ...m, [id]: "local" }));
    if (saveTimers.current[id]) clearTimeout(saveTimers.current[id]);
    saveTimers.current[id] = setTimeout(() => void saveTitle(id), 600);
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

  async function approve() {
    if (!selected.length) return;
    setProgress(0);
    setBusy("approve");
    setNote("");
    let ok = 0;
    let mati = 0;
    let gagal = 0;
    const reasons: Record<string, string> = {};
    const nextMarks: Record<string, Mark> = { ...marks };
    const doneIds = new Set<string>();
    for (let i = 0; i < selected.length; i += APPROVE_CHUNK) {
      const chunk = selected.slice(i, i + APPROVE_CHUNK);
      const d = await call<{ ok?: boolean; results?: { id: string; status: "ok" | "mati" | "gagal" | "retry"; text?: string }[] }>(secret, {
        action: "approve",
        items: chunk.map((it) => ({ id: it.id, title: (titles[it.id] ?? it.title).trim() || it.title })),
        aliveIds: chunk.map((it) => it.id).filter((id) => aliveIds.current.has(id)),
      });
      setProgress(i + chunk.length);
      const results = d?.results || [];
      if (!results.length) {
        // Timeout / empty body: not a failure, and the items stay in the queue for a retry.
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
        } else if (r.status === "mati") {
          mati += 1;
          nextMarks[r.id] = "mati";
          reasons[r.id] = r.text || "Mati";
        } else {
          gagal += 1;
          nextMarks[r.id] = "gagal";
          reasons[r.id] = r.text || (r.status === "retry" ? "Belum bisa dipastikan, coba lagi" : "Gagal, coba lagi");
        }
      }
    }
    doneIds.forEach((id) => clearTitleDraft(id));
    setMarks(nextMarks);
    setItemReasons(reasons);
    setItems((cur) => cur.filter((it) => !doneIds.has(it.id)));
    setSel((cur) => new Set([...cur].filter((id) => !doneIds.has(id) && nextMarks[id] !== "mati")));
    setData((d) => (d ? { ...d, pending: Math.max(0, d.pending - ok - mati), approvedToday: d.approvedToday + ok } : d));
    setBusy("");
    const parts = [`${ok} masuk katalog`, mati ? `${mati} mati (tidak ditayangkan)` : "", gagal ? `${gagal} belum selesai, coba lagi` : ""].filter(Boolean);
    setNote(parts.join(", ") + ".");
    ownerToast(parts.join(", ") + ".", gagal ? "error" : "ok");
  }

  async function reject() {
    if (!selected.length) return;
    if (!window.confirm(`Tolak ${selected.length} video? Video yang ditolak tidak akan muncul lagi.`)) return;
    setBusy("reject");
    const ids = selected.map((i) => i.id);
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
    setData((d) => (d ? { ...d, pending: Math.max(0, d.pending - removed) } : d));
    setBusy("");
    setNote(`${removed} ditolak.`);
  }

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
  const lastBatch = data ? data.pending - (data.batches - 1) * size : 0;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-2 px-1">
        <div>
          <h2 className="text-[15px] font-semibold tracking-tight text-zinc-50">Antrean Videy</h2>
          <p className="text-[12px] text-zinc-500">
            {data ? `${fmt(data.pending)} menunggu · ${size} per batch · hari ini masuk ${fmt(data.today)} · disetujui hari ini ${fmt(data.approvedToday)}` : "Memuat…"}
          </p>
        </div>
        {view === "antrean" ? (
          <div className="flex flex-wrap gap-2">
            <select
              aria-label="Jumlah video per batch"
              disabled={busy !== "" || !data}
              value={size}
              onChange={(e) => void load(1, Number(e.target.value))}
              className={`rounded-lg border border-white/10 bg-[#1a1a1e] px-2 py-1.5 text-[13px] text-zinc-200 ${focusRing}`}
            >
              {REVIEW_SIZES.map((n) => <option key={n} value={n}>{n} per batch</option>)}
            </select>
            <button
              type="button"
              onClick={() => void load(batch)}
              disabled={busy !== ""}
              className={`rounded-lg border border-white/10 px-3 py-1.5 text-[13px] text-zinc-200 disabled:opacity-50 ${focusRing}`}
            >
              Muat ulang
            </button>
            <button
              type="button"
              onClick={() => void startCollector()}
              disabled={busy !== ""}
              className={`rounded-lg border border-[#2dd4bf]/40 px-3 py-1.5 text-[13px] text-[#5eead4] disabled:opacity-50 ${focusRing}`}
            >
              {busy === "start" ? "Menjadwalkan…" : "Jalankan bot"}
            </button>
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap gap-1.5 px-1" role="tablist" aria-label="Tampilan Antrean Videy">
        <button type="button" role="tab" aria-selected={view === "antrean"} className={toggleCls(view === "antrean")} onClick={() => setView("antrean")}>
          Antrean{data ? ` ${fmt(data.pending)}` : ""}
        </button>
        <button type="button" role="tab" aria-selected={view === "riwayat"} className={toggleCls(view === "riwayat")} onClick={() => setView("riwayat")}>
          Riwayat
        </button>
      </div>

      {view === "riwayat" ? <HistoryPanel secret={secret} /> : (
      <>

      {data && data.batches > 1 ? (
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Batch">
          {Array.from({ length: data.batches }, (_, i) => i + 1).map((b) => (
            <button
              key={b}
              type="button"
              role="tab"
              aria-selected={b === batch}
              disabled={busy !== ""}
              onClick={() => void load(b)}
              className={`min-h-9 rounded-full border px-3.5 py-1.5 text-[13px] ${focusRing} ${
                b === batch ? "border-[#2dd4bf] bg-[#2dd4bf]/15 font-medium text-[#5eead4]" : "border-white/10 text-zinc-400"
              }`}
            >
              Batch {b} ({b === data.batches ? lastBatch : size})
            </button>
          ))}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 rounded-xl border border-white/[0.07] bg-[#101214] px-3.5 py-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
        <label className="flex items-center gap-2 text-[13px] font-medium text-zinc-200">
          <Check on={allOn} onClick={toggleAll} label="Pilih semua" disabled={!selectable.length} />
          Pilih semua
        </label>
        <span className="text-[13px] tabular-nums text-zinc-400 max-sm:ml-auto">{fmt(selected.length)} dipilih</span>
        <div className="flex w-full gap-2 sm:ml-auto sm:w-auto">
          <button
            type="button"
            disabled={busy !== "" || !selected.length}
            onClick={() => void approve()}
            className={`min-h-10 flex-1 rounded-lg border border-[#2dd4bf] bg-[#2dd4bf] px-3.5 text-[13px] font-semibold text-zinc-950 disabled:opacity-50 sm:flex-none ${focusRing}`}
          >
            {busy === "approve" ? `Diproses ${progress}/${selected.length}` : "Setujui terpilih"}
          </button>
          <button
            type="button"
            disabled={busy !== "" || !selected.length}
            onClick={() => void reject()}
            className={`min-h-10 flex-1 rounded-lg border border-red-400/40 px-3.5 text-[13px] font-semibold text-red-200 disabled:opacity-50 sm:flex-none ${focusRing}`}
          >
            {busy === "reject" ? "Menolak…" : "Tolak terpilih"}
          </button>
        </div>
      </div>

      {error ? <p className="px-1 text-[13px] text-red-400">{error}</p> : null}
      {note ? <p role="status" className="px-1 text-[13px] text-zinc-400">{note}</p> : null}

      {data && !items.length ? <p className="px-1 text-[13px] text-zinc-500">Tidak ada yang menunggu.</p> : null}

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
                    className={"shrink-0 whitespace-nowrap rounded-lg border px-2 text-[11px] font-semibold transition disabled:opacity-40 sm:px-2.5 sm:text-[12px] " + focusRing + " " + (
                      titleSave[it.id] === "saved"
                        ? "border-emerald-400/50 bg-emerald-400/15 text-emerald-200"
                        : "border-[#2dd4bf]/40 bg-[#2dd4bf]/10 text-[#5eead4] hover:bg-[#2dd4bf]/20"
                    )}
                  >
                    {titleSave[it.id] === "saved" ? "✓ Tersimpan" : titleSave[it.id] === "saving" ? "Menyimpan…" : "Simpan Judul"}
                  </button>
                </div>
                {titleSave[it.id] === "local" ? (
                  <p className="text-[11px] text-zinc-500">Tersimpan di HP/browser ini, belum di server.</p>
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
    </div>
  );
}
