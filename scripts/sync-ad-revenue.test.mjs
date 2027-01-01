import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseExoClickDaily,
  parseExoClickZones,
  parseHilltopDaily,
  parseHilltopZones,
  parseHilltopBalance,
  parseTrafficStarsDaily,
  summarize,
  combine,
  mergeNetwork,
  stableStringify,
  safeError,
  dateRange,
} from "./sync-ad-revenue.mjs";

const FROM = "2026-12-01";
const TO = "2026-12-27";

test("ExoClick daily", () => {
  const res = {
    result: [
      { ddate: "2026-12-26", impressions: 15299, clicks: 20, revenue: 1.36364148, cpm: 0.0891 },
      { ddate: "2026-12-25", impressions: 100, clicks: 1, revenue: 0.5 },
    ],
  };
  const d = parseExoClickDaily(res, FROM, TO);
  assert.deepEqual(d.map((x) => x.date), ["2026-12-25", "2026-12-26"]);
  assert.equal(d[1].revenue, 1.363641);
  assert.equal(d[1].impressions, 15299);
});

test("ExoClick zones", () => {
  const z = parseExoClickZones({ result: [{ idzone: "6055468", impressions: 10, clicks: 1, revenue: 0.2 }] });
  assert.equal(z[0].id, "6055468");
  assert.equal(z[0].revenue, 0.2);
  assert.deepEqual(parseExoClickZones({ nope: 1 }), []);
});

test("HilltopAds empty array", () => {
  assert.deepEqual(parseHilltopDaily({ status: "success", result: [] }, FROM, TO), []);
});

test("HilltopAds object keyed by date", () => {
  const d = parseHilltopDaily(
    { status: "success", result: { "2026-12-27": { impressions: 50, revenue: "0.0123", cpm: 0.2 } } },
    FROM,
    TO,
  );
  assert.equal(d.length, 1);
  assert.equal(d[0].date, "2026-12-27");
  assert.equal(d[0].revenue, 0.0123);
  assert.equal(d[0].impressions, 50);
});

test("HilltopAds array of rows", () => {
  const d = parseHilltopDaily(
    { status: "success", result: [{ date: "2026-12-26", impressions: 7, revenue: 0.01, cpm: 1 }] },
    FROM,
    TO,
  );
  assert.equal(d[0].date, "2026-12-26");
  assert.equal(d[0].impressions, 7);
});

test("HilltopAds nested date -> zone", () => {
  const d = parseHilltopDaily(
    {
      status: "success",
      result: {
        "2026-12-26": {
          7787401: { impressions: 3, revenue: 0.01 },
          7787402: { impressions: 4, revenue: 0.02 },
        },
      },
    },
    FROM,
    TO,
  );
  assert.equal(d.length, 1);
  assert.equal(d[0].impressions, 7);
  assert.equal(d[0].revenue, 0.03);
});

test("HilltopAds zones + balance", () => {
  const z = parseHilltopZones({ status: "success", result: { 7787401: { impressions: 9, revenue: 0.05 } } });
  assert.equal(z[0].id, "7787401");
  assert.equal(z[0].revenue, 0.05);
  assert.deepEqual(parseHilltopZones({ status: "success", result: [] }), []);
  assert.equal(parseHilltopBalance({ status: "success", result: { balance: "0.1510728", currency: "USD" } }), 0.151073);
});

test("TrafficStars daily uses amount", () => {
  const d = parseTrafficStarsDaily([{ day: "2026-12-26", impressions: 3194, clicks: 54, amount: 0.465221, revenue: 0 }], FROM, TO);
  assert.equal(d[0].revenue, 0.465221);
});

test("summarize today/yesterday/7d/mtd", () => {
  const daily = [
    { date: "2026-12-19", impressions: 100, clicks: 0, revenue: 1 },
    { date: "2026-12-21", impressions: 1000, clicks: 0, revenue: 2 },
    { date: "2026-12-26", impressions: 2000, clicks: 0, revenue: 3 },
    { date: "2026-12-27", impressions: 1000, clicks: 0, revenue: 1 },
  ];
  const s = summarize(daily, "2026-12-27");
  assert.equal(s.today_usd, 1);
  assert.equal(s.yesterday_usd, 3);
  assert.equal(s.last7d_usd, 6); // 21..27
  assert.equal(s.mtd_usd, 7);
  assert.equal(s.impressions_7d, 4000);
  assert.equal(s.ecpm_7d, 1.5);
});

test("stale preservation keeps previous data", () => {
  const prev = {
    name: "ExoClick",
    status: "ok",
    stale: false,
    synced_at: "2026-12-26T00:00:00Z",
    daily: [{ date: "2026-12-26", impressions: 10, clicks: 0, revenue: 0.5 }],
    zones: [{ id: "1" }],
    balance_usd: 2,
  };
  const m = mergeNetwork("exoclick", "ExoClick", null, "HTTP 500", prev, "2026-12-27T00:00:00Z", "2026-12-27");
  assert.equal(m.stale, true);
  assert.equal(m.status, "stale");
  assert.equal(m.error, "HTTP 500");
  assert.equal(m.synced_at, "2026-12-26T00:00:00Z");
  assert.deepEqual(m.daily, prev.daily);
  assert.equal(m.yesterday_usd, 0.5);
  assert.equal(m.balance_usd, 2);
  const none = mergeNetwork("exoclick", "ExoClick", null, "x", undefined, "t", "2026-12-27");
  assert.equal(none.status, "error");
  assert.deepEqual(none.daily, []);
});

test("fresh success clears stale and keeps old balance if missing", () => {
  const prev = { balance_usd: 1.5, zones: [{ id: "z" }] };
  const m = mergeNetwork(
    "hilltopads",
    "HilltopAds",
    { daily: [{ date: "2026-12-27", impressions: 1, clicks: 0, revenue: 0.1 }], zones: null, balance_usd: null },
    null,
    prev,
    "now",
    "2026-12-27",
  );
  assert.equal(m.stale, false);
  assert.equal(m.balance_usd, 1.5);
  assert.deepEqual(m.zones, [{ id: "z" }]);
  assert.equal(m.today_usd, 0.1);
});

test("combined aggregation across networks", () => {
  const nets = {
    trafficstars: { daily: [{ date: "2026-12-27", impressions: 5, clicks: 1, revenue: 0.1 }], balance_usd: null },
    exoclick: { daily: [{ date: "2026-12-27", impressions: 10, clicks: 0, revenue: 0.2 }, { date: "2026-12-26", impressions: 1, clicks: 0, revenue: 1 }], balance_usd: null },
    adsterra: { daily: [{ date: "2026-12-26", impressions: 2, clicks: 0, revenue: 0.05 }], balance_usd: 0.15 },
  };
  const c = combine(nets, "2026-12-27");
  assert.equal(c.today_usd, 0.3);
  assert.equal(c.yesterday_usd, 1.05);
  assert.equal(c.impressions_today, 15);
  assert.equal(c.balance_usd, 0.15);
  assert.equal(c.daily.length, 2);
});

test("stable compare ignores timestamps; errors hide secrets", () => {
  assert.equal(stableStringify({ updated_at: "a", x: 1 }), stableStringify({ updated_at: "b", x: 1 }));
  assert.notEqual(stableStringify({ x: 1 }), stableStringify({ x: 2 }));
  const e = safeError(new Error("HTTP 401 key=SECRETVALUE123&x"), ["SECRETVALUE123"]);
  assert.ok(!e.includes("SECRETVALUE123"));
});

test("date range covers month start", () => {
  const r = dateRange(new Date("2026-12-27T05:00:00Z"));
  assert.equal(r.to, "2026-12-27");
  assert.equal(r.from, "2026-11-27");
  const r2 = dateRange(new Date("2026-12-31T05:00:00Z"));
  assert.ok(r2.from <= "2026-12-01");
});

test("Adsterra stats by date (placement filter), impressions/clicks/revenue, outside range dropped", async () => {
  const { parseAdsterraDaily } = await import("./sync-ad-revenue.mjs");
  const d = parseAdsterraDaily(
    { items: [{ date: "2026-12-27", impression: 52, clicks: 1, ctr: 0, cpm: 0.5, revenue: 0.026 }, { date: "2020-01-01", impression: 9, clicks: 0, revenue: 1 }], itemCount: 2 },
    "2026-12-20",
    "2027-01-02",
  );
  assert.deepEqual(d, [{ date: "2026-12-27", impressions: 52, clicks: 1, revenue: 0.026 }]);
  assert.deepEqual(parseAdsterraDaily({ items: [], itemCount: 0 }, "2026-12-20", "2027-01-02"), []);
  assert.throws(() => parseAdsterraDaily({ error: "bad key" }, "2026-12-20", "2027-01-02"));
});

test("adsterraPlacementsFor finds the placement of the site's direct link", async () => {
  const { adsterraPlacementsFor, ADSTERRA_LINK_KEY } = await import("./sync-ad-revenue.mjs");
  const smart = { items: [{ id: 111, title: "Smartlink_4", url: "https://full-measure.org/4/3e44" }, { id: 222, title: "Smartlink_5", url: `https://apiguinee.org/4/${ADSTERRA_LINK_KEY}` }] };
  const pl = { items: [{ id: 333, direct_url: `https://apiguinee.org/4/${ADSTERRA_LINK_KEY}` }, { id: 444, title: "Popunder" }] };
  assert.deepEqual(adsterraPlacementsFor([smart, pl, null], ADSTERRA_LINK_KEY), ["222", "333"]);
  assert.deepEqual(adsterraPlacementsFor([], ADSTERRA_LINK_KEY), []);
});
