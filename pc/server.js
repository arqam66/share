// Send Master — PC receiver + desk server (no external dependencies)
// Receives files flicked from the phone, shows them landing on a desk window.
'use strict';
const http = require('http');
const fs = require('fs');
let sea = null;
try { sea = require('node:sea'); } catch (e) { sea = null; }
const isSea = !!(sea && typeof sea.isSea === 'function' && sea.isSea());
const path = require('path');
const os = require('os');
const dgram = require('dgram');
const { exec, spawn } = require('child_process');

const PORT = Number(process.env.SKS_PORT || 7777);
const DISCOVERY_PORT = 7778;
const HOME = os.homedir();
const RECEIVE_DIR = process.env.SENDMASTER_DIR || path.join(HOME, 'Downloads', 'Send Master');
const MAX_FILE_SIZE = 1024 * 1024 * 1024; // 1 GB hard cap for phone <-> PC file transfers
const DESK_FILE = path.join(RECEIVE_DIR, '.desk.json');
function resolveDeskHtml() {
  if (isSea) {
    try {
      let html = sea.getAsset('desk.html', 'utf8');
      try {
        const iconBuf = sea.getRawAsset('icon.png');
        const b64 = Buffer.from(iconBuf).toString('base64');
        html = html.replaceAll('/static/icon.png', 'data:image/png;base64,' + b64);
      } catch (e) {}
      return html;
    } catch (e) {}
  }
  const candidates = [
    path.join(__dirname, 'desk', 'index.html'),
    path.join(path.dirname(process.execPath), 'desk', 'index.html'),
  ];
  for (const c of candidates) { try { if (fs.existsSync(c)) return c; } catch {} }
  return candidates[0];
}
const DESK_HTML = resolveDeskHtml();
const DESK_HTML_IS_CONTENT = isSea && typeof DESK_HTML === 'string' && DESK_HTML.startsWith('<!');
const INSTALL_HTML = resolveInstallHtml();
const INSTALL_HTML_IS_CONTENT = isSea && typeof INSTALL_HTML === 'string' && INSTALL_HTML.startsWith('<!');
function resolveInstallHtml() {
  if (isSea) {
    try {
      let html = sea.getAsset('install.html', 'utf8');
      try {
        const iconBuf = sea.getRawAsset('icon.png');
        const b64 = Buffer.from(iconBuf).toString('base64');
        html = html.replaceAll('/static/icon.png', 'data:image/png;base64,' + b64);
      } catch (e) {}
      return html;
    } catch (e) {}
  }
  const candidates = [
    path.join(__dirname, 'install.html'),
    path.join(path.dirname(process.execPath), 'install.html'),
  ];
  for (const c of candidates) { try { if (fs.existsSync(c)) return c; } catch {} }
  return candidates[0];
}
const PC_NAME = (process.env.SKS_NAME || `${os.userInfo().username}'s PC`).replace(/^./, c => c.toUpperCase());

const OUTBOX_DIR = path.join(RECEIVE_DIR, '.outbox');
const OUTBOX_FILE = path.join(RECEIVE_DIR, '.outbox.json');
fs.mkdirSync(RECEIVE_DIR, { recursive: true });
fs.mkdirSync(OUTBOX_DIR, { recursive: true });

// ---------- desk state ----------
let desk = { cards: [] };
try { desk = JSON.parse(fs.readFileSync(DESK_FILE, 'utf8')); } catch { /* fresh desk */ }
desk.cards = (desk.cards || []).filter(c => c.kind === 'link' || c.kind === 'note' || (c.file && fs.existsSync(path.join(RECEIVE_DIR, c.file))));
let saveTimer = null;
function saveDesk() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => fs.writeFile(DESK_FILE, JSON.stringify(desk, null, 1), () => {}), 300);
}

// ---------- outbox state (PC -> Phone) ----------
let outbox = { items: [] };
try { outbox = JSON.parse(fs.readFileSync(OUTBOX_FILE, 'utf8')); } catch { /* fresh outbox */ }
outbox.items = (outbox.items || []).filter(it => it.kind === 'link' || it.kind === 'note' || (it.file && fs.existsSync(path.join(OUTBOX_DIR, it.file))));
let outboxTimer = null;
function saveOutbox() {
  clearTimeout(outboxTimer);
  outboxTimer = setTimeout(() => fs.writeFile(OUTBOX_FILE, JSON.stringify(outbox, null, 1), () => {}), 200);
}

// ---------- live events (SSE) ----------
const clients = new Set();
function broadcast(evt) {
  const line = `data: ${JSON.stringify(evt)}\n\n`;
  for (const res of clients) res.write(line);
}

// ---------- helpers ----------
function isTailscaleIp(ip) {
  const m = /^100\.(\d+)\./.exec(ip);
  if (!m) return false;
  const b = Number(m[1]);
  return b >= 64 && b <= 127;
}
function networkDetails() {
  const wifi = [], tailscale = [], bluetooth = [], all = [];
  for (const [iface, list] of Object.entries(os.networkInterfaces())) {
    const isBt = /bluetooth|bnep|pan/i.test(iface);
    for (const a of list || []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      all.push(a.address);
      if (isTailscaleIp(a.address)) tailscale.push(a.address);
      else if (isBt || /^192\.168\.44\./.test(a.address)) bluetooth.push(a.address);
      else wifi.push(a.address);
    }
  }
  const score = ip => /^192\.168\./.test(ip) ? 0 : /^10\./.test(ip) ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 2 : isTailscaleIp(ip) ? 9 : 5;
  all.sort((a, b) => score(a) - score(b));
  return { ips: all, transports: { wifi, bluetooth, tailscale, usb: '127.0.0.1' } };
}
function lanIPs() { return networkDetails().ips; }
function safeName(name) {
  let n = path.basename(String(name || 'file')).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim();
  if (!n || n === '.' || n === '..') n = 'file';
  return n.slice(0, 180);
}
function uniquePath(dir, name) {
  const ext = path.extname(name);
  const base = name.slice(0, name.length - ext.length);
  let p = path.join(dir, name);
  for (let i = 2; fs.existsSync(p); i++) p = path.join(dir, `${base} (${i})${ext}`);
  return p;
}
function kindOf(mime, name) {
  mime = mime || '';
  if (mime.startsWith('image/') || /\.(jpe?g|png|gif|webp|heic|heif|bmp|avif)$/i.test(name)) return 'image';
  if (mime.startsWith('video/') || /\.(mp4|mov|m4v|webm|3gp|mkv)$/i.test(name)) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  return 'doc';
}
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.m4v': 'video/mp4', '.webm': 'video/webm', '.pdf': 'application/pdf', '.ico': 'image/x-icon', '.mp3': 'audio/mpeg', '.heic': 'image/heic' };
function readJson(req, limit = 4e6) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > limit) { reject(new Error('too big')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}
function send(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
  res.end(JSON.stringify(obj));
}
function openWithShell(target) {
  // "start" via cmd handles files, folders and URLs with the default app
  spawn('cmd.exe', ['/c', 'start', '""', target], { detached: true, stdio: 'ignore', windowsVerbatimArguments: false }).unref();
}
function landingSpot() {
  // pick the most open spot near the middle of the desk (cards in flight count too)
  const taken = [...desk.cards, ...pending.values()];
  const rot = (Math.random() - 0.5) * 12;
  if (!taken.length) return { x: 0.5 + (Math.random() - 0.5) * 0.04, y: 0.5 + (Math.random() - 0.5) * 0.04, rot };
  let best = null, bestScore = -Infinity;
  for (let i = 0; i < 160; i++) {
    const x = 0.16 + Math.random() * 0.68, y = 0.24 + Math.random() * 0.46;
    const clear = Math.min(...taken.map(c => Math.hypot((c.x - x) * 1.6, c.y - y)));   // desk is wider than tall
    const score = Math.min(clear, 0.32) - Math.hypot(x - 0.5, y - 0.5) * 0.25;         // open, but stay central
    if (score > bestScore) { bestScore = score; best = { x, y }; }
  }
  return { ...best, rot };
}

const pending = new Map(); // id -> announced card (before upload completes)

// ---------- HTTP ----------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'no-referrer');
  try {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,POST' });
      return res.end();
    }
    if (p === '/' || p === '/desk') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      if (DESK_HTML_IS_CONTENT) return res.end(DESK_HTML);
      return fs.createReadStream(DESK_HTML).pipe(res);
    }
    if (p.startsWith('/static/')) {
      const name = path.basename(p);
      if (isSea) {
        try {
          const buf = Buffer.from(sea.getRawAsset(name));
          res.writeHead(200, { 'Content-Type': MIME[path.extname(name).toLowerCase()] || 'application/octet-stream' });
          return res.end(buf);
        } catch (e) {
          res.writeHead(404);
          return res.end();
        }
      }
      const deskDir = (typeof DESK_HTML === 'string' && !DESK_HTML_IS_CONTENT) ? path.dirname(DESK_HTML) : path.join(path.dirname(process.execPath), 'desk');
      const f = path.join(deskDir, name);
      if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream' });
      return fs.createReadStream(f).pipe(res);
    }
    if (p === '/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'Access-Control-Allow-Origin': '*' });
      const net = networkDetails();
      res.write(`data: ${JSON.stringify({ type: 'hello', name: PC_NAME, ips: net.ips, transports: net.transports, port: PORT, dir: RECEIVE_DIR })}\n\n`);
      clients.add(res);
      const ka = setInterval(() => res.write(': ka\n\n'), 20000);
      req.on('close', () => { clients.delete(res); clearInterval(ka); });
      return;
    }
    // install / download page for the phone: http://<pc-ip>:7777/install (alias: /get)
    const APK = path.join(__dirname, '..', 'SendMaster.apk');
    if (p === '/SendMaster.apk') {
      if (fs.existsSync(APK)) {
        res.writeHead(200, { 'Content-Type': 'application/vnd.android.package-archive', 'Content-Length': fs.statSync(APK).size, 'Content-Disposition': 'attachment; filename="SendMaster.apk"' });
        return fs.createReadStream(APK).pipe(res);
      }
      if (isSea) {
        try {
          const apkBuf = Buffer.from(sea.getRawAsset('SendMaster.apk'));
          res.writeHead(200, { 'Content-Type': 'application/vnd.android.package-archive', 'Content-Length': apkBuf.length, 'Content-Disposition': 'attachment; filename="SendMaster.apk"' });
          return res.end(apkBuf);
        } catch (e) {}
      }
      res.writeHead(404); return res.end('SendMaster.apk not found');
    }
    if (p === '/install' || p === '/get') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      if (INSTALL_HTML_IS_CONTENT) return res.end(INSTALL_HTML);
      return fs.createReadStream(INSTALL_HTML).pipe(res);
    }
    if (p === '/downloads') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      const itemsHtml = outbox.items.map(it => {
        const sizeStr = it.size ? (it.size >= 1048576 ? (it.size / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(it.size / 1024)) + ' KB') : (it.kind || 'item');
        const safeTitle = String(it.name || 'File').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
        const action = it.file
          ? `<a class="btn" href="/outbox/${encodeURIComponent(it.file)}?download=1" download="${encodeURIComponent(it.file)}">Download</a>`
          : `<span class="dim">${safeTitle}</span>`;
        return `<div class="row"><div><b>${safeTitle}</b><small>${sizeStr}</small></div>${action}</div>`;
      }).join('') || '<p class="dim">No files queued for download yet. Push files from the PC desk first.</p>';
      return res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Send Master Downloads</title>
<style>*{box-sizing:border-box;margin:0;padding:0}body{min-height:100vh;background:#111317;color:#f3f4f6;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;padding:24px;display:flex;justify-content:center}.wrap{width:100%;max-width:540px}header{display:flex;align-items:center;justify-content:space-between;padding-bottom:16px;border-bottom:1px solid rgba(255,255,255,.08)}h1{font-size:20px;font-weight:600}.sub{margin-top:6px;font-size:13px;color:rgba(243,244,246,.62)}.list{margin-top:16px;display:grid;gap:10px}.row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 14px;border-radius:12px;background:#181b21;border:1px solid rgba(255,255,255,.08)}.row b{display:block;font-size:14px;word-break:break-word}.row small{font-size:12px;color:rgba(243,244,246,.62)}.btn{display:inline-block;padding:8px 14px;border-radius:9px;background:#f3f4f6;color:#111317;text-decoration:none;font-size:13px;font-weight:600;white-space:nowrap}.link{color:#7cc7ff;text-decoration:none;font-size:13px}.dim{color:rgba(243,244,246,.55);font-size:13px}</style>
</head><body><div class="wrap"><header><div><h1>Downloads</h1><div class="sub">Files ready for your phone (up to 1 GB max)</div></div><a class="link" href="/install">Get Android app</a></header><div class="list">${itemsHtml}</div></div></body></html>`);
    }
    if (p === '/api/info') {
      const net = networkDetails();
      return send(res, 200, { app: 'SendMaster', name: PC_NAME, port: PORT, ips: net.ips, transports: net.transports });
    }
    if (p === '/health') return send(res, 200, { status: 'ok', app: 'SendMaster', uptime: process.uptime(), port: PORT });
    if (p === '/api/desk' && req.method === 'GET') return send(res, 200, desk);
    if (p === '/api/desk' && req.method === 'POST') {
      const body = await readJson(req);
      if (Array.isArray(body.cards)) {
        const byId = new Map(desk.cards.map(c => [c.id, c]));
        for (const u of body.cards) { const c = byId.get(u.id); if (c) Object.assign(c, { x: u.x, y: u.y, rot: u.rot, scale: u.scale, z: u.z }); }
        saveDesk();
      }
      return send(res, 200, { ok: true });
    }

    // Shared streaming helper with strict 1 GB cap and single-response guard
    function streamToFile(dest, total, declaredSize, onProgress, onComplete, onTooLarge) {
      if (total > MAX_FILE_SIZE || declaredSize > MAX_FILE_SIZE) {
        if (onTooLarge) onTooLarge();
        return send(res, 413, { ok: false, error: 'too_large', max: MAX_FILE_SIZE });
      }
      const tmp = dest + '.part';
      const out = fs.createWriteStream(tmp);
      let got = 0, lastSent = 0, finished = false;
      const cleanup = () => { out.destroy(); fs.unlink(tmp, () => {}); };
      req.on('data', c => {
        if (finished) return;
        got += c.length;
        if (got > MAX_FILE_SIZE) {
          finished = true;
          req.unpipe(out);
          cleanup();
          req.destroy();
          if (onTooLarge) onTooLarge();
          return send(res, 413, { ok: false, error: 'too_large', max: MAX_FILE_SIZE });
        }
        const now = Date.now();
        if (onProgress && total && now - lastSent > 120) { lastSent = now; onProgress(got / total); }
      });
      req.pipe(out);
      out.on('finish', () => {
        if (finished) return;
        finished = true;
        if (total && got < total) {
          fs.unlink(tmp, () => {});
          if (onTooLarge) onTooLarge();
          return send(res, 400, { ok: false, error: 'incomplete' });
        }
        fs.renameSync(tmp, dest);
        onComplete(got);
      });
      out.on('error', err => {
        if (finished) return;
        finished = true;
        cleanup();
        if (onTooLarge) onTooLarge();
        if (!res.headersSent) send(res, 500, { ok: false, error: String(err.message || err) });
      });
      req.on('aborted', () => {
        if (finished) return;
        finished = true;
        cleanup();
        if (onTooLarge) onTooLarge();
      });
    }

    // Phone announces a file before streaming it, so the desk can start the flight instantly
    if (p === '/api/announce' && req.method === 'POST') {
      const b = await readJson(req);
      const size = Math.max(0, Number(b.size) || 0);
      if (size > MAX_FILE_SIZE) return send(res, 413, { ok: false, error: 'too_large', max: MAX_FILE_SIZE });
      const card = {
        id: String(b.id || Date.now()), name: safeName(b.name), mime: b.mime || '', size,
        kind: kindOf(b.mime, b.name || ''), thumb: typeof b.thumb === 'string' && b.thumb.length < 600000 ? b.thumb : null,
        from: String(b.from || 'Phone').slice(0, 60), ...landingSpot(), scale: 1, ts: Date.now(),
      };
      pending.set(card.id, card);
      broadcast({ type: 'incoming', card });
      return send(res, 200, { ok: true });
    }

    if (p === '/api/upload' && req.method === 'POST') {
      const id = String(url.searchParams.get('id') || Date.now());
      const name = safeName(decodeURIComponent(url.searchParams.get('name') || 'file'));
      const mime = url.searchParams.get('mime') || '';
      const declaredSize = Math.max(0, Number(url.searchParams.get('size') || 0));
      const total = Math.max(0, Number(req.headers['content-length'] || 0)) || declaredSize;
      const dest = uniquePath(RECEIVE_DIR, name);
      streamToFile(
        dest,
        total,
        declaredSize,
        ratio => broadcast({ type: 'progress', id, p: ratio }),
        got => {
          const base = pending.get(id) || { id, name, mime, kind: kindOf(mime, name), ...landingSpot(), scale: 1, from: 'Phone', ts: Date.now() };
          pending.delete(id);
          const card = { ...base, file: path.basename(dest), name: path.basename(dest), size: got };
          delete card.thumb;
          desk.cards = desk.cards.filter(c => c.id !== id);
          desk.cards.push(card);
          saveDesk();
          broadcast({ type: 'landed', card });
          console.log(`[received] ${card.name} (${(got / 1048576).toFixed(2)} MB) from ${card.from}`);
          send(res, 200, { ok: true, saved: dest });
        },
        () => broadcast({ type: 'failed', id })
      );
      return;
    }

    if (p === '/api/text' && req.method === 'POST') {
      const b = await readJson(req);
      const text = String(b.text || '').slice(0, 20000);
      const m = text.match(/https?:\/\/[^\s]+/i);
      const card = { id: String(b.id || Date.now()), kind: m ? 'link' : 'note', text, url: m ? m[0] : null, name: m ? new URL(m[0]).hostname.replace(/^www\./, '') : 'Note', from: String(b.from || 'Phone').slice(0, 60), ...landingSpot(), scale: 1, ts: Date.now() };
      desk.cards.push(card); saveDesk();
      broadcast({ type: 'incoming', card });
      setTimeout(() => broadcast({ type: 'landed', card }), 50);
      if (m && b.open !== false) setTimeout(() => openWithShell(m[0]), 1300);
      return send(res, 200, { ok: true });
    }

    function serveFile(filePath, forceDownload) {
      if (!fs.existsSync(filePath)) { res.writeHead(404); return res.end(); }
      const st = fs.statSync(filePath);
      const type = MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
      const baseHeaders = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*' };
      if (forceDownload) {
        const dlName = path.basename(filePath).replace(/["\r\n]/g, '_');
        baseHeaders['Content-Disposition'] = `attachment; filename="${dlName}"`;
      }
      const range = req.headers.range;
      if (range) {
        const [s, e] = range.replace('bytes=', '').split('-');
        const start = Number(s); const end = e ? Number(e) : st.size - 1;
        res.writeHead(206, { ...baseHeaders, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
        return fs.createReadStream(filePath, { start, end }).pipe(res);
      }
      res.writeHead(200, { ...baseHeaders, 'Content-Length': st.size });
      return fs.createReadStream(filePath).pipe(res);
    }

    if (p.startsWith('/files/')) {
      const f = path.join(RECEIVE_DIR, path.basename(decodeURIComponent(p.slice(7))));
      return serveFile(f, url.searchParams.get('download') === '1');
    }

    if (p === '/api/outbox' && req.method === 'GET') {
      return send(res, 200, { items: outbox.items });
    }

    if (p.startsWith('/outbox/')) {
      const f = path.join(OUTBOX_DIR, path.basename(decodeURIComponent(p.slice(8))));
      return serveFile(f, url.searchParams.get('download') === '1');
    }

    if (p === '/api/outbox/remove' && req.method === 'POST') {
      const b = await readJson(req);
      const ids = new Set(b.ids || (b.id ? [b.id] : []));
      for (const it of outbox.items) {
        if (ids.has(it.id) && it.file) fs.unlink(path.join(OUTBOX_DIR, it.file), () => {});
      }
      outbox.items = outbox.items.filter(it => !ids.has(it.id));
      saveOutbox();
      broadcast({ type: 'outbox_removed', ids: [...ids] });
      return send(res, 200, { ok: true });
    }

    // ---- desk actions (only from this PC) ----
    const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
    if (p.startsWith('/api/') && !local && ['/api/open', '/api/reveal', '/api/save-folder', '/api/remove', '/api/open-dir', '/api/push', '/api/push-existing'].includes(p)) return send(res, 403, { ok: false });

    if (p === '/api/push' && req.method === 'POST') {
      const ct = String(req.headers['content-type'] || '');
      if (ct.includes('application/json')) {
        const b = await readJson(req);
        const text = String(b.text || '').slice(0, 20000);
        if (!text.trim()) return send(res, 400, { ok: false, error: 'empty' });
        const m = text.match(/https?:\/\/[^\s]+/i);
        const item = { id: 'p_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6), kind: m ? 'link' : 'note', text, url: m ? m[0] : null, name: m ? new URL(m[0]).hostname.replace(/^www\./, '') : 'Note', from: PC_NAME, ts: Date.now() };
        outbox.items.unshift(item); saveOutbox();
        broadcast({ type: 'outbox_added', item });
        return send(res, 200, { ok: true, item });
      }
      const name = safeName(decodeURIComponent(url.searchParams.get('name') || 'file'));
      const mime = url.searchParams.get('mime') || MIME[path.extname(name).toLowerCase()] || 'application/octet-stream';
      const declaredSize = Math.max(0, Number(url.searchParams.get('size') || 0));
      const total = Math.max(0, Number(req.headers['content-length'] || 0)) || declaredSize;
      const dest = uniquePath(OUTBOX_DIR, name);
      streamToFile(dest, total, declaredSize, null, got => {
        const item = { id: 'p_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6), name: path.basename(dest), file: path.basename(dest), mime, kind: kindOf(mime, name), size: got, from: PC_NAME, ts: Date.now() };
        outbox.items.unshift(item); saveOutbox();
        broadcast({ type: 'outbox_added', item });
        console.log(`[pushed] ${item.name} (${(got / 1048576).toFixed(2)} MB) -> phone outbox`);
        send(res, 200, { ok: true, item });
      });
      return;
    }

    if (p === '/api/push-existing' && req.method === 'POST') {
      const b = await readJson(req);
      const c = desk.cards.find(x => x.id === b.id);
      if (!c) return send(res, 404, { ok: false });
      let item;
      if (c.file) {
        const src = path.join(RECEIVE_DIR, c.file);
        if (!fs.existsSync(src)) return send(res, 404, { ok: false });
        const dest = uniquePath(OUTBOX_DIR, c.file);
        fs.copyFileSync(src, dest);
        item = { id: 'p_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6), name: path.basename(dest), file: path.basename(dest), mime: c.mime || 'application/octet-stream', kind: c.kind || kindOf(c.mime, c.file), size: fs.statSync(dest).size, from: PC_NAME, ts: Date.now() };
      } else {
        item = { id: 'p_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6), kind: c.kind || 'note', text: c.text, url: c.url || null, name: c.name || 'Note', from: PC_NAME, ts: Date.now() };
      }
      outbox.items.unshift(item); saveOutbox();
      broadcast({ type: 'outbox_added', item });
      return send(res, 200, { ok: true, item });
    }

    if (p === '/api/open' && req.method === 'POST') {
      const b = await readJson(req);
      const c = desk.cards.find(x => x.id === b.id);
      if (!c) return send(res, 404, { ok: false });
      if (c.url) openWithShell(c.url); else if (c.file) openWithShell(path.join(RECEIVE_DIR, c.file));
      return send(res, 200, { ok: true });
    }
    if (p === '/api/reveal' && req.method === 'POST') {
      const b = await readJson(req);
      const c = desk.cards.find(x => x.id === b.id);
      if (c && c.file) spawn('explorer.exe', [`/select,${path.join(RECEIVE_DIR, c.file)}`], { detached: true, stdio: 'ignore' }).unref();
      return send(res, 200, { ok: true });
    }
    if (p === '/api/open-dir' && req.method === 'POST') { spawn('explorer.exe', [RECEIVE_DIR], { detached: true, stdio: 'ignore' }).unref(); return send(res, 200, { ok: true }); }
    if (p === '/api/remove' && req.method === 'POST') {
      // Removes cards from the desk only. Files stay in the received folder.
      const b = await readJson(req);
      const ids = new Set(b.ids || []);
      desk.cards = desk.cards.filter(c => !ids.has(c.id)); saveDesk();
      return send(res, 200, { ok: true });
    }
    if (p === '/api/save-folder' && req.method === 'POST') {
      const b = await readJson(req);
      const roots = { Desktop: path.join(HOME, 'Desktop'), Downloads: path.join(HOME, 'Downloads'), Pictures: path.join(HOME, 'Pictures'), Documents: path.join(HOME, 'Documents') };
      let root = roots[b.where] || roots.Desktop;
      if (!fs.existsSync(root)) { const od = path.join(HOME, 'OneDrive', path.basename(root)); if (fs.existsSync(od)) root = od; }
      const folder = uniquePath(root, safeName(b.name || 'New collection'));
      fs.mkdirSync(folder, { recursive: true });
      const ids = new Set(b.ids || []);
      const links = [];
      for (const c of desk.cards.filter(x => ids.has(x.id))) {
        if (c.file) fs.copyFileSync(path.join(RECEIVE_DIR, c.file), uniquePath(folder, c.file));
        else if (c.text) links.push(c.text);
      }
      if (links.length) fs.writeFileSync(path.join(folder, 'links and notes.txt'), links.join('\n\n'));
      spawn('explorer.exe', [folder], { detached: true, stdio: 'ignore' }).unref();
      return send(res, 200, { ok: true, folder });
    }

    res.writeHead(404); res.end('not found');
  } catch (e) {
    console.error(e);
    if (!res.headersSent) send(res, 500, { ok: false, error: String(e.message || e) });
  }
});

server.requestTimeout = 0;
server.headersTimeout = 60000;
server.keepAliveTimeout = 60000;
server.on('error', e => {
  if (e.code === 'EADDRINUSE') { console.log('Send Master is already running on port ' + PORT + '. Opening desk...'); try { openWithShell(`http://localhost:${PORT}`); } catch {} process.exit(0); }
  throw e;
});
function shutdown() {
  console.log('Send Master shutting down...');
  try { udp.close(); } catch {}
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Send Master desk running -> http://localhost:${PORT}`);
  console.log(`PC name: ${PC_NAME} | LAN: ${lanIPs().join(', ') || 'none'} | saving to ${RECEIVE_DIR}`);
  if (!process.env.SKS_NO_BROWSER) {
    setTimeout(() => { try { openWithShell(`http://localhost:${PORT}`); } catch {} }, 400);
  }
  // Create a desktop shortcut with the app icon (helps when running the standalone exe)
  if (process.platform === 'win32' && !process.env.SKS_NO_SHORTCUT) {
    try {
      const exeDir = path.dirname(process.execPath);
      const icoPath = path.join(exeDir, 'icon.ico');
      // In SEA mode, extract the embedded icon next to the exe so the shortcut can use it
      if (isSea && !fs.existsSync(icoPath)) {
        try { fs.writeFileSync(icoPath, Buffer.from(sea.getRawAsset('icon.ico'))); } catch (e) {}
      }
      const desk = path.join(os.homedir(), 'Desktop');
      const lnk = path.join(desk, 'Send Master.lnk');
      if (!fs.existsSync(lnk)) {
        const ps = `$ws = New-Object -ComObject WScript.Shell; $s = $ws.CreateShortcut('${lnk.replace(/'/g, "''")}'); $s.TargetPath = '${process.execPath.replace(/'/g, "''")}'; $s.WorkingDirectory = '${exeDir.replace(/'/g, "''")}'; $s.IconLocation = '${(fs.existsSync(icoPath) ? icoPath : process.execPath).replace(/'/g, "''")}'; $s.Description = 'Send Master'; $s.Save()`;
        require('child_process').exec(`powershell -NoProfile -WindowStyle Hidden -Command "${ps.replace(/"/g, '\\"')}"`, () => {});
      }
    } catch (e) {}
  }
});

// ---------- discovery: phone broadcasts "SKS?" on UDP 7778, we answer ----------
const udp = dgram.createSocket({ type: 'udp4', reuseAddr: true });
udp.on('message', (msg, rinfo) => {
  if (msg.toString().startsWith('SKS?')) {
    const reply = Buffer.from(JSON.stringify({ app: 'SendMaster', name: PC_NAME, port: PORT, ips: lanIPs() }));
    udp.send(reply, rinfo.port, rinfo.address);
  }
});
udp.on('error', e => console.log('discovery off:', e.message));
udp.bind(DISCOVERY_PORT, () => { try { udp.setBroadcast(true); } catch {} });
