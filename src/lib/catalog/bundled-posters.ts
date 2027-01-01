/**
 * Bundled poster maps (~2.5 MB of JSON). Loaded only through bundled-data.ts (dynamic import), so a
 * request that never touches the catalog (like, comments, player pings, small APIs) never parses
 * them, and the two bundled copies of local-cache share one parsed copy per isolate.
 */
import postersMap from "./posters.json";
import javPosters from "./jav-posters.json";
import latestPosters from "../../../data/latest-posters.json";
// Frozen copy of the old repo's live feed (koleksi_dr_pinguin data/putarin.json, last change Oct 7 2026),
// bundled so no request ever fetches it from raw.githubusercontent.com again (see BOT_FEEDS).
import putarinFeedSnapshot from "./putarin-feed-20261007.json";

export default { postersMap, javPosters, latestPosters, putarinFeedSnapshot } as Record<string, unknown>;
