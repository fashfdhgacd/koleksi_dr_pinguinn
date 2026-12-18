import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL("../../" + p, import.meta.url), "utf8");

test("quick-nav row is an overlay, so collapsing it on scroll cannot shift <main> (CLS)", () => {
  const header = read("src/components/layout/header.tsx");
  const navClass = header.slice(header.indexOf('aria-label={localText("Navigasi cepat")}') - 1400, header.indexOf('aria-label={localText("Navigasi cepat")}'));
  assert.match(navClass, /absolute inset-x-0 top-full/);
  assert.doesNotMatch(navClass, /transition-\[max-height/);
  assert.match(header, /data-quicknav-spacer="" className="h-14"/);
  // Watch pages have no quick-nav row, so they get no spacer.
  assert.match(header, /\{!onWatchPage \? \(\s*(\/\/[^\n]*\n\s*)?<div aria-hidden="true" data-quicknav-spacer=""/);
  // Hidden on scroll down; comes back only near the top, so the overlay never covers cards mid-page.
  assert.match(header, /<div className="mx-auto max-w-\[1600px\] px-3 sm:px-6">\s*<ul/);
  assert.doesNotMatch(navClass, /border-b/);
  assert.doesNotMatch(header, /apply\(false\);\s*\}\s*\}\);/);
  assert.match(header, /navHidden \? "invisible opacity-0" : "visible opacity-100"/);
  assert.match(header, /inert=\{navHidden\}/);
});

test("no click interception on public links (popunder behaviour unchanged)", () => {
  assert.doesNotMatch(read("src/routes/__root.tsx"), /DeferredNavigation/);
});
