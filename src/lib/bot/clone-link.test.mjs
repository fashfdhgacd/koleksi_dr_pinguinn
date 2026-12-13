import test from "node:test";
import assert from "node:assert/strict";
import { classifyCloneLink, cloneBlockReason, cloneWarnReason, cloneEmbedUrl, cloneErrorText, pageTitleFromHtml, parseCloneInput } from "./clone-link.ts";

test("clone link: hosts and codes", () => {
  assert.deepEqual(classifyCloneLink("https://vidara.to/e/eMaT6D7eGHEhc").kind, "vidara");
  assert.equal(classifyCloneLink("https://bysejikuar.com/d/oa32h8ywbg4y/judul").code, "oa32h8ywbg4y");
  assert.equal(classifyCloneLink("https://my3cloud.com/e/qia9q0m3s38r").kind, "dood");
  assert.equal(classifyCloneLink("https://lplaygo.com/e/8brcyl69lvfn").kind, "lulu");
  assert.equal(classifyCloneLink("https://www.xvideos.com/video.abc123/x").kind, "xvideos");
  assert.equal(classifyCloneLink("https://xhamster.com/videos/foo-123").kind, "xhamster");
  assert.equal(classifyCloneLink("https://www.xvideos.com/channels/foo").kind, "");
  assert.equal(classifyCloneLink("https://example.com/e/abcdef").kind, "");
  assert.equal(cloneEmbedUrl("byse", "abc123"), "https://bysejikuar.com/e/abc123");
});

test("clone link: input parsing caps at 50 and dedupes", () => {
  const text = Array.from({ length: 60 }, (_, i) => "https://vidara.to/e/code" + i).join("\n") + "\nhttps://vidara.to/e/code1";
  const r = parseCloneInput(text);
  assert.equal(r.links.length, 50);
  assert.equal(r.dropped, 10);
});

test("clone link: hard blocks only clear dangers", () => {
  for (const t of ["teen 18 blowjob", "ABG cantik", "siswi SMA", "hidden cam toilet", "video bocor artis", "sleeping wife", "anak SD"]) assert.ok(cloneBlockReason(t), t);
  for (const t of ["Thick indian (720)", "Hot milf riding", "Wafiq 1", "Menembus Langit Episode 9"]) {
    assert.equal(cloneBlockReason(t), "", t);
    assert.equal(cloneWarnReason(t), "", t);
  }
});

test("clone link: error text and page title", () => {
  assert.match(cloneErrorText("No file", 200), /file tidak ada/);
  assert.match(cloneErrorText("Clone disabled by owner", 200), /dinonaktifkan/);
  assert.equal(pageTitleFromHtml('<meta property="og:title" content="Nice &amp; hot video - XVIDEOS.COM">'), "Nice & hot video");
  assert.equal(pageTitleFromHtml("<title>Some video | xHamster</title>"), "Some video");
});
