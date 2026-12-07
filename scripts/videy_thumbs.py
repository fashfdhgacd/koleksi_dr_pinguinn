#!/usr/bin/env python3
"""Grab one frame per Videy video that has no thumbnail yet.

Reads every catalog JSON the site builds from, finds Videy items (cdn.videy.co file URL),
and writes public/videy-thumbs/<id>.jpg with ffmpeg. Existing files are never redone, so each
video is fetched from Videy once. A video that fails is retried on the next run.

Why it is built this way (7 Dec 2026): the bot flush starts this job after every upload commit, and
the workflow cancels a run when a newer one starts. A sequential run over hundreds of missing videos
took over an hour, was cancelled every time, and only committed at the very end, so nothing was ever
saved. Now: frames are grabbed in parallel, the job stops after a time budget, and in GitHub Actions
every batch is committed and pushed on its own, so progress survives a cancel and the next run resumes.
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
DEAD_REASON = "dead-videy-mp4"
CDN_RE = re.compile(r"^https://cdn\d*\.videy\.co/([A-Za-z0-9]+)\.(mp4|mov)$", re.I)
# Videy mirror file (cdn2.aceimg.com/<id>.mp4): grabbed from that exact URL.
MIRROR_RE = re.compile(r"^https://cdn\d*\.aceimg\.com/([A-Za-z0-9]+)\.mp4$", re.I)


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
    found = {}
    for path in SOURCES:
        for it in items_of(path):
            if not isinstance(it, dict):
                continue
            for key in ("direct", "embed", "video_url"):
                m = CDN_RE.match(str(it.get(key) or "").strip())
                if it.get("hidden"):
                    break
                if m and ID_RE.match(m.group(1)):
                    found.setdefault(m.group(1), f"https://cdn.videy.co/{m.group(1)}.{m.group(2).lower()}")
                    break
                mm = MIRROR_RE.match(str(it.get(key) or "").strip())
                if mm and ID_RE.match(mm.group(1)):
                    found.setdefault(mm.group(1), str(it.get(key)).strip())
                    break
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


def is_dead(url):
    """True only when the Videy CDN answers 404/410 on 3 cache-busted tries. Errors count as alive."""
    for t in range(3):
        if t:
            time.sleep(5)
        req = urllib.request.Request(
            f"{url}?cb={int(time.time())}{t}",
            headers={"Range": "bytes=0-1", "User-Agent": "Mozilla/5.0"},
        )
        try:
            with urllib.request.urlopen(req, timeout=30):
                return False
        except urllib.error.HTTPError as e:
            if e.code not in (404, 410):
                return False
        except Exception:
            return False
    return True


def hide(ids):
    """Add dead Videy ids to HIDDEN_IDS (never deletes anything)."""
    if not ids:
        return
    with open(HIDDEN_FILE, encoding="utf-8") as f:
        text = f.read()
    head = "export const HIDDEN_IDS = {\n"
    i = text.find(head)
    if i < 0:
        print("HIDDEN_IDS not found, nothing hidden")
        return
    add = "".join(f'  "{v}": "{DEAD_REASON}",\n' for v in sorted(ids))
    i += len(head)
    with open(HIDDEN_FILE, "w", encoding="utf-8") as f:
        f.write(text[:i] + add + text[i:])


WORKERS = int(os.environ.get("VIDEY_THUMBS_WORKERS", "8"))
BATCH = int(os.environ.get("VIDEY_THUMBS_BATCH", "80"))
BUDGET_SEC = int(os.environ.get("VIDEY_THUMBS_BUDGET_MIN", "40")) * 60
LIMIT = int(os.environ.get("VIDEY_THUMBS_LIMIT", "0"))
# Only the real main-branch workflow pushes; local runs and PR previews never do.
PUSH = os.environ.get("GITHUB_ACTIONS") == "true" and os.environ.get("GITHUB_REF") == "refs/heads/main"


def grab(url, dest):
    """One small card-size JPEG (640 wide, ~25-40 KB). A few points in the clip: dark intros are common."""
    for at in ("2", "6", "0"):
        tmp = dest + ".tmp.jpg"
        # -rw_timeout: give up on a stalled connection after 20 s instead of hanging for minutes.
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
    """-> (id, "made" | "dead" | "failed"). Never raises."""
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
    git("add", "-A", OUT, HIDDEN_FILE)
    if git("diff", "--cached", "--quiet").returncode == 0:
        return
    git("commit", "-m", f"chore: Videy thumbnails ({label}; dead Videy files hidden, never deleted)")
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
    files = {k: v for k, v in videy_files().items() if k not in hid}
    todo = [(k, v) for k, v in files.items() if not os.path.exists(os.path.join(OUT, f"{k}.jpg"))]
    # Newest uploads sit at the end of the feed: do them first, they are what visitors see on page 1.
    todo.reverse()
    if LIMIT:
        todo = todo[:LIMIT]
    start = time.time()
    made = failed = skipped = 0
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
                if state == "made":
                    made += 1
                elif state == "dead":
                    dead.add(vid)
                    pending_dead.add(vid)
                    print(f"dead (hidden): {vid}")
                else:
                    failed += 1
                    print(f"no frame: {vid}")
            hide(pending_dead)
            pending_dead = set()
            commit_batch(f"{min(i + BATCH, len(todo))}/{len(todo)}")
    print(f"videy: {len(files)} total, {len(todo)} missing at start, {made} new thumbs, {failed} failed, {len(dead)} hidden as dead, {skipped} left")


if __name__ == "__main__":
    main()
