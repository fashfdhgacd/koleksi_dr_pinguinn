import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BREADCRUMB_HOME,
  categoryBreadcrumbItems,
  watchBreadcrumbCategorySlug,
  watchCategoryCrumbLabel,
} from "./breadcrumb-labels.ts";
import { listingDocument } from "./listing-head.ts";
import { overviewCopy } from "./overview-copy.ts";

const ORIGIN = "https://koleksidrpinguin.com";
const TOP_HUBS = ["videy", "ai-plus", "malaysia", "viral", "amatir", "colmek"];

describe("watch breadcrumb labels", () => {
  it("uses the Malay home label and public category names", () => {
    assert.equal(BREADCRUMB_HOME.ms, "Laman utama");
    assert.equal(BREADCRUMB_HOME.id, "Beranda");
    assert.equal(BREADCRUMB_HOME.en, "Home");
    assert.equal(watchCategoryCrumbLabel("videy", "videy", "id"), "Videy");
    assert.equal(watchCategoryCrumbLabel("videy", "videy", "ms"), "Videy");
    assert.equal(watchCategoryCrumbLabel("videy", "videy", "en"), "Videy Indo");
    assert.equal(watchCategoryCrumbLabel("malaysia", "malaysia", "id"), "Malaysia");
    assert.equal(watchCategoryCrumbLabel("malaysia", "malaysia", "en"), "Malay Viral");
    assert.equal(watchCategoryCrumbLabel("ai-plus", "ai-plus", "id"), "AI Drama");
    assert.equal(watchBreadcrumbCategorySlug("malaysia", true), "videy");
    assert.equal(watchBreadcrumbCategorySlug("malaysia", false), "malaysia");
  });
});

describe("category BreadcrumbList URLs", () => {
  it("uses absolute URLs on the page language and never the redirecting root", () => {
    const id = categoryBreadcrumbItems({ language: "id", name: "Videy", categoryPath: "/kategori/videy" });
    assert.deepEqual(id.map((c) => c.url), [ORIGIN + "/id", ORIGIN + "/kategori", ORIGIN + "/kategori/videy"]);
    const ms = categoryBreadcrumbItems({
      language: "ms",
      name: "Melayu",
      categoryPath: "/kategori/malaysia",
      page: 2,
      pagePath: "/kategori/malaysia/halaman/2",
    });
    assert.deepEqual(ms.map((c) => c.url), [
      ORIGIN + "/ms",
      ORIGIN + "/ms/kategori",
      ORIGIN + "/ms/kategori/malaysia",
      ORIGIN + "/ms/kategori/malaysia/halaman/2",
    ]);
    assert.equal(ms[0].name, "Laman utama");
    assert.equal(ms[3].name, "Halaman 2");
    const en = categoryBreadcrumbItems({ language: "en", name: "Videy Indo", categoryPath: "/kategori/videy" });
    assert.deepEqual(en.map((c) => c.url), [ORIGIN + "/en/home", ORIGIN + "/en/kategori", ORIGIN + "/en/kategori/videy"]);
    assert.equal(en[1].name, "Categories");
    for (const crumbs of [id, ms, en]) {
      for (const crumb of crumbs) {
        assert.ok(crumb.url.startsWith(ORIGIN + "/"));
        assert.ok(!crumb.url.includes("/id/kategori/"));
        assert.notEqual(crumb.url, ORIGIN + "/");
      }
    }
  });
});

describe("top category hub copy", () => {
  it("has a short, language-specific intro for the high-impression hubs", () => {
    for (const slug of TOP_HUBS) {
      const path = "/kategori/" + slug;
      const copies = (["id", "ms", "en"] as const).map((language) => {
        const copy = overviewCopy(path, language, 120);
        assert.ok(copy, path + " " + language);
        const intro = copy.intro.trim();
        assert.ok(intro.length >= 40 && intro.length <= 280, path + " " + language + " intro length " + intro.length);
        assert.doesNotMatch(intro, /pilih video untuk ditonton|^Browse the .* collection\.$/);
        const listed = listingDocument(path, language, 120);
        assert.equal(listed?.intro, intro);
        return intro;
      });
      assert.equal(new Set(copies).size, 3, path + " intros should differ by language");
    }
  });
});
