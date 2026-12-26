#!/usr/bin/env python3
"""AEXH server: search/stream/lyrics/sing + static UI. Self-use, no login.

Black-window root-cause fix (architecture first, hiding second):
  * /api/stream used to spawn `python -m yt_dlp` (which itself spawns a node
    JS runtime) on *every* Range request from the <audio> element, so normal
    playback/seeking flashed 20+ console windows.  Stream URLs are now cached
    per video id (TTL 25 min) behind a single-flight lock: during playback
    zero subprocesses are spawned after the first resolve.
  * Search / home / explore / radio / artist / album / playlist results and
    lyrics are TTL-cached with the same single-flight mechanism.
  * Sing is an async, de-duplicated job (one separation at a time); repeat
    POST/GET polls never spawn another download/separation.
  * As a second line of defence every subprocess is started hidden
    (CREATE_NO_WINDOW + STARTUPINFO SW_HIDE on Windows, stdin=DEVNULL) and
    Python children use pythonw.exe when available.  A detached/no-console
    parent is exactly what makes Windows allocate a fresh visible console
    for each console child, so children must opt out explicitly.

API (all JSON unless noted):
  GET  /api/health
  GET  /api/search?q=&type=all|song|album|playlist|artist
         -> {query, results:[song], sections/shelves:[{title,type,items}]}
  GET  /api/home     -> {shelves:[{title,type:"song",query,items}]}
  GET  /api/explore  -> {shelves:[...]}
  GET  /api/radio?q= | ?id=<videoId>   -> {results:[song], shelves:[...]}
  GET  /api/artist?name=               -> {name, results, shelves}
  GET  /api/album?q= | ?name=&artist=  -> {results:[album], shelves}
  GET  /api/album/<playlistId>         -> {id,title,results:[song]}
  GET  /api/playlist?q=                -> {results:[playlist], shelves}
  GET  /api/playlist/<playlistId>      -> {id,title,results:[song]}
  GET  /api/stream/<videoId>           -> audio, Range passthrough
  GET  /api/lyrics?title=&artist=
  POST /api/sing/<videoId>  start-or-return job, immediate progress JSON
  GET  /api/sing/<videoId>  poll progress only (never starts a job:
                            polling must not steal the separator);
                            progress:{chunks_done,chunks_total,percent,...}}
  GET  /api/sing/<videoId>/track?kind=orig|accomp  -> wav, Range supported
  GET  /api/sing/<videoId>/audio?vocal=0..100      -> legacy ffmpeg mix mp3
Song item:     {id,title,artist,duration,thumbnail,source:"youtube",type:"song"}
Album/playlist:{id,title,artist,thumbnail,count,type:"album"|"playlist"}
"""
import base64
import gzip
import hashlib
import hmac
import shutil
import heapq
import json
import os
import re
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

BASE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(BASE, "cache")
os.makedirs(CACHE, exist_ok=True)
PYLIBS = os.environ.get("AEXH_PYLIBS", "")  # optional extra yt-dlp libs dir
IS_WIN = os.name == "nt"
CREATE_NO_WINDOW = 0x08000000
CREATE_NEW_PROCESS_GROUP = 0x00000200

STREAM_TTL = 25 * 60          # googlevideo URLs live ~6h; 25 min is safe
SEARCH_TTL = 10 * 60
SHELF_TTL = 30 * 60
PLAYLIST_TTL = 15 * 60
LYRICS_TTL = 60 * 60


# --------------------------------------------------------------------------
# Hidden subprocess helpers (auxiliary defence; caching is the real fix)
# --------------------------------------------------------------------------
def hidden_kwargs():
    """subprocess kwargs that never allocate a visible console on Windows."""
    if not IS_WIN:
        return {}
    si = subprocess.STARTUPINFO()
    si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
    si.wShowWindow = 0  # SW_HIDE
    return {"creationflags": CREATE_NO_WINDOW, "startupinfo": si}


def pythonw_exe():
    """pythonw.exe next to the current interpreter, if it exists."""
    exe = sys.executable or "python"
    if IS_WIN:
        cand = os.path.join(os.path.dirname(exe), "pythonw.exe")
        if os.path.isfile(cand):
            return cand
    return exe


# --------------------------------------------------------------------------
# Stats (evidence for spawn counts; exposed via /api/health)
# --------------------------------------------------------------------------
class Stats:
    def __init__(self):
        self._lock = threading.Lock()
        self._d = {}

    def inc(self, key, n=1):
        with self._lock:
            self._d[key] = self._d.get(key, 0) + n

    def snapshot(self):
        with self._lock:
            return dict(self._d)


STATS = Stats()


# --------------------------------------------------------------------------
# TTL cache with single-flight: concurrent callers for one key share a
# single computation; everyone else waits on that key's lock only.
# --------------------------------------------------------------------------
class FlightCache:
    def __init__(self, name):
        self.name = name
        self._values = {}   # key -> (expires_at, value)
        self._locks = {}    # key -> threading.Lock
        self._guard = threading.Lock()

    def _fresh(self, key):
        item = self._values.get(key)
        if item and item[0] > time.time():
            return item[1]
        return None

    def get(self, key, ttl, fn):
        """Return (value, was_cached). fn() runs at most once per key/TTL."""
        val = self._fresh(key)
        if val is not None:
            STATS.inc(f"{self.name}_cache_hits")
            return val, True
        with self._guard:
            lock = self._locks.setdefault(key, threading.Lock())
        with lock:
            val = self._fresh(key)          # double-check after waiting
            if val is not None:
                STATS.inc(f"{self.name}_cache_hits")
                return val, True
            STATS.inc(f"{self.name}_cache_misses")
            val = fn()                      # may raise: nothing is cached
            with self._guard:
                if len(self._values) > 512:  # prune expired entries
                    now = time.time()
                    self._values = {k: v for k, v in self._values.items()
                                    if v[0] > now}
                self._values[key] = (time.time() + ttl, val)
            return val, False

    def invalidate(self, key):
        with self._guard:
            self._values.pop(key, None)

    def size(self):
        now = time.time()
        with self._guard:
            return sum(1 for exp, _ in self._values.values() if exp > now)


SEARCH_CACHE = FlightCache("search")
STREAM_CACHE = FlightCache("stream")
SHELF_CACHE = FlightCache("shelf")
PLAYLIST_CACHE = FlightCache("playlist")
LYRICS_CACHE = FlightCache("lyrics")

# --------------------------------------------------------------------------
# Tunnel-hardened response writing.
# Measured 2026-12-25 through a tunnel with a mobile UA: large or slow
# responses are truncated mid-body (search JSON 16071/39644 bytes, JS
# 147136/310144, full-song stream 504 after 60s) and connections are
# occasionally dropped with no response at all.  That single failure mode
# presented as: phone blank page, no lyrics (truncated JSON), songs not
# playing to the end, accompaniment never succeeding (49 MB WAV tracks).
# Countermeasures: gzip everything compressible, write in small flushed
# chunks, close the connection per response so the tunnel flushes EOF,
# serve audio from local cache files with Range, and ship sing tracks as
# ~4 MB AAC instead of 49 MB WAV.
# --------------------------------------------------------------------------
_M4A_LOCKS = {}
_M4A_GUARD = threading.Lock()
_M4A_FAIL = {}  # m4a path -> retry-after ts (don't re-run ffmpeg per Range req)


def ensure_m4a(wav_path):
    """Transcode a finished WAV track to AAC .m4a once; return path or None."""
    if not wav_path or not os.path.isfile(wav_path):
        return None
    m4a = wav_path[:-4] + ".m4a" if wav_path.endswith(".wav") else wav_path + ".m4a"
    if os.path.isfile(m4a) and os.path.getsize(m4a) > 0:
        return m4a
    with _M4A_GUARD:
        lock = _M4A_LOCKS.setdefault(m4a, threading.Lock())
    with lock:
        if os.path.isfile(m4a) and os.path.getsize(m4a) > 0:
            return m4a
        if _M4A_FAIL.get(m4a, 0) > time.time():
            return None
        tmp = m4a + ".tmp.m4a"
        try:
            STATS.inc("ffmpeg_spawns")
            r = subprocess.run(
                ["ffmpeg", "-v", "error", "-y", "-i", wav_path,
                 "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", tmp],
                capture_output=True, stdin=subprocess.DEVNULL, timeout=300,
                **hidden_kwargs())
            if r.returncode == 0 and os.path.isfile(tmp) and os.path.getsize(tmp) > 0:
                os.replace(tmp, m4a)
                return m4a
        except Exception:
            pass
        try:
            os.remove(tmp)
        except Exception:
            pass
        _M4A_FAIL[m4a] = time.time() + 600
    return None


# --------------------------------------------------------------------------
# yt-dlp (the only external resolver; every call is counted + hidden)
# --------------------------------------------------------------------------
def ytdlp(*args, timeout=180):
    STATS.inc("ytdlp_calls")
    env = dict(os.environ)
    paths = []
    if os.path.isdir(PYLIBS):
        paths.append(PYLIBS)
    if env.get("PYTHONPATH"):
        paths.append(env["PYTHONPATH"])
    if paths:
        env["PYTHONPATH"] = os.pathsep.join(paths)
    env.setdefault("PYTHONIOENCODING", "utf-8")
    return subprocess.run(
        [pythonw_exe(), "-m", "yt_dlp", "--js-runtimes", "node",
         "--remote-components", "ejs:github", "--no-warnings", *args],
        capture_output=True, text=True, env=env, timeout=timeout,
        stdin=subprocess.DEVNULL, **hidden_kwargs())


def ytdlp_abortable(args, timeout=300, abort=None):
    """yt-dlp download that a higher-priority Sing job can preempt.
    subprocess.run could not be interrupted, so a preempted preload's
    download held the single separator for up to 300 s."""
    STATS.inc("ytdlp_calls")
    env = dict(os.environ)
    if os.path.isdir(PYLIBS):
        env["PYTHONPATH"] = PYLIBS + os.pathsep + env.get("PYTHONPATH", "")
    env.setdefault("PYTHONIOENCODING", "utf-8")
    proc = subprocess.Popen(
        [pythonw_exe(), "-m", "yt_dlp", "--js-runtimes", "node",
         "--remote-components", "ejs:github", "--no-warnings", *args],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        stdin=subprocess.DEVNULL, env=env, **hidden_kwargs())
    deadline = time.time() + timeout
    while True:
        rc = proc.poll()
        if rc is not None:
            return rc
        if abort and abort():
            try: proc.kill()
            except Exception: pass
            proc.wait(timeout=10)
            raise _Preempted()
        if time.time() > deadline:
            try: proc.kill()
            except Exception: pass
            proc.wait(timeout=10)
            return -1
        time.sleep(0.25)


def _ytdlp_json(*args, timeout=180):
    r = ytdlp(*args, timeout=timeout)
    if r.returncode != 0 or not r.stdout.strip():
        raise RuntimeError(f"yt-dlp failed: {(r.stderr or r.stdout)[-300:]}")
    return json.loads(r.stdout)


def norm_track(e):
    vid = e.get("id") or ""
    if len(vid) != 11:
        return None
    return {"id": vid, "title": e.get("title") or "",
            "artist": e.get("channel") or e.get("uploader") or "",
            "duration": e.get("duration"),
            "thumbnail": f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
            "source": "youtube", "type": "song"}


def norm_playlist(e, kind=None):
    pid = e.get("id") or ""
    url = e.get("url") or e.get("webpage_url") or ""
    if "list=" in url:
        pid = urllib.parse.parse_qs(
            urllib.parse.urlparse(url).query).get("list", [pid])[0]
    if not pid or len(pid) == 11:      # a plain video, not a playlist
        return None
    if kind is None:
        kind = "album" if pid.startswith(("OLAK", "RDCLAK")) else "playlist"
    thumb = e.get("thumbnail")
    if not thumb and e.get("thumbnails"):
        thumb = e["thumbnails"][-1].get("url")
    return {"id": pid, "title": e.get("title") or "",
            "artist": e.get("channel") or e.get("uploader") or "",
            "thumbnail": thumb,
            "count": e.get("playlist_count") or e.get("n_entries"),
            "source": "youtube", "type": kind}


# --------------------------------------------------------------------------
# Single-track filter: home/search must look like Aeri (clean singles),
# not Douyin compilation channels. Generic queries ("熱門歌曲") return
# hour-long 合輯/串燒/排行榜 videos from aggregator channels, so every
# song result is gated: 2-6 minutes, no compilation title/channel markers.
# --------------------------------------------------------------------------
_COMPILATION_RE = re.compile(
    r"合輯|合集|串燒|串烧|歌單|歌单|抖音|神曲|精選|精选|必聽|必听|排行榜|排行週榜|"
    r"排行周榜|單曲排行|单曲排行|熱歌|热歌|洗腦|洗脑|破億|破亿|刷屏|無廣告|无广告|"
    r"連播|连播|循環播放|循环播放|不間斷|不间断|小時|小时|歌单|抖音歌曲|"
    r"douyin|kkbox|playlist|compilation|nonstop|non-stop|megamix|"
    r"top\s*(?:\d+|chinese|hits|songs)|best\s+of|greatest\s+hits|"
    r"\d+\s*首|\d+\s*hours?|\d+\s*hrs?\b|one\s+hour|"
    r"流行歌曲|最新歌曲|熱門歌曲|热门歌曲|好聽的.*歌|好听的.*歌",
    re.IGNORECASE)
_AGGREGATOR_CHANNEL_RE = re.compile(
    r"音乐盒|音樂盒|melody\s*chinese|青春之[爱愛]|旋律盒|歌单|合集|抖音|"
    r"chinese\s*(?:songs|music)\s*(?:collection|playlist)|music\s*box",
    re.IGNORECASE)


def is_single_track(t):
    """True only for a clean single: 2-6 min, no compilation markers."""
    if not t:
        return False
    dur = t.get("duration")
    if not isinstance(dur, (int, float)) or not (120 <= dur <= 360):
        return False
    title = t.get("title") or ""
    artist = t.get("artist") or ""
    if _COMPILATION_RE.search(title) or _AGGREGATOR_CHANNEL_RE.search(artist):
        return False
    # Compilation titles list many songs/artists: long + many separators.
    if len(title) > 70 and title.count("、") + title.count(",") + title.count("，") >= 3:
        return False
    if title.count("【") >= 2 or title.count("|") + title.count("｜") >= 3:
        return False
    return True


# --------------------------------------------------------------------------
# YouTube Music (InnerTube WEB_REMIX) song search: same catalogue and
# ranking Aeri/Encore show. Plain ytsearch puts lyric videos / covers /
# KTV uploads first (擱淺 -> Stanirt lyric video before the official
# album track); the Music "songs" filter returns the official single
# first (擱淺 周杰倫 七里香 3:59). Fallback: yt-dlp ytsearch below.
# --------------------------------------------------------------------------
_YTM_SONGS_PARAMS = "EgWKAQIIAWoKEAoQAxAEEAkQBQ%3D%3D"

def _ytm_items(node, out):
    if isinstance(node, dict):
        it = node.get("musicResponsiveListItemRenderer")
        if it:
            out.append(it)
        for v in node.values():
            _ytm_items(v, out)
    elif isinstance(node, list):
        for v in node:
            _ytm_items(v, out)
    return out

def _parse_dur(text):
    m = re.fullmatch(r"(?:(\d+):)?(\d{1,2}):(\d{2})", (text or "").strip())
    if not m:
        return None
    return int(m.group(1) or 0) * 3600 + int(m.group(2)) * 60 + int(m.group(3))

def ytm_search(query, n=20):
    body = {"context": {"client": {
                "clientName": "WEB_REMIX",
                "clientVersion": "1.20241202.01.00",
                "hl": "zh-TW", "gl": "TW"}},
            "query": query, "params": _YTM_SONGS_PARAMS}
    req = urllib.request.Request(
        "https://music.youtube.com/youtubei/v1/search?prettyPrint=false",
        data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json",
                 "User-Agent": "Mozilla/5.0",
                 "Origin": "https://music.youtube.com",
                 "Referer": "https://music.youtube.com/"})
    with urllib.request.urlopen(req, timeout=25) as r:
        data = json.loads(r.read())
    out, seen = [], set()
    for it in _ytm_items(data, []):
        vid = (it.get("playlistItemData") or {}).get("videoId") or ""
        if len(vid) != 11 or vid in seen:
            continue
        cols = []
        for c in it.get("flexColumns", []):
            runs = (c.get("musicResponsiveListItemFlexColumnRenderer", {})
                    .get("text", {}).get("runs", []))
            cols.append("".join(x.get("text", "") for x in runs))
        if not cols or not cols[0]:
            continue
        title = cols[0].strip()
        artist, album, dur = "", "", None
        if len(cols) > 1:
            parts = [x.strip() for x in cols[1].split("•")]
            dur = _parse_dur(parts[-1]) if parts else None
            if dur is not None:
                parts = parts[:-1]
            if parts and parts[0] in ("歌曲", "Song"):
                parts = parts[1:]
            if parts:
                artist = parts[0]
            if len(parts) > 1:
                album = " • ".join(parts[1:])
        plays = ""
        if len(cols) > 2:
            plays = re.sub(r"^播放次數[:：]\s*", "", cols[2].strip())
        if _COMPILATION_RE.search(title):
            continue
        if dur is not None and not (75 <= dur <= 660):
            continue
        thumbs = (it.get("thumbnail", {}).get("musicThumbnailRenderer", {})
                  .get("thumbnail", {}).get("thumbnails", []))
        thumb = thumbs[-1].get("url") if thumbs else \
            f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg"
        thumb = re.sub(r"=w\d+-h\d+", "=w544-h544", thumb)
        seen.add(vid)
        out.append({"id": vid, "title": title, "artist": artist,
                    "album": album, "duration": dur, "plays": plays,
                    "thumbnail": thumb, "source": "ytmusic", "type": "song"})
        if len(out) >= n:
            break
    return out


def yt_search(query, n=12):
    """Song search (clean singles only), cached + single-flight.

    Fetches extra candidates because the single-track filter drops
    compilations/long videos that dominate generic queries.
    """
    def fetch():
        try:
            hits = ytm_search(query, n)
            if hits:
                return hits
        except Exception:
            pass
        fetch_n = min(50, max(n * 4, 24))
        v = _ytdlp_json("--flat-playlist", "-J", f"ytsearch{fetch_n}:{query}")
        out, seen = [], set()
        for e in v.get("entries", []):
            t = norm_track(e)
            if t and t["id"] not in seen and is_single_track(t):
                seen.add(t["id"])
                out.append(t)
                if len(out) >= n:
                    break
        return out
    val, _ = SEARCH_CACHE.get(("song-v4-ytmusic", query.strip().lower(), n),
                              SEARCH_TTL, fetch)
    return val


# YouTube search "playlist" type filter (sp=EgIQAw==).
_PLAYLIST_SP = "EgIQAw%3D%3D"


def yt_playlist_search(query, n=10, kind=None):
    """Album/playlist search via YouTube's playlist filter, cached."""
    def fetch():
        url = ("https://www.youtube.com/results?search_query="
               + urllib.parse.quote(query) + f"&sp={_PLAYLIST_SP}")
        v = _ytdlp_json("--flat-playlist", "--playlist-end", str(n), "-J", url)
        out, seen = [], set()
        for e in v.get("entries", []):
            p = norm_playlist(e, kind)
            if p and p["id"] not in seen:
                seen.add(p["id"])
                out.append(p)
        return out
    val, _ = PLAYLIST_CACHE.get(("plsearch", query.strip().lower(), n, kind),
                                PLAYLIST_TTL, fetch)
    return val


def yt_playlist_tracks(pid, limit=50):
    """Tracks of an album/playlist id, cached."""
    def fetch():
        v = _ytdlp_json("--flat-playlist", "--playlist-end", str(limit), "-J",
                        f"https://www.youtube.com/playlist?list={pid}")
        tracks = [t for t in (norm_track(e) for e in v.get("entries", [])) if t]
        return {"id": pid, "title": v.get("title") or "",
                "artist": v.get("channel") or v.get("uploader") or "",
                "thumbnail": (v.get("thumbnails") or [{}])[-1].get("url"),
                "count": len(tracks), "results": tracks,
                "shelves": [{"title": v.get("title") or "播放清單",
                             "type": "song", "items": tracks}]}
    val, _ = PLAYLIST_CACHE.get(("tracks", pid, limit), PLAYLIST_TTL, fetch)
    return val


def stream_url(vid):
    """Resolved googlevideo URL, cached 25 min, single-flight per vid.

    This is the black-window fix: Range requests during playback hit this
    cache and spawn nothing at all.
    """
    def fetch():
        r = ytdlp("-f", "140/bestaudio[ext=m4a]/bestaudio[acodec^=mp4a]/best[ext=mp4]/best", "-g",
                  f"https://www.youtube.com/watch?v={vid}")
        lines = [ln.strip() for ln in r.stdout.splitlines() if ln.strip()]
        if r.returncode != 0 or not lines or not lines[0].startswith("http"):
            raise RuntimeError(f"stream resolve failed: {r.stderr[-300:]}")
        STATS.inc("stream_resolves")
        return lines[0]
    val, _ = STREAM_CACHE.get(vid, STREAM_TTL, fetch)
    return val


def clean_title(t):
    m = re.search(r"[【《]([^】》]+)[】》]", t)
    if m:
        return m.group(1).split()[0]
    return re.split(r"[\[\(（|｜]", t)[0].replace("Official", "").replace("MV", "").strip(" -")


# --------------------------------------------------------------------------
# Shelves (home / explore / artist ...)
# --------------------------------------------------------------------------
# 照 Aeri/Encore 首頁同類 shelf（eyebrow + 大標題），桌面手機同一份
# /api/home 資料、同一 shelf 結構，只差排版。種子查詢用正規藝人
# official audio，不用「熱門歌曲」這種會撈到合輯頻道的泛查詢。
HOME_SHELVES = [
    ("QUICK PICKS", "快速挑選",
     ["周杰倫 official audio", "林俊傑 official audio",
      "陳奕迅 official audio", "蔡依林 official audio"]),
    ("HOLIDAY MAGIC \U0001F384", "Christmas Hits",
     ["Mariah Carey All I Want For Christmas Is You official",
      "Wham Last Christmas official",
      "Michael Buble Christmas official audio",
      "Ariana Grande Santa Tell Me official"]),
    ("", "Your fav decades, on repeat!",
     ["周杰倫 青花瓷 official", "五月天 倔強 official",
      "孫燕姿 遇見 official", "蔡依林 日不落 official"]),
    ("COZY UP", "Warming tunes",
     ["Norah Jones official audio", "Jack Johnson official audio",
      "周杰倫 晴天 official", "林俊傑 江南 official"]),
]
EXPLORE_SHELVES = [
    ("華語搖滾", ["五月天 official audio", "茄子蛋 official", "草東沒有派對 official"]),
    ("華語嘻哈", ["熱狗 MC HotDog official", "頑童 MJ116 official", "瘦子 E.SO official"]),
    ("經典老歌", ["鄧麗君 official audio", "張學友 official audio", "王菲 official audio"]),
    ("放鬆 Lo-fi", ["lofi hip hop official audio", "jazz piano official audio"]),
    ("日語流行", ["YOASOBI official", "米津玄師 official", "Official HIGE DANdism official"]),
    ("韓語流行", ["BTS official audio", "BLACKPINK official audio", "IU official audio"]),
]


def build_shelves(defs, n=12):
    """Shelf searches in parallel; a failing shelf is empty, not fatal.

    Each shelf merges several artist seed queries round-robin so Quick
    picks/shelves mix regular artists instead of one aggregator channel.
    Desktop and mobile consume this identical payload.
    """
    def one(defn):
        subtitle, title, queries = defn if len(defn) == 3 else ("", defn[0], defn[1])
        if isinstance(queries, str):
            queries = [queries]
        per = max(4, n // max(1, len(queries)) + 2)
        with ThreadPoolExecutor(max_workers=len(queries)) as ex:
            batches = list(ex.map(
                lambda q: _safe_search(q, per), queries))
        items, seen = [], set()
        for i in range(max((len(b) for b in batches), default=0)):
            for b in batches:
                if i < len(b) and b[i]["id"] not in seen:
                    seen.add(b[i]["id"])
                    items.append(b[i])
                    if len(items) >= n:
                        break
            if len(items) >= n:
                break
        return {"title": title, "subtitle": subtitle or None,
                "type": "song", "query": queries[0], "items": items}
    with ThreadPoolExecutor(max_workers=4) as ex:
        return list(ex.map(one, defs))


def shelf_payload(cache_key, defs):
    def fetch():
        shelves = build_shelves(defs)
        if not any(s["items"] for s in shelves):
            raise RuntimeError("all shelf searches failed")
        return {"shelves": shelves, "sections": shelves}
    val, _ = SHELF_CACHE.get(cache_key, SHELF_TTL, fetch)
    return val


def artist_section(songs):
    seen, items = set(), []
    for s in songs:
        name = (s.get("artist") or "").strip()
        if name and name.lower() not in seen:
            seen.add(name.lower())
            items.append({"name": name, "artist": name, "title": name,
                          "thumbnail": s.get("thumbnail"), "type": "artist"})
    return {"title": "藝人", "type": "artist", "items": items}


def dedupe_tracks(tracks):
    seen, out = set(), []
    for t in tracks:
        if t and t["id"] not in seen:
            seen.add(t["id"])
            out.append(t)
    return out


# --------------------------------------------------------------------------
# Sing: async de-duplicated job, one separation at a time
# --------------------------------------------------------------------------
SING_JOBS = {}                       # vid -> job dict
SING_LOCK = threading.RLock()  # RLock: start_sing returns sing_status() under lock; plain Lock deadlocked every poll (伴奏卡 0%)
SING_QUEUE = []                      # heap of (priority, seq, vid)
SING_SEQ = [0]
SING_RUNNING = {"vid": None, "priority": 99, "proc": None}
SING_WAKE = threading.Event()
# priority: 0 = currently playing (user may press Sing any moment),
#           1 = queue next (auto preload), 2 = background


SING_MODELS = ("kim_vocal_2",)  # Aeri DEFAULT_MODEL: Kim_Vocal_2 all-vocal removal
def sing_model(q=None):
    m = ((q or {}).get("model") or ["kim_vocal_2"])[0]
    return m if m in SING_MODELS else "kim_vocal_2"  # Aeri default

def sing_paths(vid, model="kim_vocal_2"):
    tag = "kim"  # Kim_Vocal_2 only; model arg is sanitized by sing_model()
    return {
        "src": os.path.join(CACHE, f"{vid}.m4a"),
        "acc": os.path.join(CACHE, f"{vid}-{tag}-accomp.wav"),
        "part": os.path.join(CACHE, f"{vid}-{tag}-accomp.wav.part.wav"),
        "orig": os.path.join(CACHE, f"{vid}-orig.wav"),
        "progress": os.path.join(CACHE, f"{vid}-{tag}-progress.json"),
        "evidence": os.path.join(CACHE, f"{vid}-{tag}-sing.json"),
    }


def sing_cached(vid, model="kim_vocal_2"):
    p = sing_paths(vid, model)
    return all(os.path.isfile(p[k]) and os.path.getsize(p[k]) > 0
               for k in ("acc", "orig"))


def _read_json(path):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return None


def sing_status(vid, model="kim_vocal_2"):
    """Merged view: cache files + progress file + in-memory job record."""
    p = sing_paths(vid, model)
    progress = _read_json(p["progress"]) or {}
    evidence = _read_json(p["evidence"])
    with SING_LOCK:
        job = dict(SING_JOBS.get((vid, model)) or {})
        # Watchdog: a job stuck with no progress (download hang / dead
        # separator) must not block the queue forever at 0% — kill it,
        # mark error, next press retries cleanly.
        if job.get("status") == "running" and not sing_cached(vid, model):
            stale = time.time() - max(job.get("stage_at") or 0,
                                      progress.get("updated_at") or 0,
                                      job.get("started_at") or 0)
            limit = 360 if job.get("stage") == "download" else 300
            proc = SING_RUNNING.get("proc") if SING_RUNNING.get("vid") == vid else None
            # Download stage runs in this process (proc is None): marking
            # it error here while the thread keeps going lets a retry queue
            # a second job writing the same files. Only watchdog-kill a
            # separator process; downloads have their own 300 s timeout.
            if (job.get("started_at") and stale > limit
                    and (proc is not None or job.get("stage") != "download")):
                if proc is not None:
                    try: proc.kill()
                    except Exception: pass
                SING_JOBS[(vid, model)].update(
                    status="error", stage="error",
                    error="伴奏準備逾時，已自動重置，請再按一次伴唱")
                job = dict(SING_JOBS[(vid, model)])
    if sing_cached(vid, model):
        status, ok = "done", True
    elif job.get("status") in ("queued", "running"):
        status, ok = job["status"], False
    elif job.get("status") == "error":
        status, ok = "error", False
    elif progress.get("status") == "error" and not os.path.isfile(p["part"]):
        status, ok = "error", False
    else:
        status, ok = "idle", False
    dl = _DL_PROGRESS.get(vid) or {}
    if status == "running" and job.get("stage") == "download" and dl.get("total"):
        progress = dict(progress)
        progress["percent"] = round(100.0 * min(dl.get("done",0), dl["total"]) / dl["total"], 1)
    done = progress.get("chunks_done") or 0
    total = progress.get("chunks_total") or 0
    percent = progress.get("percent")
    if percent is None:
        percent = round(100.0 * done / total, 1) if total else (100.0 if ok else 0.0)
    provider = (progress.get("provider")
                or (evidence or {}).get("provider")
                or job.get("provider"))
    ready = progress.get("ready_seconds") or 0
    duration = progress.get("duration") or (evidence or {}).get("seconds") or 0
    if ok and duration:
        ready = duration
    can_stream = bool(ok or (os.path.isfile(p["part"]) and ready > 0
                             and os.path.isfile(p["orig"])))
    return {
        "ok": ok, "id": vid, "model": model, "status": status, "cached": ok,
        "ready": bool(ok), "can_stream": can_stream,
        "ready_seconds": ready, "duration": duration,
        "stage": "done" if ok else (job.get("stage")
                                    or progress.get("stage") or status),
        "provider": provider,
        "progress": {"stage": progress.get("stage"),
                     "chunks_done": done, "chunks_total": total,
                     "percent": percent, "provider": provider,
                     "ready_seconds": ready, "duration": duration,
                     "updated_at": progress.get("updated_at")},
        "chunks_done": done, "chunks_total": total, "percent": percent,
        "evidence": evidence,
        "error": job.get("error") or progress.get("error"),
        "tracks": {"orig": f"/api/sing/{vid}/track?kind=orig",
                   "accomp": f"/api/sing/{vid}/track?kind=accomp"},
        "audio_url": f"/api/sing/{vid}/audio",
    }


def _set_job(vid, model="kim_vocal_2", **kw):
    with SING_LOCK:
        SING_JOBS.setdefault((vid, model), {}).update(kw)


_DL_LOCKS = {}
_DL_PROGRESS = {}
_DL_GUARD = threading.Lock()

def _dl_lock(vid):
    with _DL_GUARD:
        return _DL_LOCKS.setdefault(vid, threading.Lock())

def _download_source(vid, src, abort=None):
    """Single-flight per song, unique tmp. yt-dlp first (handles
    googlevideo throttling/segments best); direct fetch fallback.
    Parallel Range chunks corrupted files (Range ignored -> holes,
    moov missing), so no parallel writing."""
    def _valid(path):
        try:
            with open(path, "rb") as f:
                head = f.read(12)
            return len(head) == 12 and head[4:8] == b"ftyp"
        except Exception:
            return False
    if os.path.isfile(src) and os.path.getsize(src) > 0 and _valid(src):
        return
    with _dl_lock(vid):
        if os.path.isfile(src) and os.path.getsize(src) > 0 and _valid(src):
            return
        if os.path.isfile(src):
            try: os.remove(src)
            except Exception: pass
        tmp = f"{src}.{os.getpid()}.{threading.get_ident()}.tmp"
        ok = False
        def _direct_range():
            """Chunked Range download from the resolved googlevideo URL.

            Measured 2026-12-26: yt-dlp fragment download and a plain
            no-Range GET both 403 on uncached songs, so every uncached
            accompaniment died at download (error in ~11 s) while the
            Range proxy path played fine. Sequential 1 MiB Range chunks
            (same headers as the proxy) work; on 403/410/416 the cached
            URL is stale, so invalidate, re-resolve and resume at the
            exact byte already written. No parallel writing."""
            done, total, fails = 0, 0, 0
            with open(tmp, "wb") as f:
                while not total or done < total:
                    if abort and abort():
                        raise _Preempted()
                    end = done + 1048575
                    if total:
                        end = min(end, total - 1)
                    try:
                        url = stream_url(vid)
                        req = urllib.request.Request(url, headers={
                            "User-Agent": "Mozilla/5.0 (Linux; Android 14) "
                            "AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36",
                            "Accept": "audio/mp4,audio/*;q=0.9,*/*;q=0.5",
                            "Range": f"bytes={done}-{end}"})
                        with urllib.request.urlopen(req, timeout=60) as resp:
                            if resp.status not in (200, 206):
                                raise RuntimeError(f"upstream {resp.status}")
                            cr = resp.headers.get("Content-Range") or ""
                            m = re.match(r"bytes (\d+)-(\d+)/(\d+)", cr)
                            if m:
                                if int(m.group(1)) != done:
                                    raise RuntimeError("range mismatch")
                                total = int(m.group(3))
                            elif done:
                                raise RuntimeError("upstream ignored Range")
                            else:
                                total = int(resp.headers.get(
                                    "Content-Length") or 0)
                            data = resp.read()
                    except _Preempted:
                        raise
                    except Exception:
                        fails += 1
                        if fails > 6:
                            raise
                        STREAM_CACHE.invalidate(vid)
                        time.sleep(0.5 * fails)
                        continue
                    if not data:
                        fails += 1
                        if fails > 6:
                            raise RuntimeError("empty range chunk")
                        STREAM_CACHE.invalidate(vid)
                        continue
                    fails = 0
                    f.write(data)
                    done += len(data)
                    with _DL_GUARD:
                        _DL_PROGRESS[vid] = {"done": done, "total": total}
                    if not total:
                        break
            return done > 65536
        try:
            _DL_PROGRESS[vid] = {"done": 0, "total": 0}
            try:
                ok = _direct_range() and _valid(tmp)
            except _Preempted:
                raise
            except Exception:
                ok = False
            if not ok:
                try: os.remove(tmp)
                except Exception: pass
                rc = ytdlp_abortable(
                    ["--socket-timeout", "20", "--retries", "3",
                     "-f", "140/bestaudio[ext=m4a]/bestaudio[acodec^=mp4a]/best[ext=mp4]/best",
                     "-o", tmp, f"https://www.youtube.com/watch?v={vid}"],
                    timeout=300, abort=abort)
                ok = (rc == 0 and os.path.isfile(tmp)
                      and os.path.getsize(tmp) > 65536 and _valid(tmp))
            if not ok:
                raise RuntimeError("source download failed")
            os.replace(tmp, src)
        finally:
            _DL_PROGRESS.pop(vid, None)
            try:
                if os.path.isfile(tmp):
                    os.remove(tmp)
            except Exception:
                pass


_CACHE_FILLING = set()
_CACHE_FILL_LOCK = threading.Lock()


def _valid_m4a(path):
    try:
        if not (os.path.isfile(path) and os.path.getsize(path) > 65536):
            return False
        with open(path, "rb") as f:
            head = f.read(12)
        return len(head) == 12 and head[4:8] == b"ftyp"
    except Exception:
        return False


def prune_cache(max_bytes=4 * 1024 ** 3):
    """Keep the sing/stream cache bounded (oldest first). Never touches
    the running job, partial files, or anything modified in the last hour
    (a song being played/separated right now)."""
    try:
        entries = []
        total = 0
        for name in os.listdir(CACHE):
            fp = os.path.join(CACHE, name)
            if not os.path.isfile(fp) or ".part." in name or name.endswith(".tmp"):
                continue
            st = os.stat(fp)
            entries.append((st.st_mtime, st.st_size, name, fp))
            total += st.st_size
        if total <= max_bytes:
            return
        running = SING_RUNNING.get("vid") or ""
        cutoff = time.time() - 3600
        for mtime, size, name, fp in sorted(entries):
            if total <= max_bytes:
                break
            if mtime > cutoff or (running and name.startswith(running)):
                continue
            try:
                os.remove(fp)
                total -= size
            except Exception:
                pass
    except Exception:
        pass


def cache_source_async(vid):
    """Download the song file into cache in the background (once), so
    later plays/seeks are Range-served from disk instead of proxying a
    slow googlevideo connection through the tunnel."""
    src = os.path.join(CACHE, f"{vid}.m4a")
    if _valid_m4a(src):
        return
    with _CACHE_FILL_LOCK:
        if vid in _CACHE_FILLING:
            return
        _CACHE_FILLING.add(vid)

    def run():
        try:
            if not _valid_m4a(src):
                _download_source(vid, src)
        except Exception:
            pass
        finally:
            with _CACHE_FILL_LOCK:
                _CACHE_FILLING.discard(vid)
    threading.Thread(target=run, daemon=True).start()


class _Preempted(Exception):
    pass


def _run_sing_job(vid, priority, model="kim_vocal_2"):
    p = sing_paths(vid, model)
    try:
        _set_job(vid, model, status="running", stage="download",
                 started_at=time.time(), stage_at=time.time())
        with SING_LOCK:
            SING_RUNNING.update(vid=vid, model=model, priority=priority, proc=None)
        if not os.path.isfile(p["src"]):
            _download_source(vid, p["src"], abort=lambda: bool(
                (SING_JOBS.get((vid, model)) or {}).get("preempt")))
        with SING_LOCK:
            if (SING_JOBS.get((vid, model)) or {}).get("preempt"):
                raise _Preempted()
        _set_job(vid, model, stage="separate", stage_at=time.time())
        STATS.inc("sing_spawns")
        proc = subprocess.Popen(
            [pythonw_exe(), os.path.join(BASE, "sing.py"),
             p["src"], p["acc"], p["orig"], p["progress"], model],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
            stdin=subprocess.DEVNULL, **hidden_kwargs())
        with SING_LOCK:
            SING_RUNNING.update(vid=vid, model=model, priority=priority, proc=proc)
            preempt = SING_JOBS.get((vid, model), {}).get("preempt")
        if preempt:
            proc.kill()
        try:
            out, err = proc.communicate(timeout=1800)
        except subprocess.TimeoutExpired:
            proc.kill()
            out, err = proc.communicate()
            raise RuntimeError("sing timed out after 1800s")
        with SING_LOCK:
            preempted = bool(SING_JOBS.get((vid, model), {}).get("preempt"))
        if preempted:
            raise _Preempted()
        if proc.returncode != 0:
            raise RuntimeError((err or out)[-400:] or "sing.py failed")
        evidence = None
        for line in reversed(out.strip().splitlines()):
            try:
                evidence = json.loads(line)
                break
            except Exception:
                continue
        if evidence:
            with open(p["evidence"], "w", encoding="utf-8") as f:
                json.dump(evidence, f, ensure_ascii=False)
        if not sing_cached(vid, model):
            raise RuntimeError("sing finished but output files missing")
        # AAC tracks (~4 MB) instead of WAV (~49 MB): dual WAV streams
        # through the tunnel truncate/stall on the phone.
        ensure_m4a(p["acc"])
        ensure_m4a(p["orig"])
        prune_cache()
        _set_job(vid, model, status="done", stage="done",
                 provider=(evidence or {}).get("provider"), error=None)
    except _Preempted:
        # A higher-priority (currently playing) song took the separator;
        # requeue this preload behind it instead of failing it.
        # Drop preempted job: requeueing old preloads clogged the single
        # separator so only cached songs (擱淺) ever became ready.
        with SING_LOCK:
            SING_JOBS[(vid, model)].update(status="idle", stage="idle",
                                  preempt=False)
    except Exception as e:
        if "moov" in str(e) or "Invalid data" in str(e):
            try: os.remove(p["src"])
            except Exception: pass
        _set_job(vid, model, status="error", stage="error", error=str(e)[:400])
    finally:
        with SING_LOCK:
            if SING_RUNNING["vid"] == vid:
                SING_RUNNING.update(vid=None, priority=99, proc=None)


def _sing_worker():
    while True:
        item = None
        with SING_LOCK:
            while SING_QUEUE:
                pri, _, vid, model = heapq.heappop(SING_QUEUE)
                job = SING_JOBS.get((vid, model)) or {}
                if job.get("status") == "queued" and not sing_cached(vid, model):
                    item = (pri, vid, model)
                    break
        if item is None:
            SING_WAKE.wait(timeout=5)
            SING_WAKE.clear()
            continue
        _run_sing_job(item[1], item[0], item[2])


threading.Thread(target=_sing_worker, daemon=True).start()


def start_sing(vid, priority=0, model="kim_vocal_2"):
    """Queue separation unless cached/running. Lower priority number wins;
    a currently-playing song preempts a preload separation."""
    if sing_cached(vid, model):
        return sing_status(vid, model)
    with SING_LOCK:
        job = SING_JOBS.get((vid, model)) or {}
        if priority == 0:
            # Current song wins immediately: cancel every queued preload
            # and preempt any running job for another song, even if it
            # was also priority 0 (previous track). Otherwise the single
            # separator stays busy and only cached songs can sing.
            for (v2, m2), j2 in list(SING_JOBS.items()):
                if v2 != vid and j2.get("status") == "queued":
                    j2.update(status="idle", stage="idle", preempt=False)
            SING_QUEUE[:] = [x for x in SING_QUEUE if x[2] == vid]
            run_vid = SING_RUNNING["vid"]
            if run_vid and run_vid != vid:
                SING_JOBS.setdefault((run_vid, SING_RUNNING.get("model","kim_vocal_2")), {})["preempt"] = True
                try:
                    SING_RUNNING["proc"].kill()
                except Exception:
                    pass
        if job.get("status") in ("queued", "running"):
            if priority < job.get("priority", 99):
                job["priority"] = priority
                if job.get("status") == "queued":
                    SING_SEQ[0] += 1
                    heapq.heappush(SING_QUEUE, (priority, SING_SEQ[0], vid, model))
            return sing_status(vid, model)
        SING_JOBS[(vid, model)] = {"status": "queued", "stage": "queued",
                          "priority": priority, "preempt": False,
                          "started_at": time.time(), "error": None}
        SING_SEQ[0] += 1
        heapq.heappush(SING_QUEUE, (priority, SING_SEQ[0], vid, model))
    SING_WAKE.set()
    return sing_status(vid, model)


# --------------------------------------------------------------------------
# Listen-together WebSocket rooms (stdlib only; frontend connects /ws?room=)
# --------------------------------------------------------------------------
WS_ROOMS = {}
WS_LOCK = threading.Lock()
# Long-poll room sync: tunnels do not reliably forward WS upgrades,
# so the web UI syncs listen-together over plain HTTP long-polling.
ROOM_EVENTS = {}          # room -> [(seq, client, payload_str)]
ROOM_SEQ = {}
ROOM_COND = threading.Condition()


def _ws_send(conn, payload, opcode=0x1):
    data = payload if isinstance(payload, bytes) else payload.encode()
    head = bytes([0x80 | opcode])
    n = len(data)
    if n < 126:
        head += bytes([n])
    elif n < 65536:
        head += bytes([126]) + n.to_bytes(2, "big")
    else:
        head += bytes([127]) + n.to_bytes(8, "big")
    conn.sendall(head + data)


# --------------------------------------------------------------------------
# HTTP handler
# --------------------------------------------------------------------------
# --------------------------------------------------------------------------
# Admin deploy channel (replaces IDLE foreground operation).
# POST /api/admin/deploy  {files:[{path,sha256,content_b64}],restart:bool}
# POST /api/admin/restart {}
# GET  /api/admin/status
# Header X-AEXH-Token must match admin-token.txt beside server.py (created
# by install_channel.py, never served: _static only serves dist/).
# Whitelisted paths only, sha256 + py-compile gates, backup + atomic
# replace, restart delegated to supervisor via restart.flag so this
# process never kills itself mid-response. No shell, no arbitrary paths.
# --------------------------------------------------------------------------
ADMIN_ALLOWED = re.compile(
    r"^(server\.py|sing\.py|supervisor\.py|restart\.py|launch\.py|"
    r"dist/(index\.html|manifest\.json|manifest-v3\.json|icon\.svg|sw\.js|sw-v3\.js|aexh-logo-v3-192\.png|aexh-logo-v3-512\.png|aexh-logo-v3-maskable-512\.png|apple-touch-v3\.png|favicon-v3-32\.png|favicon-v3-16\.png|icon-192\.png|icon-512\.png|icon-maskable-512\.png|aexh-icon-192\.png|aexh-icon-512\.png|aexh-icon-maskable-512\.png|apple-touch-icon\.png|favicon-32\.png|favicon-16\.png)|dist/assets/[\w.-]+\.(js|css|svg|png|ico|woff2))$")
ADMIN_FAILS = {"n": 0, "until": 0.0}
STARTED_AT = time.time()


def _admin_token_ok(headers):
    if time.time() < ADMIN_FAILS["until"]:
        return False
    try:
        want = open(os.path.join(BASE, "admin-token.txt"),
                    encoding="utf-8").read().strip()
    except Exception:
        return False
    got = headers.get("X-AEXH-Token") or ""
    ok = bool(want) and len(want) >= 32 and hmac.compare_digest(got, want)
    if not ok:
        ADMIN_FAILS["n"] += 1
        if ADMIN_FAILS["n"] >= 5:      # brute-force brake
            ADMIN_FAILS["until"] = time.time() + 300
            ADMIN_FAILS["n"] = 0
    else:
        ADMIN_FAILS["n"] = 0
    return ok


def _build_hash():
    try:
        return hashlib.sha256(
            open(os.path.join(BASE, "server.py"), "rb").read()
        ).hexdigest()[:12]
    except Exception:
        return "unknown"


def _admin_apply(manifest):
    files = manifest.get("files") or []
    if not files or len(files) > 20:
        raise ValueError("files required (max 20)")
    total, staged = 0, []
    for item in files:
        rel = str(item.get("path") or "").replace("\\", "/")
        if not ADMIN_ALLOWED.match(rel):
            raise ValueError(f"path not allowed: {rel}")
        data = base64.b64decode(item["content_b64"], validate=True)
        total += len(data)
        if len(data) > 2_000_000 or total > 6_000_000:
            raise ValueError("deploy too large")
        if hashlib.sha256(data).hexdigest() != item.get("sha256"):
            raise ValueError(f"sha256 mismatch: {rel}")
        if rel.endswith(".py"):
            compile(data.decode("utf-8"), rel, "exec")
        staged.append((rel, data))
    stamp = time.strftime("%Y%m%d-%H%M%S")
    for rel, data in staged:
        dst = os.path.join(BASE, *rel.split("/"))
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        if os.path.isfile(dst):
            shutil.copy2(dst, f"{dst}.bak-{stamp}")
        tmp = dst + ".tmp-deploy"
        with open(tmp, "wb") as f:
            f.write(data)
        os.replace(tmp, dst)
    return [r for r, _ in staged]


def _request_restart():
    with open(os.path.join(BASE, "restart.flag"), "w") as f:
        f.write(str(time.time()))
    # Fallback if supervisor is not running: hidden restart.py after a
    # short delay so this response reaches the client first.
    def fallback():
        time.sleep(8)
        try:
            urllib.request.urlopen(
                "http://127.0.0.1:%s/api/health" % os.environ.get(
                    "PORT", "8324"), timeout=2)
            # Still healthy and flag still there => supervisor absent.
            if os.path.isfile(os.path.join(BASE, "restart.flag")):
                os.remove(os.path.join(BASE, "restart.flag"))
                subprocess.Popen(
                    [pythonw_exe(), os.path.join(BASE, "restart.py")],
                    stdin=subprocess.DEVNULL,
                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                    **hidden_kwargs())
        except Exception:
            pass
    threading.Thread(target=fallback, daemon=True).start()



PROFILE_DIR=os.path.join(BASE,"profiles")
def _profile_path(code):
    if not re.fullmatch(r"[A-Za-z0-9-]{8,64}",code or ""): return None
    return os.path.join(PROFILE_DIR,hashlib.sha256(code.encode()).hexdigest()+".json")
def profile_get(code):
    fp=_profile_path(code)
    if not fp or not os.path.isfile(fp): return None
    try: return json.load(open(fp,encoding="utf-8"))
    except Exception: return None
def profile_put(code,data):
    fp=_profile_path(code)
    if not fp: raise ValueError("bad sync code")
    os.makedirs(PROFILE_DIR,exist_ok=True)
    data=dict(data); data["updated_at"]=int(time.time())
    tmp=fp+".tmp"; json.dump(data,open(tmp,"w",encoding="utf-8"),ensure_ascii=False); os.replace(tmp,fp)
    return data

class H(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *a):
        pass

    # -- helpers -----------------------------------------------------------
    def _write(self, data):
        """Write in small flushed chunks: one huge write through the
        tunnel gets truncated; 16 KB flushed pieces survive."""
        view = memoryview(data)
        for i in range(0, len(view), 16384):
            self.wfile.write(view[i:i + 16384])
            self.wfile.flush()

    def _gzip_ok(self):
        return "gzip" in (self.headers.get("Accept-Encoding") or "")

    def send_json(self, obj, code=200):
        b = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Access-Control-Allow-Origin", "*")
        if len(b) > 1024 and self._gzip_ok():
            b = gzip.compress(b, 6)
            self.send_header("Content-Encoding", "gzip")
            self.send_header("Vary", "Accept-Encoding")
        self.send_header("Content-Length", str(len(b)))
        self.send_header("Connection", "close")
        self.close_connection = True
        self.end_headers()
        if self.command != "HEAD":
            self._write(b)

    def _serve_file(self, fp, content_type, head_only=False,
                    cache_control="no-store"):
        """Range-serve a local file (stream cache / sing track / asset)."""
        size = os.path.getsize(fp)
        start, end, status = 0, size - 1, 200
        rng = self.headers.get("Range") or ""
        m = re.fullmatch(r"bytes=(\d*)-(\d*)", rng.strip())
        if rng and m and (m.group(1) or m.group(2)):
            if m.group(1):
                start = int(m.group(1))
                end = int(m.group(2)) if m.group(2) else size - 1
            else:
                start = max(0, size - int(m.group(2)))
            end = min(end, size - 1)
            if start > end or start >= size:
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{size}")
                self.send_header("Content-Length", "0")
                self.send_header("Access-Control-Allow-Origin", "*")
                self.send_header("Connection", "close")
                self.close_connection = True
                self.end_headers()
                return
            status = 206
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Content-Disposition", "inline")
        self.send_header("Cache-Control", cache_control)
        self.send_header("Content-Length", str(end - start + 1))
        if status == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.send_header("Connection", "close")
        self.close_connection = True
        self.end_headers()
        if head_only:
            return
        remaining = end - start + 1
        with open(fp, "rb") as f:
            f.seek(start)
            while remaining > 0:
                chunk = f.read(min(65536, remaining))
                if not chunk:
                    break
                self._write(chunk)
                remaining -= len(chunk)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, HEAD, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "*")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_HEAD(self):
        self._handle(head_only=True)

    def do_GET(self):
        self._handle()

    def do_POST(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length > 10_000_000:
            return self.send_json({"error": "body too large"}, 413)
        self._body = self.rfile.read(length) if length else b""
        u = urllib.parse.urlparse(self.path)
        m = re.match(r"^/api/sing/([\w-]{11})$", u.path)
        try:
            if u.path in ("/api/admin/deploy", "/api/admin/restart"):
                if not _admin_token_ok(self.headers):
                    return self.send_json({"error": "unauthorized"}, 401)
                if u.path == "/api/admin/restart":
                    _request_restart()
                    return self.send_json({"ok": True, "restart": "queued",
                                           "build": _build_hash()})
                try:
                    manifest = json.loads(self._body or b"{}")
                    deployed = _admin_apply(manifest)
                except Exception as e:
                    return self.send_json({"error": str(e)[:300]}, 400)
                if manifest.get("restart", True):
                    _request_restart()
                return self.send_json({"ok": True, "deployed": deployed,
                                       "build": _build_hash(),
                                       "restart": bool(
                                           manifest.get("restart", True))})
            if u.path == "/api/profile":
                j=json.loads(self._body or b"{}")
                code=str(j.get("code") or "")
                if j.get("action")=="pull":
                    d=profile_get(code)
                    return self.send_json({"ok":bool(d),"data":d},200 if d else 404)
                if j.get("action")=="push":
                    if len(self._body)>2_000_000: return self.send_json({"error":"too large"},413)
                    d=profile_put(code,j.get("data") or {})
                    return self.send_json({"ok":True,"updated_at":d["updated_at"]})
                return self.send_json({"error":"bad action"},400)
            if u.path == "/api/room/send":
                return self._room_send()
            if m:
                q = urllib.parse.parse_qs(u.query)
                try:
                    pri = int((q.get("priority") or ["0"])[0])
                except ValueError:
                    pri = 0
                return self.send_json(start_sing(m.group(1), pri, sing_model(q)))
            return self.send_json({"error": "not found"}, 404)
        except Exception as e:
            return self._fail(e)

    def _fail(self, e, code=500):
        try:
            self.send_json({"error": str(e)[:400]}, code)
        except Exception:
            pass

    # -- listen-together long-poll (tunnel-safe) ----------------------------
    def _room_send(self):
        try:
            j = json.loads(self._body or b"{}")
        except Exception:
            return self.send_json({"error": "bad json"}, 400)
        room = str(j.get("room") or "default")[:64]
        client = str(j.get("client") or "")[:64]
        msg = j.get("msg")
        if not isinstance(msg, dict):
            return self.send_json({"error": "msg required"}, 400)
        with ROOM_COND:
            seq = ROOM_SEQ.get(room, 0) + 1
            ROOM_SEQ[room] = seq
            ev = ROOM_EVENTS.setdefault(room, [])
            ev.append((seq, client, json.dumps(msg, ensure_ascii=False)))
            del ev[:-50]
            ROOM_COND.notify_all()
        return self.send_json({"ok": True, "seq": seq})

    def _room_events(self, q):
        room = (q.get("room") or ["default"])[0][:64]
        client = (q.get("client") or [""])[0][:64]
        try:
            since = int((q.get("since") or ["0"])[0])
        except ValueError:
            since = 0
        deadline = time.time() + 25
        with ROOM_COND:
            while True:
                ev = [(s, p) for (s, c, p) in ROOM_EVENTS.get(room, [])
                      if s > since and c != client]
                cur = ROOM_SEQ.get(room, 0)
                if ev or since < 0 or time.time() >= deadline:
                    return self.send_json({
                        "seq": cur,
                        "events": [json.loads(p) for _, p in ev]})
                ROOM_COND.wait(timeout=max(0.1, deadline - time.time()))

    # -- listen-together websocket ------------------------------------------
    def _ws(self, q):
        key = self.headers.get("Sec-WebSocket-Key") or ""
        if not key:
            return self.send_json({"error": "websocket upgrade required"}, 400)
        room = (q.get("room") or ["default"])[0][:64] or "default"
        accept = base64.b64encode(hashlib.sha1(
            (key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode()
        ).digest()).decode()
        self.send_response(101, "Switching Protocols")
        self.send_header("Upgrade", "websocket")
        self.send_header("Connection", "Upgrade")
        self.send_header("Sec-WebSocket-Accept", accept)
        self.end_headers()
        self.close_connection = True
        conn = self.connection
        with WS_LOCK:
            WS_ROOMS.setdefault(room, set()).add(conn)
        try:
            buf = b""
            while True:
                while len(buf) < 2:
                    chunk = conn.recv(65536)
                    if not chunk:
                        return
                    buf += chunk
                b0, b1 = buf[0], buf[1]
                opcode = b0 & 0x0F
                masked = bool(b1 & 0x80)
                length = b1 & 0x7F
                pos = 2
                if length == 126:
                    while len(buf) < pos + 2:
                        buf += conn.recv(65536)
                    length = int.from_bytes(buf[pos:pos + 2], "big"); pos += 2
                elif length == 127:
                    while len(buf) < pos + 8:
                        buf += conn.recv(65536)
                    length = int.from_bytes(buf[pos:pos + 8], "big"); pos += 8
                mask = b""
                if masked:
                    while len(buf) < pos + 4:
                        buf += conn.recv(65536)
                    mask = buf[pos:pos + 4]; pos += 4
                while len(buf) < pos + length:
                    chunk = conn.recv(65536)
                    if not chunk:
                        return
                    buf += chunk
                payload = buf[pos:pos + length]
                buf = buf[pos + length:]
                if masked:
                    payload = bytes(c ^ mask[i % 4] for i, c in enumerate(payload))
                if opcode == 0x8:            # close
                    try:
                        _ws_send(conn, b"", opcode=0x8)
                    except Exception:
                        pass
                    return
                if opcode == 0x9:            # ping -> pong
                    _ws_send(conn, payload, opcode=0xA)
                    continue
                if opcode not in (0x1, 0x2):
                    continue
                with WS_LOCK:
                    peers = [c for c in WS_ROOMS.get(room, set()) if c is not conn]
                for peer in peers:
                    try:
                        _ws_send(peer, payload, opcode=opcode)
                    except Exception:
                        with WS_LOCK:
                            WS_ROOMS.get(room, set()).discard(peer)
        except Exception:
            pass
        finally:
            with WS_LOCK:
                WS_ROOMS.get(room, set()).discard(conn)

    # -- main GET routing ---------------------------------------------------
    def _handle(self, head_only=False):
        u = urllib.parse.urlparse(self.path)
        q = urllib.parse.parse_qs(u.query)
        try:
            if u.path == "/ws":
                return self._ws(q)
            if u.path == "/api/room/events":
                return self._room_events(q)
            if u.path == "/api/admin/status":
                if not _admin_token_ok(self.headers):
                    return self.send_json({"error": "unauthorized"}, 401)
                return self.send_json({
                    "ok": True, "build": _build_hash(), "pid": os.getpid(),
                    "started_at": STARTED_AT,
                    "supervisor_flag": os.path.isfile(
                        os.path.join(BASE, "restart.flag"))})
            if u.path == "/api/health":
                return self.send_json({
                    "ok": True, "service": "AEXH-laptop",
                    "build": _build_hash(), "pid": os.getpid(),
                    "stats": STATS.snapshot(),
                    "caches": {"stream": STREAM_CACHE.size(),
                               "search": SEARCH_CACHE.size(),
                               "shelf": SHELF_CACHE.size(),
                               "playlist": PLAYLIST_CACHE.size()},
                    "sing_jobs": {f"{v}:{md}": j.get("status")
                                  for (v, md), j in SING_JOBS.items()}})
            if u.path == "/api/search":
                return self._search(q)
            if u.path == "/api/home":
                return self.send_json(shelf_payload("home", HOME_SHELVES))
            if u.path == "/api/explore":
                return self.send_json(shelf_payload("explore", EXPLORE_SHELVES))
            if u.path == "/api/radio":
                return self._radio(q)
            if u.path == "/api/artist":
                return self._artist(q)
            if u.path in ("/api/album", "/api/playlist"):
                return self._album_playlist_search(u.path, q)
            m = re.match(r"^/api/(?:album|playlist)/([\w-]{10,64})$", u.path)
            if m:
                return self.send_json(yt_playlist_tracks(m.group(1)))
            m = re.match(r"^/api/stream/([\w-]{11})$", u.path)
            if m:
                return self._stream(m.group(1), head_only)
            if u.path == "/api/lyrics":
                return self._lyrics(q)
            m = re.match(r"^/api/sing/([\w-]{11})$", u.path)
            if m:
                vid = m.group(1)
                model = sing_model(q)
                # Poll only. Auto-starting here meant a preempted preload's
                # next poll re-queued itself at priority 0 and stole the
                # separator from the playing song (queue thrash/stranding).
                return self.send_json(sing_status(vid, model))
            m = re.match(r"^/api/sing/([\w-]{11})/track$", u.path)
            if m:
                return self._track(m.group(1), q, head_only)
            m = re.match(r"^/api/sing/([\w-]{11})/audio$", u.path)
            if m:
                return self._legacy_audio(m.group(1), q)
            m = re.match(r"^/api/sing/([\w-]{11})/mix$", u.path)
            if m:
                return self._mix(m.group(1), q, head_only)
            if u.path.startswith("/api/"):
                return self.send_json({"error": "not found"}, 404)
            return self._static(u.path, head_only)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as e:
            self._fail(e)

    # -- endpoints -----------------------------------------------------------
    def _search(self, q):
        query = (q.get("q") or [""])[0].strip()
        if not query:
            return self.send_json({"error": "missing q"}, 400)
        typ = (q.get("type") or ["all"])[0].lower()
        songs, albums, playlists = [], [], []

        def safe(fn):
            try:
                return fn()
            except Exception:
                return []
        jobs = {}
        with ThreadPoolExecutor(max_workers=3) as ex:
            if typ in ("all", "song", "artist"):
                jobs["songs"] = ex.submit(safe, lambda: yt_search(query, 20))
            if typ in ("all", "album"):
                jobs["albums"] = ex.submit(
                    safe, lambda: yt_playlist_search(f"{query} 專輯", 10, "album"))
            if typ in ("all", "playlist"):
                jobs["playlists"] = ex.submit(
                    safe, lambda: yt_playlist_search(f"{query} 播放清單", 10,
                                                     "playlist"))
            songs = jobs["songs"].result() if "songs" in jobs else []
            albums = jobs["albums"].result() if "albums" in jobs else []
            playlists = jobs["playlists"].result() if "playlists" in jobs else []
        sections = []
        if songs:
            sections.append({"title": "歌曲", "type": "song", "items": songs})
        if albums:
            sections.append({"title": "專輯", "type": "album", "items": albums})
        if playlists:
            sections.append({"title": "播放清單", "type": "playlist",
                             "items": playlists})
        if songs and typ in ("all", "artist"):
            sec = artist_section(songs)
            if sec["items"]:
                sections.append(sec)
        return self.send_json({"query": query, "results": songs,
                               "albums": albums, "playlists": playlists,
                               "sections": sections, "shelves": sections})

    def _radio(self, q):
        vid = (q.get("id") or [""])[0].strip()
        query = (q.get("q") or [""])[0].strip()
        if vid:
            if not re.fullmatch(r"[\w-]{11}", vid):
                return self.send_json({"error": "bad id"}, 400)

            def fetch_mix():
                v = _ytdlp_json(
                    "--flat-playlist", "--playlist-end", "25", "-J",
                    f"https://www.youtube.com/watch?v={vid}&list=RD{vid}")
                tracks = dedupe_tracks(
                    [norm_track(e) for e in v.get("entries", [])])
                return [t for t in tracks if t["id"] != vid
                        and not _COMPILATION_RE.search(t.get("title") or "")
                        and (not t.get("duration")
                             or 60 <= t["duration"] <= 720)]
            try:
                results, _ = PLAYLIST_CACHE.get(("radio", vid),
                                                PLAYLIST_TTL, fetch_mix)
            except Exception:
                results = []
            if not results:      # mix unavailable: fall back to text radio
                query = query or vid
            else:
                return self.send_json({
                    "id": vid, "results": results,
                    "shelves": [{"title": "電台", "type": "song",
                                 "items": results}]})
        if not query:
            return self.send_json({"error": "missing q or id"}, 400)
        with ThreadPoolExecutor(max_workers=2) as ex:
            a = ex.submit(lambda: _safe_search(query, 15))
            b = ex.submit(lambda: _safe_search(f"{query} 類似歌曲", 15))
            results = dedupe_tracks(a.result() + b.result())[:25]
        return self.send_json({"query": query, "results": results,
                               "shelves": [{"title": "電台", "type": "song",
                                            "items": results}]})

    def _artist(self, q):
        name = (q.get("name") or q.get("q") or [""])[0].strip()
        if not name:
            return self.send_json({"error": "missing name"}, 400)
        with ThreadPoolExecutor(max_workers=3) as ex:
            top_f = ex.submit(lambda: _safe_search(name, 20))
            alb_f = ex.submit(lambda: _safe_pl_search(f"{name} 專輯", 10, "album"))
            pl_f = ex.submit(lambda: _safe_pl_search(f"{name} 精選", 10, "playlist"))
            top, albums, playlists = top_f.result(), alb_f.result(), pl_f.result()
        shelves = [{"title": "熱門歌曲", "type": "song", "items": top}]
        if albums:
            shelves.append({"title": "專輯", "type": "album", "items": albums})
        if playlists:
            shelves.append({"title": "精選歌單", "type": "playlist",
                            "items": playlists})
        return self.send_json({"name": name, "artist": name, "results": top,
                               "albums": albums, "playlists": playlists,
                               "shelves": shelves, "sections": shelves})

    def _album_playlist_search(self, path, q):
        kind = "album" if path == "/api/album" else "playlist"
        query = (q.get("q") or [""])[0].strip()
        if not query:
            name = (q.get("name") or [""])[0].strip()
            artist = (q.get("artist") or [""])[0].strip()
            query = f"{artist} {name}".strip()
        if not query:
            return self.send_json({"error": "missing q"}, 400)
        suffix = "專輯" if kind == "album" else "播放清單"
        search_q = query if suffix in query else f"{query} {suffix}"
        results = _safe_pl_search(search_q, 15, kind)
        title = "專輯" if kind == "album" else "播放清單"
        return self.send_json({"query": query, "results": results,
                               "shelves": [{"title": title, "type": kind,
                                            "items": results}]})

    def _stream(self, vid, head_only=False):
        """Audio for <audio>: local cache file when present, else proxy
        googlevideo with resume-until-complete, filling the cache in the
        background either way.

        Measured through a tunnel: a plain proxy of a full song gets
        truncated or 504s (~60 s), which the phone hears as the song
        stopping mid-way.  Serving Range slices from a local file is
        fast and resumable; the proxy path now also re-resolves and
        Range-resumes from the exact byte already sent instead of
        silently ending the body short of Content-Length.
        """
        STATS.inc("stream_requests")
        cache_fp = os.path.join(CACHE, f"{vid}.m4a")
        if _valid_m4a(cache_fp):
            return self._serve_file(cache_fp, "audio/mp4", head_only)
        cache_source_async(vid)
        # iPhone Safari 對 proxy 串流（慢首字節/截斷）會卡在載入重試：
        # 未快取時先等背景下載完成（與伴唱共用 single-flight，不重複下載），
        # 完成就從磁碟 Range 供應；逾時才退回 proxy。
        _deadline = time.time() + 12
        while time.time() < _deadline:
            if _valid_m4a(cache_fp):
                return self._serve_file(cache_fp, "audio/mp4", head_only)
            with _CACHE_FILL_LOCK:
                filling = vid in _CACHE_FILLING
            if not filling:
                break
            time.sleep(0.25)
        range_hdr = self.headers.get("Range") or ""
        m = re.fullmatch(r"bytes=(\d*)-(\d*)", range_hdr.strip())
        req_start = int(m.group(1)) if m and m.group(1) else 0
        req_end = int(m.group(2)) if m and m.group(2) else None
        sent = 0
        total = None          # full file size, from Content-Range
        headers_sent = False
        last_err = None
        for attempt in range(6):
            if total is not None and req_start + sent >= total:
                break
            if req_end is not None and req_start + sent > req_end:
                break
            try:
                url = stream_url(vid)      # cached: spawns nothing on hit
            except Exception as e:
                last_err = e
                STREAM_CACHE.invalidate(vid)
                continue
            start = req_start + sent
            rng = f"bytes={start}-" + (str(req_end) if req_end is not None else "")
            req = urllib.request.Request(url, headers={
                "User-Agent": "Mozilla/5.0 (Linux; Android 14) "
                              "AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36",
                "Accept": "audio/mp4,audio/*;q=0.9,*/*;q=0.5",
                "Range": rng,
            })
            try:
                resp = urllib.request.urlopen(req, timeout=60)
            except urllib.error.HTTPError as e:
                last_err = e
                if e.code in (403, 404, 410, 416):
                    STREAM_CACHE.invalidate(vid)   # stale URL: re-resolve
                    if e.code == 416 and headers_sent:
                        break
                    continue
                break
            except Exception as e:                 # upstream hiccup: resume
                last_err = e
                STREAM_CACHE.invalidate(vid)
                time.sleep(0.4)
                continue
            with resp:
                if resp.status not in (200, 206):
                    last_err = RuntimeError(f"upstream {resp.status}")
                    STREAM_CACHE.invalidate(vid)
                    continue
                cr = resp.headers.get("Content-Range") or ""
                crm = re.match(r"bytes (\d+)-(\d+)/(\d+)", cr)
                if crm:
                    total = int(crm.group(3))
                    up_start = int(crm.group(1))
                    if up_start != start:
                        last_err = RuntimeError("upstream range mismatch")
                        break
                elif resp.status == 200 and start > 0:
                    last_err = RuntimeError("upstream ignored Range")
                    break
                if not headers_sent:
                    end = req_end if req_end is not None else (
                        total - 1 if total else None)
                    if total and end is not None:
                        end = min(end, total - 1)
                    status = 206 if (range_hdr and total) else 200
                    self.send_response(status)
                    # itag 140 is AAC in MP4; upstream sometimes labels it
                    # video/mp4 or octet-stream, which mobile <audio> rejects.
                    self.send_header("Content-Type", "audio/mp4")
                    self.send_header("Accept-Ranges", "bytes")
                    self.send_header("Access-Control-Allow-Origin", "*")
                    self.send_header("Content-Disposition", "inline")
                    self.send_header("Cache-Control", "no-store")
                    if end is not None:
                        self.send_header("Content-Length",
                                         str(end - req_start + 1))
                        if status == 206:
                            self.send_header(
                                "Content-Range",
                                f"bytes {req_start}-{end}/{total}")
                    else:
                        self.send_header("Connection", "close")
                        self.close_connection = True
                    self.end_headers()
                    headers_sent = True
                    if head_only:
                        return
                try:
                    while True:
                        chunk = resp.read(65536)
                        if not chunk:
                            break
                        if req_end is not None:
                            chunk = chunk[:req_end - (req_start + sent) + 1]
                            if not chunk:
                                break
                        self._write(chunk)
                        sent += len(chunk)
                except (BrokenPipeError, ConnectionResetError):
                    return        # client seeked/closed; normal for <audio>
                except Exception as e:
                    last_err = e  # upstream dropped: loop resumes by Range
                    STREAM_CACHE.invalidate(vid)
            # loop: if body still short of promised length, resume
            if total is None:
                break
        if not headers_sent:
            try:
                self.send_json({"error": f"stream failed: {last_err}"[:200]}, 502)
            except Exception:
                pass

    def _lyrics(self, q):
        raw_title = (q.get("title") or [""])[0]
        raw_artist = (q.get("artist") or [""])[0]
        title = clean_title(raw_title)
        artist = clean_title(raw_artist)
        # Channel names / MV titles pollute LRCLIB matching: strip the
        # artist out of the title, drop feat. tails and label suffixes.
        for name in (artist, raw_artist):
            if name and title.lower().startswith(name.lower()):
                title = title[len(name):].strip(" -–—|｜")
        title = re.split(r"\s+(?:feat\.?|ft\.?|with)\s+", title,
                         flags=re.I)[0].strip()
        artist_first = re.split(r"[\s,，、/&]+", artist)[0] if artist else ""
        try:
            want_dur = float((q.get("duration") or [0])[0])
        except (TypeError, ValueError):
            want_dur = 0

        def fetch():
            # Multi-source matching: query every plausible (title, artist)
            # variant (incl. latin artist name, e.g. 周杰倫 Jay Chou ->
            # Jay Chou, whose LRCLIB records carry the synced lyrics),
            # then score ALL candidates together. Picking the first
            # attempt that returns anything is how a translated,
            # wrong-duration record (擱淺 dur 236 with "^The sky...")
            # beat the clean album record (dur 238.12).
            noise = r"(歌詞|歌词|繁體中文|繁体中文|簡體|简体|官方|official|mv|lyrics?|audio|video|完整版|高音質|高音质)"
            base = re.sub(noise, " ", raw_title, flags=re.I)
            base = re.sub(r"[\[\(（【《][^\]\)）】》]*[\]\)）】》]", " ", base)
            base = re.sub(r"\s+", " ", base).strip(" -–—|｜")
            parts = [x for x in re.split(r"\s*[-–—|｜]\s*|\s+", base) if x]
            latin_artist = " ".join(re.findall(r"[A-Za-z][A-Za-z.'-]*",
                                               raw_artist or "")).strip()
            artist_vars = []
            for a in (artist, artist_first, latin_artist, raw_artist):
                a = (a or "").strip()
                if a and a not in artist_vars:
                    artist_vars.append(a)
            title_vars = []
            for t in (title, parts[-1] if parts else "", base,
                      " ".join(parts[1:]) if len(parts) > 1 else ""):
                t = re.sub(noise, "", t or "", flags=re.I).strip(" -–—|｜")
                if t and t not in title_vars:
                    title_vars.append(t)
            attempts = []
            for t in title_vars[:3]:
                for a in artist_vars[:3]:
                    if (t, a) not in attempts:
                        attempts.append((t, a))
            if title_vars:
                attempts.append((title_vars[0], ""))
            def _lrclib(pair):
                t, a = pair
                params = {"track_name": t}
                if a:
                    params["artist_name"] = a
                url = "https://lrclib.net/api/search?" + \
                    urllib.parse.urlencode(params)
                for attempt in (0, 1):
                    try:
                        req = urllib.request.Request(
                            url, headers={"User-Agent": "AEXH self-use"})
                        return json.loads(
                            urllib.request.urlopen(req, timeout=10).read()) or []
                    except Exception:
                        if attempt == 1:
                            return []
                        time.sleep(0.4)
                return []
            cands, seen_ids = [], set()
            with ThreadPoolExecutor(max_workers=4) as ex:
                for data in ex.map(_lrclib, attempts[:8]):
                    for x in data or []:
                        if x.get("id") not in seen_ids:
                            seen_ids.add(x.get("id"))
                            cands.append(x)
            def score(x):
                sc = 0.0
                synced = x.get("syncedLyrics") or ""
                if synced:
                    sc -= 1000
                    if "^" in synced:      # translation-polluted record
                        sc += 60
                    # zhuyin solfege lines (晴天 ㄖㄨㄟ ㄙㄡ...) = polluted
                    sc += min(80, 25 * len(re.findall(r"[\u3105-\u312f]", synced)) // 4)
                    # simplified-only chars: prefer a traditional record
                    sc += min(40, 2 * len(re.findall(r"[这为么国来时过还进远运达选边连里个们说读谁课间问开关闭]", synced)))
                if want_dur and x.get("duration"):
                    sc += abs(x["duration"] - want_dur) * 4
                elif want_dur:
                    sc += 40
                xt = (x.get("trackName") or "").lower()
                if title_vars and xt == title_vars[0].lower():
                    sc -= 30
                elif title_vars and title_vars[0].lower() in xt:
                    sc -= 10
                xa = (x.get("artistName") or "").lower()
                if any(a.lower() == xa for a in artist_vars):
                    sc -= 30
                elif any(a.lower() in xa or xa in a.lower()
                         for a in artist_vars if a):
                    sc -= 10
                return sc
            if not cands:
                return {"synced": None, "plain": None,
                        "error": "lyrics not found"}
            best = min(cands, key=score)
            synced = best.get("syncedLyrics")
            if synced:
                # Clean: drop "^translation" tails and word-sync tags.
                lines = []
                for ln in synced.splitlines():
                    ln = ln.split("^")[0]
                    ln = re.sub(r"<\d+:\d+(?:\.\d+)?>", "", ln).rstrip()
                    if re.match(r"^\[(ti|ar|al|by|offset|length|re|ve):", ln, re.I):
                        continue  # LRC metadata, not a lyric line
                    body = re.sub(r"^\[[^\]]*\]", "", ln).strip()
                    if re.match(r"^(詞|曲|作詞|作曲|編曲|製作|制作|演唱|歌手|專輯|专辑|作詞者|作曲者)\s*[:：]", body):
                        continue  # credits line, not a lyric line
                    _tm = re.match(r"^\[(\d+):(\d+(?:\.\d+)?)\]", ln)
                    if title_vars and body.startswith(title_vars[0]) and " - " in body and _tm and int(_tm.group(1)) * 60 + float(_tm.group(2)) <= 10:
                        continue  # "晴天 - 周傑倫" title credit line
                    if body and len(re.findall(r"[\u3105-\u312f]", body)) >= max(2, len(body) // 3):
                        continue  # zhuyin solfege, not a lyric line
                    if ln.strip():
                        lines.append(ln)
                synced = "\n".join(lines)
                # Offset calibration: small duration drift (trim/speed)
                # scales timestamps proportionally; large gaps (MV vs
                # album) are a different edit, scaling would lie.
                rec_dur = best.get("duration") or 0
                if want_dur and rec_dur and 3 < abs(want_dur - rec_dur) \
                        and 0.92 <= want_dur / rec_dur <= 1.08:
                    ratio = want_dur / rec_dur
                    def _scale(m):
                        t = (int(m.group(1)) * 60 + float(m.group(2))) * ratio
                        return "[%02d:%05.2f]" % (int(t // 60), t % 60)
                    synced = re.sub(r"\[(\d+):(\d+(?:\.\d+)?)\]",
                                    _scale, synced)
            plain = best.get("plainLyrics")
            if plain:
                plain = "\n".join(
                    ln for ln in plain.splitlines()
                    if not re.match(r"^\[(ti|ar|al|by|offset|length|re|ve):", ln, re.I)
                    and not re.match(r"^(詞|曲|作詞|作曲|編曲|製作|制作|演唱|歌手|專輯|专辑)\s*[:：]", ln.strip()))
            return {"synced": synced, "plain": plain,
                    "track": best.get("trackName"),
                    "artist": best.get("artistName"),
                    "album": best.get("albumName"),
                    "lyrics_duration": best.get("duration")}
        try:
            cache_key = (raw_title.lower(), raw_artist.lower(),
                         int(want_dur // 5) if want_dur else 0)
            val, _ = LYRICS_CACHE.get(cache_key, LYRICS_TTL, fetch)
            if not val.get("synced") and not val.get("plain"):
                LYRICS_CACHE.invalidate(cache_key)
        except Exception as e:
            # Upstream failure is not cached and must not 500 the player.
            return self.send_json({"synced": None, "plain": None,
                                   "error": f"lyrics upstream: {e}"[:200]})
        return self.send_json(val)

    def _track(self, vid, q, head_only=False):
        """Dual-track source for frontend real-time mixing, with Range.

        The accomp track may still be separating: sing.py writes a growing
        .part.wav whose header already carries the final size, so we serve
        Range requests against the final size and hold the connection,
        streaming bytes as they are finalized (progressive accompaniment).
        """
        kind = (q.get("kind") or [""])[0].lower()
        if kind not in ("orig", "accomp"):
            return self.send_json({"error": "kind must be orig|accomp"}, 400)
        model = sing_model(q)
        p = sing_paths(vid, model)
        fp = p["orig"] if kind == "orig" else p["acc"]
        # Finished tracks ship as AAC (~4 MB), not WAV (~49 MB): dual WAV
        # through the tunnel truncates/stalls on the phone.  Lazy-transcode
        # caches made before this change.
        if os.path.isfile(fp):
            m4a = ensure_m4a(fp)
            if m4a:
                return self._serve_file(m4a, "audio/mp4", head_only)
        growing = False
        if kind == "accomp" and not os.path.isfile(fp) \
                and os.path.isfile(p["part"]):
            fp = p["part"]
            growing = True
        if not os.path.isfile(fp):
            return self.send_json({"error": "not prepared"}, 404)
        # Final size: from the WAV header when growing (file is shorter).
        size = os.path.getsize(fp)
        if growing:
            try:
                with open(fp, "rb") as hf:
                    head = hf.read(44)
                if len(head) == 44 and head[36:40] == b"data":
                    size = 44 + int.from_bytes(head[40:44], "little")
            except Exception:
                pass
        start, end, status = 0, size - 1, 200
        rng = self.headers.get("Range") or ""
        m = re.fullmatch(r"bytes=(\d*)-(\d*)", rng.strip())
        if rng and m and (m.group(1) or m.group(2)):
            if m.group(1):
                start = int(m.group(1))
                end = int(m.group(2)) if m.group(2) else size - 1
            else:
                start = max(0, size - int(m.group(2)))
            end = min(end, size - 1)
            if start > end or start >= size:
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{size}")
                self.send_header("Content-Length", "0")
                self.send_header("Access-Control-Allow-Origin", "*")
                self.end_headers()
                return
            status = 206
        self.send_response(status)
        self.send_header("Content-Type", "audio/wav")
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Content-Length", str(end - start + 1))
        if status == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.send_header("Connection", "close")
        self.close_connection = True
        self.end_headers()
        if head_only:
            return
        remaining = end - start + 1
        pos = start
        stall_deadline = time.time() + 180
        f = open(fp, "rb")
        try:
            while remaining > 0:
                f.seek(pos)
                chunk = f.read(min(262144, remaining))
                if chunk:
                    self._write(chunk)
                    pos += len(chunk)
                    remaining -= len(chunk)
                    stall_deadline = time.time() + 180
                    continue
                # EOF for now: if separation finished, the partial file was
                # renamed to the final name (same inode on POSIX; on Windows
                # reopen the final file).  If the job died, stop.
                if not growing:
                    break
                if os.path.isfile(p["acc"]):
                    f.close()
                    f = open(p["acc"], "rb")
                    growing = False
                    continue
                job = SING_JOBS.get((vid, model)) or {}
                # idle = preempted/dropped: holding this Range open for
                # 180 s just desyncs the dual tracks. Only a queued or
                # running job will ever append more bytes.
                if job.get("status") not in ("queued", "running") \
                        or time.time() > stall_deadline:
                    break
                time.sleep(0.15)
        finally:
            f.close()

    def _mix(self, vid, q, head_only=False):
        """Pre-mixed single track for iOS/iPad.

        iOS Safari (incl. iPad) ignores HTMLMediaElement.volume, so the
        dual-element client mix can never balance orig vs accomp there:
        both play at full volume, drift apart, and every watchdog/seek
        correction is audible as stutter.  Bake vocal level into one AAC
        file (cached per 5% step) and Range-serve it like any stream;
        one element, one clock, no drift, no dual-buffer competition.
        """
        model = sing_model(q)
        p = sing_paths(vid, model)
        if not (os.path.isfile(p["acc"]) and os.path.isfile(p["orig"])):
            return self.send_json({"error": "not prepared"}, 404)
        try:
            v = int(round(float((q.get("vocal") or ["30"])[0]) / 5.0)) * 5
        except ValueError:
            v = 30
        v = max(0, min(100, v))
        mix = p["acc"][:-4] + f"-mix{v}.m4a"
        if not (os.path.isfile(mix) and os.path.getsize(mix) > 0):
            with _M4A_GUARD:
                lock = _M4A_LOCKS.setdefault(mix, threading.Lock())
            with lock:
                if not (os.path.isfile(mix) and os.path.getsize(mix) > 0):
                    f = v / 100.0
                    filt = (f"[1:a][0:a]amerge=inputs=2,"
                            f"pan=stereo|c0={f:.3f}*c2+{1-f:.3f}*c0"
                            f"|c1={f:.3f}*c3+{1-f:.3f}*c1[x]")
                    tmp = mix + ".tmp.m4a"
                    STATS.inc("ffmpeg_spawns")
                    try:
                        r = subprocess.run(
                            ["ffmpeg", "-v", "error", "-y",
                             "-i", p["orig"], "-i", p["acc"],
                             "-filter_complex", filt, "-map", "[x]",
                             "-c:a", "aac", "-b:a", "160k",
                             "-movflags", "+faststart", tmp],
                            capture_output=True, stdin=subprocess.DEVNULL,
                            timeout=300, **hidden_kwargs())
                        if r.returncode == 0 and os.path.isfile(tmp) \
                                and os.path.getsize(tmp) > 0:
                            os.replace(tmp, mix)
                    except Exception:
                        pass
                    try:
                        os.remove(tmp)
                    except Exception:
                        pass
        if not (os.path.isfile(mix) and os.path.getsize(mix) > 0):
            return self.send_json({"error": "mix failed"}, 500)
        return self._serve_file(mix, "audio/mp4", head_only)

    def _legacy_audio(self, vid, q):
        p = sing_paths(vid, sing_model(q))
        if not (os.path.isfile(p["acc"]) and os.path.isfile(p["orig"])):
            return self.send_json({"error": "not prepared"}, 404)
        try:
            v = min(100.0, max(0.0, float((q.get("vocal") or ["0"])[0]))) / 100
        except ValueError:
            v = 0.0
        a = 1 - v
        filt = (f"[1:a][0:a]amerge=inputs=2,"
                f"pan=stereo|c0={v:.3f}*c0+{a:.3f}*c2|c1={v:.3f}*c1+{a:.3f}*c3[x]")
        STATS.inc("ffmpeg_spawns")
        proc = subprocess.Popen(
            ["ffmpeg", "-v", "error", "-i", p["orig"], "-i", p["acc"],
             "-filter_complex", filt, "-map", "[x]", "-c:a", "libmp3lame",
             "-b:a", "192k", "-f", "mp3", "-"],
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            stdin=subprocess.DEVNULL, **hidden_kwargs())
        try:
            self.send_response(200)
            self.send_header("Content-Type", "audio/mpeg")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Connection", "close")   # streamed, no length
            self.close_connection = True
            self.end_headers()
            while True:
                chunk = proc.stdout.read(65536)
                if not chunk:
                    break
                self.wfile.write(chunk)
        except (BrokenPipeError, ConnectionResetError):
            proc.kill()
        finally:
            try:
                proc.wait(timeout=10)
            except Exception:
                proc.kill()

    def _static(self, path, head_only=False):
        rel = urllib.parse.unquote(path).lstrip("/") or "index.html"
        dist = os.path.join(BASE, "dist")
        fp = os.path.normpath(os.path.join(dist, rel))
        if not fp.startswith(os.path.normpath(dist) + os.sep):
            fp = os.path.join(dist, "index.html")      # traversal guard
            rel = "index.html"
        mime_fp = fp
        if not os.path.isfile(fp) and os.path.isfile(fp + ".txt"):
            fp = fp + ".txt"    # .js written as .js.txt; MIME from mime_fp
        if not os.path.isfile(fp):
            # A missing asset must be a real 404.  Falling back to
            # index.html with 200 made module scripts fail MIME checks
            # (blank phone page) while every status check said "200 OK".
            if rel.startswith("assets/") or "." in os.path.basename(rel):
                return self.send_json({"error": "not found"}, 404)
            fp = os.path.join(dist, "index.html")
            mime_fp = fp
        with open(fp, "rb") as f:
            data = f.read()
        ct = {".html": "text/html; charset=utf-8",
              ".js": "text/javascript; charset=utf-8",
              ".css": "text/css; charset=utf-8",
              ".json": "application/json", ".svg": "image/svg+xml",
              ".png": "image/png", ".ico": "image/x-icon",
              ".woff2": "font/woff2", ".map": "application/json",
              ".txt": "text/plain; charset=utf-8"}.get(
                  os.path.splitext(mime_fp)[1].lower(),
                  "application/octet-stream")
        self.send_response(200)
        self.send_header("Content-Type", ct)
        # gzip: JS 310 KB -> ~95 KB, CSS 52 KB -> ~10 KB.  Uncompressed
        # assets were being truncated by the tunnel (blank phone page).
        if len(data) > 1024 and self._gzip_ok() and \
                ct.split(";")[0] in ("text/html", "text/javascript",
                                     "text/css", "application/json",
                                     "image/svg+xml", "text/plain"):
            data = gzip.compress(data, 6)
            self.send_header("Content-Encoding", "gzip")
            self.send_header("Vary", "Accept-Encoding")
        self.send_header("Content-Length", str(len(data)))
        _base = os.path.basename(rel)
        self.send_header("Cache-Control",
                         "no-cache, must-revalidate"
                         if fp.endswith(".html") or _base.startswith(
                             ("manifest", "sw", "icon", "aexh-", "apple-",
                              "favicon"))
                         else "public, max-age=86400")
        self.send_header("Connection", "close")
        self.close_connection = True
        self.end_headers()
        if not head_only:
            self._write(data)



def _safe_search(query, n):
    try:
        return yt_search(query, n)
    except Exception:
        return []


def _safe_pl_search(query, n, kind):
    try:
        return yt_playlist_search(query, n, kind)
    except Exception:
        return []


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8324"))
    ThreadingHTTPServer.daemon_threads = True
    ThreadingHTTPServer.allow_reuse_address = True
    print(f"aeri-web laptop on {port}", flush=True)
    try:
        with open(os.path.join(BASE, "server.pid"), "w") as f:
            f.write(str(os.getpid()))
    except Exception:
        pass
    ThreadingHTTPServer(("0.0.0.0", port), H).serve_forever()
