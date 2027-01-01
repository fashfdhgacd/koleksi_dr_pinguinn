import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, test } from "node:test";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      const base = new URL(`../${specifier.slice(2)}`, import.meta.url);
      for (const ext of ["", ".ts", ".tsx", ".js"]) {
        const url = new URL(base.href + ext);
        if (existsSync(fileURLToPath(url))) return nextResolve(url.href, context);
      }
    }
    return nextResolve(specifier, context);
  },
});

const {
  POP_MAX_OTHER,
  POP_MAX_VIDEY,
  POP_MIN_GAP_MS,
  canPop,
  EXO_ZONE,
  firePop,
  notePlayTap,
  popMaxFor,
  popOpened,
  popsLeft,
  popWaitMs,
  clearLegacyPopBad,
  nextFirstPlayBrand,
  resetPopAltMemory,
  setPopRotationForTests,
  POP_ROTATION,
  ADSTERRA_DIRECT_LINK,
  popOrder,
} = await import("./card-popunder.ts");
const { resetExoCapMemory } = await import("../lib/exo-cap.ts");
type Store = {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
  clear(): void;
};

function memoryStore(): Store {
  const m = new Map<string, string>();
  return {
    getItem: (k) => (m.has(k) ? m.get(k)! : null),
    setItem: (k, v) => {
      m.set(k, String(v));
    },
    removeItem: (k) => {
      m.delete(k);
    },
    clear: () => m.clear(),
  };
}

let now = 1_700_000_000_000;
const realNow = Date.now;
let opened: string[] = [];
let openImpl: (url: string) => { opener: unknown; closed?: boolean } | null = () => ({
  opener: {},
});
let beacons: { id: string; host: string; event: string }[] = [];
const TS_HOST = "fozekikikiminu.com";
const EXO_URL = "https://s.pemsrv.com/v1/link.php?idzone=6055468&type=8";
const HTA_URL = "https://naive-many.com/Alob0e";
const TS_URL = "https://fozekikikiminu.com/api/v1/direct/587547ff73c844b39ab9f02d1285154b";
const brandOf = (u: string) => (u.includes(TS_HOST) ? "ts" : u === EXO_URL ? "exo" : u === HTA_URL ? "hta" : u);
const noHilltop = () => assert.equal(opened.includes(HTA_URL), false, "HilltopAds is never opened");

function installBrowser() {
  const session = memoryStore();
  const local = memoryStore();
  let cookie = "";
  const g = globalThis as typeof globalThis & {
    window: { open: (url: string, target?: string) => { opener: unknown } | null };
    sessionStorage: Store;
    localStorage: Store;
    document: { cookie: string };
    navigator: { sendBeacon?: () => boolean };
  };
  g.window = {
    open: (url: string) => {
      const w = openImpl(url);
      if (w) opened.push(url);
      return w;
    },
  };
  g.sessionStorage = session;
  g.localStorage = local;
  Object.defineProperty(g, "document", {
    configurable: true,
    value: {
      get cookie() {
        return cookie;
      },
      set cookie(v: string) {
        const [pair] = String(v).split(";");
        const eq = pair.indexOf("=");
        const name = pair.slice(0, eq);
        const val = pair.slice(eq + 1);
        const rest = cookie.split("; ").filter((p) => p && !p.startsWith(`${name}=`));
        rest.push(`${name}=${val}`);
        cookie = rest.join("; ");
      },
    },
  });
  Object.defineProperty(g, "navigator", {
    configurable: true,
    value: {
      ...(g.navigator || {}),
      sendBeacon: (_u: string, body: string) => {
        beacons.push(JSON.parse(body));
        return true;
      },
    },
  });
  if (typeof g.Element === "undefined") g.Element = class Element {};
  g.fetch = async () => new Response(null, { status: 204 });
}

beforeEach(() => {
  now = 1_700_000_000_000;
  Date.now = () => now;
  opened = [];
  beacons = [];
  openImpl = () => ({ opener: {} });
  resetExoCapMemory();
  resetPopAltMemory();
  // The suites below were written for the 2-network rotation (TrafficStars, ExoClick) and keep checking the
  // fallback / cap / turn mechanics with it; the Adsterra suite at the end runs the live 3-network rotation.
  setPopRotationForTests(["ts", "exo"]);
  installBrowser();
  // Most tests below check the rotation mechanics starting from an ExoClick turn (the pre-Dec 29 fresh
  // default). Since Dec 29, 2026 a fresh browser starts at TrafficStars; the tests that check that default
  // clear this key themselves.
  localStorage.setItem("kdp_pop_alt_v1", "exo");
});

afterEach(() => {
  Date.now = realNow;
});

test("only the native Videy player gets five popunders per video", () => {
  assert.equal(popMaxFor(true), POP_MAX_VIDEY);
  assert.equal(POP_MAX_VIDEY, 5);
  assert.equal(POP_MIN_GAP_MS, 5_000);
  assert.equal(popMaxFor(false), POP_MAX_OTHER);
  assert.equal(POP_MAX_OTHER, 1);
});

test("Videy can open 5 popunders per video after the 5s gap", () => {
  const id = "videyAAAA1";
  for (let i = 0; i < POP_MAX_VIDEY; i++) {
    assert.equal(canPop(id, POP_MAX_VIDEY), true, `videy open ${i + 1} allowed`);
    assert.equal(popOpened(firePop(id, POP_MAX_VIDEY, "Videy")), true, `videy open ${i + 1}`);
    now += POP_MIN_GAP_MS + 1;
  }
  assert.equal(firePop(id, POP_MAX_VIDEY, "Videy"), "skip");
  assert.equal(opened.length, 5);
});

test("non-Videy player taps stop after 1 per video", () => {
  const id = "userbokep01";
  assert.equal(popOpened(firePop(id, POP_MAX_OTHER, "UserBokep")), true);
  now += POP_MIN_GAP_MS + 1;
  assert.equal(firePop(id, POP_MAX_OTHER, "UserBokep"), "skip");
});

test("a blocked window.open is not counted and can be retried", () => {
  const id = "blockretry1";
  openImpl = () => null;
  assert.equal(firePop(id, POP_MAX_VIDEY, "Videy"), "block");
  openImpl = () => ({ opener: {} });
  assert.equal(popOpened(firePop(id, POP_MAX_VIDEY, "Videy")), true);
  assert.equal(opened.length, 1);
});

test("IndoAV player taps stop after 1 per video, same as other non-Videy hosts", () => {
  const id = "indoav00001";
  assert.equal(popOpened(firePop(id, POP_MAX_OTHER, "IndoAV")), true);
  now += POP_MIN_GAP_MS + 1;
  assert.equal(firePop(id, POP_MAX_OTHER, "IndoAV"), "skip");
  assert.equal(opened.length, 1);
});

test("catalog, hero, and card-popunder sources have no page-click popunder trigger", () => {
  const here = new URL(".", import.meta.url);
  const files = ["card-popunder.ts", "video/video-grid.tsx", "video/hero.tsx"];
  for (const rel of files) {
    const src = readFileSync(new URL(rel, here), "utf8");
    assert.equal(
      src.includes("onCatalogCardClick"),
      false,
      `${rel} still mentions onCatalogCardClick`,
    );
  }
});

test("the 5s gap blocks a second Videy open on the same video, not on a new video", () => {
  assert.equal(popOpened(firePop("samevideo01", POP_MAX_VIDEY, "Videy")), true);
  now += POP_MIN_GAP_MS - 1;
  assert.equal(firePop("samevideo01", POP_MAX_VIDEY, "Videy"), "skip");
  assert.equal(popOpened(firePop("newvideo001", POP_MAX_VIDEY, "Videy")), true);
});

test("the 5s gap then allows Videy pops #2 through #5 on the same video, and blocks #6", () => {
  const id = "gapvideo001";
  assert.equal(popWaitMs(id, POP_MAX_VIDEY), 0);
  assert.equal(popOpened(firePop(id, POP_MAX_VIDEY, "Videy")), true);
  assert.equal(popWaitMs(id, POP_MAX_VIDEY), POP_MIN_GAP_MS);
  now += POP_MIN_GAP_MS - 1;
  assert.equal(popWaitMs(id, POP_MAX_VIDEY), 1);
  assert.equal(firePop(id, POP_MAX_VIDEY, "Videy"), "skip");
  now += 1;
  assert.equal(popWaitMs(id, POP_MAX_VIDEY), 0);
  assert.equal(popOpened(firePop(id, POP_MAX_VIDEY, "Videy")), true);
  for (let n = 3; n <= POP_MAX_VIDEY; n++) {
    now += POP_MIN_GAP_MS;
    assert.equal(popOpened(firePop(id, POP_MAX_VIDEY, "Videy")), true, `videy open ${n}`);
  }
  now += POP_MIN_GAP_MS;
  assert.equal(popWaitMs(id, POP_MAX_VIDEY), null);
  assert.equal(firePop(id, POP_MAX_VIDEY, "Videy"), "skip");
  assert.equal(opened.length, 5);
});

test("A -> B -> A: a non-Videy video that already popped does not pop again after another video", () => {
  assert.equal(firePop("indoavAAAA1", POP_MAX_OTHER, "IndoAV"), "exo", "fresh browser: ExoClick's turn");
  now += POP_MIN_GAP_MS + 1;
  assert.equal(
    firePop("userbokepB1", POP_MAX_OTHER, "UserBokep"),
    "ok",
    "next first play tap: TrafficStars' turn",
  );
  now += POP_MIN_GAP_MS + 1;
  assert.equal(canPop("indoavAAAA1", POP_MAX_OTHER), false);
  assert.equal(firePop("indoavAAAA1", POP_MAX_OTHER, "IndoAV"), "skip");
  assert.equal(opened.length, 2);
});

test("Videy keeps max 5 per video across revisits (A -> B -> A -> B)", () => {
  const a = "videyAAAAA1";
  const b = "videyBBBBB1";
  const pop = (id: string) => popOpened(firePop(id, POP_MAX_VIDEY, "Videy", "videy"));
  assert.equal(pop(a), true);
  now += POP_MIN_GAP_MS;
  assert.equal(pop(a), true, "later Videy tap");
  now += POP_MIN_GAP_MS;
  assert.equal(pop(a), true, "later Videy tap");
  // B pops at once (new video, no gap), then back to A: A has 2 pops left.
  assert.equal(pop(b), true, "B first play");
  now += POP_MIN_GAP_MS;
  assert.equal(pop(a), true);
  now += POP_MIN_GAP_MS;
  assert.equal(pop(a), true);
  now += POP_MIN_GAP_MS;
  assert.equal(firePop(a, POP_MAX_VIDEY, "Videy", "videy"), "skip", "A is at 5");
  // B again: 4 left, still with the 5s gap.
  assert.equal(pop(b), true);
  assert.equal(firePop(b, POP_MAX_VIDEY, "Videy", "videy"), "skip", "5s gap on B");
  now += POP_MIN_GAP_MS;
  assert.equal(pop(b), true);
  now += POP_MIN_GAP_MS;
  assert.equal(pop(b), true);
  now += POP_MIN_GAP_MS;
  assert.equal(pop(b), true);
  now += POP_MIN_GAP_MS;
  assert.equal(firePop(b, POP_MAX_VIDEY, "Videy", "videy"), "skip", "B is at 5");
  now += POP_MIN_GAP_MS;
  assert.equal(firePop(a, POP_MAX_VIDEY, "Videy", "videy"), "skip", "A still at 5 after B");
  assert.equal(opened.length, 10);
});

test("the per-video memory survives a fresh page (stored in localStorage)", () => {
  assert.equal(popOpened(firePop("persistA001", POP_MAX_OTHER, "Streamtape")), true);
  const stored = (globalThis as unknown as { localStorage: Store }).localStorage.getItem(
    "kdp_pop_v2",
  );
  assert.ok(stored && stored.includes("persistA001"));
  now += POP_MIN_GAP_MS + 1;
  assert.equal(canPop("persistA001", POP_MAX_OTHER), false);
});

test("there is no daily cap: many different videos each pop once, no matter how many opened today", () => {
  for (let i = 0; i < 25; i++) {
    assert.equal(
      popOpened(firePop(`nocap${String(i).padStart(2, "0")}xxx`, POP_MAX_OTHER, "UserBokep")),
      true,
      `video ${i + 1}`,
    );
    now += 1_000;
  }
  assert.equal(opened.length, 25);
  assert.equal(
    firePop("nocap00xxx", POP_MAX_OTHER, "UserBokep"),
    "skip",
    "same video still pops only once",
  );
  assert.equal(opened.length, 25);
  const ls = (globalThis as unknown as { localStorage: Store }).localStorage;
  assert.equal(ls.getItem("kdp_page_pop_day"), null, "no daily counter is written");
});

const tsBlocked = (url: string) => (url.includes(TS_HOST) ? null : { opener: {} });
const brandsOpened = () => opened.map(brandOf);
const events = () => beacons.map((b) => b.event);

test("fresh browser: ExoClick opens -> only ExoClick, nothing else is touched", () => {
  assert.equal(firePop("fbok0000001", POP_MAX_OTHER, "UserBokep"), "exo");
  assert.deepEqual(brandsOpened(), ["exo"]);
  assert.deepEqual(events(), ["tap_e", "pop_n1", "pop_x1"]);
});

test("fallback: ExoClick window.open returns null -> TrafficStars opens in the same call, never both", () => {
  const calls: string[] = [];
  openImpl = (url) => {
    calls.push(url);
    return url === EXO_URL ? null : { opener: {} };
  };
  assert.equal(firePop("fbnull00001", POP_MAX_OTHER, "UserBokep"), "ok");
  assert.equal(calls.length, 2, "ExoClick attempt, then TrafficStars, synchronously");
  assert.equal(calls[0], EXO_URL);
  assert.ok(calls[1].includes(TS_HOST));
  assert.deepEqual(brandsOpened(), ["ts"], "only one tab opened");
  assert.deepEqual(events(), ["tap_e", "pop_n1"], "no pop_x / pop_h row: counts as TrafficStars");
});

test("fallback: a window that is already closed counts as blocked and falls back to ExoClick", () => {
  openImpl = (url) => (url.includes(TS_HOST) ? { opener: {}, closed: true } : { opener: {} });
  assert.equal(firePop("fbclosed001", POP_MAX_OTHER, "IndoAV"), "exo");
  assert.ok(opened.includes(EXO_URL));
});

test("fallback: window.open throwing for TrafficStars also falls back", () => {
  openImpl = (url) => {
    if (url.includes(TS_HOST)) throw new Error("blocked");
    return { opener: {} };
  };
  assert.equal(firePop("fbthrow0001", POP_MAX_OTHER, "IndoAV"), "exo");
});

test("fallback: both blocked -> 'block', nothing counted, the tap can be retried", () => {
  const id = "fbboth00001";
  const calls: string[] = [];
  openImpl = (url) => {
    calls.push(url);
    return null;
  };
  assert.equal(firePop(id, POP_MAX_OTHER, "UserBokep"), "block");
  assert.deepEqual(calls.map(brandOf), ["exo", "ts"], "both tried, in turn order, no HilltopAds");
  assert.equal(opened.length, 0);
  assert.deepEqual(
    events(),
    ["tap_e"],
    "entitled first tap is logged even when all tabs are blocked; no pop_n / pop_x / pop_h",
  );
  assert.equal(canPop(id, POP_MAX_OTHER), true, "no slot used");
  openImpl = () => ({ opener: {} });
  assert.equal(firePop(id, POP_MAX_OTHER, "UserBokep"), "exo", "retry keeps the ExoClick turn");
});

test("no wynq: both blocked -> 'block' after exactly 2 attempts, nothing counted, retry allowed", () => {
  const id = "wqboth00001";
  const calls: string[] = [];
  openImpl = (url) => {
    calls.push(url);
    return null;
  };
  assert.equal(firePop(id, POP_MAX_OTHER, "UserBokep"), "block");
  assert.deepEqual(calls.map(brandOf), ["exo", "ts"], "ExoClick, TrafficStars, nothing else");
  assert.equal(opened.length, 0);
  assert.deepEqual(events(), ["tap_e"]);
  assert.equal(canPop(id, POP_MAX_OTHER), true, "no slot used");
});

test("no wynq: neither chain ever opens a Wynq / lk7 page", () => {
  const calls: string[] = [];
  openImpl = (url) => {
    calls.push(url);
    return null;
  };
  firePop("wqnotused01", POP_MAX_OTHER, "UserBokep", "main");
  firePop("wqnotused02", POP_MAX_VIDEY, "Videy", "videy");
  assert.equal(calls.length, 4);
  assert.equal(
    calls.some((u) => /lk7|wynq|rodexchange/i.test(u)),
    false,
  );
});

test("fallback counts as the tap's one pop: non-Videy stays 1x per video", () => {
  const id = "fbonce00001";
  openImpl = tsBlocked;
  assert.equal(firePop(id, POP_MAX_OTHER, "UserBokep"), "exo");
  now += POP_MIN_GAP_MS + 1;
  openImpl = () => ({ opener: {} });
  assert.equal(
    firePop(id, POP_MAX_OTHER, "UserBokep"),
    "skip",
    "the Exo pop used the video's only slot",
  );
  assert.equal(opened.length, 1);
});

test("fallback: Videy max 5 per video, 5s gap, with a mix of brands", () => {
  const id = "fbvidey0001";
  assert.equal(firePop(id, POP_MAX_VIDEY, "Videy"), "exo");
  now += POP_MIN_GAP_MS - 1;
  assert.equal(
    firePop(id, POP_MAX_VIDEY, "Videy"),
    "skip",
    "gap still applies to a fallback-capable tap",
  );
  now += 1;
  openImpl = tsBlocked;
  for (let n = 2; n <= 3; n++) {
    assert.equal(popOpened(firePop(id, POP_MAX_VIDEY, "Videy")), true, `videy open ${n}`);
    now += POP_MIN_GAP_MS;
  }
  // 4th open: TS turn, TS blocked, and ExoClick already opened 3 times in 5 minutes (capped) -> block, no slot.
  assert.equal(firePop(id, POP_MAX_VIDEY, "Videy"), "block", "capped ExoClick is not used as fallback");
  now += 5 * 60 * 1000; // ExoClick cap window over
  for (let n = 4; n <= POP_MAX_VIDEY; n++) {
    assert.equal(popOpened(firePop(id, POP_MAX_VIDEY, "Videy")), true, `videy open ${n}`);
    now += POP_MIN_GAP_MS;
  }
  assert.equal(firePop(id, POP_MAX_VIDEY, "Videy"), "skip", "5 per video, fallback pops included");
  // exo; ts turn but TS blocked -> exo; exo; (blocked while capped); exo; exo
  assert.deepEqual(brandsOpened(), ["exo", "exo", "exo", "exo", "exo"]);
  noHilltop();
  assert.deepEqual(events(), ["tap_e", "pop_n1", "pop_x1", "pop_n2", "pop_x2", "pop_n3", "pop_x3", "pop_n4", "pop_x4", "pop_n5", "pop_x5"]);
});

test("fallback: no daily cap, many videos each pop once whichever brand opens", () => {
  openImpl = (url) => (url === EXO_URL ? null : { opener: {} }); // ExoClick blocked: TrafficStars fallback
  for (let i = 0; i < 25; i++) {
    assert.equal(
      popOpened(firePop(`fbnocap${String(i).padStart(2, "0")}xx`, POP_MAX_OTHER, "UserBokep")),
      true,
    );
    now += 1_000;
  }
  assert.equal(opened.length, 25);
});

test("fallback: the memory key and shape (kdp_pop_v2) are unchanged", () => {
  openImpl = tsBlocked;
  firePop("fbmem000001", POP_MAX_OTHER, "UserBokep");
  const ls = (globalThis as unknown as { localStorage: Store }).localStorage;
  const stored = JSON.parse(ls.getItem("kdp_pop_v2") || "[]");
  const mine = stored.filter((e: { id: string }) => e.id === "fbmem000001");
  assert.equal(mine.length, 1);
  assert.equal(mine[0].n, 1);
  assert.deepEqual(Object.keys(mine[0]).sort(), ["at", "id", "n"]);
  assert.ok(stored.length <= 50, "still the last 50 videos");
});

test("popOpened is true for TrafficStars, ExoClick and HilltopAds, false for block/skip", () => {
  assert.equal(popOpened("ok"), true);
  assert.equal(popOpened("exo"), true);
  assert.equal(popOpened("hta"), true);
  assert.equal(popOpened("wynq"), true);
  assert.equal(popOpened("block"), false);
  assert.equal(popOpened("skip"), false);
});

test("first entitled play tap logs tap_e and still opens the popunder; a retry does not log again", () => {
  const id = "tape0000001";
  assert.equal(notePlayTap(id, POP_MAX_OTHER, "UserBokep"), "entitled");
  assert.deepEqual(events(), ["tap_e"]);
  assert.equal(firePop(id, POP_MAX_OTHER, "UserBokep"), "exo");
  assert.equal(opened.length, 1);
  assert.deepEqual(
    events(),
    ["tap_e", "pop_n1", "pop_x1"],
    "tap_e is once per session even when firePop also tries to log it",
  );
});

test("Videy later taps (#2 through #5) do not log a new tap_e or tap_r", () => {
  const id = "tapvidey001";
  assert.equal(popOpened(firePop(id, POP_MAX_VIDEY, "Videy")), true);
  for (let n = 2; n <= POP_MAX_VIDEY; n++) {
    now += POP_MIN_GAP_MS + 1;
    assert.equal(notePlayTap(id, POP_MAX_VIDEY, "Videy"), "later");
    assert.equal(popOpened(firePop(id, POP_MAX_VIDEY, "Videy")), true, `videy open ${n}`);
  }
  assert.equal(events().filter((e) => e === "tap_e").length, 1);
  assert.equal(events().includes("tap_r"), false);
  assert.deepEqual(
    events().filter((e) => e.startsWith("pop_n")),
    ["pop_n1", "pop_n2", "pop_n3", "pop_n4", "pop_n5"],
  );
});

test("a revisit of a video already at its cap logs tap_r and firePop does not open a tab", () => {
  const id = "tapr0000001";
  assert.equal(popOpened(firePop(id, POP_MAX_OTHER, "UserBokep")), true);
  beacons = [];
  opened = [];
  now += POP_MIN_GAP_MS + 1;
  assert.equal(popsLeft(id, POP_MAX_OTHER), false);
  assert.equal(notePlayTap(id, POP_MAX_OTHER, "UserBokep"), "revisit");
  assert.deepEqual(events(), ["tap_r"]);
  assert.equal(firePop(id, POP_MAX_OTHER, "UserBokep"), "skip");
  assert.equal(opened.length, 0);
  assert.deepEqual(events(), ["tap_r"], "skip does not log another tap");
});

test("fallback: a window that closes shortly after open is not counted and falls back", () => {
  const delayedClose = (url: string) => {
    if (url.includes(TS_HOST)) {
      let checks = 0;
      return {
        opener: {},
        get closed() {
          return ++checks > 1;
        },
      };
    }
    return { opener: {} };
  };
  openImpl = delayedClose;
  assert.equal(firePop("fbdelay0001", POP_MAX_OTHER, "UserBokep"), "exo");
  assert.ok(opened.includes(EXO_URL));
  assert.deepEqual(
    events(),
    ["tap_e", "pop_n1", "pop_x1"],
    "only the confirmed ExoClick open is logged",
  );
});

test("fallback: TrafficStars and ExoClick both close shortly after open -> block, no slot used", () => {
  const id = "fbdelaywq01";
  openImpl = () => {
    let checks = 0;
    return {
      opener: {},
      get closed() {
        return ++checks > 1;
      },
    };
  };
  assert.equal(firePop(id, POP_MAX_OTHER, "IndoAV"), "block");
  assert.deepEqual(events(), ["tap_e"]);
  assert.equal(canPop(id, POP_MAX_OTHER), true, "no slot used");
});

test("fallback: both brands close shortly after open -> block, no slot used", () => {
  const id = "fbdelayall1";
  openImpl = () => {
    let checks = 0;
    return {
      opener: {},
      get closed() {
        return ++checks > 1;
      },
    };
  };
  assert.equal(firePop(id, POP_MAX_OTHER, "UserBokep"), "block");
  assert.deepEqual(events(), ["tap_e"], "no pop_n when no tab is confirmed");
  assert.equal(canPop(id, POP_MAX_OTHER), true, "no slot used");
});

test("sources: ExoClick zone is not a satellite zone, only the tap paths open it, and never on owner paths", () => {
  assert.equal(EXO_ZONE, "6055468");
  assert.notEqual(EXO_ZONE, "6088480");
  assert.notEqual(EXO_ZONE, "6088490");
  const here = new URL(".", import.meta.url);
  const src = readFileSync(new URL("card-popunder.ts", here), "utf8");
  assert.equal(
    (src.match(/window\.open\(/g) || []).length,
    1,
    "a single window.open call site (openTab)",
  );
  for (const rel of ["tap-popunder.tsx", "ts-videy-popunder.tsx"]) {
    const t = readFileSync(new URL(rel, here), "utf8");
    assert.equal(t.includes("pemsrv"), false, `${rel} must not hold its own ad URL`);
    assert.equal(
      t.includes("notePlayTap"),
      true,
      `${rel} must log first play taps through notePlayTap`,
    );
  }
  assert.equal(
    /rapidfire|rodexchange|createElement\(\s*["']script/.test(src),
    false,
    "no Wynq script is ever injected by the popunder code",
  );
  const client = readFileSync(new URL("../lib/player-log-client.ts", here), "utf8");
  assert.equal(client.includes('"pop_w1"'), true);
  assert.equal(client.includes('"tap_e"'), true);
  assert.equal(client.includes('"tap_r"'), true);
});

// ---- Dec 13, 2026: TrafficStars strict #1 again (PR #372 reach probe + 24h kdp_pop_bad removed) ----

const popSource = readFileSync(
  fileURLToPath(new URL("./card-popunder.ts", import.meta.url)),
  "utf8",
);
const code = popSource.replace(/^\s*\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");

test("sources: no HEAD reach probe, no fetch, no late-close timer, no 24h brand lockout", () => {
  assert.equal(/method:\s*"HEAD"/.test(code), false);
  assert.equal(code.includes("fetch("), false);
  assert.equal(code.includes('pemsrv.com/"'), false, "no ExoClick domain-root probe");
  assert.equal(code.includes("setTimeout"), false);
  assert.equal(/LATE_CLOSE|warmPopProbe|brandUsable|markBad|BAD_TTL/.test(code), false);
  assert.equal(code.includes("setItem(LEGACY_BAD_KEY"), false, "kdp_pop_bad is never written");
  for (const f of ["../components/tap-popunder.tsx", "../components/video/videy-player.tsx"]) {
    const src = readFileSync(fileURLToPath(new URL(f, import.meta.url)), "utf8");
    assert.equal(src.includes("warmPopProbe"), false, f);
  }
});

test("a stale kdp_pop_bad never skips a brand: fresh browser opens ExoClick first", () => {
  localStorage.setItem("kdp_pop_bad", JSON.stringify({ ts: now - 1000, exo: now - 1000 }));
  assert.equal(firePop("tsfirst0001", POP_MAX_OTHER, "IndoAV"), "exo");
  assert.equal(opened.length, 1);
  assert.equal(opened[0], EXO_URL, "ExoClick link opened, nothing skipped");
  assert.deepEqual(events(), ["tap_e", "pop_n1", "pop_x1"], "no pop_w / pop_lc");
});

test("stale kdp_pop_bad is cleared (localStorage and sessionStorage), and clearing never throws", () => {
  localStorage.setItem("kdp_pop_bad", "{}");
  sessionStorage.setItem("kdp_pop_bad", "{}");
  localStorage.setItem("kdp_pop_v2", "[]");
  clearLegacyPopBad();
  assert.equal(localStorage.getItem("kdp_pop_bad"), null);
  assert.equal(sessionStorage.getItem("kdp_pop_bad"), null);
  assert.equal(localStorage.getItem("kdp_pop_v2"), "[]", "other keys untouched");
  localStorage.setItem("kdp_pop_bad", "{}");
  firePop("clearbad001", POP_MAX_OTHER, "IndoAV");
  assert.equal(localStorage.getItem("kdp_pop_bad"), null, "firePop also clears it");
  const g = globalThis as unknown as { localStorage: unknown; sessionStorage: unknown };
  const throwing = {
    getItem: () => {
      throw new Error("denied");
    },
    setItem: () => {
      throw new Error("denied");
    },
    removeItem: () => {
      throw new Error("denied");
    },
  };
  g.localStorage = throwing;
  g.sessionStorage = throwing;
  assert.doesNotThrow(() => clearLegacyPopBad());
});

test("a tab closed a moment after opening is NOT treated as a block: no timers, no lockout, slot stays used", () => {
  const id = "noclose0001";
  const tsTab = { opener: {}, closed: false };
  openImpl = (url) => (url.includes(TS_HOST) ? tsTab : { opener: {}, closed: false });
  assert.equal(firePop(id, POP_MAX_OTHER, "IndoAV"), "exo");
  tsTab.closed = true; // a blocker kills it later; the page does not react
  assert.equal(canPop(id, POP_MAX_OTHER), false, "the tap's one slot stays used");
  assert.equal(localStorage.getItem("kdp_pop_bad"), null);
  assert.equal(events().includes("pop_lc"), false);
  opened = [];
  openImpl = () => ({ opener: {}, closed: false });
  assert.equal(firePop("noclose0002", POP_MAX_OTHER, "IndoAV"), "ok");
  assert.ok(opened[0].includes(TS_HOST), "next entitled tap takes the next turn: TrafficStars first");
});

test("chain (non-Videy, fresh browser): ExoClick -> TrafficStars, then block; never HilltopAds or Wynq", () => {
  const order: string[] = [];
  openImpl = (url) => {
    order.push(url);
    return null;
  };
  assert.equal(firePop("chain000001", POP_MAX_OTHER, "IndoAV"), "block");
  assert.deepEqual(order.map(brandOf), ["exo", "ts"]);
  order.length = 0;
  opened = [];
  openImpl = (url) => (url.includes(TS_HOST) ? null : { opener: {} });
  assert.equal(firePop("chain000002", POP_MAX_OTHER, "IndoAV"), "exo");
  assert.deepEqual(opened, [EXO_URL]);
});

// ---- Dec 13, 2026: per-player chain, Wynq removed ----

// ---- Dec 27, 2026: rotation ExoClick -> TrafficStars (HilltopAds removed later the same day), every entitled tap ----

test("popOrder: starts at the turn and cycles; a capped ExoClick is left out", () => {
  assert.deepEqual(popOrder("exo", false), ["exo", "ts"]);
  assert.deepEqual(popOrder("ts", false), ["ts", "exo"]);
  assert.deepEqual(popOrder("exo", true), ["ts"]);
  assert.deepEqual(popOrder("ts", true), ["ts"]);
  assert.equal(code.includes("naive-many.com"), false, "HilltopAds link removed from the popunder code");
});

test("entitled taps rotate ExoClick, TrafficStars, ExoClick, across Videy and other players", () => {
  const seq: string[] = [];
  const vids: [
    string,
    number,
    "Videy" | "IndoAV" | "UserBokep" | "Streamtape",
    "videy" | "main",
  ][] = [
    ["altvidey001", POP_MAX_VIDEY, "Videy", "videy"],
    ["altindo0001", POP_MAX_OTHER, "IndoAV", "main"],
    ["altuser0001", POP_MAX_OTHER, "UserBokep", "main"],
    ["altvidey002", POP_MAX_VIDEY, "Videy", "videy"],
    ["altstrm0001", POP_MAX_OTHER, "Streamtape", "main"],
    ["altputar001", POP_MAX_OTHER, "Streamtape", "main"],
  ];
  for (const [id, max, host, chain] of vids) {
    now += POP_MIN_GAP_MS + 1;
    seq.push(firePop(id, max, host, chain));
  }
  assert.deepEqual(seq, ["exo", "ok", "exo", "ok", "exo", "ok"]);
  assert.deepEqual(brandsOpened(), ["exo", "ts", "exo", "ts", "exo", "ts"]);
  noHilltop();
  // Attribution follows the brand that opened: pop_x1 on ExoClick opens, no brand row on TrafficStars opens.
  assert.deepEqual(beacons.filter((b) => b.event === "pop_x1").map((b) => b.id), ["altvidey001", "altuser0001", "altstrm0001"]);
  assert.equal(beacons.some((b) => b.event.startsWith("pop_h")), false, "no pop_h is written any more");
  assert.equal(beacons.filter((b) => b.event === "pop_n1").length, 6);
});

test("later Videy control taps (#2-#5) keep alternating ExoClick and TrafficStars instead of piling on one", () => {
  const id = "vdrotate001";
  const seq: string[] = [];
  for (let n = 1; n <= POP_MAX_VIDEY; n++) {
    seq.push(firePop(id, POP_MAX_VIDEY, "Videy", "videy"));
    now += POP_MIN_GAP_MS;
  }
  assert.deepEqual(seq, ["exo", "ok", "exo", "ok", "exo"]);
  assert.deepEqual(events().filter((e) => /^pop_[xh]\d/.test(e)), ["pop_x1", "pop_x3", "pop_x5"]);
  assert.equal(nextFirstPlayBrand(), "ts", "5 opens: exo ts exo ts exo -> next ts");
});

test("stored 'hta' (old HilltopAds turn) is treated as ExoClick: tries exo, ts; HilltopAds never opened", () => {
  localStorage.setItem("kdp_pop_alt_v1", "hta");
  assert.equal(nextFirstPlayBrand(), "exo");
  let order: string[] = [];
  openImpl = (url) => {
    order.push(url);
    return url === TS_URL ? { opener: {} } : null;
  };
  assert.equal(firePop("htaorder001", POP_MAX_OTHER, "IndoAV"), "ok");
  assert.deepEqual(order.map(brandOf), ["exo", "ts"]);
  assert.deepEqual(brandsOpened(), ["ts"]);
  assert.equal(nextFirstPlayBrand(), "ts", "turn moves on by the scheduled turn (hta = exo -> ts)");
  assert.equal(localStorage.getItem("kdp_pop_alt_v1"), "ts");

  localStorage.setItem("kdp_pop_alt_v1", "hta");
  order = [];
  opened = [];
  beacons = [];
  openImpl = (url) => {
    order.push(url);
    return { opener: {} };
  };
  now += POP_MIN_GAP_MS + 1;
  assert.equal(firePop("htaorder002", POP_MAX_VIDEY, "Videy", "videy"), "exo");
  assert.deepEqual(order.map(brandOf), ["exo"]);
  assert.deepEqual(events(), ["tap_e", "pop_n1", "pop_x1"]);
  noHilltop();
});

test("TrafficStars turn, TrafficStars blocked: ExoClick fallback opens, still one tab, turn moves to exo", () => {
  localStorage.setItem("kdp_pop_alt_v1", "ts");
  const order: string[] = [];
  openImpl = (url) => {
    order.push(url);
    return url.includes(TS_HOST) ? null : { opener: {} };
  };
  assert.equal(firePop("tsorder0001", POP_MAX_VIDEY, "Videy", "videy"), "exo");
  assert.deepEqual(order.map(brandOf), ["ts", "exo"]);
  assert.deepEqual(brandsOpened(), ["exo"]);
  assert.deepEqual(events(), ["tap_e", "pop_n1", "pop_x1"]);
  assert.equal(nextFirstPlayBrand(), "exo");
  noHilltop();
});

test("ExoClick turn, ExoClick blocked: TrafficStars fallback opens, still one tab, turn moves to ts", () => {
  const order: string[] = [];
  openImpl = (url) => {
    order.push(url);
    return url === EXO_URL ? null : { opener: {} };
  };
  assert.equal(firePop("turnexo0002", POP_MAX_OTHER, "UserBokep"), "ok");
  assert.deepEqual(order.map(brandOf), ["exo", "ts"]);
  assert.deepEqual(brandsOpened(), ["ts"]);
  assert.equal(nextFirstPlayBrand(), "ts");
});

test("old Dec 18 turns migrate cleanly: stored 'ts' stays TrafficStars, stored 'exo' stays ExoClick", () => {
  localStorage.setItem("kdp_pop_alt_v1", "ts");
  assert.equal(nextFirstPlayBrand(), "ts");
  assert.equal(firePop("migrate0001", POP_MAX_OTHER, "IndoAV"), "ok");
  assert.equal(localStorage.getItem("kdp_pop_alt_v1"), "exo");
  localStorage.setItem("kdp_pop_alt_v1", "exo");
  assert.equal(nextFirstPlayBrand(), "exo");
});

test("rotation is stored per browser in localStorage and survives a new page", () => {
  localStorage.removeItem("kdp_pop_alt_v1"); // fresh browser
  assert.equal(nextFirstPlayBrand(), "ts", "fresh browser starts with TrafficStars (Dec 29, 2026)");
  assert.equal(firePop("persist0001", POP_MAX_OTHER, "IndoAV"), "ok");
  assert.equal(localStorage.getItem("kdp_pop_alt_v1"), "exo");
  // New page load: in-memory copy gone, localStorage kept.
  resetPopAltMemory();
  assert.equal(nextFirstPlayBrand(), "exo");
  now += POP_MIN_GAP_MS + 1;
  assert.equal(firePop("persist0002", POP_MAX_VIDEY, "Videy", "videy"), "exo");
  assert.equal(localStorage.getItem("kdp_pop_alt_v1"), "ts");
  resetPopAltMemory();
  assert.equal(nextFirstPlayBrand(), "ts");
  // Another tab wrote the turn: this tab reads it.
  localStorage.setItem("kdp_pop_alt_v1", "exo");
  assert.equal(nextFirstPlayBrand(), "exo");
  localStorage.setItem("kdp_pop_alt_v1", "garbage");
  resetPopAltMemory();
  assert.equal(nextFirstPlayBrand(), "ts", "junk value = TrafficStars");
});

test("a fully blocked tap keeps its turn (first play and later Videy tap); the retry uses the same order", () => {
  openImpl = () => null;
  assert.equal(firePop("blkturn0001", POP_MAX_VIDEY, "Videy", "videy"), "block");
  assert.equal(nextFirstPlayBrand(), "exo");
  assert.equal(localStorage.getItem("kdp_pop_alt_v1"), "exo", "turn not moved");
  openImpl = () => ({ opener: {} });
  assert.equal(firePop("blkturn0001", POP_MAX_VIDEY, "Videy", "videy"), "exo", "retry still ExoClick first");
  assert.equal(nextFirstPlayBrand(), "ts");
  now += POP_MIN_GAP_MS;
  openImpl = () => null;
  assert.equal(firePop("blkturn0001", POP_MAX_VIDEY, "Videy", "videy"), "block", "later Videy tap blocked");
  assert.equal(nextFirstPlayBrand(), "ts");
  openImpl = () => ({ opener: {} });
  assert.equal(firePop("blkturn0001", POP_MAX_VIDEY, "Videy", "videy"), "ok", "retry still TrafficStars first");
  assert.equal(nextFirstPlayBrand(), "exo");
});

test("ExoClick turn while ExoClick is capped: ExoClick is not tried, TrafficStars goes first, turn moves to ts", () => {
  const t = now;
  localStorage.setItem("kdp_exo_v1", JSON.stringify([t - 10_000, t - 5_000, t - 1_000]));
  const order: string[] = [];
  openImpl = (url) => {
    order.push(url);
    return { opener: {} };
  };
  assert.equal(firePop("capturn0001", POP_MAX_VIDEY, "Videy", "videy"), "ok");
  assert.equal(order.length, 1);
  assert.ok(order[0].includes(TS_HOST), "TrafficStars first because ExoClick is capped");
  assert.equal(nextFirstPlayBrand(), "ts");
});

test("ExoClick capped and TrafficStars blocked: ExoClick is never tried as a last resort, block, turn kept", () => {
  const t = now;
  localStorage.setItem("kdp_pop_alt_v1", "hta"); // old HilltopAds turn = ExoClick turn
  localStorage.setItem("kdp_exo_v1", JSON.stringify([t - 10_000, t - 5_000, t - 1_000]));
  const order: string[] = [];
  openImpl = (url) => {
    order.push(url);
    return null;
  };
  assert.equal(firePop("capall00001", POP_MAX_OTHER, "IndoAV"), "block");
  assert.deepEqual(order.map(brandOf), ["ts"]);
  assert.equal(nextFirstPlayBrand(), "exo");
  assert.equal(canPop("capall00001", POP_MAX_OTHER), true);
});

test("revisits and skipped taps do not move the rotation", () => {
  assert.equal(firePop("revmove0001", POP_MAX_OTHER, "IndoAV"), "exo");
  now += POP_MIN_GAP_MS + 1;
  assert.equal(firePop("revmove0001", POP_MAX_OTHER, "IndoAV"), "skip");
  assert.equal(nextFirstPlayBrand(), "ts");
});

test("rotation with storage unavailable uses the in-memory turn", () => {
  const boom = () => {
    throw new DOMException("denied", "SecurityError");
  };
  const g = globalThis as unknown as { localStorage: Store };
  g.localStorage = { getItem: boom, setItem: boom, removeItem: boom, clear: boom };
  const seq: string[] = [];
  for (let i = 0; i < 6; i++) {
    now += POP_MIN_GAP_MS + 1;
    seq.push(firePop("memalt" + i + "0000", POP_MAX_OTHER, "IndoAV"));
  }
  assert.deepEqual(seq, ["ok", "exo", "ok", "exo", "ok", "exo"]);
  noHilltop();
});

test("source: HilltopAds link and zone are gone from the popunder code", () => {
  assert.equal(popSource.includes("naive-many"), false);
  assert.equal(/naive-many|HTA_DIRECT_LINK|HTA_ZONE/.test(code), false);
});

test("source: rotation key is local only, and both tap paths go through firePop", () => {
  assert.match(code, /kdp_pop_alt_v1/);
  assert.equal(/fetch\(|sendBeacon/.test(code), false);
  const layer = readFileSync(fileURLToPath(new URL("./tap-popunder.tsx", import.meta.url)), "utf8");
  const poster = readFileSync(
    fileURLToPath(new URL("./ts-videy-popunder.tsx", import.meta.url)),
    "utf8",
  );
  assert.equal(
    /kdp_pop_alt_v1/.test(layer + poster),
    false,
    "turn logic lives only in card-popunder.ts",
  );
});

test("non-Videy first play taps: first one ExoClick first, next one TrafficStars first (default chain and explicit 'main')", () => {
  const order: string[] = [];
  openImpl = (url) => {
    order.push(url);
    return { opener: {} };
  };
  assert.equal(firePop("mnchain0001", POP_MAX_OTHER, "IndoAV", "main"), "exo");
  assert.deepEqual(order, [EXO_URL]);
  order.length = 0;
  openImpl = (url) => {
    order.push(url);
    return url.includes(TS_HOST) ? null : { opener: {} };
  };
  assert.equal(firePop("mnchain0002", POP_MAX_OTHER, "UserBokep"), "exo", "TrafficStars blocked: ExoClick fallback");
  assert.deepEqual(order.map(brandOf), ["ts", "exo"]);
  noHilltop();
});

test("both brands fail: slot NOT consumed on either chain, so the next tap is entitled again", () => {
  for (const [id, max, host, chain] of [
    ["failslot001", POP_MAX_OTHER, "IndoAV", "main"],
    ["failslot002", POP_MAX_VIDEY, "Videy", "videy"],
  ] as const) {
    openImpl = () => null;
    assert.equal(firePop(id, max, host, chain), "block");
    assert.equal(canPop(id, max), true, id + " slot free");
    assert.equal(popsLeft(id, max), true, id);
    const mem = JSON.parse(localStorage.getItem("kdp_pop_v2") || "[]") as { id: string }[];
    assert.equal(
      mem.some((e) => e.id === id),
      false,
      id + " not recorded",
    );
    openImpl = () => ({ opener: {} });
    const r = firePop(id, max, host, chain);
    assert.equal(r, chain === "videy" ? "ok" : "exo", id + " next tap pops");
    assert.equal(canPop(id, max), false);
  }
});

test("Videy detection is by player (nativeVidey), and every Videy tap path passes the videy chain", () => {
  const here = new URL(".", import.meta.url);
  const layer = readFileSync(new URL("tap-popunder.tsx", here), "utf8");
  const poster = readFileSync(new URL("ts-videy-popunder.tsx", here), "utf8");
  const player = readFileSync(new URL("video/videy-player.tsx", here), "utf8");
  const watch = readFileSync(new URL("../lib/watch/watch-page.tsx", here), "utf8");
  assert.match(layer, /firePop\(videoId, max, lh, nativeVidey \? "videy" : "main"\)/);
  assert.match(poster, /firePop\(videoId, POP_MAX_VIDEY, "Videy", "videy"\)/);
  assert.match(player, /<PopTapLayer[\s\S]*?nativeVidey/);
  assert.match(watch, /isVideyItem\(item\) \? \(/, "Videy videos use the native Videy player");
  assert.equal(/lk7|WYNQ/.test(code), false, "no Wynq path in the popunder module");
});

test("Wynq is gone: worker answers the old hand-off paths with 404 and the Wynq page module is deleted", () => {
  const worker = readFileSync(
    fileURLToPath(new URL("../../scripts/cf-worker-entry.mjs", import.meta.url)),
    "utf8",
  );
  assert.equal(/wynq-pop-page|wynqPopPageResponse|wynqLinkResponse/.test(worker), false);
  assert.match(worker, /\/static\/lk7\.html/);
  assert.equal(
    existsSync(fileURLToPath(new URL("../lib/wynq-pop-page.js", import.meta.url))),
    false,
  );
});

test("no network request is made by popunder logic (no probe on mount or on tap)", () => {
  let fetches = 0;
  (globalThis as unknown as { fetch: unknown }).fetch = async () => {
    fetches++;
    return new Response(null);
  };
  clearLegacyPopBad();
  firePop("nofetch0001", POP_MAX_OTHER, "IndoAV");
  assert.equal(fetches, 0);
});

// ---- Dec 13, 2026: ExoClick 3-per-5-minutes client cap, overflow goes to TrafficStars ----

const EXO_WINDOW = 5 * 60 * 1000;
const openedBrand = () => brandsOpened()[brandsOpened().length - 1];
let vseq = 0;
/** One Videy tap on a fresh video id (so the per-video 5 s gap never interferes), 1 s after the last one. */
function videyTap(): { result: string; brand: string | undefined } {
  now += 1_000;
  // Since Dec 18, 2026 first play taps alternate; these cap tests look at taps whose turn is ExoClick.
  try {
    localStorage.setItem("kdp_pop_alt_v1", "exo");
  } catch {
    /* storage broken: handled by the test itself */
  }
  const before = opened.length;
  const result = firePop(
    "vdcap" + String(++vseq).padStart(5, "0"),
    POP_MAX_VIDEY,
    "Videy",
    "videy",
  );
  return { result, brand: opened.length > before ? openedBrand() : undefined };
}
const exoStored = () => JSON.parse(localStorage.getItem("kdp_exo_v1") || "[]") as number[];

test("Videy taps 1, 2, 3 within 5 minutes all use ExoClick #1", () => {
  for (let i = 1; i <= 3; i++) {
    const order: string[] = [];
    openImpl = (url) => {
      order.push(url);
      return { opener: {} };
    };
    const r = videyTap();
    assert.equal(r.result, "exo", "tap " + i);
    assert.deepEqual(order, [EXO_URL], "tap " + i + ": ExoClick first, TrafficStars untouched");
  }
  assert.deepEqual(brandsOpened(), ["exo", "exo", "exo"]);
  assert.equal(exoStored().length, 3);
});

test("Videy tap 4 within 5 minutes skips ExoClick #1 and opens TrafficStars #1 (ExoClick untouched)", () => {
  for (let i = 0; i < 3; i++) assert.equal(videyTap().result, "exo");
  const order: string[] = [];
  openImpl = (url) => {
    order.push(url);
    return { opener: {} };
  };
  const r = videyTap();
  assert.equal(r.result, "ok", "TrafficStars credited");
  assert.equal(order.length, 1);
  assert.ok(order[0].includes(TS_HOST), "TrafficStars is the first and only URL tried");
  assert.equal(exoStored().length, 3, "a TrafficStars open does not add an ExoClick timestamp");
  // tap 5 as well
  assert.equal(videyTap().result, "ok");
  assert.deepEqual(brandsOpened(), ["exo", "exo", "exo", "ts", "ts"]);
});

test("tap 4 logs as a normal TrafficStars open (pop_n, no pop_x) so /pemilik credits TrafficStars", () => {
  for (let i = 0; i < 3; i++) videyTap();
  beacons = [];
  assert.equal(videyTap().result, "ok");
  const ev = events();
  assert.ok(ev.includes("pop_n1"));
  assert.equal(
    ev.some((e) => e.startsWith("pop_x")),
    false,
  );
});

test("after 5 minutes the timestamps prune and Videy goes back to ExoClick #1", () => {
  for (let i = 0; i < 3; i++) videyTap();
  assert.equal(videyTap().result, "ok", "capped inside the window");
  now += EXO_WINDOW; // the oldest Exo open (3 s before the 4th tap) is now older than 5 minutes... all three expire
  const order: string[] = [];
  openImpl = (url) => {
    order.push(url);
    return { opener: {} };
  };
  assert.equal(videyTap().result, "exo");
  assert.deepEqual(order, [EXO_URL]);
  assert.equal(exoStored().length, 1, "old timestamps pruned from storage on the next write");
});

test("the window rolls: once only the oldest open expires, Videy returns to ExoClick for exactly one tap", () => {
  const t0 = now;
  videyTap(); // t0+1s
  now = t0 + 100_000;
  videyTap(); // t0+101s
  now = t0 + 200_000;
  videyTap(); // t0+201s
  assert.equal(videyTap().result, "ok", "3 opens in the window: capped");
  now = t0 + 1_000 + EXO_WINDOW; // first open is exactly 300000 ms old: expired (age >= window)
  const r5 = videyTap(); // now = +1s more
  assert.equal(r5.result, "exo", "only 2 opens left in the window, ExoClick is #1 again");
  assert.equal(videyTap().result, "ok", "that open made it 3 again");
});

test("an open exactly 299,999 ms old still counts; exactly 300,000 ms old does not", () => {
  const t0 = now;
  for (let i = 0; i < 3; i++) {
    openImpl = () => ({ opener: {} });
    localStorage.setItem("kdp_pop_alt_v1", "exo");
    firePop("edge" + i + "000000", POP_MAX_VIDEY, "Videy", "videy");
  }
  assert.equal(exoStored().length, 3);
  now = t0 + EXO_WINDOW - 1;
  localStorage.setItem("kdp_pop_alt_v1", "exo");
  assert.equal(firePop("edgeA0000000", POP_MAX_VIDEY, "Videy", "videy"), "ok", "still capped");
  now = t0 + EXO_WINDOW;
  localStorage.setItem("kdp_pop_alt_v1", "exo");
  assert.equal(firePop("edgeB0000000", POP_MAX_VIDEY, "Videy", "videy"), "exo", "window over");
});

test("ExoClick opens on non-Videy videos (first choice or fallback) count toward the 3-per-5-minutes cap", () => {
  openImpl = (url) => (url === EXO_URL ? { opener: {} } : null); // TrafficStars blocked
  for (let i = 1; i <= 3; i++) {
    now += 1_000;
    assert.equal(firePop("fb" + i + "0000000", POP_MAX_OTHER, "IndoAV"), "exo");
  }
  assert.equal(exoStored().length, 3, "three fallback opens recorded");
  openImpl = () => ({ opener: {} });
  assert.equal(videyTap().result, "ok", "Videy now starts with TrafficStars");
  assert.equal(openedBrand(), "ts");
});

test("a non-Videy TrafficStars open never counts toward the ExoClick cap", () => {
  for (let i = 1; i <= 5; i++) {
    now += 1_000;
    localStorage.setItem("kdp_pop_alt_v1", "ts"); // TrafficStars turn every time
    assert.equal(firePop("tsok" + i + "000000", POP_MAX_OTHER, "IndoAV"), "ok");
  }
  assert.equal(exoStored().length, 0);
  assert.equal(videyTap().result, "exo");
});

test("blocked/failed opens do not increment the ExoClick counter or burn the slot", () => {
  openImpl = () => null;
  for (let i = 0; i < 5; i++) {
    now += 1_000;
    assert.equal(firePop("blk" + i + "0000000", POP_MAX_VIDEY, "Videy", "videy"), "block");
  }
  assert.equal(exoStored().length, 0);
  assert.equal(localStorage.getItem("kdp_exo_v1"), null, "nothing written");
  // Exo blocked, TrafficStars fallback opens: counter still untouched (Exo did not open).
  openImpl = (url) => (url === EXO_URL ? null : { opener: {} });
  assert.equal(videyTap().result, "ok");
  assert.equal(exoStored().length, 0);
  // Window opens but is closed right away: that is a block too.
  openImpl = () => ({ opener: {}, closed: true });
  assert.equal(videyTap().result, "block");
  assert.equal(exoStored().length, 0);
  // So the next real Videy taps still use ExoClick for all three slots.
  openImpl = () => ({ opener: {} });
  for (let i = 0; i < 3; i++) assert.equal(videyTap().result, "exo");
  assert.equal(videyTap().result, "ok");
});

test("a capped tap whose TrafficStars open fails is a block, never the capped ExoClick or HilltopAds", () => {
  for (let i = 0; i < 3; i++) videyTap();
  openImpl = tsBlocked;
  const r = videyTap();
  assert.equal(r.result, "block", "capped, TrafficStars failed: nothing opens");
  assert.equal(r.brand, undefined);
  assert.equal(exoStored().length, 3, "no capped ExoClick open was recorded");
  noHilltop();
});

test("storage errors (private browsing) degrade to the in-memory counter and popunders still open", () => {
  const boom = () => {
    throw new DOMException("denied", "SecurityError");
  };
  const g = globalThis as unknown as { localStorage: Store };
  g.localStorage = { getItem: boom, setItem: boom, removeItem: boom, clear: boom };
  // Storage broken: the in-memory turn alternates ts, exo, ... and popunders still open.
  const seq: string[] = [];
  for (let i = 0; i < 6; i++) seq.push(videyTap().result);
  assert.deepEqual(
    seq,
    ["ok", "exo", "ok", "exo", "ok", "exo"],
    "plays with storage broken, rotating",
  );
  // 2 ExoClick opens in memory so far; a 3rd makes the cap.

});

test("localStorage that throws on access (property getter) and write-only failures do not break playback", () => {
  const g = globalThis as unknown as Record<string, unknown>;
  Object.defineProperty(g, "localStorage", {
    configurable: true,
    get() {
      throw new DOMException("blocked", "SecurityError");
    },
  });
  try {
    assert.equal(videyTap().result, "ok", "storage blocked: starts on the TrafficStars turn");
    assert.equal(videyTap().result, "exo", "in-memory turn rotates");
  } finally {
    Object.defineProperty(g, "localStorage", {
      configurable: true,
      writable: true,
      value: memoryStore(),
    });
  }
  // Reads work, writes fail (quota exceeded): the memory copy carries the count.
  resetExoCapMemory();
  resetPopAltMemory();
  const ok = memoryStore();
  g.localStorage = {
    ...ok,
    setItem: () => {
      throw new DOMException("full", "QuotaExceededError");
    },
  };
  const seq: string[] = [];
  for (let i = 0; i < 6; i++) seq.push(videyTap().result);
  assert.deepEqual(seq, ["ok", "exo", "ok", "exo", "ok", "exo"]);
  assert.equal(videyTap().result, "ok", "TS turn");
  assert.equal(videyTap().result, "ok", "ExoClick turn, but the memory copy caps ExoClick at 3: TrafficStars");
  assert.equal(videyTap().result, "ok", "TS turn");
  assert.equal(videyTap().result, "ok", "ExoClick turn, still capped: TrafficStars");
});

test("corrupt or hostile stored values are ignored (no throw, treated as empty)", () => {
  for (const raw of ["not json", "{}", "null", '["a",1e999,-5,{}]', '"x"']) {
    resetExoCapMemory();
    localStorage.setItem("kdp_exo_v1", raw);
    assert.equal(videyTap().result, "exo", raw);
  }
});

test("another tab's ExoClick opens (shared localStorage) count toward this tab's cap", () => {
  const t = now;
  localStorage.setItem("kdp_exo_v1", JSON.stringify([t - 10_000, t - 5_000, t - 1_000]));
  assert.equal(videyTap().result, "ok");
});

test("a stored timestamp from the future (clock moved back) is ignored", () => {
  const t = now;
  localStorage.setItem("kdp_exo_v1", JSON.stringify([t + 60_000, t + 70_000, t + 80_000]));
  assert.equal(videyTap().result, "exo");
});

test("exo cap keeps the other rules: non-Videy chain unchanged, revisit does not pop, per-video cap holds", () => {
  for (let i = 0; i < 3; i++) videyTap();
  // non-Videy video still TrafficStars #1, then ExoClick #2 only on failure
  const order: string[] = [];
  openImpl = (url) => {
    order.push(url);
    return { opener: {} };
  };
  assert.equal(firePop("keep00000001", POP_MAX_OTHER, "IndoAV"), "ok");
  assert.equal(order.length, 1);
  assert.ok(order[0].includes(TS_HOST));
  // revisit: no tab, no counter change
  const before = exoStored().length;
  now += POP_MIN_GAP_MS + 1;
  assert.equal(firePop("keep00000001", POP_MAX_OTHER, "IndoAV"), "skip");
  assert.equal(exoStored().length, before);
  // the same Videy video keeps its 5-per-video cap
  const id = "keepvidey001";
  let n = 0;
  for (let i = 0; i < 8; i++) {
    now += POP_MIN_GAP_MS + 1;
    if (firePop(id, POP_MAX_VIDEY, "Videy", "videy") !== "skip") n++;
  }
  assert.equal(n, POP_MAX_VIDEY);
});

test("source: exo cap wiring has no network, timers, KV or env, and Wynq is still absent", () => {
  assert.match(code, /exoCapReachedNow\(Date\.now\(\)\)/);
  assert.match(code, /if \(result === "exo"\) recordExoOpen\(now\)/);
  assert.equal(/Wynq|wynq\(|lk7/.test(code.replace(/"wynq"/g, "")), false);
  const cap = readFileSync(
    fileURLToPath(new URL("../lib/exo-cap.ts", import.meta.url)),
    "utf8",
  ).replace(/\/\*[\s\S]*?\*\//g, "");
  assert.equal(
    /fetch\(|setTimeout|sendBeacon|XMLHttpRequest|process\.env|import\.meta\.env|document\.cookie/.test(
      cap,
    ),
    false,
  );
});

test("Dec 29, 2026: a fresh browser opens TrafficStars first, then ExoClick, then TrafficStars", () => {
  localStorage.removeItem("kdp_pop_alt_v1");
  const seq: string[] = [];
  for (let i = 0; i < 4; i++) {
    now += POP_MIN_GAP_MS + 1;
    seq.push(firePop("tsfirst" + i + "000", POP_MAX_OTHER, "IndoAV"));
  }
  assert.deepEqual(seq, ["ok", "exo", "ok", "exo"]);
  assert.deepEqual(popOrder("ts", false), ["ts", "exo"]);
  assert.deepEqual(popOrder("exo", false), ["exo", "ts"]);
});

// ---- Jan 2, 2027: live 3-network rotation TrafficStars -> ExoClick -> Adsterra (HilltopAds' old slot) ----
const ADS_URL = "https://full-measure.org/4/3e44639165062d291d75c6d09a3ba9aa";
const brand3 = (u: string) => (u === ADS_URL ? "ads" : brandOf(u));

test("live rotation is TrafficStars, ExoClick, Adsterra with the Adsterra direct link", () => {
  assert.deepEqual([...POP_ROTATION], ["ts", "exo", "ads"]);
  assert.equal(ADSTERRA_DIRECT_LINK, ADS_URL);
  setPopRotationForTests(null);
  assert.deepEqual(popOrder("ts", false), ["ts", "exo", "ads"]);
  assert.deepEqual(popOrder("exo", false), ["exo", "ads", "ts"]);
  assert.deepEqual(popOrder("ads", false), ["ads", "ts", "exo"]);
  assert.deepEqual(popOrder("exo", true), ["ads", "ts"], "capped ExoClick is left out");
  assert.deepEqual(popOrder("ads", true), ["ads", "ts"]);
});

test("3-network: entitled taps open TrafficStars, ExoClick, Adsterra, TrafficStars in turn (fresh browser)", () => {
  setPopRotationForTests(null);
  localStorage.removeItem("kdp_pop_alt_v1");
  const got: string[] = [];
  for (let i = 0; i < 4; i++) {
    opened = [];
    const r = firePop(`ads3rot00${i}`, POP_MAX_OTHER, "IndoAV");
    assert.ok(popOpened(r));
    got.push(brand3(opened[0]));
    now += 10_000;
  }
  assert.deepEqual(got, ["ts", "exo", "ads", "ts"]);
});

test("3-network: Adsterra open returns 'ads', logs pop_n1 + pop_h1, and moves the turn to TrafficStars", () => {
  setPopRotationForTests(null);
  localStorage.setItem("kdp_pop_alt_v1", "ads");
  assert.equal(firePop("ads3log001", POP_MAX_OTHER, "IndoAV"), "ads");
  assert.deepEqual(opened, [ADS_URL]);
  const ev = beacons.filter((b) => b.id === "ads3log001").map((b) => b.event);
  assert.ok(ev.includes("pop_n1") && ev.includes("pop_h1") && !ev.includes("pop_x1"));
  assert.equal(nextFirstPlayBrand(), "ts");
});

test("3-network: Adsterra blocked on its turn falls back to TrafficStars in the same tap, one tab", () => {
  setPopRotationForTests(null);
  localStorage.setItem("kdp_pop_alt_v1", "ads");
  openImpl = (url) => (url === ADS_URL ? null : { opener: {} });
  assert.equal(firePop("ads3fb0001", POP_MAX_OTHER, "IndoAV"), "ok");
  assert.deepEqual(opened.map(brand3), ["ts"], "only the TrafficStars tab opened");
  assert.equal(nextFirstPlayBrand(), "ts", "turn moves by the scheduled turn (ads -> ts)");
});

test("3-network: all three blocked -> 'block', nothing counted, turn kept", () => {
  setPopRotationForTests(null);
  localStorage.setItem("kdp_pop_alt_v1", "ts");
  openImpl = () => null;
  assert.equal(firePop("ads3blk001", POP_MAX_OTHER, "IndoAV"), "block");
  assert.deepEqual(opened, [], "no tab opened");
  assert.equal(nextFirstPlayBrand(), "ts");
  openImpl = () => ({ opener: {} });
  assert.equal(firePop("ads3blk001", POP_MAX_OTHER, "IndoAV"), "ok", "retry is entitled again");
});
