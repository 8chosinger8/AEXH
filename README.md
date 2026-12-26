# AEXH

[繁體中文](README.md) | [English](README.en.md)

![贊助 Sponsorship](https://img.shields.io/badge/%E8%B4%8A%E5%8A%A9_Sponsorship-%E6%94%B6%E6%AC%BE%E5%B0%9A%E6%9C%AA%E9%96%8B%E9%80%9A_Not_yet_open-orange)

**線上試用（暫時網址）：https://u6h49v-ip-122-254-47-8.tunnelmole.net**

> 這是暫時的 tunnel 網址，之後會變、可能失效。固定網址確定後會更新在這裡。想穩定使用，請照下方「自己架設」跑在自己的電腦上——伴奏分離用你自己的 CPU / GPU，不消耗作者的電腦。

## 截圖

| 手機 | 平板 | 電腦 |
| --- | --- | --- |
| ![手機版面](docs/screenshots/phone.svg) | ![平板版面](docs/screenshots/tablet.svg) | ![電腦版面](docs/screenshots/desktop.svg) |

| 逐字歌詞（拼音） | 伴唱 Sing 卡（人聲 − / +，5% 一格） |
| --- | --- |
| ![逐字歌詞](docs/screenshots/lyrics.svg) | ![伴唱 Sing 卡](docs/screenshots/sing.svg) |

| 設定 | 主題 | 一起聽 |
| --- | --- | --- |
| ![設定](docs/screenshots/settings.svg) | ![主題](docs/screenshots/themes.svg) | ![一起聽](docs/screenshots/together.svg) |

## 語言（全球通用，23 種）

介面支援 23 種語言，預設跟隨系統 / 瀏覽器語言，也可在設定裡切換：English、Español、Deutsch、日本語、Français、Português (Brasil)、Português (Portugal)、Русский、Italiano、Nederlands、Polski、Română、Українська、Türkçe、العربية、עברית、हिन्दी、Bahasa Indonesia、Tiếng Việt、ไทย、한국어、简体中文、繁體中文。

AEXH 是可以在手機、平板與電腦瀏覽器使用的音樂播放器，支援逐字歌詞與伴唱（人聲調整）：播放時自動準備伴奏，人聲比例可用拉桿或 − / + 按鈕（5% 一格）調整，調整不中斷、不重來。iPhone / iPad 用伺服器預混單軌，Android / 電腦用雙軌即時混音。

自己架設在自己的電腦上跑，伴奏分離就用你自己的 CPU / GPU，不消耗任何人的伺服器。

## 來源與授權

本站基於 Aeri 與 Encore 改作 web 版。原作者與原始專案：

- Aeri by grapedjuice — https://github.com/grapedjuice/ytm-rs
- Encore by exa1t — https://github.com/exa1t/encore

感謝原作者。AEXH 的修改部分（web 前端、Python 伺服器、伴唱串流與預混）同樣依 GNU GPL-3.0 提供，授權全文見 [LICENSE](LICENSE)。

其他元件：

- Better Lyrics API：LRCLIB、QQ、酷狗和 Better Lyrics TTML
- 主題改編自 Better Lyrics 主題商店；每張卡都有標原作者
- 背景：Kawarp，MIT © Better Lyrics
- 字型和圖示：Inter、DM Sans、Google Sans Flex、Figtree、Instrument Sans (SIL OFL 1.1) • Lucide (ISC)
- 人聲分離模型 Kim_Vocal_2（UVR / MDX-Net）：模型檔不隨原始碼散布，請自行下載（見下方），其授權請自行確認

## 自己架設

需求：

- Python 3.11+
- Node.js 18+（建置前端）
- ffmpeg（在 PATH 中）
- 選配：支援 DirectML / CUDA 的 GPU（沒有也能跑 CPU，伴奏分離較慢）

步驟：

```bash
# 1. 建置前端
cd web-ui
npm install
npm run build          # 產出 web-ui/dist

# 2. 把前端放到伺服器旁邊
cp -r dist ../server/dist     # Windows: xcopy /E /I dist ..\server\dist

# 3. 安裝 Python 相依
cd ../server
pip install -r requirements.txt
# GPU 加速（Windows DirectML）：pip install onnxruntime-directml
# 或 NVIDIA CUDA：pip install onnxruntime-gpu

# 4. 下載人聲分離模型到 server/models/Kim_Vocal_2.onnx
#    https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/Kim_Vocal_2.onnx
mkdir -p models   # Windows: mkdir models

# 5. 啟動（預設 http://localhost:8324）
python server.py
```

同一個 Wi-Fi 下，手機 / 平板瀏覽器開 `http://<你的電腦IP>:8324` 就能用；也可以加到主畫面當 PWA。埠號可用環境變數 `PORT` 改。

注意：

- 伴奏分離在你的電腦上跑，每首歌第一次約需數十秒（視 GPU 而定），之後走快取（`server/cache/`，可隨時刪）。
- 不要把伺服器直接暴露到公開網路：沒有登入驗證，任何連得到的人都能用你的電腦分離伴奏。要遠端用請走自己的 VPN / 通道。
- 本專案與 YouTube / YouTube Music 無隸屬關係；串流解析使用 yt-dlp，請自行確認你的使用方式符合當地法規與服務條款。

## 已知問題（誠實列）

- 伴奏加載百分比顯示不準（電腦版較準、手機平板較不準）；伴奏本身可用，百分比之後分裝置修。
- 逐字歌詞時間為估算（無 word timing 資料來源）。
- 社群主題安裝只套 accent / bg / shape，非完整 shader；清單為快照非即時。
- 智慧隨機、佇列拖曳、gapless 未完整。

## ☕ 贊助 Sponsorship

![贊助一杯咖啡 Buy me a coffee](https://img.shields.io/badge/%E8%B4%8A%E5%8A%A9%E4%B8%80%E6%9D%AF%E5%92%96%E5%95%A1_Buy_me_a_coffee-%E6%94%B6%E6%AC%BE%E5%B0%9A%E6%9C%AA%E9%96%8B%E9%80%9A_Not_yet_open-orange)

贊助為自願支持 AEXH 的開發與維護；與原作者 Aeri、Encore 無隸屬關係，也不是付給原作者。收款通道尚未開通，開通後會在這裡與網站「設定＞關於」標明收款對象。自己架設完全免費，不贊助也能用全部功能。
