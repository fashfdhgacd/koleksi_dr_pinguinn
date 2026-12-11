import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isPlaceholderVideyTitle, isThinVideyPage } from "./thin-videy.ts";
import { SEO_KEEP_VIDEY as keep } from "./seo-keep-videy.ts";

describe("thin Videy pages", () => {
  it("recognises bot placeholder titles only", () => {
    for (const t of ["Koleksi Videy #0123", "Bokep Videy Indo 0786", "Link Videy Viral Hari Ini 12 - koleksidrpinguin.com", "Video Videy Indo Lagi Rame 5"]) {
      assert.equal(isPlaceholderVideyTitle(t), true, t);
    }
    for (const t of ["Tante Jilbab Colmek Di Kamar", "Bokep Videy Indo Terbaru", "Koleksi Videy"]) {
      assert.equal(isPlaceholderVideyTitle(t), false, t);
    }
  });
  it("keeps captioned, described, non-Videy and Google-earning pages indexable", () => {
    assert.equal(isThinVideyPage({ id: "x1", title: "Koleksi Videy #0001", videy: true }), true);
    assert.equal(isThinVideyPage({ id: "x1", title: "Koleksi Videy #0001", videy: true, description: "Deskripsi pemilik" }), false);
    assert.equal(isThinVideyPage({ id: "x1", title: "Koleksi Videy #0001", videy: false }), false);
    assert.equal(isThinVideyPage({ id: "x1", title: "Mbak Kos Pulang Kerja", videy: true }), false);
    assert.equal(isThinVideyPage({ id: (keep as string[])[0], title: "Bokep Videy Indo 0001", videy: true }), false);
  });
});
