import { test } from "node:test";
import assert from "node:assert/strict";
import { type BreakdownRow, buildRefPeriods, buildStats14, changeWords, classifySource, foldDayRows, foldUtmRows, isPastWibMidnightFold, playerLogDay, popPeriodLabel, refGroup, TS_DAY_FOLDED_SINCE, tsPeriodRange, utcDayKey, utcDayStartMs, wibDayList } from "./stats14.ts";

test("classifySource maps real referrers from the site", () => {
  const cases: [string, string][] = [
    ["(direct)", "direct"],
    ["", "direct"],
    ["koleksidrpinguin.com", "internal"],
    ["koleksidrpinguin.com.", "internal"],
    ["koleksidrpinguin.site", "internal"],
    ["google.com", "google"],
    ["google.co.id", "google"],
    ["cse.google.com", "google"],
    ["com.google.android.googlequicksearchbox", "google"],
    ["bing.com", "bing"],
    ["www2.bing.com", "bing"],
    ["duckduckgo.com", "duckduckgo"],
    ["html.duckduckgo.com", "duckduckgo"],
    ["search.yahoo.com", "yahoo"],
    ["id.search.yahoo.com", "yahoo"],
    ["justpaste.it", "justpaste"],
    ["t.me", "telegram"],
    ["org.telegram.messenger", "telegram"],
    ["search.brave.com", "other"],
    ["t.co", "other"],
    ["notgoogle.example", "other"],
  ];
  for (const [ref, want] of cases) assert.equal(classifySource(ref), want, ref);
});

test("foldDayRows counts views and distinct visitors per key", () => {
  const rows = foldDayRows("2026-11-02", [
    { device: "mobile", ref: "duckduckgo.com", country: "ID", browser: "chrome", visitor: "a", vw: 1, n: 1 },
    { device: "mobile", ref: "koleksidrpinguin.com", country: "ID", browser: "chrome", visitor: "a", vw: 1, n: 5 },
    { device: "desktop", ref: "(direct)", country: "SG", browser: "firefox", visitor: "b", vw: 1, n: 2 },
    { device: "mobile", ref: "search.brave.com", country: "ID", browser: "chrome", visitor: "c", vw: 2, n: 1 },
  ]);
  const get = (kind: string, key: string) => rows.find((r) => r.kind === kind && r.key === key);
  assert.deepEqual(
    { v: get("device", "mobile")?.views, u: get("device", "mobile")?.uniq },
    { v: 8, u: 3 }, // a: 6 views, c: 1 view × weight 2; uniq a=1 + c=2
  );
  assert.equal(get("src", "internal")?.views, 5);
  assert.equal(get("src", "duckduckgo")?.uniq, 1);
  assert.equal(get("src", "other")?.uniq, 2);
  assert.equal(get("ref", "search.brave.com")?.uniq, 2);
  assert.equal(get("ref", "duckduckgo.com")?.views, 1);
  assert.equal(get("ref", "koleksidrpinguin.com"), undefined);
  assert.equal(get("ref", "(direct)"), undefined);
  assert.equal(get("country", "ID")?.uniq, 3);
  // rgrp is deduped per group: visitor a (duckduckgo) + c (brave, weight 2) = 3 in search, not 1+2 over two hosts only
  assert.equal(get("rgrp", "search")?.uniq, 3);
  assert.equal(get("rgrp", "search")?.views, 3); // a: 1, c: 1×weight 2
  assert.equal(get("rgrp", "direct")?.uniq, 1);
  assert.equal(get("rgrp", "ext")?.uniq, 4); // a + b + c (weight 2)
  assert.equal(get("rgrp", "internal"), undefined);
});

test("buildStats14 splits 14 shown days from the 14 before", () => {
  const today = "2026-11-02";
  const all = wibDayList(today, 28);
  assert.equal(all[0], "2026-10-06");
  assert.equal(all[27], today);
  const rows = all.flatMap((day, i) => [
    { day, kind: "device" as const, key: "mobile", views: 10, uniq: i < 14 ? 1 : 2 },
    { day, kind: "src" as const, key: "google", views: 3, uniq: 1 },
    { day, kind: "src" as const, key: "internal", views: 7, uniq: 1 },
    { day, kind: "path" as const, key: "/watch/x", views: 4, uniq: 1 },
  ]);
  const totals = all.map((day) => ({ day, views: 10, uniq: 2 }));
  const s = buildStats14(today, rows, totals, Date.parse("2026-11-02T16:00:00Z"));
  assert.equal(s.days.length, 14);
  assert.equal(s.days[0], "2026-10-20");
  assert.equal(s.totals.uniq, 28);
  assert.equal(s.totals.prevUniq, 28);
  const hp = s.devices.find((d) => d.key === "mobile");
  assert.equal(hp?.total, 28);
  assert.equal(hp?.prevTotal, 14);
  assert.equal(s.sources.find((x) => x.key === "google")?.total, 14);
  assert.equal(s.internalViews.reduce((a, b) => a + b, 0), 98);
  assert.deepEqual(s.pages[0], { key: "/watch/x", label: "/watch/x", views: 56, uniq: 14 });
});

test("changeWords is plain words, no percentages", () => {
  const f = (n: number) => n.toLocaleString("id-ID");
  assert.equal(changeWords(3417, 3000, f), "naik 417 dari 14 hari sebelumnya (3.000)");
  assert.equal(changeWords(1000, 2500, f), "turun 1.500 dari 14 hari sebelumnya (2.500)");
  assert.equal(changeWords(5, 5, f), "sama dengan 14 hari sebelumnya");
  assert.doesNotMatch(changeWords(1, 2, f), /%/);
});

test("foldUtmRows + buildStats14 give the Kampanye (UTM) list", () => {
  const today = "2026-11-02";
  const rows = foldUtmRows(today, [
    { utm: "justpaste|paste|organic|", visitor: "a", vw: 1, n: 1 },
    { utm: "justpaste|paste|organic|", visitor: "b", vw: 2, n: 1 },
    { utm: "telegram|channel|organic|", visitor: "c", vw: 1, n: 2 },
    { utm: "|bad||", visitor: "d", vw: 1, n: 1 },
  ]);
  assert.deepEqual(
    rows.map((r) => [r.kind, r.key, r.views, r.uniq]),
    [
      ["utm", "justpaste|paste|organic|", 3, 3],
      ["utm", "telegram|channel|organic|", 2, 1],
    ],
  );
  const s = buildStats14(today, rows, [], 0);
  assert.equal(s.campaigns[0].label, "justpaste / paste · organic");
  assert.equal(s.campaigns[0].uniq, 3);
  assert.equal(s.campaigns.length, 2);
});

test("refGroup puts hosts in Pencarian / Sosial / Tempel / Langsung / Lainnya", () => {
  const cases: [string, string][] = [
    ["google.com", "search"], ["search.brave.com", "search"], ["yandex.ru", "search"], ["bing.com", "search"],
    ["t.co", "social"], ["bsky.app", "social"], ["t.me", "social"], ["m.facebook.com", "social"], ["www.reddit.com", "social"],
    ["justpaste.it", "paste"], ["telegra.ph", "paste"], ["(direct)", "direct"], ["example.org", "other"],
  ];
  for (const [h, g] of cases) assert.equal(refGroup(h), g, h);
});

test("buildRefPeriods: hari ini vs kemarin, old days topped up from src, internal separate", () => {
  const today = "2026-11-04";
  const rows: BreakdownRow[] = [
    // today (new fold: every external host stored)
    { day: today, kind: "src", key: "google", views: 30, uniq: 20 },
    { day: today, kind: "ref", key: "google.com", views: 30, uniq: 20 },
    { day: today, kind: "src", key: "internal", views: 500, uniq: 90 },
    { day: today, kind: "src", key: "direct", views: 7, uniq: 5 },
    { day: today, kind: "src", key: "other", views: 4, uniq: 3 },
    { day: today, kind: "ref", key: "t.co", views: 4, uniq: 3 },
    { day: today, kind: "rgrp", key: "search", views: 30, uniq: 20 },
    { day: today, kind: "rgrp", key: "social", views: 4, uniq: 3 },
    { day: today, kind: "rgrp", key: "direct", views: 7, uniq: 5 },
    { day: today, kind: "rgrp", key: "ext", views: 41, uniq: 27 },
    { day: today, kind: "utm", key: "bluesky|social|organic|", views: 2, uniq: 2 },
    // yesterday (old fold: only "other" hosts stored)
    { day: "2026-11-03", kind: "src", key: "google", views: 12, uniq: 9 },
    { day: "2026-11-03", kind: "src", key: "justpaste", views: 40, uniq: 30 },
    { day: "2026-11-03", kind: "src", key: "internal", views: 300, uniq: 70 },
  ];
  const [t, y, w] = buildRefPeriods(today, rows);
  assert.equal(t.key, "today");
  const g = t.sources.find((s) => s.key === "google.com");
  assert.deepEqual([g?.views, g?.prev, g?.uniq, g?.prevUniq], [30, 12, 20, 9]);
  assert.equal(t.sources.find((s) => s.key === "justpaste.it")?.prev, 40);
  assert.equal(t.sources.find((s) => s.key === "justpaste.it")?.prevUniq, 30);
  assert.equal(t.sources.some((s) => s.key.includes("koleksidrpinguin")), false);
  assert.deepEqual(t.internal, { views: 500, prev: 300, uniq: 90, prevUniq: 70 });
  assert.equal(t.groups.find((x) => x.key === "search")?.views, 30);
  assert.equal(t.groups.find((x) => x.key === "search")?.uniq, 20);
  assert.equal(t.groups.find((x) => x.key === "search")?.prevUniq, 9); // yesterday has no rgrp: fallback to host uniq
  assert.equal(t.groups.find((x) => x.key === "social")?.views, 4);
  assert.equal(t.groups.find((x) => x.key === "social")?.uniq, 3);
  assert.equal(t.groups.find((x) => x.key === "direct")?.views, 7);
  assert.equal(t.groups.find((x) => x.key === "direct")?.uniq, 5);
  assert.deepEqual(t.external, { views: 41, prev: 52, uniq: 27, prevUniq: 39 });
  assert.equal(t.campaigns[0]?.uniq, 2);
  assert.equal(y.sources.find((s) => s.key === "justpaste.it")?.views, 40);
  assert.equal(y.sources.find((s) => s.key === "justpaste.it")?.uniq, 30);
  assert.equal(w.sources.find((s) => s.key === "google.com")?.views, 42);
  assert.equal(w.sources.find((s) => s.key === "google.com")?.uniq, 29);
});

test("buildRefPeriods: rgrp uniq is deduped per group, not a sum of host uniqs", () => {
  const today = "2026-11-04";
  const rows: BreakdownRow[] = [
    { day: today, kind: "src", key: "google", views: 30, uniq: 20 },
    { day: today, kind: "ref", key: "google.com", views: 20, uniq: 16 },
    { day: today, kind: "ref", key: "google.co.id", views: 10, uniq: 8 },
    { day: today, kind: "src", key: "other", views: 6, uniq: 5 },
    { day: today, kind: "ref", key: "search.brave.com", views: 6, uniq: 5 },
    // 16+8+5 = 29 host uniqs, but 4 people used two search hosts: group uniq is 25
    { day: today, kind: "rgrp", key: "search", views: 36, uniq: 25 },
    { day: today, kind: "rgrp", key: "ext", views: 36, uniq: 25 },
    { day: "2026-11-03", kind: "src", key: "google", views: 12, uniq: 9 },
    { day: "2026-11-03", kind: "ref", key: "google.com", views: 12, uniq: 9 },
    { day: "2026-11-03", kind: "rgrp", key: "search", views: 12, uniq: 9 },
    { day: "2026-11-03", kind: "rgrp", key: "ext", views: 12, uniq: 9 },
  ];
  const [t] = buildRefPeriods(today, rows);
  assert.equal(t.sources.find((s) => s.key === "google.com")?.uniq, 16);
  assert.equal(t.sources.find((s) => s.key === "google.co.id")?.uniq, 8);
  assert.equal(t.sources.find((s) => s.key === "search.brave.com")?.uniq, 5);
  assert.equal(t.groups.find((x) => x.key === "search")?.uniq, 25);
  assert.equal(t.groups.find((x) => x.key === "search")?.prevUniq, 9);
  assert.deepEqual(t.external, { views: 36, prev: 12, uniq: 25, prevUniq: 9 });
});

test("buildRefPeriods: people, countries and popunders per period", () => {
  const today = "2026-11-28";
  const rows: BreakdownRow[] = [
    { day: "2026-11-28", kind: "country", key: "ID", views: 10, uniq: 4 },
    { day: "2026-11-28", kind: "country", key: "SG", views: 3, uniq: 1 },
    { day: "2026-11-27", kind: "country", key: "ID", views: 20, uniq: 8 },
  ];
  const dayTotals = [
    { day: "2026-11-28", views: 13, uniq: 5 },
    { day: "2026-11-27", views: 20, uniq: 8 },
    { day: "2026-11-26", views: 7, uniq: 3 },
  ];
  const pops = [
    { day: "2026-11-28", host: "Videy", n: 4, exo: 1, wynq: 1, fail: 2, tap: 5, revisit: 3 },
    { day: "2026-11-28", host: "IndoAV", n: 2 }, // no exo/fail/tap field: counts as TrafficStars, 0 taps
    { day: "2026-11-27", host: "UserBokep", n: 6, exo: 3, fail: 1, tap: 8, revisit: 4 },
  ];
  const [t, y, w] = buildRefPeriods(today, rows, { dayTotals, pops, distinct: { "7d": { cur: 11, prev: 0 } } });
  assert.deepEqual(t.people, { uniq: 5, views: 13, prevUniq: 8, prevViews: 20, exact: true });
  assert.deepEqual(y.people, { uniq: 8, views: 20, prevUniq: 3, prevViews: 7, exact: true });
  assert.deepEqual(w.people, { uniq: 11, views: 40, prevUniq: 0, prevViews: 0, exact: true });
  assert.deepEqual(t.countries, [
    { key: "ID", uniq: 4, views: 10, prevUniq: 8 },
    { key: "SG", uniq: 1, views: 3, prevUniq: 0 },
  ]);
  assert.deepEqual(t.pops, { videy: 4, other: 2, prevVidey: 0, prevOther: 6, exo: 1, prevExo: 3, wynq: 1, prevWynq: 0, hta: 0, prevHta: 0, fail: 2, prevFail: 1, tap: 5, prevTap: 8, revisit: 3, prevRevisit: 4 });
  assert.deepEqual(w.pops, { videy: 4, other: 8, prevVidey: 0, prevOther: 0, exo: 4, prevExo: 0, wynq: 1, prevWynq: 0, hta: 0, prevHta: 0, fail: 3, prevFail: 0, tap: 13, prevTap: 0, revisit: 7, prevRevisit: 0 });
  const [, , , f] = buildRefPeriods(today, rows, { dayTotals });
  assert.equal(f.people.exact, false);
  assert.equal(f.people.uniq, 16);
  assert.equal(f.pops, null);
});

test("utcDayKey and tsPeriodRange follow TrafficStars (reset 07.00 WIB / 00.00 UTC)", () => {
  const afterReset = Date.parse("2026-11-29T21:17:00+07:00"); // 14:17 UTC
  const beforeReset = Date.parse("2026-11-30T02:00:00+07:00"); // still 29 Nov UTC
  const atReset = Date.parse("2026-11-30T07:00:00+07:00"); // 00:00 UTC 30 Nov
  assert.equal(utcDayKey(afterReset), "2026-11-29");
  assert.equal(utcDayKey(beforeReset), "2026-11-29");
  assert.equal(utcDayKey(atReset), "2026-11-30");
  assert.equal(utcDayStartMs("2026-11-29"), Date.parse("2026-11-29T00:00:00Z"));
  assert.equal(utcDayStartMs("2026-11-29"), Date.parse("2026-11-29T07:00:00+07:00"));

  const todayEvening = tsPeriodRange(afterReset, "today");
  assert.deepEqual(todayEvening.cur, ["2026-11-29"]);
  assert.deepEqual(todayEvening.prev, ["2026-11-28"]);
  assert.equal(todayEvening.c0, Date.parse("2026-11-29T07:00:00+07:00"));
  assert.equal(todayEvening.c1, Date.parse("2026-11-30T07:00:00+07:00"));
  assert.equal(todayEvening.p0, Date.parse("2026-11-28T07:00:00+07:00"));

  const todayEarlyMorning = tsPeriodRange(beforeReset, "today");
  assert.deepEqual(todayEarlyMorning.cur, ["2026-11-29"]);
  assert.equal(todayEarlyMorning.c0, Date.parse("2026-11-29T07:00:00+07:00"));
  assert.equal(todayEarlyMorning.c1, Date.parse("2026-11-30T07:00:00+07:00"));

  const nextDay = tsPeriodRange(atReset, "today");
  assert.deepEqual(nextDay.cur, ["2026-11-30"]);
  assert.equal(nextDay.c0, Date.parse("2026-11-30T07:00:00+07:00"));

  const week = tsPeriodRange(beforeReset, "7d");
  assert.equal(week.cur[0], "2026-11-23");
  assert.equal(week.cur[6], "2026-11-29");
  assert.equal(week.prev[0], "2026-11-16");
  assert.equal(week.prev[6], "2026-11-22");
});

test("playerLogDay stores every player event on the TrafficStars / UTC day", () => {
  const morning = Date.parse("2026-11-30T02:00:00+07:00"); // 29 Nov UTC, 30 Nov WIB
  const evening = Date.parse("2026-11-30T21:00:00+07:00"); // 30 Nov both
  for (const ev of ["pop_n1", "pop_x1", "pop_w1", "pop_f1", "tap_e", "tap_r", "start2", "fail2"]) {
    assert.equal(playerLogDay(ev, morning), "2026-11-29", ev);
    assert.equal(playerLogDay(ev, evening), "2026-11-30", ev);
  }
});

test("popPeriodLabel names the TrafficStars day in Indonesian", () => {
  assert.equal(popPeriodLabel("today"), "Hari ini (reset 07.00 WIB, ikut TrafficStars)");
  assert.equal(popPeriodLabel("yesterday"), "Kemarin (reset 07.00 WIB, ikut TrafficStars)");
});

test("buildRefPeriods: popunders use popToday (UTC) when it differs from the WIB today", () => {
  const wibToday = "2026-11-30"; // 02.00 WIB
  const utcToday = "2026-11-29";
  const rows: BreakdownRow[] = [{ day: wibToday, kind: "country", key: "ID", views: 1, uniq: 1 }];
  const pops = [
    { day: "2026-11-29", host: "Videy", n: 10, exo: 1, fail: 0, tap: 12, revisit: 2 },
    { day: "2026-11-28", host: "IndoAV", n: 7, exo: 0, fail: 1, tap: 8, revisit: 1 },
    { day: "2026-11-30", host: "Videy", n: 99, tap: 99 }, // WIB morning leftovers, not in the UTC day
  ];
  const [t, y] = buildRefPeriods(wibToday, rows, { pops, popToday: utcToday });
  assert.deepEqual(t.pops, {
    videy: 10,
    other: 0,
    prevVidey: 0,
    prevOther: 7,
    exo: 1,
    prevExo: 0,
    wynq: 0,
    prevWynq: 0,
    hta: 0,
    prevHta: 0,
    fail: 0,
    prevFail: 1,
    tap: 12,
    prevTap: 8,
    revisit: 2,
    prevRevisit: 1,
  });
  assert.equal(y.pops?.other, 7);
  assert.equal(y.pops?.videy, 0);
  // Without popToday, "today" would be the WIB date and pick up the 99.
  const [tWib] = buildRefPeriods(wibToday, rows, { pops });
  assert.equal(tWib.pops?.videy, 99);
});

test("isPastWibMidnightFold refolds pre-cutover rows and respects the UTC settle window", () => {
  const today = "2026-11-30";
  const now = Date.parse("2026-11-30T08:00:00+07:00");
  const opts = { todayMs: 10 * 60_000, settleMs: 15 * 60_000 };
  assert.equal(isPastWibMidnightFold(undefined, today, today, now, opts), true);
  // Folded under the old WIB midnight window, before the cutover.
  assert.equal(isPastWibMidnightFold(TS_DAY_FOLDED_SINCE - 1, "2026-11-28", today, now, opts), true);
  // Today, recently recomputed after the cutover: keep.
  assert.equal(isPastWibMidnightFold(now - 60_000, today, today, now, opts), false);
  // Today, older than todayMs: recompute.
  assert.equal(isPastWibMidnightFold(now - 20 * 60_000, today, today, now, opts), true);
  // Past day, computed after UTC end + settle and after the cutover: final.
  const afterSettle = Date.parse("2026-11-30T01:00:00Z"); // 08.00 WIB 30 Nov, after 28 Nov 07.15 WIB next morning
  assert.ok(afterSettle >= TS_DAY_FOLDED_SINCE);
  assert.equal(isPastWibMidnightFold(afterSettle, "2026-11-28", today, now, opts), false);
});
