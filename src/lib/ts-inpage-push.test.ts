import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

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
  TS_INPAGE_SDK,
  TS_INPAGE_SPOT,
  hasAgeConsent,
  scheduleInPagePush,
  shouldLoadInPagePush,
  startInPagePush,
  whenIdle,
} = await import("./ts-inpage-push.ts");

type ScriptEl = {
  src: string;
  async: boolean;
  onload: ((this: ScriptEl, ev?: unknown) => void) | null;
  addEventListener: (type: string, fn: () => void, opts?: { once?: boolean }) => void;
};

function memoryStore() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    setItem: (k: string, v: string) => {
      m.set(k, String(v));
    },
    removeItem: (k: string) => {
      m.delete(k);
    },
    clear: () => m.clear(),
  };
}

function installDom(opts: { cookie?: string; readyState?: string; path?: string } = {}) {
  const scripts: ScriptEl[] = [];
  const loaders = new Map<ScriptEl, Array<() => void>>();
  const listeners: Record<string, Array<() => void>> = {};
  const store = memoryStore();
  const document = {
    cookie: opts.cookie ?? "",
    readyState: opts.readyState ?? "complete",
    body: {
      appendChild(el: ScriptEl) {
        scripts.push(el);
        return el;
      },
    },
    querySelector(sel: string) {
      const m = /src="([^"]+)"/.exec(sel);
      if (!m) return null;
      return scripts.find((s) => s.src === m[1]) ?? null;
    },
    createElement(tag: string) {
      if (tag !== "script") throw new Error(`unexpected tag ${tag}`);
      const el: ScriptEl = {
        src: "",
        async: false,
        onload: null,
        addEventListener(type, fn) {
          if (type !== "load") return;
          const list = loaders.get(el) ?? [];
          list.push(fn);
          loaders.set(el, list);
        },
      };
      return el;
    },
  };
  const idleCbs: Array<{ cb: () => void; timeout?: number }> = [];
  const timers = new Map<number, ReturnType<typeof setTimeout>>();
  let nextTimer = 1;
  const windowObj: Record<string, unknown> = {
    document,
    location: { pathname: opts.path ?? "/" },
    localStorage: store,
    addEventListener(type: string, fn: () => void) {
      (listeners[type] ??= []).push(fn);
    },
    requestIdleCallback(cb: () => void, opt?: { timeout?: number }) {
      idleCbs.push({ cb, timeout: opt?.timeout });
      return idleCbs.length;
    },
    cancelIdleCallback(id: number) {
      idleCbs[id - 1] = { cb: () => {} };
    },
    setTimeout(fn: () => void, ms: number) {
      const id = nextTimer++;
      timers.set(id, setTimeout(fn, ms));
      return id;
    },
    clearTimeout(id: number) {
      const t = timers.get(id);
      if (t) clearTimeout(t);
      timers.delete(id);
    },
    setInterval(fn: () => void, ms: number) {
      const id = nextTimer++;
      timers.set(id, setInterval(fn, ms) as unknown as ReturnType<typeof setTimeout>);
      return id;
    },
    clearInterval(id: number) {
      const t = timers.get(id);
      if (t) clearInterval(t as unknown as ReturnType<typeof setInterval>);
      timers.delete(id);
    },
  };
  const g = globalThis as unknown as Record<string, unknown>;
  const prev = { window: g.window, document: g.document, requestIdleCallback: g.requestIdleCallback, cancelIdleCallback: g.cancelIdleCallback, localStorage: g.localStorage };
  g.window = windowObj;
  g.document = document;
  g.requestIdleCallback = windowObj.requestIdleCallback;
  g.cancelIdleCallback = windowObj.cancelIdleCallback;
  g.localStorage = store;
  return {
    window: windowObj,
    document,
    scripts,
    idleCbs,
    listeners,
    store,
    fireLoad(el: ScriptEl) {
      el.onload?.call(el);
      for (const fn of loaders.get(el) ?? []) fn();
    },
    restore() {
      for (const t of timers.values()) {
        clearTimeout(t);
        clearInterval(t as unknown as ReturnType<typeof setInterval>);
      }
      if (prev.window === undefined) delete g.window;
      else g.window = prev.window;
      if (prev.document === undefined) delete g.document;
      else g.document = prev.document;
      if (prev.requestIdleCallback === undefined) delete g.requestIdleCallback;
      else g.requestIdleCallback = prev.requestIdleCallback;
      if (prev.cancelIdleCallback === undefined) delete g.cancelIdleCallback;
      else g.cancelIdleCallback = prev.cancelIdleCallback;
      if (prev.localStorage === undefined) delete g.localStorage;
      else g.localStorage = prev.localStorage;
    },
  };
}

test("shouldLoadInPagePush is on for catalog and watch, off for owner/admin/login/api", () => {
  for (const p of ["/", "/ms", "/en", "/kategori/videy", "/watch/abc", "/kategori/indoav", "/kategori/userbokep", "/cari/bokep-indo"]) {
    assert.equal(shouldLoadInPagePush(p), true, p);
  }
  for (const p of ["/pemilik", "/pemilik/stats", "/api/owner-stats14", "/admin", "/login", "/en/login", "/ms/pemilik"]) {
    assert.equal(shouldLoadInPagePush(p), false, p);
  }
});

test("startInPagePush loads only inpage.push.js once and starts spot 5211537 at the top", () => {
  const dom = installDom();
  try {
    const calls: unknown[] = [];
    startInPagePush();
    startInPagePush();
    assert.equal(dom.scripts.length, 1, "one script tag");
    assert.equal(dom.scripts[0].src, TS_INPAGE_SDK);
    assert.equal(dom.scripts[0].async, true);
    assert.equal(dom.scripts.some((s) => s.src.includes("video.instant.message")), false);
    dom.window.TsInPagePush = (opts: unknown) => {
      calls.push(opts);
    };
    dom.fireLoad(dom.scripts[0]);
    assert.deepEqual(calls, [{ spot: TS_INPAGE_SPOT, verticalPosition: "top" }]);
    assert.equal(TS_INPAGE_SPOT, "f532e86d503d497eb8263a5eecf81c82");
    startInPagePush();
    assert.equal(dom.scripts.length, 1, "still one script after a third call");
  } finally {
    dom.restore();
  }
});

test("scheduleInPagePush waits until idle and does not start without age consent", () => {
  const noConsent = installDom({ cookie: "", path: "/" });
  try {
    scheduleInPagePush("/");
    assert.equal(noConsent.idleCbs.length, 0, "no idle work before consent");
    assert.equal(noConsent.scripts.length, 0);
  } finally {
    noConsent.restore();
  }

  const dom = installDom({ cookie: "dp_age_ok=1", path: "/watch/xyz" });
  try {
    const stop = scheduleInPagePush("/watch/xyz");
    assert.equal(dom.scripts.length, 0, "not yet, waiting for idle");
    assert.equal(dom.idleCbs.length, 1);
    dom.idleCbs[0].cb();
    assert.equal(dom.scripts.length, 1);
    assert.equal(dom.scripts[0].src, TS_INPAGE_SDK);
    stop();
  } finally {
    dom.restore();
  }
});

test("scheduleInPagePush never starts on /pemilik even after idle", () => {
  const dom = installDom({ cookie: "dp_age_ok=1", path: "/pemilik" });
  try {
    scheduleInPagePush("/pemilik");
    assert.equal(dom.idleCbs.length, 0);
    assert.equal(dom.scripts.length, 0);
  } finally {
    dom.restore();
  }
});

test("whenIdle can be cancelled before it fires", () => {
  const dom = installDom();
  try {
    let fired = 0;
    const stop = whenIdle(() => {
      fired += 1;
    });
    assert.equal(dom.idleCbs.length, 1);
    stop();
    dom.idleCbs[0].cb();
    assert.equal(fired, 0);
  } finally {
    dom.restore();
  }
});

test("hasAgeConsent reads the same cookie / localStorage key as the age gate", () => {
  const cookie = installDom({ cookie: "foo=1; dp_age_ok=1; bar=2" });
  try {
    assert.equal(hasAgeConsent(), true);
  } finally {
    cookie.restore();
  }
  const store = installDom({ cookie: "" });
  try {
    assert.equal(hasAgeConsent(), false);
    store.store.setItem("dp_age_ok", "1");
    assert.equal(hasAgeConsent(), true);
  } finally {
    store.restore();
  }
});

test("sources: In-Page Push is NOT mounted in the root (removed Dec 27, 2026), never the Video Slider, and does not hook page clicks", () => {
  const here = new URL(".", import.meta.url);
  const lib = readFileSync(new URL("ts-inpage-push.ts", here), "utf8");
  const cmp = readFileSync(new URL("../components/ts-inpage-push.tsx", here), "utf8");
  const root = readFileSync(new URL("../routes/__root.tsx", here), "utf8");
  const pop = readFileSync(new URL("../components/card-popunder.ts", here), "utf8");

  assert.doesNotMatch(root, /ts-inpage-push/, "root no longer imports the In-Page Push");
  assert.doesNotMatch(root, /TsInPagePush|scheduleInPagePush|inpage\.push/, "root no longer mounts the In-Page Push");
  assert.match(cmp, /scheduleInPagePush\(pathname\)/);
  assert.match(lib, /inpage\.push\.js/);
  assert.match(lib, /verticalPosition: "top"/);
  assert.equal(/video\.instant\.message|5211538|TSVideoInstantMessage|VIDEO_SLIDER/.test(lib + cmp), false);
  assert.equal(/pointerdown|mousedown|touchstart|addEventListener\(\s*["']click["']/.test(lib + cmp), false, "must not start on a page click or attach a click hijack");
  assert.equal(/position:\s*fixed|inset:\s*0|pointer-events:\s*none|full-page|invisible click/.test(lib + cmp), false);

  assert.match(pop, /TrafficStars first/);
  assert.match(pop, /6055468/);
  assert.equal(/lk7|WYNQ/.test(pop), false, "Wynq removed");
  assert.equal(/inpage\.push|TsInPagePush/.test(pop), false, "popunder chain stays a direct link");
});
