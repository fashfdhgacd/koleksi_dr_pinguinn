import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanCaption, fallbackTitle, linksWithCaptions, parseTelegramPage, utcDayStart, videyIdFromUrl } from "./core.js";
import { VIDEY_ANTREAN, clampDailyCap, runAllowance } from "./config.js";

const WRAP = VIDEY_ANTREAN.idWrapperHosts;

test("videy ids from every supported link shape, casing kept", () => {
  assert.equal(videyIdFromUrl("https://videy.co/v/?id=AbCdEfGh1"), "AbCdEfGh1");
  assert.equal(videyIdFromUrl("http://videy.co/v?id=AbCdEfGh2"), "AbCdEfGh2");
  assert.equal(videyIdFromUrl("https://cdn2.videy.co/AbCdEfGh1.mp4"), "AbCdEfGh1");
  assert.equal(videyIdFromUrl("https://providey.pages.dev/CkfYJxfZ1", WRAP), "CkfYJxfZ1");
  assert.equal(videyIdFromUrl("https://providey.pages.dev/CkfYJxfZ1"), "");
  assert.equal(videyIdFromUrl("https://cdn.videy.it/v/ODRcstwr"), "");
  assert.equal(videyIdFromUrl("https://videy.co/v/?id=short1"), "");
  assert.equal(videyIdFromUrl("https://evil.example/?id=AbCdEfGh1"), "");
});

test("caption per link: text before each link, whole caption for a single link", () => {
  const multi = "Cewek hijab di kos https://videy.co/v/?id=AAAAAAAA1\nPasangan mesum hotel https://videy.co/v/?id=BBBBBBBB1 https://s.shopee.co.id/x";
  assert.deepEqual(linksWithCaptions(multi), [
    { id: "AAAAAAAA1", caption: "Cewek hijab di kos" },
    { id: "BBBBBBBB1", caption: "Pasangan mesum hotel" },
  ]);
  const one = "https://videy.co/v/?id=CCCCCCCC1\nViral tante cantik banget";
  assert.deepEqual(linksWithCaptions(one), [{ id: "CCCCCCCC1", caption: "Viral tante cantik banget" }]);
  const dupes = "https://videy.co/v/?id=DDDDDDDD1 https://cdn.videy.co/DDDDDDDD1.mp4";
  assert.equal(linksWithCaptions(dupes).length, 1);
});

test("caption cleanup drops links, handles, emojis and promo lines", () => {
  assert.equal(cleanCaption("🔥🔥 Ukhti jilbab viral @admin_vip 💦"), "Ukhti jilbab viral");
  assert.equal(cleanCaption("JOIN VIP sekarang t.me/abc\nTante hot di mobil"), "Tante hot di mobil");
  assert.equal(cleanCaption("𝐓𝐚𝐧𝐭𝐞 𝐒𝐞𝐱𝐲 𝐌𝐮𝐥𝐮𝐬"), "Tante Sexy Mulus");
  assert.equal(cleanCaption("🔥"), "");
  assert.equal(cleanCaption("ok"), "");
});

test("telegram preview parsing", () => {
  const html = `
  <div class="tgme_widget_message_wrap js-widget_message_wrap"><div class="tgme_widget_message" data-post="chan_a/12">
  <div class="tgme_widget_message_text js-message_text" dir="auto">Mbak kos <a href="https://videy.co/v/?id=EEEEEEEE1">videy.co/v/?id=EEEE…</a></div>
  <a class="tgme_widget_message_date"><time datetime="2026-12-06T05:03:00+00:00" class="time">05:03</time></a></div></div>
  <div class="tgme_widget_message_wrap js-widget_message_wrap"><div class="tgme_widget_message" data-post="chan_a/11">
  <div class="tgme_widget_message_text js-message_text" dir="auto">no link here</div>
  <time datetime="2026-12-05T05:03:00+00:00"></time></div></div>`;
  const posts = parseTelegramPage(html);
  assert.deepEqual(posts.map((p) => p.post), [11, 12]);
  assert.equal(posts[1].channel, "chan_a");
  assert.equal(posts[1].at, Date.parse("2026-12-06T05:03:00Z"));
  assert.deepEqual(linksWithCaptions(posts[1].text), [{ id: "EEEEEEEE1", caption: "Mbak kos" }]);
});

test("daily cap: per-run share, hard stop at cap, backlog pause, owner clamp", () => {
  assert.deepEqual(runAllowance({ dailyCap: 500, todayCount: 0, pending: 0 }), { allowed: 125, reason: "" });
  assert.deepEqual(runAllowance({ dailyCap: 500, todayCount: 450, pending: 0 }), { allowed: 50, reason: "" });
  assert.equal(runAllowance({ dailyCap: 500, todayCount: 500, pending: 0 }).reason, "daily_cap");
  assert.equal(runAllowance({ dailyCap: 900, todayCount: 500, pending: 0 }).allowed, 0);
  assert.equal(runAllowance({ dailyCap: 0, todayCount: 0, pending: 0 }).reason, "paused");
  assert.equal(runAllowance({ dailyCap: 500, todayCount: 0, pending: 1000 }).reason, "backlog");
  assert.equal(runAllowance({ dailyCap: 500, todayCount: 0, pending: 950 }).allowed, 50);
  assert.equal(runAllowance({ dailyCap: 100, todayCount: 0, pending: 0 }).allowed, 25);
  assert.equal(clampDailyCap(9999), 500);
  assert.equal(clampDailyCap(-3), 0);
  assert.equal(clampDailyCap("abc"), 500);
});

test("fallback title and 07.00 WIB day start", () => {
  assert.equal(fallbackTitle(123), "Bokep Videy Indo 0123");
  // 06:59 WIB on 7 Dec still belongs to the 6 Dec (UTC) day; 07:00 WIB starts 7 Dec.
  assert.equal(utcDayStart(Date.parse("2026-12-06T23:59:00Z")), Date.parse("2026-12-06T00:00:00Z"));
  assert.equal(utcDayStart(Date.parse("2026-12-07T00:00:00Z")), Date.parse("2026-12-07T00:00:00Z"));
});
