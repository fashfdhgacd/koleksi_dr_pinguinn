"use client";

import { useEffect, useState } from "react";
import { fmt } from "@/components/owner-dashboard-shared";

/**
 * /pemilik "DomesticVids" section: link to the second site plus its visitors (Cloudflare Web
 * Analytics, last 7 days). Loaded only when the owner opens the section; the server copy is cached
 * 10 minutes. No timers, no polling.
 */

type Row = { key: string; visits: number; views: number };
type Data = { ok: boolean; site?: string; at?: string; days?: Row[]; refs?: Row[]; countries?: Row[]; pages?: Row[]; error?: string; hint?: string };

const SITE = "https://domesticvids.pages.dev";

function Box(props: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-white/[0.05] bg-[#0c0e0f] p-4">
      <h3 className="text-[13px] uppercase tracking-[0.16em] text-zinc-400">{props.title}</h3>
      <div className="mt-3">{props.children}</div>
    </section>
  );
}

function List(props: { rows: Row[]; label?: (k: string) => string }) {
  if (!props.rows.length) return <p className="text-sm text-zinc-500">Belum ada data.</p>;
  const max = Math.max(1, ...props.rows.map((r) => r.visits));
  return (
    <ul className="flex flex-col gap-1.5">
      {props.rows.map((r) => (
        <li key={r.key} className="relative overflow-hidden rounded-md px-2 py-1 text-sm">
          <span className="absolute inset-y-0 left-0 bg-teal-400/10" style={{ width: `${(r.visits / max) * 100}%` }} />
          <span className="relative flex justify-between gap-3">
            <span className="truncate text-zinc-200">{props.label ? props.label(r.key) : r.key || "(langsung / tidak diketahui)"}</span>
            <span className="shrink-0 tabular-nums text-zinc-400">{fmt(r.visits)}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function dayName(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1)).toLocaleDateString("id-ID", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

export function OwnerDomesticVids(props: { secret: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    if (!props.secret) return;
    let live = true;
    setData(null);
    fetch("/api/owner-dv-stats", { headers: { "x-online-key": props.secret }, cache: "no-store" })
      .then((r) => r.json())
      .then((d: Data) => live && setData(d))
      .catch(() => live && setData({ ok: false, error: "busy" }));
    return () => {
      live = false;
    };
  }, [props.secret, nonce]);

  const days = data?.days || [];
  const total = days.reduce((a, r) => a + r.visits, 0);
  const views = days.reduce((a, r) => a + r.views, 0);
  const maxDay = Math.max(1, ...days.map((r) => r.visits));

  return (
    <div className="flex flex-col gap-3">
      <Box title="Situs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <a href={SITE} target="_blank" rel="noopener noreferrer" className="text-sm font-medium text-[#5eead4] underline-offset-2 hover:underline">
            domesticvids.pages.dev ↗
          </a>
          <button type="button" onClick={() => setNonce((n) => n + 1)} className="rounded-md border border-white/10 px-2.5 py-1 text-xs text-zinc-300 hover:bg-white/[0.04]">
            Muat ulang
          </button>
        </div>
        <p className="mt-2 text-xs text-zinc-500">Update otomatis tiap upload baru (IndoAV, Userbokep, Vidara, Byse). Belum ada iklan.</p>
      </Box>
      {!data ? (
        <p className="px-1 text-sm text-zinc-500">Memuat statistik…</p>
      ) : !data.ok ? (
        <p className="px-1 text-sm text-amber-300">Statistik belum bisa dimuat ({data.error}{data.hint ? `: ${data.hint}` : ""}).</p>
      ) : (
        <>
          <Box title="7 hari terakhir">
            <div className="flex gap-6">
              <div>
                <div className="text-2xl font-semibold tabular-nums text-zinc-100">{fmt(total)}</div>
                <div className="text-xs text-zinc-500">kunjungan</div>
              </div>
              <div>
                <div className="text-2xl font-semibold tabular-nums text-zinc-100">{fmt(views)}</div>
                <div className="text-xs text-zinc-500">halaman dibuka</div>
              </div>
            </div>
            <ul className="mt-3 flex flex-col gap-1">
              {days.map((r) => (
                <li key={r.key} className="flex items-center gap-2 text-xs">
                  <span className="w-24 shrink-0 text-zinc-400">{dayName(r.key)}</span>
                  <span className="h-2 rounded bg-teal-400/60" style={{ width: `${(r.visits / maxDay) * 60}%` }} />
                  <span className="tabular-nums text-zinc-300">{fmt(r.visits)}</span>
                </li>
              ))}
            </ul>
          </Box>
          <Box title="Datang dari">
            <List rows={data.refs || []} />
          </Box>
          <Box title="Negara">
            <List rows={data.countries || []} />
          </Box>
          <Box title="Halaman teratas">
            <List rows={data.pages || []} />
          </Box>
          <p className="px-1 text-[11px] text-zinc-600">Sumber: Cloudflare Web Analytics · disimpan 10 menit.</p>
        </>
      )}
    </div>
  );
}
