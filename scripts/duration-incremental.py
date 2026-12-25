#!/usr/bin/env python3
"""Incremental duration backfill for NEW live videos (runs on GitHub Actions, daily).

Finds videos in the LIVE sitemap whose duration is missing from the catalog and from
public/durations.json, keeps only hosts whose own metadata exposes a real duration
(Videy, MXDrop, Vidara, luplaylu), and probes at most --limit of them through
scripts/duration-backfill.py with a hard timeout. Nothing is estimated.

Dead/blocked files are remembered in data/duration-backfill-state.json and retried at most
once every RETRY_DAYS, so the daily run stays short.

With --commit (used on GitHub Actions) it commits public/durations.json (+ the state file)
and pushes to main, because no scheduled workflow stages public/durations.json itself.
Any error is reported and the script exits 0 so the parent synopsis sync never fails.
"""
import argparse, json, os, re, subprocess, sys, tempfile, time, urllib.request
from datetime import datetime, timezone
from urllib.parse import urlparse

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ORIGIN = "https://koleksidrpinguin.com"
OUT = os.path.join(ROOT, "public", "durations.json")
STATE = os.path.join(ROOT, "data", "duration-backfill-state.json")
SUPPORTED = {"cdn.videy.co", "mxdrop.sx", "vidara.to", "luplaylu.com"}
RETRY_DAYS = 7


def get(url, timeout=30):
    req = urllib.request.Request(url, headers={"User-Agent": "koleksi-duration-incremental/1.0"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode("utf-8", "replace")


def live_watch_ids():
    index = get(ORIGIN + "/sitemap.xml")
    ids = set()
    children = re.findall(r"<sitemap>\s*<loc>([^<]+)</loc>", index)
    docs = [get(c.strip()) for c in children] if children else [index]
    for xml in docs:
        for loc in re.findall(r"<loc>([^<]+)</loc>", xml):
            m = re.match(r"https://koleksidrpinguin\.com/watch/([^/?#<]+)", loc.strip())
            if m:
                ids.add(m.group(1))
    if not ids:
        raise RuntimeError("live sitemap has no /watch URLs")
    return ids


def catalog_items():
    import glob
    items = {}
    files = sorted(glob.glob(os.path.join(ROOT, "data", "videos-latest*.json")))
    files += sorted(glob.glob(os.path.join(ROOT, "data", "putarin-latest*.json")))
    files += [os.path.join(ROOT, "data", "drp-bokep.json"), os.path.join(ROOT, "src", "lib", "catalog", "videos.json")]
    for f in files:
        if f.endswith("-index.json") or not os.path.exists(f):
            continue
        try:
            arr = json.load(open(f))
        except Exception:
            continue
        if not isinstance(arr, list):
            continue
        for it in arr:
            if isinstance(it, dict) and it.get("id") and it["id"] not in items:
                items[it["id"]] = it
    return items


def positive(v):
    try:
        return float(v) > 0
    except Exception:
        return False


def target_for(vid, it):
    for raw in (it.get("direct"), it.get("embed")):
        if not isinstance(raw, str) or not raw.startswith("https://"):
            continue
        host = urlparse(raw).hostname or ""
        if host == "cdn.videy.co":
            return {"host": host, "url": raw}
        if host in SUPPORTED:
            return {"host": host, "url": raw}
    # Videy records sometimes only carry the watch embed; the mp4 lives at cdn.videy.co/<id>.mp4.
    if str(it.get("source", "")).lower() == "videy" and re.fullmatch(r"[A-Za-z0-9]+", vid):
        return {"host": "cdn.videy.co", "url": f"https://cdn.videy.co/{vid}.mp4"}
    return None


def git(*args, check=True):
    return subprocess.run(["git", *args], cwd=ROOT, check=check, capture_output=True, text=True)


def commit_and_push(paths):
    changed = [p for p in paths if git("status", "--porcelain", "--", p).stdout.strip()]
    if not changed:
        print("duration: nothing to commit")
        return
    git("config", "user.name", "github-actions[bot]")
    git("config", "user.email", "41898282+github-actions[bot]@users.noreply.github.com")
    for attempt in range(1, 4):
        try:
            git("pull", "--rebase", "--autostash", "--quiet", "origin", "main")
            git("add", "--", *changed)
            if git("diff", "--cached", "--quiet", check=False).returncode == 0:
                print("duration: nothing to commit after rebase")
                return
            git("commit", "--quiet", "-m", "chore(seo): durasi video baru (otomatis)", "--", *changed)
            git("push", "--quiet", "origin", "HEAD:main")
            print("duration: committed", ", ".join(changed))
            return
        except subprocess.CalledProcessError as e:
            print("duration: git attempt", attempt, "failed:", (e.stderr or "").strip()[:300])
            git("rebase", "--abort", check=False)
            time.sleep(5)
    print("::warning::duration: could not push public/durations.json this run")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=150)
    ap.add_argument("--timeout", type=int, default=240, help="seconds for the probe subprocess")
    ap.add_argument("--commit", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()

    live = live_watch_ids()
    items = catalog_items()
    stored = json.load(open(OUT)) if os.path.exists(OUT) else {}
    state = json.load(open(STATE)) if os.path.exists(STATE) else {"fail": {}}
    fail = state.setdefault("fail", {})
    now = time.time()
    todo = {}
    for vid in sorted(live):
        if vid in stored:
            continue
        it = items.get(vid)
        if not it or positive(it.get("duration")):
            continue
        t = target_for(vid, it)
        if not t:
            continue
        f = fail.get(vid)
        if f and now - float(f.get("at", 0)) < RETRY_DAYS * 86400:
            continue
        todo[vid] = t
    picked = dict(list(todo.items())[: a.limit])
    print(f"duration: live {len(live)}, stored {len(stored)}, missing supported {len(todo)}, probing {len(picked)}")
    if a.dry_run or not picked:
        return

    before = dict(stored)
    with tempfile.TemporaryDirectory() as tmp:
        tf = os.path.join(tmp, "targets.json")
        sf = os.path.join(tmp, "state.json")
        json.dump(picked, open(tf, "w"))
        try:
            subprocess.run(
                [sys.executable, os.path.join(ROOT, "scripts", "duration-backfill.py"), "--targets", tf, "--state", sf, "--workers", "6"],
                cwd=ROOT, timeout=a.timeout, check=False,
            )
        except subprocess.TimeoutExpired:
            print("::warning::duration: probe timed out; keeping whatever was written")
        run_fail = {}
        if os.path.exists(sf):
            try:
                run_fail = json.load(open(sf)).get("fail", {})
            except Exception:
                run_fail = {}
    after = json.load(open(OUT)) if os.path.exists(OUT) else {}
    stamp = datetime.now(timezone.utc).isoformat(timespec="seconds")
    for vid in picked:
        if vid in after:
            fail.pop(vid, None)
        else:
            info = run_fail.get(vid) or {}
            fail[vid] = {"host": picked[vid]["host"], "reason": info.get("reason", "not measured"), "at": now, "when": stamp}
    # Forget failures for ids that are no longer live.
    for vid in [v for v in fail if v not in live]:
        fail.pop(vid, None)
    os.makedirs(os.path.dirname(STATE), exist_ok=True)
    json.dump(state, open(STATE, "w"), indent=1, sort_keys=True)
    open(STATE, "a").write("\n")
    print(f"duration: added {len(set(after) - set(before))}, stored total {len(after)}")
    if a.commit and os.environ.get("GITHUB_ACTIONS") == "true":
        commit_and_push(["public/durations.json", "data/duration-backfill-state.json"])


if __name__ == "__main__":
    try:
        main()
    except Exception as e:  # never fail the parent sync
        print(f"::warning::duration incremental skipped: {type(e).__name__}: {e}")
    sys.exit(0)
