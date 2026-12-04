import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { EARLY_TAP_MAX_MS, EARLY_TAP_SCRIPT, takeEarlyTap } from "./early-play-tap.ts";

type Listener = (e: unknown) => void;
let listeners: { type: string; fn: Listener; capture: boolean }[] = [];
let active = true;
let consent = true;

function install() {
  listeners = [];
  const g = globalThis as Record<string, unknown>;
  const store = new Map<string, string>();
  g.window = {
    localStorage: {
      getItem: (k: string) => (k === "dp_age_ok" && consent ? "1" : (store.get(k) ?? null)),
      setItem: (k: string, v: string) => store.set(k, v),
    },
  };
  g.document = {
    cookie: "",
    addEventListener: (type: string, fn: Listener, capture: boolean) => listeners.push({ type, fn, capture }),
  };
  Object.defineProperty(g, "navigator", {
    configurable: true,
    value: { userActivation: { get isActive() { return active; } } },
  });
  // The inline script uses the global `window`; run it against our fake.
  new Function("window", "document", EARLY_TAP_SCRIPT)(g.window, g.document);
}

function click(id: string | null) {
  let prevented = false;
  let stopped = false;
  const el = id === null ? null : { getAttribute: () => id };
  const e = {
    target: { closest: (sel: string) => (sel === "[data-kdp-pop]" ? el : null) },
    preventDefault: () => (prevented = true),
    stopPropagation: () => (stopped = true),
  };
  for (const l of listeners) if (l.type === "click") l.fn(e);
  return { prevented, stopped };
}

beforeEach(() => {
  active = true;
  consent = true;
  install();
});

test("inline script installs one capture click listener, once", () => {
  assert.equal(listeners.length, 1);
  assert.equal(listeners[0].capture, true);
  const g = globalThis as Record<string, unknown>;
  new Function("window", "document", EARLY_TAP_SCRIPT)(g.window, g.document);
  assert.equal(listeners.length, 1);
});

test("an early tap on the player is handed over once, then the layer owns taps", () => {
  const r = click("vid1");
  assert.deepEqual(r, { prevented: true, stopped: true });
  assert.equal(takeEarlyTap("vid1"), true);
  assert.equal(takeEarlyTap("vid1"), false); // cleared
  // After the layer is ready the script ignores taps (they reach React normally).
  assert.deepEqual(click("vid1"), { prevented: false, stopped: false });
  assert.equal(takeEarlyTap("vid1"), false);
});

test("taps outside the player are ignored", () => {
  assert.deepEqual(click(null), { prevented: false, stopped: false });
  assert.equal(takeEarlyTap("vid1"), false);
});

test("no pop for another video, an old tap, an expired gesture, or before 18+ consent", () => {
  click("vid1");
  assert.equal(takeEarlyTap("vid2"), false);

  install();
  click("vid1");
  assert.equal(takeEarlyTap("vid1", Date.now() + EARLY_TAP_MAX_MS + 1), false);

  install();
  click("vid1");
  active = false;
  assert.equal(takeEarlyTap("vid1"), false);

  install();
  active = true;
  consent = false;
  click("vid1");
  assert.equal(takeEarlyTap("vid1"), false);
});

test("no inline script on the page (SPA navigation): nothing happens", () => {
  (globalThis as Record<string, unknown>).window = {};
  assert.equal(takeEarlyTap("vid1"), false);
});
