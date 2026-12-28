"""Runs the real extension in Chromium against small local pages.
   pip install playwright && playwright install chromium, then: python tests/test_panel.py"""
import csv, functools, hashlib, http.server, io, json, shutil, sys, tempfile, threading, time, zipfile
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT = Path(__file__).resolve().parent.parent; D = Path(tempfile.mkdtemp()); HEAD = "<!doctype html><meta charset=utf-8><title>x</title><body>"
PAGES = {
 "/span.html": HEAD + "<table><thead><tr><th>Country</th><th>Year</th><th>Score</th><th>Score</th></tr></thead><tbody><tr><td rowspan=2>Kenya</td><td>2025</td><td>10</td><td>11</td></tr><tr><td>2026</td><td>20</td><td>21</td></tr><tr><td>Ghana</td><td colspan=2>none</td><td>=1+1</td></tr></tbody></table>",
 "/nums.html": HEAD + "<table><tr><th>Item</th><th>Price</th></tr>" + "".join(f"<tr><td>i{i}</td><td>{v}</td></tr>" for i, v in enumerate(["12,5", "1.234.567", "1.234", "2M", "00123", "-5"])) + "</table>",
 "/list.html": HEAD + "".join(f'<div class=item><b class=n>Row {i}</b> <a class=l href="{u}">open</a></div>' for i, u in enumerate(["/d0.html", "/d1.html", "/d1.html", "/private/x.html", "/gone.html", "/moved.html"])),
 "/d0.html": HEAD + "<p class=det>Detail 0</p>", "/d1.html": HEAD + "<p class=det>Detail 1</p>", "/new.html": HEAD + "<p class=det>Moved here</p>", "/private/x.html": HEAD + "<p class=det>SECRET</p>",
 "/slow.html": HEAD + '<div class=item><b class=n>Slow</b> <a class=l href="/hang.html">open</a></div><div class=item><b class=n>Fine</b> <a class=l href="/d0.html">open</a></div>'}
HITS = []; ROBOTS = [200]
class Site(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        HITS.append(self.path); p = self.path.split("?")[0]
        if p == "/hang.html": time.sleep(34)
        if p == "/moved.html": self.send_response(302); self.send_header("Location", "/new.html"); self.end_headers(); return
        body = "User-agent: Foo\nUser-agent: *\nDisallow: /private/ # no\n" if p == "/robots.txt" else PAGES.get(p, HEAD + "<p class=det>Error page</p>")
        self.send_response(ROBOTS[0] if p == "/robots.txt" else 200 if p in PAGES else 404); self.send_header("Content-Type", "text/plain" if p == "/robots.txt" else "text/html"); self.end_headers()
        try: self.wfile.write(body.encode())
        except OSError: pass
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Site); threading.Thread(target=srv.serve_forever, daemon=True).start(); U = f"http://127.0.0.1:{srv.server_address[1]}"
EXT = D / "ext"; shutil.copytree(ROOT, EXT, ignore=shutil.ignore_patterns(".git*", "tests"))
m = json.loads((EXT / "manifest.json").read_text()); m["host_permissions"] = ["<all_urls>"]; m.pop("optional_host_permissions", None); (EXT / "manifest.json").write_text(json.dumps(m))  # a test can't press Chrome's Allow button
SEL = [("item", "SelectorElement", "_root", ".item", True), ("name", "SelectorText", "item", ".n", False), ("lnk", "SelectorLink", "item", ".l", False), ("det", "SelectorText", "lnk", ".det", False)]
def sitemap(start): return json.dumps({"_id": "t", "startUrl": [U + start], "selectors": [{"id": i, "type": t, "parentSelectors": [p], "selector": s, "multiple": x} for i, t, p, s, x in SEL]}).encode()
with sync_playwright() as pw:
    c = pw.chromium.launch_persistent_context(str(D / "p"), headless=False, args=["--headless=new", f"--disable-extensions-except={EXT}", f"--load-extension={EXT}"])
    sw = c.service_workers[0] if c.service_workers else c.wait_for_event("serviceworker"); ID = sw.url.split("/")[2]; errors = []
    def panel(path):
        p = c.new_page(); p.goto(U + path); t = sw.evaluate("u=>chrome.tabs.query({}).then(t=>Math.max(...t.filter(x=>x.url===u).map(x=>x.id)))", p.url)
        q = c.new_page(); q.on("pageerror", lambda e: errors.append(str(e))); q.goto(f"chrome-extension://{ID}/panel.html?tab={t}"); q.wait_for_timeout(500); return q
    def click(q, s): q.evaluate("s=>document.querySelector(s).click()", s)
    def get(q, s):
        with q.expect_download() as d: click(q, s)
        q.wait_for_timeout(150); return Path(d.value.path()).read_bytes()
    rows = lambda b: list(csv.reader(io.StringIO(b.decode("utf-8-sig"))))
    # merged cells, repeated names, formulas
    q = panel("/span.html"); click(q, "#find"); q.wait_for_selector("#sExport:not([hidden])", state="attached"); q.wait_for_timeout(400)
    assert rows(get(q, "#csv")) == [["Country", "Year", "Score", "Score (2)"], ["Kenya", "2025", "10", "11"], ["Kenya", "2026", "20", "21"], ["Ghana", "none", "none", "'=1+1"]]
    assert json.loads(get(q, "#json"))[0] == {"Country": "Kenya", "Year": "2025", "Score": "10", "Score (2)": "11"}
    # source trail and run file
    click(q, "#trail"); b = get(q, "#csv"); r = rows(b); assert r[0][4:] == ["Source page", "Read at (UTC)", "Selector", "Row status", "Kutipat version"] and r[1][4] == U + "/span.html" and r[1][7] == "Complete" and r[1][8] == m["version"], r[:2]
    run = json.loads(get(q, "#runFile")); assert run["files"][-1]["sha256"] == hashlib.sha256(b).hexdigest() and run["pages"][0]["rows"] == 3 and len(run["files"]) == 3
    # numbers: comma decimals, unreadable values left alone, original kept beside
    q = panel("/nums.html"); click(q, "#find"); q.wait_for_selector("#sExport:not([hidden])", state="attached"); q.wait_for_timeout(400); click(q, "#clean")
    assert rows(get(q, "#csv"))[1:] == [["i0", "12.5", "12,5"], ["i1", "1234567", "1.234.567"], ["i2", "1234", "1.234"], ["i3", "2M", "2M"], ["i4", "00123", "00123"], ["i5", "-5", "-5"]]
    assert q.text_content("#cleanNote").startswith("2 values were left exactly as shown."), q.text_content("#cleanNote")
    x = zipfile.ZipFile(io.BytesIO(get(q, "#xlsx"))).read("xl/worksheets/sheet1.xml").decode(); assert "<v>12.5</v>" in x and "<v>-5</v>" in x and ">00123</t>" in x
    q.set_viewport_size({"width": 400, "height": 1500})
    if len(sys.argv) > 1:
        for s in ("light", "dark"): q.emulate_media(color_scheme=s); q.wait_for_timeout(500); q.screenshot(path=f"{sys.argv[1]}/kutipat-{s}.png", full_page=True)
    # sitemaps: every listed item keeps its row
    def collect(path, most=25, limit=60):
        q = panel("/span.html"); q.set_input_files("#mapIn", {"name": "t.json", "mimeType": "application/json", "buffer": sitemap(path)}); q.wait_for_timeout(300)
        q.evaluate("n=>{document.querySelector('#mapMax').value=n;document.querySelector('#mapDelay').value=1;document.querySelector('#mapRun').click()}", most)
        for _ in range(limit * 2):  # the panel's own security policy blocks Playwright's wait_for_function
            q.wait_for_timeout(500)
            if q.text_content("#mapMsg").startswith("Collected"): return q
        raise AssertionError("not finished: " + q.text_content("#mapMsg"))
    q = collect("/list.html"); r = rows(get(q, "#mapCsv")); k = r[0].index("name"); got = {x[k]: (x[r[0].index("det")] if "det" in r[0] else "", x[r[0].index("Row status")]) for x in r[1:]}
    assert got == {"Row 0": ("Detail 0", "Complete"), "Row 1": ("Detail 1", "Complete"), "Row 2": ("Detail 1", "Complete"), "Row 3": ("", "Not read: robots.txt asks tools not to visit"), "Row 4": ("", "Not read: the site answered 404"), "Row 5": ("Moved here", "Complete")}, r
    assert "/private/x.html" not in HITS and HITS.count("/d1.html") == 1
    run = json.loads(get(q, "#mapRunFile")); assert run["robotsTxt"][U]["state"] == "read" and any(p["asked"].endswith("/moved.html") and p["read"].endswith("/new.html") for p in run["pages"]) and len(run["problems"]) == 2
    if len(sys.argv) > 1: q.set_viewport_size({"width": 400, "height": 1000}); q.evaluate("document.querySelector('#sMap').open=true;document.querySelector('#mapMsg').scrollIntoView()"); q.screenshot(path=f"{sys.argv[1]}/kutipat-map.png")
    r = rows(get(collect("/list.html", 2), "#mapCsv")); assert len(r) == 7 and sum("page limit" in " ".join(x) for x in r) == 5, r
    r = rows(get(collect("/slow.html", limit=80), "#mapCsv")); s = [" ".join(x) for x in r[1:]]; assert "finish loading" in s[0] and "Detail 0" not in s[0] and "Detail 0" in s[1], r
    ROBOTS[0] = 503; HITS.clear(); q = collect("/d0.html"); assert "server error 503" in q.text_content("#mapMsg") and "/d0.html" not in HITS, q.text_content("#mapMsg")
    assert not errors, errors; c.close(); print("passed")
