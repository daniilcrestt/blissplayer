# Nuk 2.0.0 — Rebrand

### 🪪 New identity

- Bliss is now Nuk across the desktop interface, installer and Windows executable.
- Existing profiles, service contracts and update storage remain compatible.

### 🪟 Windows

- The installer and installed application are named Nuk.
- The existing crystal icon remains the application logo.

---

**Windows x64** · `Branding` `Compatibility`

# Nuk 1.6.0 — Essence

### 🎧 Home

- Start Wave with a live Silk animation that follows the music.
- Play recent tracks, favorite artists and daily mixes from your library in one click.

### 🎛️ Controls

- Open Now Playing for an artwork backdrop, larger synced lyrics and a queue with Play Next and Clear.
- Find updates directly below accounts in eight reorganized settings sections. Admin editing tools start collapsed.

### 🔎 Search and Playback

- Search local files by artist and title in any order. Wave reuses pending recommendations.
- Removed Nuk DJ, its second audio player and transition settings.

---

**Windows x64** · `Home` `Playback` `Search`

# Bliss 1.5.5 — Instant

### ⚡ Instant Playback

- SoundCloud tracks now start in about a second instead of five.
- The next track is prepared in the background for seamless transitions.
- If a source fails, Bliss automatically switches to the same song on the other service.

### 🔗 Paste & Play

- Copy a YouTube or SoundCloud link anywhere — Bliss offers to play it or add it to the queue.
- Pasting a link inside Bliss works too.

### ✦ Playback Fixes

- Fixed YouTube tracks stalling or reloading when switching between songs.
- Fixed SoundCloud HLS streams on the media-streaming host.
- Removed the EQ device dropdown; your saved sound profile stays in use.

---

**Windows x64** · `Streaming` `Playback` `Stability`

# Bliss 1.5.4 — Behind the Silence

### 🔐 Security & Privacy

- Bliss encrypts your local profile and library with AES-256-GCM.
- Repeated incorrect PINs trigger progressively longer lockouts.
- PIN-protected profiles lock after 15 minutes of inactivity when playback is silent.

### ☁️ Accounts & Authentication

- Sign in through your system browser. Google sign-in now uses PKCE.
- Switching profiles keeps linked accounts separate.
- With the updated access service, connected Bliss devices sign out at their next session check.

### ✦ Bliss Premium

- New Premium purchases support digitally signed receipts for offline verification.
- The payment service checks the invoice amount, currency and order before issuing a receipt.
- Administrative actions require fresh account and permission checks.

### ⚙️ Under the Hood

- The player interface and YouTube run in separate sandboxes.
- Bliss limits local media access to approved files and checks Windows updates before installation.
- Updated dependencies and added automated security checks.

---

**Windows x64** · `Security` `Privacy` `Stability`
