"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { fmt, ownerToast, wibDateTime } from "@/components/owner-dashboard-shared";

/**
 * /pemilik tab "Antrean Videy": links the collector bot found on public Telegram channels.
 * Separate from Kiriman penonton, held uploads and normal uploads. Nothing here is public until
 * approved. Cards show the frame the bot grabbed (/thumb/<id>); a tap plays the file inline,
 * streamed straight from cdn.videy.co (not through our Worker).
 */

type Item = {
  id: string;
  title: string;
  caption: string;
  channel: string;
  post: number;
  at: number;
  category: string;
  flagged: boolean;
  reason: string;
  file: string;
  thumb: string;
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

const focusRing = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2dd4bf]";
const CATEGORY_NAME: Record<string, string> = { videy: "Videy", jilbab: "Jilbab", ojol: "Ojol", hotel: "Hotel", selingkuh: "Selingkuh" };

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

export function OwnerAntreanVidey({ secret }: { secret: string }) {
  const [data, setData] = useState<ListData | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [batch, setBatch] = useState(1);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [marks, setMarks] = useState<Record<string, Mark>>({});
  const [playing, setPlaying] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [capDraft, setCapDraft] = useState("");

  const load = useCallback(
    async (b: number) => {
      setError("");
      const d = await call<ListData>(secret, { action: "list", batch: b });
      if (!d?.ok) {
        setError("Gagal memuat antrean.");
        return;
      }
      setData(d);
      setItems(d.items);
      setBatch(d.batch);
      setCapDraft(String(d.dailyCap));
      setTitles(Object.fromEntries(d.items.map((i) => [i.id, i.title])));
      // Pre-tick only items without a yellow note; flagged ones must be ticked by hand.
      setSel(new Set(d.items.filter((i) => !i.flagged).map((i) => i.id)));
      setMarks({});
      setPlaying("");
    },
    [secret],
  );

  useEffect(() => {
    if (secret) void load(1);
  }, [secret, load]);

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
    setBusy("approve");
    setNote("");
    let ok = 0;
    let mati = 0;
    let gagal = 0;
    const nextMarks: Record<string, Mark> = { ...marks };
    const doneIds = new Set<string>();
    for (let i = 0; i < selected.length; i += 25) {
      const chunk = selected.slice(i, i + 25);
      const d = await call<{ ok?: boolean; results?: { id: string; status: "ok" | "mati" | "gagal" }[] }>(secret, {
        action: "approve",
        items: chunk.map((it) => ({ id: it.id, title: (titles[it.id] ?? it.title).trim() || it.title })),
      });
      const results = d?.results || [];
      if (!results.length) {
        gagal += chunk.length;
        chunk.forEach((it) => (nextMarks[it.id] = "gagal"));
        continue;
      }
      for (const r of results) {
        if (r.status === "ok") {
          ok += 1;
          doneIds.add(r.id);
        } else if (r.status === "mati") {
          mati += 1;
          nextMarks[r.id] = "mati";
        } else {
          gagal += 1;
          nextMarks[r.id] = "gagal";
        }
      }
    }
    setMarks(nextMarks);
    setItems((cur) => cur.filter((it) => !doneIds.has(it.id)));
    setSel((cur) => new Set([...cur].filter((id) => !doneIds.has(id) && nextMarks[id] !== "mati")));
    setData((d) => (d ? { ...d, pending: Math.max(0, d.pending - ok - mati), approvedToday: d.approvedToday + ok } : d));
    setBusy("");
    const parts = [`${ok} masuk katalog`, mati ? `${mati} mati (tidak ditayangkan)` : "", gagal ? `${gagal} gagal, coba lagi` : ""].filter(Boolean);
    setNote(parts.join(", ") + ".");
    ownerToast(parts.join(", ") + ".", gagal ? "error" : "ok");
  }

  async function reject() {
    if (!selected.length) return;
    if (!window.confirm(`Tolak ${selected.length} video? Video yang ditolak tidak akan muncul lagi.`)) return;
    setBusy("reject");
    const ids = selected.map((i) => i.id);
    let removed = 0;
    for (let i = 0; i < ids.length; i += 200) {
      const d = await call<{ ok?: boolean; removed?: number }>(secret, { action: "reject", ids: ids.slice(i, i + 200) });
      if (!d?.ok) {
        setBusy("");
        setError("Gagal menolak.");
        return;
      }
      removed += Number(d.removed) || 0;
    }
    const gone = new Set(ids);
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

  const size = data?.batchSize || 50;
  const lastBatch = data ? data.pending - (data.batches - 1) * size : 0;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-2 px-1">
        <div>
          <h2 className="text-[15px] font-semibold tracking-tight text-zinc-50">Antrean Videy</h2>
          <p className="text-[12px] text-zinc-500">
            {data ? `${fmt(data.pending)} menunggu · ${size} per batch · hari ini masuk ${fmt(data.today)} dari ${fmt(data.dailyCap)} · disetujui hari ini ${fmt(data.approvedToday)}` : "Memuat…"}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load(batch)}
          disabled={busy !== ""}
          className={`rounded-lg border border-white/10 px-3 py-1.5 text-[13px] text-zinc-200 disabled:opacity-50 ${focusRing}`}
        >
          Muat ulang
        </button>
      </div>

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
            {busy === "approve" ? "Memproses…" : "Setujui terpilih"}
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
      {note ? <p className="px-1 text-[13px] text-zinc-400">{note}</p> : null}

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
                    poster={it.thumb}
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
                    <img src={it.thumb} alt="" loading="lazy" decoding="async" className="absolute inset-0 size-full object-cover" />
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
                <input
                  value={titles[it.id] ?? it.title}
                  onChange={(e) => setTitles((t) => ({ ...t, [it.id]: e.target.value }))}
                  disabled={dead}
                  maxLength={120}
                  aria-label="Judul"
                  className="w-full rounded-lg border border-white/10 bg-[#1a1a1e] px-2.5 py-1.5 text-[13px] font-medium text-zinc-50 outline-none focus:border-[#2dd4bf]/60"
                />
                {it.flagged ? <p className="text-[11px] leading-snug text-amber-200/90">Cek dulu: judul mengandung kata sensitif ({it.reason})</p> : null}
                {mark === "gagal" ? <p className="text-[11px] text-red-300">Gagal, coba setujui lagi.</p> : null}
                <div className="flex items-center justify-between gap-2">
                  <a
                    href={it.post ? `https://t.me/${it.channel}/${it.post}` : `https://t.me/s/${it.channel}`}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    className="min-w-0 truncate text-[11px] text-zinc-500 hover:text-zinc-300"
                    title={it.at ? wibDateTime(it.at) : ""}
                  >
                    t.me/{it.channel} · {ago(it.at)}
                  </a>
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
            Batas per hari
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
        <p className="mt-1.5 text-[12px] text-zinc-500">Maks. {data?.dailyCapMax || 500} link baru per hari (hitungan ulang 07.00 WIB). Isi 0 untuk berhenti sementara.</p>
        {data?.channels?.length ? (
          <details className="mt-2 text-[12px] text-zinc-500">
            <summary className="cursor-pointer text-zinc-400">Sumber ({data.channels.length})</summary>
            <ul className="mt-1.5 flex flex-col gap-1">
              {data.channels.map((c) => (
                <li key={c.name} className="flex flex-wrap justify-between gap-2">
                  <span>t.me/{c.name}</span>
                  <span className={c.error ? "text-amber-300" : ""}>
                    {c.error ? "gagal dibaca terakhir" : `oke ${c.lastOk ? ago(c.lastOk) : ""}`} · total {fmt(c.added)}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </div>
    </div>
  );
}
