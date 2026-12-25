/**
 * WebSub / PubSubHubbub: notify Google's public hub when /rss.xml changes.
 * No env vars, no KV. One POST per upload batch / IndexNow sync run (not per visit).
 */
export const WEBSUB_HUB = "https://pubsubhubbub.appspot.com/";
export const WEBSUB_FEED_URL = "https://koleksidrpinguin.com/rss.xml";

export function webSubPublishBody(feedUrl = WEBSUB_FEED_URL): string {
  return new URLSearchParams({ "hub.mode": "publish", "hub.url": feedUrl }).toString();
}

export async function pingWebSub(
  feedUrl = WEBSUB_FEED_URL,
  fetchFn: typeof fetch = fetch,
): Promise<{ ok: boolean; status: number }> {
  const res = await fetchFn(WEBSUB_HUB, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: webSubPublishBody(feedUrl),
    // Short timeout: a slow hub must never hold up or fail the caller.
    signal: AbortSignal.timeout(10_000),
  });
  const status = res.status;
  return { ok: status === 204 || status === 200 || status === 202, status };
}
