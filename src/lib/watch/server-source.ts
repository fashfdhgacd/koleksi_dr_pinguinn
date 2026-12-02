import type { VideoDetail } from "../catalog/types";
import { isGoneVideo } from "../catalog/dead-ids";

type Server = NonNullable<VideoDetail["servers"]>[number];

/**
 * Multi-server: the server to play. `?s=` when it is one of this page's servers, else the main
 * copy unless its source is gone (dead-sources.json), else the first live server in order.
 */
export function pickServer(item: VideoDetail, wanted: string | undefined): Server | null {
  const list = item.servers;
  if (!list || list.length < 2) return null;
  const asked = wanted ? list.find((sv) => sv.id === wanted) : undefined;
  if (asked) return asked;
  const main = list.find((sv) => sv.id === item.id);
  if (main && !isGoneVideo(main.id)) return main;
  return list.find((sv) => !isGoneVideo(sv.id)) || main || list[0];
}

/**
 * The item handed to the player for one server: same page data, that copy's id and embed. The
 * player keys logging, the dead-source notice and "coba server lain" on this id; the iframe URL is
 * exactly the one that copy plays on its own.
 */
export function itemForServer(item: VideoDetail, server: Server | null): VideoDetail {
  if (!server || server.id === item.id) return item;
  return {
    ...item,
    id: server.id,
    video_url: server.url,
    qualities: [{ label: item.quality, url: server.url, format: "embed" }],
    playable: true,
  };
}
