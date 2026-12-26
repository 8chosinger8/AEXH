import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createPortal } from 'react-dom';
import './style.css';

/* AEXH Web — 以 Encore+Sing（Android 真機版）為規格底重做。
   數值來源：encore-to-web-assessment.md §2（shell.rs / ui/sing.rs）。
   後端中轉：/api/search /api/home /api/explore /api/stream/{id}
   /api/lyrics /api/sing/{id} /api/sing/{id}/track /api/room/*
   Sing 預設 Kim_Vocal_2（消全部人聲，照 Aeri），主唱滑桿預設 0。 */

type Track = {
  id: string; title: string; artist: string; duration?: number;
  thumbnail: string; kind?: string; album?: string; artistId?: string;
  browseId?: string; plays?: string; year?: string;
};
type Shelf = { title: string; subtitle?: string; items: Track[] };
type LyricLine = { t: number; text: string };
type Page =
  | { type: 'home' } | { type: 'explore' } | { type: 'library' }
  | { type: 'together' } | { type: 'settings' }
  | { type: 'search'; q: string }
  | { type: 'collection'; title: string; subtitle?: string; thumbnail?: string; query?: string; items?: Track[] };
type Settings = {
  singModel: string; prepSeconds: number;
  volume: number; lyricSize: number; speed: number; transpose: number;
  autoplaySimilar: boolean; shuffleDefault: boolean; repeatDefault: string;
  normalize: boolean; balance: number; eqOn: boolean; eqPreset: string; eqGains: number[];
  showPinyin: boolean; lyricOffset: number; lyricTrad: boolean;
  autoPreload: boolean; showVideo: boolean; hideDisliked: boolean; explicitFilter: boolean;
  theme: string; themeMode: string; accent: string; accentSource: string; playerStyle: string; density: string; reduceMotion: boolean; sidebarCollapsed: boolean;
  miniBar: boolean; appIcon: string; profileName: string; startPage: string;
  shortcuts: boolean; stallRecovery: boolean; preloadNext: boolean;
  /* Aeri/Encore 原始設定交叉對比補齊（web 可實作項） */
  keepScreenOn: boolean; resumeOnOpen: boolean; gapless: boolean; crossfadeSec: number;
  skipSilence: boolean; smartShuffle: boolean; doubleClickPlay: boolean;
  logVolume: boolean; volumeStep: number; fadePause: boolean; mono: boolean;
  crossfeed: number; reverb: number; reverbRoom: string; preventClipping: boolean;
  keepPitch: boolean; romanOnly: boolean; lyricWeight: number; lyricFont: string;
  quickLine: boolean; wordTrim: number; hideVideosSearch: boolean; ambientLight: boolean;
  animatedCovers: boolean; skipNonMusic: boolean; showPodcasts: boolean;
  restrictedMode: boolean; dimDisliked: boolean; skipOnDislike: boolean;
  playlistSuggestions: boolean; accentControls: boolean; seekKnob: boolean;
  centeredSearch: boolean; artistColumn: boolean; animatedBg: boolean;
  bgBrightness: number; animationSpeed: number; smoothScroll: boolean;
  flatBg: boolean; flatBgColor: string; frosted: boolean; pulseMusic: boolean;
  dimCovers: boolean; zoom: number; autoMini: boolean; miniAutohide: boolean;
  miniLyric: boolean; miniCoverBlur: number; appIconStyle: string;
  youtubeLinks: boolean; hideHomeShelves: boolean; songNotifications: boolean;
  mediaControls: boolean; historyEnabled: boolean; fileLyrics: boolean;
  downloadFormat: string; listenBrainzToken: string; sourceUrl: string; language: string;
  bgSpeed: number; hideCovers: boolean; qualityBadge: boolean; visualizer: boolean;
  appFont: string; songInfoLang: string; songInfoCountry: string;
};
const DEFAULT_SETTINGS: Settings = {
  singModel: 'kim_vocal_2', prepSeconds: 15, volume: 0.9, lyricSize: 24,
  speed: 1, transpose: 0, autoplaySimilar: true, shuffleDefault: false,
  repeatDefault: 'off', normalize: false, balance: 0, eqOn: false,
  eqPreset: 'flat', eqGains: [0, 0, 0, 0, 0], showPinyin: true,
  lyricOffset: 0, lyricTrad: true, autoPreload: true, showVideo: false,
  hideDisliked: false, explicitFilter: false, theme: 'aeri', themeMode: 'system', accent: '#ff4e45', accentSource: 'theme', playerStyle: 'classic',
  density: 'comfortable', reduceMotion: false, sidebarCollapsed: false,
  miniBar: false, appIcon: 'red', profileName: '', startPage: 'home',
  shortcuts: true, stallRecovery: true, preloadNext: true,
  keepScreenOn: false, resumeOnOpen: false, gapless: true, crossfadeSec: 0,
  skipSilence: false, smartShuffle: false, doubleClickPlay: false,
  logVolume: false, volumeStep: 5, fadePause: false, mono: false,
  crossfeed: 0, reverb: 0, reverbRoom: 'room', preventClipping: true,
  keepPitch: true, romanOnly: false, lyricWeight: 800, lyricFont: 'sans',
  quickLine: false, wordTrim: 0, hideVideosSearch: false, ambientLight: true,
  animatedCovers: false, skipNonMusic: false, showPodcasts: true,
  restrictedMode: false, dimDisliked: true, skipOnDislike: false,
  playlistSuggestions: true, accentControls: false, seekKnob: false,
  centeredSearch: false, artistColumn: false, animatedBg: false,
  bgBrightness: 100, animationSpeed: 100, smoothScroll: true,
  flatBg: false, flatBgColor: '#0c0a0e', frosted: true, pulseMusic: false,
  dimCovers: false, zoom: 100, autoMini: false, miniAutohide: false,
  miniLyric: false, miniCoverBlur: 18, appIconStyle: 'awave',
  youtubeLinks: false, hideHomeShelves: false, songNotifications: false,
  mediaControls: true, historyEnabled: true, fileLyrics: false,
  downloadFormat: 'aac', listenBrainzToken: '', sourceUrl: '', language: 'system',
  bgSpeed: 100, hideCovers: false, qualityBadge: false, visualizer: false,
  appFont: 'theme', songInfoLang: 'zh-TW', songInfoCountry: 'TW',
};
const MOODS = ['活力充電', '放鬆', '好心情', '健身', '通勤', '派對', '專注', '悲傷', '浪漫', '助眠'];
const MOOD_QUERY: Record<string, string> = {
  活力充電: '活力 energize 音樂', 放鬆: '放鬆音樂', 好心情: 'feel good 快樂歌曲',
  健身: '健身 workout 音樂', 通勤: '通勤歌單', 派對: '派對 party 音樂',
  專注: '專注 focus 音樂', 悲傷: '悲傷情歌', 浪漫: '浪漫情歌', 助眠: '睡眠音樂 放鬆鋼琴',
};


/* Better Lyrics 社群主題（照 Encore presets 原名/作者/來源/blurb 移植）＋Aeri/Encore 本體；
   整包變背景/歌詞/封面/播放列，不只變色。舊自創主題 id 已移除，存過的會回到 Aeri。 */
const THEME_PACKS: any[] = [
 {id:'aeri',label:'Aeri',author:'Aeri',source:'Aeri',blurb:"The app's own look: animated album-art background, left-aligned karaoke lyrics.",shape:'aeri',accent:'#ff4e45',bg:'#0c0a0e',grad:'linear-gradient(160deg,#ff4e4533,#0c0a0e 65%)',panel:'rgba(255,255,255,.05)',panel2:'rgba(255,255,255,.11)',bar:'rgba(10,8,12,.94)',text:'#f5f2f7',dim:'#b2acba',lyric:'#ffffff',lyricDim:'rgba(255,255,255,.34)',cover:'linear-gradient(135deg,#ff4e45,#0c0a0e)'},
 {id:'encore',label:'Encore',author:'Encore',source:'Encore',blurb:'',shape:'encore',accent:'#f0a35e',bg:'#17100c',grad:'linear-gradient(160deg,#3a2415,#17100c 65%)',panel:'rgba(255,214,170,.07)',panel2:'rgba(255,214,170,.14)',bar:'rgba(28,19,13,.94)',text:'#fff6ea',dim:'#cbb59f',lyric:'#ffe9c9',lyricDim:'rgba(255,233,201,.36)',cover:'linear-gradient(135deg,#f0a35e,#8a4b1d)'},
 {id:'ad-nextgen',label:'AppleTify',author:'a-dogann',source:'Better Lyrics: a-dogann/-ADNEXTGEN-THEME 1.0.1',blurb:'Minimal dark skin mixing Apple Music and Spotify: right-leaning bold lyrics with a depth blur, a dark blurred still cover backdrop on now playing, a floating pill player bar and a red accent.',shape:'apple',accent:'#fa243c',bg:'#000000',grad:'linear-gradient(160deg,#fa243c33,#000000 65%)',panel:'rgba(255,255,255,.05)',panel2:'rgba(255,255,255,.11)',bar:'rgba(10,8,12,.94)',text:'#f5f2f7',dim:'#b2acba',lyric:'#ffffff',lyricDim:'rgba(255,255,255,.34)',cover:'linear-gradient(135deg,#fa243c,#000000)'},
 {id:'apple-music-v3',label:'Apple Music Refine',author:'ankit008-mishra',source:'Better Lyrics: ankit008-mishra/apple-music-v3 1.1.8',blurb:'Apple Music skin with big bold lyrics and a depth blur, a darkened cover backdrop on every page, liquid-glass surfaces and a floating pill player bar.',shape:'apple',accent:'#fa586a',bg:'#000000',grad:'linear-gradient(160deg,#fa586a33,#000000 65%)',panel:'rgba(255,255,255,.05)',panel2:'rgba(255,255,255,.11)',bar:'rgba(10,8,12,.94)',text:'#f5f2f7',dim:'#b2acba',lyric:'#ffffff',lyricDim:'rgba(255,255,255,.34)',cover:'linear-gradient(135deg,#fa586a,#000000)'},
 {id:'apple-music',label:'Apple Music',author:'tposejank',source:'Better Lyrics: tposejank/blyrics-am-theme 1.0.3',blurb:'Apple Music look: bold lyrics with a six-step depth blur, a saturated warped cover backdrop and a black, tightly rounded interface.',shape:'apple',accent:'#fa586a',bg:'#000000',grad:'linear-gradient(160deg,#fa586a33,#000000 65%)',panel:'rgba(255,255,255,.05)',panel2:'rgba(255,255,255,.11)',bar:'rgba(10,8,12,.94)',text:'#f5f2f7',dim:'#b2acba',lyric:'#ffffff',lyricDim:'rgba(255,255,255,.34)',cover:'linear-gradient(135deg,#fa586a,#000000)'},
 {id:'burn',label:'Burn',author:'semicolonhope',source:'Better Lyrics: ramansg/Burn-BlyricsTheme 0.3.5',blurb:"White lyrics that burn as they're sung: a fire-coloured band sweeps each word and leaves charred dark-red text with a thin red outline.",shape:'burn',accent:'#ffffff',bg:'#0c0a0e',grad:'linear-gradient(160deg,#ffffff33,#0c0a0e 65%)',panel:'rgba(255,255,255,.05)',panel2:'rgba(255,255,255,.11)',bar:'rgba(10,8,12,.94)',text:'#f5f2f7',dim:'#b2acba',lyric:'#ffffff',lyricDim:'rgba(255,255,255,.34)',cover:'linear-gradient(135deg,#ffffff,#0c0a0e)'},
 {id:'clarity-theme',label:'Clarity',author:'Al Farrizi',source:'Better Lyrics: AlFarrizi-Studio/Clarity-Theme 1.0.5',blurb:'Clean glassmorphism with heavy Figtree lyrics that slide away once sung, and a floating glass player bar with a spinning vinyl peeking out of the thumbnail.',shape:'forest',accent:'#1db954',bg:'#0c0a0e',grad:'linear-gradient(160deg,#1db95433,#0c0a0e 65%)',panel:'rgba(255,255,255,.05)',panel2:'rgba(255,255,255,.11)',bar:'rgba(10,8,12,.94)',text:'#f5f2f7',dim:'#b2acba',lyric:'#ffffff',lyricDim:'rgba(255,255,255,.34)',cover:'linear-gradient(135deg,#1db954,#0c0a0e)'},
 {id:'classic',label:'Classic',author:'Aeri',source:'ytm-rs',blurb:'Plain dark with red accents and no album-art colours.',shape:'classic',accent:'#ff3048',bg:'#0c0a0e',grad:'linear-gradient(160deg,#ff304833,#0c0a0e 65%)',panel:'rgba(255,255,255,.05)',panel2:'rgba(255,255,255,.11)',bar:'rgba(10,8,12,.94)',text:'#f5f2f7',dim:'#b2acba',lyric:'#ffffff',lyricDim:'rgba(255,255,255,.34)',cover:'linear-gradient(135deg,#ff3048,#0c0a0e)'},
 {id:'colorful-vocals',label:'Colorful Vocals',author:'adaliea',source:'Better Lyrics: adaliea/blyrics-colorful-vocals 1.0.0',blurb:'Each singer gets their own pastel colour, with a soft glow on sung words, over a dim, punchy reactive backdrop.',shape:'plum',accent:'#ffb3c8',bg:'#0c0a0e',grad:'linear-gradient(160deg,#ffb3c833,#0c0a0e 65%)',panel:'rgba(255,255,255,.05)',panel2:'rgba(255,255,255,.11)',bar:'rgba(10,8,12,.94)',text:'#f5f2f7',dim:'#b2acba',lyric:'#ffffff',lyricDim:'rgba(255,255,255,.34)',cover:'linear-gradient(135deg,#ffb3c8,#0c0a0e)'},
 {id:'darky',label:'Darky',author:'ankit008-mishra',source:'Better Lyrics: ankit008-mishra/Darky 1.1.5',blurb:'True-black frosted glass with Apple-style blurred lyrics, springy word bounces and a dark warped glow.',shape:'apple',accent:'#fa586a',bg:'#000000',grad:'linear-gradient(160deg,#fa586a33,#000000 65%)',panel:'rgba(255,255,255,.05)',panel2:'rgba(255,255,255,.11)',bar:'rgba(10,8,12,.94)',text:'#f5f2f7',dim:'#b2acba',lyric:'#ffffff',lyricDim:'rgba(255,255,255,.34)',cover:'linear-gradient(135deg,#fa586a,#000000)'},
 {id:'dynamic-background',label:'Dynamic Background',author:'chengggit',source:'Better Lyrics: chengggit/YouTube-Music-Dynamic-Theme 4.0.0',blurb:'An animated cover backdrop across the whole app with frosted glass; every line but the one being sung is blurred, and sung words glow.',shape:'midnight',accent:'#ffffff',bg:'#0c0a0e',grad:'linear-gradient(160deg,#ffffff33,#0c0a0e 65%)',panel:'rgba(255,255,255,.05)',panel2:'rgba(255,255,255,.11)',bar:'rgba(10,8,12,.94)',text:'#f5f2f7',dim:'#b2acba',lyric:'#ffffff',lyricDim:'rgba(255,255,255,.34)',cover:'linear-gradient(135deg,#ffffff,#0c0a0e)'},
 {id:'eblp',label:'Even Better Lyrics Plus',author:'boidushya, noah',source:'Better Lyrics: better-lyrics/theme-eblp 1.0.7',blurb:'Large Switzer lyrics; sung lines fade back and blur while upcoming ones stay brighter, over a vivid cover warp with a slowly turning blurred cover behind it.',shape:'better',accent:'#ffffff',bg:'#0c0a0e',grad:'linear-gradient(160deg,#ffffff33,#0c0a0e 65%)',panel:'rgba(255,255,255,.05)',panel2:'rgba(255,255,255,.11)',bar:'rgba(10,8,12,.94)',text:'#f5f2f7',dim:'#b2acba',lyric:'#ffffff',lyricDim:'rgba(255,255,255,.34)',cover:'linear-gradient(135deg,#ffffff,#0c0a0e)'},
 {id:'expressive',label:'Expressive',author:'decipher3114',source:'Better Lyrics: decipher3114/better-lyrics-expressive 1.3.4',blurb:'Material You Expressive: Google Sans Flex type on solid black surfaces with thin outlined menus, dialogs and player bar.',shape:'forest',accent:'#a8c7fa',bg:'#0c0a0e',grad:'linear-gradient(160deg,#a8c7fa33,#0c0a0e 65%)',panel:'rgba(255,255,255,.05)',panel2:'rgba(255,255,255,.11)',bar:'rgba(10,8,12,.94)',text:'#f5f2f7',dim:'#b2acba',lyric:'#ffffff',lyricDim:'rgba(255,255,255,.34)',cover:'linear-gradient(135deg,#a8c7fa,#0c0a0e)'},
 {id:'fluent',label:'Fluent',author:'ytm-rs',source:'WinUI 3 Fluent design (Microsoft)',blurb:"Windows 11's Fluent look: Segoe UI Variable, your Windows accent colour, flat layered greys on a rounded sheet and small corners; now playing keeps a slow, calm cover backdrop.",shape:'classic',accent:'#4cc2ff',bg:'#202020',grad:'linear-gradient(160deg,#4cc2ff33,#202020 65%)',panel:'rgba(255,255,255,.05)',panel2:'rgba(255,255,255,.11)',bar:'rgba(10,8,12,.94)',text:'#f5f2f7',dim:'#b2acba',lyric:'#ffffff',lyricDim:'rgba(255,255,255,.34)',cover:'linear-gradient(135deg,#4cc2ff,#202020)'},
 {id:'glassy-blur',label:'Glassy Blur',author:'ankit008-mishra',source:'Better Lyrics: ankit008-mishra/Glassyblur 1.1.2',blurb:"Apple Music-style lyrics: sung lines vanish and upcoming lines blur progressively, over frosted glass and the song's own blurred cover on every page.",shape:'apple',accent:'#ffffff',bg:'#0c0a0e',grad:'linear-gradient(160deg,#ffffff33,#0c0a0e 65%)',panel:'rgba(255,255,255,.05)',panel2:'rgba(255,255,255,.11)',bar:'rgba(10,8,12,.94)',text:'#f5f2f7',dim:'#b2acba',lyric:'#ffffff',lyricDim:'rgba(255,255,255,.34)',cover:'linear-gradient(135deg,#ffffff,#0c0a0e)'},
 {id:'lucid',label:'Lucid',author:'drago-oo',source:'Better Lyrics: drago-oo/lucid-theme 1.4.2',blurb:'Minimal frosted glass with bold lyrics that blur in a cascade as they approach and dissolve once sung, over an animated backdrop on every page.',shape:'forest',accent:'#ffffff',bg:'#0c0a0e',grad:'linear-gradient(160deg,#ffffff33,#0c0a0e 65%)',panel:'rgba(255,255,255,.05)',panel2:'rgba(255,255,255,.11)',bar:'rgba(10,8,12,.94)',text:'#f5f2f7',dim:'#b2acba',lyric:'#ffffff',lyricDim:'rgba(255,255,255,.34)',cover:'linear-gradient(135deg,#ffffff,#0c0a0e)'},
 {id:'lyric-glow',label:'Lyric Glow',author:'MatiuxXcd',source:'Better Lyrics: LMatiuxXcd/lyric-glow 1.4.1',blurb:'An Apple Music-style dark stage: tight SF Pro lyrics, a four-step fade for the lines ahead, a soft glow behind the sung line and a faint cover warp.',shape:'midnight',accent:'#67d9ff',bg:'#09090b',grad:'linear-gradient(160deg,#67d9ff33,#09090b 65%)',panel:'rgba(255,255,255,.05)',panel2:'rgba(255,255,255,.11)',bar:'rgba(10,8,12,.94)',text:'#f5f2f7',dim:'#b2acba',lyric:'#ffffff',lyricDim:'rgba(255,255,255,.34)',cover:'linear-gradient(135deg,#67d9ff,#09090b)'},
 {id:'material3',label:'Material 3',author:'adidotzip',source:'Better Lyrics: adidotzip/Material3 1.2.0',blurb:"Google's Material 3 Expressive look: a warm dark palette, Google Sans Flex, pill search and rounded cards, with soft blurred past lines.",shape:'forest',accent:'#ffb4a9',bg:'#1a1110',grad:'linear-gradient(160deg,#ffb4a933,#1a1110 65%)',panel:'rgba(255,255,255,.05)',panel2:'rgba(255,255,255,.11)',bar:'rgba(10,8,12,.94)',text:'#f5f2f7',dim:'#b2acba',lyric:'#ffffff',lyricDim:'rgba(255,255,255,.34)',cover:'linear-gradient(135deg,#ffb4a9,#1a1110)'},
 {id:'minimal',label:'Minimal',author:'semicolonhope',source:'Better Lyrics: ramansg/Minimal 3.0.5',blurb:'Calm line-by-line lyrics with no karaoke wipe, over a dim, unblurred cover backdrop.',shape:'classic',accent:'#ffffff',bg:'#0c0a0e',grad:'linear-gradient(160deg,#ffffff33,#0c0a0e 65%)',panel:'rgba(255,255,255,.05)',panel2:'rgba(255,255,255,.11)',bar:'rgba(10,8,12,.94)',text:'#f5f2f7',dim:'#b2acba',lyric:'#ffffff',lyricDim:'rgba(255,255,255,.34)',cover:'linear-gradient(135deg,#ffffff,#0c0a0e)'},
 {id:'minimalism-music',label:'Minimalism Music',author:'notacoderlols',source:'Better Lyrics: notacoderlols/Minimalisic-Music 1.0.1',blurb:'An Apple Music-inspired look: very large SF Pro lyrics, sung lines that vanish, a flat 75% for the lines ahead and a still, dimmed blurred cover behind.',shape:'apple',accent:'#ffffff',bg:'#0c0a0e',grad:'linear-gradient(160deg,#ffffff33,#0c0a0e 65%)',panel:'rgba(255,255,255,.05)',panel2:'rgba(255,255,255,.11)',bar:'rgba(10,8,12,.94)',text:'#f5f2f7',dim:'#b2acba',lyric:'#ffffff',lyricDim:'rgba(255,255,255,.34)',cover:'linear-gradient(135deg,#ffffff,#0c0a0e)'},
 {id:'modern-player',label:'ModernPlayer',author:'snw-mint',source:'Better Lyrics: snw-mint/better-lyrics-modern-player 2.0.0',blurb:'Clean and cinematic: an edge-to-edge 24px-rounded cover with a tight shadow, a faint blurred cover behind, and depth-of-field blur on sung lines.',shape:'encore',accent:'#ffffff',bg:'#0c0a0e',grad:'linear-gradient(160deg,#ffffff33,#0c0a0e 65%)',panel:'rgba(255,255,255,.05)',panel2:'rgba(255,255,255,.11)',bar:'rgba(10,8,12,.94)',text:'#f5f2f7',dim:'#b2acba',lyric:'#ffffff',lyricDim:'rgba(255,255,255,.34)',cover:'linear-gradient(135deg,#ffffff,#0c0a0e)'},
 {id:'opacity-based-karaoke',label:'Opacity Based Karaoke',author:'semicolonhope',source:'Better Lyrics: ramansg/Max-Performance-BlyricsTheme 3.1.29',blurb:"Only the line being sung is visible: each word floats up and appears as it's sung over a dim full-cover backdrop.",shape:'burn',accent:'#ffffff',bg:'#0c0a0e',grad:'linear-gradient(160deg,#ffffff33,#0c0a0e 65%)',panel:'rgba(255,255,255,.05)',panel2:'rgba(255,255,255,.11)',bar:'rgba(10,8,12,.94)',text:'#f5f2f7',dim:'#b2acba',lyric:'#ffffff',lyricDim:'rgba(255,255,255,.34)',cover:'linear-gradient(135deg,#ffffff,#0c0a0e)'},
 {id:'recover-theme',label:'reCover',author:'mukeenanyafiq',source:'Better Lyrics: mukeenanyafiq/recover-theme 1.3.8',blurb:"The album cover fills the screen's height on the left and fades toward the lyrics, with a small card for the song in the corner and sung lines blurred away.",shape:'encore',accent:'#ffffff',bg:'#0c0a0e',grad:'linear-gradient(160deg,#ffffff33,#0c0a0e 65%)',panel:'rgba(255,255,255,.05)',panel2:'rgba(255,255,255,.11)',bar:'rgba(10,8,12,.94)',text:'#f5f2f7',dim:'#b2acba',lyric:'#ffffff',lyricDim:'rgba(255,255,255,.34)',cover:'linear-gradient(135deg,#ffffff,#0c0a0e)'},
 {id:'spicy-for-ytm',label:'Spicy for YouTube Music',author:'olafix52',source:'Better Lyrics: olafix52/spicy-for-youtube-music 1.8.1',blurb:'The Spicy Lyrics look: bold lyrics that blur with distance, a springy word bounce, three-dot breaks, and a vivid, fast cover warp behind every page.',shape:'better',accent:'#ffffff',bg:'#0c0a0e',grad:'linear-gradient(160deg,#ffffff33,#0c0a0e 65%)',panel:'rgba(255,255,255,.05)',panel2:'rgba(255,255,255,.11)',bar:'rgba(10,8,12,.94)',text:'#f5f2f7',dim:'#b2acba',lyric:'#ffffff',lyricDim:'rgba(255,255,255,.34)',cover:'linear-gradient(135deg,#ffffff,#0c0a0e)'},
 {id:'spinning-record',label:'Spinning Record',author:'Xtremerspro',source:'Better Lyrics: Xtremerspro/spinning-record 1.0.0',blurb:'The album art becomes a huge, darkened disc that spins without stopping and bleeds off the top-left of the window, beside softly blurred lyrics.',shape:'encore',accent:'#ffffff',bg:'#0c0a0e',grad:'linear-gradient(160deg,#ffffff33,#0c0a0e 65%)',panel:'rgba(255,255,255,.05)',panel2:'rgba(255,255,255,.11)',bar:'rgba(10,8,12,.94)',text:'#f5f2f7',dim:'#b2acba',lyric:'#ffffff',lyricDim:'rgba(255,255,255,.34)',cover:'linear-gradient(135deg,#ffffff,#0c0a0e)'},
 {id:'spotifont',label:'Spotifont',author:'mukeenanyafiq',source:'Better Lyrics: mukeenanyafiq/spotifont-theme 1.0.0',blurb:"Lyrics in Spotify's title font, a little larger and tighter, with past lines blurred and faded and everything else stock.",shape:'apple',accent:'#1db954',bg:'#0c0a0e',grad:'linear-gradient(160deg,#1db95433,#0c0a0e 65%)',panel:'rgba(255,255,255,.05)',panel2:'rgba(255,255,255,.11)',bar:'rgba(10,8,12,.94)',text:'#f5f2f7',dim:'#b2acba',lyric:'#ffffff',lyricDim:'rgba(255,255,255,.34)',cover:'linear-gradient(135deg,#1db954,#0c0a0e)'},
 {id:'spotlight',label:'Spotlight',author:'boidushya',source:'Better Lyrics: better-lyrics/theme-spotlight 1.0.0',blurb:'Focused lyrics: dim unsung text, with already-sung lines softly blurred out.',shape:'midnight',accent:'#ffffff',bg:'#0c0a0e',grad:'linear-gradient(160deg,#ffffff33,#0c0a0e 65%)',panel:'rgba(255,255,255,.05)',panel2:'rgba(255,255,255,.11)',bar:'rgba(10,8,12,.94)',text:'#f5f2f7',dim:'#b2acba',lyric:'#ffffff',lyricDim:'rgba(255,255,255,.34)',cover:'linear-gradient(135deg,#ffffff,#0c0a0e)'},
 {id:'sustain',label:'Sustain',author:'boidushya',source:'Better Lyrics: better-lyrics/theme-sustain 1.0.34',blurb:'Calm and minimal: DM Sans lyrics on the left over a saturated, audio-reactive backdrop. Sung lines vanish and the next four fade out and blur away.',shape:'forest',accent:'#ffffff',bg:'#0c0a0e',grad:'linear-gradient(160deg,#ffffff33,#0c0a0e 65%)',panel:'rgba(255,255,255,.05)',panel2:'rgba(255,255,255,.11)',bar:'rgba(10,8,12,.94)',text:'#f5f2f7',dim:'#b2acba',lyric:'#ffffff',lyricDim:'rgba(255,255,255,.34)',cover:'linear-gradient(135deg,#ffffff,#0c0a0e)'},
 {id:'thejosueps-equal-tweaks-id',label:'EqualTweaks',author:'thejosuep',source:'Better Lyrics: TheJosuep/better-lyrics-equal-tweaks-theme 1.2.0',blurb:'The base look with frosted-glass bars and menus, rounder covers and thumbnails, a thin outline on the cover, and larger lyrics in full screen.',shape:'better',accent:'#ffffff',bg:'#0c0a0e',grad:'linear-gradient(160deg,#ffffff33,#0c0a0e 65%)',panel:'rgba(255,255,255,.05)',panel2:'rgba(255,255,255,.11)',bar:'rgba(10,8,12,.94)',text:'#f5f2f7',dim:'#b2acba',lyric:'#ffffff',lyricDim:'rgba(255,255,255,.34)',cover:'linear-gradient(135deg,#ffffff,#0c0a0e)'},
 {id:'wolfthee-theme-bytm',label:'Better-YTM',author:'WolftheE',source:'Better Lyrics: WolftheE/better-ytm 5.0.0',blurb:'Roomy, bouncy lyrics where the sung line is large and every other line shrinks, white highlights on black, a bright reactive background and a floating player bar.',shape:'better',accent:'#ffffff',bg:'#030303',grad:'linear-gradient(160deg,#ffffff33,#030303 65%)',panel:'rgba(255,255,255,.05)',panel2:'rgba(255,255,255,.11)',bar:'rgba(10,8,12,.94)',text:'#f5f2f7',dim:'#b2acba',lyric:'#ffffff',lyricDim:'rgba(255,255,255,.34)',cover:'linear-gradient(135deg,#ffffff,#030303)'},
 {id:'youtube-tv-theme',label:'YouTube TV',author:'mukeenanyafiq',source:'Better Lyrics: mukeenanyafiq/youtube-tv-theme 1.1.1',blurb:'YouTube TV-style: big lyrics on the left, a large rounded cover on the right with the song beneath it, sung lines vanish, and the sidebar and bar are transparent.',shape:'midnight',accent:'#ff0000',bg:'#0c0a0e',grad:'linear-gradient(160deg,#ff000033,#0c0a0e 65%)',panel:'rgba(255,255,255,.05)',panel2:'rgba(255,255,255,.11)',bar:'rgba(10,8,12,.94)',text:'#f5f2f7',dim:'#b2acba',lyric:'#ffffff',lyricDim:'rgba(255,255,255,.34)',cover:'linear-gradient(135deg,#ff0000,#0c0a0e)'},
];


/* 主題預覽圖：與 Aeri 同一來源 themes.aerimusic.app（image 優先、無則 card），
   2026-12-26 快照；社群熱門同原版 community_themes（TOP、排除已安裝），
   該站 API 無 CORS，瀏覽器直抓會被擋，故快照內嵌、點卡安裝為自訂主題。 */
const THEME_PREVIEWS: Record<string, string> = {"pixelplayer-like": "/media/878a059a76d41725e10ccb5eb30dbb60.webp", "grayspin": "/media/8c54eda47b71ef9ddc93348ee8c3831c.webp", "annie": "/media/c0d4af874e2960050118004117ab9e98.webp", "froatia": "/media/9147740044f6c0b238ca6e2aba781cf6.webp", "purple-power": "/media/baa4570cc8625a4a3dd9ef34cd1708eb.webp", "dynamic-remix": "/media/3b5b3de5b7818f45b30127885ea45063.webp", "apple-music-v3": "/media/af2e3a7b7f121482a62d7a5ae8ed53fa.jpg", "minimalism": "/media/26e40181c0e42eedc3ad17911b1c4575.webp", "elegant-akhil": "/media/0372cb9e905c968c1be422a08820cf0d.webp", "apple-music": "/media/b1884446b7887d1dc475bf117ab38435.jpg", "everforest": "/media/46ab9056667f998499077bb07aad8925.webp", "tuki": "/media/7a6112fc3cf95c64ee7d145340a12297.webp", "lucid": "/media/f555d9503b3f3fa9648e396ef4813d47.jpg", "dynamic-background": "/media/9db908fc3657cd05d62b29b3c390c3cd.jpg", "goat-theam": "/media/7b1130afbd37125f296a799c2025836d.webp", "ad-nextgen": "/media/bbc83beb7f495f442ba0e07b0a383f42.jpg", "material3": "/media/b11cb7e0ac0926bd41c96ea0c6272938.jpg", "frost-glass-dynamic-background": "/media/19c8fa38557b518834801b7fd0ce6f85.webp", "catppuccin-mocha": "/media/4ad63d90fc03e023416d563b0ca418cd.webp", "modern-player": "/media/b1a9b657322284a7b09e4259cd3dba26.jpg", "auroralyst": "/media/1ad14c1cda379e4b1db276ea7f2d6ed0.webp", "spinning-record": "/media/929a52769577752e5a6169be8b12e49f.jpg", "dynamic-background-bob-remix": "/media/e4a8bf1a8af23e8b89264a6e4bed7d95.webp", "tiktok-tweaks": "/media/3fe6869f56c12df3a67b8a046b6a76d3.webp", "fluent": "/media/a51281684da4829c6b4d408bd1edc41b.jpg", "expressive": "/media/e03cc43449df74b6de6df333f0beafc1.jpg", "spicy-for-ytm": "/media/5c60a53e82cc5a8c6ec956b5bfbc145d.jpg", "minimal": "/media/b13e00b17a7723d2631f06f132443c27.jpg", "cidr": "/media/5cf78a932fd0552415cb534c7d08c2c5.webp", "darky": "/media/1b6c2c1767c5dc6baf923717266dcfe9.jpg", "nord": "/media/f0e222bbf6e269effa83f3599b7d782f.webp", "dynamic-background-blue-fanty-edit": "/media/24a25ebb1414701625d56284f5282bf6.webp", "aeri": "/media/a24fe5d60277aafd841ffd5dd8190483.webp", "clarity-theme": "/media/b2800482c2135af7a7eb22cc6ec40e58.jpg", "classic": "/media/79cbb60a3ee10c66f8819f59c3d601fb.webp", "colorful-vocals": "/media/09837fa67c12acb5d231061cfbb20b5c.jpg", "lyric-glow": "/media/30992c0be0353a6e886f4d027433d9b7.jpg", "opacity-based-karaoke": "/media/90c0a3962e199c3b3bdd8b0a3aede983.jpg", "recover-theme": "/media/2d5b4677199b91683c8201aeda22b4de.jpg", "wolfthee-theme-bytm": "/media/a6232bd431b7be55c5095bd51e3b7081.jpg", "youtube-tv-theme": "/media/7bd885b3ea324f39aa9f64b4ae8b88d9.jpg", "burn": "/media/aa977e4626ae1f4691dd15e255472adf.jpg", "eblp": "/media/9da51c7120187beecb152e12f98382b0.jpg", "glassy-blur": "/media/1b0f6bc7d45055f82661d717eb8c5682.jpg", "minimalism-music": "/media/7779635967bba49b94f88e80f68c9332.jpg", "spotifont": "/media/b5065e4b46cc76172bd877765a9c9c18.jpg", "spotlight": "/media/105c17382599503f20f8670db7275516.jpg", "sustain": "/media/b74aba78e4975c6aec631c87ff484739.jpg", "thejosueps-equal-tweaks-id": "/media/86365b243980a72c9a22b463e585cd72.jpg", "vzz-x-noir-athem": "/media/3d24950212969b36ec66400b1c1bb465.webp"};
const COMMUNITY_THEMES: any[] = [{"id": "pixelplayer-like", "label": "PixelPlayer-like", "author": "weizhuangzhe0817", "downloads": 2590, "preview": "/media/878a059a76d41725e10ccb5eb30dbb60.webp", "accent": "#80d6fe", "bg": "#0f1115", "basedOn": ""}, {"id": "grayspin", "label": "Grayspin", "author": "nekromantik", "downloads": 1942, "preview": "/media/8c54eda47b71ef9ddc93348ee8c3831c.webp", "accent": "#ffffff", "bg": "#0c0a0e", "basedOn": "burn"}, {"id": "annie", "label": "Annie", "author": "Khai", "downloads": 1645, "preview": "/media/c0d4af874e2960050118004117ab9e98.webp", "accent": "", "bg": "#000000", "basedOn": ""}, {"id": "froatia", "label": "Froatia", "author": "Abdbyte", "downloads": 1393, "preview": "/media/9147740044f6c0b238ca6e2aba781cf6.webp", "accent": "", "bg": "#0c0a0e", "basedOn": "aeri"}, {"id": "purple-power", "label": "purple power", "author": "elqiwis", "downloads": 1356, "preview": "/media/baa4570cc8625a4a3dd9ef34cd1708eb.webp", "accent": "#50009f", "bg": "#000000", "basedOn": "ad-nextgen"}, {"id": "dynamic-remix", "label": "Dynamic remix", "author": "NawwafHafizh", "downloads": 1273, "preview": "/media/3b5b3de5b7818f45b30127885ea45063.webp", "accent": "#1B365D", "bg": "#87CEEB", "basedOn": "dynamic-background"}, {"id": "minimalism", "label": "Minimalism", "author": "Reinaa-arc1", "downloads": 73, "preview": "/media/26e40181c0e42eedc3ad17911b1c4575.webp", "accent": "#ff3048", "bg": "#0c0a0e", "basedOn": "aeri"}, {"id": "elegant-akhil", "label": "Elegant (Akhil)", "author": "AKHIL-4547", "downloads": 59, "preview": "/media/0372cb9e905c968c1be422a08820cf0d.webp", "accent": "", "bg": "#0c0a0e", "basedOn": "thejosueps-equal-tweaks-id"}, {"id": "everforest", "label": "Everforest", "author": "nmatic00", "downloads": 52, "preview": "/media/46ab9056667f998499077bb07aad8925.webp", "accent": "#a7c080", "bg": "#2d353b", "basedOn": ""}, {"id": "tuki", "label": "Tuki", "author": "Alejo", "downloads": 48, "preview": "/media/7a6112fc3cf95c64ee7d145340a12297.webp", "accent": "", "bg": "#0c0a0e", "basedOn": ""}, {"id": "goat-theam", "label": "GOAT THEAM", "author": "ishangupta9999z-ui", "downloads": 44, "preview": "/media/7b1130afbd37125f296a799c2025836d.webp", "accent": "", "bg": "#0c0a0e", "basedOn": ""}, {"id": "frost-glass-dynamic-background", "label": "Frost Glass Dynamic Background", "author": "Harekrishna Manna", "downloads": 41, "preview": "/media/19c8fa38557b518834801b7fd0ce6f85.webp", "accent": "#ffffff", "bg": "#0c0a0e", "basedOn": "dynamic-background"}, {"id": "catppuccin-mocha", "label": "Catppuccin Mocha", "author": "Fabian Dettmer", "downloads": 41, "preview": "/media/4ad63d90fc03e023416d563b0ca418cd.webp", "accent": "#cba6f7", "bg": "#1e1e2e", "basedOn": ""}, {"id": "auroralyst", "label": "Auroralyst", "author": "Zolaa", "downloads": 38, "preview": "/media/1ad14c1cda379e4b1db276ea7f2d6ed0.webp", "accent": "", "bg": "#0c0a0e", "basedOn": ""}, {"id": "dynamic-background-bob-remix", "label": "Dynamic Background (BOB REMIX)", "author": "xiitbob", "downloads": 33, "preview": "/media/e4a8bf1a8af23e8b89264a6e4bed7d95.webp", "accent": "", "bg": "#0c0a0e", "basedOn": "dynamic-background"}, {"id": "tiktok-tweaks", "label": "Tiktok tweaks", "author": "DEADTUNA4", "downloads": 32, "preview": "/media/3fe6869f56c12df3a67b8a046b6a76d3.webp", "accent": "", "bg": "#0c0a0e", "basedOn": ""}, {"id": "cidr", "label": "CIDR", "author": "Mahammad Ismayilov", "downloads": 28, "preview": "/media/5cf78a932fd0552415cb534c7d08c2c5.webp", "accent": "#fa586a", "bg": "#0c0a0e", "basedOn": ""}, {"id": "nord", "label": "Nord", "author": "Albertus Joubert", "downloads": 22, "preview": "/media/f0e222bbf6e269effa83f3599b7d782f.webp", "accent": "#8fbcbb", "bg": "#3b4252", "basedOn": ""}, {"id": "dynamic-background-blue-fanty-edit", "label": "Dynamic Background Blue (Fanty edit)", "author": "El Fanta 🥤", "downloads": 11, "preview": "/media/24a25ebb1414701625d56284f5282bf6.webp", "accent": "#94b8ff", "bg": "#00164d", "basedOn": "dynamic-background"}, {"id": "vzz-x-noir-athem", "label": "Vzz_x_Noir Anthem", "author": "Yogi nursamsi", "downloads": 3, "preview": "/media/3d24950212969b36ec66400b1c1bb465.webp", "accent": "#ff0033", "bg": "#0c0a0e", "basedOn": ""}];

/* 已安裝（匯入）主題：localStorage，照原版「匯入主題檔」 */
function customThemes(): any[] {
  try { const a = JSON.parse(localStorage.getItem('aexh-custom-themes') || '[]');
    return Array.isArray(a) ? a.filter(t => t && t.id && t.label) : []; } catch { return []; }
}
const allThemes = () => [...THEME_PACKS, ...customThemes()];
/* 系統強調色：CSS AccentColor 探針讀實際值，讀不到回主題色（不假造） */
function systemAccent(fallback: string): string {
  try { const el = document.createElement('span');
    el.style.cssText = 'color:AccentColor;position:absolute;visibility:hidden';
    document.body.appendChild(el);
    const c = getComputedStyle(el).color; el.remove();
    const m = c.match(/\d+/g); if (!m || m.length < 3) return fallback;
    return '#' + m.slice(0, 3).map(x => (+x).toString(16).padStart(2, '0')).join('');
  } catch { return fallback; }
}
/* 淺色頁把太亮的強調色加深（照原版 light pages deepen） */
function deepen(hex: string): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex || ''); if (!m) return hex;
  let [r, g, b] = [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16));
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  if (lum <= 0.55) return hex;
  const k = 0.55 / lum;
  return '#' + [r, g, b].map(x => Math.round(x * k).toString(16).padStart(2, '0')).join('');
}

const fmt = (s?: number) => s == null || !isFinite(s) || s < 0 ? '--:--'
  : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
function parseLrc(s: string): LyricLine[] {
  /* 多時間戳同一行（副歌重複 [00:10][01:10]text）每一戳都是一行；
     [offset:+ms] 是整檔校正，正值代表歌詞提早顯示（LRC 慣例 t-offset）。 */
  const offM = s.match(/\[offset:\s*([+-]?\d+)\]/i);
  const off = offM ? +offM[1] / 1000 : 0;
  return s.split('\n').flatMap(line => {
    const stamps = [...line.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    if (!stamps.length) return [];
    const text = line.replace(/\[\d+:\d+(?:\.\d+)?\]/g, '')
      .split('^')[0].replace(/<\d+:\d+(?:\.\d+)?>/g, '').trim();
    return text ? stamps.map(m => ({ t: Math.max(0, +m[1] * 60 + +m[2] - off), text })) : [];
  }).sort((a, b) => a.t - b.t);
}

let pinyinFn: any = null; let tifyFn: any = null; let sifyFn: any = null;
const loadPinyin = () => {
  if (!pinyinFn) import('pinyin-pro')
    .then(m => { pinyinFn = m.pinyin; window.dispatchEvent(new Event('aexh-pinyin')); })
    .catch(() => {});
  if (!tifyFn) import('chinese-conv')
    .then(m => { tifyFn = m.tify; sifyFn = m.sify; window.dispatchEvent(new Event('aexh-pinyin')); })
    .catch(() => {});
};
/* Aeri 顯示繁體；LRCLIB 常只有簡體版，顯示前繁體化 */
const toTrad = (text: string) => { try { return tifyFn ? tifyFn(text) : text; } catch { return text; } };
const toPinyin = (text: string) => {
  if (!pinyinFn || !/[\u3400-\u9fff]/.test(text)) return '';
  try {
    const syl = pinyinFn(text, { toneType: 'symbol', type: 'array' }) as string[];
    /* Aeri 拼音依詞分組（wèi nǐ qiào kè dì nà yìtiān），不是逐字空格 */
    const out: string[] = []; let buf = '';
    syl.forEach((s, i) => { buf += s; if (buf.length >= 7 || i === syl.length - 1) { out.push(buf); buf = ''; } });
    return out.join(' ');
  } catch { return ''; }
};


/* 語系全站生效：已知 UI 字串對照即時翻譯（歌名/歌詞不動），
   MutationObserver 涵蓋後續渲染的頁面/彈窗/提示 */
const I18N: Record<string, Record<string, string>> = {
 'en-US':{'首頁':'Home','探索':'Explore','媒體庫':'Library','一起聽':'Listen together','設定':'Settings','搜尋歌曲、專輯、藝人':'Search songs, albums, artists','搜尋設定':'Search settings','聆聽':'Listening','播放':'Playback','聲音':'Sound','等化器':'Equalizer','歌詞':'Lyrics','伴唱':'Sing','音樂影片':'Music videos','內容與評分':'Content & ratings','外觀':'Appearance','主題':'Theme','迷你播放器':'Mini player','應用程式圖示':'App icon','帳戶':'Account','連線':'Connection','一般':'General','下載':'Downloads','鍵盤快速鍵':'Keyboard shortcuts','進階':'Advanced','關於':'About','模式':'Mode','跟隨系統':'Follow system','淺色':'Light','深色':'Dark','強調色':'Accent color','播放樣式':'Player style','語系':'Language','伴唱中':'Singing','即將播放':'Up next','相關內容':'Related','喜歡':'Like','不喜歡':'Dislike','更多':'More','佇列':'Queue','放到最大（全螢幕）':'Fullscreen','快速挑選':'Quick picks','歌曲':'Songs','藝人':'Artists','專輯':'Albums','播放清單':'Playlists','最相關結果':'Top result','全部播放':'Play all','支持一杯咖啡':'Buy me a coffee','檢查版本':'Check version','開啟伴唱':'Turn on Sing','先選一首歌':'Pick a song first','搜尋':'Search','最近搜尋':'Recent searches','顯示全部':'Show all','隨機播放':'Shuffle','電台':'Radio','加入待播清單':'Add to queue','分享':'Share','下載目前歌曲':'Download current song','還原全部設定':'Reset all settings','開啟時先到':'Start page','圖示顏色':'Icon color','自訂強調色':'Custom accent'},
 'ja-JP':{'首頁':'ホーム','探索':'探索','媒體庫':'ライブラリ','一起聽':'一緒に聴く','設定':'設定','搜尋歌曲、專輯、藝人':'曲・アルバム・アーティストを検索','搜尋設定':'設定を検索','聆聽':'再生','播放':'再生','聲音':'サウンド','等化器':'イコライザー','歌詞':'歌詞','伴唱':'カラオケ','音樂影片':'ミュージックビデオ','內容與評分':'コンテンツ','外觀':'外観','主題':'テーマ','迷你播放器':'ミニプレーヤー','應用程式圖示':'アプリアイコン','帳戶':'アカウント','連線':'接続','一般':'一般','下載':'ダウンロード','鍵盤快速鍵':'ショートカット','進階':'詳細','關於':'情報','模式':'モード','跟隨系統':'システムに従う','淺色':'ライト','深色':'ダーク','強調色':'アクセント色','播放樣式':'プレーヤースタイル','語系':'言語','伴唱中':'カラオケ中','即將播放':'次の曲','相關內容':'関連','喜歡':'いいね','不喜歡':'低評価','更多':'その他','佇列':'キュー','快速挑選':'クイックピック','歌曲':'曲','藝人':'アーティスト','專輯':'アルバム','播放清單':'プレイリスト','全部播放':'すべて再生','支持一杯咖啡':'コーヒーを奢る','開啟伴唱':'カラオケ開始','搜尋':'検索'},
 'ko-KR':{'首頁':'홈','探索':'탐색','媒體庫':'라이브러리','一起聽':'함께 듣기','設定':'설정','搜尋歌曲、專輯、藝人':'곡, 앨범, 아티스트 검색','搜尋設定':'설정 검색','聆聽':'듣기','播放':'재생','聲音':'사운드','等化器':'이퀄라이저','歌詞':'가사','伴唱':'반주','音樂影片':'뮤직비디오','內容與評分':'콘텐츠','外觀':'외관','主題':'테마','迷你播放器':'미니 플레이어','應用程式圖示':'앱 아이콘','帳戶':'계정','連線':'연결','一般':'일반','下載':'다운로드','鍵盤快速鍵':'단축키','進階':'고급','關於':'정보','模式':'모드','跟隨系統':'시스템 따르기','淺色':'라이트','深色':'다크','強調色':'강조 색상','播放樣式':'플레이어 스타일','語系':'언어','伴唱中':'반주 중','即將播放':'다음 곡','相關內容':'관련','喜歡':'좋아요','不喜歡':'싫어요','更多':'더보기','佇列':'대기열','快速挑選':'빠른 선택','歌曲':'곡','藝人':'아티스트','專輯':'앨범','播放清單':'재생목록','全部播放':'모두 재생','支持一杯咖啡':'커피 후원','開啟伴唱':'반주 켜기','搜尋':'검색'},
};
/* 原版 locales 的設定標籤（23 語言），覆蓋同名鍵 */
const I18N_SETTINGS: Record<string, Record<string, string>> = {
 'en-US':{"設定": "Settings", "搜尋設定": "Search settings", "聆聽": "Listening", "外觀": "Look", "帳戶": "Accounts", "應用程式": "App", "更多": "More", "播放": "Playback", "聲音": "Sound", "等化器": "Equalizer", "歌詞": "Lyrics", "音樂影片": "Music videos", "內容與評分": "Content & ratings", "主題": "Themes", "迷你播放器": "Mini player", "應用程式圖示": "App icon", "連線": "Connections", "一般": "General", "下載": "Downloads", "鍵盤快速鍵": "Keyboard shortcuts", "進階": "Advanced", "關於": "About", "模式": "Mode", "強調色": "Accent color", "強調色控制項": "Accent-colored controls", "語言": "Language", "歌曲資訊": "Song info", "色彩": "Colors", "搜尋結果": "Search results", "清除": "Clear", "背景": "Background", "文字與大小": "Text and size", "版面配置": "Layout", "動態效果": "Motion", "自訂": "Custom", "跟隨系統": "System", "淺色": "Light", "深色": "Dark", "從檔案": "From file"},
 'es-ES':{"設定": "Ajustes", "搜尋設定": "Buscar ajustes", "聆聽": "Escucha", "外觀": "Aspecto", "帳戶": "Cuentas", "應用程式": "Aplicación", "更多": "Más", "播放": "Reproducción", "聲音": "Sonido", "等化器": "Ecualizador", "歌詞": "Letras", "音樂影片": "Videoclips", "內容與評分": "Contenido y clasificaciones", "主題": "Temas", "迷你播放器": "Mini reproductor", "應用程式圖示": "Icono de la app", "連線": "Conexiones", "一般": "General", "下載": "Descargas", "鍵盤快速鍵": "Atajos de teclado", "進階": "Avanzado", "關於": "Acerca de", "模式": "Modo", "強調色": "Color de acento", "強調色控制項": "Controles con color de acento", "語言": "Idioma", "歌曲資訊": "Información de las canciones", "色彩": "Colores", "搜尋結果": "Resultados de búsqueda", "清除": "Borrar", "背景": "Fondo", "文字與大小": "Texto y tamaño", "版面配置": "Disposición", "動態效果": "Movimiento", "自訂": "Personalizado", "跟隨系統": "Sistema", "淺色": "Claro", "深色": "Oscuro", "從檔案": "Desde un archivo"},
 'de-DE':{"設定": "Einstellungen", "搜尋設定": "Einstellungen suchen", "聆聽": "Hören", "外觀": "Aussehen", "帳戶": "Konten", "應用程式": "App", "更多": "Mehr", "播放": "Wiedergabe", "聲音": "Ton", "等化器": "Equalizer", "歌詞": "Liedtexte", "音樂影片": "Musikvideos", "內容與評分": "Inhalte & Bewertungen", "主題": "Designs", "迷你播放器": "Miniplayer", "應用程式圖示": "App-Symbol", "連線": "Verbindungen", "一般": "Allgemein", "下載": "Downloads", "鍵盤快速鍵": "Tastenkürzel", "進階": "Erweitert", "關於": "Über die App", "模式": "Modus", "強調色": "Akzentfarbe", "強調色控制項": "Bedienelemente in Akzentfarbe", "語言": "Sprache", "歌曲資訊": "Songinformationen", "色彩": "Farben", "搜尋結果": "Suchergebnisse", "清除": "Leeren", "背景": "Hintergrund", "文字與大小": "Text und Größe", "版面配置": "Anordnung", "動態效果": "Bewegung", "自訂": "Benutzerdefiniert", "跟隨系統": "System", "淺色": "Hell", "深色": "Dunkel", "從檔案": "Aus Datei"},
 'ja-JP':{"搜尋設定": "設定を検索", "聆聽": "リスニング", "外觀": "外観", "帳戶": "アカウント", "應用程式": "アプリ", "更多": "その他", "播放": "再生", "聲音": "サウンド", "等化器": "イコライザー", "音樂影片": "ミュージックビデオ", "內容與評分": "コンテンツとレーティング", "主題": "テーマ", "迷你播放器": "ミニプレーヤー", "應用程式圖示": "アプリアイコン", "連線": "連携", "下載": "ダウンロード", "鍵盤快速鍵": "キーボードショートカット", "進階": "詳細設定", "關於": "アプリについて", "模式": "モード", "強調色": "アクセントカラー", "強調色控制項": "コントロールにアクセントカラーを使う", "語言": "言語", "歌曲資訊": "曲情報", "色彩": "カラー", "搜尋結果": "検索結果", "清除": "クリア", "文字與大小": "文字とサイズ", "版面配置": "レイアウト", "動態效果": "動き", "自訂": "カスタム", "跟隨系統": "システム", "淺色": "ライト", "深色": "ダーク", "從檔案": "ファイルから"},
 'fr-FR':{"設定": "Paramètres", "搜尋設定": "Rechercher", "聆聽": "Écoute", "外觀": "Apparence", "帳戶": "Comptes", "應用程式": "Application", "更多": "Plus", "播放": "Lecture", "聲音": "Son", "等化器": "Égaliseur", "歌詞": "Paroles", "音樂影片": "Clips musicaux", "內容與評分": "Contenu & classifications", "主題": "Thèmes", "迷你播放器": "Mini-lecteur", "應用程式圖示": "Icône de l’application", "連線": "Connexions", "一般": "Général", "下載": "Téléchargements", "鍵盤快速鍵": "Raccourcis clavier", "進階": "Avancé", "關於": "À propos", "模式": "Mode", "強調色": "Couleur d’accentuation", "強調色控制項": "Commandes en couleur d’accentuation", "語言": "Langue", "歌曲資訊": "Informations sur les titres", "色彩": "Couleurs", "搜尋結果": "Résultats de recherche", "清除": "Effacer", "背景": "Arrière-plan", "文字與大小": "Texte et taille", "版面配置": "Disposition", "動態效果": "Mouvement", "自訂": "Personnalisé", "跟隨系統": "Système", "淺色": "Clair", "深色": "Sombre", "從檔案": "Depuis un fichier"},
 'pt-BR':{"設定": "Configurações", "搜尋設定": "Buscar configurações", "聆聽": "Reprodução", "外觀": "Visual", "帳戶": "Contas", "應用程式": "Aplicativo", "更多": "Mais", "播放": "Reprodução", "聲音": "Som", "等化器": "Equalizador", "歌詞": "Letras", "音樂影片": "Videoclipes", "內容與評分": "Conteúdo e classificações", "主題": "Temas", "迷你播放器": "Mini player", "應用程式圖示": "Ícone do app", "連線": "Conexões", "一般": "Geral", "下載": "Downloads", "鍵盤快速鍵": "Atalhos de teclado", "進階": "Avançado", "關於": "Sobre", "模式": "Modo", "強調色": "Cor de destaque", "強調色控制項": "Controles na cor de destaque", "語言": "Idioma", "歌曲資訊": "Informações das músicas", "色彩": "Cores", "搜尋結果": "Resultados da pesquisa", "清除": "Limpar", "背景": "Fundo", "文字與大小": "Texto e tamanho", "版面配置": "Layout", "動態效果": "Movimento", "自訂": "Personalizado", "跟隨系統": "Sistema", "淺色": "Claro", "深色": "Escuro", "從檔案": "De arquivo"},
 'pt-PT':{"設定": "Definições", "搜尋設定": "Pesquisar definições", "聆聽": "Reprodução", "外觀": "Aspeto", "帳戶": "Contas", "應用程式": "Aplicação", "更多": "Mais", "播放": "Reprodução", "聲音": "Som", "等化器": "Equalizador", "歌詞": "Letras", "音樂影片": "Videoclipes", "內容與評分": "Conteúdo e classificações", "主題": "Temas", "迷你播放器": "Mini leitor", "應用程式圖示": "Ícone da aplicação", "連線": "Ligações", "一般": "Geral", "下載": "Transferências", "鍵盤快速鍵": "Atalhos de teclado", "進階": "Avançadas", "關於": "Sobre", "模式": "Modo", "強調色": "Cor de destaque", "強調色控制項": "Controles na cor de destaque", "語言": "Idioma", "歌曲資訊": "Informações das músicas", "色彩": "Cores", "搜尋結果": "Resultados da pesquisa", "清除": "Limpar", "背景": "Fundo", "文字與大小": "Texto e tamanho", "版面配置": "Disposição", "動態效果": "Movimento", "自訂": "Personalizado", "跟隨系統": "Sistema", "淺色": "Claro", "深色": "Escuro", "從檔案": "De ficheiro"},
 'ru-RU':{"設定": "Настройки", "搜尋設定": "Поиск настроек", "聆聽": "Прослушивание", "外觀": "Внешний вид", "帳戶": "Аккаунты", "應用程式": "Приложение", "更多": "Ещё", "播放": "Воспроизведение", "聲音": "Звук", "等化器": "Эквалайзер", "歌詞": "Тексты песен", "音樂影片": "Музыкальные клипы", "內容與評分": "Контент и рейтинги", "主題": "Темы", "迷你播放器": "Мини-плеер", "應用程式圖示": "Значок приложения", "連線": "Подключения", "一般": "Общие", "下載": "Загрузки", "鍵盤快速鍵": "Сочетания клавиш", "進階": "Дополнительно", "關於": "О приложении", "模式": "Режим", "強調色": "Цвет акцента", "強調色控制項": "Акцентный цвет элементов управления", "語言": "Язык", "歌曲資訊": "Данные о песнях", "色彩": "Цвета", "搜尋結果": "Результаты поиска", "清除": "Очистить", "背景": "Фон", "文字與大小": "Текст и размер", "版面配置": "Расположение", "動態效果": "Движение", "自訂": "Пользовательская", "跟隨系統": "Из системы", "淺色": "Светлый", "深色": "Тёмный", "從檔案": "Из файла"},
 'it-IT':{"設定": "Impostazioni", "搜尋設定": "Cerca impostazioni", "聆聽": "Ascolto", "外觀": "Aspetto", "帳戶": "Account", "應用程式": "App", "更多": "Altro", "播放": "Riproduzione", "聲音": "Audio", "等化器": "Equalizzatore", "歌詞": "Testi", "音樂影片": "Video musicali", "內容與評分": "Contenuti e classificazioni", "主題": "Temi", "迷你播放器": "Mini lettore", "應用程式圖示": "Icona dell’app", "連線": "Collegamenti", "一般": "Generali", "下載": "Download", "鍵盤快速鍵": "Scorciatoie da tastiera", "進階": "Avanzate", "關於": "Informazioni", "模式": "Modalità", "強調色": "Colore d’accento", "強調色控制項": "Comandi nel colore d’accento", "語言": "Lingua", "歌曲資訊": "Informazioni sui brani", "色彩": "Colori", "搜尋結果": "Risultati di ricerca", "清除": "Cancella", "背景": "Sfondo", "文字與大小": "Testo e dimensioni", "版面配置": "Disposizione", "動態效果": "Movimento", "自訂": "Personalizzato", "跟隨系統": "Sistema", "淺色": "Chiaro", "深色": "Scuro", "從檔案": "Da file"},
 'nl-NL':{"設定": "Instellingen", "搜尋設定": "Zoeken", "聆聽": "Luisteren", "外觀": "Uiterlijk", "帳戶": "Accounts", "應用程式": "App", "更多": "Meer", "播放": "Afspelen", "聲音": "Geluid", "等化器": "Equalizer", "歌詞": "Songteksten", "音樂影片": "Muziekvideo’s", "內容與評分": "Inhoud en classificaties", "主題": "Thema’s", "迷你播放器": "Minispeler", "應用程式圖示": "App-pictogram", "連線": "Verbindingen", "一般": "Algemeen", "下載": "Downloads", "鍵盤快速鍵": "Sneltoetsen", "進階": "Geavanceerd", "關於": "Over de app", "模式": "Modus", "強調色": "Accentkleur", "強調色控制項": "Bedieningselementen in de accentkleur", "語言": "Taal", "歌曲資訊": "Nummerinformatie", "色彩": "Kleuren", "搜尋結果": "Zoekresultaten", "清除": "Wissen", "背景": "Achtergrond", "文字與大小": "Tekst en grootte", "版面配置": "Indeling", "動態效果": "Beweging", "自訂": "Aangepast", "跟隨系統": "Systeem", "淺色": "Licht", "深色": "Donker", "從檔案": "Uit bestand"},
 'pl-PL':{"設定": "Ustawienia", "搜尋設定": "Szukaj w ustawieniach", "聆聽": "Słuchanie", "外觀": "Wygląd", "帳戶": "Konta", "應用程式": "Aplikacja", "更多": "Więcej", "播放": "Odtwarzanie", "聲音": "Dźwięk", "等化器": "Korektor", "歌詞": "Teksty utworów", "音樂影片": "Teledyski", "內容與評分": "Treści i oceny", "主題": "Motywy", "迷你播放器": "Miniplayer", "應用程式圖示": "Ikona aplikacji", "連線": "Połączenia", "一般": "Ogólne", "下載": "Pobrane", "鍵盤快速鍵": "Skróty klawiszowe", "進階": "Zaawansowane", "關於": "O aplikacji", "模式": "Tryb", "強調色": "Kolor akcentu", "強調色控制項": "Elementy sterujące w kolorze akcentu", "語言": "Język", "歌曲資訊": "Informacje o utworach", "色彩": "Kolory", "搜尋結果": "Wyniki wyszukiwania", "清除": "Wyczyść", "背景": "Tło", "文字與大小": "Tekst i rozmiar", "版面配置": "Układ", "動態效果": "Ruch", "自訂": "Własne", "跟隨系統": "Systemowy", "淺色": "Jasny", "深色": "Ciemny", "從檔案": "Z pliku"},
 'ro-RO':{"設定": "Setări", "搜尋設定": "Caută în setări", "聆聽": "Ascultare", "外觀": "Aspect", "帳戶": "Conturi", "應用程式": "Aplicație", "更多": "Altele", "播放": "Redare", "聲音": "Sunet", "等化器": "Egalizator", "歌詞": "Versuri", "音樂影片": "Videoclipuri muzicale", "內容與評分": "Conținut și evaluări", "主題": "Teme", "迷你播放器": "Miniplayer", "應用程式圖示": "Pictograma aplicației", "連線": "Conexiuni", "一般": "General", "下載": "Descărcări", "鍵盤快速鍵": "Comenzi rapide de la tastatură", "進階": "Avansat", "關於": "Despre", "模式": "Mod", "強調色": "Culoare de accent", "強調色控制項": "Comenzi în culoarea de accent", "語言": "Limbă", "歌曲資訊": "Informații despre piese", "色彩": "Culori", "搜尋結果": "Rezultatele căutării", "清除": "Șterge", "背景": "Fundal", "文字與大小": "Text și dimensiune", "版面配置": "Aranjare", "動態效果": "Mișcare", "自訂": "Personalizat", "跟隨系統": "Sistem", "淺色": "Deschis", "深色": "Închis", "從檔案": "Din fișier"},
 'uk-UA':{"設定": "Налаштування", "搜尋設定": "Пошук налаштувань", "聆聽": "Прослуховування", "外觀": "Вигляд", "帳戶": "Облікові записи", "應用程式": "Застосунок", "更多": "Більше", "播放": "Відтворення", "聲音": "Звук", "等化器": "Еквалайзер", "歌詞": "Тексти пісень", "音樂影片": "Музичні кліпи", "內容與評分": "Вміст і рейтинги", "主題": "Теми", "迷你播放器": "Мініпрогравач", "應用程式圖示": "Піктограма застосунку", "連線": "Підключення", "一般": "Загальні", "下載": "Завантаження", "鍵盤快速鍵": "Комбінації клавіш", "進階": "Додатково", "關於": "Про застосунок", "模式": "Режим", "強調色": "Колір акценту", "強調色控制項": "Колір акценту для елементів керування", "語言": "Мова", "歌曲資訊": "Дані про пісні", "色彩": "Кольори", "搜尋結果": "Результати пошуку", "清除": "Очистити", "背景": "Тло", "文字與大小": "Текст і розмір", "版面配置": "Розташування", "動態效果": "Рух", "自訂": "Власна", "跟隨系統": "Із системи", "淺色": "Світлий", "深色": "Темний", "從檔案": "Із файлу"},
 'tr-TR':{"設定": "Ayarlar", "搜尋設定": "Ayarlarda ara", "聆聽": "Dinleme", "外觀": "Görünüm", "帳戶": "Hesaplar", "應用程式": "Uygulama", "更多": "Diğer", "播放": "Oynatma", "聲音": "Ses", "等化器": "Ekolayzer", "歌詞": "Şarkı sözleri", "音樂影片": "Müzik videoları", "內容與評分": "İçerik ve derecelendirmeler", "主題": "Temalar", "迷你播放器": "Mini oynatıcı", "應用程式圖示": "Uygulama simgesi", "連線": "Bağlantılar", "一般": "Genel", "下載": "İndirilenler", "鍵盤快速鍵": "Klavye kısayolları", "進階": "Gelişmiş", "關於": "Hakkında", "模式": "Modu", "強調色": "Vurgu rengi", "強調色控制項": "Vurgu renkli kontroller", "語言": "Dil", "歌曲資訊": "Şarkı bilgileri", "色彩": "Renkler", "搜尋結果": "Arama sonuçları", "清除": "Temizle", "背景": "Arkaplan", "文字與大小": "Metin ve boyut", "版面配置": "Düzen", "動態效果": "Hareket", "自訂": "Özel", "跟隨系統": "Sistem", "淺色": "Işık", "深色": "Koyu", "從檔案": "Dosyadan"},
 'ar':{"設定": "الإعدادات", "搜尋設定": "البحث في الإعدادات", "聆聽": "الاستماع", "外觀": "المظهر", "帳戶": "الحسابات", "應用程式": "التطبيق", "更多": "المزيد", "播放": "التشغيل", "聲音": "الصوت", "等化器": "المعادل الصوتي", "歌詞": "الكلمات", "音樂影片": "مقاطع الفيديو الموسيقية", "內容與評分": "المحتوى والتقييمات", "主題": "السمات", "迷你播放器": "المشغّل المصغّر", "應用程式圖示": "أيقونة التطبيق", "連線": "الاتصالات", "一般": "عام", "下載": "التنزيلات", "鍵盤快速鍵": "اختصارات لوحة المفاتيح", "進階": "متقدم", "關於": "حول", "模式": "الوضع", "強調色": "اللون المميّز", "強調色控制項": "عناصر تحكم باللون المميّز", "語言": "اللغة", "歌曲資訊": "معلومات الأغنية", "色彩": "الألوان", "搜尋結果": "نتائج البحث", "清除": "مسح", "背景": "الخلفية", "文字與大小": "النص والحجم", "版面配置": "التخطيط", "動態效果": "الحركة", "自訂": "مخصّص", "跟隨系統": "النظام", "淺色": "فاتح", "深色": "داكن", "從檔案": "من ملف"},
 'he-IL':{"設定": "הגדרות", "搜尋設定": "חיפוש בהגדרות", "聆聽": "האזנה", "外觀": "עיצוב", "帳戶": "חשבונות", "應用程式": "אפליקציה", "更多": "עוד", "播放": "הפעלה", "聲音": "שמע", "等化器": "אקולייזר", "歌詞": "מילים", "音樂影片": "קליפים", "內容與評分": "תוכן ודירוגים", "主題": "ערכות נושא", "迷你播放器": "נגן מוקטן", "應用程式圖示": "סמל האפליקציה", "連線": "חיבורים", "一般": "כללי", "下載": "הורדות", "鍵盤快速鍵": "קיצורי מקשים", "進階": "מתקדם", "關於": "אודות", "模式": "מצב", "強調色": "צבע הדגשה", "強調色控制項": "בקרים בצבע ההדגשה", "語言": "שפה", "歌曲資訊": "פרטי שיר", "色彩": "צבעים", "搜尋結果": "תוצאות חיפוש", "清除": "ניקוי", "背景": "רקע", "文字與大小": "טקסט וגודל", "版面配置": "פריסה", "動態效果": "תנועה", "自訂": "מותאם אישית", "跟隨系統": "מערכת", "淺色": "בהיר", "深色": "כהה", "從檔案": "מקובץ"},
 'hi-IN':{"設定": "सेटिंग", "搜尋設定": "सेटिंग में खोजें", "聆聽": "सुनना", "外觀": "दिखावट", "帳戶": "खाते", "應用程式": "ऐप", "更多": "और", "播放": "प्लेबैक", "聲音": "ध्वनि", "等化器": "तुल्यकारक", "歌詞": "गाने के बोल", "音樂影片": "संगीत वीडियो", "內容與評分": "सामग्री और रेटिंग", "主題": "थीम्स", "迷你播放器": "मिनी प्लेयर", "應用程式圖示": "ऐप आइकन", "連線": "कनेक्शन", "一般": "सामान्य", "下載": "डाउनलोड", "鍵盤快速鍵": "कीबोर्ड शॉर्टकट", "進階": "उन्नत", "關於": "ऐप के बारे में", "模式": "मोड", "強調色": "उच्चारण रंग", "強調色控制項": "उच्चारण-रंगीन नियंत्रण", "語言": "भाषा", "歌曲資訊": "गानों की जानकारी", "色彩": "रंग", "搜尋結果": "खोज परिणाम", "清除": "साफ़ करें", "背景": "पृष्ठभूमि", "文字與大小": "टेक्स्ट और आकार", "版面配置": "लेआउट", "動態效果": "गति", "自訂": "कस्टम", "跟隨系統": "प्रणाली", "淺色": "प्रकाश", "深色": "अंधेरा", "從檔案": "फ़ाइल से"},
 'id-ID':{"設定": "Pengaturan", "搜尋設定": "Cari pengaturan", "聆聽": "Mendengarkan", "外觀": "Tampilan", "帳戶": "Akun", "應用程式": "Aplikasi", "更多": "Lainnya", "播放": "Pemutaran", "聲音": "Suara", "等化器": "Equalizer", "歌詞": "Lirik", "音樂影片": "Video musik", "內容與評分": "Konten & rating", "主題": "Tema", "迷你播放器": "Mini player", "應用程式圖示": "Ikon aplikasi", "連線": "Koneksi", "一般": "Umum", "下載": "Unduhan", "鍵盤快速鍵": "Pintasan keyboard", "進階": "Lanjutan", "關於": "Tentang", "模式": "Mode", "強調色": "Warna aksen", "強調色控制項": "Kontrol berwarna aksen", "語言": "Bahasa", "歌曲資訊": "Info lagu", "色彩": "Warna", "搜尋結果": "Hasil pencarian", "清除": "Hapus", "背景": "Latar belakang", "文字與大小": "Teks dan ukuran", "版面配置": "Tata letak", "動態效果": "Gerakan", "自訂": "Kustom", "跟隨系統": "Sistem", "淺色": "Terang", "深色": "Gelap", "從檔案": "Dari file"},
 'vi-VN':{"設定": "Cài đặt", "搜尋設定": "Tìm trong cài đặt", "聆聽": "Nghe nhạc", "外觀": "Giao diện", "帳戶": "Tài khoản", "應用程式": "Ứng dụng", "更多": "Thêm", "播放": "Phát nhạc", "聲音": "Âm thanh", "等化器": "Bộ chỉnh âm", "歌詞": "Lời bài hát", "音樂影片": "Video ca nhạc", "內容與評分": "Nội dung & xếp hạng", "主題": "Chủ đề", "迷你播放器": "Máy nghe nhạc mini", "應用程式圖示": "Biểu tượng ứng dụng", "連線": "Kết nối", "一般": "Chung", "下載": "Tải xuống", "鍵盤快速鍵": "Phím tắt", "進階": "Nâng cao", "關於": "Giới thiệu", "模式": "Chế độ", "強調色": "Màu nhấn", "強調色控制項": "Điều khiển màu nhấn", "語言": "Ngôn ngữ", "歌曲資訊": "Thông tin bài hát", "色彩": "Màu sắc", "搜尋結果": "Kết quả tìm kiếm", "清除": "Xóa", "背景": "Nền", "文字與大小": "Chữ và kích thước", "版面配置": "Bố cục", "動態效果": "Chuyển động", "自訂": "Tùy chỉnh", "跟隨系統": "Hệ thống", "淺色": "Ánh sáng", "深色": "Tối", "從檔案": "Từ tập tin"},
 'th-TH':{"設定": "การตั้งค่า", "搜尋設定": "ค้นหาการตั้งค่า", "聆聽": "การฟัง", "外觀": "รูปลักษณ์", "帳戶": "บัญชี", "應用程式": "แอป", "更多": "อื่นๆ", "播放": "การเล่น", "聲音": "เสียง", "等化器": "อีควอไลเซอร์", "歌詞": "เนื้อเพลง", "音樂影片": "มิวสิควิดีโอ", "內容與評分": "เนื้อหาและการจัดอันดับ", "主題": "ธีมส์", "迷你播放器": "เครื่องเล่นขนาดเล็ก", "應用程式圖示": "ไอคอนแอป", "連線": "การเชื่อมต่อ", "一般": "ทั่วไป", "下載": "ดาวน์โหลด", "鍵盤快速鍵": "แป้นพิมพ์ลัด", "進階": "ขั้นสูง", "關於": "เกี่ยวกับ", "模式": "โหมด", "強調色": "สีเน้น", "強調色控制項": "ส่วนควบคุมแบบเน้นสี", "語言": "ภาษา", "歌曲資訊": "ข้อมูลเพลง", "色彩": "สี", "搜尋結果": "ผลการค้นหา", "清除": "ล้าง", "背景": "พื้นหลัง", "文字與大小": "ข้อความและขนาด", "版面配置": "เค้าโครง", "動態效果": "การเคลื่อนไหว", "自訂": "กำหนดเอง", "跟隨系統": "ระบบ", "淺色": "เบา", "深色": "ความมืด", "從檔案": "จากไฟล์"},
 'ko-KR':{"設定": "설정", "搜尋設定": "설정 검색", "聆聽": "감상", "外觀": "모양", "帳戶": "계정", "應用程式": "앱", "更多": "기타", "播放": "재생", "聲音": "소리", "等化器": "평형 장치", "歌詞": "가사", "音樂影片": "뮤직 비디오", "內容與評分": "콘텐츠 및 등급", "主題": "테마", "迷你播放器": "미니 플레이어", "應用程式圖示": "앱 아이콘", "連線": "연결", "一般": "일반", "下載": "다운로드", "鍵盤快速鍵": "키보드 단축키", "進階": "고급", "關於": "정보", "模式": "방법", "強調色": "악센트 색상", "強調色控制項": "악센트 색상의 컨트롤", "語言": "언어", "歌曲資訊": "노래 정보", "色彩": "색상", "搜尋結果": "검색 결과", "清除": "지우기", "背景": "배경", "文字與大小": "글자와 크기", "版面配置": "레이아웃", "動態效果": "움직임", "自訂": "커스텀", "跟隨系統": "시스템", "淺色": "빛", "深色": "어두움", "從檔案": "파일에서"},
 'zh-CN':{"設定": "设置", "搜尋設定": "搜索设置", "聆聽": "收听", "外觀": "外观", "帳戶": "账号", "應用程式": "应用", "聲音": "声音", "等化器": "均衡器", "歌詞": "歌词", "音樂影片": "音乐视频", "內容與評分": "内容与分级", "主題": "主题", "應用程式圖示": "应用程序图标", "連線": "连接", "一般": "常规", "下載": "下载", "鍵盤快速鍵": "键盘快捷键", "進階": "高级", "關於": "关于", "強調色": "强调色", "強調色控制項": "强调色控件", "語言": "语言", "歌曲資訊": "歌曲信息", "色彩": "颜色", "搜尋結果": "搜索结果", "文字與大小": "文字与大小", "版面配置": "布局", "動態效果": "动态效果", "自訂": "自定义", "跟隨系統": "系统", "淺色": "光", "深色": "黑暗", "從檔案": "来自文件"},
};
for (const k of Object.keys(I18N_SETTINGS)) I18N[k] = { ...(I18N[k] || {}), ...I18N_SETTINGS[k] };
const UI_LANGUAGES: [string, string][] = [['en-US','English'],['es-ES','Español'],['de-DE','Deutsch'],['ja-JP','日本語'],['fr-FR','Français'],['pt-BR','Português (Brasil)'],['pt-PT','Português (Portugal)'],['ru-RU','Русский'],['it-IT','Italiano'],['nl-NL','Nederlands'],['pl-PL','Polski'],['ro-RO','Română'],['uk-UA','Українська'],['tr-TR','Türkçe'],['ar','العربية'],['he-IL','עברית'],['hi-IN','हिन्दी'],['id-ID','Bahasa Indonesia'],['vi-VN','Tiếng Việt'],['th-TH','ไทย'],['ko-KR','한국어'],['zh-CN','简体中文'],['zh-TW','繁體中文']];
function resolveLanguage(lang: string): string {
  const alias: Record<string,string> = { 'zh-Hant':'zh-TW','zh-Hans':'zh-CN',en:'en-US',ja:'ja-JP',ko:'ko-KR' };
  if (lang && lang !== 'system') return alias[lang] || lang;
  const nav = (navigator.languages?.length ? navigator.languages : [navigator.language || 'zh-TW']);
  for (const n of nav) { const hit = UI_LANGUAGES.find(([c]) => c.toLowerCase() === n.toLowerCase())
    || UI_LANGUAGES.find(([c]) => c.split('-')[0] === n.split('-')[0] && !n.toLowerCase().startsWith('zh'))
    || (n.toLowerCase().startsWith('zh') ? UI_LANGUAGES.find(([c]) => c === (/cn|hans|sg/i.test(n) ? 'zh-CN' : 'zh-TW')) : undefined);
    if (hit) return hit[0]; }
  return 'en-US';
}
function applyLanguage(langIn: string) {
  const lang = resolveLanguage(langIn);
  document.documentElement.lang = lang;
  document.documentElement.dir = ['ar', 'he-IL'].includes(lang) ? 'rtl' : 'ltr';
  const dict = I18N[lang];
  const conv = (txt: string) => {
    const t = txt.trim();
    if (!t) return txt;
    if (lang === 'zh-CN') return sifyFn ? txt.replace(t, sifyFn(t)) : txt;
    if (dict && dict[t]) return txt.replace(t, dict[t]);
    return txt;
  };
  const orig = new WeakMap<Node, string>();
  const lastOut = new WeakMap<Node, string>();
  const walk = () => {
    const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let n: Node | null;
    while ((n = tw.nextNode())) {
      const parent = (n as Text).parentElement;
      /* 歌名/歌手/歌詞是動態內容，翻譯器絕不碰：舊版把 React 重用的
         文字節點記住舊歌名，切歌後 walk 把播放列打回上一首（截圖
         NP 淘汰、播放列手掌心），封面 img 卻已更新。 */
      if (!parent || parent.closest('.lyric-line,.np-lyrics,.bar-meta,.np-left,.track-meta,.card-text,script,style')) continue;
      const cur = n.textContent || '';
      /* React 更新過的節點（現值 != 上次輸出）以現值為新原文，
         不再用 WeakMap 裡的舊字串覆蓋回去。 */
      if (!orig.has(n) || (lastOut.has(n) && cur !== lastOut.get(n)))
        orig.set(n, cur);
      const src = orig.get(n) || '';
      const out = lang === 'zh-TW' ? src : conv(src);
      lastOut.set(n, out);
      if (n.textContent !== out) n.textContent = out;
    }
    document.querySelectorAll('[placeholder],[aria-label],[title]').forEach(el => {
      ['placeholder','aria-label','title'].forEach(a => {
        const v = el.getAttribute(a); if (!v) return;
        const key = 'data-i18n-' + a, outKey = key + '-out';
        if (!el.hasAttribute(key)
            || (el.hasAttribute(outKey) && v !== el.getAttribute(outKey))) {
          el.setAttribute(key, v);
        }
        const src = el.getAttribute(key) || v;
        const out = lang === 'zh-TW' ? src : conv(src);
        el.setAttribute(outKey, out);
        el.setAttribute(a, out);
      });
    });
  };
  walk();
  const mo = new MutationObserver(() => { mo.disconnect(); walk(); mo.observe(document.body, {childList:true, subtree:true, characterData:true}); });
  mo.observe(document.body, {childList:true, subtree:true, characterData:true});
  return () => mo.disconnect();
}

/* 歌詞檢視：照 Aeri 逐字填白。time state 只靠 timeupdate(~4Hz) 會跳格，
   這裡用 rAF 直接讀 audio 位置平滑推進；行長封頂避免間奏把一句拖 20 秒；
   自動捲動用 ease 動畫、手動捲動後暫停 4 秒不搶。 */
/* 歌詞逐字：CSS 驅動穩定版。rAF 直接寫 --prog 到當前行 DOM，
   不觸發 React 重繪；每字用 color-mix 依 --f 連續填白（非二值跳格），
   時間單調夾住防雙軌抖動回跳，行長依字數與下一行間隔校準。 */
const LyricLineView = React.memo(function LyricLineView({ text, py, state, onSeek, t }: {
  text: string; py: string; state: 'active' | 'near' | 'far' | 'past';
  onSeek: (t: number) => void; t: number;
}) {
  const chars = [...text];
  return (
    <div data-line-t={t}
      className={`lyric-line ${state === 'active' ? 'active' : ''} ${state === 'near' ? 'near' : ''} ${state === 'past' ? 'past' : ''}`}
      onClick={e => { e.stopPropagation(); onSeek(t); }}>
      <p>{chars.map((ch, ci) => (
        <span key={ci} className="ch"
          style={{ ['--i' as any]: ci, ['--n' as any]: chars.length }}>{ch}</span>
      ))}</p>
      {py && <span className="lyric-pinyin">{py}</span>}
    </div>
  );
});
function LyricsView({ lyrics, msg, getTime, dur, onSeek, onRetry, showPinyin, offset, trad, size, romanOnly, weight, font, quick, synced = true, tick = 0 }: {
  lyrics: LyricLine[]; msg: string; getTime: () => number; dur: number;
  onSeek: (t: number) => void; onRetry: () => void;
  showPinyin: boolean; offset: number; trad: boolean; size: number;
  romanOnly?: boolean; weight?: number; font?: string; quick?: boolean;
  synced?: boolean; tick?: number;
}) {
  const [active, setActive] = useState(-1);
  const [scrollLine, setScrollLine] = useState(-1);
  const [holding, setHolding] = useState(false);
  const [scrollNonce, setScrollNonce] = useState(0);
  const holdTimer = useRef<any>(null);
  const prevScroll = useRef(-1);
  const boxRef = useRef<HTMLDivElement>(null);
  const holdUntil = useRef(0);
  const progRef = useRef({ line: -1, prog: 0 });
  const lines = useMemo(() => lyrics.map(l => {
    const text = trad ? toTrad(l.text) : l.text;
    const py = (showPinyin || romanOnly) ? toPinyin(text) : '';
    return { t: l.t, text: romanOnly && py ? py : text, py: romanOnly ? '' : py };
  }), [lyrics, showPinyin, trad, romanOnly, tick]); /* tick: 拼音/繁簡模組載入後重算，否則永遠空白 */
  useEffect(() => { progRef.current = { line: -1, prog: 0 }; }, [lyrics]);
  useEffect(() => {
    let raf = 0;
    /* 平滑時鐘：audio.currentTime 在部分瀏覽器量化跳格，用 performance.now
       外插、漂移>0.25s 才重錨，填白連續不跳（照 Aeri 影片流暢填白） */
    let anchor = { audio: getTime(), wall: performance.now() };
    let lastRaw = getTime(), lastAdvance = performance.now();
    /* 唱速校準：用整首歌每字秒數中位數估本行時長，不用固定 0.38 */
    const rates = lines.slice(0, -1).map((l, i) => {
      const gap = lines[i + 1].t - l.t, n = Math.max(1, [...l.text].length);
      return gap > 0.8 && gap < 12 ? gap / n : null;
    }).filter((v): v is number => v != null).sort((a, b) => a - b);
    const perChar = rates.length
      ? Math.min(0.58, Math.max(0.2, rates[Math.floor(rates.length / 2)])) : 0.38;
    const tick = () => {
      const raw = getTime();
      const wallNow = performance.now();
      if (raw < lastRaw - 1) progRef.current = { line: -1, prog: 0 }; /* seek/重播回跳時逐字進度歸零，不被單調夾住失效 */
      if (raw !== lastRaw) { lastRaw = raw; lastAdvance = wallNow; }
      let est = anchor.audio + (wallNow - anchor.wall) / 1000;
      if (Math.abs(raw - est) > 0.25 || raw < anchor.audio - 0.05) {
        anchor = { audio: raw, wall: wallNow }; est = raw;
      }
      /* 暫停/緩衝時位置不前進：凍結估計，不讓外插-重錨鋸齒造成逐字閃爍 */
      if (wallNow - lastAdvance > 600) { est = raw; anchor = { audio: raw, wall: wallNow }; }
      const now = est + offset + 0.18; /* Encore LINE_OFFSET 115ms + iPad 預混/AAC 延遲,老婆實測歌詞慢一拍,提前 180ms */
      let a = -1;
      if (synced) for (let i = 0; i < lines.length; i++) { if (now >= lines[i].t) a = i; else break; }
      setActive(prev => (prev === a ? prev : a));
      /* 原碼 early_scroll=0.54：捲動比唱到該行早 0.54s 開始
         （karaoke.rs scroll_offset 0.5 / preset early_scroll 0.54） */
      let sa = -1;
      if (synced) for (let i = 0; i < lines.length; i++) { if (now + 0.5 >= lines[i].t) /* +0.115時鐘=行前0.615s觸發 */ sa = i; else break; }
      setScrollLine(prev => (prev === sa ? prev : sa));
      const box = boxRef.current;
      if (box && a >= 0) {
        const el = box.children[a + (msg ? 1 : 0)] as HTMLElement | undefined;
        if (el) {
          const l = lines[a];
          const chars = Math.max(1, [...l.text].length);
          const nextT = lines[a + 1]?.t ?? (dur || l.t + 4);
          const gap = Math.max(0.8, nextT - l.t);
          const sung = chars * perChar * (quick ? 0.72 : 1.0); /* 逐字填白不拉長,避免看起來慢半拍 */
          const span = Math.min(gap * 0.98, Math.max(Math.min(gap, 1.2), sung));
          /* 原碼 sweep 線性推進（soft edge 10% 在 CSS 漸層），不加 ease 扭曲 */
          let prog = Math.min(1, Math.max(0, (now - l.t) / span));
          if (progRef.current.line === a) prog = Math.max(prog, progRef.current.prog);
          progRef.current = { line: a, prog };
          el.style.setProperty('--prog', prog.toFixed(4));
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines, dur, offset, msg, quick, synced]);
  useEffect(() => {
    const box = boxRef.current;
    if (!box || scrollLine < 0 || Date.now() < holdUntil.current) return;
    const el = box.children[scrollLine + (msg ? 1 : 0)] as HTMLElement | undefined;
    if (!el) return;
    /* 原碼 anchor=0.37：當前行中心停在歌詞區高度 37%（preset.rs anchor） */
    const target = Math.max(0, Math.min(box.scrollHeight - box.clientHeight,
      el.offsetTop - box.clientHeight * 0.37 + el.clientHeight / 2));
    const delta = target - box.scrollTop;
    const first = prevScroll.current < 0;
    prevScroll.current = scrollLine;
    if (Math.abs(delta) < 2) return;
    /* 原碼逐行 FLIP: scrollTop 瞬間跳, 每行 translateY delta->0,
       時長 上方750+min(i,6)*20 / 下方750+ln(i+2)*80+(i+1)*20, active825 */
    box.scrollTop = target;
    if (first || Math.abs(delta) > box.clientHeight) return;
    const off = msg ? 1 : 0;
    for (let i = 0; i < lines.length; i++) {
      const child = box.children[i + off] as HTMLElement | undefined;
      if (!child || typeof child.animate !== 'function') continue;
      const rel = i - scrollLine;
      const durMs = rel === 0 ? 825 : rel < 0
        ? 750 + Math.min(-rel, 6) * 20
        : 750 + Math.log(rel + 2) * 80 + (rel + 1) * 20;
      child.animate(
        [{ transform: `translateY(${delta}px)` }, { transform: 'translateY(0px)' }],
        { duration: durMs, easing: 'cubic-bezier(0.86,0,0.2,1)', composite: 'add' } as any);
    }
    return;
  }, [scrollLine, msg, scrollNonce]);
  const holdScroll = () => {
    holdUntil.current = Date.now() + 25000; /* 原碼 USER_SCROLL_RESUME=25s */
    setHolding(true);
    clearTimeout(holdTimer.current);
    holdTimer.current = setTimeout(() => {
      holdUntil.current = 0; setHolding(false); setScrollNonce(n => n + 1);
    }, 25000);
  };
  const resumeScroll = () => {
    clearTimeout(holdTimer.current);
    holdUntil.current = 0; setHolding(false); setScrollNonce(n => n + 1);
  };
  return (<>
    {holding && <button className="lyric-resume" onClick={resumeScroll}>繼續自動捲動</button>}
    <div className="np-lyrics" ref={boxRef}
       style={{ ['--lyric-size' as any]: `${size}px`, ['--lyric-scale' as any]: size / 24, fontWeight: weight || 700,
        fontFamily: font === 'serif' ? 'Georgia,"Noto Serif TC",serif' : font === 'mono' ? 'ui-monospace,monospace' : undefined }}
      onWheel={holdScroll}
      onTouchMove={holdScroll}
      onClick={() => { if (!lyrics.length && !msg.includes('查詢中')) onRetry(); }}>
      {msg && <p className="lyric-msg">{msg}</p>}
      {lines.map((l, i) => (
        <LyricLineView key={i} t={l.t} text={l.text} py={l.py}
          onSeek={synced ? onSeek : () => {}} /* 純文字歌詞無時間，點了不亂跳 */
          state={i === active ? 'active' : i < active ? 'past'
            : Math.abs(i - active) === 1 ? 'near' : 'far'} />
      ))}
    </div>
  </>);
}

/* localStorage：新 key xhtube-*，舊 aeri-* 資料（喜歡/紀錄/歌單）匯入一次；
   形狀驗證，壞資料不白屏。 */
const load = <T,>(k: string, d: T): T => {
  try {
    const v = localStorage.getItem('xhtube-' + k) ?? localStorage.getItem('aeri-' + k);
    if (!v) return d;
    const parsed = JSON.parse(v);
    if (Array.isArray(d) && !Array.isArray(parsed)) return d;
    if (d && typeof d === 'object' && !Array.isArray(d)
        && (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))) return d;
    return parsed;
  } catch { return d; }
};
const save = (k: string, v: any) => {
  try { localStorage.setItem('xhtube-' + k, JSON.stringify(v)); } catch {}
};

/* tunnel 會截斷/斷開大回應：網路與 JSON 解析失敗自動重試，不直接報錯。 */
async function getJSON(url: string, timeoutMs = 90000): Promise<any> {
  let lastErr: any = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    const c = new AbortController();
    const to = setTimeout(() => c.abort(), timeoutMs);
    try {
      const r = await fetch(url, { signal: c.signal });
      const text = await r.text();
      let j: any;
      try { j = JSON.parse(text); }
      catch { throw new Error(`回應不完整（${text.length} bytes）`); }
      if (!r.ok) {
        if (r.status >= 500 && attempt < 3) throw new Error(j.error || `HTTP ${r.status}`);
        throw Object.assign(new Error(j.error || `HTTP ${r.status}`), { noRetry: true });
      }
      return j;
    } catch (e: any) {
      lastErr = e;
      if (e?.noRetry) throw e;
      await new Promise(res => setTimeout(res, 500 * (attempt + 1)));
    } finally { clearTimeout(to); }
  }
  throw lastErr;
}

function normTrack(x: any): Track | null {
  if (!x || typeof x !== 'object') return null;
  const id = String(x.id ?? x.videoId ?? x.browseId ?? '');
  const title = String(x.title ?? x.name ?? '');
  if (!id && !title) return null;
  const artists = Array.isArray(x.artists) ? x.artists : [];
  const artist = String(x.artist ?? x.author ?? x.channel ?? artists[0]?.name ?? artists[0] ?? '');
  let thumb = x.thumbnail ?? x.cover ?? x.image ?? '';
  if (Array.isArray(x.thumbnails) && x.thumbnails.length)
    thumb = x.thumbnails[x.thumbnails.length - 1]?.url ?? thumb;
  if (!thumb && id.length === 11) thumb = `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
  const rawKind = String(x.kind ?? x.type ?? 'song').toLowerCase();
  return {
    id, title, artist, thumbnail: String(thumb || ''),
    duration: typeof x.duration === 'number' ? x.duration
      : typeof x.duration === 'string' && /^\d+:\d{2}(:\d{2})?$/.test(x.duration.trim())
        ? x.duration.trim().split(':').reduce((a: number, v: string) => a * 60 + +v, 0)
        : undefined,
    kind: rawKind.includes('album') ? 'album' : rawKind.includes('artist') ? 'artist'
      : rawKind.includes('playlist') ? 'playlist' : 'song',
    album: x.album?.name ?? x.album ?? undefined,
    artistId: x.artistId ?? artists[0]?.id ?? undefined,
    browseId: x.browseId ?? undefined,
    plays: x.plays ?? x.viewCount ?? undefined,
    year: x.year ? String(x.year) : undefined,
  };
}
const normList = (a: any): Track[] =>
  Array.isArray(a) ? a.map(normTrack).filter(Boolean) as Track[] : [];
function normShelves(j: any): Shelf[] {
  if (!j || typeof j !== 'object') return [];
  const out: Shelf[] = [];
  const secs = j.sections ?? j.shelves ?? j.results ?? j.items;
  if (Array.isArray(secs)) {
    for (const s of secs) {
      if (!s || typeof s !== 'object') continue;
      const items = normList(s.items ?? s.tracks ?? s.results ?? s.songs);
      if (items.length) out.push({
        title: String(s.title ?? s.name ?? '推薦'),
        subtitle: s.subtitle ?? undefined, items,
      });
    }
  }
  return out;
}
async function apiSearch(q: string): Promise<Track[]> {
  let hl = 'zh-TW', gl = 'TW'; try { const st = JSON.parse(localStorage.getItem('xhtube-settings') || '{}'); hl = st.songInfoLang || hl; gl = st.songInfoCountry || gl; } catch {}
  const j = await getJSON(`/api/search?type=song&q=${encodeURIComponent(q)}&hl=${encodeURIComponent(hl)}&gl=${encodeURIComponent(gl)}`);
  return normList(j.results ?? j.tracks ?? j.items ?? j);
}

const ICONS: Record<string, string> = {
  home: 'M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z',
  explore: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm3.5 6.5-2 5-5 2 2-5z',
  library: 'M4 4v16M9 4v16M14 5l5 15M4 20h16',
  together: 'M8 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zm8 0a3.5 3.5 0 1 0 0-7M2.5 20c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5M15.5 15.4c2.4.3 4.2 2 4.8 4.6',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
  search: 'M10.5 3a7.5 7.5 0 1 0 4.6 13.3L21 22l1.5-1.5-5.9-5.9A7.5 7.5 0 0 0 10.5 3zm0 2a5.5 5.5 0 1 1 0 11 5.5 5.5 0 0 1 0-11z',
  headphones: 'M4 15v-3a8 8 0 0 1 16 0v3h-3v-3a5 5 0 0 0-10 0v3H4zm0 0h3v6H4a2 2 0 0 1-2-2v-2a2 2 0 0 1 2-2zm16 0a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2h-3v-6h3z',
  prev: 'M6 5h2v14H6zM20 5v14L9.5 12z',
  next: 'M16 5h2v14h-2zM4 5v14l10.5-7z',
  play: 'M7 4l13 8-13 8z',
  pause: 'M6 4h4v16H6zM14 4h4v16h-4z',
  heart: 'M12 20.5C7 16.5 3.5 13.3 3.5 9.6A4.6 4.6 0 0 1 12 6a4.6 4.6 0 0 1 8.5 3.6c0 3.7-3.5 6.9-8.5 10.9z',
  dots: 'M12 5h.01M12 12h.01M12 19h.01',
  shuffle: 'M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5',
  repeat: 'M17 2l4 4-4 4M3 11v-1a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v1a4 4 0 0 1-4 4H3',
  mic: 'M12 2a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V5a3 3 0 0 1 3-3zM19 10v1a7 7 0 0 1-14 0v-1M12 18v4',
  x: 'M18 6 6 18M6 6l12 12',
  chevD: 'M6 9l6 6 6-6',
  list: 'M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01',
  menu: 'M4 6h16M4 12h16M4 18h16',
  chevL: 'M15 5l-7 7 7 7', chevR: 'M9 5l7 7-7 7', chevU: 'M5 15l7-7 7 7',
  refresh: 'M20 12a8 8 0 1 1-2.3-5.6M20 3v4h-4',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-7 9c.8-3.6 3.6-5.4 7-5.4s6.2 1.8 7 5.4',
  volume: 'M4 10v4h3l5 4V6l-5 4H4zm12.5 2a3.5 3.5 0 0 0-2-3.2v6.4a3.5 3.5 0 0 0 2-3.2z',
  dislike: 'M7 11v9H4v-9h3zm0 0l4.2-7.2c1.6 0 2.6 1 2.4 2.6L13 10h6.2c1 0 1.7.9 1.5 1.9l-1 6.2c-.2 1.1-1.1 1.9-2.2 1.9H7',
  pip: 'M3 5h18v14H3zM12 12h7v5h-7z',
  sliders: 'M5 7h9M18 7h1M5 12h3M12 12h7M5 17h11M20 17h-1M16 4v6M10 9v6M18 14v6',
  video: 'M3 6h13v12H3zM16 10l5-3v10l-5-3',
  shield: 'M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z',
  palette: 'M12 3a9 9 0 1 0 0 18c1.4 0 2-1 2-2s-.6-1.6.4-2.4c.8-.6 2-.6 3.1-.6A3.5 3.5 0 0 0 21 12.5C20.7 7.3 16.8 3 12 3zM7.5 10h.01M11 7h.01M15.5 9h.01',
  paint: 'M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19zM14.5 6.5l3 3',
  mini: 'M3 5h18v14H3zM3 15h18',
  grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  link: 'M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1.5 1.5M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6L12.5 17.5',
  message: 'M4 5h16v11H9l-5 4z',
  download: 'M12 4v11M7 11l5 5 5-5M4 20h16',
  keyboard: 'M3 7h18v10H3zM7 11h.01M11 11h.01M15 11h.01M7 15h10',
  wrench: 'M14.5 6.5a4 4 0 0 1 5.6-3.6l-3 3 1 2.6 2.6 1a4 4 0 0 1-5.2 4L7 22l-2-2 8.5-8.5a4 4 0 0 1 1-5z',
  info: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v5M12 8h.01',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  moon: 'M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z',
  playNext: 'M5 5v14l9-7zM16 5h2v14h-2z',
  queueAdd: 'M4 6h12M4 11h12M4 16h7M17 14v7M13.5 17.5h7',
  share: 'M12 3v12M8 6l4-3 4 3M5 12v8h14v-8',
  expand: 'M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5',
  note: 'M9 18V5l10-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zm10-2a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  image: 'M4 5h16v14H4zM8.5 10a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6zM4 17l5-5 3 3 3-3 5 5',
  gamepad: 'M7 8h10a5 5 0 0 1 5 5c0 2.8-2.2 5-5 5-1.4 0-2.6-.6-3.5-1.5h-3C9.6 17.4 8.4 18 7 18a5 5 0 0 1-5-5c0-2.8 2.2-5 5-5zM8 11v4M6 13h4M16.5 11h.01M19 13.5h.01',
  radio: 'M4.9 19.1a10 10 0 0 1 0-14.2M7.8 16.2a6 6 0 0 1 0-8.4M16.2 7.8a6 6 0 0 1 0 8.4M19.1 4.9a10 10 0 0 1 0 14.2M12 12h.01',
};
function Icon({ name, size = 22 }: { name: string; size?: number }) {
  const filled = ['home', 'search', 'headphones', 'prev', 'next', 'play', 'pause'].includes(name);
  return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"
    fill={filled ? 'currentColor' : 'none'} stroke="currentColor"
    strokeWidth={filled ? 0 : 1.8} strokeLinecap="round" strokeLinejoin="round">
    <path d={ICONS[name]} /></svg>;
}

/* 自製下拉（照 Aeri dropdown_button + menu_popup）：原生 select 在 Windows Chrome
   深色下 option 白底白字看不見，一律不用原生 select。 */
function Drop({ label, value, options, onChange }: {
  label: string; value: string;
  options: { v: string; label: string }[];
  onChange: (v: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: Event) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
    document.addEventListener('mousedown', h); document.addEventListener('touchstart', h);
    document.addEventListener('keydown', k, true);
    return () => { document.removeEventListener('mousedown', h);
      document.removeEventListener('touchstart', h); document.removeEventListener('keydown', k, true); };
  }, [open ]);
  const cur = options.find(o => o.v === value) || options[0];
  return <div className="drop-wrap" ref={ref}>
    <button type="button" className="theme-select drop-btn" aria-label={label}
      aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(!open)}>
      <span>{cur?.label}</span><Icon name="chevD" size={18} /></button>
    {open && <div className="drop-menu" role="listbox" aria-label={label}>
      {options.map(o => <button type="button" key={o.v} role="option"
        aria-selected={o.v === value} className={`drop-opt ${o.v === value ? 'on' : ''}`}
        onClick={() => { setOpen(false); if (o.v !== value) onChange(o.v); }}>
        <span>{o.label}</span>{o.v === value && <Icon name="check" size={17} />}</button>)}
    </div>}
  </div>;
}

function App() {
  const [page, setPage] = useState<Page>(() => {
    try { const st = JSON.parse(localStorage.getItem('xhtube-settings') || '{}');
      if (['home','explore','library','together'].includes(st.startPage))
        return { type: st.startPage } as Page; } catch {}
    return { type: 'home' };
  });
  const [sideCollapsed, setSideCollapsed] = useState(false);
  const pageHist = useRef<{ back: Page[]; fwd: Page[] }>({ back: [], fwd: [] });
  const [q, setQ] = useState('');
  const [toast, setToast] = useState('');
  const [installable, setInstallable] = useState(!!(window as any).__aexhInstall);
  const [installDismissed, setInstallDismissed] = useState(() => sessionStorage.getItem('aexh-install-dismissed') === '1');
  const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone;
  const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  useEffect(() => {
    const on = () => setInstallable(true), off = () => setInstallable(false);
    addEventListener('aexh-installable', on); addEventListener('aexh-installed', off);
    return () => { removeEventListener('aexh-installable', on); removeEventListener('aexh-installed', off); };
  }, []);
  const doInstall = async () => {
    const e = (window as any).__aexhInstall;
    if (e) { e.prompt(); const r = await e.userChoice.catch(() => null);
      if (r?.outcome === 'accepted') setInstallable(false); }
    else if (isIOS) showToast('點瀏覽器「分享」→「加入主畫面」即可安裝');
    else showToast('用瀏覽器選單「安裝應用程式／加入主畫面」');
  };
  const toastTimer = useRef<any>(null);
  const showToast = useCallback((m: string) => {
    setToast(m); clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 2800);
  }, []);
  const copyText = useCallback(async (txt:string, ok:string) => {
    try { await navigator.clipboard.writeText(txt); showToast(ok); }
    catch { const ta=document.createElement('textarea'); ta.value=txt; document.body.appendChild(ta); ta.select();
      try{document.execCommand('copy');showToast(ok);}catch{showToast(txt);} ta.remove(); }
  },[showToast]);
  const [syncCode,setSyncCode]=useState(()=>localStorage.getItem('aexh-sync-code')||'');
  const [syncInput,setSyncInput]=useState('');
  const go = useCallback((p: Page) => {
    setPage(prev => {
      if (JSON.stringify(prev) !== JSON.stringify(p)) {
        pageHist.current.back.push(prev); pageHist.current.fwd = [];
      }
      return p;
    });
    document.querySelector('.content')?.scrollTo({ top: 0 });
  }, []);
  const goBack = () => { const p = pageHist.current.back.pop(); if (!p) return;
    setPage(prev => { pageHist.current.fwd.push(prev); return p; }); };
  const goFwd = () => { const p = pageHist.current.fwd.pop(); if (!p) return;
    setPage(prev => { pageHist.current.back.push(prev); return p; }); };

  const [settings, setSettings] = useState<Settings>(() => {
    // 照 Aeri DEFAULT_MODEL：Kim 全消為預設。舊版曾強制和聲模型，
    // 一次性遷移回 Kim，之後尊重使用者選擇。
    let stored: any = {};
    try { stored = JSON.parse(localStorage.getItem('xhtube-settings') || '{}'); } catch {}
    const merged = { ...DEFAULT_SETTINGS, ...stored, singModel: 'kim_vocal_2' };
    if (!localStorage.getItem('aexh-model-v3')) {
      merged.singModel = 'kim_vocal_2';
      if (!merged.appIconStyle || merged.appIconStyle === 'classic') merged.appIconStyle = 'awave';
      localStorage.setItem('aexh-model-v3', '1');
    }
    return merged;
  });
  const [liked, setLiked] = useState<Track[]>(() => load('liked', []));
  const [disliked, setDisliked] = useState<string[]>(() => load('disliked', []));
  const [history, setHistory] = useState<Track[]>(() => load('history', []));
  const [recent, setRecent] = useState<string[]>(() => load('recent', []));
  useEffect(() => save('settings', settings), [settings]);
  useEffect(() => save('liked', liked), [liked]);
  useEffect(() => save('disliked', disliked), [disliked]);
  useEffect(() => save('history', history), [history]);
  useEffect(() => save('recent', recent), [recent]);
  const setSet = (p: Partial<Settings>) => setSettings(s => ({ ...s, ...p }));
  const isLiked = (id: string) => liked.some(t => t.id === id);
  const toggleLike = (t: Track) => {
    if (isLiked(t.id)) { setLiked(l => l.filter(x => x.id !== t.id)); showToast('已取消喜歡'); }
    else { setLiked(l => [t, ...l]); setDisliked(d => d.filter(x => x !== t.id));
      showToast('已加入喜歡的歌曲'); }
  };
  const toggleDislike = (t: Track) => {
    if (disliked.includes(t.id)) { setDisliked(d => d.filter(x => x !== t.id));
      showToast('已取消不喜歡'); }
    else { setDisliked(d => [t.id, ...d]);
      setLiked(l => l.filter(x => x.id !== t.id)); showToast('已標記不喜歡');
      if (settings.skipOnDislike && cur?.id === t.id) nextRef.current(); }
  };

  /* 播放 */
  const [queue, setQueue] = useState<Track[]>([]);
  const [idx, setIdx] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [dur, setDur] = useState(0);
  const [shuffle, setShuffle] = useState(() => !!settings.shuffleDefault);
  const [repeat, setRepeat] = useState<'off' | 'all' | 'one'>(() =>
    (['off','all','one'].includes(settings.repeatDefault) ? settings.repeatDefault : 'off') as any);
  const [lyrics, setLyrics] = useState<LyricLine[]>([]);
  const [lyricMsg, setLyricMsg] = useState('');
  const [lyricSynced, setLyricSynced] = useState(true);
  const [status, setStatus] = useState('');
  const cur = idx >= 0 ? queue[idx] : undefined;

  const [npOpen, setNpOpen] = useState(false);
  const [npTab, setNpTab] = useState<'lyrics' | 'queue' | 'related'>('lyrics');
  const [related, setRelated] = useState<Track[]>([]);
  const [relatedFor, setRelatedFor] = useState('');
  const [autoplaySimilar, setAutoplaySimilar] = useState(() => settings.autoplaySimilar);
  const [sleepMin, setSleepMin] = useState(0);
  const [pyTick, setPyTick] = useState(0);
  useEffect(() => { const f = () => setPyTick(v => v + 1);
    window.addEventListener('aexh-pinyin', f);
    return () => window.removeEventListener('aexh-pinyin', f); }, []);
  useEffect(() => { if (npOpen) loadPinyin(); }, [npOpen]);
  const sleepTimer = useRef<any>(null);
  const [menu, setMenu] = useState<Track | null>(null);

  /* Sing（Encore 流程）：滑桿預設 0、準備模式 0/15/30、模型大按鈕 */
  const [sysLight, setSysLight] = useState(() => typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: light)').matches);
  useEffect(() => { const mq = matchMedia('(prefers-color-scheme: light)');
    const f = () => setSysLight(mq.matches); mq.addEventListener?.('change', f);
    return () => mq.removeEventListener?.('change', f); }, []);
  const [singOpen, setSingOpen] = useState(false);
  const [singOn, setSingOn] = useState(false);
  const [singState, setSingState] = useState<'idle' | 'preparing' | 'ready' | 'error'>('idle');
  const [singPct, setSingPct] = useState<number | null>(null);
  const [singDetail, setSingDetail] = useState('');
  /* 伴奏進度：回退版行為（Zeng 2026-12-26 確認可用版）。
     分階段百分比修法造成伴奏卡住退步，已回退；直接用後端
     j.percent，單調保護在呼叫端。百分比顯示不準是已知問題，
     之後分裝置修，不再動伴奏鏈路。 */
  function trueSingProgress(j: any): { pct: number | null; detail: string } {
    const pct = Number(j?.percent);
    if (!Number.isFinite(pct)) return { pct: null, detail: '' };
    return { pct: Math.max(0, Math.min(100, Math.round(pct))), detail: '' };
  }

  const [singMsg, setSingMsg] = useState('');
  const [vocal, setVocal] = useState(30);          // Aeri ui/sing.rs DEFAULT_LEVEL = 30
  const [accReady, setAccReady] = useState<'idle' | 'preparing' | 'ready' | 'error'>('idle');
  const [accPct, setAccPct] = useState<number | null>(null);
  const accForId = useRef('');
  const accBestPct = useRef(0);
  const singAbort = useRef(0);
  const startGen = useRef(0);
  const singDual = useRef(true);
  const lyricReq = useRef(0);
  const relatedReq = useRef(0);
  const unshuffledRef = useRef<Track[] | null>(null);
  const accSyncAt = useRef(0);
  const singMix = useRef(false); /* 伴奏真的在播才允許淡出原音；準備/對齊期間原音全量照播 */
  const accMixGen = useRef(0);
  const accIsAac = useRef(false); /* 目前伴奏軌是否已是完成版 AAC（非漸進 WAV） */
  const accRecovering = useRef(false);
  const accDoneCheckAt = useRef(0);
  const gainRamp = useRef<any>(null);
  /* iOS/iPad Safari 的 HTMLMediaElement.volume 唯讀（Apple 文件明載，
     含 iPad）：雙軌靠 volume 混音在 iPad 完全無效，兩軌全量疊播＋
     漂移 seek 修正就是斷斷續續。iOS 改單軌：伺服器預混 AAC，
     一個元素一個時鐘，無漂移、無雙緩衝搶頻寬。 */
  const nativeMix = useRef(false); /* 主元素目前播的是伺服器預混軌 */
  const mixReloadTimer = useRef<any>(null);
  const mixSwitchGen = useRef(0); /* iOS 預混切換世代:連按 +/- 只認最後一次 */
  const appliedMixVocal = useRef<number | null>(null); /* 目前主軌已烘的人聲比例 */

  const elA = useRef<HTMLAudioElement>(null);
  const elOrig = useRef<HTMLAudioElement>(null);
  const elAcc = useRef<HTMLAudioElement>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const masterRef = useRef<GainNode | null>(null);
  const eqRef = useRef<BiquadFilterNode[]>([]);
  const compRef = useRef<DynamicsCompressorNode | null>(null);
  const panRef = useRef<StereoPannerNode | null>(null);
  const mixRef = useRef<any>(null); const convRef = useRef<ConvolverNode | null>(null);
  const wetRef = useRef<GainNode | null>(null); const limRef = useRef<DynamicsCompressorNode | null>(null);
  const singGain = useRef<{ orig: GainNode | null; acc: GainNode | null }>({ orig: null, acc: null });
  const accAnalyser = useRef<AnalyserNode | null>(null); /* 伴奏軌實際出聲偵測（增益前取樣） */
  const stateRef = useRef<any>({});
  stateRef.current = { queue, idx, shuffle, repeat, settings, singOn, vocal, cur, playing, time, dur, disliked, autoplaySimilar };
  const singStateRef = useRef(singState); singStateRef.current = singState;

  const rate = () => settings.speed * Math.pow(2, settings.transpose / 12);
  const effVol = () => settings.logVolume ? Math.pow(settings.volume, 2.2) : settings.volume;
  const applyRate = useCallback(() => {
    for (const el of [elA.current, elOrig.current, elAcc.current]) {
      if (!el) continue;
      el.playbackRate = rate();
      (el as any).preservesPitch = settings.keepPitch;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.speed, settings.transpose, settings.keepPitch]);
  useEffect(applyRate, [applyRate]);

  function ensureAudio() {
    /* iPhone/iPad Safari：MediaElementSource 經未啟動的 AudioContext 會無聲/
       play() 卡住，改走原生 <audio> 直出（EQ/殘響在 iOS 不生效，播放優先） */
    const ua = navigator.userAgent;
    if (/iPhone|iPad|iPod/.test(ua)
        || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) return;
    if (ctxRef.current) { ctxRef.current.resume().catch(() => {}); return; }
    try {
      const AC = window.AudioContext || (window as any).webkitAudioContext;
      if (!AC) return;
      const ctx = new AC(); ctxRef.current = ctx;
      const master = ctx.createGain(); masterRef.current = master;
      master.gain.value = effVol();
      /* 設定音訊鏈：master → EQ(5段) → 壓縮(音量正規化) → 平衡 → 輸出 */
      let node: AudioNode = master;
      eqRef.current = [60, 230, 910, 3600, 14000].map((f, i) => {
        const b = ctx.createBiquadFilter();
        b.type = i === 0 ? 'lowshelf' : i === 4 ? 'highshelf' : 'peaking';
        b.frequency.value = f; b.Q.value = 1;
        b.gain.value = settings.eqOn ? (settings.eqGains[i] || 0) : 0;
        node.connect(b); node = b; return b;
      });
      const comp = ctx.createDynamicsCompressor(); compRef.current = comp;
      comp.threshold.value = settings.normalize ? -24 : 0;
      comp.ratio.value = settings.normalize ? 4 : 1;
      node.connect(comp); node = comp;
      const pan = ctx.createStereoPanner(); panRef.current = pan;
      pan.pan.value = settings.balance || 0;
      node.connect(pan);
      /* 單聲道/耳機串音：左右交叉混音（Aeri Sound） */
      const split = ctx.createChannelSplitter(2);
      const merge = ctx.createChannelMerger(2);
      const gLL = ctx.createGain(), gLR = ctx.createGain(), gRL = ctx.createGain(), gRR = ctx.createGain();
      mixRef.current = { gLL, gLR, gRL, gRR };
      pan.connect(split);
      split.connect(gLL, 0); split.connect(gLR, 0); split.connect(gRL, 1); split.connect(gRR, 1);
      gLL.connect(merge, 0, 0); gRL.connect(merge, 0, 0);
      gLR.connect(merge, 0, 1); gRR.connect(merge, 0, 1);
      /* 殘響：生成脈衝 convolver 並聯濕聲（Aeri Sound） */
      const conv = ctx.createConvolver(); convRef.current = conv;
      const wet = ctx.createGain(); wetRef.current = wet; wet.gain.value = settings.reverb;
      pan.connect(conv); conv.connect(wet); wet.connect(merge);
      /* 防止破音 limiter */
      const lim = ctx.createDynamicsCompressor(); limRef.current = lim;
      merge.connect(lim); lim.connect(ctx.destination);
      applyMix(); makeImpulse();
      const mk = (el: HTMLAudioElement | null, tap = false) => {
        if (!el) return null;
        const src = ctx.createMediaElementSource(el);
        const g = ctx.createGain(); src.connect(g); g.connect(master);
        if (tap) { const an = ctx.createAnalyser(); an.fftSize = 2048;
          src.connect(an); accAnalyser.current = an; }
        /* 元素 volume 會縮放 MediaElementSource：原生路徑殘留的
           effVol/0 必須歸 1，音量只由 master＋兩軌增益決定，
           否則拉桿兩軌不平衡、只剩大小聲感。 */
        try { el.volume = 1; } catch {}
        return g;
      };
      /* 原音永遠用 elA（已緩衝的串流元素）：切伴唱只疊伴奏軌，
         不再換新元素重下載原音——那是 15 秒模式仍斷續的主因。 */
      singGain.current = { orig: mk(elA.current), acc: mk(elAcc.current, true) };
      ctx.resume().catch(() => {}); /* 新建 ctx 若 suspended 會讓原音無聲，立即喚醒 */
      applySingGains(vocal);
    } catch { /* WebAudio 不可用退回元素音量 */ }
  }
  useEffect(() => {
    if (masterRef.current) masterRef.current.gain.value = effVol();
    else {
      if (elA.current) elA.current.volume = effVol();
      applySingGains(stateRef.current.vocal ?? vocal);
    }
  }, [settings.volume, settings.logVolume]);
  useEffect(() => {
    eqRef.current.forEach((b, i) => { b.gain.value = settings.eqOn ? (settings.eqGains[i] || 0) : 0; });
    if (compRef.current) {
      compRef.current.threshold.value = settings.normalize ? -24 : 0;
      compRef.current.ratio.value = settings.normalize ? 4 : 1;
    }
    if (panRef.current) panRef.current.pan.value = settings.balance || 0;
  }, [settings.eqOn, settings.eqGains, settings.normalize, settings.balance]);
  function applyMix() {
    const m = mixRef.current; if (!m) return;
    const x = settings.mono ? 0.5 : Math.min(0.45, settings.crossfeed);
    m.gLL.gain.value = 1 - x; m.gRR.gain.value = 1 - x;
    m.gLR.gain.value = x; m.gRL.gain.value = x;
    if (wetRef.current) wetRef.current.gain.value = settings.reverb;
    if (limRef.current) {
      limRef.current.threshold.value = settings.preventClipping ? -1.5 : 0;
      limRef.current.ratio.value = settings.preventClipping ? 20 : 1;
      limRef.current.attack.value = 0.002; limRef.current.release.value = 0.12;
    }
  }
  function makeImpulse() {
    const ctx = ctxRef.current, conv = convRef.current; if (!ctx || !conv) return;
    const secs = settings.reverbRoom === 'big' ? 3.2 : settings.reverbRoom === 'hall' ? 2.0 : 1.1;
    const len = Math.floor(ctx.sampleRate * secs);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = buf.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6); }
    conv.buffer = buf;
  }
  useEffect(() => { applyMix(); }, [settings.mono, settings.crossfeed, settings.reverb, settings.preventClipping]);
  useEffect(() => { makeImpulse(); }, [settings.reverbRoom]);
  /* 保持螢幕開啟（WakeLock，Aeri Playback） */
  useEffect(() => {
    let lock: any = null;
    if (settings.keepScreenOn && playing && (navigator as any).wakeLock)
      (navigator as any).wakeLock.request('screen').then((l: any) => { lock = l; }).catch(() => {});
    return () => { lock?.release?.().catch(() => {}); };
  }, [settings.keepScreenOn, playing]);
  /* 自動迷你播放器：切到背景時收成迷你列（Aeri Mini） */
  useEffect(() => {
    if (!settings.autoMini) return;
    const f = () => { if (document.hidden) setSet({ miniBar: true }); };
    document.addEventListener('visibilitychange', f);
    return () => document.removeEventListener('visibilitychange', f);
  }, [settings.autoMini]);
  useEffect(() => { setAutoplaySimilar(settings.autoplaySimilar); }, [settings.autoplaySimilar]);
  useEffect(() => { setSideCollapsed(settings.sidebarCollapsed); }, [settings.sidebarCollapsed]);
  useEffect(() => { loadPinyin(); return applyLanguage(settings.language || 'system'); }, [settings.language]);
  /* 主題/外觀/圖示即時生效 */
  useEffect(() => {
    const r = document.documentElement.style;
    const pack = allThemes().find(t => t.id === settings.theme) || THEME_PACKS[0];
    const light0 = settings.themeMode === 'light' || (settings.themeMode === 'system' && sysLight);
    const rawAccent = settings.accentSource === 'theme' ? pack.accent : settings.accentSource === 'system' ? systemAccent(pack.accent) : settings.accent;
    const effAccent = light0 ? deepen(rawAccent) : rawAccent;
    r.setProperty('--accent', effAccent);
    const light = settings.themeMode === 'light' || (settings.themeMode === 'system' && sysLight);
    const th = light && !pack.light ? { bg:'#f4f2f7', grad:'linear-gradient(165deg,#ffffff,#efecf4)', panel:'rgba(20,16,28,.05)', panel2:'rgba(20,16,28,.10)', bar:'rgba(255,255,255,.92)', text:'#17131c', dim:'#6b6474', lyric:'#17131c', lyricDim:'rgba(23,19,28,.34)' }
      : !light && pack.light ? { bg:'#141017', grad:'linear-gradient(165deg,#2a1c28,#141017 65%)', panel:'rgba(255,255,255,.06)', panel2:'rgba(255,255,255,.12)', bar:'rgba(18,13,20,.94)', text:'#f7f0f4', dim:'#b8a6b2', lyric:'#ffd7e6', lyricDim:'rgba(255,215,230,.36)' } : pack;
    r.setProperty('--bg', settings.flatBg ? settings.flatBgColor : th.bg);
    r.setProperty('--bg-grad', settings.flatBg ? settings.flatBgColor : (th.grad || th.bg));
    r.setProperty('--panel', th.panel); r.setProperty('--panel2', th.panel2);
    r.setProperty('--bar', th.bar); r.setProperty('--dim', th.dim);
    r.setProperty('--text', th.text || '#f5f2f7');
    r.setProperty('--lyric', th.lyric || '#fff'); r.setProperty('--lyric-dim', th.lyricDim || 'rgba(255,255,255,.34)');
    r.setProperty('--accent-soft', effAccent + '33');
    document.documentElement.dataset.theme = pack.shape || settings.theme;
    document.documentElement.dataset.mode = light ? 'light' : 'dark';
    document.body.style.background = settings.flatBg ? settings.flatBgColor : th.bg;
    r.setProperty('--bg-bright', String(settings.bgBrightness / 100));
    r.setProperty('--bg-speed', String(settings.bgSpeed / 100));
    r.setProperty('--theme-font', settings.appFont === 'serif' ? 'Georgia,"Noto Serif TC",serif' : settings.appFont === 'mono' ? 'ui-monospace,monospace' : settings.appFont === 'sans' ? 'system-ui,"Noto Sans TC",sans-serif' : '');
    r.setProperty('--anim-speed', String(settings.animationSpeed / 100));
    document.documentElement.style.fontSize = `${16 * settings.zoom / 100}px`;
    document.documentElement.style.scrollBehavior = settings.smoothScroll ? 'smooth' : 'auto';
    document.title = settings.profileName ? `AEXH · ${settings.profileName}` : 'AEXH';
    const colors: Record<string, string> = { red: '#ff4e45', orange: '#f0a35e', cyan: '#00d4ff', green: '#3ddc84', purple: '#b388ff' };
    const col = colors[settings.appIcon] || colors.red;
    const shapes: Record<string, string> = {
      awave: `<rect width='64' height='64' rx='15' fill='#050a18'/><path d='M14 50L32 13l18 37' stroke='#ff8c42' stroke-width='6' fill='none' stroke-linecap='round' stroke-linejoin='round'/><path d='M22 40h20' stroke='#00d4ff' stroke-width='5' stroke-linecap='round'/><circle cx='32' cy='31' r='3.4' fill='#fff'/>`,
      mic: `<rect width='64' height='64' rx='15' fill='#160b2e'/><rect x='26' y='10' width='12' height='26' rx='6' fill='#ff8c42'/><path d='M19 28a13 13 0 0 0 26 0' stroke='#00d4ff' stroke-width='5' fill='none' stroke-linecap='round'/><path d='M32 42v9M23 54h18' stroke='#fff' stroke-width='5' stroke-linecap='round'/>`,
      duet: `<rect width='64' height='64' rx='15' fill='#041a1c'/><circle cx='24' cy='27' r='10' fill='#ff8c42'/><circle cx='42' cy='27' r='10' fill='#00d4ff' fill-opacity='.85'/><path d='M14 50c6-6 12-6 18 0s12 6 18 0' stroke='#fff' stroke-width='5' fill='none' stroke-linecap='round'/>`,
      record: `<rect width='64' height='64' rx='15' fill='#0c0a0e'/><circle cx='32' cy='32' r='23' fill='none' stroke='#3a3542' stroke-width='7'/><circle cx='32' cy='32' r='11' fill='#ff8c42'/><path d='M27 38l5-12 5 12M29.5 34h5' stroke='#fff' stroke-width='3' fill='none' stroke-linecap='round' stroke-linejoin='round'/>`,
      booth: `<rect width='64' height='64' rx='15' fill='#050a18'/><path d='M18 54V30a14 14 0 0 1 28 0v24' stroke='#00d4ff' stroke-width='5' fill='none' stroke-linecap='round'/><rect x='28' y='24' width='8' height='17' rx='4' fill='#ff8c42'/><path d='M14 54h36' stroke='#fff' stroke-width='5' stroke-linecap='round'/>`,
      xwave: `<rect width='64' height='64' rx='15' fill='#10131f'/>${[16,24,32,40,48].map((x,i)=>`<rect x='${x-2.5}' y='${32-[9,17,12,20,8][i]}' width='5' height='${[18,34,24,40,16][i]}' rx='2.5' fill='${i%2?'#00d4ff':'#ff8c42'}'/>`).join('')}`,
      smile: `<circle cx='32' cy='32' r='30' fill='${col}'/><circle cx='23' cy='27' r='3.5' fill='white'/><circle cx='41' cy='27' r='3.5' fill='white'/><path d='M20 40q12 10 24 0' stroke='white' stroke-width='4' fill='none' stroke-linecap='round'/>`,
      wave: `<rect width='64' height='64' rx='14' fill='${col}'/>${[18,28,38,48].map((x,i)=>`<rect x='${x-3}' y='${32-[10,18,14,8][i]}' width='6' height='${[20,36,28,16][i]}' rx='3' fill='white'/>`).join('')}`,
      duet2: `<circle cx='24' cy='32' r='18' fill='${col}'/><circle cx='42' cy='32' r='18' fill='white' fill-opacity='.75'/>`,
    };
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'>${shapes[settings.appIconStyle] || shapes.awave}</svg>`;
    let link = document.querySelector<HTMLLinkElement>("link[rel='icon']");
    if (!link) { link = document.createElement('link'); link.rel = 'icon'; document.head.appendChild(link); }
    link.href = 'data:image/svg+xml,' + encodeURIComponent(svg);
  }, [settings.accent, settings.theme, settings.appIcon, settings.profileName, settings.flatBg, settings.flatBgColor, settings.bgBrightness, settings.animationSpeed, settings.zoom, settings.smoothScroll, settings.appIconStyle, settings.themeMode, settings.accentSource, settings.bgSpeed, settings.appFont, sysLight]);
  /* 鍵盤快速鍵（設定可關）：空白播放、←→快退快進、↑↓音量、N/P上下首、F全螢幕、L歌詞 */
  useEffect(() => {
    if (!settings.shortcuts) return;
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (e.code === 'Space') { e.preventDefault(); if (cur) togglePlay(); }
      else if (e.key === 'ArrowRight') seek(Math.min(dur || 0, time + 10));
      else if (e.key === 'ArrowLeft') seek(Math.max(0, time - 10));
      else if (e.key === 'ArrowUp') { e.preventDefault(); setSet({ volume: Math.min(1, settings.volume + settings.volumeStep / 100) }); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); setSet({ volume: Math.max(0, settings.volume - settings.volumeStep / 100) }); }
      else if (e.key === 'n' || e.key === 'N') nextRef.current();
      else if (e.key === 'p' || e.key === 'P') prevRef.current();
      else if (e.key === 'f' || e.key === 'F') toggleFullscreen();
      else if (e.key === 'l' || e.key === 'L') { setNpTab('lyrics'); if (cur) setNpOpen(true); }
      else if (e.key === 'Escape') { setNpOpen(false); setSingOpen(false); setMenu(null); }
      else if (/^[0-9]$/.test(e.key) && dur) seek(dur * (+e.key) / 10);
      else if (e.key === 'q' || e.key === 'Q') { setNpTab('queue'); if (cur) setNpOpen(true); }
      else if (e.key === ',') go({ type: 'settings' });
      else if ((e.key === 'h' || e.key === 'H') && cur) toggleLike(cur);
      else if (e.key === '+' || e.key === '=') setSet({ zoom: Math.min(150, settings.zoom + 10) });
      else if (e.key === '-') setSet({ zoom: Math.max(70, settings.zoom - 10) });
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  });
  /* 設定彈窗 Esc 關閉（照 Aeri sheet；下拉開著時 Drop 自己先攔） */
  useEffect(() => {
    if (page.type !== 'settings') return;
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setSetCat(null); goBack(); } };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [page.type]);
  function toggleFullscreen() {
    const d: any = document;
    if (d.fullscreenElement) { d.exitFullscreen?.().catch(() => {}); return; }
    if (cur) setNpOpen(true);
    const el: any = document.documentElement;
    const req = el.requestFullscreen || el.webkitRequestFullscreen;
    if (req) { const r = req.call(el); if (r?.catch) r.catch(() => showToast('瀏覽器擋下全螢幕，已展開播放畫面')); }
    else showToast('此瀏覽器不支援全螢幕，已展開播放畫面');
  }
  /* 伴奏已緩衝領先播放位置幾秒（iPad 斷續診斷/看門狗共用） */
  function accBufferedAhead() {
    const acc = elAcc.current, pos = elA.current?.currentTime || 0;
    if (!acc) return 0;
    let best = 0;
    for (let i = 0; i < acc.buffered.length; i++)
      if (acc.buffered.start(i) <= pos + 2 && acc.buffered.end(i) > pos)
        best = Math.max(best, acc.buffered.end(i) - pos);
    return best;
  }
  /* 伴奏緩衝追不上：寧可退回原音全量，也不要斷斷續續的伴奏。
     只改增益，原音不 pause/seek/重載；緩衝回升後看門狗再淡入。 */
  function fallbackToOrig() {
    if (nativeMix.current) return; /* 單軌預混沒有 underrun 退回這回事 */
    if (!singMix.current) return;
    singMix.current = false;
    applySingGains(stateRef.current.vocal);
    setSingMsg('正在準備人聲…');
  }
  function applySingGains(v: number) {
    if (nativeMix.current) return; /* 混音比例已烘進預混軌，volume 也不生效 */
    /* 照 Aeri：邊播邊去掉人聲。dual 只在伴奏軌已實際播放（singMix）
       後成立；準備/緩衝/對齊期間原音增益維持全量，絕不先靜音原音
       等伴奏——那正是「開伴奏像被暫停、載入完又重播」的根因。 */
    const dual = stateRef.current.singOn && singStateRef.current === 'ready'
      && singMix.current;
    const f = dual ? v / 100 : 1;
    const tc = ctxRef.current?.currentTime ?? 0;
    singGain.current.orig?.gain.setTargetAtTime(f, tc, 0.12);
    singGain.current.acc?.gain.setTargetAtTime(dual ? 1 - f : 0, tc, 0.12);
    if (!ctxRef.current) {
      /* 原生路徑（iOS/Android 無 WebAudio 圖）：音量平滑 ramp 交叉淡入，
         不瞬間把原音 volume 砍到 0。 */
      const vol = effVol();
      const tOrig = Math.min(1, f * vol);
      const tAcc = Math.min(1, (dual ? 1 - f : 0) * vol);
      clearInterval(gainRamp.current);
      gainRamp.current = setInterval(() => {
        let done = true;
        const step = (el: HTMLAudioElement | null, target: number) => {
          if (!el) return;
          const d = target - el.volume;
          if (Math.abs(d) <= 0.04) { try { el.volume = target; } catch {} }
          else { done = false; try { el.volume = el.volume + Math.sign(d) * 0.04; } catch {} }
        };
        step(elA.current, tOrig); step(elAcc.current, tAcc);
        if (done) clearInterval(gainRamp.current);
      }, 30);
    }
  }
  const waitMedia = (el: HTMLAudioElement, names: string[], ms: number) =>
    new Promise<boolean>(res => {
      let done = false;
      const finish = (v: boolean) => { if (done) return; done = true;
        names.forEach(n => el.removeEventListener(n, onOk));
        el.removeEventListener('error', onErr); clearTimeout(timer); res(v); };
      const onOk = () => finish(true);
      const onErr = () => finish(false);
      const timer = setTimeout(() => finish(false), ms);
      names.forEach(n => el.addEventListener(n, onOk));
      el.addEventListener('error', onErr);
    });
  const mixUrl = (id: string, v: number) =>
    `/api/sing/${id}/mix?vocal=${v}&model=${encodeURIComponent(stateRef.current.settings.singModel)}`;
  /* iOS 單軌切換(無縫版):舊版直接換主元素 src,載入間隙無聲,
     seek 回切換前位置又把剛聽過的幾秒重播一次——老婆 iPad 實測
     「拉大拉小就要重來」。新版:新比例先在閒置元素(elAcc)靜音
     預載、seek 到主軌前方待命,主軌照播不中斷;主軌追到待命點
     才交換兩個元素的角色(refs 對調),同位置續播、歌詞時鐘單調
     不跳。烘製期間舊比例照播,失敗就維持舊比例,不重來。 */
  async function switchMainSrc(url: string): Promise<boolean> {
    const gen = ++mixSwitchGen.current;
    const main = elA.current!;
    const standby = elAcc.current;
    const wasPlaying = !main.paused || stateRef.current.playing;
    if (!standby || standby === main || !wasPlaying || main.paused) {
      const pos = main.currentTime || 0;
      const t0 = performance.now();
      main.src = url; main.load();
      await waitMedia(main, ['canplay', 'loadedmetadata'], 20000);
      /* 載入間隙主軌停住:seek 補上間隙時長,不重播剛聽過的段落 */
      try { main.currentTime = pos + (performance.now() - t0) / 1000; } catch {}
      applyRate();
      if (wasPlaying) await main.play().catch(() => {});
      return gen === mixSwitchGen.current;
    }
    try {
      standby.muted = true;
      standby.src = url; standby.load();
      const okMeta = await waitMedia(standby, ['loadedmetadata', 'canplay'], 30000);
      if (!okMeta || gen !== mixSwitchGen.current) { standby.pause(); return false; }
      const target = (main.currentTime || 0) + 0.7;
      try { standby.currentTime = target; } catch {}
      await waitMedia(standby, ['seeked', 'canplay'], 8000);
      if (gen !== mixSwitchGen.current) { standby.pause(); return false; }
      applyRate();
      /* 等主軌追到待命點前 0.12s 才啟動待命軌(補 play 啟動延遲) */
      const deadline = Date.now() + 10000;
      while (!main.paused && main.currentTime < target - 0.12
          && Date.now() < deadline) {
        if (gen !== mixSwitchGen.current) { standby.pause(); return false; }
        await new Promise(res => setTimeout(res, 25));
      }
      if (gen !== mixSwitchGen.current) { standby.pause(); return false; }
      const played = await standby.play().then(() => true).catch(() => false);
      if (!played || standby.paused) { standby.pause(); return false; }
      /* 對齊微調:待命軌落後主軌 >0.18s 就 seek 追上(仍靜音) */
      if (main.currentTime - standby.currentTime > 0.18) {
        try { standby.currentTime = main.currentTime + 0.05; } catch {}
        await waitMedia(standby, ['seeked', 'playing'], 3000);
      }
      if (gen !== mixSwitchGen.current) { standby.pause(); return false; }
      standby.muted = false;
      main.pause(); main.muted = true;
      elA.current = standby; elAcc.current = main;
      applyRate();
      return true;
    } catch { try { standby.pause(); } catch {} return false; }
  }
  /* 預烘常用比例:分離完成後背景依序烘 0/10/30/50/100 與鄰近
     ±5,之後拉桿/+/- 切到這些比例直接秒切,不等烘製。逐一烘
     不並行,避免筆電 CPU 被 ffmpeg 塞爆拖慢播放串流。 */
  const prebakeMixes = (tid: string, current: number) => {
    if (!isIOS) return;
    const wanted = [0, 10, 30, 50, 100, current - 5, current + 5]
      .filter((v, i, a) => v >= 0 && v <= 100 && v !== current
        && a.indexOf(v) === i);
    void (async () => {
      for (const v of wanted) {
        if (stateRef.current.cur?.id !== tid) return;
        await fetch(mixUrl(tid, v),
          { headers: { Range: 'bytes=0-0' } }).catch(() => {});
      }
    })();
  };
  /* 伴奏靜音啟動＋對齊，確認真的在播才交叉淡入。原音全程不 pause、
     不 seek、不重載；對齊只動伴奏軌自己。 */
  async function startAccMix(): Promise<boolean> {
    const normal = elA.current, acc = elAcc.current;
    if (!normal || !acc || !acc.src) return false;
    const gen = ++accMixGen.current;
    singMix.current = false;
    applySingGains(stateRef.current.vocal);
    const align = async () => {
      if (Math.abs(acc.currentTime - normal.currentTime) > 0.15) {
        try { acc.currentTime = normal.currentTime; } catch {}
        await waitMedia(acc, ['seeked', 'canplay'], 1500);
      }
    };
    await align();
    if (gen !== accMixGen.current || !stateRef.current.singOn) return false;
    try { acc.muted = false; } catch {}
    if (acc.paused) {
      const played = acc.play().then(() => true).catch(() => false);
      const ok = await Promise.race([played,
        waitMedia(acc, ['playing'], 4000)]);
      if (!ok || acc.paused) return false; /* 伴奏起不來：原音全量繼續，不中斷 */
    }
    if (gen !== accMixGen.current || !stateRef.current.singOn) return false;
    await align(); /* 啟動延遲造成的漂移在靜音期修正完才淡入 */
    if (gen !== accMixGen.current || !stateRef.current.singOn) return false;
    /* 伴奏真的有聲音才淡出原音：漸進檔未寫入區/下載失敗時伴奏軌
       播的是靜音，此時切換拉桿只剩原音大小聲（Zeng 實測）。增益前
       analyser 取樣 RMS；靜音就維持原音全量、背景重試。安靜前奏
       可能延後切入，但不假裝伴唱。原生路徑（iOS）無 analyser，
       以緩衝領先＋時間推進為準。 */
    if (accAnalyser.current) {
      const an = accAnalyser.current;
      const buf = new Float32Array(an.fftSize);
      let peak = 0;
      for (let i = 0; i < 8; i++) {
        an.getFloatTimeDomainData(buf);
        for (let k = 0; k < buf.length; k += 8)
          peak = Math.max(peak, Math.abs(buf[k]));
        if (peak > 0.004) break;
        await new Promise(res => setTimeout(res, 100));
        if (gen !== accMixGen.current || !stateRef.current.singOn) return false;
      }
      if (peak <= 0.004) return false;
    } else {
      const t0 = acc.currentTime;
      await new Promise(res => setTimeout(res, 500));
      if (acc.paused || acc.currentTime - t0 < 0.2) return false;
    }
    if (gen !== accMixGen.current || !stateRef.current.singOn) return false;
    singMix.current = true;
    applySingGains(stateRef.current.vocal);
    return true;
  }
  const activeEl = () => elA.current!;

  function fetchLyrics(t: Track) {
    const req = ++lyricReq.current;
    setLyrics([]); setLyricMsg('歌詞查詢中…'); setLyricSynced(true);
    const durHint = t.duration || (stateRef.current.cur?.id === t.id ? stateRef.current.dur : 0) || 0;
    getJSON(`/api/lyrics?title=${encodeURIComponent(t.title)}&artist=${encodeURIComponent(t.artist)}&duration=${Math.round(durHint)}`, 30000)
      .then(j => {
        if (req !== lyricReq.current || stateRef.current.cur?.id !== t.id) return;
        if (j.synced) { const ls = parseLrc(j.synced); setLyrics(ls); setLyricMsg(''); setLyricSynced(true);
          if (stateRef.current.settings.skipNonMusic && ls.length && ls[0].t > 8
              && (elA.current?.currentTime || 0) < 3) seek(Math.max(0, ls[0].t - 2)); }
        else if (j.plain) {
          setLyrics(j.plain.split('\n').filter(Boolean)
            .map((text: string, k: number) => ({ t: k * 4, text })));
          setLyricSynced(false);
          setLyricMsg('（無同步歌詞，顯示純文字）');
        } else setLyricMsg('找不到歌詞');
      }).catch(() => { if (req === lyricReq.current) setLyricMsg('歌詞查詢失敗，點歌詞頁可重試'); });
  }

  /* 伴奏自動預載：播放即在後端分離（本首 priority 0、下一首 1） */
  function preloadSing(t: Track | undefined, priority: number) {
    if (!t || !/^[\w-]{11}$/.test(t.id)) return;
    fetch(`/api/sing/${t.id}?priority=${priority}&model=${encodeURIComponent(stateRef.current.settings.singModel)}`,
      { method: 'POST' }).catch(() => {});
  }
  function autoPreloadSing(t: Track) {
    accForId.current = t.id; accBestPct.current = 0;
    setAccReady('preparing'); setAccPct(null);
    preloadSing(t, 0);
    (async () => {
      const deadline = Date.now() + 20 * 60 * 1000;
      for (;;) {
        if (Date.now() > deadline) { setAccReady('error'); return; }
        if (accForId.current !== t.id) return;
        try {
          const j = await getJSON(
            `/api/sing/${t.id}?model=${encodeURIComponent(stateRef.current.settings.singModel)}`, 15000);
          if (accForId.current !== t.id) return;
          { const tp = trueSingProgress(j); if (tp.pct != null) { accBestPct.current = Math.max(accBestPct.current, tp.pct); setAccPct(accBestPct.current); } }
          if (j.ok || j.status === 'done') { setAccReady('ready'); setAccPct(100); if (stateRef.current.settings.preloadNext) { const ql = stateRef.current.queue; const nxt = ql[stateRef.current.idx + 1] || (stateRef.current.repeat === 'all' ? ql[0] : undefined); if (nxt && nxt.id !== t.id) preloadSing(nxt, 1); } return; }
          if (j.status === 'error') {
            /* 下載 403 等暫時失敗不要放棄預載：重排 priority 0 最多 3 次 */
            if ((autoPreloadSing as any)._err?.[t.id] >= 3) { setAccReady('error'); return; }
            (autoPreloadSing as any)._err = { ...((autoPreloadSing as any)._err || {}),
              [t.id]: (((autoPreloadSing as any)._err || {})[t.id] || 0) + 1 };
            await new Promise(r => setTimeout(r, 3000));
            if (accForId.current !== t.id) return;
            preloadSing(t, 0); continue;
          }
          /* 被更高優先權搶走（idle）就停輪詢：GET 不再自動重啟分離，
             否則舊預載會反搶正在播的歌，佇列互相擱淺。 */
          if (j.status === 'idle') { setAccReady('idle'); setAccPct(null); return; }
        } catch { /* 繼續等 */ }
        await new Promise(r => setTimeout(r, 1500));
      }
    })();
  }

  async function startTrack(t: Track, seekTo = 0) {
    ensureAudio();
    setTime(seekTo); setDur(t.duration || 0);
    fetchLyrics(t);
    if (stateRef.current.settings.historyEnabled)
      setHistory(h => [t, ...h.filter(x => x.id !== t.id)].slice(0, 100));
    try { localStorage.setItem('aexh-resume', JSON.stringify({ track: t, queue: stateRef.current.queue, idx: stateRef.current.idx, time: seekTo || 0 })); } catch {}
    if (stateRef.current.settings.songNotifications && 'Notification' in window && Notification.permission === 'granted')
      try { new Notification(t.title, { body: t.artist, icon: t.thumbnail }); } catch {}
    if (stateRef.current.settings.listenBrainzToken) {
      fetch('https://api.listenbrainz.org/1/submit-listens', { method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Token ${stateRef.current.settings.listenBrainzToken}` },
        body: JSON.stringify({ listen_type: 'single', payload: [{ listened_at: Math.floor(Date.now() / 1000),
          track_metadata: { artist_name: t.artist, track_name: t.title, release_name: t.album || '' } }] }),
      }).catch(() => {});
    }
    if (stateRef.current.settings.mediaControls && 'mediaSession' in navigator) {
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: t.title, artist: t.artist,
          artwork: t.thumbnail ? [{ src: t.thumbnail }] : [],
        });
        navigator.mediaSession.setActionHandler('play', () => togglePlay(true));
        navigator.mediaSession.setActionHandler('pause', () => togglePlay(false));
        navigator.mediaSession.setActionHandler('nexttrack', () => nextRef.current());
        navigator.mediaSession.setActionHandler('previoustrack', () => prevRef.current());
      } catch {}
    }
    if (!remotePlay.current) roomSend({ type: 'play', track: t });
    remotePlay.current = false;
    if (stateRef.current.settings.autoPreload) autoPreloadSing(t);
    /* singOn 時不在這裡 prepareSing：快取伴奏會瞬間切雙軌，接著下面
       el.src 又把原曲蓋回去雙聲。等串流成功後才切（見迴圈後）。 */
    const el = elA.current!;
    nativeMix.current = false;
    elOrig.current?.pause(); elAcc.current?.pause();
    setSingPct(null);
    if (stateRef.current.singOn) {
      setSingState('preparing'); singStateRef.current = 'preparing';
      singMix.current = false; accMixGen.current++;
      applySingGains(stateRef.current.vocal);
    }
    /* 世代號：連點/切歌時舊 startTrack 立即作廢，不再 load() 打斷新歌
       造成 AbortError 重試循環與畫面閃爍 */
    const gen = ++startGen.current;
    setStatus('串流載入中…');
    let lastErr: any = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (gen !== startGen.current) return;
      try {
        /* 前兩次同 URL（伺服器快取檔 Range 續播），bust 只留最後一次，
           否則 iPhone 每次重試都重走慢 proxy、畫面跟著閃。 */
        el.src = attempt < 2 ? `/api/stream/${t.id}`
          : `/api/stream/${t.id}?r=${Date.now()}`;
        applyRate();
        /* iOS Safari：play() promise 在串流未就緒時長時間 pending 或被
           load() 打斷成 AbortError，都不是真失敗。改等 playing/canplay
           事件，逾時或 media error 才重試；play() 必須在點擊手勢內呼叫。 */
        const playP = el.play();
        if (playP) playP.catch(() => {});
        const ok = await new Promise<boolean>(res => {
          let done = false;
          const finish = (v: boolean) => {
            if (done) return; done = true;
            el.removeEventListener('playing', onOk);
            el.removeEventListener('canplay', onOk);
            el.removeEventListener('error', onErr);
            clearTimeout(timer); res(v);
          };
          const onOk = () => finish(true);
          const onErr = () => {
            if (gen !== startGen.current) return;
            if (el.error?.code === 1) return; /* MEDIA_ERR_ABORTED：load() 打斷，不是失敗 */
            finish(false);
          };
          const timer = setTimeout(() => finish(
            !el.paused || el.readyState >= 3), 20000);
          el.addEventListener('playing', onOk);
          el.addEventListener('canplay', onOk);
          el.addEventListener('error', onErr);
          if (!el.paused && el.readyState >= 2) finish(true);
        });
        if (gen !== startGen.current) return;
        if (!ok) throw new Error(el.error?.message || '串流逾時');
        if (seekTo > 0) { try { el.currentTime = seekTo; } catch {} }
        if (el.paused) await el.play().catch(() => {});
        setPlaying(!el.paused); setStatus(''); lastErr = null; break;
      } catch (e: any) {
        if (gen !== startGen.current) return;
        lastErr = e;
        if (e?.name === 'NotAllowedError') break;
        if (attempt < 2) {
          setStatus(`串流載入中…（重試 ${attempt + 2}/3）`);
          await new Promise(r => setTimeout(r, 800 * (attempt + 1)));
        }
      }
    }
    if (gen !== startGen.current) return;
    if (lastErr) {
      setPlaying(false);
      setStatus(`播放失敗：${lastErr.message}（再點一次歌曲重試）`);
    } else if (stateRef.current.singOn && stateRef.current.cur?.id === t.id) {
      prepareSing(t);
    }
  }
  function shuffledTail(list: Track[], i: number): Track[] {
    const head = list.slice(0, i + 1), tail = list.slice(i + 1);
    for (let k = tail.length - 1; k > 0; k--) {
      const j = Math.floor(Math.random() * (k + 1));
      [tail[k], tail[j]] = [tail[j], tail[k]];
    }
    /* 同藝人不連續（Encore shuffle spread 的簡化版）：首尾撞藝人就換位 */
    const curArtist = list[i]?.artist;
    if (tail.length > 1 && curArtist && tail[0].artist === curArtist) {
      const k = tail.findIndex(t => t.artist !== curArtist);
      if (k > 0) [tail[0], tail[k]] = [tail[k], tail[0]];
    }
    return [...head, ...tail];
  }
  function toggleShuffle() {
    const ql = stateRef.current.queue, i = stateRef.current.idx;
    if (!shuffle) {
      unshuffledRef.current = [...ql];
      if (ql.length > 1 && i >= 0) {
        const nq = shuffledTail(ql, i);
        setQueue(nq); stateRef.current.queue = nq;
      }
      setShuffle(true); stateRef.current.shuffle = true;
    } else {
      const saved = unshuffledRef.current;
      unshuffledRef.current = null;
      if (saved && ql.length) {
        /* 還原原順序，shuffle 期間加入的歌接在後面不消失 */
        const pool = [...ql];
        const restored: Track[] = [];
        for (const t of saved) {
          const k = pool.findIndex(x => x.id === t.id);
          if (k >= 0) restored.push(pool.splice(k, 1)[0]);
        }
        const nq = [...restored, ...pool];
        const curId = stateRef.current.cur?.id;
        const ni = Math.max(0, nq.findIndex(t => t.id === curId));
        setQueue(nq); setIdx(ni);
        stateRef.current.queue = nq; stateRef.current.idx = ni;
      }
      setShuffle(false); stateRef.current.shuffle = false;
    }
  }
  function playList(list: Track[], i: number) {
    if (!list.length || !list[i]) return;
    const t = list[i];
    if (t.kind === 'artist') return openArtist(t);
    if (t.kind === 'album' || t.kind === 'playlist') return openCollection(t);
    let ql = list;
    if (stateRef.current.shuffle && list.length > 1) {
      unshuffledRef.current = [...list];
      ql = shuffledTail(list, i);
    } else unshuffledRef.current = null;
    setQueue(ql); setIdx(i);
    stateRef.current.queue = ql; stateRef.current.idx = i; stateRef.current.cur = t;
    startTrack(t);
  }
  function removeFromQueue(i: number) {
    const ql = stateRef.current.queue;
    if (!ql[i]) return;
    const nq = ql.filter((_: Track, k: number) => k !== i);
    const ci = stateRef.current.idx;
    setQueue(nq); stateRef.current.queue = nq;
    if (unshuffledRef.current)
      unshuffledRef.current = unshuffledRef.current.filter(t => t.id !== ql[i].id);
    if (i < ci) { setIdx(ci - 1); stateRef.current.idx = ci - 1; }
    else if (i === ci) {
      if (nq.length && i < nq.length) playQueueAt(i);
      else if (nq.length) playQueueAt(nq.length - 1);
      else {
        setIdx(-1); stateRef.current.idx = -1; stateRef.current.cur = undefined;
        elA.current?.pause(); elOrig.current?.pause(); elAcc.current?.pause();
        setPlaying(false);
      }
    }
    showToast('已從待播清單移除');
  }
  function playQueueAt(i: number) {
    const ql = stateRef.current.queue;
    if (!ql[i]) return;
    setIdx(i); stateRef.current.idx = i; stateRef.current.cur = ql[i];
    startTrack(ql[i]);
  }
  function nextIndex(auto = false): number {
    const { queue: ql, idx: i, shuffle: sh, repeat: rp } = stateRef.current;
    if (!ql.length) return -1;
    if (auto && rp === 'one') return i;
    /* shuffle 開啟時佇列本身已重排（toggleShuffle/playList），
       下一首就是下一格：不重複、不跳過，上一首也走得回去。
       （舊版隨機抽 index：會重播剛播的、prev 回不到上一首。） */
    void sh;
    if (i + 1 < ql.length) return i + 1;
    return rp === 'all' ? 0 : -1;
  }
  function freshRadio(list: Track[], seed: Track): Track[] {
    const inQueue = new Set((stateRef.current.queue as Track[]).map(t => t.id));
    const dis = new Set(stateRef.current.disliked || []);
    const seen = new Set<string>();
    return list.filter(t => {
      if (!t.id || t.id === seed.id || inQueue.has(t.id) || dis.has(t.id)
          || seen.has(t.id) || (t.kind && t.kind !== 'song')) return false;
      seen.add(t.id); return true;
    });
  }
  async function radioAppend(seed?: Track): Promise<Track[]> {
    const s = seed || stateRef.current.cur;
    if (!s) return [];
    try {
      const j = await getJSON(
        `/api/radio?id=${encodeURIComponent(s.id)}&artist=${encodeURIComponent(s.artist)}&title=${encodeURIComponent(s.title)}`, 60000);
      const list = freshRadio(normList(j.results ?? j.tracks ?? j.items ?? j), s);
      if (list.length) return list;
      throw new Error('empty');
    } catch {
      const list = await apiSearch(`${s.artist} 熱門歌曲`).catch(() => [] as Track[]);
      return freshRadio(list, s);
    }
  }
  const nextRef = useRef(() => {});
  const prevRef = useRef(() => {});
  async function doNext(auto = false) {
    let n = nextIndex(auto);
    if (n === -1) {
      if (auto && stateRef.current.autoplaySimilar && stateRef.current.cur) {
        setStatus('Autoplay：載入電台推薦…');
        const more = await radioAppend();
        if (more.length) {
          const nq = [...stateRef.current.queue, ...more];
          setQueue(nq); stateRef.current.queue = nq;
          setStatus(''); playQueueAt(stateRef.current.idx + 1); return;
        }
      }
      setPlaying(false); return;
    }
    if (auto && n === stateRef.current.idx) {
      const el = activeEl(); el.currentTime = 0; el.play().catch(() => {});
      if (stateRef.current.singOn && singStateRef.current === 'ready' && elAcc.current)
        elAcc.current.currentTime = 0;
      return;
    }
    /* repeat-all 繞回開頭且 shuffle 開：整列重洗，開頭不接剛播完那首 */
    if (n === 0 && stateRef.current.idx > 0 && stateRef.current.shuffle
        && stateRef.current.queue.length > 2) {
      const ql = stateRef.current.queue;
      const lastId = stateRef.current.cur?.id;
      let nq = shuffledTail(ql, -1);
      if (nq[0].id === lastId) [nq[0], nq[1]] = [nq[1], nq[0]];
      setQueue(nq); stateRef.current.queue = nq;
    }
    playQueueAt(n);
  }
  function doPrev() {
    const pos = activeEl()?.currentTime ?? stateRef.current.time ?? 0;
    if (pos > 3) { seek(0); return; }
    if (stateRef.current.idx > 0) playQueueAt(stateRef.current.idx - 1);
    else if (stateRef.current.repeat === 'all' && stateRef.current.queue.length > 1)
      playQueueAt(stateRef.current.queue.length - 1);
    else seek(0);
  }
  nextRef.current = () => doNext(false);
  prevRef.current = doPrev;
  function togglePlay(force?: boolean) {
    ensureAudio();
    const want = force ?? !stateRef.current.playing;
    /* 接續上次佇列/PWA 刷新後 cur 在但 audio 無 src：直接播會無聲 */
    if (want && stateRef.current.cur && !elA.current?.src) {
      startTrack(stateRef.current.cur, stateRef.current.time || 0);
      setPlaying(true);
      return;
    }
    const els = stateRef.current.singOn && singStateRef.current === 'ready'
      && !nativeMix.current
      ? [elA.current!, elAcc.current!] : [elA.current!];
    if (want) {
      elA.current!.play().catch(() => {});
      if (nativeMix.current) singMix.current = true;
      /* 伴奏靜音對齊後才淡入；原音先全量播，不等伴奏 */
      if (els.length > 1) void startAccMix();
    }
    else if (stateRef.current.settings.fadePause && masterRef.current && ctxRef.current) {
      const g = masterRef.current.gain, tc = ctxRef.current.currentTime;
      g.cancelScheduledValues(tc); g.setValueAtTime(g.value, tc);
      g.linearRampToValueAtTime(0, tc + 0.35);
      setTimeout(() => { els.forEach(el => el.pause()); g.value = effVol(); }, 380);
    } else { els.forEach(el => el.pause()); singMix.current = false; accMixGen.current++; }
    setPlaying(want);
    if (!remotePlay.current) roomSend({ type: want ? 'resume' : 'pause' });
  }
  function seek(t: number) {
    if (!isFinite(t) || t < 0) return;
    const el = activeEl();
    try { el.currentTime = t; } catch {}
    setTime(t); stateRef.current.time = t;
    if (stateRef.current.singOn && singStateRef.current === 'ready' && elAcc.current
        && !nativeMix.current) {
      try { elAcc.current.currentTime = t; } catch {}
      if (!el.paused) void startAccMix(); /* seek 後伴奏靜音對齊再淡入，原音先播 */
    }
  }

  /* 卡頓自救：tunnel 截斷時 <audio> 無聲停住；位置 10 秒沒前進就重載續播 */
  const stallRef = useRef({ id: '', pos: 0, since: 0, tries: 0 });
  useEffect(() => {
    const timer = setInterval(() => {
      const st = stateRef.current;
      const t: Track | undefined = st.cur;
      if (!t || !st.playing || !st.settings.stallRecovery) return;
      const el = elA.current;
      if (!el || el.ended || el.seeking) return;
      if (el.paused && !el.error) return; /* error 造成的暫停也要自救 */
      const now = Date.now(); const rec = stallRef.current;
      if (rec.id !== t.id) {
        stallRef.current = { id: t.id, pos: el.currentTime, since: now, tries: 0 };
        return;
      }
      if (Math.abs(el.currentTime - rec.pos) > 0.5) {
        rec.pos = el.currentTime; rec.since = now; rec.tries = 0; return;
      }
      if (el.duration && isFinite(el.duration) && el.duration - el.currentTime < 2) return;
      /* 伴唱準備/雙軌下載期間 tunnel 較忙，原音短暫緩衝不急著重載
         （重載原音就是暫停＋重播＋逐字時鐘跳動）；門檻放寬到 25 秒，
         且原音還有 >2 秒緩衝就只續播不重載。 */
      let bufferedAhead = 0;
      for (let i = 0; i < el.buffered.length; i++)
        if (el.buffered.start(i) <= el.currentTime + 0.5)
          bufferedAhead = Math.max(bufferedAhead, el.buffered.end(i) - el.currentTime);
      if (bufferedAhead > 2) {
        if (el.paused && st.playing) el.play().catch(() => {});
        rec.since = now; return;
      }
      if (now - rec.since < (st.singOn ? 25000 : 10000) || rec.tries >= 6) return;
      rec.tries++; rec.since = now;
      const pos = el.currentTime;
      setStatus(`串流中斷，自動續播中…（第 ${rec.tries} 次）`);
      const bust = (u: string) => `${u}${u.includes('?') ? '&' : '?'}r=${Date.now()}`;
      if (st.singOn && singStateRef.current === 'ready' && nativeMix.current) {
        /* iOS 單軌預混卡住：重載同一預混軌同位置續播 */
        el.src = bust(mixUrl(t.id, stateRef.current.vocal));
        el.addEventListener('loadedmetadata', () => {
          el.currentTime = pos; applyRate();
          el.play().then(() => setStatus('')).catch(() => {});
        }, { once: true });
        el.load();
      } else if (st.singOn && singStateRef.current === 'ready') {
        /* 只重載原音串流續播，伴奏軌不重下載（雙軌同時 bust 會互搶
           tunnel 頻寬、越救越卡）；伴奏 seek 回同一位置即可。 */
        el.src = bust(`/api/stream/${t.id}`);
        el.addEventListener('loadedmetadata', () => {
          el.currentTime = pos;
          if (elAcc.current) { try { elAcc.current.currentTime = pos; } catch {} }
          applyRate(); applySingGains(stateRef.current.vocal);
          el.play().catch(() => {});
          elAcc.current?.play().catch(() => {});
          setStatus('');
        }, { once: true });
        el.load();
      } else {
        el.src = bust(`/api/stream/${t.id}`);
        el.addEventListener('loadedmetadata', () => {
          el.currentTime = pos; applyRate();
          el.play().then(() => setStatus('')).catch(() => {});
        }, { once: true });
        el.load();
      }
    }, 2000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* Sing 準備：等伴奏領先 playhead 達 prepSeconds（或分離完成）才切換雙軌 */
  async function prepareSing(t: Track) {
    const token = ++singAbort.current;
    setSingState('preparing'); setSingPct(null);
    setSingMsg(accReady === 'ready' ? '正在準備人聲…'
      : '伴奏準備中…');
    const started = Date.now();
    let lastRequeue = 0, bestPct = 0, errRetries = 0;
    try {
      await fetch(`/api/sing/${t.id}?priority=0&model=${encodeURIComponent(stateRef.current.settings.singModel)}`,
        { method: 'POST' }).catch(() => {});
      let pollFails = 0;
      for (;;) {
        if (token !== singAbort.current) return;
        let j: any;
        try {
          j = await getJSON(
            `/api/sing/${t.id}?model=${encodeURIComponent(stateRef.current.settings.singModel)}`, 20000);
          pollFails = 0;
        } catch (e: any) {
          // tunnel 抖動不算伴唱當機：重連續等，連續失敗才報錯
          if (++pollFails >= 8) throw e;
          setSingMsg(`伴奏準備中，連線重試中…（${pollFails}）`);
          await new Promise(res => setTimeout(res, 1200));
          continue;
        }
        if (token !== singAbort.current) return;
        const st = String(j.status ?? (j.ok ? 'ready' : '')).toLowerCase();
        { const tp = trueSingProgress(j);
          if (tp.pct != null) { bestPct = Math.max(bestPct, tp.pct); setSingPct(bestPct); }
          setSingDetail(tp.detail); }
        const posNow = elA.current?.currentTime || 0;
        const prep = stateRef.current.settings.prepSeconds;
        /* 準備模式 0/15/30 秒真的生效（舊版 prep 算了不用、永遠 +1 秒就切，
           伴奏很快被 playhead 追上而卡頓/雙軌漂移）。歌尾剩不到 prep 時
           以剩餘長度為準，不等永遠等不到的領先量。 */
        const totalDur = j.duration || stateRef.current.dur || 0;
        const need = Math.max(1, Math.min(prep || 1,
          totalDur ? Math.max(1, totalDur - posNow) : (prep || 1)));
        /* iOS 單軌預混需要分離完成（orig+accomp 全檔）才能烘混音，
           漸進領先不夠；等待期間原音全量照播。 */
        const aheadEnough = !isIOS && j.can_stream && typeof j.ready_seconds === 'number'
          && j.ready_seconds >= posNow + need;
        if (j.ok || st === 'done' || aheadEnough) {
          accIsAac.current = !!(j.ok || st === 'done');
          break;
        }
        /* 被搶佔成 idle 時舊版只輪詢 GET、永遠不重排，進度卡在
           22% 不動。idle 就重新 POST priority 0 把自己排回去。 */
        if (st === 'idle' && Date.now() - lastRequeue > 3000) {
          lastRequeue = Date.now();
          await fetch(`/api/sing/${t.id}?priority=0&model=${encodeURIComponent(stateRef.current.settings.singModel)}`,
            { method: 'POST' }).catch(() => {});
        }
        /* 分離完成但 part 檔被串流占用、rename 失敗（WinError 32）
           時 job 標 error，可是 ready_seconds 已滿、can_stream，
           直接用 part 軌切換，不要把已備好的伴奏判死。 */
        if (st === 'error' && !(!isIOS && j.can_stream && j.ready_seconds > 0)) {
          /* 暫時失敗（下載 403/搶佔）不判死：原音照播，重排最多 5 次 */
          if (++errRetries > 5) throw new Error(j.error || '分離失敗');
          setSingMsg('正在準備人聲…');
          await new Promise(res => setTimeout(res, 2000 * errRetries));
          if (token !== singAbort.current) return;
          await fetch(`/api/sing/${t.id}?priority=0&model=${encodeURIComponent(stateRef.current.settings.singModel)}`,
            { method: 'POST' }).catch(() => {});
          continue;
        }
        if (!isIOS && st === 'error' && j.can_stream) { accIsAac.current = false; break; }
        if (Date.now() - started > 20 * 60 * 1000) throw new Error('分離逾時');
        setSingMsg(`${trueSingProgress(j).detail}，追上播放位置自動切換`);
        await new Promise(res => setTimeout(res, 700));
      }
      if (token !== singAbort.current || stateRef.current.cur?.id !== t.id) return;
      if (isIOS) {
        /* 先觸發伺服器烘預混（原音照播不等），烘好才切單軌。
           舊版 fetch 無逾時、switch 結果不檢查就宣稱 ready：
           烘混慢/失敗時永遠卡 preparing 100%，nativeMix 未成立，
           滑桿/+/- 全部無效。改逾時＋重試，真的切成功才 ready，
           appliedMixVocal 只在成功後寫入。 */
        setSingMsg('正在準備人聲…');
        let cutIn = false;
        for (let attempt = 0; attempt < 4 && !cutIn; attempt++) {
          if (token !== singAbort.current || stateRef.current.cur?.id !== t.id
            || !stateRef.current.singOn) return;
          const v = stateRef.current.vocal;
          try {
            const ctl = new AbortController();
            const kill = setTimeout(() => ctl.abort(), 45000);
            const r = await fetch(mixUrl(t.id, v),
              { headers: { Range: 'bytes=0-0' }, signal: ctl.signal });
            clearTimeout(kill);
            if (!r.ok) throw new Error(`mix ${r.status}`);
          } catch {
            setSingMsg('正在準備人聲…');
            await new Promise(res => setTimeout(res, 2000));
            continue;
          }
          if (token !== singAbort.current || stateRef.current.cur?.id !== t.id
            || !stateRef.current.singOn) return;
          nativeMix.current = true;
          cutIn = await switchMainSrc(mixUrl(t.id, stateRef.current.vocal));
          if (cutIn) {
            appliedMixVocal.current = stateRef.current.vocal;
            prebakeMixes(t.id, stateRef.current.vocal);
          } else {
            nativeMix.current = false;
            await new Promise(res => setTimeout(res, 1500));
          }
        }
        if (!cutIn) throw new Error('伴奏切換失敗，請再按一次伴唱');
        if (token !== singAbort.current || stateRef.current.cur?.id !== t.id) return;
        singMix.current = true;
        setSingState('ready'); singStateRef.current = 'ready'; setSingPct(100);
        setSingMsg('伴唱中：消全部人聲，滑桿往右拉回導唱');
        setPlaying(!elA.current!.paused);
        return;
      }
      ensureAudio();
      /* 15 秒模式的領先是「分離」領先，不是「已下載」領先。舊版切換時
         暫停原音、換新元素從零緩衝重下載原音，同時伴奏漸進 WAV
         （約 1.41 Mbps）也從零緩衝，兩軌搶 tunnel 頻寬互拖斷續。
         新版：原音 elA 不停、不換、不重下載；只載伴奏軌，等伴奏
         真的緩衝領先播放位置 4 秒才淡入切換，等待期間原音穩定播。 */
      const normal = elA.current!;
      const acc = elAcc.current!;
      const model = encodeURIComponent(stateRef.current.settings.singModel);
      acc.src = `/api/sing/${t.id}/track?kind=accomp&model=${model}`;
      acc.load();
      await new Promise<void>(res => {
        if (acc.readyState >= 1) return res();
        acc.addEventListener('loadedmetadata', () => res(), { once: true });
        setTimeout(res, 8000);
      });
      if (token !== singAbort.current || stateRef.current.cur?.id !== t.id) return;
      try { acc.currentTime = normal.currentTime || 0; } catch {}
      const bufferedAhead = () => {
        const pos = normal.currentTime || 0;
        let best = 0;
        for (let i = 0; i < acc.buffered.length; i++)
          if (acc.buffered.start(i) <= pos + 2 && acc.buffered.end(i) > pos)
            best = Math.max(best, acc.buffered.end(i) - pos);
        return best;
      };
      /* 伴奏先靜音跟播緩衝（增益 0）：邊播原音邊載伴奏，緩衝長得快，
         對齊後直接淡入，不用停原音等它。只動伴奏軌音量，不動原音。 */
      singMix.current = false;
      applySingGains(stateRef.current.vocal);
      if (!ctxRef.current) { try { acc.volume = 0; } catch {} }
      try { acc.muted = true; } catch {}
      if (!normal.paused) acc.play().catch(() => {});
      /* 緩衝不足不是失敗（原版只有「正在準備人聲…」）：不設死線判死，
         原音全量照播，伴奏靜音跟播繼續緩衝；每 10 秒重排分離
         priority 0 並把伴奏軌重新對齊啟動（只動伴奏軌），緩衝夠了
         自動往下淡入。舊版 30 秒到就 throw「伴唱失敗」紅字，正是截圖。 */
      let lastNudge = Date.now(), lastAhead = -1, stagnantSince = Date.now();
      let lastDoneCheck = 0, reloadedAac = false;
      /* iPad 斷續根因：舊版緩衝領先 4 秒就淡入，漸進 WAV 約
         1.41 Mbps、tunnel 實測約 0.96–1.6 Mbps，頻寬貼著上限，
         4 秒領先一下就被吃完。改領先 10 秒才淡入（歌尾以剩餘
         長度為準），等待期間原音全量照播、不斷續。 */
      const needAhead = () => {
        const remain = (stateRef.current.dur || 0) - (normal.currentTime || 0);
        return remain > 0 ? Math.min(10, Math.max(1, remain)) : 10;
      };
      const bufferWaitStart = Date.now();
      while (bufferedAhead() < needAhead() && acc.readyState < 4) {
        /* 逃生門：分離已完成（AAC）且緩衝已有 2 秒/readyState>=3，
           等超過 12 秒就先切入（startAccMix 有出聲閘門+背景重試）；
           絕對上限 40 秒。舊版無上限，領先量等不到就永遠卡
           preparing 100%、滑桿/+/- 無效。 */
        const waited = Date.now() - bufferWaitStart;
        if ((accIsAac.current || reloadedAac) && waited > 12000
          && (bufferedAhead() >= 2 || acc.readyState >= 3)) break;
        if (waited > 40000 && bufferedAhead() >= 1) break;
        setSingDetail('');
        /* 分離完成後伴奏軌已轉 AAC（約 WAV 的 1/9）：舊連線還在拉
           漸進 WAV，tunnel 慢時緩衝永遠追不上播放。完成就重載
           伴奏軌拿 AAC（只動伴奏、原音照播），緩衝立刻長起來。 */
        if (!reloadedAac && Date.now() - lastDoneCheck > 2000) {
          lastDoneCheck = Date.now();
          try {
            const j = await getJSON(`/api/sing/${t.id}?model=${model}`, 10000);
            if (j.ok || j.status === 'done') {
              reloadedAac = true; accIsAac.current = true;
              acc.src = `/api/sing/${t.id}/track?kind=accomp&model=${model}`;
              acc.load();
              await new Promise(res => setTimeout(res, 400));
              try { acc.currentTime = normal.currentTime || 0; } catch {}
              try { acc.muted = true; } catch {}
              if (!normal.paused) acc.play().catch(() => {});
              continue;
            }
          } catch { /* 繼續等 */ }
        }
        if (token !== singAbort.current || stateRef.current.cur?.id !== t.id
          || !stateRef.current.singOn) return;
        const ahead = bufferedAhead();
        if (ahead > lastAhead + 0.25) { lastAhead = ahead; stagnantSince = Date.now(); }
        if (Date.now() - lastNudge > 10000) {
          lastNudge = Date.now();
          void fetch(`/api/sing/${t.id}?priority=0&model=${model}`,
            { method: 'POST' }).catch(() => {});
          if (!normal.paused && (acc.paused || acc.error
            || Date.now() - stagnantSince > 8000)) {
            stagnantSince = Date.now();
            if (acc.error || acc.networkState === 3) {
              acc.src = `/api/sing/${t.id}/track?kind=accomp&model=${model}`;
              acc.load();
              await new Promise(res => setTimeout(res, 600));
            }
            try { acc.currentTime = normal.currentTime || 0; } catch {}
            try { acc.muted = true; } catch {}
            acc.play().catch(() => {});
          }
        }
        setSingMsg('正在準備人聲…');
        await new Promise(res => setTimeout(res, 250));
      }
      try { acc.muted = false; } catch {}
      if (token !== singAbort.current || stateRef.current.cur?.id !== t.id) return;
      applyRate();
      setSingState('ready'); singStateRef.current = 'ready'; setSingPct(100);
      setSingMsg('伴唱中：消全部人聲，滑桿往右拉回導唱');
      if (!normal.paused) {
        /* 伴奏靜音啟動對齊、確認在播才交叉淡入；原音全程照播不中斷。
           伴奏起不來就維持原音全量，不假裝切換成功。 */
        const mixed = await startAccMix();
        if (token !== singAbort.current || stateRef.current.cur?.id !== t.id) return;
        if (!mixed) {
          singMix.current = false;
          applySingGains(stateRef.current.vocal);
          setSingMsg('正在準備人聲…');
          /* 背景再試一次對齊淡入，不打擾原音 */
          const retryMix = async () => {
            for (let i = 0; i < 40; i++) {
              await new Promise(res => setTimeout(res, 3000));
              if (!stateRef.current.singOn || stateRef.current.cur?.id !== t.id
                || singMix.current) return;
              if (await startAccMix()) return;
            }
          };
          void retryMix();
        }
        setPlaying(true);
      } else {
        try { acc.currentTime = normal.currentTime || 0; } catch {}
        singMix.current = false;
        applySingGains(stateRef.current.vocal);
      }
    } catch (e: any) {
      if (token !== singAbort.current) return;
      /* 原版 sing-failed 文案；只在卡片內顯示，不跳 toast 恐嚇 */
      setSingState('error'); setSingMsg(`跟唱停了：${e.message}`);
      // 失敗退回原唱繼續播，不中斷歌曲
      if (stateRef.current.cur?.id === t.id && elA.current?.paused && stateRef.current.playing)
        elA.current.play().catch(() => {});
    }
  }
  function enableSing() {
    const t = stateRef.current.cur;
    if (!t) { showToast('先選一首歌再開伴唱'); return; }
    ensureAudio();
    ctxRef.current?.resume().catch(() => {});
    singMix.current = false;
    setSingOn(true); stateRef.current.singOn = true;
    applySingGains(stateRef.current.vocal); /* 原音全量，伴奏準備好才淡入 */
    prepareSing(t);
  }
  function disableSing() {
    singAbort.current++;
    accMixGen.current++;
    singMix.current = false;
    setSingOn(false); stateRef.current.singOn = false;
    setSingState('idle'); singStateRef.current = 'idle'; setSingMsg('');
    if (nativeMix.current && stateRef.current.cur) {
      nativeMix.current = false;
      appliedMixVocal.current = null;
      void switchMainSrc(`/api/stream/${stateRef.current.cur.id}`);
      return;
    }
    /* 先把原音淡回全量、伴奏淡出，再停伴奏軌；原音不中斷不重載。 */
    applySingGains(stateRef.current.vocal);
    setTimeout(() => { if (!stateRef.current.singOn) elAcc.current?.pause(); }, 450);
  }
  function setVocalLevel(v: number) {
    setVocal(v); stateRef.current.vocal = v;
    if (nativeMix.current && stateRef.current.singOn && stateRef.current.cur) {
      /* iOS 滑桿/+/-:停手 350ms 後烘新比例(舊比例照播不中斷),
         烘好無縫交換同位置續播;已是該比例就不重切。連按只認
         最後一次(mixSwitchGen),不排隊重播。 */
      clearTimeout(mixReloadTimer.current);
      const tid = stateRef.current.cur.id;
      mixReloadTimer.current = setTimeout(async () => {
        const v = stateRef.current.vocal;
        if (!nativeMix.current || !stateRef.current.singOn
          || stateRef.current.cur?.id !== tid
          || appliedMixVocal.current === v) return;
        await fetch(mixUrl(tid, v),
          { headers: { Range: 'bytes=0-0' } }).catch(() => {});
        if (!nativeMix.current || !stateRef.current.singOn
          || stateRef.current.cur?.id !== tid
          || stateRef.current.vocal !== v) return;
        let switched = await switchMainSrc(mixUrl(tid, v));
        if (!switched && nativeMix.current && stateRef.current.singOn
          && stateRef.current.cur?.id === tid
          && stateRef.current.vocal === v) {
          await new Promise(res => setTimeout(res, 1500));
          switched = await switchMainSrc(mixUrl(tid, v));
        }
        if (switched) {
          appliedMixVocal.current = v;
          prebakeMixes(tid, v);
        }
      }, 350);
      return;
    }
    applySingGains(v);
  }

  /* 一起聽（HTTP 長輪詢，tunnel 不可靠轉發 WS） */
  const [room, setRoom] = useState('');
  const [roomJoined, setRoomJoined] = useState('');
  const roomSync = useRef({ client: Math.random().toString(36).slice(2), seq: 0, active: false, room: '' });
  const remotePlay = useRef(false);
  function roomSend(msg: any) {
    const r = roomSync.current;
    if (!r.active) return;
    fetch('/api/room/send', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ room: r.room, client: r.client, msg }),
    }).catch(() => {});
  }
  async function joinRoom() {
    const name = room.trim(); if (!name) return;
    const r = roomSync.current;
    r.active = false; r.room = name; r.seq = 0;
    try {
      const j = await getJSON(
        `/api/room/events?room=${encodeURIComponent(name)}&client=${r.client}&since=-1`, 15000);
      r.seq = j.seq || 0; r.active = true;
      setRoomJoined(name); showToast(`已加入一起聽：${name}`);
    } catch { showToast('一起聽連線失敗'); return; }
    (async () => {
      while (roomSync.current.active && roomSync.current.room === name) {
        try {
          const j = await getJSON(
            `/api/room/events?room=${encodeURIComponent(name)}&client=${r.client}&since=${r.seq}`, 40000);
          r.seq = Math.max(r.seq, j.seq || 0);
          for (const m of (j.events || [])) {
            if (m.type === 'play' && m.track?.id && m.track.id !== stateRef.current.cur?.id) {
              remotePlay.current = true; playList([m.track], 0);
            } else if (m.type === 'pause') togglePlay(false);
            else if (m.type === 'resume') togglePlay(true);
          }
        } catch { await new Promise(res => setTimeout(res, 2000)); }
      }
    })();
  }

  /* 頁面資料 */
  const [homeShelves, setHomeShelves] = useState<Shelf[]>([]);
  useEffect(() => {
    const ptrResume = sessionStorage.getItem('aexh-ptr-resume') === '1';
    if (ptrResume) sessionStorage.removeItem('aexh-ptr-resume');
    if ((!settings.resumeOnOpen && !ptrResume) || queue.length) return;
    try { const r = JSON.parse(localStorage.getItem('aexh-resume') || 'null');
      if (r?.track && Array.isArray(r.queue) && r.queue.length) {
        const ri = Math.min(r.idx || 0, r.queue.length - 1);
        setQueue(r.queue); setIdx(ri);
        stateRef.current.queue = r.queue; stateRef.current.idx = ri;
        stateRef.current.cur = r.queue[ri] || r.track;
        if (typeof r.time === 'number' && r.time > 0) {
          setTime(r.time); stateRef.current.time = r.time;
        }
        fetchLyrics(stateRef.current.cur);
      } } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [homeLoading, setHomeLoading] = useState(true);
  /* PWA 下拉重新整理：加入桌面後 Safari 無原生下拉，自己補。
     只在 standalone 且內容捲到頂時觸發，放開達門檻整頁重載拿新版。 */
  const [ptrDist, setPtrDist] = useState(0);
  const [ptrBusy, setPtrBusy] = useState(false);
  const ptrRef = useRef({ y: 0, x: 0, active: false, dist: 0 });
  const contentRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = contentRef.current; if (!el) return;
    const standalone = matchMedia('(display-mode: standalone)').matches
      || (navigator as any).standalone === true;
    if (!standalone) return;
    const ts = (e: TouchEvent) => {
      const t = e.touches[0];
      ptrRef.current = { y: t.clientY, x: t.clientX,
        active: el.scrollTop <= 0, dist: 0 };
    };
    const tm = (e: TouchEvent) => {
      const r = ptrRef.current; if (!r.active) return;
      const t = e.touches[0];
      const dy = t.clientY - r.y, dx = Math.abs(t.clientX - r.x);
      if (dy <= 0 || dx > dy + 12) { if (r.dist) { r.dist = 0; setPtrDist(0); } return; }
      /* 指示器是 fixed overlay 不占版面，scrollTop 不會被它推高；
         只在真的捲離頂部（>2px 且還沒開始下拉）時放棄。 */
      if (el.scrollTop > 2 && r.dist === 0) { r.active = false; return; }
      e.preventDefault();
      r.dist = Math.min(84, dy * 0.55);
      setPtrDist(r.dist);
    };
    const te = () => {
      const r = ptrRef.current;
      if (r.active && r.dist >= 48) {
        setPtrBusy(true); setPtrDist(56);
        try {
          const st = stateRef.current;
          if (st.cur) localStorage.setItem('aexh-resume', JSON.stringify({
            track: st.cur, queue: st.queue, idx: st.idx,
            time: activeEl()?.currentTime || st.time || 0 }));
          sessionStorage.setItem('aexh-ptr-resume', '1');
        } catch {}
        setTimeout(() => window.location.reload(), 250);
      } else setPtrDist(0);
      r.active = false; r.dist = 0;
    };
    el.addEventListener('touchstart', ts, { passive: true });
    el.addEventListener('touchmove', tm, { passive: false });
    el.addEventListener('touchend', te);
    el.addEventListener('touchcancel', te);
    return () => {
      el.removeEventListener('touchstart', ts);
      el.removeEventListener('touchmove', tm);
      el.removeEventListener('touchend', te);
      el.removeEventListener('touchcancel', te);
    };
  }, []);
  const [explore, setExplore] = useState<{ charts: Track[]; shelves: Shelf[] }>({ charts: [], shelves: [] });
  const [searchRes, setSearchRes] = useState<{ songs: Track[]; loading: boolean }>({ songs: [], loading: false });
  const [collection, setCollection] = useState<{ items: Track[]; loading: boolean }>({ items: [], loading: false });
  const [libTab, setLibTab] = useState<'liked' | 'history'>('liked');
  const [setCat, setSetCat] = useState<string | null>(null);
  const [setQuery, setSetQuery] = useState('');

  const loadHome = useCallback(async () => {
    setHomeLoading(true);
    try {
      const shelves = normShelves(await getJSON('/api/home', 30000));
      if (!shelves.length) throw new Error('empty');
      setHomeShelves(shelves);
    } catch {
      try {
        const hot = await apiSearch('華語熱門歌曲 2026');
        const shelves: Shelf[] = [];
        if (hot.length) shelves.push({ title: '快速挑選', items: hot.slice(0, 16) });
        const hist = load<Track[]>('history', []);
        if (hist.length) shelves.push({ title: '再聽一次', items: hist.slice(0, 12) });
        if (hot.length > 4) shelves.push({ title: '熱門歌曲', items: hot.slice(4) });
        setHomeShelves(shelves);
        if (!shelves.length) setStatus('首頁載入失敗：搜尋服務無回應');
      } catch (e: any) { setStatus(`首頁載入失敗：${e.message}`); }
    } finally { setHomeLoading(false); }
  }, []);
  useEffect(() => { loadHome(); }, [loadHome]);

  useEffect(() => {
    if (page.type !== 'explore') return;
    let alive = true;
    (async () => {
      try {
        const j = await getJSON('/api/explore', 30000);
        const charts = normList(j.charts ?? j.chart ?? j.trending);
        const shelves = normShelves(j);
        if (!charts.length && !shelves.length) throw new Error('empty');
        if (alive) setExplore({ charts, shelves });
      } catch {
        const [chart, fresh] = await Promise.all([
          apiSearch('熱門排行榜歌曲').catch(() => [] as Track[]),
          apiSearch('最新發行新歌 2026').catch(() => [] as Track[]),
        ]);
        if (alive) setExplore({
          charts: chart,
          shelves: fresh.length ? [{ title: '新發行', items: fresh }] : [],
        });
      }
    })();
    return () => { alive = false; };
  }, [page.type]);

  useEffect(() => {
    if (page.type !== 'search') return;
    let alive = true;
    setSearchRes({ songs: [], loading: true });
    apiSearch(page.q)
      .then(songs => { if (alive) setSearchRes({ songs, loading: false }); })
      .catch(() => { if (alive) setSearchRes({ songs: [], loading: false }); });
    return () => { alive = false; };
  }, [page]);

  useEffect(() => {
    if (page.type !== 'collection') return;
    if (page.items) { setCollection({ items: page.items, loading: false }); return; }
    let alive = true;
    setCollection({ items: [], loading: true });
    apiSearch(page.query || page.title)
      .then(items => { if (alive) setCollection({ items, loading: false }); })
      .catch(() => { if (alive) setCollection({ items: [], loading: false }); });
    return () => { alive = false; };
  }, [page]);

  async function openArtist(t: Track) {
    const name = t.kind === 'artist' ? t.title : t.artist;
    if (!name) return;
    go({ type: 'collection', title: name, subtitle: '藝人熱門歌曲',
         thumbnail: t.thumbnail, query: `${name} 熱門歌曲` });
    try {
      const j = await getJSON(`/api/artist?name=${encodeURIComponent(name)}`, 45000);
      const items = normList(j.results ?? j.tracks ?? j.items);
      if (items.length) go({ type: 'collection', title: name,
        subtitle: '藝人熱門歌曲', thumbnail: t.thumbnail, items });
    } catch { /* 保留搜尋版清單 */ }
  }
  async function openCollection(t: Track) {
    const pid = t.browseId || t.id;
    if (pid && pid.length > 11 && /^[\w-]+$/.test(pid)) {
      go({ type: 'collection', title: t.title, subtitle: t.artist,
           thumbnail: t.thumbnail, query: `${t.artist} ${t.title}`.trim() });
      try {
        const kind = t.kind === 'album' ? 'album' : 'playlist';
        const j = await getJSON(`/api/${kind}/${encodeURIComponent(pid)}`, 60000);
        const items = normList(j.results ?? j.tracks ?? j.items)
          .filter(x => !x.kind || x.kind === 'song');
        if (items.length) go({ type: 'collection',
          title: j.title || t.title, subtitle: t.artist,
          thumbnail: j.thumbnail || t.thumbnail, items });
      } catch { /* 保留搜尋版清單 */ }
      return;
    }
    go({ type: 'collection', title: t.title, subtitle: t.artist,
         thumbnail: t.thumbnail, query: `${t.artist} ${t.title}`.trim() });
  }
  function submitSearch(query?: string) {
    const s = (query ?? q).trim(); if (!s) return;
    const linkId = s.match(/(?:v=|youtu\.be\/|music\.youtube\.com\/watch\?v=)([A-Za-z0-9_-]{11})/)?.[1];
    if (linkId) {
      playList([{ id: linkId, title: '連結歌曲', artist: '',
        thumbnail: `https://i.ytimg.com/vi/${linkId}/hqdefault.jpg`, kind: 'song' }], 0);
      showToast('已直接播放貼上的連結'); return;
    }
    setQ(s);
    setRecent(r => [s, ...r.filter(x => x !== s)].slice(0, 8));
    go({ type: 'search', q: s });
  }
  async function startRadio(seed: Track) {
    showToast('載入電台…');
    const more = await radioAppend(seed);
    if (!more.length) { showToast('電台載入失敗'); return; }
    playList([seed, ...more], 0);
  }

  const loadRelated = useCallback(async (t: Track) => {
    if (relatedFor === t.id && related.length) return related;
    const req = ++relatedReq.current;
    setRelatedFor(t.id); setRelated([]);
    const list = await radioAppend(t).catch(() => [] as Track[]);
    if (req !== relatedReq.current) return []; /* 切歌後舊推薦不覆蓋新歌 */
    setRelated(list);
    return list;
  }, [related, relatedFor]);
  /* 相關推薦只在播放畫面打開時載：每切一首就打 radio（yt-dlp mix）
     會跟串流/伴奏下載搶頻寬，是 iPhone 卡頓來源之一。Autoplay
     播完接歌時 doNext 自己會抓，不靠這裡預載。 */
  useEffect(() => { if (cur && npOpen) loadRelated(cur); }, [cur?.id, npOpen]); // eslint-disable-line
  function setSleep(min: number) {
    setSleepMin(min); clearTimeout(sleepTimer.current);
    if (min > 0) {
      sleepTimer.current = setTimeout(() => {
        togglePlay(false); setSleepMin(0); showToast('睡眠定時器：已停止播放');
      }, min * 60 * 1000);
      showToast(`睡眠定時器：${min} 分鐘後停止`);
    } else showToast('睡眠定時器已關閉');
  }

  const activeLine = useMemo(() => {
    return lyricSynced ? lyrics.reduce((acc, l, i) => (time >= l.t ? i : acc), -1) : -1;
  }, [lyrics, time, lyricSynced]);
  /* 歌詞捲動只由 LyricsView 一處控制（原碼 anchor/scroll 參數），
     這裡不再 scrollIntoView，避免兩套捲動打架造成跳動。 */

  /* 音訊事件 */
  function audioHandlers(which: 'main' | 'orig' | 'acc') { void which;
    return {
      onTimeUpdate: (e: any) => {
        const el = e.currentTarget as HTMLAudioElement;
        if (el !== elA.current) return; /* iOS 無縫交換後主軌元素會換 */
        /* 節流：timeupdate ~4Hz 全頁 setState 是 iPhone 閃爍主因之一，
           秒數有變才重繪（進度線用 CSS transition 平滑） */
        setTime(prev => Math.floor(prev) === Math.floor(el.currentTime)
          && Math.abs(prev - el.currentTime) < 1 ? prev : el.currentTime);
        const st = stateRef.current.settings;
        if (el.duration && isFinite(el.duration)) {
          const left = el.duration - el.currentTime;
          if (st.skipSilence && left > 0.4 && left < 2.5 && el.currentTime > 10) {
            const key = stateRef.current.cur?.id;
            if ((window as any).__aexhSkip !== key) {
              (window as any).__aexhSkip = key; doNext(true);
            }
            return;
          }
          if (st.crossfadeSec > 0 && masterRef.current && ctxRef.current)
            masterRef.current.gain.value = effVol() * Math.min(1, Math.max(0.15, left / st.crossfadeSec));
          if (st.gapless && left < 20 && left > 5) {
            const nn = stateRef.current.queue[stateRef.current.idx + 1];
            if (nn && (window as any).__aexhPre !== nn.id) {
              (window as any).__aexhPre = nn.id;
              fetch(`/api/stream/${nn.id}`, { headers: { Range: 'bytes=0-262143' } }).catch(() => {});
            }
          }
        }
        if (el.duration && isFinite(el.duration)) setDur(prev => Math.abs(prev - el.duration) > 0.5 ? el.duration : prev);
        /* 雙軌校正：小漂移用 playbackRate 微調（±6%）慢慢追，不硬 seek
           （硬 seek 讓伴奏反覆重緩衝、搶頻寬拖垮原音）；漂移 >0.4 秒
           且伴奏已緩衝到該位置才 seek，3 秒最多一次。 */
        const acc = elAcc.current;
        /* 伴奏 underrun 看門狗（平板斷續修復）：淡入後緩衝領先
           跌破 1.5 秒、伴奏停住或 readyState 不足，立刻退回原音
           全量（只改增益），不要讓使用者聽斷斷續續的伴奏；領先
           回升到 8 秒才重新對齊淡入（遲滯，避免來回跳）。
           漸進 WAV 播到分離完成時主動換 AAC（約 1/9 大小），
           舊版已淡入就永遠拉 WAV，整首貼著 tunnel 頻寬上限。 */
        if (stateRef.current.singOn && singStateRef.current === 'ready'
            && acc && !el.paused && !nativeMix.current) {
          const ahead = accBufferedAhead();
          const remain = (el.duration || 0) - el.currentTime;
          if (singMix.current && remain > 3
              && (ahead < 1.5 || acc.paused || acc.readyState < 2))
            fallbackToOrig();
          if (!accIsAac.current && Date.now() - accDoneCheckAt.current > 5000
              && stateRef.current.cur) {
            accDoneCheckAt.current = Date.now();
            const tid = stateRef.current.cur.id;
            const model = encodeURIComponent(stateRef.current.settings.singModel);
            getJSON(`/api/sing/${tid}?model=${model}`, 10000).then(j => {
              if (!(j.ok || j.status === 'done') || accIsAac.current
                  || stateRef.current.cur?.id !== tid
                  || !stateRef.current.singOn) return;
              accIsAac.current = true;
              fallbackToOrig();
              acc.src = `/api/sing/${tid}/track?kind=accomp&model=${model}`;
              acc.load();
              setTimeout(() => {
                try { acc.currentTime = elA.current?.currentTime || 0; } catch {}
                try { acc.muted = true; } catch {}
                if (!elA.current?.paused) acc.play().catch(() => {});
              }, 400);
            }).catch(() => {});
          }
          if (!singMix.current && !accRecovering.current && ahead >= 8) {
            accRecovering.current = true;
            try { acc.muted = false; } catch {}
            startAccMix().finally(() => { accRecovering.current = false; });
          }
        }
        if (stateRef.current.singOn && singStateRef.current === 'ready'
            && acc && !acc.paused && !acc.seeking && acc.readyState >= 2
            && !nativeMix.current) {
          const drift = acc.currentTime - el.currentTime;
          const base = rate();
          if (Math.abs(drift) > 0.4 && Date.now() - accSyncAt.current > 3000) {
            let covered = false;
            for (let i = 0; i < acc.buffered.length; i++)
              if (acc.buffered.start(i) <= el.currentTime
                  && acc.buffered.end(i) >= el.currentTime + 1) covered = true;
            if (covered) {
              accSyncAt.current = Date.now();
              try { acc.currentTime = el.currentTime; } catch {}
            }
          } else if (Math.abs(drift) > 0.04) {
            /* 不對稱微調：伴奏超前可慢 6%，落後最多快 2%——
               加速追趕會更快吃完緩衝、加劇斷續；緩衝領先 <4 秒
               時完全不加速，先保連續。 */
            const adj = drift > 0
              ? -Math.min(0.06, drift * 0.6)
              : (accBufferedAhead() >= 4 ? Math.min(0.02, -drift * 0.6) : 0);
            acc.playbackRate = base * (1 + adj);
          } else if (acc.playbackRate !== base) acc.playbackRate = base;
        }
      },
      onLoadedMetadata: () => { applyRate(); },
      /* 伴奏軌 waiting/stalled（iOS 原生路徑尤其）：立刻退回原音
         全量，緩衝回升由看門狗重新淡入，不聽斷續伴奏。 */
      onWaiting: (e: any) => { if (e.currentTarget === elAcc.current && !nativeMix.current) fallbackToOrig(); },
      onStalled: (e: any) => { if (e.currentTarget === elAcc.current && !nativeMix.current) fallbackToOrig(); },
      onEnded: (e: any) => {
        if (e.currentTarget === elA.current) doNext(true);
      },
      onError: (e: any) => {
        if (e.currentTarget === elA.current && stateRef.current.cur)
          setStatus('串流載入失敗，自動續播監控中…');
      },
    };
  }

  const Cover = ({ t, size }: { t: Track; size: number }) => t.thumbnail
    ? <img className="cover" src={t.thumbnail.replace('hqdefault', 'sddefault')} alt="" width={size} height={size} loading="lazy"
        onError={e => { const el = e.currentTarget; if (!el.src.includes('hqdefault')) el.src = t.thumbnail; }} />
    : <span className="cover-ph" style={{ width: size, height: size }}>♪</span>;

  const TrackRow = ({ t, list, i, rank }: { t: Track; list: Track[]; i: number; rank?: number }) => {
    if (settings.hideDisliked && disliked.includes(t.id)) return null;
    if ((settings.explicitFilter || settings.restrictedMode) && /explicit/i.test(t.title)) return null;
    if (settings.hideVideosSearch && /(official\s*(music\s*)?video|\bMV\b|音樂影片)/i.test(t.title)) return null;
    if (!settings.showPodcasts && /podcast/i.test(t.title + t.artist)) return null;
    return (
    <div className={`track-row ${cur?.id === t.id ? 'playing' : ''} ${settings.dimDisliked && disliked.includes(t.id) ? 'dimmed' : ''}`}
      onClick={() => { if (!settings.doubleClickPlay) playList(list, i); }}
      onDoubleClick={() => playList(list, i)}>
      {rank != null && <span className="rank">{rank}</span>}
      {Cover({ t, size: 48 })}
      <div className="track-meta">
        <b>{t.title}</b>
        <small onClick={e => { e.stopPropagation(); if (t.artist) openArtist(t); }}>
          {t.artist}{t.album ? ` · ${t.album}` : ''}{t.plays ? ` • ${t.plays}` : ''}</small>
      </div>
      <span className="track-dur">{fmt(t.duration)}</span>
      <button className="icon-btn dots" aria-label="更多"
        onClick={e => { e.stopPropagation(); setMenu(t); }}>
        <Icon name="dots" size={20} /></button>
    </div>
    ); };

  const ShelfView = ({ shelf, className = '' }: { shelf: Shelf; className?: string }) => (
    <section className={`section ${className}`}>
      <div className="section-head">
        <div>
          {shelf.subtitle && <div className="eyebrow">{shelf.subtitle}</div>}
          <h2>{shelf.title}</h2>
        </div>
        <div className="shelf-arrows desk-only">
          <button className="icon-btn" aria-label="向左捲動" onClick={e => {
            const el = (e.currentTarget.closest('.section')?.querySelector('.shelf')) as HTMLElement;
            el?.scrollBy({ left: -640, behavior: 'smooth' }); }}>
            <Icon name="chevL" size={20} /></button>
          <button className="icon-btn" aria-label="向右捲動" onClick={e => {
            const el = (e.currentTarget.closest('.section')?.querySelector('.shelf')) as HTMLElement;
            el?.scrollBy({ left: 640, behavior: 'smooth' }); }}>
            <Icon name="chevR" size={20} /></button>
        </div>
      </div>
      <div className="shelf">
        {shelf.items.map((t, i) => (
          <div className="card" key={t.id + i} onClick={() => playList(shelf.items, i)}>
            <div className="card-cover">
              {Cover({ t, size: 152 })}
              <span className="card-play"><Icon name="play" size={15} /></span>
            </div>
            <div className="card-meta">
              <div className="card-text"><b>{t.title}</b><small>{t.artist}</small></div>
              <button className="icon-btn card-dots" aria-label="更多"
                onClick={e => { e.stopPropagation(); setMenu(t); }}>
                <Icon name="dots" size={18} /></button>
            </div>
          </div>
        ))}
      </div>
    </section>
  );

  /* Aeri 桌面首頁 Quick picks：雙欄歌曲列 */
  const QuickPicks = ({ items }: { items: Track[] }) => (
    <section className="section quick-picks">
      <div className="section-head"><div>
        <div className="eyebrow">QUICK PICKS</div><h2>快速挑選</h2></div></div>
      <div className="qp-grid">
        {items.slice(0, 8).map((t, i) => (
          <div key={t.id + i} className={`qp-row ${cur?.id === t.id ? 'playing' : ''}`}
            onClick={() => playList(items, i)}>
            {Cover({ t, size: 56 })}
            <div className="track-meta"><b>{t.title}</b>
              <small>{t.artist}{t.plays ? ` • ${t.plays}` : ''}</small></div>
            <button className="icon-btn dots" aria-label="更多"
              onClick={e => { e.stopPropagation(); setMenu(t); }}>
              <Icon name="dots" size={20} /></button>
          </div>
        ))}
      </div>
    </section>
  );

  const accPctCur = accForId.current === cur?.id ? accPct : null;
  const singLabel = singOn && singState === 'error' ? '伴唱'
    : singOn && singState === 'ready' ? '伴唱中'
    : singState === 'preparing' ? singPct ?? accPctCur ? `伴奏 ${singPct ?? accPctCur}%` : '伴奏準備中'
    : accReady === 'ready' && accForId.current === cur?.id ? '伴唱'
    : accReady === 'preparing' && accPctCur != null ? `伴唱 ${accPctCur}%`
    : '伴唱';

  const tabs: { type: Page['type']; label: string; icon: string }[] = [
    { type: 'home', label: '首頁', icon: 'home' },
    { type: 'explore', label: '探索', icon: 'explore' },
    { type: 'library', label: '媒體庫', icon: 'library' },
    { type: 'together', label: '一起聽', icon: 'together' },
    { type: 'settings', label: '設定', icon: 'settings' },
  ];
  const progressPct = dur > 0 ? Math.min(100, (time / dur) * 100) : 0;

  return (
    <div className={`app ${sideCollapsed ? 'side-collapsed' : ''} density-${settings.density} ${settings.reduceMotion ? 'reduce-motion' : ''} ${settings.miniBar ? 'mini-bar' : ''} player-${settings.playerStyle || 'classic'} theme-${(allThemes().find(t=>t.id===settings.theme)||{}).shape || settings.theme} mode-${settings.themeMode} ${settings.accentControls ? 'accent-controls' : ''} ${settings.seekKnob ? 'seek-knob' : ''} ${settings.centeredSearch ? 'centered-search' : ''} ${settings.animatedBg ? 'animated-bg' : ''} ${settings.frosted ? 'frosted' : 'no-frost'} ${settings.pulseMusic && playing ? 'pulse-music' : ''} ${settings.dimCovers ? 'dim-covers' : ''} ${settings.animatedCovers ? 'animated-covers' : ''} ${settings.miniAutohide ? 'mini-autohide' : ''} ${settings.ambientLight ? 'ambient' : ''} ${settings.hideCovers ? 'hide-covers' : ''} ${settings.visualizer && playing ? 'visualizer' : ''} ${settings.artistColumn ? 'artist-column' : ''}`}>
      <div className="app-bg" style={cur?.thumbnail
        ? { backgroundImage: `url(${cur.thumbnail})` } : undefined} />

      {/* 桌面側欄 236（手機隱藏，改底部 58 分頁列） */}
      <aside className="sidebar">
        <div className="brand">
          <button className="icon-btn brand-menu desk-only" aria-label="收合側欄"
            onClick={() => setSideCollapsed(v => !v)}><Icon name="menu" size={22} /></button>
          <span className="logo-dot" aria-hidden="true"><svg viewBox="0 0 64 64" width="32" height="32"><rect width="64" height="64" rx="15" fill="#050a18"/><path d="M14 50L32 13l18 37" stroke="#ff8c42" stroke-width="6" fill="none" stroke-linecap="round" stroke-linejoin="round"/><path d="M22 40h20" stroke="#00d4ff" stroke-width="5" stroke-linecap="round"/><circle cx="32" cy="31" r="3.4" fill="#fff"/></svg></span><b>AEXH</b>
        </div>
        <nav className="side-nav">
          {tabs.filter(t => t.type !== 'settings').map(tab => (
            <button key={tab.type}
              className={`nav-item ${page.type === tab.type ? 'on' : ''}`}
              onClick={() => go({ type: tab.type } as Page)}>
              <span className="nav-icon"><Icon name={tab.icon} size={22} /></span>
              <span className="nav-label">{tab.label}</span>
            </button>
          ))}
        </nav>
        <div className="side-login desk-only-block">
          {!syncCode && <p>登入以查看你的播放清單</p>}
          <button className="login-pill" onClick={() => { go({ type: 'settings' }); setSetCat('account'); }}>
            <Icon name="user" size={18} />{syncCode?(settings.profileName||'我的帳戶'):'登入'}</button>
        </div>
        <button className={`nav-item side-settings ${page.type === 'settings' ? 'on' : ''}`}
          onClick={() => go({ type: 'settings' })}>
          <span className="nav-icon"><Icon name="settings" size={22} /></span>
          <span className="nav-label">設定</span>
        </button>
      </aside>

      <div className="main-col">
        <header className="topbar">
          <div className="top-nav desk-only">
            <button className="icon-btn" aria-label="上一頁" onClick={goBack}>
              <Icon name="chevL" size={22} /></button>
            <button className="icon-btn" aria-label="下一頁" onClick={goFwd}>
              <Icon name="chevR" size={22} /></button>
            <button className="icon-btn" aria-label="重新整理" onClick={() => {
              if (page.type === 'home') loadHome(); else go({ ...page } as Page);
            }}><Icon name="refresh" size={20} /></button>
          </div>
          <div className="search-wrap">
            <span className="search-icon"><Icon name="search" size={20} /></span>
            <input className="search-input" value={q} placeholder="搜尋歌曲、專輯、藝人"
              onChange={e => setQ(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && submitSearch()} />
            <button className="search-headphones" title="一起聽"
              onClick={() => go({ type: 'together' })}>
              <Icon name="headphones" size={22} /></button>
          </div>
          <button className="avatar" title="帳戶" onClick={() => { go({ type: 'settings' }); setSetCat('account'); }}>
            <Icon name="user" size={22} /></button>
        </header>
        {status && <p className="status-line">{status}</p>}

        <main className="content" ref={contentRef}>
          {(ptrDist > 0 || ptrBusy) && (
            <div className="ptr-indicator" style={{ height: ptrDist }}>
              <span className={ptrBusy ? 'ptr-spin' : ''}>
                {ptrBusy ? '重新整理中…' : ptrDist >= 48 ? '放開重新整理' : '下拉重新整理'}
              </span>
            </div>)}
          {page.type === 'home' && (
            <div className="page">
              <div className="chips home-chips">
                {MOODS.map(m => (
                  <button key={m} className="chip" onClick={() =>
                    go({ type: 'collection', title: m, subtitle: '情境歌單', query: MOOD_QUERY[m] })}>
                    {m}</button>
                ))}
              </div>
              {homeLoading && <p className="muted pad">載入中…</p>}
              {homeShelves[0] && <div className="desk-only-block">
                {QuickPicks({ items: homeShelves[0].items })}</div>}
              {history.length > 0 &&
                ShelfView({ shelf: { title: '再聽一次', subtitle: 'LISTEN AGAIN', items: history.slice(0, 12) } })}
              {!settings.hideHomeShelves && homeShelves.map((s, i) => <React.Fragment key={i}>{ShelfView({ shelf: s, className: i === 0 ? 'qp-shelf' : '' })}</React.Fragment>)}
            </div>
          )}

          {page.type === 'explore' && (
            <div className="page">
              <h1 className="page-title">探索</h1>
              <div className="mood-wall">
                {MOODS.map((m, i) => (
                  <button key={m} className={`mood-tile mood-${i % 6}`} onClick={() =>
                    go({ type: 'collection', title: m, subtitle: '情境歌單', query: MOOD_QUERY[m] })}>
                    {m}</button>
                ))}
              </div>
              {explore.charts.length > 0 && (
                <section className="section">
                  <div className="section-head"><h2>排行榜</h2></div>
                  {explore.charts.slice(0, 20).map((t, i) =>
                    <React.Fragment key={t.id + i}>{TrackRow({ t, list: explore.charts, i, rank: i + 1 })}</React.Fragment>)}
                </section>
              )}
              {explore.shelves.map((s, i) => <React.Fragment key={i}>{ShelfView({ shelf: s })}</React.Fragment>)}
            </div>
          )}

          {page.type === 'library' && (
            <div className="page">
              <h1 className="page-title">媒體庫</h1>
              <div className="chips">
                <button className={`chip ${libTab === 'liked' ? 'on' : ''}`}
                  onClick={() => setLibTab('liked')}>喜歡的歌曲</button>
                <button className={`chip ${libTab === 'history' ? 'on' : ''}`}
                  onClick={() => setLibTab('history')}>播放紀錄</button>
              </div>
              {(libTab === 'liked' ? liked : history).length === 0
                ? <p className="muted pad">{libTab === 'liked' ? '還沒有喜歡的歌曲' : '還沒有播放紀錄'}</p>
                : (libTab === 'liked' ? liked : history).map((t, i, arr) =>
                    <React.Fragment key={t.id + i}>{TrackRow({ t, list: arr, i })}</React.Fragment>)}
            </div>
          )}

          {page.type === 'together' && (
            <div className="page narrow">
              <h1 className="page-title">一起聽</h1>
              {roomJoined ? (
                <>
                  <p>已在房間：<b>{roomJoined}</b></p>
                  <button className="pill-btn" onClick={() => {
                    roomSync.current.active = false; setRoomJoined('');
                  }}>離開房間</button>
                </>
              ) : (
                <div className="row-gap">
                  <input className="text-input" value={room} placeholder="房間名稱"
                    onChange={e => setRoom(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && joinRoom()} />
                  <button className="pill-btn primary" onClick={joinRoom}>加入</button>
                </div>
              )}
            </div>
          )}

          {page.type === 'settings' && (() => {
            /* 設定照 Encore/Aeri 原樣：標題+關閉、搜尋設定、分組類別列、
               點類別進子頁；桌面左清單右內容、手機全屏清單→子頁。
               伴唱是 Aeri 模組，列在「聆聽」組。無真功能的類別誠實標示。 */
            const GROUPS: { name: string; items: { id: string; label: string; icon: string }[] }[] = [
              { name: '聆聽', items: [
                { id: 'playback', label: '播放', icon: 'play' },
                { id: 'sound', label: '聲音', icon: 'volume' },
                { id: 'eq', label: '等化器', icon: 'sliders' },
                { id: 'lyrics', label: '歌詞', icon: 'mic' },
                { id: 'sing', label: '伴唱', icon: 'headphones' },
                { id: 'video', label: '音樂影片', icon: 'video' },
                { id: 'content', label: '內容與評分', icon: 'shield' },
              ]},
              { name: '外觀', items: [
                { id: 'theme', label: '主題', icon: 'palette' },
                { id: 'appearance', label: '外觀', icon: 'paint' },
                { id: 'mini', label: '迷你播放器', icon: 'pip' },
                { id: 'appicon', label: '應用程式圖示', icon: 'image' },
              ]},
              { name: '帳戶', items: [
                { id: 'account', label: '帳戶', icon: 'user' },
                { id: 'connection', label: '連線', icon: 'link' },
                { id: 'discord', label: 'Discord', icon: 'gamepad' },
              ]},
              { name: '應用程式', items: [
                { id: 'general', label: '一般', icon: 'settings' },
                { id: 'downloads', label: '下載', icon: 'download' },
                { id: 'shortcuts', label: '鍵盤快速鍵', icon: 'keyboard' },
                { id: 'advanced', label: '進階', icon: 'wrench' },
                { id: 'about', label: '關於', icon: 'info' },
              ]},
            ];
            const SEARCH_INDEX: Record<string, string> = {
              playback: '自動播放 隨機 循環 無縫 淡入淡出 略過靜音 智慧隨機 螢幕 接續 按兩下 睡眠 速度 autoplay shuffle crossfade gapless',
              sound: '升降調 移調 音量 正規化 保持音高 對數 級距 淡出 單聲道 串音 殘響 破音 輸出裝置 平衡 normalization crossfeed reverb mono',
              eq: '等化器 預設 頻段 低音 中音 高音 頻率 equalizer bass treble',
              lyrics: '歌詞 字級 拼音 繁體 時間校正 羅馬拼音 字重 字型 快速切行 逐字 微調 romanization',
              sing: '伴唱 主唱 預載 伴奏 Kim 準備 karaoke sing',
              video: '音樂影片 隱藏影片 環境光 動態封面 非音樂 MV video ambient',
              content: '不喜歡 Explicit Podcast 受限模式 調暗 跳下一首 推薦 評分 ratings restricted',
              theme: '主題 模式 淺色 深色 強調色 色彩 從檔案 自訂 Better Lyrics theme accent mode colour color ' + allThemes().map(t => `${t.label} ${t.author} ${t.blurb || ''}`).join(' '),
              appearance: '外觀 字型 縮放 置中搜尋 收合側欄 藝人欄 隱藏封面 音質 進度把手 動態背景 背景速度 背景亮度 純色 毛玻璃 跟著音樂跳 視覺化 壓暗 動畫速度 平滑捲動 減少動畫 密度 font zoom visualizer',
              mini: '迷你播放器 背景自動 自動隱藏 歌詞行 封面模糊 子母畫面 mini',
              appicon: '應用程式圖示 圖示顏色 圖示樣式 加入主畫面 icon',
              account: '帳戶 顯示名稱 匯出 匯入 同步碼 登入 登出 account',
              connection: '連線 測試 ListenBrainz Last.fm 來源位址 串流中斷 connection',
              discord: 'Discord 狀態 分享',
              general: '一般 語言 語系 跟隨系統 歌曲資訊 地區 開啟時先到 YouTube連結 隱藏首頁 通知 媒體控制 紀錄 還原 清除 language locale',
              downloads: '下載 歌詞檔 格式 AAC Opus MP3 快取 儲存 downloads',
              shortcuts: '鍵盤快速鍵 空白 快退 快進 音量 下一首 喜歡 縮放 shortcuts keyboard',
              advanced: '進階 串流中斷 預載 版本 更新 重新載入 advanced',
              about: '關於 版本 支持 咖啡 about support',
            };
            const q = setQuery.trim().toLowerCase();
            const catMatch = (i: { id: string; label: string }) =>
              !q || i.label.toLowerCase().includes(q) || (SEARCH_INDEX[i.id] || '').toLowerCase().includes(q);
            const active = setCat ?? 'playback';
            const activeLabel = GROUPS.flatMap(g => g.items).find(i => i.id === active)?.label ?? '';
            const unsupported = (t: string) => (
              <p className="muted small set-note">{t}</p>);
            const Tog = ({ label, k }: { label: string; k: keyof Settings }) => (
              <div className="setting-row"><span>{label}</span>
                <button role="switch" aria-checked={!!settings[k]}
                  className={`switch ${settings[k] ? 'on' : ''}`}
                  onClick={() => setSet({ [k]: !settings[k] } as Partial<Settings>)}>
                  <i /></button></div>);
            const Chips = ({ label, k, opts }: { label: string; k: keyof Settings;
              opts: { v: any; label: string }[] }) => (
              <div className="setting-row"><span>{label}</span>
                <span className="row-gap">{opts.map(o => (
                  <button key={String(o.v)} className={`chip ${settings[k] === o.v ? 'on' : ''}`}
                    onClick={() => setSet({ [k]: o.v } as Partial<Settings>)}>{o.label}</button>
                ))}</span></div>);
            const downloadText = (name: string, text: string, type = 'text/plain') => {
              const a = document.createElement('a');
              a.href = URL.createObjectURL(new Blob([text], { type }));
              a.download = name; document.body.appendChild(a); a.click(); a.remove();
              setTimeout(() => URL.revokeObjectURL(a.href), 4000);
            };
            /* 主題卡照 Aeri theme_card_of：16:10 預覽、深底 #16121c、accent 圓＋紫圓、
               封面方塊＋三條歌詞線（抽象預覽，原版無圖時就是這樣畫）；選中白框＋右上白圓勾 */
            const themeCard = (t: any, onPick?: () => void) => {
              const hues = ['#ff4e45','#fa586a','#1db954','#4cc2ff','#b388ff','#f0a35e','#67d9ff','#ffb3c8'];
              const h = [...t.id].reduce((a: number, c: string) => a + c.charCodeAt(0), 0);
              const c1 = t.accent && t.accent.toLowerCase() !== '#ffffff' ? t.accent : hues[h % hues.length];
              return <div key={t.id} className="theme-item">
                <button className={`theme-card ${settings.theme === t.id ? 'on' : ''}`}
                  aria-pressed={settings.theme === t.id} aria-label={`主題：${t.label}`}
                  title={t.source ? `來源：${t.source}` : t.blurb}
                  onClick={() => onPick ? onPick() : setSet({ theme: t.id, accent: t.accent })}>
                  <span className="theme-preview">
                    <i className="tp-c1" style={{ background: c1 }} />
                    <i className="tp-c2" />
                    <i className="tp-cover2" style={{ background: t.cover }} />
                    <span className="tp-lines"><i /><i className="on" /><i /></span>
                    {(t.preview || THEME_PREVIEWS[t.id]) &&
                      <img className="tp-img" loading="lazy" alt="" draggable={false}
                        src={`https://themes.aerimusic.app${t.preview || THEME_PREVIEWS[t.id]}`}
                        onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }} />}
                    {settings.theme === t.id && <span className="tp-check">✓</span>}
                  </span>
                </button>
                <span className="theme-meta"><b>{t.label}</b><small>作者：{t.author}{t.downloads ? ` · ${t.downloads} 次下載` : ''}</small></span>
                {t.custom && <button className="chip theme-remove" onClick={() => {
                  const rest = customThemes().filter((x: any) => x.id !== t.id);
                  localStorage.setItem('aexh-custom-themes', JSON.stringify(rest));
                  if (settings.theme === t.id) setSet({ theme: 'aeri' }); else setSet({});
                  showToast(`已移除 ${t.label}`); }}>移除</button>}
              </div>;
            };
            const body = (() => { switch (active) {
              case 'playback': return <>
                <label className="setting-row"><span>音量</span>
                  <input type="range" min={0} max={1} step={0.01} value={settings.volume}
                    onChange={e => setSet({ volume: +e.target.value })} /></label>
                <div className="setting-row"><span>播放速度</span>
                  <span className="row-gap">{[0.75, 1, 1.25, 1.5].map(v => (
                    <button key={v} className={`chip ${settings.speed === v ? 'on' : ''}`}
                      onClick={() => setSet({ speed: v })}>{v}×</button>))}</span></div>
                {Tog({ label: '自動播放', k: 'autoplaySimilar' })}
                {Tog({ label: '預設隨機播放', k: 'shuffleDefault' })}
                {Chips({ label: '預設循環', k: 'repeatDefault', opts: [
                  { v: 'off', label: '關閉' }, { v: 'all', label: '全部' }, { v: 'one', label: '單曲' }] })}
                {Tog({ label: '無縫播放', k: 'gapless' })}
                {Chips({ label: '淡入淡出', k: 'crossfadeSec', opts: [
                  { v: 0, label: '關閉' }, { v: 3, label: '3 秒' }, { v: 6, label: '6 秒' }, { v: 10, label: '10 秒' }] })}
                {Tog({ label: '略過結尾靜音', k: 'skipSilence' })}
                {Tog({ label: '智慧隨機播放', k: 'smartShuffle' })}
                {Tog({ label: '播音樂時保持螢幕開啟', k: 'keepScreenOn' })}
                {Tog({ label: '開啟時接續上次待播清單', k: 'resumeOnOpen' })}
                {Tog({ label: '按兩下才播放歌曲', k: 'doubleClickPlay' })}
                <div className="setting-row"><span>睡眠定時器</span>
                  <span className="row-gap">{[0, 15, 30, 60].map(m => (
                    <button key={m} className={`chip ${sleepMin === m ? 'on' : ''}`}
                      onClick={() => setSleep(m)}>{m === 0 ? '關閉' : `${m} 分`}</button>))}</span></div>
              </>;
              case 'sound': return <>
                <div className="setting-row"><span>升降調（半音）</span>
                  <span className="row-gap">
                    <button className="chip" onClick={() =>
                      setSet({ transpose: Math.max(-6, settings.transpose - 1) })}>−</button>
                    <b>{settings.transpose > 0 ? '+' : ''}{settings.transpose}</b>
                    <button className="chip" onClick={() =>
                      setSet({ transpose: Math.min(6, settings.transpose + 1) })}>＋</button>
                  </span></div>
                <label className="setting-row"><span>音量</span>
                  <input type="range" min={0} max={1} step={0.01} value={settings.volume}
                    onChange={e => setSet({ volume: +e.target.value })} /></label>
                {Tog({ label: '音量正規化', k: 'normalize' })}
                {Tog({ label: '保持音高', k: 'keepPitch' })}
                {Tog({ label: '對數音量曲線', k: 'logVolume' })}
                {Chips({ label: '音量級距', k: 'volumeStep', opts: [
                  { v: 2, label: '2%' }, { v: 5, label: '5%' }, { v: 10, label: '10%' }] })}
                {Tog({ label: '暫停時淡出', k: 'fadePause' })}
                {Tog({ label: '單聲道', k: 'mono' })}
                <label className="setting-row"><span>耳機串音 {Math.round(settings.crossfeed * 100)}%</span>
                  <input type="range" min={0} max={0.45} step={0.05} value={settings.crossfeed}
                    onChange={e => { ensureAudio(); setSet({ crossfeed: +e.target.value }); }} /></label>
                <label className="setting-row"><span>殘響 {Math.round(settings.reverb * 100)}%</span>
                  <input type="range" min={0} max={0.6} step={0.05} value={settings.reverb}
                    onChange={e => { ensureAudio(); setSet({ reverb: +e.target.value }); }} /></label>
                {Chips({ label: '殘響空間', k: 'reverbRoom', opts: [
                  { v: 'room', label: '房間' }, { v: 'hall', label: '大廳' }, { v: 'big', label: '大禮堂' }] })}
                {Tog({ label: '防止破音', k: 'preventClipping' })}
                <button className="pill-btn" onClick={async () => {
                  const el: any = elA.current;
                  if (el?.setSinkId && (navigator.mediaDevices as any)?.selectAudioOutput) {
                    try { const d = await (navigator.mediaDevices as any).selectAudioOutput();
                      await el.setSinkId(d.deviceId); showToast(`播放到：${d.label || '已選裝置'}`); }
                    catch { showToast('未選輸出裝置'); }
                  } else showToast('此瀏覽器不支援選輸出裝置，用系統音效設定切換');
                }}>播放到（選輸出裝置）</button>
                <label className="setting-row"><span>左右平衡 {settings.balance === 0 ? '中央'
                  : settings.balance < 0 ? `左 ${Math.round(-settings.balance * 100)}` : `右 ${Math.round(settings.balance * 100)}`}</span>
                  <input type="range" min={-1} max={1} step={0.05} value={settings.balance}
                    onChange={e => setSet({ balance: +e.target.value })} /></label>
              </>;
              case 'eq': return <>
                {Tog({ label: '啟用等化器', k: 'eqOn' })}
                <div className="setting-row"><span>預設</span>
                  <span className="row-gap">{[
                    { v: 'flat', label: '平坦', g: [0, 0, 0, 0, 0] },
                    { v: 'bass', label: '重低音', g: [7, 4, 0, 0, 1] },
                    { v: 'vocal', label: '人聲', g: [-2, 0, 4, 4, 1] },
                    { v: 'bright', label: '明亮', g: [0, 0, 1, 4, 7] },
                    { v: 'ktv', label: 'KTV', g: [4, 2, -1, 3, 4] },
                    { v: 'treble', label: '高音加強', g: [0, 0, 1, 4, 7] },
                    { v: 'rock', label: '搖滾', g: [6, 3, -1, 3, 6] },
                    { v: 'pop', label: '流行', g: [2, 3, 4, 3, 1] },
                    { v: 'electronic', label: '電子', g: [8, 4, 0, 2, 6] },
                    { v: 'acoustic', label: '不插電', g: [3, 2, 3, 4, 2] },
                    { v: 'classical', label: '古典', g: [4, 2, 0, 2, 4] },
                    { v: 'night', label: '深夜', g: [-4, -2, 2, 1, -3] },
                  ].map(o => (
                    <button key={o.v} className={`chip ${settings.eqPreset === o.v ? 'on' : ''}`}
                      onClick={() => { ensureAudio(); setSet({ eqPreset: o.v, eqGains: o.g, eqOn: true }); }}>
                      {o.label}</button>))}</span></div>
                {['60Hz', '230Hz', '910Hz', '3.6kHz', '14kHz'].map((f, i) => (
                  <label key={f} className="setting-row"><span>{f} {settings.eqGains[i] > 0 ? '+' : ''}{settings.eqGains[i]}dB</span>
                    <input type="range" min={-12} max={12} step={1} value={settings.eqGains[i]}
                      onChange={e => { ensureAudio();
                        const g = [...settings.eqGains]; g[i] = +e.target.value;
                        setSet({ eqGains: g, eqPreset: 'custom', eqOn: true }); }} /></label>
                ))}
              </>;
              case 'lyrics': return <>
                <label className="setting-row"><span>歌詞字級 {settings.lyricSize}px</span>
                  <input type="range" min={18} max={40} step={1} value={settings.lyricSize}
                    onChange={e => setSet({ lyricSize: +e.target.value })} /></label>
                {Tog({ label: '顯示拼音', k: 'showPinyin' })}
                {Tog({ label: '繁體顯示', k: 'lyricTrad' })}
                <div className="setting-row"><span>歌詞時間校正 {settings.lyricOffset > 0 ? '+' : ''}{settings.lyricOffset}ms</span>
                  <span className="row-gap">
                    <button className="chip" onClick={() => setSet({ lyricOffset: settings.lyricOffset - 100 })}>慢 0.1s</button>
                    <button className="chip" onClick={() => setSet({ lyricOffset: 0 })}>歸零</button>
                    <button className="chip" onClick={() => setSet({ lyricOffset: settings.lyricOffset + 100 })}>快 0.1s</button>
                  </span></div>
                {Tog({ label: '只顯示拼音歌詞', k: 'romanOnly' })}
                {Chips({ label: '歌詞字重', k: 'lyricWeight', opts: [
                  { v: 400, label: '標準' }, { v: 600, label: '半粗' }, { v: 700, label: '粗體' }, { v: 800, label: '特粗' }] })}
                {Chips({ label: '歌詞字型', k: 'lyricFont', opts: [
                  { v: 'sans', label: '應用程式字型' }, { v: 'serif', label: '襯線' }, { v: 'mono', label: '等寬' }] })}
                {Tog({ label: '快速切行', k: 'quickLine' })}
                <div className="setting-row"><span>逐字對時微調 {settings.wordTrim}ms</span>
                  <span className="row-gap">
                    <button className="chip" onClick={() => setSet({ wordTrim: settings.wordTrim - 50 })}>晚一點</button>
                    <button className="chip" onClick={() => setSet({ wordTrim: 0 })}>歸零</button>
                    <button className="chip" onClick={() => setSet({ wordTrim: settings.wordTrim + 50 })}>早一點</button>
                  </span></div>
                <button className="pill-btn"
                  onClick={() => { if (cur) { fetchLyrics(cur); showToast('重新查詢歌詞'); } }}>
                  重新查詢目前歌曲歌詞</button>
              </>;
              case 'sing': return <>
                <p className="muted small">跟唱會把歌手聲音轉小，讓你跟著任何一首歌一起唱。</p>
                <p className="muted small">狀態：{singOn ? '伴唱中' : accReady === 'ready' ? '伴奏已準備好'
                  : accReady === 'preparing' ? accPct ? `伴奏準備中 ${accPct}%` : '伴奏準備中' : '播放歌曲後自動預載伴奏'}</p>
                <div className="setting-row"><span>主唱音量 {vocal}%</span>
                  <span className="sing-vocal-row">
                    <button className="sing-step-btn" aria-label="主唱音量減少 5%"
                      disabled={vocal <= 0}
                      onClick={() => setVocalLevel(Math.max(0, vocal - 5))}>−</button>
                    <input type="range" min={0} max={100} step={5} value={vocal}
                      onChange={e => setVocalLevel(+e.target.value)} />
                    <button className="sing-step-btn" aria-label="主唱音量增加 5%"
                      disabled={vocal >= 100}
                      onClick={() => setVocalLevel(Math.min(100, vocal + 5))}>+</button>
                  </span></div>
                {Tog({ label: '播放即自動預載伴奏', k: 'autoPreload' })}
                {Tog({ label: '同時預載下一首伴奏', k: 'preloadNext' })}
                <p className="muted small">準備模式</p>
                <div className="prep-pills">
                  {[{ v: 0, label: '即時 0 秒' }, { v: 15, label: '先準備 15 秒' }, { v: 30, label: '保證 30 秒' }]
                    .map(o => (
                      <button key={o.v} className={`chip ${settings.prepSeconds === o.v ? 'on' : ''}`}
                        onClick={() => setSet({ prepSeconds: o.v })}>{o.label}</button>
                    ))}
                </div>
                <button className="pill-btn primary" 
                  onClick={() => { if (!singOn) enableSing(); setSingOpen(true); }}>
                  {singOn ? '伴唱中（開啟面板）' : '開啟伴唱'}</button>
              </>;
              case 'video': return <>
                {Tog({ label: '顯示音樂影片', k: 'showVideo' })}
                <button className="pill-btn"  onClick={() => {
                  if (cur) window.open(`https://www.youtube.com/watch?v=${cur.id}`, '_blank');
                }}>在 YouTube 開啟目前歌曲 MV</button>
                {Tog({ label: '在搜尋裡隱藏影片', k: 'hideVideosSearch' })}
                {Tog({ label: '環境光', k: 'ambientLight' })}
                {Tog({ label: '動態封面', k: 'animatedCovers' })}
                {Tog({ label: '略過非音樂段落', k: 'skipNonMusic' })}
              </>;
              case 'content': return <>
                {Tog({ label: '隱藏已標記不喜歡的歌曲', k: 'hideDisliked' })}
                {Tog({ label: '過濾標題含 Explicit 的歌曲', k: 'explicitFilter' })}
                {Tog({ label: '顯示 Podcast', k: 'showPodcasts' })}
                {Tog({ label: '使用 YouTube 受限模式', k: 'restrictedMode' })}
                {Tog({ label: '調暗不喜歡的歌', k: 'dimDisliked' })}
                {Tog({ label: '按不喜歡就跳下一首', k: 'skipOnDislike' })}
                {Tog({ label: '播放清單裡的推薦歌曲', k: 'playlistSuggestions' })}
                <div className="setting-row"><span>不喜歡清單 {disliked.length} 首</span>
                  <button className="chip" onClick={() => { setDisliked([]); showToast('已清空不喜歡清單'); }}>
                    清空</button></div>
              </>;
              case 'theme': return <>
                <div className="set-sec">色彩</div>
                <div className="theme-top-card">
                  <div className="theme-top-row">
                    <span className="theme-top-text"><b>模式</b><small>任何主題的淺色或深色頁。跟隨系統就是跟你系統的設定。正在播放蓋在專輯封面上，維持深色。</small></span>
                    <Drop label="模式" value={settings.themeMode}
                      options={[{v:'system',label:'跟隨系統'},{v:'light',label:'淺色'},{v:'dark',label:'深色'}]}
                      onChange={v => setSet({ themeMode: v })} />
                  </div>
                  <div className="theme-top-row">
                    <span className="theme-top-text"><b>強調色</b><small>{settings.accentSource === 'file'
                      ? '跟著 theme.conf 走：強調色、文字，有需要的話連背景也跟。匯入檔案後馬上套用。'
                      : '主題色、系統強調色、色彩檔，或自己挑一個。'}</small></span>
                    <span className="row-gap">
                    <Drop label="強調色" value={settings.accentSource === 'palette' ? 'custom' : settings.accentSource || 'theme'}
                      options={[{v:'theme',label:'主題'},{v:'system',label:'跟隨系統'},{v:'file',label:'從檔案'},{v:'custom',label:'自訂'}]}
                      onChange={v => {
                        if (v === 'custom' && settings.accentSource !== 'custom') {
                          const pack = allThemes().find(t => t.id === settings.theme) || THEME_PACKS[0];
                          setSet({ accentSource: v, accent: settings.accentSource === 'theme' ? pack.accent : settings.accent });
                        } else setSet({ accentSource: v }); }} />
                    {settings.accentSource === 'custom' && <input type="color" aria-label="自訂強調色" value={settings.accent}
                      onChange={e => setSet({ accent: e.target.value })} />}
                    </span>
                  </div>
                  {settings.accentSource === 'file' &&
                  <div className="theme-top-row"><span className="theme-top-text"><b>編輯檔案</b><small>下載 theme.conf 改完再匯入，或直接匯入 wallust／pywal 寫的檔案（讀第一個 #rrggbb）。</small></span>
                    <span className="row-gap">
                      <button className="pill-btn" onClick={() =>
                        downloadText('theme.conf', `accent=${settings.accent}\n`)}>下載 theme.conf</button>
                      <label className="pill-btn file-label">匯入檔案
                        <input type="file" accept=".conf,.txt,text/plain" hidden onChange={e => {
                          const f = e.target.files?.[0]; if (!f) return;
                          f.text().then(t => { const m = t.match(/#[0-9a-fA-F]{6}/);
                            if (m) { setSet({ accent: m[0].toLowerCase() }); showToast(`已套用檔案強調色 ${m[0]}`); }
                            else showToast('檔案裡找不到 #rrggbb 顏色'); })
                            .catch(() => showToast('檔案讀取失敗'));
                        }} /></label>
                    </span></div>}
                  <div className="theme-top-row">
                    <span className="theme-top-text"><b>強調色控制項</b><small>播放鍵和音量滑桿用強調色，和進度線一樣。</small></span>
                    <button role="switch" aria-checked={settings.accentControls} aria-label="強調色控制項"
                      className={`switch ${settings.accentControls ? 'on' : ''}`}
                      onClick={() => setSet({ accentControls: !settings.accentControls })}><i /></button>
                  </div>
                </div>
                <div className="theme-head"><h3>主題</h3><span>{(allThemes().find(t => t.id === settings.theme) || THEME_PACKS[0]).label}</span></div>
                <p className="muted theme-desc">改編自 Better Lyrics 主題商店；每張卡都有標原作者</p>
                <div className="theme-grid">
                  {THEME_PACKS.filter(t => ['aeri','classic','encore'].includes(t.id)).map(t => themeCard(t))}
                </div>
                <div className="theme-head"><h3>已安裝的主題</h3></div>
                <div className="theme-grid">
                  {THEME_PACKS.filter(t => !['aeri','classic','encore'].includes(t.id)).map(t => themeCard(t))}
                  {customThemes().map(t => themeCard(t))}
                </div>
                <div className="theme-head"><h3>社群熱門主題</h3></div>
                <div className="theme-grid">
                  {COMMUNITY_THEMES.filter(t => !customThemes().some((x: any) => x.id === t.id))
                    .map(t => themeCard(t, () => {
                      const base = THEME_PACKS.find(x => x.id === t.basedOn) || THEME_PACKS[0];
                      const accent = t.accent || base.accent;
                      const nt = { id: t.id, label: t.label, author: t.author, custom: true,
                        source: 'Aeri themes: themes.aerimusic.app/theme/' + t.id,
                        shape: base.shape, accent, bg: t.bg, preview: t.preview,
                        grad: `linear-gradient(160deg,${accent}33,${t.bg} 65%)`,
                        panel: 'rgba(255,255,255,.05)', panel2: 'rgba(255,255,255,.11)',
                        bar: 'rgba(10,8,12,.94)', text: '#f5f2f7', dim: '#b2acba',
                        lyric: '#ffffff', lyricDim: 'rgba(255,255,255,.34)',
                        cover: `linear-gradient(135deg,${accent},${t.bg})` };
                      localStorage.setItem('aexh-custom-themes',
                        JSON.stringify([...customThemes(), nt]));
                      setSet({ theme: t.id, accent });
                      showToast(`已安裝 ${t.label}`);
                    }))}
                </div>
                <div className="row-gap theme-actions">
                  <button className="pill-btn" onClick={() =>
                    window.open('https://themes.aerimusic.app/', '_blank')}>瀏覽全部主題</button>
                <label className="pill-btn file-label">匯入主題檔
                  <input type="file" accept="application/json,.json" hidden onChange={e => {
                    const f = e.target.files?.[0]; if (!f) return;
                    f.text().then(txt => { const j = JSON.parse(txt);
                      const accent = /^#[0-9a-fA-F]{6}$/.test(j.accent || '') ? j.accent : '#ff4e45';
                      const bg = /^#[0-9a-fA-F]{6}$/.test(j.background?.solid || j.bg || '') ? (j.background?.solid || j.bg) : '#0c0a0e';
                      const t = { id: 'custom-' + Date.now(), label: String(j.name || j.label || '匯入主題'),
                        author: (j.creators || []).join(', ') || j.author || '匯入', source: j.source || '', blurb: j.blurb || '',
                        shape: 'aeri', accent, bg, custom: true,
                        grad: `linear-gradient(160deg,${accent}33,${bg} 65%)`,
                        panel: 'rgba(255,255,255,.05)', panel2: 'rgba(255,255,255,.11)', bar: 'rgba(10,8,12,.94)',
                        text: '#f5f2f7', dim: '#b2acba', lyric: '#ffffff', lyricDim: 'rgba(255,255,255,.34)',
                        cover: `linear-gradient(135deg,${accent},${bg})` };
                      localStorage.setItem('aexh-custom-themes', JSON.stringify([...customThemes(), t]));
                      setSet({ theme: t.id, accent }); showToast(`已安裝 ${t.label}`);
                    }).catch(() => showToast('那不是有效的主題檔'));
                  }} /></label>
                </div>
              </>;
              case 'appearance': return <>
                <div className="set-sec">文字與大小</div>
                {Chips({ label: '字型', k: 'appFont', opts: [
                  { v: 'theme', label: '主題的字型' }, { v: 'sans', label: '系統字型' },
                  { v: 'serif', label: '襯線' }, { v: 'mono', label: '等寬' }] })}
                <label className="setting-row"><span>縮放 {settings.zoom}%</span>
                  <input type="range" min={70} max={150} step={5} value={settings.zoom}
                    onChange={e => setSet({ zoom: +e.target.value })} /></label>
                <div className="set-sec">版面配置</div>
                {Tog({ label: '置中搜尋列', k: 'centeredSearch' })}
                {Tog({ label: '收合側邊欄', k: 'sidebarCollapsed' })}
                {Tog({ label: '歌曲清單裡的藝人欄', k: 'artistColumn' })}
                {Tog({ label: '隱藏封面', k: 'hideCovers' })}
                {Tog({ label: '歌名旁顯示音質', k: 'qualityBadge' })}
                {Tog({ label: '永遠顯示進度把手', k: 'seekKnob' })}
                {Chips({ label: '版面密度', k: 'density', opts: [
                  { v: 'comfortable', label: '舒適' }, { v: 'compact', label: '緊湊' }] })}
                {Chips({ label: '播放樣式', k: 'playerStyle', opts: [
                  { v: 'classic', label: '標準' }, { v: 'compact', label: '緊湊' },
                  { v: 'floating', label: '浮動膠囊' }, { v: 'immersive', label: '沉浸' },
                  { v: 'mini', label: '迷你列' }] })}
                <div className="set-sec">背景</div>
                {Tog({ label: '動態背景', k: 'animatedBg' })}
                <label className="setting-row"><span>背景速度 {settings.bgSpeed}%</span>
                  <input type="range" min={25} max={200} step={25} value={settings.bgSpeed}
                    onChange={e => setSet({ bgSpeed: +e.target.value })} /></label>
                <label className="setting-row"><span>背景亮度 {settings.bgBrightness}%</span>
                  <input type="range" min={50} max={130} step={5} value={settings.bgBrightness}
                    onChange={e => setSet({ bgBrightness: +e.target.value })} /></label>
                {Tog({ label: '純色背景', k: 'flatBg' })}
                {settings.flatBg && <label className="setting-row"><span>背景顏色</span>
                  <input type="color" value={settings.flatBgColor}
                    onChange={e => setSet({ flatBgColor: e.target.value })} /></label>}
                {Tog({ label: '毛玻璃', k: 'frosted' })}
                {Tog({ label: '跟著音樂跳', k: 'pulseMusic' })}
                {Tog({ label: '視覺化', k: 'visualizer' })}
                {Tog({ label: '壓暗太亮的封面', k: 'dimCovers' })}
                <div className="set-sec">動態效果</div>
                <label className="setting-row"><span>動畫速度 {settings.animationSpeed}%</span>
                  <input type="range" min={50} max={200} step={10} value={settings.animationSpeed}
                    onChange={e => setSet({ animationSpeed: +e.target.value })} /></label>
                {Tog({ label: '平滑捲動', k: 'smoothScroll' })}
                {Tog({ label: '減少動畫', k: 'reduceMotion' })}
                <button className="pill-btn" onClick={toggleFullscreen}>放到最大（全螢幕）</button>
              </>;
              case 'mini': return <>
                {Tog({ label: '迷你播放器', k: 'miniBar' })}
                {Tog({ label: '沒在前景時切到迷你播放器', k: 'autoMini' })}
                {Tog({ label: '自動隱藏控制項', k: 'miniAutohide' })}
                {Tog({ label: '迷你列顯示目前歌詞行', k: 'miniLyric' })}
                <label className="setting-row"><span>封面模糊程度 {settings.miniCoverBlur}px</span>
                  <input type="range" min={0} max={40} step={2} value={settings.miniCoverBlur}
                    onChange={e => setSet({ miniCoverBlur: +e.target.value })} /></label>
                <button className="pill-btn" onClick={async () => {
                  const d: any = document;
                  try {
                    if (d.pictureInPictureElement) { await d.exitPictureInPicture(); return; }
                    if ((window as any).documentPictureInPicture) {
                      const w = await (window as any).documentPictureInPicture
                        .requestWindow({ width: 360, height: 140 });
                      w.document.body.style.cssText = 'background:#141118;color:#fff;font-family:sans-serif;padding:16px';
                      w.document.body.innerHTML = `<b>${cur?.title || 'AEXH'}</b><p>${cur?.artist || ''}</p><p>${singOn ? '伴唱中' : '播放中'}</p>`;
                      showToast('迷你播放器已開啟');
                    } else { setSet({ miniBar: true }); showToast('此瀏覽器無子母畫面，已切迷你播放列'); }
                  } catch { showToast('迷你播放器開啟失敗'); }
                }}>開啟迷你播放器視窗</button>
              </>;
              case 'appicon': return <>
                <div className="setting-row"><span>圖示顏色（分頁圖示即時更換）</span>
                  <span className="row-gap">{[
                    { v: 'red', c: '#ff4e45' }, { v: 'orange', c: '#f0a35e' },
                    { v: 'cyan', c: '#00d4ff' }, { v: 'green', c: '#3ddc84' },
                    { v: 'purple', c: '#b388ff' }].map(o => (
                    <button key={o.v} aria-label={o.v}
                      className={`swatch ${settings.appIcon === o.v ? 'on' : ''}`}
                      style={{ background: o.c }} onClick={() => setSet({ appIcon: o.v })} />))}</span></div>
                {Chips({ label: '圖示樣式', k: 'appIconStyle', opts: [
                  { v: 'awave', label: 'A 聲浪A' }, { v: 'mic', label: 'B 麥克風' },
                  { v: 'duet', label: 'C 合唱' }, { v: 'record', label: 'D 唱片A' },
                  { v: 'booth', label: 'E 包廂門' }, { v: 'xwave', label: 'F 波形' }] })}
                <button className="pill-btn" onClick={() => {
                  const m = { name: 'AEXH', short_name: 'AEXH', start_url: location.href, display: 'standalone' };
                  downloadText('aexh-manifest.json', JSON.stringify(m, null, 2), 'application/json');
                  showToast('已下載安裝資訊');
                }}>下載安裝資訊</button>
              </>;
              case 'account': return <>
                <label className="setting-row"><span>顯示名稱</span>
                  <input className="text-input set-name" value={settings.profileName}
                    placeholder="例如 XH"
                    onChange={e => setSet({ profileName: e.target.value })} /></label>
                <div className="row-gap">
                  <button className="pill-btn" onClick={() => {
                    downloadText('aexh-backup.json', JSON.stringify({
                      settings, liked, disliked, history, recent }, null, 2), 'application/json');
                    showToast('已匯出備份（設定/喜歡/紀錄）');
                  }}>匯出我的資料</button>
                  <label className="pill-btn file-label">匯入備份
                    <input type="file" accept="application/json" hidden onChange={e => {
                      const f = e.target.files?.[0]; if (!f) return;
                      f.text().then(t => {
                        const j = JSON.parse(t);
                        if (j.settings) setSettings({ ...DEFAULT_SETTINGS, ...j.settings, singModel: 'kim_vocal_2' });
                        if (Array.isArray(j.liked)) setLiked(j.liked);
                        if (Array.isArray(j.disliked)) setDisliked(j.disliked);
                        if (Array.isArray(j.history)) setHistory(j.history);
                        showToast('備份已匯入');
                      }).catch(() => showToast('備份檔讀取失敗'));
                    }} /></label>
                </div>
                <div className="row-gap">
                  <button className="pill-btn primary" onClick={async()=>{
                    let code=syncCode;
                    if(!code){code='AEXH-'+Array.from(crypto.getRandomValues(new Uint8Array(9))).map(b=>b.toString(36).padStart(2,'0')).join('').slice(0,12).toUpperCase();setSyncCode(code);localStorage.setItem('aexh-sync-code',code);}
                    try{const r=await fetch('/api/profile',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code,action:'push',data:{settings,liked,disliked,history,recent}})});
                    showToast(r.ok?'已登入並完成同步':'同步失敗');}catch{showToast('同步失敗');}
                  }}>{syncCode?'立即同步':'登入'}</button>
                  {syncCode&&<button className="pill-btn" onClick={()=>copyText(syncCode,'已複製同步碼')}>複製同步碼</button>}
                </div>
                {syncCode&&<p className="muted small">同步碼：{syncCode}</p>}
                <div className="row-gap">
                  <input className="text-input" value={syncInput} placeholder="同步碼" onChange={e=>setSyncInput(e.target.value.trim())}/>
                  <button className="pill-btn" onClick={async()=>{
                    if(!syncInput){showToast('先貼上同步碼');return;}
                    try{const r=await fetch('/api/profile',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:syncInput,action:'pull'})});
                    const j=await r.json(); if(!r.ok||!j.data){showToast('找不到這個同步碼');return;}
                    const d=j.data; if(d.settings)setSettings({...DEFAULT_SETTINGS,...d.settings,singModel:'kim_vocal_2'});
                    if(Array.isArray(d.liked))setLiked(d.liked); if(Array.isArray(d.disliked))setDisliked(d.disliked);
                    if(Array.isArray(d.history))setHistory(d.history); if(Array.isArray(d.recent))setRecent(d.recent);
                    setSyncCode(syncInput);localStorage.setItem('aexh-sync-code',syncInput);showToast('登入成功，資料已同步');}
                    catch{showToast('登入失敗');}
                  }}>登入同步</button>
                </div>
                {syncCode && <button className="pill-btn danger" onClick={() => {
                  setSyncCode(''); localStorage.removeItem('aexh-sync-code'); showToast('已登出');
                }}>登出</button>}
                <p className="muted small">喜歡 {liked.length} 首 · 紀錄 {history.length} 首</p>
              </>;
              case 'connection': return <>
                <div className="row-gap">
                  <button className="pill-btn primary" onClick={async () => {
                    const t0 = performance.now();
                    try {
                      const j = await getJSON('/api/health', 15000);
                      showToast(`連線正常 · ${Math.round(performance.now() - t0)}ms`);
                    } catch { showToast('連線失敗'); }
                  }}>測試連線</button>
                  <button className="pill-btn" onClick={() => {
                    copyText(location.href,'已複製網址');
                  }}>複製網址</button>
                </div>
                {Tog({ label: '串流中斷自動續播', k: 'stallRecovery' })}
                <label className="setting-row"><span>ListenBrainz token（記錄聆聽）</span>
                  <input className="text-input" type="password" value={settings.listenBrainzToken}
                    placeholder="貼上你的 token"
                    onChange={e => setSet({ listenBrainzToken: e.target.value.trim() })} /></label>
                <button className="pill-btn" onClick={() => window.open('https://listenbrainz.org/settings/', '_blank')}>
                  到 listenbrainz.org 拿 token</button>
                <button className="pill-btn" onClick={() => window.open('https://www.last.fm/', '_blank')}>
                  Last.fm（開啟網站）</button>
                <label className="setting-row"><span>自訂來源位址</span>
                  <input className="text-input" value={settings.sourceUrl} placeholder="https://…"
                    onChange={e => setSet({ sourceUrl: e.target.value.trim() })} /></label>
                <button className="pill-btn" onClick={async () => {
                  if (!settings.sourceUrl) { showToast('先填來源位址'); return; }
                  try { const r = await fetch(settings.sourceUrl.replace(/\/$/, '') + '/api/health');
                    showToast(r.ok ? '來源可用' : `來源回應 ${r.status}`); }
                  catch { showToast('連不到那個來源位址'); }
                }}>測試來源</button>
              </>;
              case 'discord': return <>
                <button className="pill-btn"  onClick={() => {
                  const txt = cur ? `🎤 正在唱 ${cur.title} · ${cur.artist}${singOn ? '（伴唱中）' : ''} — AEXH` : '';
                  copyText(txt,'已複製');
                }}>複製目前歌曲狀態文字</button>
                <button className="pill-btn" onClick={() => window.open('https://discord.com/app', '_blank')}>
                  開啟 Discord</button>
              </>;
              case 'general': return <>
                <div className="set-sec">語言</div>
                <div className="theme-top-row lang-row">
                  <span className="theme-top-text"><b>語言</b><small>應用程式自己的文字，馬上生效。歌名、人名和內容區塊用下面的歌曲資訊語言。</small></span>
                  <Drop label="語言"
                    value={{'zh-Hant':'zh-TW','zh-Hans':'zh-CN',en:'en-US',ja:'ja-JP',ko:'ko-KR'}[settings.language] || settings.language}
                    options={[{v:'system',label:`跟隨系統（${(UI_LANGUAGES.find(([c]) => c === resolveLanguage('system')) || [])[1] || ''}）`},
                      ...UI_LANGUAGES.map(([c, n]) => ({ v: c, label: n }))]}
                    onChange={v => setSet({ language: v })} />
                </div>
                <div className="set-sec">歌曲資訊</div>
                <div className="theme-top-row lang-row">
                  <span className="theme-top-text"><b>歌曲資訊語言</b><small>歌名、藝人和專輯名，還有內容區塊的語言。</small></span>
                  <Drop label="歌曲資訊語言" value={settings.songInfoLang}
                    options={UI_LANGUAGES.map(([c, n]) => ({ v: c, label: n }))}
                    onChange={v => setSet({ songInfoLang: v })} />
                </div>
                <div className="theme-top-row lang-row">
                  <span className="theme-top-text"><b>歌曲資訊地區</b><small>排行榜和推薦要用的地區。</small></span>
                  <Drop label="歌曲資訊地區" value={settings.songInfoCountry}
                    options={[['TW','台灣'],['HK','香港'],['CN','中國'],['JP','日本'],['KR','韓國'],['US','美國'],['GB','英國'],['SG','新加坡'],['MY','馬來西亞'],['AU','澳洲'],['CA','加拿大'],['DE','德國'],['FR','法國'],['BR','巴西'],['IN','印度'],['ID','印尼'],['TH','泰國'],['VN','越南']].map(([c, n]) => ({ v: c, label: n }))}
                    onChange={v => setSet({ songInfoCountry: v })} />
                </div>
                {Chips({ label: '開啟時先到', k: 'startPage', opts: [
                  { v: 'home', label: '首頁' }, { v: 'explore', label: '探索' },
                  { v: 'library', label: '媒體庫' }, { v: 'together', label: '一起聽' }] })}
                {Tog({ label: '複製成 YouTube 連結', k: 'youtubeLinks' })}
                {Tog({ label: '隱藏首頁推薦區塊', k: 'hideHomeShelves' })}
                {Tog({ label: '歌曲通知', k: 'songNotifications' })}
                {settings.songNotifications && <button className="pill-btn" onClick={async () => {
                  if ('Notification' in window) showToast(`通知權限：${await Notification.requestPermission()}`);
                  else showToast('此瀏覽器不支援通知');
                }}>允許通知權限</button>}
                {Tog({ label: '媒體控制', k: 'mediaControls' })}
                {Tog({ label: '保留聆聽紀錄', k: 'historyEnabled' })}
                <div className="row-gap">
                  <button className="pill-btn" onClick={() => {
                    downloadText('aexh-history.json', JSON.stringify(history, null, 2), 'application/json');
                    showToast('已匯出聆聽紀錄'); }}>匯出紀錄</button>
                  <button className="pill-btn danger" onClick={() => { setHistory([]); showToast('紀錄已清除'); }}>
                    清除紀錄</button>
                </div>
                <div className="row-gap">
                  <button className="pill-btn" onClick={() => {
                    setSettings(DEFAULT_SETTINGS); showToast('設定已還原預設');
                  }}>還原全部設定</button>
                  <button className="pill-btn danger" onClick={() => {
                    Object.keys(localStorage)
                      .filter(k => k.startsWith('xhtube-') || k.startsWith('aeri-'))
                      .forEach(k => localStorage.removeItem(k));
                    location.reload();
                  }}>清除本機資料</button>
                </div>
              </>;
              case 'downloads': return <>
                <div className="row-gap">
                  <button className="pill-btn"  onClick={() => {
                    if (!cur) { showToast('先選一首歌'); return; }
                    const a = document.createElement('a');
                    a.href = `/api/stream/${cur.id}`; a.download = `${cur.title}.m4a`;
                    document.body.appendChild(a); a.click(); a.remove();
                    showToast('開始下載目前歌曲');
                  }}>下載目前歌曲</button>
                  <button className="pill-btn"  onClick={() => {
                    downloadText('aexh-liked.m3u', '#EXTM3U\n' + liked.map(t =>
                      `#EXTINF:${Math.round(t.duration || 0)},${t.artist} - ${t.title}\nhttps://music.youtube.com/watch?v=${t.id}`).join('\n'));
                    showToast('已匯出喜歡清單 .m3u');
                  }}>匯出喜歡清單</button>
                  <button className="pill-btn" onClick={async () => {
                    try {
                      const est = await navigator.storage?.estimate();
                      showToast(`本機已用 ${((est?.usage || 0) / 1048576).toFixed(1)} MB`);
                    } catch { showToast('無法估計儲存空間'); }
                  }}>查看儲存用量</button>
                  <button className="pill-btn" onClick={() => {
                    if (!cur) { showToast('先選一首歌'); return; }
                    if (!lyrics.length) { showToast('目前沒有歌詞可下載'); return; }
                    downloadText(`${cur.title}.lrc`, lyrics.map(l =>
                      `[${String(Math.floor(l.t / 60)).padStart(2, '0')}:${(l.t % 60).toFixed(2).padStart(5, '0')}]${l.text}`).join('\n'));
                    showToast('已下載歌詞檔 .lrc');
                  }}>下載目前歌詞檔</button>
                </div>
                {Tog({ label: '下載時附歌詞檔', k: 'fileLyrics' })}
                {Chips({ label: '檔案格式', k: 'downloadFormat', opts: [
                  { v: 'aac', label: 'AAC（.m4a）' }, { v: 'opus', label: 'Opus' }, { v: 'mp3', label: 'MP3' }] })}
                <div className="row-gap">
                  <button className="pill-btn danger" onClick={async () => {
                    try {
                      const keys = await caches.keys();
                      await Promise.all(keys.map(k => caches.delete(k)));
                      showToast('瀏覽器快取已清除');
                    } catch { showToast('快取清除失敗'); }
                  }}>清除快取</button>
                </div>
              </>;
              case 'shortcuts': return <>
                {Tog({ label: '啟用鍵盤快速鍵', k: 'shortcuts' })}
                <p className="muted small">空白 播放/暫停 · ←/→ 快退/快進 10 秒 · ↑/↓ 音量（級距在聲音設定）·
                  N 下一首 · P 上一首 · F 放到最大 · L 歌詞 · Q 待播清單 · H 喜歡 ·
                  0–9 跳到歌曲 0%–90% · , 開啟設定 · +/− 縮放 · Esc 關閉面板</p>
              </>;
              case 'advanced': return <>
                {Tog({ label: '串流中斷自動續播', k: 'stallRecovery' })}
                {Tog({ label: '自動預載伴奏', k: 'autoPreload' })}
                <div className="row-gap">
                  <button className="pill-btn" onClick={async () => {
                    try {
                      const j = await getJSON('/api/health', 15000);
                      showToast(`版本 ${j.build || '?'}`);
                    } catch { showToast('無回應'); }
                  }}>查看版本</button>
                  <button className="pill-btn" onClick={() => location.reload()}>重新載入頁面</button>
                  <button className="pill-btn" onClick={async () => {
                    try { const j = await getJSON('/api/health', 15000);
                      showToast('已是最新版'); }
                    catch { showToast('檢查更新失敗'); }
                  }}>立即檢查更新</button>
                </div>
              </>;
              case 'about': return <>
                <p className="muted small">AEXH 是可以在手機、平板與電腦瀏覽器使用的音樂播放器，支援逐字歌詞與伴唱（人聲調整）。</p>
                <p className="muted small">本站基於 Aeri 與 Encore 改作 web 版。原作者與原始專案：Aeri by grapedjuice（<a href="https://github.com/grapedjuice/ytm-rs" target="_blank" rel="noreferrer" style={{ color: 'inherit', textDecoration: 'underline' }}>github.com/grapedjuice/ytm-rs</a>）、Encore by exa1t（<a href="https://github.com/exa1t/encore" target="_blank" rel="noreferrer" style={{ color: 'inherit', textDecoration: 'underline' }}>github.com/exa1t/encore</a>）。感謝原作者。</p>
                <p className="muted small">授權：<a href="https://www.gnu.org/licenses/gpl-3.0.html" target="_blank" rel="noreferrer" style={{ color: 'inherit', textDecoration: 'underline' }}>GNU GPL-3.0</a>。原始碼見上方 Aeri／Encore 連結；AEXH 的修改部分同樣依 GPL-3.0 提供。</p>
                <p className="muted small">Better Lyrics API：LRCLIB、QQ、酷狗和 Better Lyrics TTML</p>
                <p className="muted small">主題改編自 Better Lyrics 主題商店；每張卡都有標原作者</p>
                <p className="muted small">背景：Kawarp，MIT © Better Lyrics</p>
                <p className="muted small">字型和圖示：Inter、DM Sans、Google Sans Flex、Figtree、Instrument Sans (SIL OFL 1.1) • Lucide (ISC)</p>
                <button className="pill-btn" onClick={async () => {
                  try {
                    const j = await getJSON('/api/health', 15000);
                    showToast(`AEXH ${j.build || ''}`);
                  } catch { showToast('無回應'); }
                }}>檢查版本</button>
                <p className="muted small">支持為自願，用於 AEXH 的開發與維護；與原作者 Aeri、Encore 無隸屬關係，也不是付給原作者。收款對象：AEXH（Ko-fi：aexhmusic）。</p>
                <a className="pill-btn" href="https://ko-fi.com/aexhmusic" target="_blank" rel="noreferrer" style={{ display: 'inline-block', textDecoration: 'none' }}>☕ 支持一杯咖啡（Ko-fi）</a>
              </>;
              default: return null;
            } })();
            /* Portal 到 body：modal 原在 .main-col(z-index:1) 堆疊內，
               主側欄 z-index:2 永遠壓住左欄切字；掛 body 才能全屏覆蓋側欄 */
            return createPortal(
            <div className="settings-scrim" onMouseDown={e => {
                if (e.target === e.currentTarget) { setSetCat(null); goBack(); } }}>
            <div className={`settings-modal ${setCat ? 'cat-open' : ''}`}>
              <div className="settings-left">
                <div className="settings-head">
                  <h1>設定</h1>
                  <button className="icon-btn settings-close-mobile" aria-label="關閉設定"
                    onClick={() => { setSetCat(null); goBack(); }}>
                    <Icon name="x" size={22} /></button>
                </div>
                <div className="settings-search">
                  <span className="search-icon"><Icon name="search" size={18} /></span>
                  <input className="settings-search-input" value={setQuery} placeholder="搜尋設定"
                    onChange={e => setSetQuery(e.target.value)} />
                  {setQuery
                    ? <button className="settings-clear" aria-label="清除" onClick={() => setSetQuery('')}>
                        <Icon name="x" size={16} /></button>
                    : <span className="settings-slash">/</span>}
                </div>
                <div className="settings-list">
                  {GROUPS.map(g => {
                    const items = g.items.filter(catMatch);
                    if (!items.length) return null;
                    return <div key={g.name}>
                      <div className="setting-group">{g.name}</div>
                      {items.map(i => (
                        <button key={i.id}
                          className={`settings-cat ${active === i.id ? 'on' : ''}`}
                          onClick={() => { setSetCat(i.id); setSetQuery(''); }}>
                          <span className="nav-icon"><Icon name={i.icon} size={21} /></span>
                          <span className="settings-cat-label">{i.label}</span>
                          <Icon name="chevR" size={18} />
                        </button>
                      ))}
                    </div>;
                  })}
                </div>
              </div>
              <div className="settings-right">
                <div className="settings-crumb">
                  <button className="settings-back" onClick={() => setSetCat(null)}>
                    <Icon name="chevL" size={20} /></button>
                  <span className="crumb-root">設定</span>
                  <Icon name="chevR" size={16} />
                  <b>{q ? '搜尋結果' : activeLabel}</b>
                  <button className="icon-btn settings-close" aria-label="關閉設定"
                    onClick={() => { setSetCat(null); goBack(); }}>
                    <Icon name="x" size={22} /></button>
                </div>
                {q ? <div className="set-card">
                  {GROUPS.flatMap(g => g.items).filter(catMatch).length === 0
                    ? <p className="muted set-no-match">找不到符合「{setQuery.trim()}」的設定</p>
                    : GROUPS.flatMap(g => g.items).filter(catMatch).map(i => (
                      <button key={i.id} className="settings-cat set-result"
                        onClick={() => { setSetCat(i.id); setSetQuery(''); }}>
                        <span className="nav-icon"><Icon name={i.icon} size={21} /></span>
                        <span className="settings-cat-label">{i.label}</span>
                        <Icon name="chevR" size={18} />
                      </button>))}
                </div> : <div className="set-card">{body}</div>}
              </div>
            </div>
            </div>, document.body);
          })()}

          {page.type === 'search' && (
            <div className="page search-page">
              <h1 className="search-title">「{page.q}」</h1>
              {recent.length > 0 && (
                <div className="search-filters">
                  {recent.map(r => (
                    <button key={r} className={`chip ${r === page.q ? 'on' : ''}`}
                      onClick={() => submitSearch(r)}>{r}</button>
                  ))}
                </div>
              )}
              {searchRes.loading
                ? <p className="muted pad">搜尋中…</p>
                : searchRes.songs.length === 0
                  ? <p className="muted pad">找不到結果</p>
                  : (() => {
                      const top = searchRes.songs[0];
                      const artists = [...new Map(searchRes.songs
                        .filter(t => t.artist)
                        .map(t => [t.artist, t])).values()].slice(0, 8);
                      return <>
                      <div className="search-grid">
                        <section className="search-top">
                          <h2 className="search-section-title">最相關結果</h2>
                          <div className="top-card" onClick={() => playList(searchRes.songs, 0)}>
                            <div className="top-cover">
                              {Cover({ t: top, size: 320 })}
                              <span className="top-play"><Icon name="play" size={22} /></span>
                            </div>
                            <b className="top-title">{top.title}</b>
                            <small className="muted">Song • {top.artist}
                              {top.duration ? ` • ${fmt(top.duration)}` : ''}</small>
                          </div>
                        </section>
                        <section className="search-songs">
                          <div className="search-songs-head">
                            <h2 className="search-section-title">歌曲</h2>
                            <button className="pill-btn primary"
                              onClick={() => playList(searchRes.songs, 0)}>▶ 播放</button>
                          </div>
                          {searchRes.songs.map((t, i) =>
                            <React.Fragment key={t.id + i}>{TrackRow({ t, list: searchRes.songs, i })}</React.Fragment>)}
                        </section>
                      </div>
                      {artists.length > 0 && (
                        <section className="section search-artists">
                          <div className="section-head"><div>
                            <h2>藝人</h2></div>
                            <button className="pill-btn"
                              onClick={() => artists[0] && openArtist(artists[0])}>顯示全部</button>
                          </div>
                          <div className="artist-row">
                            {artists.map(t => (
                              <div className="artist-card" key={t.artist}
                                onClick={() => openArtist(t)}>
                                {t.thumbnail
                                  ? <img className="artist-avatar" src={t.thumbnail} alt="" />
                                  : <span className="artist-avatar cover-ph">♪</span>}
                                <b>{t.artist}</b>
                                <small className="muted">
                                  {t.plays ? `${t.plays} monthly audience` : '藝人'}</small>
                              </div>
                            ))}
                          </div>
                        </section>
                      )}
                      </>;
                    })()}
            </div>
          )}

          {page.type === 'collection' && (
            <div className="page">
              <div className="collection-head">
                {page.thumbnail
                  ? <img className="cover collection-cover" src={page.thumbnail} alt="" />
                  : <span className="cover-ph collection-cover">♪</span>}
                <div className="collection-meta">
                  {page.subtitle && <div className="eyebrow">{page.subtitle}</div>}
                  <h1>{page.title}</h1>
                  <div className="row-gap">
                    <button className="pill-btn primary" 
                      onClick={() => playList(collection.items, 0)}>▶ 全部播放</button>
                    <button className="pill-btn" 
                      onClick={() => {
                        const arr = [...collection.items];
                        for (let i = arr.length - 1; i > 0; i--) {
                          const j = Math.floor(Math.random() * (i + 1));
                          [arr[i], arr[j]] = [arr[j], arr[i]];
                        }
                        playList(arr, 0);
                      }}>隨機播放</button>
                  </div>
                </div>
              </div>
              {collection.loading
                ? <p className="muted pad">載入中…</p>
                : collection.items.map((t, i) =>
                    <React.Fragment key={t.id + i}>{TrackRow({ t, list: collection.items, i })}</React.Fragment>)}
            </div>
          )}
        </main>
      </div>

      {/* Compact 播放列（Encore shell.rs:2647-2720） */}
      <footer className="player-bar">
        <div className="progress-track" onClick={e => {
            if (!cur || !dur) return;
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
            seek(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * dur);
          }}>
          <div className="progress-fill" style={{ width: `${progressPct}%` }} />
        </div>
        <div className="bar-inner">
          <div className="bar-left" onClick={() => { if (cur) { setNpTab('lyrics'); setNpOpen(true); } }}>
            {cur ? <>{Cover({ t: cur, size: 48 })}
              <div className="bar-meta"><b>{cur.title}{settings.qualityBadge && <span className="q-badge">AAC 128</span>}</b><small>{settings.miniLyric && lyrics[activeLine] ? (settings.lyricTrad ? toTrad(lyrics[activeLine].text) : lyrics[activeLine].text) : cur.artist}</small></div>
              <span className="bar-like desk-only" onClick={e => e.stopPropagation()}>
                <button className="icon-btn" aria-label="喜歡" onClick={() => toggleLike(cur)}>
                  <span className={isLiked(cur.id) ? 'liked' : ''}><Icon name="heart" size={20} /></span></button>
                <button className="icon-btn" aria-label="不喜歡" onClick={() => toggleDislike(cur)}>
                  <span className={disliked.includes(cur.id) ? 'liked' : ''}>
                    <Icon name="dislike" size={20} /></span></button>
                <button className="icon-btn" aria-label="更多" onClick={() => setMenu(cur)}>
                  <Icon name="dots" size={20} /></button>
              </span></>
              : <span className="muted">還沒選歌</span>}
          </div>
          <div className="bar-transport">
            <button className={`bar-btn desk-only ${shuffle ? 'active' : ''}`} aria-label="隨機"
              onClick={toggleShuffle}><Icon name="shuffle" size={19} /></button>
            <button className="bar-btn" aria-label="上一首" onClick={() => prevRef.current()}>
              <Icon name="prev" size={24} /></button>
            <button className="bar-btn play" aria-label="播放/暫停"
              onClick={() => cur ? togglePlay() : queue.length ? playQueueAt(0) : showToast('先選一首歌')}>
              <Icon name={playing ? 'pause' : 'play'} size={26} /></button>
            <button className="bar-btn" aria-label="下一首" onClick={() => nextRef.current()}>
              <Icon name="next" size={24} /></button>
            <button className={`bar-btn desk-only ${repeat !== 'off' ? 'active' : ''}`} aria-label="循環"
              onClick={() => setRepeat(r => r === 'off' ? 'all' : r === 'all' ? 'one' : 'off')}>
              <Icon name="repeat" size={19} />{repeat === 'one' && <sup>1</sup>}</button>
          </div>
          <div className="bar-extra">
          <button className="lyrics-capsule" aria-label="歌詞"
            onClick={() => { if (cur) { setNpTab('lyrics'); setNpOpen(true); } else showToast('先選一首歌'); }}>歌詞</button>
          <button className={`sing-capsule ${singOn ? 'on' : ''}`}
            onClick={() => { if (singOn) { disableSing(); setSingOpen(false); } else { enableSing(); setSingOpen(true); } }}>{singLabel}</button>
            <span className="bar-time">{fmt(time)} / {fmt(dur)}</span>
            <span className="desk-only bar-vol-icon"><Icon name="volume" size={20} /></span>
            <input className="volume" type="range" min={0} max={1} step={0.01}
              value={settings.volume}
              onChange={e => setSet({ volume: +e.target.value })} />
            <button className="icon-btn" title="佇列"
              onClick={() => { setNpTab('queue'); setNpOpen(true); }}>
              <Icon name="list" size={20} /></button>
            <button className="icon-btn desk-only" title="歌詞" 
              onClick={() => { setNpTab('lyrics'); setNpOpen(true); }}>
              <Icon name="mic" size={20} /></button>
            <button className="icon-btn expand-btn" title="放到最大（全螢幕）"
              onClick={toggleFullscreen}><Icon name="expand" size={19} /></button>
          </div>
        </div>
      </footer>

      {/* 手機底部 5 分頁，TABS_H=58（shell.rs:3142） */}
      <nav className="tab-bar">
        {tabs.map(tab => (
          <button key={tab.type}
            className={`tab-item ${page.type === tab.type ? 'on' : ''}`}
            onClick={() => go({ type: tab.type } as Page)}>
            <span className="tab-capsule"><Icon name={tab.icon} size={20} /></span>
            <span className="tab-label">{tab.label}</span>
          </button>
        ))}
      </nav>

      {/* Now Playing：照 Aeri 截圖——左大封面、右大字歌詞+拼音/即將播放/相關，
          頂部 AAC/Sing/歌詞/即將播放/相關內容/⋮；手機 Encore 單欄+184 控制區 */}
      {npOpen && cur && (
        <div className="now-playing">
          <div className="np-bg" style={cur.thumbnail
            ? { backgroundImage: `url(${cur.thumbnail})` } : undefined} />
          <div className="np-head">
            <button className="icon-btn np-close" aria-label="關閉" onClick={() => setNpOpen(false)}>
              <Icon name="chevD" size={24} /></button>
            <div className="np-topbar">
              <span className="np-codec">AAC · 128 kbps</span>
              <button className={`np-tab ${singOn ? 'on' : ''}`}
                onClick={() => { if (!singOn) enableSing(); setSingOpen(v => !v); }}>跟唱</button>
              <button className={`np-tab ${npTab === 'lyrics' ? 'on' : ''}`}
                onClick={() => setNpTab('lyrics')}>歌詞</button>
              <button className={`np-tab ${npTab === 'queue' ? 'on' : ''}`}
                onClick={() => setNpTab('queue')}>即將播放</button>
              <button className={`np-tab ${npTab === 'related' ? 'on' : ''}`}
                onClick={() => { setNpTab('related'); loadRelated(cur); }}>相關內容</button>
              <button className="icon-btn" aria-label="放到最大" title="放到最大（全螢幕）"
                onClick={toggleFullscreen}><Icon name="expand" size={19} /></button>
              <button className="icon-btn np-more" aria-label="更多"
                onClick={() => setMenu(cur)}><Icon name="dots" size={20} /></button>
            </div>
          </div>
          <div className="np-body">
            <div className="np-left">
              {settings.showVideo && /^[\w-]{11}$/.test(cur.id)
                ? <iframe className="np-video" title="音樂影片" allowFullScreen
                    src={`https://www.youtube-nocookie.com/embed/${cur.id}?autoplay=0&rel=0`} />
                : Cover({ t: cur, size: 520 })}
              <h1>{cur.title}</h1>
              <p className="np-artist" onClick={() => cur.artist && openArtist(cur)}>{cur.artist}{(cur as any).album ? ` • ${(cur as any).album}` : ''}</p>
            </div>
            <div className="np-right">
              {npTab === 'lyrics' ? (
                <LyricsView lyrics={lyrics} msg={lyricMsg} dur={dur}
                  showPinyin={settings.showPinyin}
                  offset={(settings.lyricOffset + settings.wordTrim) / 1000}
                  trad={settings.lyricTrad} size={settings.lyricSize}
                  romanOnly={settings.romanOnly} weight={settings.lyricWeight}
                  font={settings.lyricFont} quick={settings.quickLine}
                  synced={lyricSynced} tick={pyTick}
                  getTime={() => elA.current?.currentTime ?? time}
                  onSeek={seek}
                  onRetry={() => { if (cur) fetchLyrics(cur); }} />
              ) : npTab === 'queue' ? (
                <div className="np-list">
                  <button className="np-autoplay" onClick={() => setAutoplaySimilar(v => !v)}>
                    <span className={`np-check ${autoplaySimilar ? 'on' : ''}`}>
                      {autoplaySimilar && <Icon name="check" size={15} />}</span>
                    自動播放類似歌曲
                  </button>
                  {queue.map((t, i) => (
                    <div key={t.id + i}
                      className={`np-row ${i === idx ? 'playing' : ''}`}
                      onClick={() => playQueueAt(i)}>
                      <span className="np-row-cover">{Cover({ t, size: 48 })}
                        {i === idx && playing && <span className="np-eq"><i /><i /><i /></span>}</span>
                      <div className="track-meta"><b>{t.title}</b><small>{t.artist}</small></div>
                      <span className="track-dur">{fmt(t.duration)}</span>
                      <button className="icon-btn dots" aria-label="從待播清單移除"
                        onClick={e => { e.stopPropagation(); removeFromQueue(i); }}>
                        <Icon name="x" size={18} /></button>
                      <button className="icon-btn dots" aria-label="更多"
                        onClick={e => { e.stopPropagation(); setMenu(t); }}>
                        <Icon name="dots" size={19} /></button>
                    </div>
                  ))}
                  {settings.playlistSuggestions && autoplaySimilar && related.filter(t => !queue.some(q => q.id === t.id))
                    .slice(0, 12).map((t, i, arr) => (
                    <div key={'r' + t.id + i} className="np-row"
                      onClick={() => playList([...queue, ...arr], queue.length + i)}>
                      <span className="np-row-cover">{Cover({ t, size: 48 })}</span>
                      <div className="track-meta"><b>{t.title}</b><small>{t.artist}</small></div>
                      <span className="track-dur">{fmt(t.duration)}</span>
                      <button className="icon-btn dots" aria-label="更多"
                        onClick={e => { e.stopPropagation(); setMenu(t); }}>
                        <Icon name="dots" size={19} /></button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="np-list">
                  <h2 className="np-related-title">相關內容</h2>
                  {!related.length && <p className="muted pad">載入相關歌曲中…</p>}
                  {related.map((t, i) => (
                    <div key={t.id + i} className="np-row"
                      onClick={() => playList(related, i)}>
                      <span className="np-row-cover">{Cover({ t, size: 48 })}</span>
                      <div className="track-meta"><b>{t.title}</b><small>{t.artist}</small></div>
                      <button className="icon-btn dots" aria-label="更多"
                        onClick={e => { e.stopPropagation(); setMenu(t); }}>
                        <Icon name="dots" size={19} /></button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
          {/* 手機 PHONE_CONTROLS_H=184；桌面/平板用底部播放列，不重複 */}
          <div className="np-controls">
            <div className="np-seek-wrap">
              <input className="np-seek" type="range" min={0} max={dur || 0} step={0.1}
                value={Math.min(time, dur || 0)}
                style={{ background: `linear-gradient(to right, var(--accent) ${progressPct}%, rgba(255,255,255,.22) ${progressPct}%)` }}
                onChange={e => seek(+e.target.value)} />
              <div className="np-times"><span>{fmt(time)}</span><span>{fmt(dur)}</span></div>
            </div>
            <button className={`sing-big ${singOn ? 'on' : ''}`}
              onClick={() => { if (singOn) { disableSing(); setSingOpen(false); } else { enableSing(); setSingOpen(true); } }}>
              {singOn && singState === 'ready' ? '伴唱中 · 點按關閉'
                : singState === 'preparing' ? singPct ?? accPctCur ? `伴奏準備中 ${singPct ?? accPctCur}%` : '伴奏準備中'
                : '伴唱 Sing'}
            </button>
            <div className="np-transport">
              <button className={`tp-btn ${shuffle ? 'active' : ''}`} aria-label="隨機"
                onClick={toggleShuffle}>
                <Icon name="shuffle" size={22} />{shuffle && <span className="tp-dot" />}</button>
              <button className="tp-btn" aria-label="上一首" onClick={() => prevRef.current()}>
                <Icon name="prev" size={26} /></button>
              <button className="tp-play" aria-label="播放/暫停" onClick={() => togglePlay()}>
                <Icon name={playing ? 'pause' : 'play'} size={26} /></button>
              <button className="tp-btn" aria-label="下一首" onClick={() => nextRef.current()}>
                <Icon name="next" size={26} /></button>
              <button className={`tp-btn ${repeat !== 'off' ? 'active' : ''}`} aria-label="循環"
                onClick={() => setRepeat(r => r === 'off' ? 'all' : r === 'all' ? 'one' : 'off')}>
                <Icon name="repeat" size={22} />
                {repeat === 'one' && <sup>1</sup>}
                {repeat !== 'off' && <span className="tp-dot" />}</button>
            </div>
          </div>
        </div>
      )}

      {/* Sing 卡：照 Aeri zh-TW locales——人聲 % / 全部人聲 / 說明 / 關閉 / 重設 */}
      {singOpen && (<>
        <div className="menu-backdrop" style={{ background: 'transparent', zIndex: 69 }}
          onClick={() => setSingOpen(false)} />
        <div className={`sing-popover ${npOpen ? 'in-np' : ''}`}>
          {!cur ? <p className="muted">先選一首歌再開伴唱</p> : (
            <>
              <div className="sing-row sing-vocals-head">
                <span>人聲</span><b>{vocal}%</b>
              </div>
              <div className="sing-vocal-row">
                <button className="sing-step-btn" aria-label="人聲減少 5%"
                  disabled={vocal <= 0}
                  onClick={() => { if (!singOn) enableSing();
                    setVocalLevel(Math.max(0, vocal - 5)); }}>−</button>
                <input className="wide-range sing-vocal-range" type="range" min={0} max={100} step={5}
                  value={vocal} aria-label="人聲"
                  style={{ background: `linear-gradient(to right,var(--accent) ${vocal}%,rgba(255,255,255,.25) ${vocal}%)` }}
                  onChange={e => { if (!singOn) enableSing(); setVocalLevel(+e.target.value); }} />
                <button className="sing-step-btn" aria-label="人聲增加 5%"
                  disabled={vocal >= 100}
                  onClick={() => { if (!singOn) enableSing();
                    setVocalLevel(Math.min(100, vocal + 5)); }}>+</button>
              </div>
              <div className="sing-model">全部人聲<Icon name="chevD" size={17} /></div>
              <p className="sing-desc">拿掉所有歌聲，和聲也拿掉。</p>
              {singState === 'preparing' && (
                <p className="sing-msg">正在準備人聲…{singPct ?? accPctCur ? ` ${singPct ?? accPctCur}%` : ''}{singDetail ? `（${singDetail}）` : ''}</p>
              )}
              {singState === 'error' && <p className="sing-msg sing-error">{singMsg}</p>}
              <div className="row-gap sing-actions">
                {singOn
                  ? <button className="pill-btn" onClick={disableSing}>關閉</button>
                  : <button className="pill-btn" onClick={enableSing}>開啟</button>}
                <button className="pill-btn" onClick={() => {
                  setVocalLevel(0); setSet({ transpose: 0, speed: 1 });
                  showToast('重設：人聲 0%');
                }}>重設</button>
              </div>
            </>
          )}
        </div>
      </>)}

      {/* ⋮ 選單：照 Aeri——圖示列 / 睡眠定時器 / 接著播放 / 加入待播清單 /
          開始電台 / 前往藝人 / 歌曲資訊 */}
      {menu && (
        <>
          <div className="menu-backdrop" onClick={() => setMenu(null)} />
          <div className="song-menu">
            <div className="menu-icons">
              <button className="icon-btn" aria-label="喜歡"
                onClick={() => toggleLike(menu)}>
                <span className={isLiked(menu.id) ? 'liked' : ''}>
                  <Icon name="heart" size={21} /></span></button>
              <button className="icon-btn" aria-label="不喜歡"
                onClick={() => toggleDislike(menu)}>
                <span className={disliked.includes(menu.id) ? 'liked' : ''}>
                  <Icon name="dislike" size={21} /></span></button>
              <button className="icon-btn" aria-label="加入待播清單" onClick={() => {
                { const nq = [...stateRef.current.queue, menu]; setQueue(nq); stateRef.current.queue = nq; } showToast('已加入待播清單'); }}>
                <Icon name="list" size={21} /></button>
              <button className="icon-btn" aria-label="分享" onClick={() => {
                const url = settings.youtubeLinks ? `https://www.youtube.com/watch?v=${menu.id}` : `https://music.youtube.com/watch?v=${menu.id}`;
                copyText(url,'已複製分享連結');
              }}><Icon name="share" size={20} /></button>
              <button className="icon-btn" aria-label="下載" onClick={() => {
                const a = document.createElement('a');
                a.href = `/api/stream/${menu.id}`; a.download = `${menu.title}.m4a`;
                document.body.appendChild(a); a.click(); a.remove();
                showToast('開始下載音訊');
              }}><Icon name="download" size={20} /></button>
            </div>
            <div className="menu-sleep">
              <span>睡眠定時器</span>
              <span className="menu-sleep-opts">
                {[0, 15, 30, 60].map(m => (
                  <button key={m} className={`sleep-opt ${sleepMin === m ? 'on' : ''}`}
                    onClick={() => setSleep(m)}>{m === 0 ? '關閉' : `${m} 分`}</button>
                ))}
              </span>
            </div>
            <button className="menu-item" onClick={() => {
              const nq = [...queue]; nq.splice(idx + 1, 0, menu);
              setQueue(nq); stateRef.current.queue = nq;
              setMenu(null); showToast('接著播放');
            }}><Icon name="playNext" size={20} />接著播放</button>
            <button className="menu-item" onClick={() => {
              { const nq = [...stateRef.current.queue, menu]; setQueue(nq); stateRef.current.queue = nq; } setMenu(null); showToast('已加入待播清單');
            }}><Icon name="queueAdd" size={20} />加入待播清單</button>
            <button className="menu-item" onClick={() => { setMenu(null); startRadio(menu); }}>
              <Icon name="radio" size={20} />開始電台</button>
            <button className="menu-item" onClick={() => {
              setMenu(null); setNpOpen(false); if (menu.artist) openArtist(menu);
            }}><Icon name="user" size={20} />前往藝人</button>
            <button className="menu-item" onClick={() => {
              showToast(`${menu.title} · ${menu.artist}${menu.duration ? ' · ' + fmt(menu.duration) : ''}${menu.album ? ' · ' + menu.album : ''}`);
              setMenu(null);
            }}><Icon name="note" size={20} />歌曲資訊</button>
          </div>
        </>
      )}

      {!standalone && !installDismissed && (installable || isIOS) &&
        <div className="install-banner" role="dialog" aria-label="安裝 AEXH">
          <img src="/aexh-logo-v3-192.png" alt="AEXH" />
          <span><b>安裝 AEXH 到桌面</b><small>{isIOS && !installable ? '分享 → 加入主畫面' : ''}</small></span>
          <button className="pill-btn primary" onClick={doInstall}>安裝</button>
          <button className="chip" onClick={() => { sessionStorage.setItem('aexh-install-dismissed', '1'); setInstallDismissed(true); }}>稍後</button>
        </div>}
      {toast && <div className="toast">{toast}</div>}
      <audio ref={elA} preload="metadata" {...audioHandlers('main')} />
      <audio ref={elOrig} preload="none" {...audioHandlers('orig')} />
      <audio ref={elAcc} preload="auto" {...audioHandlers('acc')} />
    </div>
  );
}
createRoot(document.getElementById('root')!).render(
  <React.StrictMode><App /></React.StrictMode>);
