import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL("../../" + p, import.meta.url), "utf8");

test("quick-nav row stays visible in the sticky header, so scrolling never changes its height (CLS)", () => {
  const header = read("src/components/layout/header.tsx");
  assert.doesNotMatch(header, /window\.addEventListener\("scroll", onScroll/);
  // Row keeps its normal in-flow layout and alignment; no overlay, no spacer.
  assert.match(header, /"mx-auto max-w-\[1600px\] overflow-hidden px-3 \[overflow-anchor:none\] transition-\[max-height,opacity\]/);
  assert.doesNotMatch(header, /data-quicknav-spacer|absolute inset-x-0 top-full/);
});

test("no click interception on public links (popunder behaviour unchanged)", () => {
  assert.doesNotMatch(read("src/routes/__root.tsx"), /DeferredNavigation/);
  assert.match(read("src/components/video/video-card.tsx"), /preload = false,/);
});

test("local watch history mounts once after the pager on every first homepage", () => {
  const home = read("src/routes/index.tsx");
  const pager = home.indexOf("<CatalogPager");
  assert.ok(pager >= 0);
  assert.equal(home.match(/<RecentlyWatched\b/g)?.length, 1);
  assert.match(home.slice(pager), /\{mode === "home" && page === 1 \? \(\s*<SafeBoundary>\s*<RecentlyWatched \/>/);
});
