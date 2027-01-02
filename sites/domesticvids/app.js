(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const ls = { get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };
  const I = {
    save: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M6 3h12v18l-6-4-6 4z"/></svg>',
    saved: '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M6 3h12v18l-6-4-6 4z"/></svg>',
    share: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7"/><path d="M12 3v12M7 8l5-5 5 5"/></svg>',
    grid: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/></svg>',
    play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l12.5-7.5z"/></svg>',
  };

  // 18+ gate
  const gate = $("#gate");
  if (gate && !ls.get("dv18", false)) { gate.hidden = false; $("#gate-ok").onclick = () => { ls.set("dv18", true); gate.hidden = true; }; }

  const toast = (t) => { const d = document.createElement("div"); d.className = "toast"; d.textContent = t; document.body.appendChild(d); setTimeout(() => d.remove(), 1800); };
  const saved = () => ls.get("dv-saved", []);
  const isSaved = (id) => saved().some((x) => x.i === id);
  const toggleSave = (v) => { let s = saved(); if (s.some((x) => x.i === v.i)) { s = s.filter((x) => x.i !== v.i); toast("Removed from Saved"); } else { s.unshift(v); toast("Saved"); } ls.set("dv-saved", s.slice(0, 500)); return s.some((x) => x.i === v.i); };
  const share = async (title, url) => { const u = new URL(url, location.origin).href; try { if (navigator.share) { await navigator.share({ title, url: u }); return; } } catch { return; } try { await navigator.clipboard.writeText(u); toast("Link copied"); } catch { prompt("Copy link", u); } };
  const isNew = (x) => x.n && Date.now() - Date.parse(x.n + "T00:00:00+07:00") < 2 * 864e5;
  let feedData = null;
  const loadFeed = async () => feedData || (feedData = await (await fetch("/feed.json")).json());
  const fv = (n) => { n = Number(n) || 0; return n >= 1e6 ? (n / 1e6).toFixed(n < 1e7 ? 1 : 0).replace(/\.0$/, "") + "M" : n >= 1e3 ? (n / 1e3).toFixed(n < 1e4 ? 1 : 0).replace(/\.0$/, "") + "K" : String(n); };
  const card = (x) => `<a class="gc" href="${x.u}"><span class="gt"><img src="${esc(x.p)}" alt="" loading="lazy" decoding="async">${x.l ? `<em>${esc(x.l)}</em>` : ""}</span><b>${esc(x.t)}</b><small>${x.v ? `${fv(x.v)} views · ` : ""}${esc(x.cn || "")}${x.d ? ` · ${esc(x.d)}` : ""}</small></a>`;

  // Feed
  const feed = $("#feed");
  if (feed) {
    let list = [], shown = 0, tab = "For you";
    const seedShuffle = (arr) => { const a = arr.slice(); let s = Math.floor(Date.now() / 864e5) + (ls.get("dv-seed", 0) || 0); const r = () => ((s = (s * 9301 + 49297) % 233280) / 233280); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    const slide = (x, k) => { const sv = isSaved(x.i); return `<section class="sl" data-i="${esc(x.i)}"><img class="bgb" src="${esc(x.p)}" alt="" ${k > 1 ? 'loading="lazy"' : ""} decoding="async"><div class="hsp"></div>
<a class="media" href="${x.u}" aria-label="${esc(x.t)}"><span class="card"><img class="fg" src="${esc(x.p)}" alt="${esc(x.t)}" ${k > 1 ? 'loading="lazy"' : 'fetchpriority="high"'} decoding="async"><span class="prog"><i></i><i></i><i></i></span>${isNew(x) ? '<b class="badge">NEW</b>' : ""}${x.l ? `<em class="dur">${esc(x.l)}</em>` : ""}</span></a>
<div class="info">${k === 0 && !ls.get("dv-swiped", false) ? '<div class="hint"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 15l6-6 6 6"/></svg>Swipe up for more</div>' : ""}<div class="itop"><div><div class="meta">${x.v ? `<span class="num">${fv(x.v)} views</span><span>·</span>` : ""}<span>${esc(x.cn)}</span>${x.l ? `<span>·</span><span class="num">${esc(x.l)}</span>` : ""}${x.d ? `<span>·</span><span>${esc(x.d)}</span>` : ""}</div><a class="tt" href="${x.u}">${esc(x.t)}</a></div>
<div class="rail"><button class="rb js-fsave${sv ? " saved" : ""}" aria-label="Save"><span>${sv ? I.saved : I.save}</span></button><button class="rb js-fshare" aria-label="Share"><span>${I.share}</span></button><a class="rb" href="/c/${esc(x.cs)}/" aria-label="Similar videos"><span>${I.grid}</span></a></div></div>
${list[k + 1] ? `<button class="peek js-next"><img src="${esc(list[k + 1].p)}" alt="" loading="lazy">Next: <span>${esc(list[k + 1].t)}</span><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M9 5l7 7-7 7"/></svg></button>` : ""}<a class="watch${k === 0 ? " pulse" : ""}" href="${x.u}">${I.play}Watch full video${x.l ? `<em>· ${esc(x.l)}</em>` : ""}</a></div></section>`; };
    const more = () => { const part = list.slice(shown, shown + 8); if (!part.length) return; feed.insertAdjacentHTML("beforeend", part.map((x, j) => slide(x, shown + j)).join("")); shown += part.length; if (shown >= list.length) feed.insertAdjacentHTML("beforeend", `<section class="sl end"><div><div class="wm"><span class="lm"></span>Domestic<i>Vids</i></div><p>You've seen everything in this list.</p><a class="cta" href="/browse/">Browse categories</a></div></section>`); observe(); };
    const io = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) { io.unobserve(e.target); more(); } }, { root: feed, rootMargin: "200% 0px" });
    const observe = () => { const s = feed.querySelectorAll(".sl:not(.end)"); if (s.length) io.observe(s[s.length - 1]); s.forEach((el) => act.observe(el)); };
    // Active slide: slow zoom, or a tour through the 3 panels of a collage thumbnail with a story-style bar.
    let tour = 0;
    const activate = (sl) => {
      clearInterval(tour); feed.querySelectorAll(".sl.on").forEach((x) => x !== sl && x.classList.remove("on", "tri", "kb"));
      if (sl.classList.contains("on")) return; sl.classList.add("on");
      const img = sl.querySelector(".fg"); if (!img || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const go = () => {
        if (img.naturalWidth / img.naturalHeight > 1.6) {
          sl.classList.add("tri"); const bars = sl.querySelectorAll(".prog i"); let step = 0;
          const show = () => { img.style.objectPosition = `${step * 50}% 50%`; bars.forEach((b, j) => b.className = j < step ? "done" : j === step ? "run" : ""); step++; if (step > 3) { clearInterval(tour); sl.querySelector(".watch")?.classList.add("pulse2"); } };
          show(); tour = setInterval(show, 2200);
        } else sl.classList.add("kb");
      };
      img.complete && img.naturalWidth ? go() : img.addEventListener("load", go, { once: true });
    };
    const act = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) activate(e.target); }, { root: feed, threshold: 0.6 });
    // Double-tap the picture to save; a single tap still opens the video.
    let lastTap = 0, tapT = 0;
    feed.addEventListener("click", (e) => {
      const m = e.target.closest(".media"); if (!m) return; e.preventDefault();
      const now = Date.now();
      if (now - lastTap < 300) {
        clearTimeout(tapT); lastTap = 0;
        const sl = m.closest(".sl"), x = list.find((y) => y.i === sl.dataset.i), b = sl.querySelector(".js-fsave");
        if (x && b && !b.classList.contains("saved")) b.click();
        const r = m.getBoundingClientRect(), h = document.createElement("span"); h.className = "burst"; h.innerHTML = I.saved;
        h.style.left = `${e.clientX - r.left}px`; h.style.top = `${e.clientY - r.top}px`; m.appendChild(h); setTimeout(() => h.remove(), 650); navigator.vibrate?.(12);
      } else { lastTap = now; tapT = setTimeout(() => { location.href = m.href; }, 300); }
    }, true);
    const build = (data) => {
      if (tab === "For you") { const newest = data.slice(0, 6); list = [...newest, ...seedShuffle(data.slice(6))]; }
      else if (tab === "Latest") list = data.slice();
      else if (tab === "Trending") list = data.slice().sort((a, b) => (b.w || 0) - (a.w || 0) || (b.v || 0) - (a.v || 0));
      else list = data.filter((x) => (x.g || [x.cn]).includes(tab));
      feed.innerHTML = ""; shown = 0; feed.scrollTop = 0; more();
    };
    loadFeed().then(build);
    const pick = (e) => { const b = e.target.closest("button[data-tab]"); if (!b) return; tab = b.dataset.tab; document.querySelectorAll("#tabs button, #sidetabs button").forEach((x) => x.classList.toggle("on", x.dataset.tab === tab)); loadFeed().then(build); };
    $("#tabs").addEventListener("click", pick);
    $("#sidetabs")?.addEventListener("click", pick);
    // Desktop: arrow keys / J K move one video, Enter opens it.
    document.addEventListener("keydown", (e) => {
      if (e.target.closest("input,textarea") || e.metaKey || e.ctrlKey || e.altKey) return;
      const h = feed.clientHeight, cur = Math.round(feed.scrollTop / h);
      if (["ArrowDown", "j", "J"].includes(e.key)) { e.preventDefault(); feed.scrollTo({ top: (cur + 1) * h, behavior: "smooth" }); }
      else if (["ArrowUp", "k", "K"].includes(e.key)) { e.preventDefault(); feed.scrollTo({ top: Math.max(0, cur - 1) * h, behavior: "smooth" }); }
      else if (e.key === "Enter") { const a = feed.querySelectorAll(".sl:not(.end) .watch")[cur]; if (a) location.href = a.href; }
    });
    setTimeout(() => document.querySelector(".hint")?.classList.add("gone"), 2600);
    feed.addEventListener("scroll", () => { if (feed.scrollTop > 50) ls.set("dv-swiped", true); }, { passive: true, once: true });
    feed.addEventListener("click", (e) => {
      const sl = e.target.closest(".sl"); if (!sl) return; const x = list.find((y) => y.i === sl.dataset.i); if (!x) return;
      if (e.target.closest(".js-fsave")) { e.preventDefault(); const b = e.target.closest(".js-fsave"); const on = toggleSave({ i: x.i, t: x.t, p: x.p, u: x.u, cn: x.cn, l: x.l, d: x.d }); b.classList.toggle("saved", on); b.querySelector("span").innerHTML = on ? I.saved : I.save; if (on) { b.classList.remove("pop"); void b.offsetWidth; b.classList.add("pop"); } }
      if (e.target.closest(".js-fshare")) { e.preventDefault(); share(x.t, x.u); }
      if (e.target.closest(".js-next")) { e.preventDefault(); feed.scrollTo({ top: sl.offsetTop + sl.offsetHeight, behavior: "smooth" }); }
    });
  }

  // Watch page
  const pl = $("#player");
  if (pl) {
    const start = () => { if (pl.querySelector("iframe")) return; const f = document.createElement("iframe"); f.src = pl.dataset.embed; f.allow = "autoplay; fullscreen; encrypted-media; picture-in-picture"; f.allowFullscreen = true; f.referrerPolicy = "origin"; f.setAttribute("scrolling", "no"); pl.querySelector("#play")?.remove(); pl.querySelector(".srv")?.remove(); pl.querySelector(".plfg")?.remove(); pl.appendChild(f); };
    $("#play").addEventListener("click", start);
    const sv = $("#servers");
    if (sv) sv.addEventListener("click", (e) => { const b = e.target.closest("button[data-embed]"); if (!b) return; sv.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b)); pl.dataset.embed = b.dataset.embed; const f = pl.querySelector("iframe"); if (f) f.src = b.dataset.embed; else start(); });
    const a = $(".acts");
    if (a) {
      const v = { i: a.dataset.id, t: a.dataset.title, p: a.dataset.poster, u: a.dataset.url };
      const sb = $(".js-save", a); const paint = (on) => { sb.classList.toggle("saved", on); sb.querySelector("svg").outerHTML = on ? I.saved : I.save; sb.querySelector("span").textContent = on ? "Saved" : "Save"; };
      paint(isSaved(v.i));
      sb.addEventListener("click", () => paint(toggleSave(v)));
      $(".js-share", a).addEventListener("click", () => share(v.t, v.u));
      $(".js-share2")?.addEventListener("click", () => share(v.t, v.u));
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
