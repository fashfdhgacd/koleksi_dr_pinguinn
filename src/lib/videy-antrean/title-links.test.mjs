import test from "node:test";
import assert from "node:assert/strict";
import { cleanAntreanTitle, cleanPublishedTitle, hasLinkText, stripTitleLinks } from "./title-links.js";
import { displayTitle } from "./decide.js";

const EXAMPLE = "New + Video Link videil.com?id ZfzokPbk1 videil.com?id TSynBco91 videil.com?id X8OxOSD51";

test("the reported Bluesky title becomes empty and falls back to the numbered title", () => {
  assert.equal(stripTitleLinks(EXAMPLE), "");
  assert.equal(cleanAntreanTitle(EXAMPLE, 4240), "Koleksi Videy #4240");
  assert.equal(cleanPublishedTitle(`${EXAMPLE} - koleksidrpinguin.com`, 9001), "Koleksi Videy #9001 - koleksidrpinguin.com");
  assert.equal(displayTitle(EXAMPLE, "ZfzokPbk1", 4240), "Koleksi Videy #4240");
});

test("mirror link forms are removed", () => {
  for (const t of [
    "New + Video Link videyaku.pages.dev ?id 0Z82a4Ro1 videyaku.pages.dev ?id 0znHBijn1",
    "New + Video Link videt.biz.id ?id 2jUptoOz1 videt.biz.id ?id oW05bMSR1 videt.biz.id ?id Km2AXI3Y1",
    "New + Vido Link videyaku.pages.dev ?id 021oYWTH1 videyaku.pages.dev ?id 02CgPcG01",
    "New +Video Link videyaku.pages.dev ?id CUadtxF71 videyaku.pages.dev ?id cUknq07v1",
    "videyaku.pages.dev ?id CfeNmC2P1 videyaku.pages.dev ?id CG0y8L2G1 videyaku.pages.dev ?id CgG3MOrm1",
    "BS 1 videil.com?id E42NGRZx1 videil.com?id R40795Ig1 videil.com?id ZoifsPI91 videil.com?id",
    "BS 1 cdn videl co.blogspot.com?id 3qHSEDzi1 cdn videl co.blogspot.com?id 3QjUxaAS1",
    "New + Video Link doodestream.com d dk7893Lk1 doodestream.com d Dk7kgc7M1 doodestream.com d",
    "videy.doodestream.com 4osT6Huy1 videy.doodestream.com GgT9UcDf1 videy.doodestream.com JFYsOdfP1",
    "videycomp.blogspot.com ?id ZAQ5wre01 videycomp.blogspot.com ?id XSoHExQF1",
    "cdn.videy.co/LGDnuSQI1.mp4",
    "https://videy.co/v/?id=ZfzokPbk1 http://videil.com/TSynBco91.mp4",
    "www.videil.com/abc t.me/somechannel @somehandle #videil.com",
    "Link: Full video videil.com?id ZfzokPbk1",
  ]) {
    assert.equal(cleanAntreanTitle(t, 7), "Koleksi Videy #0007", t);
  }
});

test("real caption words survive, links go", () => {
  assert.equal(
    stripTitleLinks("Feeling horny while taking a shower videil.com EGXhf9hc1.mp4 nsfw adult porn Indonesian Asian - koleksidrpinguin.com"),
    "Feeling horny while taking a shower nsfw adult porn Indonesian Asian - koleksidrpinguin.com",
  );
  assert.equal(
    stripTitleLinks("Asian streamer is warming up videil.com 0ZqY9Q1P1.mp4 nsfw adult porn Indonesian Asian Homemade 18+ - koleksidrpinguin.com"),
    "Asian streamer is warming up nsfw adult porn Indonesian Asian Homemade 18+ - koleksidrpinguin.com",
  );
  assert.equal(stripTitleLinks("Janda muda https://videy.co/v/?id=ZfzokPbk1 mandi sore @channel #bokep"), "Janda muda mandi sore #bokep");
  assert.equal(cleanAntreanTitle("Another new update videil.com 45iAr0aE1.mp4 videil.com 45K2uKrO1.mp4", 3), "Another new update");
});

test("clean titles and numbered fallbacks are untouched", () => {
  for (const t of [
    "Koleksi Videy #4106",
    "Bokep Videy Indo 0998",
    "Bokep Videy Indo colmek di kamar mandi",
    "Janda Pulang Dari Pasar - koleksidrpinguin.com",
    "AI Bokep koleksi_dr_pinguin.com (10)",
    "New... Girlfriend indo feels disappointed",
    "Full Video bokep indo",
  ]) {
    assert.equal(stripTitleLinks(t), t, t);
    assert.equal(cleanAntreanTitle(t, 5), t, t);
  }
  assert.equal(hasLinkText("Janda Pulang Dari Pasar - koleksidrpinguin.com"), false);
  assert.equal(hasLinkText(EXAMPLE), true);
});
