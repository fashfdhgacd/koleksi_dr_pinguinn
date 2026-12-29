#!/usr/bin/env python3
"""Grab one frame per Videy video that has no thumbnail yet.

Reads every catalog JSON the site builds from, finds Videy items (cdn.videy.co file URL),
and writes public/videy-thumbs/<id>.jpg with ffmpeg. Existing real frames are never redone.
A video that fails is retried on later runs. After FAILS_BEFORE_STOP failed grabs on a
file that is still playable, the job stops retrying it every run (a small number may be
retried later in case a real frame starts working). No typographic title card is written:
other hosts already auto-get a photographic still (Lulu _xt.jpg, Byse img-place, Vidara
thumbnail, IndoAV/UserBokep og:image, or an ffmpeg frame in poster-backfill), and Videy
uses that same still (ffmpeg scale=640:-2, -q:v 4). Dead files are hidden, not given a
fake poster.

A file that is not playable (HTTP 404/410/451, or a 200 body ffmpeg cannot decode) is added
to HIDDEN_IDS (never deleted from the catalog JSON). That is reversible.

Why the job is built this way (7 Dec 2026): the bot flush starts this job after every upload
commit, and the workflow cancels a run when a newer one starts. A sequential run over hundreds
of missing videos took over an hour, was cancelled every time, and only committed at the very
end, so nothing was ever saved. Now: frames are grabbed in parallel, the job stops after a
time budget, and in GitHub Actions every batch is committed and pushed on its own, so progress
survives a cancel and the next run resumes.
"""
import glob
import json
import os
import re
import subprocess
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor

OUT = "public/videy-thumbs"
SOURCES = sorted(set(glob.glob("data/videos*.json") + ["src/lib/catalog/videos.json"]))
ID_RE = re.compile(r"^[A-Za-z0-9]{4,40}$")
HIDDEN_FILE = "src/lib/catalog/hidden-ids.js"
ATTEMPTS_FILE = "data/videy-thumb-attempts.json"
DEAD_REASON = "dead-videy-mp4"
CDN_RE = re.compile(r"^https://cdn\d*\.videy\.co/([A-Za-z0-9]+)\.(mp4|mov)$", re.I)
MIRROR_RE = re.compile(r"^https://cdn\d*\.aceimg\.com/([A-Za-z0-9]+)\.mp4$", re.I)
# CDN says the object is gone or legally unavailable.
HTTP_UNPLAYABLE = {404, 410, 451}
FAILS_BEFORE_STOP = 3
GIVEUP_RETRY_PER_RUN = 10
# ffmpeg stderr that means the bytes are not a video (not a timeout or a brief 5xx).
INVALID_VIDEO_RE = re.compile(r"moov atom not found|Invalid data found when processing input|HTTP error 404|HTTP error 410|HTTP error 451|Server returned 4XX", re.I)

WORKERS = int(os.environ.get("VIDEY_THUMBS_WORKERS", "8"))
BATCH = int(os.environ.get("VIDEY_THUMBS_BATCH", "80"))
BUDGET_SEC = int(os.environ.get("VIDEY_THUMBS_BUDGET_MIN", "40")) * 60
LIMIT = int(os.environ.get("VIDEY_THUMBS_LIMIT", "0"))
# Only the real main-branch workflow pushes; local runs and PR previews never do.
PUSH = os.environ.get("GITHUB_ACTIONS") == "true" and os.environ.get("GITHUB_REF") == "refs/heads/main"

def items_of(path):
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
    except Exception:
        return []
    if isinstance(data, dict):
        data = data.get("items") or data.get("videos") or []
    return data if isinstance(data, list) else []


def videy_files():
    """id -> {url, title}. First title found for an id is kept if later copies are empty."""
    found = {}
    for path in SOURCES:
        for it in items_of(path):
            if not isinstance(it, dict) or it.get("hidden"):
                continue
            title = str(it.get("title") or "").strip()
            rec = None
            for key in ("direct", "embed", "video_url"):
                raw = str(it.get(key) or "").strip()
                m = CDN_RE.match(raw)
                if m and ID_RE.match(m.group(1)):
                    rec = found.setdefault(
                        m.group(1),
                        {"url": f"https://cdn.videy.co/{m.group(1)}.{m.group(2).lower()}", "title": title},
                    )
                    break
                mm = MIRROR_RE.match(raw)
                if mm and ID_RE.match(mm.group(1)):
                    rec = found.setdefault(mm.group(1), {"url": raw, "title": title})
                    break
            if rec is not None and title and not rec.get("title"):
                rec["title"] = title
    return found


def hidden_ids():
    try:
        with open(HIDDEN_FILE, encoding="utf-8") as f:
            text = f.read()
    except Exception:
        return set()
    start = text.find("export const HIDDEN_IDS = {")
    end = text.find("};", start)
    return set(re.findall(r'"([A-Za-z0-9]+)":', text[start:end])) if start >= 0 else set()


def http_probe(url):
    """'dead' (404/410/451 on every try), 'ok' (a 2xx video response), or 'unknown' (don't hide)."""
    saw_unplayable = False
    tries = 0
    for t in range(3):
        if t:
            time.sleep(5)
        req = urllib.request.Request(
            f"{url}?cb={int(time.time())}{t}",
            headers={"Range": "bytes=0-1", "User-Agent": "Mozilla/5.0"},
        )
        try:
            with urllib.request.urlopen(req, timeout=30) as res:
                code = getattr(res, "status", None) or res.getcode()
                if int(code or 0) in HTTP_UNPLAYABLE:
                    saw_unplayable = True
                    tries += 1
                    continue
                return "ok"
        except urllib.error.HTTPError as e:
            if e.code in HTTP_UNPLAYABLE:
                saw_unplayable = True
                tries += 1
                continue
            return "unknown"
        except Exception:
            return "unknown"
    return "dead" if saw_unplayable and tries >= 3 else "unknown"


def ffmpeg_unplayable(url):
    """True only when ffmpeg reports the bytes are not a video, not a timeout or a brief outage."""
    cmd = [
        "ffmpeg", "-hide_banner", "-loglevel", "error",
        "-rw_timeout", "20000000", "-i", url,
        "-frames:v", "1", "-f", "null", "-",
    ]
    try:
        r = subprocess.run(cmd, check=False, capture_output=True, timeout=40)
    except Exception:
        return False
    err = (r.stderr or b"").decode("utf-8", "ignore")
    return bool(INVALID_VIDEO_RE.search(err))


def is_dead(url):
    """Not playable: HTTP 404/410/451 confirmed across tries, or a 200 body ffmpeg cannot decode."""
    state = http_probe(url)
    if state == "dead":
        return True
    if state == "ok":
        return ffmpeg_unplayable(url)
    return False


def hide(ids):
    """Add dead Videy ids to HIDDEN_IDS (never deletes catalog rows, never re-adds an existing id)."""
    want = {str(v) for v in ids if v}
    want -= hidden_ids()
    if not want:
        return
    with open(HIDDEN_FILE, encoding="utf-8") as f:
        text = f.read()
    head = "export const HIDDEN_IDS = {\n"
    i = text.find(head)
    if i < 0:
        print("HIDDEN_IDS not found, nothing hidden")
        return
    add = "".join(f'  "{v}": "{DEAD_REASON}",\n' for v in sorted(want))
    i += len(head)
    with open(HIDDEN_FILE, "w", encoding="utf-8") as f:
        f.write(text[:i] + add + text[i:])


def load_attempts():
    try:
        with open(ATTEMPTS_FILE, encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def save_attempts(data):
    os.makedirs(os.path.dirname(ATTEMPTS_FILE) or ".", exist_ok=True)
    tmp = ATTEMPTS_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2, sort_keys=True)
        f.write("\n")
    os.replace(tmp, ATTEMPTS_FILE)



def grab(url, dest):
    """One small card-size JPEG (640 wide, ~25-40 KB). A few points in the clip: dark intros are common."""
    for at in ("2", "6", "0"):
        tmp = dest + ".tmp.jpg"
        cmd = [
            "ffmpeg", "-loglevel", "error", "-y", "-rw_timeout", "20000000", "-ss", at, "-i", url,
            "-frames:v", "1", "-vf", "scale=640:-2", "-q:v", "4", tmp,
        ]
        try:
            subprocess.run(cmd, check=True, timeout=50)
        except Exception:
            continue
        if os.path.exists(tmp) and os.path.getsize(tmp) > 3000:
            os.replace(tmp, dest)
            return True
        if os.path.exists(tmp):
            os.remove(tmp)
    return False


def work(job):
    """-> (id, 'made' | 'dead' | 'failed'). Never raises."""
    vid, url = job
    dest = os.path.join(OUT, f"{vid}.jpg")
    try:
        if grab(url, dest):
            return vid, "made"
        return vid, ("dead" if is_dead(url) else "failed")
    except Exception:
        return vid, "failed"


def git(*args):
    return subprocess.run(["git", *args], check=False, capture_output=True, text=True)


def commit_batch(label):
    """Commit and push what exists so far (GitHub Actions on main only). Safe to call repeatedly."""
    if not PUSH:
        return
    git("config", "user.name", "github-actions[bot]")
    git("config", "user.email", "41898282+github-actions[bot]@users.noreply.github.com")
    git("add", "-A", OUT, HIDDEN_FILE, ATTEMPTS_FILE)
    if git("diff", "--cached", "--quiet").returncode == 0:
        return
    git("commit", "-m", f"chore: Videy thumbnails ({label}; dead Videy files hidden, never deleted) [skip ci]")
    for n in range(4):
        git("pull", "--rebase", "--quiet", "--autostash")
        if git("push").returncode == 0:
            print(f"pushed: {label}")
            return
        time.sleep(5 * (n + 1))
    print(f"push failed: {label} (kept for the next step)")


def main():
    os.makedirs(OUT, exist_ok=True)
    hid = hidden_ids()
    catalog = {k: v for k, v in videy_files().items() if k not in hid}
    attempts = load_attempts()
    missing = [k for k in catalog if not os.path.exists(os.path.join(OUT, f"{k}.jpg"))]
    # Alive videos we already gave up on: retry only a few per run, in case a real frame works later.
    gave_up = [
        k for k in missing
        if (attempts.get(k) or {}).get("gave_up")
    ]
    fresh = [k for k in missing if k not in set(gave_up)]
    retry = gave_up[:GIVEUP_RETRY_PER_RUN]
    # Newest uploads sit at the end of the feed: do missing ones first, newest first.
    todo_ids = list(reversed(fresh)) + retry
    if LIMIT:
        todo_ids = todo_ids[:LIMIT]
    todo = [(k, catalog[k]["url"]) for k in todo_ids]
    start = time.time()
    made = failed = stopped = skipped = 0
    dead = set()
    pending_dead = set()
    with ThreadPoolExecutor(max_workers=max(1, WORKERS)) as pool:
        for i in range(0, len(todo), BATCH):
            if time.time() - start > BUDGET_SEC:
                skipped = len(todo) - i
                print(f"time budget reached, {skipped} left for the next run")
                break
            chunk = todo[i : i + BATCH]
            for vid, state in pool.map(work, chunk):
                dest = os.path.join(OUT, f"{vid}.jpg")
                if state == "made":
                    made += 1
                    attempts.pop(vid, None)
                    print(f"frame: {vid}")
                elif state == "dead":
                    dead.add(vid)
                    pending_dead.add(vid)
                    attempts.pop(vid, None)
                    if os.path.exists(dest):
                        os.remove(dest)
                    print(f"dead (hidden): {vid}")
                else:
                    rec = attempts.get(vid) or {"fails": 0}
                    rec["fails"] = int(rec.get("fails") or 0) + 1
                    rec["updated"] = int(time.time())
                    if rec["fails"] >= FAILS_BEFORE_STOP:
                        rec["gave_up"] = True
                        stopped += 1
                        print(f"give up: {vid} (after {rec['fails']} failed grabs, still playable; no title poster)")
                    else:
                        failed += 1
                        print(f"no frame: {vid} (fail {rec['fails']}/{FAILS_BEFORE_STOP})")
                    attempts[vid] = rec
            hide(pending_dead)
            pending_dead = set()
            save_attempts(attempts)
            commit_batch(f"{min(i + BATCH, len(todo))}/{len(todo)}")
    print(
        f"videy: {len(catalog)} total, {len(missing)} missing at start, {made} new frames, "
        f"{failed} failed, {stopped} stopped retrying, {len(dead)} hidden as dead, {skipped} left"
    )


if __name__ == "__main__":
    main()
