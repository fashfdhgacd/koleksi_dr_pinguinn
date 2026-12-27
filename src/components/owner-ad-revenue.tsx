"use client";

import { useEffect, useState } from "react";

// "Pendapatan Real 3 Pengiklan" di /pemilik. Membaca file statis /data/ad-revenue.json
// (ditulis GitHub Actions scripts/sync-ad-revenue.mjs tiap 3 jam). Tanpa API, tanpa KV/D1.

type Day = { date: string; impressions?: number; clicks?: number; revenue?: number };
type Net = {
  name?: string;
  status?: string;
  stale?: boolean;
  error?: string | null;
  synced_at?: string | null;
  today_usd?: number;
  yesterday_usd?: number;
  last7d_usd?: number;
  mtd_usd?: number;
  balance_usd?: number | null;
  impressions_today?: number;
  impressions_yesterday?: number;
  impressions_7d?: number;
  ecpm_7d?: number;
  daily?: Day[];
};
type Combined = {
  today_usd?: number;
  yesterday_usd?: number;
  last7d_usd?: number;
  mtd_usd?: number;
  balance_usd?: number | null;
  daily?: Day[];
};
type AdRevenue = {
  updated_at?: string;
  usd_idr?: number;
  combined?: Combined;
  networks?: Record<string, Net>;
};

const ORDER: { key: string; label: string }[] = [
  { key: "trafficstars", label: "TrafficStars" },
  { key: "exoclick", label: "ExoClick" },
  { key: "hilltopads", label: "HilltopAds" },
];

const usd = (n: number | null | undefined) =>
  n == null
    ? "-"
    : "$" +
      new Intl.NumberFormat("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n || 0);
const usd4 = (n: number | null | undefined) =>
  n == null
    ? "-"
    : "$" +
      new Intl.NumberFormat("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 3 }).format(n || 0);
const rp = (n: number | null | undefined, rate: number) =>
  n == null ? "-" : "Rp" + new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format((n || 0) * rate);
const nf = new Intl.NumberFormat("id-ID");

function wib(iso?: string | null): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  return (
    d.toLocaleString("id-ID", {
      timeZone: "Asia/Jakarta",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    }) + " WIB"
  );
}

function shortDate(date: string): string {
  const d = new Date(date + "T00:00:00Z");
  if (Number.isNaN(d.getTime())) return date;
  return d.toLocaleDateString("id-ID", { timeZone: "UTC", day: "numeric", month: "short" });
}

function statusText(n: Net | undefined): { text: string; cls: string } {
  if (!n) return { text: "Belum ada data", cls: "text-zinc-500" };
  if (n.status === "ok" && !n.stale) return { text: "Sinkron OK", cls: "text-emerald-400" };
  if (n.status === "stale" || n.stale) {
    if (n.status === "error" || !n.synced_at) return { text: "Gagal sinkron", cls: "text-rose-400" };
    return { text: "Data lama (sinkron terakhir gagal)", cls: "text-amber-400" };
  }
  return { text: n.status || "-", cls: "text-zinc-400" };
}

export function OwnerAdRevenue({ reloadKey }: { reloadKey?: number }) {
  const [data, setData] = useState<AdRevenue | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    fetch("/data/ad-revenue.json", { cache: "no-cache" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: AdRevenue) => {
        if (!alive) return;
        const ok = !!j && typeof j === "object" && !!j.networks;
        setData(ok ? j : null);
        setFailed(!ok);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [reloadKey]);

  const rate = data?.usd_idr && data.usd_idr > 0 ? data.usd_idr : 18000;
  const c = data?.combined;
  const daily = (c?.daily ?? []).slice().sort((a, b) => a.date.localeCompare(b.date)).slice(-7);
  const maxRev = Math.max(0.0001, ...daily.map((d) => d.revenue || 0));

  return (
    <section
      className="rounded-2xl border border-teal-500/25 bg-gradient-to-br from-teal-500/[0.07] via-zinc-900/90 to-zinc-900/90 p-4 text-zinc-100 sm:p-5"
      aria-label="Pendapatan Real 3 Pengiklan"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="flex items-center gap-2 text-[15px] font-semibold">
          Pendapatan Real 3 Pengiklan
          <span className="size-2 bg-[#2dd4bf]" aria-hidden="true" />
        </h2>
        <span className="text-[13px] text-zinc-400">
          {data ? `Diperbarui ${wib(data.updated_at)}` : failed ? "Data belum tersedia" : "Memuat…"}
        </span>
      </div>

      {data ? (
        <>
          <div className="mt-3 grid grid-cols-2 gap-2 lg:grid-cols-4">
            <Total label="Hari ini" v={c?.today_usd} rate={rate} />
            <Total label="Kemarin" v={c?.yesterday_usd} rate={rate} />
            <Total label="7 hari" v={c?.last7d_usd} rate={rate} />
            <Total label="Bulan ini (MTD)" v={c?.mtd_usd} rate={rate} />
          </div>
          <p className="mt-1.5 text-[12px] text-zinc-500">
            Total TrafficStars + ExoClick + HilltopAds. Hari dihitung per hari UTC. Kurs Rp
            {nf.format(rate)}/USD.
          </p>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[560px] text-[12px] tabular-nums">
              <thead className="text-zinc-400">
                <tr>
                  <th className="py-1 pr-2 text-left font-normal">Pengiklan</th>
                  <th className="px-2 py-1 text-right font-normal">Hari ini</th>
                  <th className="px-2 py-1 text-right font-normal">Kemarin</th>
                  <th className="px-2 py-1 text-right font-normal">7 hari</th>
                  <th className="px-2 py-1 text-right font-normal">MTD</th>
                  <th className="px-2 py-1 text-right font-normal">eCPM 7 hari</th>
                  <th className="py-1 pl-2 text-right font-normal">Saldo</th>
                </tr>
              </thead>
              <tbody>
                {ORDER.map(({ key, label }) => {
                  const n = data.networks?.[key];
                  const st = statusText(n);
                  return (
                    <tr key={key} className="border-t border-white/[0.05] align-top">
                      <td className="py-1.5 pr-2">
                        <span className="font-medium text-zinc-100">{label}</span>
                        <span className={`block text-[11px] ${st.cls}`}>
                          {st.text} · {wib(n?.synced_at)}
                        </span>
                      </td>
                      <td className="px-2 py-1.5 text-right">{usd(n?.today_usd)}</td>
                      <td className="px-2 py-1.5 text-right">{usd(n?.yesterday_usd)}</td>
                      <td className="px-2 py-1.5 text-right">{usd(n?.last7d_usd)}</td>
                      <td className="px-2 py-1.5 text-right font-medium">{usd(n?.mtd_usd)}</td>
                      <td className="px-2 py-1.5 text-right text-zinc-300">{usd4(n?.ecpm_7d)}</td>
                      <td className="py-1.5 pl-2 text-right text-zinc-300">
                        {typeof n?.balance_usd === "number" ? usd(n.balance_usd) : "-"}
                      </td>
                    </tr>
                  );
                })}
                <tr className="border-t border-white/[0.12] font-semibold">
                  <td className="py-1.5 pr-2">Total</td>
                  <td className="px-2 py-1.5 text-right text-[#2dd4bf]">{usd(c?.today_usd)}</td>
                  <td className="px-2 py-1.5 text-right text-[#2dd4bf]">{usd(c?.yesterday_usd)}</td>
                  <td className="px-2 py-1.5 text-right text-[#2dd4bf]">{usd(c?.last7d_usd)}</td>
                  <td className="px-2 py-1.5 text-right text-[#2dd4bf]">{usd(c?.mtd_usd)}</td>
                  <td className="px-2 py-1.5 text-right" />
                  <td className="py-1.5 pl-2 text-right">
                    {typeof c?.balance_usd === "number" ? usd(c.balance_usd) : "-"}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {daily.length ? (
            <ul className="mt-4 flex flex-col gap-1.5">
              <li className="text-[12px] text-zinc-400">Gabungan per hari (7 hari terakhir, UTC)</li>
              {daily
                .slice()
                .reverse()
                .map((d) => (
                  <li key={d.date} className="flex items-center gap-2 text-[13px]">
                    <span className="w-14 shrink-0 text-zinc-400">{shortDate(d.date)}</span>
                    <span className="relative h-2.5 flex-1 rounded-sm bg-white/[0.05]">
                      <span
                        className="absolute inset-y-0 left-0 rounded-sm bg-[#2dd4bf]"
                        style={{ width: `${Math.max(2, ((d.revenue || 0) / maxRev) * 100)}%` }}
                      />
                    </span>
                    <span className="w-14 shrink-0 text-right font-medium">{usd(d.revenue)}</span>
                    <span className="hidden w-24 shrink-0 text-right text-zinc-400 sm:inline">
                      {rp(d.revenue, rate)}
                    </span>
                    <span className="w-20 shrink-0 text-right text-zinc-400">{nf.format(d.impressions || 0)}</span>
                  </li>
                ))}
            </ul>
          ) : null}
        </>
      ) : failed ? (
        <p className="mt-3 text-[13px] text-zinc-400">File data pendapatan 3 pengiklan belum ada.</p>
      ) : null}
    </section>
  );
}

function Total({ label, v, rate }: { label: string; v?: number; rate: number }) {
  return (
    <div className="rounded-md border border-white/[0.06] bg-[#16161a] px-3 py-2">
      <p className="text-[12px] text-zinc-400">{label}</p>
      <p className="mt-0.5 text-lg font-semibold text-[#2dd4bf] tabular-nums">{usd(v)}</p>
      <p className="text-[12px] text-zinc-400 tabular-nums">{rp(v, rate)}</p>
    </div>
  );
}
