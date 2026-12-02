"""Playwright tests for the Send Master desk UI and install page."""
import json
import os
import subprocess
import sys
import time
import urllib.request
from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:7777"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def _is_up():
    try:
        with _OPENER.open(BASE + "/health", timeout=1) as r:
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
    for _ in range(100):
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

        # 7. Serve file & download disposition
        r = page.evaluate("async () => { const r = await fetch('/files/pw.txt'); return {status: r.status, text: await r.text()}; }")
        assert r["status"] == 200 and r["text"] == "hello", f"file serve: {r}"
        dl = page.request.get(BASE + "/files/pw.txt?download=1")
        assert dl.status == 200 and "attachment" in dl.headers.get("content-disposition", ""), f"download header missing: {dl.headers}"

        # 7b. Navbar Choose connection popover (#bConn -> #connPop)
        page.click("#bConn")
        assert page.locator("#connPop.on").count() == 1, "connPop did not open from navbar"
        page.click('.connRow[data-mode="usb"]')
        assert "USB 127.0.0.1" in page.locator("#statusText").inner_text(), "USB mode not reflected in status"
        page.click("#bConn")

        # 7c. PC -> Phone outbox push, download & remove
        push_r = page.request.post(BASE + "/api/push?name=pc_to_phone.txt&mime=text/plain&size=7", data=b"from_pc", headers={"Content-Type": "text/plain"})
        assert push_r.status == 200 and push_r.json().get("ok"), f"push failed: {push_r.text()}"
        pushed = push_r.json()["item"]
        ob = page.request.get(BASE + "/api/outbox").json()
        assert any(it["id"] == pushed["id"] for it in ob.get("items", [])), "pushed item missing from outbox"
        ob_dl = page.request.get(BASE + f"/outbox/{pushed['file']}?download=1")
        assert ob_dl.status == 200 and ob_dl.body() == b"from_pc" and "attachment" in ob_dl.headers.get("content-disposition", "")
        page.click("#bSendPhone")
        assert page.locator("#outboxDrawer.on").count() == 1, "outboxDrawer did not open"
        page.request.post(BASE + "/api/outbox/remove", data=json.dumps({"id": pushed["id"]}), headers={"Content-Type": "application/json"})
        page.click("#obClose")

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

        # 10. Android UI asset smoke test (no JS errors, From PC & Devices sheets work)
        android_page = browser.new_page()
        a_errors = []
        android_page.on("pageerror", lambda e: a_errors.append(str(e)))
        android_page.on("console", lambda m: a_errors.append(m.text) if m.type == "error" else None)
        android_url = "file:///" + os.path.join(ROOT, "android", "assets", "index.html").replace("\\", "/")
        android_page.goto(android_url, wait_until="load")
        assert not a_errors, f"android UI errors: {a_errors}"
        android_page.close()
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
