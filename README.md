# Blissplayer

**Latest development update:** [Bliss 1.5.4 — Behind the Silence](CHANGELOG.md)

**Blissplayer** is a minimalist desktop music player built with Electron featuring SoundCloud and YouTube integration, a live audio visualizer, synchronized lyrics, and an adaptive dark interface.

---

## ✨ Key Features

- **Multi-Source Streaming** — Play tracks, search, and save playlists directly from **SoundCloud (API v2)** and **YouTube**.
- **Synchronized Lyrics** — Smooth animated lyric transitions with multi-line context and animated instrumental pause indicators (`• • •`) synced to the track.
- **Lyrics Moderation & Timing Tools** — Built-in user reporting system, admin management panel, manual `offset` adjustment, and a per-line timing editor with persistent saves.
- **Discord Authentication** — Sign in with Discord to sync your library and playlists.
- **Adaptive Interface** — Deep dark theme, dynamic accent colors based on cover art, custom branding, and a built-in audio visualizer.
- **Offline Support & Caching** — Fast track switching and smooth UI performance without unnecessary delays.

---

## 🛠️ Tech Stack

- **Frontend:** JavaScript (ES6+), HTML5, CSS3
- **Desktop / Runtime:** Electron, Node.js
- **Integrations:** SoundCloud API v2, YouTube, Genius (lyrics)
- **Utilities:** C# (helper modules)

---

## 🚀 Installation & Setup

1. Clone the repository:
   git clone https://github.com/daniilcrestt/blissplayer.git
   cd blissplayer

2. Install dependencies:
   npm install

3. Run the app:
   npm start

---

## 📌 Roadmap

- [x] SoundCloud (API v2) and YouTube integration
- [x] Discord sign-in and playlist syncing
- [x] Synchronized lyrics with smooth animations
- [ ] Full AI assistant for automatic lyrics and timing checks
- [ ] Packaged installers (`.exe`) and auto-updates via GitHub Releases

[Ключи и настройка GitHub Actions для Windows](README_SECRETS.md)
