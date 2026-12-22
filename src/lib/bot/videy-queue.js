// One panel request, one destination file. Existing single-record keys remain readable.
/**
 * @typedef {{record: {id: string, category?: string, hidden_reason?: string}, title: string}} QueueItem
 * @typedef {{optionalKvPut: (key:string, value:string, ttl:number) => Promise<unknown>, optionalKvGet: (key:string) => Promise<string|null>}} Writer
 * @param {Writer} kv
 * @param {string} fileName
 * @param {QueueItem[]} items
 * @param {number} chatId
 */
export async function enqueuePanelGroup(kv, fileName, items, chatId) {
  const key = `bot:q:${Date.now()}-${crypto.randomUUID()}`;
  const value = JSON.stringify({ fileName, chatId, items: items.map(({ record, title }) => ({ record, title })) });
  try {
    await kv.optionalKvPut(key, value, 7 * 86400);
    return (await kv.optionalKvGet(key)) === value;
  } catch {
    return false;
  }
}

/**
 * @param {{get:(key:string) => Promise<string|null>}} kv
 * @param {Iterable<string>} keys
 * @param {number} limit
 */
export async function readFlushGroups(kv, keys, limit) {
  const byFile = new Map();
  let count = 0;
  for (const name of keys) {
    try {
      const v = JSON.parse((await kv.get(name)) || "null");
      const items = v?.record ? [v] : v?.items;
      if (!Array.isArray(items) || !items.length || items.length > limit || !items.every(x => x?.record?.id)) continue;
      // Never split a key. A later flush must be able to retry the entire group.
      if (count + items.length > limit) break;
      const file = String(v.fileName || "videos.json");
      if (!byFile.has(file)) byFile.set(file, []);
      for (const { record, title } of items) byFile.get(file).push({ name, record, title, chatId: v.chatId });
      count += items.length;
      if (count === limit) break;
    } catch {
      // Leave unreadable keys in the queue.
    }
  }
  return { byFile, count };
}
