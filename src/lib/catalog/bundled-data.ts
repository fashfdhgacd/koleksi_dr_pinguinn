/**
 * One parsed copy of the bundled catalog data per isolate.
 *
 * The build emits local-cache twice (Nitro server chunk for middleware / API and the SSR router
 * bundle). Until Jan 2027 both copies imported ~11 MB of JSON statically, so every cold isolate
 * evaluated it at start-up (even for /api/like) and a watch page held it twice in memory (503s from
 * exceededMemory). Now the JSON sits in two lazily imported modules, and the parsed result is kept
 * on globalThis: whichever copy loads first stores it, the other copy reuses it and never imports
 * its own chunk. Posters are needed to restore a snapshot; items only to build one.
 */
type Data = Record<string, unknown>;
type Host = {
  posters?: Data;
  items?: Data;
  postersP?: Promise<Data>;
  itemsP?: Promise<Data>;
};
const KEY = "__kdpBundledDataV1";
const host = ((globalThis as unknown as Record<string, Host | undefined>)[KEY] ??= {});

export function bundledPosters(): Data | undefined {
  return host.posters;
}

export function bundledItems(): Data | undefined {
  return host.items;
}

export function ensurePosters(): Promise<Data> {
  if (host.posters) return Promise.resolve(host.posters);
  return (host.postersP ??= import("./bundled-posters")
    .then((m) => (host.posters = m.default))
    .catch((e) => {
      host.postersP = undefined;
      throw e;
    }));
}

export function ensureItems(): Promise<Data> {
  if (host.items) return Promise.resolve(host.items);
  return (host.itemsP ??= import("./bundled-items")
    .then((m) => (host.items = m.default))
    .catch((e) => {
      host.itemsP = undefined;
      throw e;
    }));
}

/** Both halves: everything assembleLocal() reads. */
export async function ensureBundled(): Promise<void> {
  await Promise.all([ensurePosters(), ensureItems()]);
}
