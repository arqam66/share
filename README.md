# Send Master

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Release](https://img.shields.io/badge/Release-v1.2.0-111317)](https://github.com/arqam66/share/releases/tag/v1.2.0)
[![Platform](https://img.shields.io/badge/PC-Windows%2010%2F11-0078D6?logo=windows)](#requirements)
[![Platform](https://img.shields.io/badge/Phone-Android%2010%2B-3DDC84?logo=android)](#requirements)
[![Node](https://img.shields.io/badge/Node.js-18%2B-339933?logo=node.js)](#requirements)
[![Tests](https://img.shields.io/badge/Tests-Playwright%20passing-brightgreen)](#testing)

**Send Master** lets you send photos, videos, documents, links, and notes **both ways** between your **Android phone** and **Windows PC** — without uploading anything to the internet or cloud.

### How It Works (In 3 Simple Steps)
1. **Start on PC:** Double-click `SendMaster.exe` on your Windows PC. A desk window opens in your browser and creates a `Downloads\Send Master` folder.
2. **Open on Phone:** Install and open `SendMaster.apk` on your Android phone. It automatically finds your PC on the same Wi-Fi (or connect via **Tailscale**, **Bluetooth**, or **USB cable**).
3. **Send Either Way:**
   - **Phone → PC:** Pick photos, videos, or files (or flick your wrist!) — they land on the PC desk and save straight into `Downloads\Send Master`.
   - **PC → Phone:** Drag files onto the PC desk or click **Send to phone**, then tap **From PC → Download** on your phone (saved to `Downloads/Send Master`).

- **Phone app (`android/`):** Native Android `WebView` + Java bridge + Accessibility wrist-flick service (compiled directly with Android SDK build-tools, no Gradle required).
- **PC receiver (`pc/`):** Zero-dependency Node.js HTTP + SSE + UDP discovery server, compiled into a standalone Windows executable (`SendMaster.exe` via Node.js SEA) with an embedded icon and APK.

---

## Visual Tour

### PC Desk & Choose Connection Navbar
Files sent from your phone land directly on the drafting-mat desk and save locally to `Downloads\Send Master`. Use the top navbar to switch or copy your active transport (**Wi-Fi**, **Tailscale**, **Bluetooth PAN**, or **USB**), open the separate **Downloads** view, or push files back to your phone.

![PC Desk and Choose Connection UI](docs/images/pc-desk.png)

### Android App, Separate Downloads & Install Sections

| Mobile Home (`android/assets/index.html`) | Separate Downloads (`/downloads`) | Separate App Install (`/install`) |
|:---:|:---:|:---:|
| ![Android Home UI](docs/images/android-home.png) | ![Separate PC Downloads Page](docs/images/pc-downloads.png) | ![Separate APK Install Page](docs/images/pc-install.png) |

---

## Key Features

- **Bidirectional Transfer (Phone ↔ PC):**
  - **Phone → PC:** Pick media/files, share from any Android app (`Share → Flick to PC`), or flick your wrist; files stream straight to `Downloads\Send Master` on your PC.
  - **PC → Phone:** Drag-and-drop files onto the PC desk or click **Send to phone** to queue files in the outbox, then download them in the Android app's **From PC** inbox (saved to `Downloads/Send Master` via `MediaStore`) or via `/downloads` in any mobile browser.
- **Four Connectivity Modes (No Cloud, No Account):**
  - **Wi-Fi / LAN:** Auto-discovered via UDP broadcast on port `3822`.
  - **Tailscale (`100.64.0.0/10`):** Works across cellular/remote networks with automatic interface classification.
  - **Bluetooth PAN (Tethering):** Works without Wi-Fi or cables over Bluetooth network tethering (`192.168.44.1` / `192.168.45.1` / PAN adapter).
  - **USB Cable (`adb reverse`):** Zero-wireless mode over `127.0.0.1:3821`.
- **1 GB Hard Cap & Zero-Buffering Streaming:** Streams uploads and downloads chunk-by-chunk directly to/from disk with HTTP `206 Partial Content` `Range` support for video scrubbing. Transfers exceeding **1 GB** (`1,073,741,824` bytes) are cleanly refused with `413 too_large`.
- **Separate `/install` & `/downloads` Pages:** Cleanly decoupled from the main desk UI and embedded inside `SendMaster.exe` so phones can sideload `SendMaster.apk` or fetch outbox files directly.
- **Zero-Slop Crafted UI & Spatial Desk:** Neutral graphite mobile shell and drafting-mat PC canvas with drag, throw-glide, wheel/pinch zoom, multi-select stacking, and folder export.

---

## Architecture

```mermaid
flowchart LR
    subgraph Phone["Android Phone (SendMaster.apk)"]
        UI["WebView UI<br/>android/assets/index.html"]
        BR["Java Bridge (SKS)<br/>MainActivity.java"]
        ACC["Gallery Flick Service<br/>FlickService + FlickDetector"]
        NET["HTTP / UDP Client"]
        MS[("Phone Downloads<br/>MediaStore Downloads/Send Master")]
        UI <--> BR
        ACC --> BR
        BR <--> NET
        BR --> MS
    end

    subgraph PC["Windows PC (SendMaster.exe / node pc/server.js)"]
        SRV["HTTP + SSE Server :3821<br/>pc/server.js"]
        DESK["PC Desk UI<br/>/desk"]
        DL["Separate Download Sections<br/>/install & /downloads"]
        UDP["UDP Discovery :3822"]
        FS[("Local Storage<br/>Downloads\\Send Master + .outbox")]
        SRV --> DESK
        SRV --> DL
        SRV <--> FS
        SRV <--> UDP
    end

    NET -- "POST /api/announce, /api/upload, /api/text" --> SRV
    NET -- "GET /api/outbox, /outbox/* (Range)" --> SRV
    NET -- "UDP broadcast SKS? :3822" --> UDP
    UDP -- "JSON {app, name, port, ips, transports}" --> NET
    SRV -- "SSE /events (incoming, progress, landed, outbox)" --> DESK
```

### Bidirectional Transfer Sequence

```mermaid
sequenceDiagram
    participant P as Android App
    participant S as PC Server (:3821 / :3822)
    participant D as PC Desk UI

    Note over P,S: Discovery (Wi-Fi / Tailscale / Bluetooth PAN / USB)
    P->>S: UDP "SKS?" :3822 or HTTP GET /api/info
    S-->>P: {app: "SendMaster", name, port, ips, transports}

    Note over P,D: Phone to PC (1 GB Max Streaming)
    P->>S: POST /api/announce {id, name, mime, size, thumb}
    S-->>D: SSE "incoming" (card flies onto desk)
    P->>S: POST /api/upload?id=...&name=... (raw stream)
    S-->>D: SSE "progress" (live progress bar)
    S->>S: Stream to Downloads\Send Master
    S-->>D: SSE "landed" (card settles locally)
    S-->>P: 200 {ok: true, saved}

    Note over D,P: PC to Phone (Outbox & Downloads)
    D->>S: POST /api/push?name=... (file stream <= 1 GB)
    S-->>D: SSE "outbox_added"
    P->>S: GET /api/outbox
    S-->>P: {items: [...]}
    P->>S: GET /outbox/<file>?download=1
    S-->>P: 200 Stream -> MediaStore Downloads/Send Master
```

---

## Repository Structure

```text
SonyKaSender/
├── .github/workflows/ci.yml        # GitHub Actions CI (Node syntax check + Playwright E2E)
├── .vscode/settings.json           # VS Code Java classpath (Android SDK API 35)
├── android/
│   ├── AndroidManifest.xml         # Permissions, share intents (SEND / SEND_MULTIPLE), accessibility service
│   ├── assets/index.html           # Mobile WebView UI (Home, Flick Stage, Connect, From PC Inbox)
│   ├── res/                        # Launcher mipmaps, strings, theme, accessibility XML
│   └── src/com/sendmaster/
│       ├── MainActivity.java       # WebView host, HTTP/UDP client, MediaStore downloads, 1 GB guard
│       ├── FlickService.java       # Accessibility service for Gallery wrist-flick sharing
│       └── FlickDetector.java      # Gyroscope + linear acceleration flick detector
├── pc/
│   ├── server.js                   # Zero-dependency HTTP, SSE, UDP, Range & 1 GB streaming server
│   ├── desk/index.html             # Spatial PC desk UI, top navbar, Choose connection & Outbox drawer
│   ├── install.html                # Separate /install (/get) phone sideload page
│   ├── icon.ico / desk/icon.png    # Application icons
│   └── *.vbs                       # Windows quiet launchers and stop script
├── docs/images/                    # Real UI screenshots for documentation
├── tests/test_desk_ui.py           # Automated Playwright E2E + responsive + API test suite
├── tools/
│   ├── build-apk.sh                # Plain Android SDK compiler/packager/signer (no Gradle)
│   ├── make_icon.py                # Icon generator
│   └── shot.sh                     # ADB screenshot helper
├── build-pkg.json                  # SEA / executable metadata
├── package.json                    # Project scripts (start, test)
└── README.md                       # Documentation, architecture, and Scrum/Agile plan
```

---

## Requirements

- **PC:** Windows 10/11 (standalone `SendMaster.exe` requires **no** runtime; running from source requires [Node.js](https://nodejs.org) 18+).
- **Phone:** Android 10 (API 29) through Android 15 (API 35).
- **Connectivity (choose any):**
  - **Wi-Fi:** Phone and PC on the same LAN (Private network profile in Windows Firewall, port `3821` TCP / `3822` UDP).
  - **Tailscale:** Tailscale active on both PC and phone (`100.64.0.0/10`) — works across mobile data without Wi-Fi.
  - **Bluetooth:** Bluetooth paired with Bluetooth Tethering / PAN enabled.
  - **USB:** USB cable with USB Debugging enabled + `adb reverse tcp:3821 tcp:3821`.

---

## Installation & Quick Start

### Option A — Standalone Windows Executable (Recommended)
1. Download `SendMaster.exe` from the [v1.2.0 Release](https://github.com/arqam66/share/releases/tag/v1.2.0).
2. Run `SendMaster.exe` — it starts the receiver on port `3821`, creates a Desktop shortcut with the app icon, and opens the desk UI in your browser.
3. Received files are saved locally in `C:\Users\<you>\Downloads\Send Master`.

### Option B — Run from Node.js Source
1. Download `Send-Master-PC-1.2.0.zip` (or clone the repo).
2. Run:
   ```powershell
   node pc/server.js
   ```
   Or double-click `pc/Send Master.vbs`.

### Android Phone App
1. Download `SendMaster.apk` from the [v1.2.0 Release](https://github.com/arqam66/share/releases/tag/v1.2.0), or open `http://<pc-ip>:3821/install` (or `/get`) on your phone browser while `SendMaster.exe` is running on your PC.
2. Tap **Download SendMaster.apk** and install it (tap **More details → Install anyway** if Play Protect prompts for debug-signed APKs).

---

## Usage & Transport Modes

1. **Choose connection (PC & Phone):**
   - On the PC navbar, click **Choose connection** to inspect and copy your active **Wi-Fi**, **Tailscale**, **Bluetooth PAN**, or **USB** address.
   - On Android, tap **Connect** in the top navbar, filter by transport (`All`, `Wi-Fi`, `Tailscale`, `Bluetooth`, `USB`), or add a custom IP (such as a Tailscale `100.x.x.x` address).
2. **Send Phone → PC:**
   - Tap **Photos & videos**, **Files**, or **Link or note** (or share from any app using **Share → Flick to PC**).
   - Flick your wrist or swipe upward; cards fly onto the PC desk and save locally.
3. **Send PC → Phone & Separate Downloads:**
   - Drag and drop files onto the PC desk or click **Send to phone** in the navbar/dock.
   - On Android, tap **From PC** in the top navbar and tap **Download** to stream files straight to `Downloads/Send Master` (or open `http://<pc-ip>:3821/downloads` in a phone browser).

### Which Connection Should I Use?

| Mode | Needs Wi-Fi? | Best For | How to Connect |
|---|---|---|---|
| **Wi-Fi / LAN** | Yes | Everyday fast transfers at home/office | Connect both devices to the same Wi-Fi; phone finds PC automatically. |
| **Tailscale** | No | Sending over mobile data or from anywhere | Turn on Tailscale on both devices; pick the `100.x.x.x` address in **Connect**. |
| **Bluetooth PAN** | No | No Wi-Fi router and no USB cable nearby | Pair phone & PC, enable **Bluetooth tethering** on phone, join PAN on PC. |
| **USB Cable** | No | Maximum reliability with zero wireless | Plug in USB cable with USB Debugging on and run `adb reverse tcp:3821 tcp:3821`. |

### Sharing Without Wi-Fi (USB or Tailscale or Bluetooth)

```powershell
# USB Mode (Windows PowerShell)
winget install Google.PlatformTools
adb devices
adb reverse tcp:3821 tcp:3821
```
Once forwarded, the phone automatically detects the PC at `127.0.0.1` (`USB`). To remove forwarding later: `adb reverse --remove tcp:3821`.

---

## HTTP API & Configuration

### Environment Variables

| Variable | Default | Purpose |
|----------|---------|---------|
| `SENDMASTER_DIR` | `~/Downloads/Send Master` | Directory where received files and `.outbox` are stored. |
| `SKS_PORT` | `3821` | HTTP server port. |
| `SKS_NAME` | `<username>'s PC` | Display name advertised over `/api/info` and UDP `3822`. |
| `SKS_NO_BROWSER` | unset | Set to `1` to disable auto-opening the browser on start. |
| `SKS_NO_SHORTCUT` | unset | Set to `1` to skip Desktop shortcut creation on Windows. |

### Core Endpoints

| Endpoint | Method | Purpose |
|----------|--------|---------|
| `/` or `/desk` | `GET` | Main spatial PC desk UI. |
| `/install` or `/get` | `GET` | Separate APK install page. |
| `/downloads` | `GET` | Separate mobile-friendly downloads page for queued PC files. |
| `/SendMaster.apk` | `GET` | Serves the Android APK (from disk or embedded SEA asset). |
| `/api/info` | `GET` | Returns `{app, name, port, ips, transports}`. |
| `/api/announce` | `POST` | Pre-announces an incoming upload (enforces 1 GB `413 too_large`). |
| `/api/upload` | `POST` | Streams raw upload bytes to disk (1 GB max cap). |
| `/api/push` | `POST` | Queues a PC file (≤ 1 GB) or text/link into the phone outbox. |
| `/api/outbox` | `GET` | Lists queued PC → Phone items. |
| `/files/<name>` / `/outbox/<name>` | `GET` | Streams files with `Range` (`206`) and `?download=1` (`Content-Disposition: attachment`). |
| `/health` | `GET` | Health probe returning `{status: "ok", app: "SendMaster", uptime, port}`. |

---

## Agile & Scrum Engineering Plan

Send Master is organized and delivered using an iterative **Scrum** cadence with two-week (or milestone-boxed) Sprints, maintaining a working, tested increment (`SendMaster.exe` + `SendMaster.apk` + CI) at the end of every Sprint.

### Scrum Roles & Ceremonies

| Role / Ceremony | Responsibility & Cadence |
|---|---|
| **Product Owner** | Prioritizes the Product Backlog, defines acceptance criteria (no-cloud privacy, 1 GB max streaming, cross-transport reachability), and accepts Sprint increments. |
| **Scrum Master** | Removes blockers (TLS/proxy CI issues, Android SDK toolchain setup, Java IDE classpath diagnostics) and protects Sprint focus. |
| **Engineering Team** | Cross-functional delivery across Node.js backend (`pc/server.js`), web UI (`pc/desk/index.html`, `pc/install.html`), Android (`MainActivity.java`), and Playwright QA (`tests/test_desk_ui.py`). |
| **Sprint Planning** | Selects top backlog items sized in Fibonacci Story Points (`1, 2, 3, 5, 8`) and commits to a Sprint Goal. |
| **Daily Sync** | Inspects progress toward the Sprint Goal, unblocks integration issues between Android and PC endpoints, and tracks remaining work. |
| **Sprint Review** | Live Playwright E2E demonstration + APK/EXE build verification against real user journeys. |
| **Sprint Retrospective** | Captures root causes (e.g., catching `Content-Length` vs `size` header mismatch early in E2E tests, clamping mobile layouts) into automated regression checks. |

### Agile Delivery Lifecycle

```mermaid
flowchart LR
    PB["Product Backlog<br/>(Prioritized User Stories)"] --> SP["Sprint Planning<br/>(Capacity & Story Points)"]
    SP --> SB["Sprint Backlog<br/>(2-Week / Feature Iteration)"]
    SB --> DEV["Build & Pair<br/>(PC + Android + SEA)"]
    DEV --> QA["Automated Gate<br/>(javac -Werror + Playwright E2E)"]
    QA --> REV["Sprint Review<br/>(Release v1.x Tag + Assets)"]
    REV --> RET["Retrospective<br/>(Harden Tests & Tooling)"]
    RET --> PB
```

### Product Backlog & Sprint History

| Sprint | Epic / User Story | Points | Acceptance Criteria | Status |
|---|---|---|---|---|
| **Sprint 1** | **Core LAN Flick Transfer:** As a user, I can discover my PC via UDP `3822` and flick photos, videos, links, and notes to a spatial desk UI. | 8 | UDP discovery, `/api/announce`, `/api/upload`, SSE landing animations, `Downloads\Send Master` persistence. | Done |
| **Sprint 2** | **Standalone Windows `.exe` & USB Mode:** As a user without Node.js or Wi-Fi, I can double-click `SendMaster.exe` or connect via `adb reverse`. | 5 | Node.js SEA single executable with embedded icon + assets, `127.0.0.1` probe, Desktop shortcut. | Done |
| **Sprint 3** | **Bidirectional Outbox, Transports & Unslop UI:** As a user, I can pick **Wi-Fi / Tailscale / Bluetooth / USB** in the navbar, push files PC → Phone, and download on mobile. | 8 | Top navbar **Choose connection** + **Connect**, `/api/push` & `/api/outbox`, Android **From PC** `MediaStore` downloader, dark graphite Unslop UI. | Done |
| **Sprint 4** | **Separate Download Sections, 1 GB Cap & Quality Gates:** As a user, I have standalone `/install` & `/downloads` routes, strict 1 GB protection, and zero Java/CI warnings. | 5 | `/install` & `/downloads` separated and bundled in SEA, `413 too_large` on >1 GB, `javac -Xlint:all -Werror` = 0, responsive `390x844` layout, CI green, Release `v1.2.0`. | Done |

**Total Delivered Velocity:** 26 Story Points across 4 Sprints (average `6.5 pts / sprint`).

### Definition of Ready (DoR) & Definition of Done (DoD)

- **Definition of Ready (before entering a Sprint):**
  - User story has clear input/output contracts across PC (`pc/server.js`) and Android (`MainActivity.java`), plus an explicit failure mode (e.g., `413 too_large`, offline fallback).
  - Target UI behavior is specified without decorative slop and covers desktop (`1440×900`) and mobile (`390×844`) viewports.
- **Definition of Done (before closing a Sprint / tagging a Release):**
  - `node --check pc/server.js` passes cleanly.
  - `javac --release 17 -Xlint:all -Werror` compiles all Android Java sources with **0 errors and 0 warnings**.
  - `apksigner verify` passes on `SendMaster.apk`.
  - `python tests/test_desk_ui.py` passes against **both** `node pc/server.js` and the built `SendMaster.exe` with zero console/page errors and zero horizontal overflow.
  - Multi-MB photo, video (`206` Range), and PDF transfers pass SHA-256 integrity checks.
  - GitHub Actions CI is green on `main`, and release assets (`SendMaster.exe`, `SendMaster.apk`, `Send-Master-PC-<ver>.zip`) are published with SHA-256 checksums.

### Risk & Mitigation Register

| Risk | Impact | Mitigation |
|---|---|---|
| Files > 1 GB exhausting disk or timing out | High | `MAX_FILE_SIZE = 1 GB` checked on `/api/announce`, `Content-Length`, query `size`, and live byte stream (`streamToFile`); `server.requestTimeout = 0`. |
| Windows proxy interfering with localhost test probes | Medium | `tests/test_desk_ui.py` uses `ProxyHandler({})` on `127.0.0.1:3821/health`. |
| Android OS version differences (API 29–35) | Medium | Explicit SDK guards (`Build.VERSION.SDK_INT >= 33` for `ACTION_PICK_IMAGES` / typed `Parcelable`, `>= 31` for `VibratorManager`, `MediaStore.Downloads` for scoped storage). |
| Missing assets inside standalone `.exe` | High | `build/sea-config.json` bundles `desk.html`, `install.html`, `icon.png`, `icon.ico`, and `SendMaster.apk` inside the SEA blob. |

---

## Testing

Run the automated Playwright UI, API, and 1 GB cap suite (auto-starts `pc/server.js` if not already running):

```powershell
pip install playwright
playwright install chromium
python tests/test_desk_ui.py
```

The test suite verifies:
- `/` desk UI load, zero console/page errors, and zero horizontal overflow across `390×844`, `768×1024`, and `1440×900`
- Separate `/install`, `/get`, and `/downloads` pages
- Navbar **Choose connection** (`#bConn` → `#connPop`) transport switching
- Phone → PC announce + upload + `/files/*?download=1` (`Content-Disposition: attachment`)
- PC → Phone `/api/push` + `/api/outbox` + `/outbox/*?download=1` + `/api/outbox/remove`
- Strict 1 GB cap (`413 too_large` on `/api/announce`, `/api/upload`, and `/api/push`)
- Android `android/assets/index.html` smoke test

---

## Building from Source

### PC Receiver

Run directly:

```bash
node pc/server.js
```

Integrity (v1.2.0): `pc/server.js` SHA-256 = `9f724cdb20d4a9c5569202bb48a0b42fc762f09780109bdbe93e45c56a4b9d2a`

### Standalone Windows `.exe` (Node.js SEA)

```powershell
node --experimental-sea-config build/sea-config.json
Copy-Item (Get-Command node).Source build/SendMaster.exe -Force
# Optional icon embedding via rcedit before postject injection
npx --yes postject build/SendMaster.exe NODE_SEA_BLOB build/sea-prep.blob --sentinel-fuse NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2
```

### Android APK

Requires the Android SDK (Platform 35 + Build-Tools 35.0.0) and JDK 17:

```bash
bash tools/build-apk.sh
```

---

## Releases

### v1.2.0 (current)

- **Tag:** `v1.2.0` — https://github.com/arqam66/share/releases/tag/v1.2.0
- **Phone:** `SendMaster.apk` (Android 10–15, `versionCode 3`) — build with `bash tools/build-apk.sh`
- **PC (exe):** `SendMaster.exe` (standalone Windows executable with embedded icon + APK, no Node.js required)
- **PC (Node):** `Send-Master-PC-1.2.0.zip` (Node.js receiver, desk UI, and install page)

---

## Troubleshooting (Common Questions)

- **Phone can't find my PC on Wi-Fi:** Make sure both phone and PC are on the same Wi-Fi network (not Guest Wi-Fi), and allow **SendMaster.exe** / **Node.js** when Windows Firewall asks for Private Network access (port `3821` TCP / `3822` UDP). You can also click **Choose connection** on the PC navbar and type the IP into the phone's **Connect** sheet.
- **Google Play Protect warning when installing `SendMaster.apk`:** This is normal for self-signed APKs outside the Play Store. Tap **More details → Install anyway**.
- **Transfer fails because file is too big:** Send Master supports files up to **1 GB** (`1,073,741,824` bytes) per transfer. Anything larger is blocked with `413 too_large` to keep transfers fast and reliable.
- **USB mode not connecting:** Make sure **USB debugging** is enabled in Android Developer Options, run `adb devices` to confirm your phone appears, then run `adb reverse tcp:3821 tcp:3821`.

---

## License

MIT — see [LICENSE](LICENSE).

## Source & Support

- Source: https://github.com/arqam66/share
- Questions or bug reports: open an issue on GitHub.
