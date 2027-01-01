(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const ls = { get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };
  const I = {
    save: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M6 3h12v18l-6-4-6 4z"/></svg>',
    saved: '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M6 3h12v18l-6-4-6 4z"/></svg>',
    share: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7"/><path d="M12 3v12M7 8l5-5 5 5"/></svg>',
    grid: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/></svg>',
    play: '<svg viewBox="0 0 24 24" fill="#0a0a0b"><path d="M7 4.5v15l12.5-7.5z"/></svg>',
  };

  // 18+ gate
  const gate = $("#gate");
  if (gate && !ls.get("dv18", false)) { gate.hidden = false; $("#gate-ok").onclick = () => { ls.set("dv18", true); gate.hidden = true; }; }

  const toast = (t) => { const d = document.createElement("div"); d.className = "toast"; d.textContent = t; document.body.appendChild(d); setTimeout(() => d.remove(), 1800); };
  const saved = () => ls.get("dv-saved", []);
  const isSaved = (id) => saved().some((x) => x.i === id);
  const toggleSave = (v) => { let s = saved(); if (s.some((x) => x.i === v.i)) { s = s.filter((x) => x.i !== v.i); toast("Removed from Saved"); } else { s.unshift(v); toast("Saved"); } ls.set("dv-saved", s.slice(0, 500)); return s.some((x) => x.i === v.i); };
  const share = async (title, url) => { const u = new URL(url, location.origin).href; try { if (navigator.share) { await navigator.share({ title, url: u }); return; } } catch { return; } try { await navigator.clipboard.writeText(u); toast("Link copied"); } catch { prompt("Copy link", u); } };
  let feedData = null;
  const loadFeed = async () => feedData || (feedData = await (await fetch("/feed.json")).json());
  const card = (x) => `<a class="gc" href="${x.u}"><span class="gt"><img src="${esc(x.p)}" alt="" loading="lazy" decoding="async">${x.l ? `<em>${esc(x.l)}</em>` : ""}</span><b>${esc(x.t)}</b><small>${esc(x.s)}${x.d ? ` · ${esc(x.d)}` : ""}</small></a>`;

  // Feed
  const feed = $("#feed");
  if (feed) {
    let list = [], shown = 0, tab = "For you";
    const seedShuffle = (arr) => { const a = arr.slice(); let s = Math.floor(Date.now() / 864e5) + (ls.get("dv-seed", 0) || 0); const r = () => ((s = (s * 9301 + 49297) % 233280) / 233280); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    const slide = (x, k) => `<section class="sl" data-i="${esc(x.i)}"><img class="bgb" src="${esc(x.p)}" alt="" ${k > 1 ? 'loading="lazy"' : ""} decoding="async"><a href="${x.u}" aria-label="${esc(x.t)}"><img class="fg" src="${esc(x.p)}" alt="${esc(x.t)}" ${k > 1 ? 'loading="lazy"' : 'fetchpriority="high"'} decoding="async"></a><div class="scrim"></div>
<div class="rail"><button class="rb js-fsave${isSaved(x.i) ? " saved" : ""}"><span>${isSaved(x.i) ? I.saved : I.save}</span>Save</button><button class="rb js-fshare"><span>${I.share}</span>Share</button><a class="rb" href="/c/${esc(x.cs)}/"><span>${I.grid}</span>Similar</a></div>
<div class="info"><div class="meta"><span class="pill">${esc(x.cn)}</span><span>${esc(x.s)}</span>${x.d ? `<span>·</span><span>${esc(x.d)}</span>` : ""}</div><a class="tt" href="${x.u}">${esc(x.t)}</a></div>
<a class="watch" href="${x.u}">${I.play}Watch full video${x.l ? `<em>· ${esc(x.l)}</em>` : ""}</a>${k === 0 && !ls.get("dv-swiped", false) ? '<div class="hint">Swipe up for next</div>' : ""}</section>`;
    const more = () => { const part = list.slice(shown, shown + 8); if (!part.length) return; feed.insertAdjacentHTML("beforeend", part.map((x, j) => slide(x, shown + j)).join("")); shown += part.length; if (shown >= list.length) feed.insertAdjacentHTML("beforeend", `<section class="sl end"><div><div class="wm">domestic<i>.</i></div><p>You've seen everything in this list.</p><a class="cta" href="/browse/">Browse categories</a></div></section>`); observe(); };
    const io = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) { io.unobserve(e.target); more(); } }, { root: feed, rootMargin: "200% 0px" });
    const observe = () => { const s = feed.querySelectorAll(".sl:not(.end)"); if (s.length) io.observe(s[s.length - 1]); };
    const build = (data) => {
      if (tab === "For you") { const newest = data.slice(0, 6); list = [...newest, ...seedShuffle(data.slice(6))]; }
      else if (tab === "Latest") list = data.slice();
      else list = data.filter((x) => x.c === tab);
      feed.innerHTML = ""; shown = 0; feed.scrollTop = 0; more();
    };
    loadFeed().then(build);
    $("#tabs").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; document.querySelectorAll("#tabs button").forEach((x) => x.classList.toggle("on", x === b)); tab = b.dataset.tab; loadFeed().then(build); });
    feed.addEventListener("scroll", () => { if (feed.scrollTop > 50) ls.set("dv-swiped", true); }, { passive: true, once: true });
    feed.addEventListener("click", (e) => {
      const sl = e.target.closest(".sl"); if (!sl) return; const x = list.find((y) => y.i === sl.dataset.i); if (!x) return;
      if (e.target.closest(".js-fsave")) { e.preventDefault(); const b = e.target.closest(".js-fsave"); const on = toggleSave({ i: x.i, t: x.t, p: x.p, u: x.u, s: x.s, l: x.l, d: x.d }); b.classList.toggle("saved", on); b.querySelector("span").innerHTML = on ? I.saved : I.save; }
      if (e.target.closest(".js-fshare")) { e.preventDefault(); share(x.t, x.u); }
    });
  }

  // Watch page
  const pl = $("#player");
  if (pl) {
    const start = () => { if (pl.querySelector("iframe")) return; const f = document.createElement("iframe"); f.src = pl.dataset.embed; f.allow = "autoplay; fullscreen; encrypted-media; picture-in-picture"; f.allowFullscreen = true; f.referrerPolicy = "origin"; f.setAttribute("scrolling", "no"); pl.querySelector("#play")?.remove(); pl.querySelector(".srv")?.remove(); pl.appendChild(f); };
    $("#play").addEventListener("click", start);
    const a = $(".acts");
    if (a) {
      const v = { i: a.dataset.id, t: a.dataset.title, p: a.dataset.poster, u: a.dataset.url };
      const sb = $(".js-save", a); const paint = (on) => { sb.classList.toggle("saved", on); sb.querySelector("svg").outerHTML = on ? I.saved : I.save; sb.querySelector("span").textContent = on ? "Saved" : "Save"; };
      paint(isSaved(v.i));
      sb.addEventListener("click", () => paint(toggleSave(v)));
      $(".js-share", a).addEventListener("click", () => share(v.t, v.u));
    }
  }

  // Browse search
  const q = $("#q");
  if (q) {
    const res = $("#results"), cats = $("#catsec");
    let t;
    q.addEventListener("input", () => { clearTimeout(t); t = setTimeout(async () => {
      const s = q.value.trim().toLowerCase(); if (!s) { res.hidden = true; cats.hidden = false; return; }
      const words = s.split(/\s+/); const data = await loadFeed();
      const hit = data.filter((x) => { const h = `${x.t} ${x.cn} ${x.s}`.toLowerCase(); return words.every((w) => h.includes(w)); }).slice(0, 60);
      res.innerHTML = hit.length ? hit.map(card).join("") : `<p class="empty" style="grid-column:span 2">No videos match "${esc(q.value)}".</p>`; res.hidden = false; cats.hidden = true;
    }, 150); });
  }

  // Saved page
  const sv = $("#saved");
  if (sv) { const s = saved(); if (s.length) sv.innerHTML = s.map(card).join(""); else $("#saved-empty").hidden = false; }
})();
