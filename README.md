# Send Master

**Send Master** flicks files from your Android phone to your Windows PC over your own Wi-Fi. Nothing goes through the internet or any cloud. A small receiver runs on the PC and shows files landing on a "desk" window.

- **Phone app:** `android/` (plain Android, no Gradle). Share or flick a photo/video/file to the PC.
- **PC receiver:** `pc/server.js` (Node.js, no dependencies) plus a desk window opened in Edge.

## Features

- **Local-only transfer** — phone and PC talk directly over your Wi-Fi (port 7777). No cloud, no accounts.
- **Flick to send** — share a photo/video from any app, or use the in-app "flick" gesture to send the file flying to the PC.
- **Desk window** — files land visually on a desk; drag, scale, open, reveal-in-folder, remove-from-desk.
- **Gallery flick** — while viewing a photo/video in Gallery, flick your wrist and Send Master presses Share → "Flick to PC" for you.
- **Discovery** — the PC answers UDP broadcasts on port 7778, so the phone finds it automatically on the same network.
- **No dependencies** — the PC receiver is a single Node.js file using only built-in modules.
- **Configurable save folder** — set `SENDMASTER_DIR` to change where received files are stored (default: `Downloads\Send Master`).
- **Resume / range support** — large files stream with progress; the desk tracks upload progress live.

## Architecture

```
Phone (Android)  --HTTP multipart / SSE-->  PC receiver (Node.js :7777)
       |                                          |
       |  UDP broadcast "SKS?" :7778  ----------->  discovery answer
       |                                          |
       +-- /api/announce, /api/upload, /api/text  +-- /desk (Edge window)
                                                   +-- /events (SSE)
                                                   +-- /files/* (range GET)
```

### PC receiver (`pc/`)

| File | Purpose |
|------|---------|
| `server.js` | HTTP + SSE + UDP discovery receiver. Saves files to `RECEIVE_DIR`. |
| `Send Master.vbs` | Launcher: starts receiver quietly and opens the desk window. |
| `Send Master (background).vbs` | Starts receiver without opening a window. |
| `Stop Send Master.vbs` | Stops the running receiver. |
| `desk/index.html` | The desk window UI (drag/scale/open cards). |
| `icon.ico`, `desk/icon.png` | App icons. |

### Phone app (`android/`)

| File | Purpose |
|------|---------|
| `AndroidManifest.xml` | App metadata, permissions, launcher + share intents. |
| `src/com/sendmaster/MainActivity.java` | WebView host, share-intent handling, flick wiring. |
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

## Requirements

- **PC:** Windows 10/11, [Node.js](https://nodejs.org) LTS (18+). No npm install needed.
- **Phone:** Android 10 or newer.
- **Network:** Phone and PC on the same Wi-Fi (private network, not guest/isolated).

## Installation

### PC (receiver)

1. Install Node.js (LTS) from https://nodejs.org.
2. Download `Send-Master-PC-1.0.0.zip` from the [Releases page](../../releases/latest) and extract it (e.g. `C:\Apps\Send Master`).
3. Double-click `Send Master.vbs`. A desk window opens and the receiver starts in the background.
4. If Windows Firewall asks, allow access on **private networks** (port 7777).

- Use `Send Master (background).vbs` to start without a window.
- Use `Stop Send Master.vbs` to stop.

Received files are saved to `Downloads\Send Master` (override with `SENDMASTER_DIR`).

### Phone (app)

1. Download `SendMaster.apk` from the [Releases page](../../releases/latest), or sideload from the PC at `http://<pc-ip>:7777/get`.
2. Open the file; allow installs from your browser/file manager when prompted.
3. If Play Protect warns, tap **More details → Install anyway** (debug-signed).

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

## Building from source

### PC receiver

No build step — just run:
```bash
node pc/server.js
```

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

## HTTP API (for integration)

| Method | Path | Description |
|--------|------|-------------|
| GET | `/` / `/desk` | Desk window HTML. |
| GET | `/events` | SSE stream of `incoming`, `progress`, `landed`, `failed`, `hello`. |
| GET | `/api/info` | `{ app, name, port, ips }`. |
| GET | `/api/desk` | Current desk state. |
| POST | `/api/announce` | Announce an incoming file (starts flight). |
| POST | `/api/upload?id=&name=&mime=` | Stream file bytes (multipart-less raw body). |
| POST | `/api/text` | Send a text/link note. |
| GET | `/files/<name>` | Serve a received file (range requests supported). |
| GET | `/get` | Phone install page. |
| GET | `/SendMaster.apk` | APK download. |
| POST | `/api/open`, `/api/reveal`, `/api/remove`, `/api/save-folder`, `/api/open-dir` | Desk actions (localhost only). |

Discovery: UDP broadcast `SKS?` on port 7778 → JSON reply `{ app, name, port, ips }`.

## Troubleshooting

- **PC not showing on the phone:** both must be on the same Wi-Fi; receiver running; Windows Firewall allows port 7777 on private networks. Guest/isolated Wi-Fi blocks discovery.
- **Port already in use:** another Send Master instance is running — use `Stop Send Master.vbs`, or set `SKS_PORT`.
- **Files not saving:** check `SENDMASTER_DIR` points to a writable folder; the receiver creates it on start.
- **Play Protect warning:** expected for debug-signed APKs — tap **More details → Install anyway**.
- **Large file stalls:** keep the screen on; uploads stream with progress. Re-sending overwrites via unique naming (`file (2).ext`).

## Uninstall

- **Phone:** uninstall like any app.
- **PC:** run `Stop Send Master.vbs`, then delete the folder.

## Releases

### v1.0.0 (current)

- **Tag:** `v1.0.0` — https://github.com/arqam66/share/releases/tag/v1.0.0
- **Phone:** `SendMaster.apk` (Android 10+, debug-signed)
- **PC:** `Send-Master-PC-1.0.0.zip` (Node.js receiver + desk window)

**Changelog**
- Initial public release of Send Master.
- Flick-to-PC file transfer over local Wi-Fi with a desk window.
- Gallery flick accessibility service.
- UDP discovery on port 7778.
- Range-request file serving and live upload progress.

### Release process

1. Bump `versionName`/`versionCode` in `android/AndroidManifest.xml` and `--version-name` in `tools/build-apk.sh`.
2. Run `bash tools/build-apk.sh` → `SendMaster.apk`.
3. Zip the `pc/` folder as `Send-Master-PC-<version>.zip`.
4. Tag: `git tag v<version> && git push origin v<version>`.
5. Create a GitHub Release from the tag and attach the APK + ZIP.

## License

MIT — see [LICENSE](LICENSE).

## Source & support

- Source: https://github.com/arqam66/share
- Questions/bugs: open an issue on GitHub.