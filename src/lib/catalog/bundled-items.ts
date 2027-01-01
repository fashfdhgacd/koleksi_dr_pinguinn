/**
 * Bundled catalog items (~9 MB of JSON). Loaded only through bundled-data.ts (dynamic import), and
 * only when the catalog has to be built or the raw list is needed (snapshot miss, owner-list change,
 * owner / bot tools). A snapshot-restored isolate never parses them.
 */
import localCatalog from "./videos.json";
import streamtapeBatch from "./streamtape.json";
import streamtapeBatchSep25 from "./streamtape-batch-20260925.json";
import putarinBatch from "./putarin.json";
import folderBatch20261007 from "./folder-batch-20261007.json";
// Owner's Byse / DoodStream / LuluStream library (/kategori/bokep), one-off import 2026-10-19.
import drpBokepBatch from "../../../data/drp-bokep.json";
import { mergeChunks } from "@/lib/catalog/chunk-contract.js";
import latestVideosIndex from "../../../data/videos-latest-index.json";
import latestPutarinIndex from "../../../data/putarin-latest-index.json";

// Telegram bot uploads (IndoAV/Streamtape/Putarin) land in these feeds; bundle so every batch stays live.
// Chunked bot feeds (contract: src/lib/catalog/chunk-contract.js). Every chunk is bundled and
// ordered by its -index.json; scripts/check-catalog.mjs fails the build if one goes missing.
const latestVideos: unknown[] = mergeChunks(
  import.meta.glob<unknown>("../../../data/videos-latest*.json", { eager: true, import: "default" }),
  latestVideosIndex,
  "videos-latest",
);
const latestPutarin: unknown[] = mergeChunks(
  import.meta.glob<unknown>("../../../data/putarin-latest*.json", { eager: true, import: "default" }),
  latestPutarinIndex,
  "putarin-latest",
);

export default {
  localCatalog,
  streamtapeBatch,
  streamtapeBatchSep25,
  putarinBatch,
  folderBatch20261007,
  drpBokepBatch,
  latestVideos,
  latestPutarin,
} as Record<string, unknown>;
