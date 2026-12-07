#!/usr/bin/env python3
"""Grab one frame per Videy video that has no thumbnail yet.

Reads every catalog JSON the site builds from, finds Videy items (cdn.videy.co file URL),
and writes public/videy-thumbs/<id>.jpg with ffmpeg. Existing real frames are never redone.
A video that fails is retried on later runs. After FAILS_BEFORE_POSTER failed grabs on a
file that is still playable, a calm title poster is written in the same path so the public
card never falls back to the brand logo. A later successful frame may replace that poster.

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
import sys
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
FAILS_BEFORE_POSTER = 3
POSTER_RETRY_PER_RUN = 10
# ffmpeg stderr that means the bytes are not a video (not a timeout or a brief 5xx).
INVALID_VIDEO_RE = re.compile(r"moov atom not found|Invalid data found when processing input|HTTP error 404|HTTP error 410|HTTP error 451|Server returned 4XX", re.I)

WORKERS = int(os.environ.get("VIDEY_THUMBS_WORKERS", "8"))
BATCH = int(os.environ.get("VIDEY_THUMBS_BATCH", "80"))
BUDGET_SEC = int(os.environ.get("VIDEY_THUMBS_BUDGET_MIN", "40")) * 60
LIMIT = int(os.environ.get("VIDEY_THUMBS_LIMIT", "0"))
# Only the real main-branch workflow pushes; local runs and PR previews never do.
PUSH = os.environ.get("GITHUB_ACTIONS") == "true" and os.environ.get("GITHUB_REF") == "refs/heads/main"

POSTER_W, POSTER_H = 640, 400
POSTER_BG = (20, 21, 24)
POSTER_TEXT = (228, 228, 231)
POSTER_MUTED = (113, 113, 122)
POSTER_ACCENT = (62, 110, 106)
FONT_CANDIDATES = [
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
    "/usr/share/fonts/truetype/freefont/FreeSans.ttf",
]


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


def poster_title(title, vid=""):
    t = str(title or "").strip()
    t = re.sub(r"\s*[-–—]\s*koleksidrpinguin\.com\s*$", "", t, flags=re.I)
    t = re.sub(r"\s+", " ", t).strip()
    return t or (f"Videy {vid}" if vid else "Videy")


def _font(size):
    from PIL import ImageFont

    for path in FONT_CANDIDATES:
        if os.path.exists(path):
            return ImageFont.truetype(path, size)
    return ImageFont.load_default()


def _add_pip_location_to_path():
    """pip --user (or root's user site) can succeed while this process cannot see the package."""
    try:
        out = subprocess.check_output(
            [sys.executable, "-m", "pip", "show", "pillow"],
            text=True,
            stderr=subprocess.DEVNULL,
        )
    except Exception:
        out = ""
    for line in out.splitlines():
        if line.lower().startswith("location:"):
            loc = line.split(":", 1)[1].strip()
            if loc and os.path.isdir(loc) and loc not in sys.path:
                sys.path.insert(0, loc)
            break
    try:
        import site
        user_site = site.getusersitepackages()
        if user_site and os.path.isdir(user_site) and user_site not in sys.path:
            sys.path.insert(0, user_site)
    except Exception:
        pass
    ver = "python%s.%s" % sys.version_info[:2]
    for candidate in (
        os.path.expanduser(f"~/.local/lib/{ver}/site-packages"),
        f"/root/.local/lib/{ver}/site-packages",
    ):
        if os.path.isdir(candidate) and candidate not in sys.path:
            sys.path.insert(0, candidate)


def ensure_pil():
    try:
        from PIL import Image, ImageDraw, ImageFont  # noqa: F401
        return True
    except ImportError:
        pass
    install_cmds = (
        [sys.executable, "-m", "pip", "install", "--quiet", "pillow"],
        [sys.executable, "-m", "pip", "install", "--quiet", "--user", "pillow"],
        [sys.executable, "-m", "pip", "install", "--quiet", "--user", "--break-system-packages", "pillow"],
        [sys.executable, "-m", "pip", "install", "--quiet", "--break-system-packages", "pillow"],
    )
    last_err = None
    for cmd in install_cmds:
        try:
            subprocess.check_call(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        except Exception as err:
            last_err = err
            continue
        _add_pip_location_to_path()
        try:
            from PIL import Image, ImageDraw, ImageFont  # noqa: F401
            return True
        except ImportError as err:
            last_err = err
            continue
    print(f"pillow missing: {last_err}")
    return False


def _wrap(draw, text, font, max_w):
    words = str(text or "").split()
    if not words:
        return [""]
    lines, cur = [], ""
    for word in words:
        trial = (cur + " " + word).strip()
        if draw.textlength(trial, font=font) <= max_w:
            cur = trial
        else:
            if cur:
                lines.append(cur)
            cur = word
    if cur:
        lines.append(cur)
    return lines[:5]


def write_poster(dest, title, vid=""):
    """Calm title card: dark ground, muted teal hairline, wrapped title, small site name. No logo."""
    if not ensure_pil():
        return False
    from PIL import Image, ImageDraw

    img = Image.new("RGB", (POSTER_W, POSTER_H), POSTER_BG)
    draw = ImageDraw.Draw(img)
    margin = 48
    draw.rectangle([margin, 36, POSTER_W - margin, 38], fill=POSTER_ACCENT)
    title_font = _font(30)
    site_font = _font(14)
    text = poster_title(title, vid)
    lines = _wrap(draw, text, title_font, POSTER_W - margin * 2)
    line_h = 40
    block_h = len(lines) * line_h
    y = max(56, (POSTER_H - block_h) // 2 - 10)
    for line in lines:
        tw = draw.textlength(line, font=title_font)
        draw.text(((POSTER_W - tw) / 2, y), line, font=title_font, fill=POSTER_TEXT)
        y += line_h
    site = "koleksidrpinguin.com"
    sw = draw.textlength(site, font=site_font)
    draw.text(((POSTER_W - sw) / 2, POSTER_H - 48), site, font=site_font, fill=POSTER_MUTED)
    parent = os.path.dirname(dest)
    if parent:
        os.makedirs(parent, exist_ok=True)
    ext = os.path.splitext(dest)[1].lower()
    if ext == ".webp":
        img.save(dest, "WEBP", quality=82, method=6)
    elif ext == ".png":
        img.save(dest, "PNG", optimize=True)
    else:
        img.save(dest, "JPEG", quality=85, optimize=True)
    return os.path.exists(dest) and os.path.getsize(dest) > 500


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
    catalog = {k: v for k, v in videy_files().items() if k not in hid}
    attempts = load_attempts()
    missing = [k for k in catalog if not os.path.exists(os.path.join(OUT, f"{k}.jpg"))]
    # A handful of existing title posters may be replaced if a real frame starts working.
    posters = [k for k, rec in attempts.items() if rec.get("poster") and k in catalog and k not in missing]
    retry = posters[:POSTER_RETRY_PER_RUN]
    todo_ids = missing + retry
    # Newest uploads sit at the end of the feed: do missing ones first, newest first.
    missing_rev = list(reversed(missing))
    todo_ids = missing_rev + [k for k in retry if k not in missing_rev]
    if LIMIT:
        todo_ids = todo_ids[:LIMIT]
    todo = [(k, catalog[k]["url"]) for k in todo_ids]
    start = time.time()
    made = failed = posters_made = skipped = 0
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
                    if rec["fails"] >= FAILS_BEFORE_POSTER and write_poster(dest, catalog[vid].get("title") or "", vid):
                        rec["poster"] = True
                        posters_made += 1
                        print(f"poster: {vid} (after {rec['fails']} failed grabs)")
                    else:
                        failed += 1
                        print(f"no frame: {vid} (fail {rec['fails']}/{FAILS_BEFORE_POSTER})")
                    attempts[vid] = rec
            hide(pending_dead)
            pending_dead = set()
            save_attempts(attempts)
            commit_batch(f"{min(i + BATCH, len(todo))}/{len(todo)}")
    print(
        f"videy: {len(catalog)} total, {len(missing)} missing at start, {made} new frames, "
        f"{posters_made} posters, {failed} failed, {len(dead)} hidden as dead, {skipped} left"
    )


if __name__ == "__main__":
    main()
