// Executed in the isolated world of the one search tab the user activates.
// Never follow links, call an X endpoint, query cookies, or open a video.
export function capture(session) {
  globalThis.stopVideyCapture?.();
  let pending;
  const seen = new WeakMap();
  const observer = new MutationObserver(schedule);
  const clock = setInterval(scan, 5000);

  function stop() {
    clearTimeout(pending);
    clearInterval(clock);
    observer.disconnect();
    window.removeEventListener("pagehide", end);
    chrome.runtime.onMessage.removeListener(onMessage);
    delete globalThis.stopVideyCapture;
  }
  function end() {
    stop();
    if (chrome.runtime?.id) chrome.runtime.sendMessage({ action: "ended", id: session.id }).catch(() => {});
  }
  function onMessage(msg) {
    if (msg.stop === session.id) stop();
  }
  function schedule() {
    if (!pending) pending = setTimeout(scan, 300);
  }
  function expanded(link) {
    const href = link.getAttribute("href") || "";
    if (href.startsWith("/")) return link.textContent;
    if (!/^https?:\/\/t\.co\//i.test(href)) return href;
    for (const value of [link.dataset.expandedUrl, link.title, link.textContent]) {
      const url = value?.trim();
      if (!url || /\s|…|\.\.\./.test(url) || /^(https?:\/\/)?t\.co\//i.test(url)) continue;
      if (/^https?:\/\//i.test(url)) return url;
      if (/^[\w.-]+\.[a-z]+\/.+/i.test(url)) return "https://" + url;
    }
    return href; // rejected by the validator
  }
  function scan() {
    pending = undefined;
    if (!chrome.runtime?.id || Date.now() >= session.expires ||
        !/^https:\/\/(x|twitter)\.com\/search(?:\?|$)/.test(location.href)) return end();
    if (document.hidden) return;
    const posts = [];
    for (const article of document.querySelectorAll('article[data-testid="tweet"]')) {
      if (article.querySelector('[data-testid="tweetTextShowMoreLink"], [data-testid="icon-lock"], [data-testid="placementTracking"], [aria-label*="Protected" i], [aria-label*="Dilindungi" i], article')) continue;
      const bodies = article.querySelectorAll('[data-testid="tweetText"]');
      const times = article.querySelectorAll("a[href*='/status/'] time[datetime]");
      const author = article.querySelector('[data-testid="User-Name"]');
      if (bodies.length !== 1 || times.length !== 1 || !author || !bodies[0].getClientRects().length) continue;
      const url = new URL(times[0].closest("a").href);
      if (!/^https:\/\/(x|twitter)\.com$/.test(url.origin)) continue;
      const body = bodies[0].cloneNode(true);
      for (const link of body.querySelectorAll("a")) link.replaceWith(" " + expanded(link) + " ");
      for (const img of body.querySelectorAll("img")) img.replaceWith(img.alt);
      for (const br of body.querySelectorAll("br")) br.replaceWith("\n");
      const caption = body.textContent.trim();
      if (!/https?:\/\//i.test(caption)) continue;
      const displayName = author.textContent;
      const post = "https://x.com" + url.pathname;
      const key = post + times[0].dateTime + displayName + caption;
      if (seen.get(article) === key) continue;
      seen.set(article, key);
      posts.push({ post, caption, at: times[0].dateTime, displayName });
    }
    if (posts.length) chrome.runtime.sendMessage({ action: "posts", id: session.id, posts })
      .then((res) => { if (!res?.active) stop(); }).catch(stop);
  }
  globalThis.stopVideyCapture = stop;
  window.addEventListener("pagehide", end, { once: true });
  chrome.runtime.onMessage.addListener(onMessage);
  observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["title", "datetime", "href"] });
  scan();
}
