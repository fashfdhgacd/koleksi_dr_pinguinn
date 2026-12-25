// Service worker Koleksi Dr. Pinguin: hanya web push (notifikasi video baru).
// Tidak ada fetch handler / cache: aman untuk HP dan tidak memakan penyimpanan pengunjung.
// Juga menggantikan SW lama (Notix, sw-posters.js) dan membersihkan cache lamanya.

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      try {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      } catch {
        /* ignore */
      }
      try {
        await self.clients.claim();
      } catch {
        /* ignore */
      }
    })(),
  );
});

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "" };
  }
  const title = data.title || "Video baru di Koleksi Dr. Pinguin";
  const options = {
    body: data.body || "Ada video baru, yuk tonton.",
    icon: data.icon || "/logo-penguin.png",
    badge: "/logo-penguin.png",
    data: { url: data.url || "/" },
    tag: "video-baru",
    renotify: true,
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || "/", self.location.origin).href;
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const w of wins) {
        if (w.url === url && "focus" in w) return w.focus();
      }
      return self.clients.openWindow(url);
    })(),
  );
});

// Langganan bisa diganti browser (kunci kedaluwarsa / rotasi push service). Daftarkan ulang dan
// simpan endpoint baru supaya pengunjung tidak diam-diam berhenti menerima notifikasi.
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    (async () => {
      try {
        const oldSub = event.oldSubscription || null;
        const appKey = oldSub && oldSub.options ? oldSub.options.applicationServerKey : null;
        let sub = event.newSubscription || null;
        if (!sub) {
          let key = appKey;
          if (!key) {
            const res = await fetch("/api/push", { cache: "no-store" });
            const data = await res.json();
            const b64 = String(data.publicKey || "");
            const raw = atob(b64.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64.length + 3) % 4));
            const bytes = new Uint8Array(raw.length);
            for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
            key = bytes;
          }
          sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
        }
        await fetch("/api/push", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(sub.toJSON()),
        });
        if (oldSub && oldSub.endpoint && oldSub.endpoint !== sub.endpoint) {
          await fetch("/api/push", {
            method: "DELETE",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ endpoint: oldSub.endpoint }),
          }).catch(() => {});
        }
      } catch {
        /* ignore */
      }
    })(),
  );
});
