"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { CATEGORY_LIST } from "@/lib/catalog/categories";
import { MAIN_SITE } from "@/lib/satelit/config";

// Ambil link: same category list as the rest of the site (plus "Semua" and "Terbaru").
const CATS = [
  { slug: "", label: "Semua" },
  { slug: "terbaru", label: "Terbaru" },
  ...CATEGORY_LIST.map((c) => ({ slug: c.slug, label: c.label })),
];

/**
 * part "main": Tambah video + Ambil link. part "upload": Tambah video only (Video > Katalog).
 * part "share": Ambil link only (Video > Alat & Videy). part "poster": Poster video.
 * Uploads always go to koleksidrpinguin.com only (satellite checkboxes removed in the redesign).
 */

/** Link per request saat Simpan batch (batas memori Worker). */
const UPLOAD_CHUNK_LINKS = 15;

/**
 * Potong teks upload jadi beberapa bagian berisi paling banyak `max` link. Baris tanpa link
 * (judul di atas link, "Kategori:", dll.) ikut ke link sesudahnya; sisa di akhir ikut bagian terakhir.
 */
export function splitUploadText(text: string, max: number): string[] {
  const lines = String(text || "").split(/\r?\n/);
  const header: string[] = [];
  const chunks: string[][] = [];
  let cur: string[] = [];
  let count = 0;
  let pending: string[] = [];
  let seenLink = false;
  for (const line of lines) {
    const n = (line.match(/https?:\/\//gi) || []).length;
    if (!n) {
      if (!seenLink && /^\s*(?:kategori|category)\s*:/i.test(line)) header.push(line);
      else pending.push(line);
      continue;
    }
    seenLink = true;
    if (count > 0 && count + n > max) {
      chunks.push(cur);
      cur = [];
      count = 0;
    }
    cur.push(...pending, line);
    pending = [];
    count += n;
  }
  cur.push(...pending);
  if (cur.some((l) => l.trim())) chunks.push(cur);
  if (!chunks.length) return [String(text || "")];
  return chunks.map((c) => [...header, ...c].join("\n").trim());
}

export function OwnerTools({ secret, part = "main" }: { secret: string; part?: "main" | "upload" | "share" | "poster" }) {
  const [cat, setCat] = useState("");
  const [shareText, setShareText] = useState("");
  const [shareNote, setShareNote] = useState("");
  const [shareBusy, setShareBusy] = useState(false);
  const [uploadText, setUploadText] = useState("");
  // "" = otomatis dari judul (bot detectCategory). Pilihan manual selalu menang.
  const [uploadCat, setUploadCat] = useState("");
  const [uploadNote, setUploadNote] = useState("");
  const [uploadBusy, setUploadBusy] = useState(false);
  const [posterId, setPosterId] = useState("");
  const [posterUrl, setPosterUrl] = useState("");
  const [posterNote, setPosterNote] = useState("");
  const [posterBusy, setPosterBusy] = useState(false);

  async function grab(count: number) {
    setShareBusy(true);
    setShareNote("");
    try {
      const res = await fetch("/api/owner-tools", {
        method: "POST",
        headers: { "content-type": "application/json", "x-online-key": secret },
        body: JSON.stringify({ action: "share", count, category: cat }),
      });
      const data = (await res.json()) as { ok?: boolean; count?: number; text?: string; error?: string; reset?: boolean };
      if (!res.ok || !data.ok) {
        setShareNote(data.error === "forbidden" ? "Kunci salah." : "Gagal ambil link.");
        return;
      }
      setShareText(data.text || "");
      setShareNote(`${data.count || 0} link${data.reset ? " · pool hari ini habis, mulai ulang" : ""}`);
    } catch {
      setShareNote("Koneksi bermasalah.");
    } finally {
      setShareBusy(false);
    }
  }

  async function copyShare() {
    if (!shareText) return;
    try {
      await navigator.clipboard.writeText(shareText);
      setShareNote("Tersalin.");
    } catch {
      setShareNote("Gagal salin. Blok teks bisa dipilih manual.");
    }
  }

  async function upload() {
    const text = uploadText.trim();
    if (!text) {
      setUploadNote("Tempel link dulu.");
      return;
    }
    // Batch besar dipotong otomatis (Dec 30, 2026): satu request yang mengolah puluhan link sekaligus
    // membuat Worker kehabisan memori (503 -> "Koneksi bermasalah"). Judul tetap ikut link-nya.
    const chunks = splitUploadText(text, UPLOAD_CHUNK_LINKS);
    setUploadBusy(true);
    setUploadNote(chunks.length > 1 ? `Memproses ${chunks.length} bagian…` : "Memproses. Video tayang di jadwal berikutnya (12.05/18.05/00.05/06.05 WIB).");
    const notes: string[] = [];
    // Satu batch = satu deploy (Jan 1, 2027, hemat CPU): bagian selain yang terakhir di-commit dengan
    // [skip ci]; kalau bagian terakhir tidak membuat apa-apa atau batch berhenti di tengah, deploy sekali.
    let pendingDeploy = false;
    const flushDeploy = async () => {
      if (!pendingDeploy) return;
      pendingDeploy = false;
      try {
        await fetch("/api/owner-tools", {
          method: "POST",
          headers: { "content-type": "application/json", "x-online-key": secret },
          body: JSON.stringify({ action: "upload-deploy" }),
        });
      } catch {
        /* deploy terjadwal tetap menyusul */
      }
    };
    try {
      for (let i = 0; i < chunks.length; i++) {
        const deferDeploy = i < chunks.length - 1;
        if (chunks.length > 1) setUploadNote([...notes, `⏳ Bagian ${i + 1}/${chunks.length}…`].join("\n\n"));
        let res: Response | null = null;
        let data: { ok?: boolean; text?: string; error?: string; created?: number } = {};
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            res = await fetch("/api/owner-tools", {
              method: "POST",
              headers: { "content-type": "application/json", "x-online-key": secret },
              body: JSON.stringify({
                action: "upload",
                text: chunks[i],
                category: uploadCat,
                sites: [MAIN_SITE],
                deferDeploy,
              }),
            });
            data = ((await res.json().catch(() => null)) || {}) as typeof data;
            if (res.ok || res.status === 403) break;
          } catch {
            res = null;
          }
        }
        if (!res || !res.ok || !data.ok) {
          const rest = chunks.slice(i).join("\n");
          setUploadText(rest);
          await flushDeploy();
          const why = data.error === "forbidden" ? "Kunci salah." : !res ? "Koneksi bermasalah." : "Gagal tambah.";
          setUploadNote(
            [...notes, `⚠️ Bagian ${i + 1}/${chunks.length}: ${why} Sisa link dibiarkan di kotak, tekan Simpan batch lagi.`].join("\n\n"),
          );
          return;
        }
        notes.push(chunks.length > 1 ? `Bagian ${i + 1}/${chunks.length}\n${data.text || "Selesai."}` : data.text || "Selesai.");
        if (Number(data.created || 0) > 0) pendingDeploy = deferDeploy;
      }
      await flushDeploy();
      setUploadNote(notes.join("\n\n"));
      setUploadText("");
    } finally {
      setUploadBusy(false);
    }
  }

  async function savePoster() {
    const id = posterId.trim();
    const url = posterUrl.trim();
    if (!id || !url) {
      setPosterNote("Isi ID video dan URL poster (https).");
      return;
    }
    setPosterBusy(true);
    setPosterNote("Menyimpan poster…");
    try {
      const res = await fetch("/api/owner-tools", {
        method: "POST",
        headers: { "content-type": "application/json", "x-online-key": secret },
        body: JSON.stringify({ action: "set-poster", id, url }),
      });
      const data = (await res.json()) as { ok?: boolean; text?: string; error?: string };
      if (!res.ok || !data.ok) {
        const err = data.error || "";
        if (err === "forbidden") setPosterNote("Kunci salah.");
        else if (err === "bad_id") setPosterNote("ID tidak valid.");
        else if (err === "bad_url") setPosterNote("URL harus https langsung ke gambar (bukan /api/*-thumb).");
        else setPosterNote("Gagal simpan poster.");
        return;
      }
      setPosterNote(data.text || "Tersimpan.");
      setPosterUrl("");
    } catch {
      setPosterNote("Koneksi bermasalah.");
    } finally {
      setPosterBusy(false);
    }
  }

  async function refreshPosters() {
    setPosterBusy(true);
    setPosterNote("Refresh poster kosong (Streamtape/Putarin)…");
    try {
      const res = await fetch("/api/owner-tools", {
        method: "POST",
        headers: { "content-type": "application/json", "x-online-key": secret },
        body: JSON.stringify({ action: "refresh-posters", limit: 25 }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        text?: string;
        error?: string;
        filled?: number;
        checked?: number;
      };
      if (!res.ok || !data.ok) {
        setPosterNote(data.error === "forbidden" ? "Kunci salah." : data.text || "Gagal refresh.");
        return;
      }
      setPosterNote(data.text || `Selesai. ${data.filled || 0}/${data.checked || 0} terisi.`);
    } catch {
      setPosterNote("Koneksi bermasalah.");
    } finally {
      setPosterBusy(false);
    }
  }

  if (part === "poster") {
    return (
      <section className="rounded-xl border border-white/[0.07] border-t-[#2dd4bf]/35 bg-[#121215] p-4 min-w-0">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#2dd4bf]">Poster video</h2>
        <div className="mt-3 flex flex-wrap gap-2">
          <input
            value={posterId}
            onChange={(e) => setPosterId(e.target.value)}
            placeholder="ID video"
            className="h-10 min-w-[9rem] flex-1 rounded-lg border border-white/[0.08] bg-[#0f0f11] px-3 text-sm text-zinc-200"
          />
          <input
            value={posterUrl}
            onChange={(e) => setPosterUrl(e.target.value)}
            placeholder="https://…/thumb.jpg"
            className="h-10 min-w-[14rem] flex-[2] rounded-lg border border-white/[0.08] bg-[#0f0f11] px-3 text-sm text-zinc-200"
          />
          <Button type="button" size="sm" disabled={posterBusy} onClick={() => void savePoster()}>
            Simpan poster
          </Button>
          <Button type="button" variant="outline" size="sm" disabled={posterBusy} onClick={() => void refreshPosters()}>
            {posterBusy ? "Memproses..." : "Refresh posters"}
          </Button>
        </div>
        {posterNote ? <pre className="mt-2 whitespace-pre-wrap text-xs text-zinc-400">{posterNote}</pre> : null}
      </section>
    );
  }

  const uploadSection = (
      <section className="rounded-xl border border-white/[0.07] border-t-[#2dd4bf]/35 bg-[#121215] p-4 min-w-0">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#2dd4bf]">Tambah video</h2>
        <div className="mt-3 flex flex-wrap gap-2">
          <select
            value={uploadCat}
            onChange={(e) => setUploadCat(e.target.value)}
            className="h-10 rounded-lg border border-white/[0.08] bg-[#0f0f11] px-3 text-sm text-zinc-200"
          >
            <option value="">Otomatis (dari judul)</option>
            {CATEGORY_LIST.map((c) => (
              <option key={c.slug} value={c.slug}>
                {c.label}
              </option>
            ))}
          </select>
          <Button type="button" size="sm" disabled={uploadBusy} onClick={() => void upload()}>
            {uploadBusy ? "Memproses..." : "Simpan batch"}
          </Button>
        </div>
        <textarea
          value={uploadText}
          onChange={(e) => setUploadText(e.target.value)}
          placeholder={"Judul opsional di atas link\nhttps://tv1.indoav.app/e/..."}
          className="mt-3 h-36 w-full resize-y rounded-lg border border-white/[0.08] bg-[#0f0f11] p-3 text-xs text-zinc-200"
        />
        {uploadNote ? <pre className="mt-2 whitespace-pre-wrap text-xs text-zinc-400">{uploadNote}</pre> : null}
      </section>
  );

  const shareSection = (
      <section className="rounded-xl border border-white/[0.07] border-t-[#2dd4bf]/35 bg-[#121215] p-4 min-w-0">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#2dd4bf]">Ambil link</h2>
        <div className="mt-3 flex flex-wrap gap-2">
          <select
            value={cat}
            onChange={(e) => setCat(e.target.value)}
            className="h-10 rounded-lg border border-white/[0.08] bg-[#0f0f11] px-3 text-sm text-zinc-200"
          >
            {CATS.map((c) => (
              <option key={c.slug || "all"} value={c.slug}>
                {c.label}
              </option>
            ))}
          </select>
          <Button type="button" size="sm" disabled={shareBusy} onClick={() => void grab(10)}>
            10
          </Button>
          <Button type="button" size="sm" disabled={shareBusy} onClick={() => void grab(25)}>
            25
          </Button>
          <Button type="button" size="sm" disabled={shareBusy} onClick={() => void grab(100)}>
            100
          </Button>
          <Button type="button" variant="outline" size="sm" disabled={!shareText} onClick={() => void copyShare()}>
            Salin
          </Button>
        </div>
        {shareNote ? <p className="mt-2 text-xs text-zinc-400">{shareNote}</p> : null}
        <textarea
          readOnly
          value={shareText}
          placeholder="Hasil link muncul di sini."
          className="mt-3 h-40 w-full resize-y rounded-lg border border-white/[0.08] bg-[#0f0f11] p-3 text-xs text-zinc-200"
        />
      </section>
  );

  if (part === "upload") return uploadSection;
  if (part === "share") return shareSection;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {uploadSection}
      {shareSection}
    </div>
  );
}
