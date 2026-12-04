import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { describe, it } from "node:test";
import { formatVideoSitemapXml, MAX_VIDEO_TAGS, sitemapVideoLocs, videoSitemapTags } from "./video-sitemap-tags.ts";

describe("videoSitemapTags", () => {
  it("uses the official category label and keeps a JAV studio code", () => {
    const tags = videoSitemapTags({
      category: "jav",
      title: "IPZZ 567 A mischievous honey trap with a devilish Yuna Hina - koleksidrpinguin.com",
    });
    assert.equal(tags[0], "Jav");
    assert.ok(tags.includes("IPZZ 567"));
    assert.ok(tags.includes("Yuna") || tags.includes("Hina"));
    assert.ok(!tags.some((t) => /koleksi|pinguin|\.com/i.test(t)));
  });

  it("drops stopwords, brand, bare numbers, and caps at 10", () => {
    const tags = videoSitemapTags({
      category: "lainnya",
      title:
        "The video and the link of Koleksi Dr. Pinguin bokep 1 2 3 di ke dari untuk nonton gratis " +
        "Tudung Nyepong Mobil Crot Mulut Pacar Lingerie Kebaya Melayu Extra Word",
    });
    assert.ok(tags.length <= MAX_VIDEO_TAGS);
    assert.ok(!tags.some((t) => ["lainnya", "video", "link", "bokep", "1", "the", "and", "di", "nya", "banget"].includes(t.toLowerCase())));
    assert.ok(tags.map((t) => t.toLowerCase()).includes("tudung"));
  });

  it("does not remap a slug like putarin onto Jav via findCategory aliases", () => {
    const tags = videoSitemapTags({ category: "putarin", title: "Some Putarin clip" });
    assert.equal(tags[0], "putarin");
    assert.ok(!tags.some((t) => t.toLowerCase() === "jav"));
  });
});


describe("sitemapVideoLocs", () => {
  it("uses only content_loc for Videy (mp4 on our page, not videy.co/v)", () => {
    const loc = sitemapVideoLocs({
      direct: "https://cdn.videy.co/nO6zTOcX1.mp4",
      embed: "https://videy.co/v/?id=nO6zTOcX1",
    });
    assert.deepEqual(loc, { contentLoc: "https://cdn.videy.co/nO6zTOcX1.mp4" });
  });

  it("uses player_loc for iframe embeds with no direct file", () => {
    const loc = sitemapVideoLocs({
      direct: "",
      embed: "https://tv1.indoav.app/e/p8UssXZ8NqtZ",
    });
    assert.deepEqual(loc, { playerLoc: "https://tv1.indoav.app/e/p8UssXZ8NqtZ" });
  });
});

describe("formatVideoSitemapXml", () => {
  it("omits view_count, duration and publication_date when data is missing, and always sets live=no", () => {
    const xml = formatVideoSitemapXml({
      title: "Demo",
      description: "Desc",
      thumbnail: "https://koleksidrpinguin.com/og/x.jpg",
      playerLoc: "https://tv1.indoav.app/e/abc",
      tags: ["Jilbab"],
    });
    assert.match(xml, /<video:live>no<\/video:live>/);
    assert.match(xml, /<video:tag>Jilbab<\/video:tag>/);
    assert.match(xml, /<video:family_friendly>no<\/video:family_friendly>/);
    assert.doesNotMatch(xml, /view_count/);
    assert.doesNotMatch(xml, /<video:duration>/);
    assert.doesNotMatch(xml, /publication_date/);
  });

  it("emits only real views/duration/date and produces well-formed XML", () => {
    const block = formatVideoSitemapXml({
      title: "Malay Tudung & Pacar",
      description: "A short clip.",
      thumbnail: "https://koleksidrpinguin.com/og/x.jpg",
      playerLoc: "https://tv1.indoav.app/e/abc",
      duration: 269,
      published: "2026-11-23T00:00:00Z",
      views: 4500,
      tags: ["Jilbab", "Tudung"],
    });
    assert.match(block, /<video:duration>269<\/video:duration>/);
    assert.match(block, /<video:publication_date>2026-11-23T00:00:00Z<\/video:publication_date>/);
    assert.match(block, /<video:view_count>4500<\/video:view_count>/);
    assert.match(block, /<video:title>Malay Tudung &amp; Pacar<\/video:title>/);
    assert.equal(
      formatVideoSitemapXml({
        title: "x",
        description: "y",
        thumbnail: "https://example.com/t.jpg",
        tags: [],
      }),
      "",
    );
    const doc = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:video="http://www.google.com/schemas/sitemap-video/1.1">
  <url>
    <loc>https://koleksidrpinguin.com/watch/x</loc>
${block}
  </url>
</urlset>
`;
    assert.equal(xmlWellFormed(doc), true, "video sitemap fragment must be well-formed");
  });
});

function xmlWellFormed(xml: string): boolean {
  const lint = spawnSync("xmllint", ["--noout", "-"], { input: xml, encoding: "utf8" });
  if (lint.error && (lint.error as NodeJS.ErrnoException).code === "ENOENT") {
    // Fallback when xmllint is not installed in this environment.
    try {
      new DOMParser().parseFromString(xml, "application/xml");
      // Node 24+ has DOMParser; if it throws below, treat as failure.
    } catch {
      /* try xml parse via node */
    }
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { parseXml } = { parseXml: (s: string) => {
        if (!s.includes("<?xml") || !s.includes("</urlset>")) throw new Error("shape");
        // Very small well-formedness check: throw if unmatched tags via regex stack
        const stack: string[] = [];
        const re = /<!--[\s\S]*?-->|<([A-Za-z0-9:_-]+)(\s[^>]*)?\/\s*>|<\/([A-Za-z0-9:_-]+)>|<([A-Za-z0-9:_-]+)(\s[^>]*)?>/g;
        let m: RegExpExecArray | null;
        while ((m = re.exec(s))) {
          if (m[0].startsWith("<!--") || (m[1] && m[0].endsWith("/>"))) continue;
          if (m[3]) {
            if (stack.pop() !== m[3]) throw new Error("unbalanced " + m[3]);
          } else if (m[4]) stack.push(m[4]);
        }
        if (stack.length) throw new Error("unclosed " + stack.join(","));
        return true;
      } };
      parseXml(xml);
      return true;
    } catch {
      return false;
    }
  }
  return lint.status === 0;
}
