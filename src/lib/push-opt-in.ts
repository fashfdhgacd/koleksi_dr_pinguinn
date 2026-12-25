/**
 * Keputusan tampilan ajakan web push "Aktifkan notifikasi" (murni, tanpa DOM, supaya bisa dites).
 *
 * Dulu ajakan disembunyikan begitu Notification.permission bukan "default". Akibatnya pengunjung
 * yang sudah memberi izin tetapi langganannya gagal dibuat atau gagal disimpan (atau hilang saat
 * service worker dibersihkan) tidak pernah melihat tombolnya lagi, jadi tidak bisa mendaftar ulang.
 * Sekarang izin "granted" tanpa langganan tetap ditawari, kecuali pengunjung menekan "Nanti saja".
 */
export type PushOptInView = "hidden" | "idle" | "resync";

export function pushOptInView(input: {
  supported: boolean;
  permission: NotificationPermission | string;
  flag: string | null;
  hasSubscription: boolean;
}): PushOptInView {
  if (!input.supported) return "hidden";
  if (input.flag === "dismissed") return "hidden";
  if (input.hasSubscription) return input.flag === "on" ? "hidden" : "resync";
  if (input.permission === "denied") return "hidden";
  // "default" (belum ditanya) atau "granted" (izin ada, langganan belum ada / hilang) → tawarkan lagi.
  return "idle";
}
