import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  extractImportedLinks,
  isLinkImportSource,
  LINK_IMPORT_SOURCES,
  type ImportedLink,
  type LinkImportSource,
} from "@/lib/owner-link-import";

type PageResult = { ok?: boolean; items?: ImportedLink[]; hasMore?: boolean; error?: string };

const fieldClass = "w-full rounded-lg border border-white/[0.08] bg-[#0f0f11] px-3 py-2 text-sm text-zinc-200";

export function OwnerLinkImport({ secret }: { secret: string }) {
  const [source, setSource] = useState<LinkImportSource>("eporner");
  const [amount, setAmount] = useState("100");
  const [pasted, setPasted] = useState("");
  const [links, setLinks] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const request = useRef<AbortController | null>(null);
  const target = Number(amount);
  const validAmount = Number.isSafeInteger(target) && target > 0;

  useEffect(() => () => request.current?.abort(), []);

  async function collect() {
    if (!validAmount || request.current) return;
    const abort = new AbortController();
    request.current = abort;
    const collected = new Map<string, string>();
    setBusy(true);
    setNote("");
    setLinks([]);
    try {
      for (let page = 1; collected.size < target; page++) {
        const response = await fetch("/api/owner-tools", {
          method: "POST",
          headers: { "content-type": "application/json", "x-online-key": secret },
          body: JSON.stringify({ action: "import-link-page", source, page }),
          signal: abort.signal,
        });
        const data = (await response.json()) as PageResult;
        if (!response.ok || !data.ok || !Array.isArray(data.items)) {
          throw new Error(data.error === "forbidden" ? "Kunci salah." : data.error || "Gagal mengambil daftar link.");
        }

        const before = collected.size;
        for (const item of data.items) {
          if (!collected.has(item.key)) collected.set(item.key, item.url);
          if (collected.size === target) break;
        }
        setLinks([...collected.values()]);
        if (!data.hasMore || collected.size === before) break;
      }
      setNote(collected.size ? collected.size + " dari " + target + " link diambil." : "Tidak ada link video yang cocok dari sumber.");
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

  function collectPasted() {
    if (!validAmount) return;
    const items = extractImportedLinks(source, pasted, target);
    setLinks(items.map((item) => item.url));
    setNote(items.length ? items.length + " link diambil dari teks." : "Tidak ada link video yang cocok di teks.");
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
            <span>Situs sumber</span>
            <select
              value={source}
              onChange={(event) => {
                const value = event.currentTarget.value;
                if (isLinkImportSource(value)) setSource(value);
              }}
              className={fieldClass + " block h-11"}
              disabled={busy}
            >
              {Object.entries(LINK_IMPORT_SOURCES).map(([id, site]) => <option key={id} value={id}>{site.label}</option>)}
            </select>
          </label>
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
            : <Button type="submit" disabled={!validAmount}>Ambil link</Button>}
        </form>
        <details className="mt-4 border-t border-white/[0.08] pt-3">
          <summary className="cursor-pointer text-xs text-zinc-300">Ambil dari teks</summary>
          <label className="mt-2 block space-y-1 text-xs text-zinc-300">
            <span>URL atau HTML dari situs sumber</span>
            <textarea
              value={pasted}
              onChange={(event) => setPasted(event.currentTarget.value)}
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
            {busy ? "Mengambil link… " + links.length + " dari " + target : note}
          </p>
        ) : null}
      </section>
      {links.length ? (
        <section className="space-y-2 rounded-xl border border-white/[0.07] bg-[#121215] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-medium text-zinc-200">Hasil · {links.length} link</h2>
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
