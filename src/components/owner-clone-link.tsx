import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { CLONE_MAX_LINKS, classifyCloneLink, cloneSourceKey, parseCloneInput, type CloneCandidate } from "@/lib/bot/clone-link";
import type { CloneHistory } from "@/lib/clone-link-store";

type Row = { link: string; host: string; status: "berhasil" | "gagal" | "diblokir" | "dilewati" | "diproses"; note: string; title?: string };

const STATUS_COLOR: Record<Row["status"], string> = {
  berhasil: "text-[#2dd4bf]",
  diproses: "text-sky-300",
  gagal: "text-amber-300",
  diblokir: "text-rose-300",
  dilewati: "text-zinc-400",
};

const HISTORY_LABEL: Record<string, string> = {
  cloned: "File ter-clone",
  catalog: "Sudah ada di katalog",
  blocked: "Diblokir",
  "lulu-pending": "Dikirim ke LuluStream",
  processing: "Belum terkonfirmasi",
};

const historyTime = new Intl.DateTimeFormat("id-ID", {
  day: "numeric", month: "short", year: "numeric",
  hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta",
});

/** /pemilik "Clone Link": paste links picked by the owner; the host clones them into his accounts. */
export function OwnerCloneLink({ secret }: { secret: string }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [detail, setDetail] = useState("");
  const [luluNote, setLuluNote] = useState("");
  const [candidates, setCandidates] = useState<CloneCandidate[]>([]);
  const [history, setHistory] = useState<CloneHistory[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [queueBusy, setQueueBusy] = useState(false);
  const [queueNote, setQueueNote] = useState("");
  const allSelected = candidates.length > 0 && candidates.every((item) => selected.has(item.key));

  async function call(body: Record<string, unknown>) {
    const res = await fetch("/api/owner-tools", {
      method: "POST",
      headers: { "content-type": "application/json", "x-online-key": secret },
      body: JSON.stringify(body),
    });
    return { res, data: (await res.json()) as Record<string, unknown> };
  }

  async function checkLulu(quiet = false) {
    try {
      const { res, data } = await call({ action: "clone-lulu-check" });
      if (!res.ok || !data.ok) {
        if (!quiet) setLuluNote(data.error === "forbidden" ? "Kunci salah." : String(data.error || "Gagal cek LuluStream."));
        return;
      }
      const counts = (data.counts || {}) as Record<string, number>;
      if (quiet && !counts.pending && !counts.published && !counts.failed) return;
      setLuluNote(String(data.text || ""));
    } catch {
      if (!quiet) setLuluNote("Koneksi bermasalah.");
    }
  }

  async function loadCandidates(dismiss = false) {
    setQueueBusy(true);
    setQueueNote("");
    try {
      const { res, data } = await call(dismiss
        ? { action: "clone-dismiss", ids: [...selected] }
        : { action: "clone-candidates" });
      if (!res.ok || !data.ok) {
        setQueueNote(data.error === "forbidden" ? "Kunci salah." : "Temuan bot belum bisa dimuat.");
        return;
      }
      setCandidates(Array.isArray(data.items) ? data.items as CloneCandidate[] : []);
      setHistory(Array.isArray(data.history) ? data.history as CloneHistory[] : []);
      setSelected(new Set());
      setQueueNote(typeof data.syncNote === "string" ? data.syncNote : "");
    } catch {
      setQueueNote("Koneksi bermasalah.");
    } finally {
      setQueueBusy(false);
    }
  }

  function addSelected() {
    const input = parseCloneInput(text);
    const pastedKeys = new Set(input.links.map((url) => {
      const { kind, code } = classifyCloneLink(url);
      return cloneSourceKey(kind, code);
    }));
    const extra = candidates.filter((item) => selected.has(item.key) && !pastedKeys.has(item.key));
    if (extra.length + input.links.length + input.dropped > CLONE_MAX_LINKS) {
      setQueueNote("Kurangi pilihan agar totalnya maksimal 50 link.");
      return;
    }
    setText([text.trim(), ...extra.map((item) => item.url)].filter(Boolean).join("\n"));
    setSelected(new Set());
    setQueueNote(extra.length ? `${extra.length} link masuk ke kotak Clone.` : "Link terpilih sudah ada di kotak Clone.");
  }

  useEffect(() => {
    void checkLulu(true);
    void loadCandidates();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [secret]);

  async function submit() {
    if (!text.trim()) {
      setNote("Tempel link dulu.");
      return;
    }
    if (parseCloneInput(text).dropped) {
      setNote("Maksimal 50 link per clone.");
      return;
    }
    setBusy(true);
    setNote("Memproses... (bisa sampai 1-2 menit untuk 50 link)");
    setRows([]);
    setDetail("");
    try {
      const { res, data } = await call({ action: "clone-links", text });
      if (!res.ok || !data.ok) {
        setNote(data.error === "forbidden" ? "Kunci salah." : String(data.error || "Gagal."));
        return;
      }
      setNote(String(data.summary || "Selesai."));
      const result = Array.isArray(data.rows) ? data.rows as Row[] : [];
      setRows(result);
      setDetail(String(data.uploadText || ""));
      const finished = new Set(result.filter((row) => row.status !== "gagal").map((row) => {
        const { kind, code } = classifyCloneLink(row.link);
        return cloneSourceKey(kind, code);
      }));
      setCandidates((previous) => previous.filter((item) => !finished.has(item.key)));
      setSelected(new Set());
      setText(result.filter((row) => row.status === "gagal").map((row) => row.link).join("\n"));
      await loadCandidates();
    } catch {
      setNote("Koneksi bermasalah.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-xl border border-white/[0.07] border-t-[#2dd4bf]/35 bg-[#121215] p-4 min-w-0">
      <p className="text-[12px] text-zinc-400">
        Satu link per baris, maks 50. Vidara, Byse, DoodStream di-clone ke akunmu tanpa upload. Xvideos dan Xhamster dikirim ke LuluStream. Pilih video dari channel/model terverifikasi.
      </p>
      <div className="mt-3 border-t border-white/[0.08] pt-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-medium text-zinc-200">Temuan bot</h2>
          <a
            href="https://github.com/fashfdhgacd/koleksi_dr_pinguinn/actions/workflows/clone-link-collector.yml"
            target="_blank"
            rel="noreferrer"
            className="ml-auto text-[#2dd4bf] underline"
          >
            Riwayat bot
          </a>
          <Button type="button" variant="outline" size="sm" disabled={busy || queueBusy} onClick={() => void loadCandidates()}>
            Muat ulang
          </Button>
        </div>
        {candidates.length ? (
          <>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy || queueBusy}
                onClick={() => setSelected(allSelected ? new Set() : new Set(candidates.map((item) => item.key)))}
              >
                {allSelected ? "Batal pilih semua" : "Pilih semua"}
              </Button>
              <span className="text-zinc-400">{selected.size} dipilih</span>
            </div>
            <ul className="mt-2 max-h-64 space-y-2 overflow-y-auto">
              {candidates.map((item) => (
                <li key={item.key} className="flex min-w-0 items-start gap-2">
                  <label className="flex min-w-0 flex-1 items-start gap-2 break-all text-zinc-300">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={selected.has(item.key)}
                      disabled={busy || queueBusy}
                      onChange={(event) => {
                        const checked = event.currentTarget.checked;
                        setSelected((previous) => {
                          const next = new Set(previous);
                          if (checked) next.add(item.key);
                          else next.delete(item.key);
                          return next;
                        });
                      }}
                    />
                    <span>{item.title || item.url}{item.title ? <span className="block text-zinc-500">{item.url}</span> : null}</span>
                  </label>
                  <a href={item.sourceUrl} target="_blank" rel="noreferrer" className="shrink-0 text-[#2dd4bf] underline">Sumber</a>
                </li>
              ))}
            </ul>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Button type="button" variant="outline" size="sm" disabled={busy || queueBusy || !selected.size} onClick={addSelected}>
                Masukkan terpilih
              </Button>
              <Button type="button" variant="outline" size="sm" disabled={busy || queueBusy || !selected.size} onClick={() => void loadCandidates(true)}>
                Abaikan terpilih
              </Button>
            </div>
          </>
        ) : <p className="mt-2 text-zinc-400">{queueBusy ? "Memuat…" : "Belum ada temuan."}</p>}
        {queueNote ? <p role="status" className="mt-2 text-zinc-400">{queueNote}</p> : null}
        <details className="mt-3 border-t border-white/[0.08] pt-3">
          <summary className="cursor-pointer font-medium text-zinc-200">Riwayat clone</summary>
          {history.length ? (
            <ul className="mt-2 max-h-64 space-y-2 overflow-y-auto">
              {history.map((item) => (
                <li key={item.key} className="min-w-0 break-all rounded-lg border border-white/[0.05] bg-[#0f0f11] px-3 py-2">
                  <div className="text-zinc-300">{item.title || item.url || item.key}</div>
                  {item.title && item.url ? <div className="text-zinc-500">{item.url}</div> : null}
                  <div className="text-zinc-400">
                    {HISTORY_LABEL[item.status] || item.status}
                    {item.id ? " · " + item.id : ""}
                    {" · " + historyTime.format(item.at) + " WIB"}
                  </div>
                </li>
              ))}
            </ul>
          ) : <p className="mt-2 text-zinc-400">{queueBusy ? "Memuat…" : "Belum ada riwayat clone."}</p>}
        </details>
      </div>
      <textarea
        value={text}
        disabled={busy}
        onChange={(e) => setText(e.target.value)}
        placeholder={"https://vidara.to/e/...\nhttps://bysejikuar.com/e/...\nhttps://playmogo.com/e/...\nhttps://www.xvideos.com/video..."}
        className="mt-3 h-36 w-full resize-y rounded-lg border border-white/[0.08] bg-[#0f0f11] p-3 text-xs text-zinc-200"
      />
      <div className="mt-2 flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={busy || queueBusy} onClick={() => void submit()}>
          {busy ? "Memproses..." : "Clone"}
        </Button>
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void checkLulu(false)}>
          Cek LuluStream
        </Button>
      </div>
      {note ? <p className="mt-2 text-xs text-zinc-300">{note}</p> : null}
      {rows.length ? (
        <ul className="mt-2 flex flex-col gap-1.5 text-xs">
          {rows.map((r, i) => (
            <li key={i} className="min-w-0 rounded-lg border border-white/[0.05] bg-[#0f0f11] px-3 py-2">
              <span className={"font-medium " + STATUS_COLOR[r.status]}>{r.status}</span>
              <span className="text-zinc-500"> · {r.host}</span>
              {r.title ? <span className="text-zinc-300"> · {r.title}</span> : null}
              <div className="break-all text-zinc-500">{r.link}</div>
              <div className="text-zinc-400">{r.note}</div>
            </li>
          ))}
        </ul>
      ) : null}
      {detail ? <pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap text-xs text-zinc-500">{detail}</pre> : null}
      {luluNote ? <pre className="mt-2 whitespace-pre-wrap text-xs text-zinc-400">{luluNote}</pre> : null}
    </section>
  );
}
