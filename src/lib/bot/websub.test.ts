import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { pingWebSub, WEBSUB_FEED_URL, WEBSUB_HUB, webSubPublishBody } from "./websub.ts";

describe("websub", () => {
  it("posts hub.mode=publish with the live feed URL to Google's hub", () => {
    const body = webSubPublishBody();
    const params = new URLSearchParams(body);
    assert.equal(params.get("hub.mode"), "publish");
    assert.equal(params.get("hub.url"), WEBSUB_FEED_URL);
    assert.equal(WEBSUB_HUB, "https://pubsubhubbub.appspot.com/");
  });

  it("treats 204/200/202 as success and does not invent a body format", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchFn = (async (url: string | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init: init || {} });
      return new Response(null, { status: 204 });
    }) as typeof fetch;
    const r = await pingWebSub(WEBSUB_FEED_URL, fetchFn);
    assert.equal(r.ok, true);
    assert.equal(r.status, 204);
    assert.equal(calls[0].url, WEBSUB_HUB);
    assert.equal(calls[0].init.method, "POST");
    assert.equal(String((calls[0].init.headers as Record<string, string>)["content-type"]), "application/x-www-form-urlencoded");
    assert.equal(calls[0].init.body, webSubPublishBody());
  });
});
