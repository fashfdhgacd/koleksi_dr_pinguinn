import { usePublicText } from "@/lib/public-ui";
import { useEffect, useState } from "react";
import { pushOptInView } from "@/lib/push-opt-in";

/**
 * Ajakan "Aktifkan notifikasi" (web push video baru). Berlaku per SITUS, bukan per video:
 * - Tampil kalau belum ada langganan push, izin belum ditolak, dan pengunjung belum menekan
 *   "Nanti saja" (flag localStorage situs-wide). Izin "granted" tanpa langganan tetap ditawari:
 *   dulu kondisi itu menyembunyikan tombol selamanya sehingga pendaftaran yang gagal tidak bisa diulang.
 * - Sudah berlangganan → tidak tampil. Kalau langganan ada di browser tetapi belum tercatat tersimpan
 *   (flag bukan "on"), langganan dikirim ulang sekali ke /api/push supaya server ikut mencatatnya.
 * - Sudah menolak izin / menekan "Nanti saja" → tidak tampil apa-apa di video mana pun.
 * - Langganan hanya di-POST sekali saat tombol di-tap (tidak ada tulis KV/D1 per kunjungan).
 * Izin browser hanya diminta saat tombol di-tap, tidak pernah otomatis.
 */
type State = "hidden" | "idle" | "busy" | "on" | "denied" | "error";

const FLAG_KEY = "kdp:push:v1"; // "on" | "dismissed"

function supported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

function readFlag(): string | null {
  try {
    return window.localStorage.getItem(FLAG_KEY);
  } catch {
    return null;
  }
}

function writeFlag(v: "on" | "dismissed") {
  try {
    window.localStorage.setItem(FLAG_KEY, v);
  } catch {
    /* ignore quota / private mode */
  }
}

function keyBytes(b64u: string): Uint8Array<ArrayBuffer> {
  const b = atob(b64u.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64u.length + 3) % 4));
  const out = new Uint8Array(new ArrayBuffer(b.length));
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}

export function PushButton() {
  const localText = usePublicText();
  const [state, setState] = useState<State>("hidden");

  useEffect(() => {
    if (!supported()) return;
    const flag = readFlag();
    if (flag === "dismissed") return;
    let alive = true;
    // Cek tanpa prompt: sudah berlangganan → pastikan server mencatatnya, lalu tidak tampil.
    navigator.serviceWorker
      .getRegistration("/")
      .then((reg) => (reg ? reg.pushManager.getSubscription() : null))
      .catch(() => null)
      .then(async (sub) => {
        const view = pushOptInView({
          supported: true,
          permission: Notification.permission,
          flag,
          hasSubscription: Boolean(sub),
        });
        if (!alive) return;
        if (view === "idle") {
          setState("idle");
          return;
        }
        if (view !== "resync" || !sub) return;
        // Langganan browser ada tetapi penyimpanan sebelumnya gagal: kirim ulang sekali per pemuatan.
        try {
          const save = await fetch("/api/push", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(sub.toJSON()),
          });
          if (save.ok) writeFlag("on");
        } catch {
          /* coba lagi pada kunjungan berikutnya */
        }
      })
      .catch(() => alive && setState("idle"));
    return () => {
      alive = false;
    };
  }, []);

  function dismiss() {
    writeFlag("dismissed");
    setState("hidden");
  }

  async function enable() {
    setState("busy");
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") {
        writeFlag("dismissed");
        setState(perm === "denied" ? "denied" : "hidden");
        return;
      }
      const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      await navigator.serviceWorker.ready;
      const res = await fetch("/api/push", { cache: "no-store" });
      const { publicKey } = (await res.json()) as { publicKey: string };
      const sub =
        (await reg.pushManager.getSubscription()) ||
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }));
      const save = await fetch("/api/push", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(sub.toJSON()),
      });
      if (save.ok) {
        writeFlag("on");
        setState("on");
      } else {
        setState("error");
      }
    } catch {
      setState("error");
    }
  }

  if (state === "hidden") return null;
  if (state === "on") {
    return <p className="text-xs text-muted">{localText("🔔 Notifikasi aktif.")}</p>;
  }
  if (state === "denied") {
    return <p className="text-xs text-muted">{localText("Notifikasi diblokir browser. Aktifkan lewat pengaturan situs kalau mau.")}</p>;
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={enable}
        disabled={state === "busy"}
        className="inline-flex items-center gap-2 rounded-full border border-border bg-secondary px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-surface-2 disabled:opacity-60"
      >
        🔔 {state === "busy" ? localText("Mengaktifkan…") : state === "error" ? localText("Gagal, coba lagi") : localText("Aktifkan notifikasi")}
      </button>
      {state !== "busy" && (
        <button type="button" onClick={dismiss} className="text-xs text-muted underline-offset-2 hover:underline">
          {localText("Nanti saja")}
        </button>
      )}
    </div>
  );
}
