import { taggedWatchUrl } from "../utm.ts";
import { isPlaceholderVideyTitle } from "../catalog/thin-videy.ts";

const HOST = "https://koleksidrpinguin.com";
/** Videos per channel post (KingBokep-style batch update). */
export const PER_POST = 10;
/** Telegram text limit is 4096; stay well under it. */
const MAX_TEXT = 3800;
/** One quiet line under every batch post for visitors whose provider blocks the site. */
export const ACCESS_NOTE = "Situs tidak terbuka? Pakai 1.1.1.1 (Cloudflare WARP) atau VPN.";

export type BatchVideo = { id: string; title: string; hidden?: boolean };

/** Titled, visible videos only: placeholder-titled Videy pages are noindex and never announced. */
export function announceable<T extends BatchVideo>(videos: T[]): T[] {
  return (Array.isArray(videos) ? videos : []).filter(
    (v) => v && v.id && !v.hidden && String(v.title || "").trim() && !isPlaceholderVideyTitle(v.title),
  );
}

/**
 * Batch post text: a short header, a numbered list of titles with their keyword-slug watch links
 * (UTM-tagged for the owner's traffic report) and one access line. Split into posts of up to
 * PER_POST videos.
 */
export function channelBatchPosts(
  list: BatchVideo[],
  clean: (title: string) => string = (t) => t,
): Array<{ text: string; count: number }> {
  const entries = list.map((v, i) => {
    const title = clean(String(v.title || "")).slice(0, 200);
    return `${i + 1}. ${title}\n${taggedWatchUrl(HOST, v.id, "telegram", "channel", "organic", v.title)}`;
  });
  const posts: Array<{ text: string; count: number }> = [];
  let chunk: string[] = [];
  const flush = () => {
    if (!chunk.length) return;
    posts.push({
      text: `Update koleksidrpinguin.com · ${chunk.length} video baru\n\n${chunk.join("\n\n")}\n\n${ACCESS_NOTE}`,
      count: chunk.length,
    });
    chunk = [];
  };
  for (const e of entries) {
    const size = [...chunk, e].join("\n\n").length + 120;
    if (chunk.length >= PER_POST || (chunk.length && size > MAX_TEXT)) flush();
    chunk.push(e);
  }
  flush();
  return posts;
}
