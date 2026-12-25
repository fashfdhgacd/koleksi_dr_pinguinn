#!/usr/bin/env python3
"""Backfill REAL video durations into public/durations.json (static asset, not bundled in the Worker).

Only durations read from the host's own media metadata are stored; nothing is estimated:
  - Videy (cdn.videy.co/<id>.mp4): MP4 moov/mvhd via HTTP Range requests (a few KB, no full download).
  - MXDrop: the embed page's player config (wurl mp4) -> moov/mvhd via Range.
  - Vidara: POST /api/stream -> HLS media playlist, sum of #EXTINF (needs #EXT-X-ENDLIST).
  - luplaylu (LuluStream player): packed player config -> HLS media playlist, sum of #EXTINF.
Other hosts are not probed: Byse refuses this network ("vpn access"), DoodStream/playmogo shows a
Turnstile gate, Streamtape's CDN answers 403, Putarin encrypts its player config. Those stay empty.

Resumable: results and failures are kept in a state file; ids already stored are skipped.
Usage: python3 scripts/duration-backfill.py --targets targets.json [--state /tmp/dur-state.json] [--workers 8]
  targets.json: {"<catalog id>": {"host": "...", "url": "<embed or mp4 url>"}}
"""
import argparse, http.cookiejar, json, os, re, subprocess, sys, threading, time, urllib.request
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urljoin

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36"
OUT = "public/durations.json"
MAX_SEC = 28800  # same ceiling the video sitemap accepts (video-sitemap-tags.ts)


def fetch(url, headers=None, data=None, timeout=30):
    h = {"User-Agent": UA}
    if headers:
        h.update(headers)
    req = urllib.request.Request(url, headers=h, data=data)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def rng(url, a, b):
    return fetch(url, {"Range": f"bytes={a}-{b}"})


def mp4_duration(url):
    off = 0
    for _ in range(16):
        h = rng(url, off, off + 15)
        if len(h) < 8:
            return None
        size = int.from_bytes(h[0:4], "big")
        typ = h[4:8]
        hs = 8
        if size == 1:
            size = int.from_bytes(h[8:16], "big")
            hs = 16
        if typ == b"moov":
            m = rng(url, off + hs, off + min(size, hs + 4096) - 1)
            j = m.find(b"mvhd")
            if j < 0:
                return None
            p = j + 8
            if m[j + 4] == 1:
                ts = int.from_bytes(m[p + 16:p + 20], "big")
                d = int.from_bytes(m[p + 20:p + 28], "big")
            else:
                ts = int.from_bytes(m[p + 8:p + 12], "big")
                d = int.from_bytes(m[p + 12:p + 16], "big")
            return d / ts if ts else None
        if size == 0:
            return None
        off += size
    return None


def hls_duration(master_url):
    url = master_url
    body = fetch(url).decode("utf-8", "replace")
    for _ in range(3):
        if "#EXT-X-STREAM-INF" not in body:
            break
        lines = [l.strip() for l in body.splitlines() if l.strip() and not l.startswith("#")]
        if not lines:
            return None
        url = urljoin(url, lines[0])
        body = fetch(url).decode("utf-8", "replace")
    if "#EXT-X-ENDLIST" not in body:
        return None  # live or truncated playlist: not a reliable file duration
    secs = sum(float(x) for x in re.findall(r"#EXTINF:([\d.]+)", body))
    return secs if secs > 0 else None


def unpack(packed):
    p = subprocess.run(["node", os.path.join(os.path.dirname(__file__), "lib", "packer-unpack.mjs")],
                       input=packed, capture_output=True, text=True, timeout=20)
    return p.stdout


def packed_block(html):
    i = html.find("eval(function(p,a,c,k,e,")
    if i < 0:
        return None
    e = html.find("</script>", i)
    return html[i:e]


def probe_videy(url):
    return mp4_duration(url)


def probe_mxdrop(url):
    html = fetch(url).decode("utf-8", "replace")
    pb = packed_block(html)
    if not pb:
        return None
    m = re.search(r'wurl="([^"]+\.mp4[^"]*)"', unpack(pb))
    if not m:
        return None
    w = m.group(1)
    if w.startswith("//"):
        w = "https:" + w
    return mp4_duration(w)


def probe_vidara(url):
    code = url.rstrip("/").rsplit("/", 1)[-1]
    body = fetch("https://vidara.to/api/stream", {"Content-Type": "application/json"},
                 json.dumps({"filecode": code, "device": "desktop"}).encode())
    d = json.loads(body)
    s = d.get("streaming_url")
    return hls_duration(s) if s else None


def probe_luplaylu(url):
    html = fetch(url).decode("utf-8", "replace")
    pb = packed_block(html)
    if not pb:
        return None
    s = unpack(pb)
    m = re.search(r'file:"(https?://[^"]+\.m3u8[^"]*)"', s)
    if m:
        try:
            d = hls_duration(m.group(1))
            if d:
                return d
        except Exception:
            pass  # CDN error: fall back to the duration the host player itself declares
    # jwplayer setup duration written by the host (matched the HLS sum within 0.1 s on samples).
    dm = re.search(r'duration:"([\d.]+)"', s)
    return float(dm.group(1)) if dm else None


def probe(host, url):
    if host == "cdn.videy.co":
        return probe_videy(url)
    if host == "mxdrop.sx":
        return probe_mxdrop(url)
    if host == "vidara.to":
        return probe_vidara(url)
    if host == "luplaylu.com":
        return probe_luplaylu(url)
    return None


SUPPORTED = {"cdn.videy.co", "mxdrop.sx", "vidara.to", "luplaylu.com"}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--targets", required=True)
    ap.add_argument("--state", default="/tmp/duration-backfill-state.json")
    ap.add_argument("--workers", type=int, default=8)
    a = ap.parse_args()
    targets = json.load(open(a.targets))
    stored = json.load(open(OUT)) if os.path.exists(OUT) else {}
    state = json.load(open(a.state)) if os.path.exists(a.state) else {"fail": {}}
    lock = threading.Lock()
    todo = [(i, t) for i, t in targets.items() if t["host"] in SUPPORTED and i not in stored]
    print("targets", len(targets), "supported todo", len(todo), "already stored", len(stored), flush=True)

    def work(item):
        vid, t = item
        err = None
        d = None
        for attempt in range(3):
            try:
                d = probe(t["host"], t["url"])
                err = None if d else "no duration in metadata"
                break
            except urllib.error.HTTPError as e:
                err = f"HTTP {e.code}"
                if e.code in (403, 404, 410, 500):
                    break
            except Exception as e:
                err = type(e).__name__ + ": " + str(e)[:80]
            time.sleep(2 * (attempt + 1))
            d = None
        with lock:
            if d and 0 < d <= MAX_SEC:
                stored[vid] = int(round(d))
                state["fail"].pop(vid, None)
            else:
                state["fail"][vid] = {"host": t["host"], "reason": err or f"out of range {d}"}

    done = 0
    with ThreadPoolExecutor(a.workers) as ex:
        for _ in ex.map(work, todo):
            done += 1
            if done % 100 == 0:
                print("progress", done, "/", len(todo), "stored", len(stored), flush=True)
                with lock:
                    json.dump(state, open(a.state, "w"))
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w") as f:
        json.dump(dict(sorted(stored.items())), f, separators=(",", ":"), sort_keys=True)
        f.write("\n")
    json.dump(state, open(a.state, "w"), indent=1)
    print("stored total", len(stored), "failed", len(state["fail"]))


if __name__ == "__main__":
    main()
