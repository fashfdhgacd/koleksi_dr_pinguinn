"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { ownerToast } from "@/components/owner-dashboard-shared";
import {
  COUNTS,
  DEFAULT_COUNT,
  FIXED_TAGS,
  IMAGE_CAP,
  JUSTPASTE_IMAGE_LIMIT,
  JUSTPASTE_ORIGIN,
  USED_STORAGE_KEY,
  formatFixedTags,
  buildPostHtml,
  buildPostPlain,
  htmlLooksSafe,
  mergeUsedIds,
  parseUsedIds,
  pickCopy,
  selectJustpasteBatch,
  serializeUsedIds,
  wibDateLabel,
  type JustpasteItem,
} from "@/lib/justpaste-post";

function readUsed(): string[] {
  try {
    return parseUsedIds(localStorage.getItem(USED_STORAGE_KEY));
  } catch {
    return [];
  }
}

function writeUsed(ids: string[]) {
  try {
    localStorage.setItem(USED_STORAGE_KEY, serializeUsedIds(ids));
  } catch {
    /* quota / private mode: skip memory only */
  }
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

async function copyRich(html: string, plain: string): Promise<boolean> {
  try {
    if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([plain], { type: "text/plain" }),
        }),
      ]);
      return true;
    }
  } catch {
    /* fall through */
  }
  return copyText(html);
}

export function OwnerJustpaste({ secret }: { secret: string }) {
  const [catalog, setCatalog] = useState<JustpasteItem[]>([]);
  const [poolTotal, setPoolTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadNote, setLoadNote] = useState("");
  const [count, setCount] = useState<number>(DEFAULT_COUNT);
  const [skipUsed, setSkipUsed] = useState(true);
  const [usedIds, setUsedIds] = useState<string[]>([]);
  const [variation, setVariation] = useState(0);
  const [note, setNote] = useState("");

  useEffect(() => {
    setUsedIds(readUsed());
    // Start on a different variation each calendar day (WIB), not always the first text.
    const day = Math.floor((Date.now() + 7 * 3600_000) / 86_400_000);
    setVariation(day);
  }, []);

  const load = useCallback(async () => {
    if (!secret) return;
    setLoading(true);
    setLoadNote("");
    try {
      const res = await fetch("/api/owner-tools", {
        method: "POST",
        headers: { "content-type": "application/json", "x-online-key": secret },
        cache: "no-store",
        body: JSON.stringify({ action: "justpaste-latest" }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        items?: JustpasteItem[];
        total?: number;
      };
      if (!res.ok || !data.ok) {
        setCatalog([]);
        setLoadNote(data.error === "forbidden" ? "Kunci salah." : "Gagal memuat video.");
        return;
      }
      const items = Array.isArray(data.items) ? data.items.filter((it) => it && it.id) : [];
      setCatalog(items);
      setPoolTotal(Number(data.total) || items.length);
    } catch {
      setCatalog([]);
      setLoadNote("Koneksi bermasalah.");
    } finally {
      setLoading(false);
    }
  }, [secret]);

  useEffect(() => {
    void load();
  }, [load]);

  const date = wibDateLabel();
  const picked = useMemo(
    () => selectJustpasteBatch(catalog, count, usedIds, skipUsed, variation + 1),
    [catalog, count, usedIds, skipUsed, variation],
  );
  const copy = useMemo(
    () => pickCopy({ count: picked.items.length || count, variation, date, items: picked.items }),
    [picked.items, count, variation, date],
  );
  const html = useMemo(() => (picked.items.length ? buildPostHtml(picked.items, copy) : ""), [picked.items, copy]);
  const plain = useMemo(() => (picked.items.length ? buildPostPlain(picked.items, copy) : ""), [picked.items, copy]);

  function markUsed() {
    if (!picked.items.length) return;
    const next = mergeUsedIds(usedIds, picked.items.map((it) => it.id));
    setUsedIds(next);
    writeUsed(next);
  }

  async function copyHtml() {
    if (!html || !htmlLooksSafe(html)) return;
    const ok = await copyText(html);
    if (ok) {
      markUsed();
      setNote("HTML tersalin. Tempel di justpaste.it (mode HTML). Video batch ini ditandai sudah dipakai di browser ini.");
      ownerToast("HTML tersalin.", "ok");
    } else {
      setNote("Gagal salin otomatis. Blok HTML di bawah bisa dipilih manual, lalu Ctrl+C.");
    }
  }

  async function copyRichHtml() {
    if (!html || !htmlLooksSafe(html)) return;
    const ok = await copyRich(html, plain);
    if (ok) {
      markUsed();
      setNote("Tersalin sebagai teks berformat. Kalau gambar tidak ikut, pakai Salin HTML.");
      ownerToast("Tersalin.", "ok");
    } else {
      setNote("Gagal salin. Pakai Salin HTML, atau pilih teks di kotak HTML.");
    }
  }

  async function copyTitle() {
    if (!copy.title) return;
    const ok = await copyText(copy.title);
    setNote(ok ? "Judul tersalin." : "Gagal salin judul. Blok judul bisa dipilih manual.");
  }

  async function copyTags() {
    const text = formatFixedTags();
    const ok = await copyText(text);
    setNote(ok ? "Enam tag tersalin, dalam urutan wajib." : "Gagal salin tag. Salin manual dari daftar di bawah.");
  }

  function nextVariation() {
    setVariation((n) => n + 1);
    setNote("Judul dan pembuka diganti, dan separuh acak dari daftar video diacak ulang.");
  }

  function nextBatch() {
    if (picked.items.length) {
      const next = mergeUsedIds(usedIds, picked.items.map((it) => it.id));
      setUsedIds(next);
      writeUsed(next);
    }
    setVariation((n) => n + 1);
    setNote("Batch berikutnya: video yang belum dipakai (separuh terbaru + separuh acak), dengan teks yang berbeda.");
  }

  function resetUsed() {
    if (usedIds.length && !window.confirm("Hapus daftar video yang sudah dipakai di browser ini? Postingan berikutnya mulai lagi dari yang terbaru.")) {
      return;
    }
    setUsedIds([]);
    writeUsed([]);
    setVariation((n) => n + 1);
    setNote("Daftar dipakai direset. Postingan berikutnya mulai dari video terbaru.");
  }

  const short = picked.items.length < count && picked.items.length > 0;
  const empty = !loading && !loadNote && catalog.length > 0 && picked.items.length === 0;

  return (
    <section className="rounded-xl border border-white/[0.07] border-t-[#2dd4bf]/35 bg-[#121215] p-4 min-w-0">
      <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#2dd4bf]">Posting Justpaste</h2>
      <p className="mt-1 text-xs text-zinc-500">
        Siapkan HTML untuk ditempel di justpaste.it. Tidak dikirim otomatis; kamu yang terbitkan di akunmu. Gambar hanya
        untuk {IMAGE_CAP} video pertama (batas akun biasa di justpaste adalah {JUSTPASTE_IMAGE_LIMIT} gambar per catatan);
        sisanya judul dan tautan. Tekan Buat ulang kalau mau judul dan pembuka yang lain.
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <label className="flex h-10 items-center gap-2 text-sm text-zinc-200">
          Jumlah
          <select
            value={count}
            onChange={(e) => setCount(Number(e.target.value))}
            className="h-10 rounded-lg border border-white/[0.08] bg-[#0f0f11] px-3 text-sm text-zinc-200"
          >
            {COUNTS.map((n) => (
              <option key={n} value={n}>
                {n} video
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-h-11 items-center gap-2 text-sm text-zinc-200">
          <input
            type="checkbox"
            checked={skipUsed}
            onChange={(e) => setSkipUsed(e.target.checked)}
            className="size-4 accent-[#2dd4bf]"
          />
          Lewati yang sudah dipakai
        </label>
        <Button type="button" variant="outline" size="sm" onClick={nextVariation} disabled={!picked.items.length}>
          Buat ulang
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={nextBatch} disabled={!catalog.length}>
          Batch berikutnya
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={resetUsed} disabled={!usedIds.length}>
          Reset daftar
        </Button>
        <Button type="button" variant="ghost" size="sm" disabled={loading} onClick={() => void load()}>
          {loading ? "Memuat..." : "Muat ulang"}
        </Button>
        <a
          href={JUSTPASTE_ORIGIN}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex h-9 items-center rounded-md px-3 text-xs font-medium text-[#2dd4bf] underline-offset-2 hover:underline"
        >
          Buka justpaste.it
        </a>
      </div>

      <p className="mt-2 text-xs text-zinc-400">
        {loading
          ? "Memuat katalog publik..."
          : loadNote
            ? loadNote
            : empty
              ? "Semua video di katalog publik sudah pernah dipakai. Reset daftar, atau matikan lewati."
              : `${picked.items.length} video siap${short ? ` (kurang dari ${count}, katalog hampir habis)` : ""}${
                  picked.items.length > IMAGE_CAP ? ` · ${IMAGE_CAP} pakai gambar, sisanya tautan` : ""
                }${
                  skipUsed && usedIds.length ? ` · ${usedIds.length} sudah dipakai di browser ini` : ""
                }${picked.leftover ? ` · sisa ${picked.leftover} belum dipakai` : ""}${
                  poolTotal ? ` · dari ${Math.min(catalog.length, poolTotal)} judul publik` : ""
                }${picked.repeated ? " · semua video sudah pernah dipakai, jadi diulang secara acak" : ""}.`}
      </p>

      <div className="mt-3">
        <p className="text-[11px] uppercase tracking-wide text-zinc-500">Judul usulan</p>
        <p className="mt-1 text-sm text-zinc-100">{copy.title}</p>
      </div>

      <div className="mt-3">
        <p className="text-[11px] uppercase tracking-wide text-zinc-500">Tag usulan (wajib, urutan ini)</p>
        <p className="mt-1 text-sm text-zinc-100">{formatFixedTags()}</p>
        <p className="mt-1 text-xs text-zinc-500">
          {FIXED_TAGS.length} tag, batas justpaste. Tempel di kolom tag saat membuat catatan.
        </p>
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={!html} onClick={() => void copyHtml()}>
          Salin HTML
        </Button>
        <Button type="button" variant="outline" size="sm" disabled={!html} onClick={() => void copyRichHtml()}>
          Salin untuk Justpaste
        </Button>
        <Button type="button" variant="outline" size="sm" disabled={!copy.title} onClick={() => void copyTitle()}>
          Salin judul
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => void copyTags()}>
          Salin tag
        </Button>
      </div>
      {note ? <p className="mt-2 text-xs text-zinc-400">{note}</p> : null}

      <label className="mt-3 block text-[11px] uppercase tracking-wide text-zinc-500" htmlFor="justpaste-html">
        HTML (bisa dipilih lalu disalin)
      </label>
      <textarea
        id="justpaste-html"
        readOnly
        value={html}
        placeholder="HTML postingan muncul di sini."
        onFocus={(e) => e.currentTarget.select()}
        className="mt-1 h-36 w-full resize-y rounded-lg border border-white/[0.08] bg-[#0f0f11] p-3 font-mono text-[11px] leading-5 text-zinc-200"
      />

      {picked.items.length ? (
        <div className="mt-4">
          <p className="text-[11px] uppercase tracking-wide text-zinc-500">Pratinjau</p>
          <div
            className="mt-2 max-h-64 overflow-auto rounded-lg border border-white/[0.08] bg-[#0f0f11] p-3 text-sm text-zinc-200 [&_a]:text-[#2dd4bf] [&_a]:underline [&_h2]:mb-2 [&_h2]:text-base [&_h2]:font-semibold [&_h3]:mb-2 [&_h3]:mt-3 [&_h3]:text-sm [&_h3]:font-semibold [&_h3]:text-zinc-300 [&_img]:mb-1 [&_img]:max-w-[320px] [&_p]:mb-3"
            dangerouslySetInnerHTML={{ __html: htmlLooksSafe(html) ? html : "" }}
          />
        </div>
      ) : null}
    </section>
  );
}
