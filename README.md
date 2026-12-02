# Send Master

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/PC-Windows%2010%2F11-0078D6?logo=windows)](#requirements)
[![Platform](https://img.shields.io/badge/Phone-Android%2010%2B-3DDC84?logo=android)](#requirements)
[![Node](https://img.shields.io/badge/Node.js-18%2B-339933?logo=node.js)](#requirements)
[![Tests](https://img.shields.io/badge/Tests-Playwright%20passing-brightgreen)](#testing)

**Send Master** flicks files from your Android phone to your Windows PC. Transfers happen directly between the two devices — over your Wi-Fi **or** a USB cable — and never touch the internet or any cloud. A small receiver runs on the PC and shows files landing, in real time, on a "desk" window.

- **Phone app:** `android/` (plain Android, no Gradle).
- **PC receiver:** `pc/server.js` (Node.js, zero dependencies) plus a desk window opened in your browser.

---

## Features

- **Local-only transfer** — phone and PC talk directly (port 7777). No cloud, no accounts, no sign-in.
- **Flick to send** — share a photo/video from any app, or use the in-app flick gesture to send it flying to the PC.
- **Desk window** — files land visually on a desk; drag, scale, open, reveal-in-folder, remove-from-desk.
- **Gallery flick** — while viewing a photo/video in Gallery, flick your wrist and Send Master presses Share → "Flick to PC" for you.
- **Discovery** — the PC answers UDP broadcasts on port 7778, so the phone finds it automatically on the same network.
- **USB / no-Wi-Fi mode** — works over a USB cable via `adb reverse` (see [Sharing without Wi-Fi](#sharing-without-wi-fi)).
- **No dependencies** — the PC receiver is a single Node.js file using only built-in modules.
- **Configurable save folder** — set `SENDMASTER_DIR` to change where received files are stored (default: `Downloads\Send Master`).
- **Resume / range support** — large files stream with live progress; the desk tracks upload progress in real time.
- **1 GB max transfer** — files up to 1 GB are accepted; larger sends are rejected cleanly with a `too_large` error.

---

## Architecture

```mermaid
flowchart LR
    subgraph Phone["Android phone (Send Master app)"]
        UI["WebView UI<br/>assets/index.html"]
        BR["Bridge (JS ↔ Java)"]
        NET["HTTP / UDP client"]
        UI <--> BR
        BR <--> NET
    end

    subgraph PC["Windows PC (receiver)"]
        SRV["Node.js receiver<br/>pc/server.js :7777"]
        DESK["Desk window<br/>/desk (Edge/Chrome)"]
        UDP["UDP discovery<br/>:7778"]
        FS[("Received files<br/>Downloads\\Send Master")]
        SRV --> DESK
        SRV --> FS
        SRV <--> UDP
    end

    NET -- "HTTP POST /api/announce, /api/upload" --> SRV
    NET -- "UDP broadcast SKS? :7778" --> UDP
    UDP -- "JSON {app,name,port,ips}" --> NET
    SRV -- "SSE /events (incoming, progress, landed)" --> DESK
    DESK -- "GET /files/* (range)" --> SRV
```

### Transfer flow

```mermaid
sequenceDiagram
    participant P as Phone app
    participant S as PC receiver
    participant D as Desk window

    P->>S: UDP broadcast "SKS?" (port 7778)
    S-->>P: JSON {app, name, port, ips}
    P->>S: POST /api/announce {id, name, mime, size, thumb}
    S-->>D: SSE "incoming" (card starts flying)
    S-->>P: {ok:true}
    P->>S: POST /api/upload?id=...&name=... (raw bytes)
    S-->>D: SSE "progress" (live bar)
    S->>S: save file to RECEIVE_DIR
    S-->>D: SSE "landed" (card lands on desk)
    S-->>P: {ok:true, saved}
```

### PC receiver (`pc/`)

| File | Purpose |
|------|---------|
| `server.js` | HTTP + SSE + UDP discovery receiver. Saves files to `RECEIVE_DIR`. |
| `Send Master.vbs` | Launcher: starts receiver quietly and opens the desk window. |
| `Send Master (background).vbs` | Starts receiver without opening a window. |
| `Stop Send Master.vbs` | Stops the running receiver. |
| `desk/index.html` | The desk window UI (drag / scale / open cards). |
| `icon.ico`, `desk/icon.png` | App icons. |

### Phone app (`android/`)

| File | Purpose |
|------|---------|
| `AndroidManifest.xml` | App metadata, permissions, launcher + share intents, cleartext traffic allowed. |
| `src/com/sendmaster/MainActivity.java` | WebView host, share-intent handling, flick wiring, network transfer. |
| `src/com/sendmaster/FlickService.java` | Accessibility service that watches for the wrist-flick gesture. |
| `src/com/sendmaster/FlickDetector.java` | Sensor-based flick detection. |
| `assets/index.html` | In-app web UI. |
| `res/` | Icons, strings, styles. |

### Tools (`tools/`)

| File | Purpose |
|------|---------|
| `build-apk.sh` | Builds the APK with plain Android SDK tools (no Gradle). |
| `make_icon.py` | Generates app icons (Pillow). |
| `shot.sh` | Captures a phone screenshot via adb. |

---

## Requirements

- **PC:** Windows 10/11, [Node.js](https://nodejs.org) LTS (18+). No `npm install` needed.
- **Phone:** Android 10 or newer.
- **Network (Wi-Fi mode):** Phone and PC on the same Wi-Fi (private network, not guest/isolated).
- **USB mode:** a USB cable + `adb` (Android platform tools) — no Wi-Fi required.

---

## Installation

### PC (receiver)

1. Install Node.js (LTS) from https://nodejs.org.
2. Download `Send-Master-PC-1.2.0.zip` from the [Releases page](../../releases/latest) and extract it (e.g. `C:\Apps\Send Master`).
3. Double-click `Send Master.vbs`. A desk window opens and the receiver starts in the background.
4. If Windows Firewall asks, allow access on **private networks** (port 7777).

- Use `Send Master (background).vbs` to start without a window.
- Use `Stop Send Master.vbs` to stop.

Received files are saved to `Downloads\Send Master` (override with `SENDMASTER_DIR`).

### Phone (app)

1. Download `SendMaster.apk` from the [Releases page](../../releases/latest), or sideload from the PC at `http://<pc-ip>:7777/get`.
2. Open the file; allow installs from your browser/file manager when prompted.
3. If Play Protect warns, tap **More details → Install anyway** (debug-signed).

---

## Usage

1. Open Send Master on the phone. Your PC appears in the list (auto-discovered). If not, type the PC's IP (e.g. `192.168.1.20`) and add it.
2. Pick photos/files, or use **Share → Flick to PC** from your gallery.
3. Files land on the desk window. They are saved to `Downloads\Send Master` on the PC.

### Desk controls

- **Drag** a card to reposition; **scroll/pinch** to scale.
- **Double-click** a card to open it with the default app.
- **Right-click** to reveal in folder / remove from desk (files stay on disk).
- **Save collection** copies selected cards into a new folder.
- Text/links pasted or sent become note/link cards; links auto-open in the browser.

---

## Sharing without Wi-Fi

Send Master works over a USB cable — no Wi-Fi, no router, no internet. The phone talks to `127.0.0.1` and the PC forwards the port through ADB.

**On the PC (one-time setup):**

```powershell
# Install Android platform tools (adb) if you don't have them
winget install Google.PlatformTools

# Plug in the phone with USB debugging enabled, then forward the port
adb reverse tcp:7777 tcp:7777
```

Verify the phone is connected with `adb devices` (should list the device as `device`).

**Then just use the app normally.** Discovery probes `127.0.0.1` first, so the PC shows up as "USB" automatically. To stop forwarding later: `adb reverse --remove tcp:7777`.

> Tip: `adb reverse` survives until the cable is unplugged or the phone reboots. Re-run it after reconnecting.

---

## Configuration (environment variables)

| Variable | Default | Purpose |
|----------|---------|---------|
| `SENDMASTER_DIR` | `Downloads\Send Master` | Where received files are saved. |
| `SKS_PORT` | `7777` | HTTP port the receiver listens on. |
| `SKS_NAME` | `<username>'s PC` | Display name shown to the phone. |

Example (PowerShell):

```powershell
$env:SENDMASTER_DIR = "D:\Received"; $env:SKS_PORT = "8080"; node pc\server.js
```

---

## Building from source

### PC receiver

No build step — just run:

```bash
node pc/server.js
```

Integrity (v1.2.0): `pc/server.js` SHA-256 = `41D8E10F4871A608B8884F50695EEC3AB0E283C0F2BE09E9E9C20553FB555AB7`

### Android APK

Requires the Android SDK + JDK 17. Edit SDK/JDK paths at the top of `tools/build-apk.sh`, then:

```bash
bash tools/build-apk.sh
```

Output: `SendMaster.apk` (debug-signed). First run creates `tools/sendmaster-debug.keystore`.

### Regenerate icons

```bash
python tools/make_icon.py .   # writes pc/icon.ico, pc/desk/icon.png, android icons
```

---

## HTTP API (for integration)

| Method | Path | Description |
|--------|------|-------------|
| GET | `/` / `/desk` | Desk window HTML. |
| GET | `/events` | SSE stream of `incoming`, `progress`, `landed`, `failed`, `hello`. |
| GET | `/api/info` | `{ app, name, port, ips }`. |
| GET | `/api/desk` | Current desk state. |
| POST | `/api/announce` | Announce an incoming file (starts flight). |
| POST | `/api/upload?id=&name=&mime=` | Stream file bytes (raw body, no multipart). |
| POST | `/api/text` | Send a text/link note. |
| GET | `/files/<name>` | Serve a received file (range requests supported). |
| GET | `/install` / `/get` | Phone install/download page (served from its own file). |
| GET | `/SendMaster.apk` | APK download (if present beside `pc/`). |
| POST | `/api/open`, `/api/reveal`, `/api/remove`, `/api/save-folder`, `/api/open-dir` | Desk actions (localhost only). |

Discovery: UDP broadcast `SKS?` on port 7778 → JSON reply `{ app, name, port, ips }`.

---

## Testing

```bash
# Syntax check
node --check pc/server.js

# Playwright UI suite (server must be running on :7777)
python tests/test_desk_ui.py
```

The suite covers: desk/install page load, no console errors, API info, announce→upload→land flow, file serving, card removal, responsive overflow, SSE reachability.

---

## Troubleshooting

- **PC not showing on the phone:** both must be on the same Wi-Fi (or USB-forwarded); receiver running; Windows Firewall allows port 7777 on private networks. Guest/isolated Wi-Fi blocks discovery.
- **Port already in use:** another Send Master instance is running — use `Stop Send Master.vbs`, or set `SKS_PORT`.
- **Files not saving:** check `SENDMASTER_DIR` points to a writable folder; the receiver creates it on start.
- **Play Protect warning:** expected for debug-signed APKs — tap **More details → Install anyway**.
- **Transfer over 1 GB:** sends larger than 1 GB are refused with `413 too_large`. Split oversized files or keep them under the cap.
- **Large file stalls:** keep the screen on; uploads stream with progress. Re-sending overwrites via unique naming (`file (2).ext`).
- **USB mode not connecting:** re-run `adb reverse tcp:7777 tcp:7777`; confirm `adb devices` lists the phone; ensure USB debugging is enabled.

---

## Uninstall

- **Phone:** uninstall like any app.
- **PC:** run `Stop Send Master.vbs`, then delete the folder.

---

## Releases

### v1.2.0 (current)

- **Tag:** `v1.2.0` — https://github.com/arqam66/share/releases/tag/v1.2.0
- **Phone:** `SendMaster.apk` (Android 10+, debug-signed) — build with `bash tools/build-apk.sh`
- **PC (Node):** `Send-Master-PC-1.2.0.zip` (Node.js receiver + desk window)
- **PC (exe):** `SendMaster.exe` (standalone Windows executable, no Node required)

**Changelog (v1.2.0)**
- Install/download page moved out of the server into its own file and served at its own route (`/install`, alias `/get`) — the download section is now separate and standalone.
- File transfers capped at 1 GB max; oversized sends are rejected with `413 too_large`.
- Version bump to 1.2.0.

### v1.1.0

- **Tag:** `v1.1.0` — https://github.com/arqam66/share/releases/tag/v1.1.0
- **Phone:** `SendMaster.apk` (Android 10+, debug-signed) — build with `bash tools/build-apk.sh`
- **PC (Node):** `Send-Master-PC-1.1.0.zip` (Node.js receiver + desk window)
- **PC (exe):** `SendMaster.exe` (standalone Windows executable, no Node required)

**Changelog (v1.1.0)**
- Standalone Windows `.exe` receiver (Node.js SEA) — no Node.js install required.
- Improved WCAG contrast (accent `#9b7cff`).
- Guarded against negative file sizes.
- USB / no-Wi-Fi transfer documented.
- Professional README with architecture & sequence diagrams.

**Changelog**

- Initial public release of Send Master.
- Flick-to-PC file transfer over local Wi-Fi with a desk window.
- Gallery flick accessibility service.
- UDP discovery on port 7778.
- Range-request file serving and live upload progress.
- USB / no-Wi-Fi transfer via `adb reverse`.

### Release process

1. Bump `versionName`/`versionCode` in `android/AndroidManifest.xml` and `--version-name` in `tools/build-apk.sh`.
2. Run `bash tools/build-apk.sh` → `SendMaster.apk`.
3. Zip the `pc/` folder as `Send-Master-PC-<version>.zip`.
4. Tag: `git tag v<version> && git push origin v<version>`.
5. Create a GitHub Release from the tag and attach the APK + ZIP.

---

## License

MIT — see [LICENSE](LICENSE).

## Source & support

- Source: https://github.com/arqam66/share
- Questions/bugs: open an issue on GitHub.