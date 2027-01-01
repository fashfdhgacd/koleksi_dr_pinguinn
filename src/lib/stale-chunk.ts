/**
 * Setelah deploy, file JS lama (nama ber-hash) hilang. Tab yang dibuka sebelum deploy lalu pindah halaman
 * minta file lama itu -> "Failed to fetch dynamically imported module" -> layar "Ada yang salah".
 * (Jan 1, 2027) Kalau error-nya jenis ini, muat ulang halaman sekali supaya dapat versi baru.
 * Dijaga 30 detik di sessionStorage supaya tidak muter reload kalau servernya memang lagi rusak.
 */
const KEY = "kdp-stale-chunk-reload";
const GUARD_MS = 30_000;

export function isStaleChunkError(error: unknown): boolean {
  const msg = error instanceof Error ? `${error.name} ${error.message}` : String(error || "");
  return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|ChunkLoadError|Unable to preload CSS|\/assets\/[^\s]+\.(?:js|css)/i.test(
    msg,
  );
}

/** true kalau reload sudah dijalankan (atau sedang jalan). */
export function reloadForStaleChunk(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const last = Number(window.sessionStorage.getItem(KEY) || 0);
    if (Date.now() - last < GUARD_MS) return false;
    window.sessionStorage.setItem(KEY, String(Date.now()));
  } catch {
    /* sessionStorage diblok: tetap reload sekali */
  }
  window.location.reload();
  return true;
}

let installed = false;
/** Vite memancarkan vite:preloadError saat gagal memuat chunk; tangani sebelum router menampilkan error. */
export function installStaleChunkReload(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("vite:preloadError", (event) => {
    if (reloadForStaleChunk()) event.preventDefault();
  });
}
