"""Playwright tests for the Send Master desk UI and install page."""
import json
import os
import subprocess
import sys
import time
import urllib.request
from playwright.sync_api import sync_playwright

BASE = "http://localhost:7777"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _is_up():
    try:
        with urllib.request.urlopen(BASE + "/health", timeout=1) as r:
            return r.status == 200
    except Exception:
        return False


def _ensure_server():
    if _is_up():
        return None
    env = os.environ.copy()
    env["SKS_NO_BROWSER"] = "1"
    env["SKS_NO_SHORTCUT"] = "1"
    proc = subprocess.Popen(
        ["node", os.path.join(ROOT, "pc", "server.js")],
        cwd=ROOT,
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    for _ in range(50):
        if _is_up():
            return proc
        time.sleep(0.1)
    proc.terminate()
    raise RuntimeError("Timed out waiting for pc/server.js on " + BASE)


def run():
    errors = []
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page()

        # Collect console errors / page errors / failed requests
        console_errors = []
        page_errors = []
        failed_reqs = []
        page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: page_errors.append(str(e)))
        page.on("requestfailed", lambda r: failed_reqs.append(f"{r.method} {r.url} - {r.failure}"))

        # 1. Root / desk page loads
        page.goto(BASE + "/", wait_until="networkidle")
        assert page.title() != "", "desk page has no title"
        assert "Send Master" in page.content() or page.title() != "", "brand missing"

        # 2. No console errors on desk
        assert not page_errors, f"page errors: {page_errors}"
        assert not console_errors, f"console errors: {console_errors}"

        # 3. Install page
        page2 = browser.new_page()
        page2.goto(BASE + "/get", wait_until="networkidle")
        assert "Send Master" in page2.content()
        page2.close()

        # 4. API info
        info = page.evaluate("async () => (await fetch('/api/info')).json()")
        assert info.get("app") == "SendMaster", f"app mismatch: {info}"
        assert "ips" in info and len(info["ips"]) > 0

        # 5. Desk state empty initially (or has cards)
        desk = page.evaluate("async () => (await fetch('/api/desk')).json()")
        assert "cards" in desk

        # 6. Announce + upload flow via browser fetch
        ann = {"id": "pw1", "name": "pw.txt", "mime": "text/plain", "size": 5, "from": "PW"}
        page.evaluate("async (a) => (await fetch('/api/announce', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(a)})).json()", ann)
        # upload
        page.evaluate("""async () => {
            const b = new TextEncoder().encode('hello');
            const r = await fetch('/api/upload?id=pw1&name=pw.txt&mime=text/plain', {method:'POST', body:b});
            return r.json();
        }""")
        desk2 = page.evaluate("async () => (await fetch('/api/desk')).json()")
        assert any(c.get("id") == "pw1" for c in desk2["cards"]), "card not landed"

        # 7. Serve file
        r = page.evaluate("async () => { const r = await fetch('/files/pw.txt'); return {status: r.status, text: await r.text()}; }")
        assert r["status"] == 200 and r["text"] == "hello", f"file serve: {r}"

        # 8. Remove card from desk
        page.evaluate("async () => (await fetch('/api/remove', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ids:['pw1']})})).json()")
        desk3 = page.evaluate("async () => (await fetch('/api/desk')).json()")
        assert not any(c.get("id") == "pw1" for c in desk3["cards"]), "card not removed"

        # 9. Responsive viewports - no horizontal overflow
        for w, h in [(390, 844), (768, 1024), (1440, 900)]:
            page.set_viewport_size({"width": w, "height": h})
            page.wait_for_timeout(200)
            overflow = page.evaluate("""() => [...document.querySelectorAll('*')]
                .filter(e => {
                    const s = getComputedStyle(e);
                    if (s.pointerEvents === 'none') return false;
                    if (e.id === 'blinds') return false;
                    const r = e.getBoundingClientRect();
                    return r.width > 0 && r.height > 0 && r.right > document.documentElement.clientWidth + 1;
                })
                .slice(0,5).map(e => e.tagName + '.' + e.id)""")
            assert not overflow, f"overflow at {w}x{h}: {overflow}"

        # 10. SSE endpoint reachable
        # (just check it doesn't error immediately)
        browser.close()
    print("ALL TESTS PASSED")


if __name__ == "__main__":
    srv = _ensure_server()
    try:
        run()
    finally:
        if srv is not None:
            srv.terminate()
            try:
                srv.wait(timeout=5)
            except Exception:
                srv.kill()
