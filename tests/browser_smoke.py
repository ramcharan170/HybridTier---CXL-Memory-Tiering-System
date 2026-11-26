"""Optional smoke test. Install Playwright, then use its Chromium or --browser."""
import argparse
from pathlib import Path
import sys
from threading import Thread

from playwright.sync_api import sync_playwright, expect
from werkzeug.serving import make_server

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from backend.app import app

parser = argparse.ArgumentParser()
parser.add_argument("--browser", help="Path to an installed Chromium browser")
args = parser.parse_args()
server = make_server("127.0.0.1", 0, app)
thread = Thread(target=server.serve_forever, daemon=True)
thread.start()

try:
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=args.browser)
        page = browser.new_page(accept_downloads=True)
        errors=[]
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(f"http://127.0.0.1:{server.server_port}")
        for label, value in (("Total pages","80"),("Fast capacity","12"),("Slow capacity","68"),
                             ("Accesses","1600"),("Shift after access","800")):
            page.get_by_label(label,exact=True).fill(value)
        page.get_by_role("button",name="Start simulation").click()
        expect(page.locator("#status")).to_contain_text("Playback ready")
        page.get_by_role("button",name="Pause",exact=True).click()
        previous=page.locator("#position").inner_text()
        page.get_by_role("button",name="Step",exact=True).click()
        assert page.locator("#position").inner_text()!=previous
        expect(page.locator("#inspect")).to_contain_text("Virtual address")
        page.locator("#slow .cell").first.click()
        expect(page.locator("#inspect")).to_contain_text("Slow")
        page.get_by_role("button",name="Resume",exact=True).click()
        page.get_by_label("Speed",exact=True).select_option("40")
        page.get_by_role("button",name="Reset",exact=True).click()
        expect(page.locator("#position")).to_have_text("Awaiting a run")
        expect(page.locator("#events li")).to_have_count(0)

        page.get_by_role("button",name="Comparison",exact=True).click()
        page.get_by_role("button",name="Run full benchmark").click()
        expect(page.locator("#results tbody tr")).to_have_count(7,timeout=15000)
        for label in ("Export JSON","Export CSV"):
            with page.expect_download() as downloaded:
                page.get_by_role("button",name=label).click()
            assert downloaded.value.path().stat().st_size>100
        page.get_by_role("button",name="Education",exact=True).click()
        page.get_by_role("button",name="Run filter demo").click()
        expect(page.locator("#demoSteps li").nth(18)).to_contain_text("GET 15")
        expect(page.locator("#demoSteps li").last).to_contain_text("GET 3")
        page.get_by_role("button",name="Simulation",exact=True).click()
        page.locator("#trace").set_input_files(ROOT/"workloads"/"sample_trace.csv")
        expect(page.locator("#status")).to_contain_text("Loaded 8 trace accesses")
        page.get_by_role("button",name="Start simulation").click()
        expect(page.locator("#position")).to_contain_text("/ 8 accesses")
        page.set_viewport_size({"width":390,"height":844})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        assert not errors,errors
        browser.close()
finally:
    server.shutdown()
    thread.join()

print("Browser playback, inspection, reset, benchmark, exports, Bloom demo and trace passed")

