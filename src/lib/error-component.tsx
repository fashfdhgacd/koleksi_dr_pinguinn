import { usePublicLanguage } from "@/lib/public-ui";
import type { ErrorComponentProps } from "@tanstack/react-router";
import { TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { isStaleChunkError, reloadForStaleChunk } from "@/lib/stale-chunk";

const FALLBACK_MESSAGE = "Terjadi kesalahan. Muat ulang halaman untuk mencoba lagi.";

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === "string" && error) return error;
  return FALLBACK_MESSAGE;
}

export function AppErrorComponent({ error }: ErrorComponentProps) {
  const language = usePublicLanguage();
  const stale = isStaleChunkError(error);
  const [reloading, setReloading] = useState(false);
  useEffect(() => {
    if (stale && reloadForStaleChunk()) setReloading(true);
  }, [stale]);
  if (reloading) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-background px-6 text-center text-sm text-muted">
        {language === "en" ? "Loading the latest version…" : language === "ms" ? "Memuatkan versi terkini…" : "Memuat versi terbaru…"}
      </main>
    );
  }
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-background px-6 text-center text-foreground">
      <span className="text-destructive" aria-hidden="true">
        <TriangleAlert className="size-10" strokeWidth={2} />
      </span>
      <h1 className="font-display text-2xl">{language === "ms" ? "Ralat berlaku" : language === "en" ? "Something went wrong" : "Ada yang salah"}</h1>
      <p className="max-w-md text-sm break-words text-muted">{language === "id" ? (stale ? "Situs baru diperbarui. Muat ulang halaman." : errorMessage(error)) : language === "ms" ? "Muat semula halaman untuk mencuba lagi." : "Reload the page to try again."}</p>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="mt-2 rounded-full bg-primary px-5 py-2 text-sm font-medium text-primary-foreground"
      >
        {language === "en" ? "Reload" : language === "ms" ? "Muat semula" : "Muat ulang"}
      </button>
    </main>
  );
}
