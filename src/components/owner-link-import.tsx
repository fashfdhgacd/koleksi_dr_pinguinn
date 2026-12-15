import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  extractImportedLinks,
  extractUploadLinks,
  isLinkImportSource,
  LINK_IMPORT_SOURCES,
  LINK_UPLOAD_TARGETS,
  type ImportedLink,
  type LinkImportSource,
  type LinkUploadTarget,
} from "@/lib/owner-link-import";

type PageResult = { ok?: boolean; items?: ImportedLink[]; hasMore?: boolean; error?: string };

const fieldClass = "w-full rounded-lg border border-white/[0.08] bg-[#0f0f11] px-3 py-2 text-sm text-zinc-200";
const MAX_PAGES_WITHOUT_NEW_LINKS = 3;

export function OwnerLinkImport({ secret }: { secret: string }) {
  const [source, setSource] = useState<LinkImportSource>("eporner");
  const [uploadTarget, setUploadTarget] = useState<LinkUploadTarget | "">("");
  const [amount, setAmount] = useState("100");
  const [pasted, setPasted] = useState("");
  const [links, setLinks] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [pagesRead, setPagesRead] = useState(0);
  const [note, setNote] = useState("");
  const request = useRef<AbortController | null>(null);
  const target = Number(amount);
  const validAmount = Number.isSafeInteger(target) && target > 0;
  const upload = uploadTarget ? LINK_UPLOAD_TARGETS[uploadTarget] : null;
  const autoSource = upload ? upload.autoSource : source;

  useEffect(() => () => request.current?.abort(), []);

  async function collect() {
    if (!autoSource || !validAmount || request.current) return;
    const abort = new AbortController();
    request.current = abort;
    const collected = new Map<string, string>();
    let pagesWithoutNewLinks = 0;
    const label = LINK_IMPORT_SOURCES[autoSource].label;
    setBusy(true);
    setNote("");
    setLinks([]);
    setPagesRead(0);
    try {
      for (let page = 1; collected.size < target; page++) {
        const response = await fetch("/api/owner-tools", {
          method: "POST",
          headers: { "content-type": "application/json", "x-online-key": secret },
          body: JSON.stringify({ action: "import-link-page", source: autoSource, page }),
          signal: abort.signal,
        });
        const data = (await response.json().catch(() => null)) as PageResult | null;
        if (!data) throw new Error("Respons panel tidak terbaca (HTTP " + response.status + ").");
        if (!response.ok || !data.ok || !Array.isArray(data.items)) {
          throw new Error(data.error === "forbidden" ? "Kunci salah." : data.error || "Gagal mengambil daftar link.");
        }

        const before = collected.size;
        for (const item of data.items) {
          if (!collected.has(item.key)) collected.set(item.key, item.url);
          if (collected.size === target) break;
        }
        setLinks([...collected.values()]);
        setPagesRead(page);
        if (!data.hasMore) break;
        pagesWithoutNewLinks = collected.size === before ? pagesWithoutNewLinks + 1 : 0;
        if (pagesWithoutNewLinks >= MAX_PAGES_WITHOUT_NEW_LINKS) {
          throw new Error(label + " mengirim " + pagesWithoutNewLinks + " halaman berturut-turut tanpa link baru.");
        }
      }
      setNote(collected.size ? collected.size + " dari " + target + " link diambil." : "Tidak ada URL video yang terbaca dari daftar " + label + ".");
    } catch (err) {
      if (abort.signal.aborted) {
        setNote("Pengambilan dihentikan. " + collected.size + " link tersedia.");
      } else {
        setNote((collected.size ? collected.size + " link tersedia. " : "") +
          (err instanceof Error ? err.message : "Koneksi bermasalah."));
      }
    } finally {
      request.current = null;
      setBusy(false);
    }
  }

  function linksFromInput(input: string, limit?: number) {
    return uploadTarget ? extractUploadLinks(uploadTarget, input, limit) : extractImportedLinks(source, input, limit);
  }

  function collectPasted() {
    if (!validAmount) return;
    const items = linksFromInput(pasted, target);
    setLinks(items.map((item) => item.url));
    if (upload) {
      setNote(items.length ? items.length + " link cocok untuk " + upload.label + "." : "Tidak ada link yang sesuai daftar host " + upload.label + ".");
    } else {
      setNote(items.length ? items.length + " link diambil dari teks." : "Tidak ada link video yang cocok di teks.");
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(links.join("\n"));
      setNote(links.length + " link disalin.");
    } catch {
      setNote("Gagal menyalin. Pilih teks di kotak hasil untuk menyalin manual.");
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <section className="rounded-xl border border-white/[0.07] border-t-[#2dd4bf]/35 bg-[#121215] p-4">
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void collect();
          }}
        >
          <label className="min-w-28 flex-1 space-y-1 text-xs text-zinc-300">
            <span>Tujuan URL</span>
            <select
              aria-label="Tujuan URL"
              value={uploadTarget}
              onChange={(event) => {
                const value = event.currentTarget.value;
                if (value && !Object.hasOwn(LINK_UPLOAD_TARGETS, value)) return;
                setUploadTarget(value as LinkUploadTarget | "");
                setLinks([]);
                setNote("");
              }}
              className={fieldClass + " block h-11"}
              disabled={busy}
            >
              <option value="">Daftar halaman</option>
              {Object.entries(LINK_UPLOAD_TARGETS).map(([id, site]) => <option key={id} value={id}>{site.label}</option>)}
            </select>
          </label>
          {autoSource ? (
            <label className="min-w-28 flex-1 space-y-1 text-xs text-zinc-300">
              <span>Situs sumber</span>
              <select
                aria-label="Situs sumber"
                value={autoSource}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  if (!isLinkImportSource(value)) return;
                  setSource(value);
                  setLinks([]);
                  setNote("");
                }}
                className={fieldClass + " block h-11"}
                disabled={busy}
              >
                {Object.entries(LINK_IMPORT_SOURCES)
                  .filter(([id]) => !upload || id === autoSource)
                  .map(([id, site]) => <option key={id} value={id}>{site.label}</option>)}
              </select>
            </label>
          ) : null}
          <label className="w-28 space-y-1 text-xs text-zinc-300">
            <span>Jumlah link</span>
            <Input
              type="number"
              min={1}
              step={1}
              required
              inputMode="numeric"
              value={amount}
              onChange={(event) => setAmount(event.currentTarget.value)}
              disabled={busy}
              className={fieldClass}
            />
          </label>
          {busy
            ? <Button type="button" variant="outline" onClick={() => request.current?.abort()}>Berhenti</Button>
            : autoSource ? <Button type="submit" disabled={!validAmount}>Ambil link</Button> : null}
        </form>
        {upload ? <p className="mt-3 text-xs text-zinc-400">{upload.summary}</p> : null}
        <details key={uploadTarget} open={autoSource === null || undefined} className="mt-4 border-t border-white/[0.08] pt-3">
          <summary className="cursor-pointer text-xs text-zinc-300">Ambil dari teks</summary>
          <label className="mt-2 block space-y-1 text-xs text-zinc-300">
            <span>Salinan daftar video, URL, atau HTML dari situs sumber</span>
            <textarea
              aria-label="Salinan daftar video, URL, atau HTML dari situs sumber"
              value={pasted}
              onChange={(event) => setPasted(event.currentTarget.value)}
              onPaste={(event) => {
                const html = event.clipboardData.getData("text/html");
                if (!html) return;
                const urls = linksFromInput(html).map((item) => item.url);
                if (!urls.length) return;
                event.preventDefault();
                const field = event.currentTarget;
                setPasted([
                  field.value.slice(0, field.selectionStart).trimEnd(),
                  urls.join("\n"),
                  field.value.slice(field.selectionEnd).trimStart(),
                ].filter(Boolean).join("\n"));
              }}
              className={fieldClass + " block min-h-20 resize-y"}
              disabled={busy}
            />
          </label>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mt-2"
            disabled={busy || !validAmount || !pasted.trim()}
            onClick={collectPasted}
          >
            Ambil link dari teks
          </Button>
        </details>
        {busy || note ? (
          <p role="status" className="mt-3 text-xs text-zinc-400">
            {busy ? "Mengambil link… " + links.length + " dari " + target + " · " + pagesRead + " halaman dibaca" : note}
          </p>
        ) : null}
      </section>
      {links.length ? (
        <section className="space-y-2 rounded-xl border border-white/[0.07] bg-[#121215] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-medium text-zinc-200">
              Hasil · {links.length} {upload ? "link untuk " + upload.label : "URL halaman video"}
            </h2>
            <Button type="button" variant="outline" size="sm" onClick={() => void copy()}>Salin semua</Button>
          </div>
          <textarea
            aria-label="Hasil import link"
            readOnly
            value={links.join("\n")}
            className={fieldClass + " h-60 resize-y whitespace-pre font-mono text-xs"}
          />
        </section>
      ) : null}
    </div>
  );
}
