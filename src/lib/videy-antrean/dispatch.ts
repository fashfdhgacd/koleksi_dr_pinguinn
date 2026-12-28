export function collectorCredential() {
  const env = (globalThis as { __env__?: NodeJS.ProcessEnv }).__env__;
  return (env?.GITHUB_TOKEN || env?.GH_TOKEN || process.env.GITHUB_TOKEN || process.env.GH_TOKEN || "")
    .trim()
    .replace(/^GH_TOKEN\s*=\s*/i, "")
    .trim();
}

/** Start the collector using the GitHub credential already used by the Worker. */
export async function dispatchVideyCollector(manualRun: string) {
  const token = collectorCredential();
  if (!token) return { ok: false, error: "github_token_unavailable" };

  try {
    const response = await fetch("https://api.github.com/repos/fashfdhgacd/koleksi_dr_pinguinn/dispatches", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "kdp-videy-collector",
      },
      body: JSON.stringify({
        event_type: "videy-collector-owner",
        client_payload: { manual_run: manualRun },
      }),
      // The deployed Workers compatibility date supports manual redirects. Only a 204 succeeds.
      redirect: "manual",
      signal: AbortSignal.timeout(8000),
    });
    if (response.status === 204) return { ok: true };
    return { ok: false, error: "github_dispatch_failed", status: response.status };
  } catch {
    return { ok: false, error: "github_dispatch_unconfirmed" };
  }
}
