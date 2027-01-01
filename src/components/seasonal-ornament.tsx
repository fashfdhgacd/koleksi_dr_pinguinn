import { useEffect, useState } from "react";
import { usePublicLanguage } from "@/lib/public-ui";

/**
 * Hiasan musiman otomatis (owner, 1 Jan 2027). Semua waktu WIB (UTC+7):
 * - Tahun Baru: 1–31 Januari tiap tahun (hilang sendiri 1 Februari 00.00 WIB).
 * - Imlek: HANYA pada hari Imlek itu (00.00–23.59 WIB), tanggal dari tabel di bawah.
 * Murni tampilan: dipasang setelah halaman jalan (HTML tetap sama di cache), pointer-events: none,
 * tidak menggeser layout, tidak menyentuh player/iklan/popunder. Konfeti/ucapan sekali per sesi.
 */
const CNY: Record<number, [number, number]> = {
  2027: [2, 6],
  2028: [1, 26],
  2029: [2, 13],
  2030: [2, 3],
  2031: [1, 23],
  2032: [2, 11],
  2033: [1, 31],
  2034: [2, 19],
  2035: [2, 8],
};

type Theme = "newyear" | "imlek" | null;

function wibNow() {
  const d = new Date(Date.now() + 7 * 3600_000);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

export function seasonalTheme(now = wibNow()): Theme {
  const cny = CNY[now.y];
  if (cny && now.m === cny[0] && now.day === cny[1]) return "imlek";
  if (now.m === 1) return "newyear";
  return null;
}

const COPY = {
  newyear: { id: "Selamat Tahun Baru", ms: "Selamat Tahun Baru", en: "Happy New Year" },
  imlek: { id: "Gong Xi Fa Cai · Selamat Imlek", ms: "Gong Xi Fa Cai · Selamat Tahun Baru Cina", en: "Happy Lunar New Year" },
} as const;

const PIECES = {
  newyear: ["🎉", "✨", "🎊", "🥳", "⭐", "🎆"],
  imlek: ["🧧", "🏮", "🍊", "✨", "🐐", "🧨"],
} as const;

export function SeasonalOrnament() {
  const language = usePublicLanguage();
  const [theme, setTheme] = useState<Theme>(null);
  const [burst, setBurst] = useState(false);

  useEffect(() => {
    if (/^\/pemilik/.test(window.location.pathname)) return;
    const t = seasonalTheme();
    if (!t) return;
    setTheme(t);
    const key = `kdp-season-${t}-${wibNow().y}`;
    try {
      if (window.sessionStorage.getItem(key)) return;
      window.sessionStorage.setItem(key, "1");
    } catch {
      /* tetap tampil sekali */
    }
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    setBurst(true);
    const off = window.setTimeout(() => setBurst(false), 5200);
    return () => window.clearTimeout(off);
  }, []);

  if (!theme) return null;
  const year = wibNow().y;
  const text = `${COPY[theme][language === "ms" || language === "en" ? language : "id"]}${theme === "newyear" ? ` ${year}` : ""}`;
  const pieces = PIECES[theme];
  const accent = theme === "imlek" ? "#e11d2a" : "#f5c542";

  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-[60] overflow-hidden">
      <style>{`
@keyframes kdpFall{0%{transform:translate3d(0,-10vh,0) rotate(0)}100%{transform:translate3d(var(--dx),110vh,0) rotate(540deg)}}
@keyframes kdpToast{0%{opacity:0;transform:translate(-50%,-8px)}10%,80%{opacity:1;transform:translate(-50%,0)}100%{opacity:0;transform:translate(-50%,-8px)}}
@keyframes kdpSway{0%,100%{transform:rotate(-6deg)}50%{transform:rotate(6deg)}}
`}</style>
      {/* Hiasan sudut (selama musimnya) */}
      <span className="absolute left-1 top-1 text-lg sm:text-2xl" style={{ animation: "kdpSway 3s ease-in-out infinite", transformOrigin: "top center", opacity: 0.9 }}>
        {theme === "imlek" ? "🏮" : "🎆"}
      </span>
      <span className="absolute right-1 top-1 text-lg sm:text-2xl" style={{ animation: "kdpSway 3.4s ease-in-out infinite", transformOrigin: "top center", opacity: 0.9 }}>
        {theme === "imlek" ? "🏮" : "🎆"}
      </span>
      {burst && (
        <>
          <div
            className="absolute left-1/2 top-16 whitespace-nowrap rounded-full px-4 py-1.5 text-sm font-semibold text-white shadow-lg"
            style={{ background: theme === "imlek" ? "linear-gradient(90deg,#b91c1c,#e11d2a)" : "linear-gradient(90deg,#1e1b4b,#4338ca)", border: `1px solid ${accent}`, animation: "kdpToast 5s ease forwards" }}
          >
            {theme === "imlek" ? "🧧 " : "🎉 "}
            {text}
          </div>
          {Array.from({ length: 22 }, (_, i) => (
            <span
              key={i}
              className="absolute top-0 text-base sm:text-xl"
              style={{
                left: `${(i * 97) % 100}%`,
                animation: `kdpFall ${3.2 + (i % 5) * 0.35}s linear ${(i % 7) * 0.18}s forwards`,
                ["--dx" as string]: `${((i % 5) - 2) * 18}px`,
                transform: "translate3d(0,-10vh,0)",
              }}
            >
              {pieces[i % pieces.length]}
            </span>
          ))}
        </>
      )}
    </div>
  );
}
