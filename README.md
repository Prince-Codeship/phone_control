# Mobile Remote Companion

A transparent, personal remote-access companion for your Android phone with:
- **Gallery** (browse photos/videos, thumbnails, full-resolution preview & download)
- **Storage** (browse folders, upload & download files)
- **Notifications** (live notification sync & recent history)

## Project Structure

- `relay-server/` — Node.js + TypeScript WebSocket relay server (includes `Dockerfile`)
- `web-client/` — React + Vite + TypeScript dashboard for your PC (includes `vercel.json`)
- `android-app/` — Kotlin Android project (builds the installable `.apk`)
- `render.yaml` — One-click Render deployment config for `relay-server/`
- `.github/workflows/build-apk.yml` — Cloud APK builder via GitHub Actions

---

## Step 1: Get the Installable Android APK

Choose either option:
* **Option A (No Android Studio needed — GitHub Actions):**
  1. Push this repo to GitHub.
  2. Open the **Actions** tab → **Build Android APK** → **Run workflow** (or push to `main`).
  3. Download the `remote-companion-debug-apk` artifact (`app-debug.apk`) and install it on your phone.
* **Option B (Android Studio on PC):**
  1. Open `android-app/` in Android Studio.
  2. Click **Build → Build Bundle(s) / APK(s) → Build APK(s)** and install `app-debug.apk` on your phone.

---

## Step 2: Expose the Relay Server for Different Networks (4G/5G)

Your phone needs a public **`wss://`** URL to reach the relay from outside your Wi-Fi.

### Option A: Run on Your PC + Free Cloudflare Tunnel (No Cloud Account Required)
1. Start the relay server on your PC:
   ```bash
   cd relay-server && npm install && npm run build && npm start
   ```
2. Install `cloudflared` on your PC and run:
   ```bash
   cloudflared tunnel --url http://localhost:8080
   ```
3. Copy the public URL it prints (e.g., `https://xxxx.trycloudflare.com`) and replace `https://` with **`wss://`** (`wss://xxxx.trycloudflare.com`).

### Option B: Deploy `relay-server/` to Render / Railway / Fly.io
* **Render:** Connect your GitHub repo on Render and deploy using `render.yaml` (it automatically builds `relay-server/` and checks `/health`).
* **Docker (Fly.io / Railway / VPS):** Deploy `relay-server/` using `relay-server/Dockerfile`.
* Use the resulting `wss://<your-service-domain>` URL.

---

## Step 3: Connect the React Web App & Phone

1. **On your PC** (run locally or deploy `web-client/` to Vercel):
   ```bash
   cd web-client && npm install && npm run dev
   ```
   Open `http://localhost:5173` (or your Vercel URL), enter:
   * **Relay URL:** `wss://<your-relay-domain>`
   * **Device ID:** `my-phone`
   * **Pairing Token:** `<your-strong-secret-token>`
   Click **Connect**.

2. **On your Phone (Remote Companion APK):**
   * Grant **Notifications & Gallery Access**, **All Files Access**, and enable **Notification Sync** in Settings *(on Android 13+, tap App Info → ⋮ → Allow restricted settings first)*.
   * Also set **Battery Optimization → Unrestricted** so Android keeps the service alive on 4G/5G.
   * Enter the **exact same** `wss://<your-relay-domain>`, `Device ID`, and `Pairing Token`, then tap **Start Service**.
   * A persistent **"Remote Companion Active"** notification with a **Stop** button will appear, and your PC dashboard will show **Phone: Online**.

---

## Local Wi-Fi Only (Same Network)
If both devices are on the same Wi-Fi, skip Step 2 and use `ws://<PC-LAN-IP>:8080` on the phone and `ws://localhost:8080` in the React app.
