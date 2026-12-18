import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ANTREAN_VIDEY_START,
  isAutoCollectedVideyDate,
  isPlaceholderVideyTitle,
  isThinVideyItem,
  isThinVideyPage,
  isUrlishVideyTitle,
  videyCaptionWords,
} from "./thin-videy.ts";
import { SEO_KEEP_VIDEY as keep } from "./seo-keep-videy.ts";

const OLD = "2026-10-20"; // before Antrean Videy
const NEW = "2026-12-09"; // Antrean Videy era

describe("thin Videy pages", () => {
  it("recognises bot placeholder titles only", () => {
    for (const t of ["Koleksi Videy #0123", "Bokep Videy Indo 0786", "Link Videy Viral Hari Ini 12 - koleksidrpinguin.com", "Video Videy Indo Lagi Rame 5"]) {
      assert.equal(isPlaceholderVideyTitle(t), true, t);
    }
    for (const t of ["Tante Jilbab Colmek Di Kamar", "Bokep Videy Indo Terbaru", "Koleksi Videy"]) {
      assert.equal(isPlaceholderVideyTitle(t), false, t);
    }
  });

  it("flags empty and link / file-name titles", () => {
    for (const t of ["", "  ", null, undefined, "cdn.videy.co/LGDnuSQI1.mp4", "https://videy.co/v/?id=abc", "clip_final.mp4", "videy.co/v/abc"]) {
      assert.equal(isUrlishVideyTitle(t), true, String(t));
    }
    for (const t of ["Tante Jilbab Colmek Di Kamar Mandi", "Bokep Videy Indo menyelinap masuk ke kamar kakak"]) {
      assert.equal(isUrlishVideyTitle(t), false, t);
    }
  });

  it("counts real caption words after the generic prefix", () => {
    assert.equal(videyCaptionWords("Koleksi Videy syuting gangbang"), 2);
    assert.equal(videyCaptionWords("Bokep Videy Indo gangbang pacar - koleksidrpinguin.com"), 2);
    assert.equal(videyCaptionWords("Bokep Videy Indo colmek di kamar mandi"), 4);
    assert.equal(videyCaptionWords("Koleksi Videy #1996"), 0);
    assert.equal(videyCaptionWords("Tante Jilbab Colmek Di Kamar"), 5);
  });

  it("dates the Antrean Videy era", () => {
    assert.equal(ANTREAN_VIDEY_START, "2026-12-06");
    assert.equal(isAutoCollectedVideyDate("2026-12-05"), false);
    assert.equal(isAutoCollectedVideyDate("2026-12-06"), true);
    assert.equal(isAutoCollectedVideyDate("2026-12-13T12:56:12.432Z"), true);
    assert.equal(isAutoCollectedVideyDate(Date.parse("2026-12-10T00:00:00Z")), true);
    assert.equal(isAutoCollectedVideyDate(Date.parse("2026-10-10T00:00:00Z") / 1000), false);
    for (const bad of [undefined, null, "", "not a date"]) assert.equal(isAutoCollectedVideyDate(bad as never), false);
  });

  it("marks placeholder-titled Videy pages thin (old and new)", () => {
    assert.equal(isThinVideyPage({ id: "x1", title: "Koleksi Videy #0001", videy: true }), true);
    assert.equal(isThinVideyPage({ id: "x1", title: "Videy Viral Terbaru 484 - koleksidrpinguin.com", videy: true, collectedAt: OLD }), true);
    // An owner title edit never rescues a placeholder.
    assert.equal(isThinVideyPage({ id: "x1", title: "Koleksi Videy #0001", videy: true, ownerTitle: true }), true);
  });

  it("lets approved auto-collected Videy clips with a real descriptive title be indexed (19 Dec 2026)", () => {
    assert.equal(isThinVideyPage({ id: "x2", title: "Bokep Videy Indo menyelinap masuk ke kamar kakak", videy: true, collectedAt: NEW }), false);
    assert.equal(isThinVideyPage({ id: "x2", title: "Koleksi Videy dj tiktok sambil cosplay awww", videy: true, collectedAt: "2026-12-09T20:42:33.076Z" }), false);
    assert.equal(isThinVideyItem({ id: "x2", title: "Bokep Videy Indo manja manaj sama pacar", date: NEW }, true), false);
    assert.equal(isThinVideyItem({ id: "x2", title: "Bokep Videy Indo manja manaj sama pacar", createdAt: "2026-12-08T10:00:00Z" }, true), false);
  });

  it("keeps auto-collected Videy clips with generic, link-leftover, short or school-cue captions thin", () => {
    for (const title of [
      "New Update",
      "New update this afternoon",
      "18+ porn adult slut nsfw Full",
      "Full Watch Here videy.ec v id KNs51FB... videy.ec v id CBFGVUT...",
      "a neLkxkCC a neLkxkCC a neLkxkCC",
      "Bokep Videy Indo gangbang pacar",
      "Koleksi Videy #0123",
      "Charming girl with glasses in school uniform. 18+ porn",
    ]) {
      assert.equal(isThinVideyPage({ id: "x2", title, videy: true, collectedAt: NEW }), true, title);
    }
  });

  it("marks ultra-thin generic and link titles thin even before Antrean Videy", () => {
    assert.equal(isThinVideyPage({ id: "x3", title: "Koleksi Videy syuting gangbang", videy: true, collectedAt: OLD }), true);
    assert.equal(isThinVideyPage({ id: "x3", title: "cdn.videy.co/LGDnuSQI1.mp4", videy: true, collectedAt: OLD }), true);
    assert.equal(isThinVideyPage({ id: "x3", title: "", videy: true }), true);
  });

  it("keeps Videy pages with a real description indexable", () => {
    for (const title of ["Koleksi Videy #0001", "cdn.videy.co/a.mp4", "Koleksi Videy syuting gangbang"]) {
      assert.equal(isThinVideyPage({ id: "x4", title, videy: true, collectedAt: NEW, description: "Deskripsi pemilik" }), false, title);
    }
    assert.equal(isThinVideyItem({ id: "x4", title: "Koleksi Videy #0001", date: NEW, ownerDescription: "Deskripsi pemilik" }, true), false);
    // Whitespace-only is not a description.
    assert.equal(isThinVideyPage({ id: "x4", title: "Koleksi Videy #0001", videy: true, description: "   " }), true);
  });

  it("keeps Google-earning SEO_KEEP_VIDEY ids indexable whatever the title or date", () => {
    const id = (keep as string[])[0];
    assert.equal(isThinVideyPage({ id, title: "Bokep Videy Indo 0001", videy: true }), false);
    assert.equal(isThinVideyPage({ id, title: "cdn.videy.co/a.mp4", videy: true, collectedAt: NEW }), false);
    assert.equal(isThinVideyItem({ id, title: "Koleksi Videy singkat", date: NEW }, true), false);
  });

  it("keeps older captioned Videy pages and owner-titled pages indexable", () => {
    assert.equal(isThinVideyPage({ id: "x5", title: "Mbak Kos Pulang Kerja Langsung Colmek", videy: true, collectedAt: OLD }), false);
    assert.equal(isThinVideyPage({ id: "x5", title: "Bokep Videy Indo colmek di kamar mandi", videy: true, collectedAt: OLD }), false);
    // Owner edited the title in /pemilik: caption rules are lifted even for a new, short title.
    assert.equal(isThinVideyPage({ id: "x5", title: "Mbak Kos Colmek", videy: true, collectedAt: NEW, ownerTitle: true }), false);
    assert.equal(isThinVideyItem({ id: "x5", title: "Mbak Kos Colmek", date: NEW, ownerTitle: true }, true), false);
  });

  it("never touches non-Videy pages", () => {
    assert.equal(isThinVideyPage({ id: "x6", title: "Koleksi Videy #0001", videy: false }), false);
    assert.equal(isThinVideyPage({ id: "x6", title: "", videy: false, collectedAt: NEW }), false);
    assert.equal(isThinVideyItem({ id: "x6", title: "Koleksi Videy #0001", date: NEW }, false), false);
  });
});
