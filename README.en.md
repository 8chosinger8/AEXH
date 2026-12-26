# AEXH

[繁體中文](README.md) | [English](README.en.md)

![Sponsorship](https://img.shields.io/badge/Sponsorship-Not_yet_open-orange)

**Try it online (temporary URL): https://u6h49v-ip-122-254-47-8.tunnelmole.net**

> This is a temporary tunnel URL. It will change and may stop working. A stable URL will be posted here once available. For reliable use, self-host it on your own computer (see below) — vocal separation then runs on your own CPU / GPU and does not consume the author's computer.

AEXH is a music player that runs in phone, tablet and desktop browsers, with word-by-word lyrics and Sing (vocal adjustment): accompaniment is prepared automatically while playing, and the vocal level can be adjusted with a slider or − / + buttons (5% steps) without interrupting or restarting playback. iPhone / iPad use a server-side premixed single track; Android / desktop use real-time dual-track mixing.

## Screenshots

| Phone | Tablet | Desktop |
| --- | --- | --- |
| ![Phone layout](docs/screenshots/phone.svg) | ![Tablet layout](docs/screenshots/tablet.svg) | ![Desktop layout](docs/screenshots/desktop.svg) |

| Word-by-word lyrics (pinyin) | Sing card (vocal − / +, 5% steps) |
| --- | --- |
| ![Word-by-word lyrics](docs/screenshots/lyrics.svg) | ![Sing card](docs/screenshots/sing.svg) |

| Settings | Themes | Listen together |
| --- | --- | --- |
| ![Settings](docs/screenshots/settings.svg) | ![Themes](docs/screenshots/themes.svg) | ![Listen together](docs/screenshots/together.svg) |

## Languages (23, worldwide)

The UI supports 23 languages, follows your system / browser language by default, and can be switched in Settings: English, Español, Deutsch, 日本語, Français, Português (Brasil), Português (Portugal), Русский, Italiano, Nederlands, Polski, Română, Українська, Türkçe, العربية, עברית, हिन्दी, Bahasa Indonesia, Tiếng Việt, ไทย, 한국어, 简体中文, 繁體中文.

## Origin and license

This site is a web adaptation of Aeri and Encore. Original authors and projects:

- Aeri by grapedjuice — https://github.com/grapedjuice/ytm-rs
- Encore by exa1t — https://github.com/exa1t/encore

Thanks to the original authors. AEXH's changes (web frontend, Python server, Sing streaming and premixing) are provided under GNU GPL-3.0; see [LICENSE](LICENSE).

Other components:

- Better Lyrics API: LRCLIB, QQ, Kugou and Better Lyrics TTML
- Themes adapted from the Better Lyrics theme store; each card credits its author
- Background: Kawarp, MIT © Better Lyrics
- Fonts and icons: Inter, DM Sans, Google Sans Flex, Figtree, Instrument Sans (SIL OFL 1.1) • Lucide (ISC)
- Vocal separation model Kim_Vocal_2 (UVR / MDX-Net): the model file is not distributed with the source; download it yourself (see below) and check its license yourself

## Self-hosting

Requirements:

- Python 3.11+
- Node.js 18+ (to build the frontend)
- ffmpeg (on PATH)
- Optional: a DirectML / CUDA capable GPU (CPU works too, separation is slower)

```bash
# 1. Build the frontend
cd web-ui
npm install
npm run build          # outputs web-ui/dist

# 2. Put the frontend next to the server
cp -r dist ../server/dist     # Windows: xcopy /E /I dist ..\server\dist

# 3. Install Python dependencies
cd ../server
pip install -r requirements.txt
# GPU acceleration (Windows DirectML): pip install onnxruntime-directml
# or NVIDIA CUDA: pip install onnxruntime-gpu

# 4. Download the vocal separation model to server/models/Kim_Vocal_2.onnx
#    https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/Kim_Vocal_2.onnx
mkdir -p models   # Windows: mkdir models

# 5. Start (default http://localhost:8324)
python server.py
```

On the same Wi-Fi, open `http://<your-computer-IP>:8324` in a phone / tablet browser; you can also add it to the home screen as a PWA. Change the port with the `PORT` environment variable.

Notes:

- Vocal separation runs on your computer; the first play of each song takes tens of seconds (depending on GPU), then it uses the cache (`server/cache/`, safe to delete).
- Do not expose the server directly to the public internet: there is no login, so anyone who can reach it can use your computer for separation. Use your own VPN / tunnel for remote access.
- This project is not affiliated with YouTube / YouTube Music; stream resolving uses yt-dlp. Make sure your use complies with local laws and the service terms.

## Known issues (honest list)

- Accompaniment loading percentage is inaccurate (more accurate on desktop, less on phone / tablet); accompaniment itself works, the percentage will be fixed per device later.
- Word-by-word lyric timing is estimated (no word timing data source).
- Community theme installs only apply accent / bg / shape, not the full shader; the list is a snapshot, not live.
- Smart shuffle, queue dragging and gapless are incomplete.

## ☕ Sponsorship

![Buy me a coffee](https://img.shields.io/badge/Buy_me_a_coffee-Not_yet_open-orange)

Sponsorship is voluntary support for AEXH's development and maintenance; it is not affiliated with the original authors Aeri and Encore, and is not paid to them. **No payment channel is open yet.** Once one opens, the payee will be stated here and in the site's Settings > About. Self-hosting is completely free; all features work without sponsoring.
