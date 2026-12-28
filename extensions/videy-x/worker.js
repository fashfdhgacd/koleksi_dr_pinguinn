import { readXPost, X_MAX, X_BYTES } from "../../src/lib/videy-antrean/x-batch.js";
import { capture } from "./capture.js";

const search = /^https:\/\/(x|twitter)\.com\/search(?:\?|$)/;
let queue = Promise.resolve();

async function handle(msg, sender) {
  const fromTab = sender.tab?.id;
  if (sender.id !== chrome.runtime.id) return;
  if (msg.action === "posts" || msg.action === "ended") {
    if (!fromTab || sender.frameId !== 0 || (msg.action === "posts" && !search.test(sender.url))) return;
  } else if (sender.url !== chrome.runtime.getURL("popup.html")) return;

  const now = Date.now();
  let { active, items = [], denied = [], full = false } = await chrome.storage.session.get();
  if (msg.action === "ended" && active?.tab === fromTab && active.id === msg.id) active = null;
  if (active && (active.expires < now || msg.action === "stop" || msg.action === "clear")) {
    await chrome.tabs.sendMessage(active.tab, { stop: active.id }).catch(() => {});
    active = null;
  }
  if (msg.action === "clear") {
    items = []; denied = []; full = false;
  }
  if (msg.action === "start" && !active && !full) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!search.test(tab?.url)) return { error: "Buka tab pencarian X dulu." };
    active = { tab: tab.id, id: crypto.randomUUID(), expires: now + 30 * 60_000 };
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: capture, args: [active] });
  }
  // Old entries cannot displace a fresh post with the same ID.
  items = items.filter((it) => now - Date.parse(it.at) <= 7 * 86400_000);
  if (msg.action === "posts") {
    if (!active || active.tab !== fromTab || active.id !== msg.id) return { active: false };
    const map = new Map(items.map((it) => [it.id.toLowerCase(), it]));
    const blocked = new Set(denied);
    for (const row of msg.posts) {
      const result = readXPost(row, now);
      for (const id of result.denied) {
        map.delete(id.toLowerCase());
        blocked.add(id.toLowerCase());
      }
      for (const item of result.items) {
        const key = item.id.toLowerCase();
        if (!blocked.has(key) && !map.has(key)) map.set(key, item);
      }
    }
    items = [...map.values()];
    denied = [...blocked];
  }
  if (msg.action === "exported" && !active) {
    const exported = new Set(msg.ids);
    items = items.filter((it) => !exported.has(it.id));
  }
  // Do not silently truncate. The popup keeps the overflow for the next export.
  full = items.length >= X_MAX || new TextEncoder().encode(JSON.stringify({ items })).length > X_BYTES;
  if (full) active = null;
  await chrome.storage.session.set({ active: active || null, items, denied, full });
  await chrome.action.setBadgeText({ text: items.length ? String(items.length) : active ? "ON" : "" });
  return { active: !!active, count: items.length, full };
}

// The popup can close immediately after Start. Keep writes ordered even across tabs.
chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  queue = queue.then(() => handle(msg, sender)).then(respond, () => respond({ error: "Sesi terputus. Buka ulang pencarian X." }));
  return true;
});
chrome.tabs.onRemoved.addListener((tab) => {
  queue = queue.then(async () => {
    const { active } = await chrome.storage.session.get("active");
    if (active?.tab === tab) {
      const { items = [] } = await chrome.storage.session.get("items");
      await chrome.storage.session.set({ active: null });
      await chrome.action.setBadgeText({ text: items.length ? String(items.length) : "" });
    }
  }).catch(() => {});
});
