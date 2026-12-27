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
