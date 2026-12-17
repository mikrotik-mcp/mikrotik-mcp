"""Optional visual smoke check of the built dashboard in the isolated lab."""

import os
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ["PLAYWRIGHT_CHROMIUM"])
    page = browser.new_page(viewport={"width": 1440, "height": 960})
    page.goto("http://127.0.0.1:19881/?token=" + os.environ["LAB_TOKEN"] + "#flows")
    panel = page.get_by_text("Veyr · protocol-v1", exact=True).first
    panel.wait_for(timeout=15000)
    panel.scroll_into_view_if_needed()
    assert "3 eligible" in page.locator("body").inner_text()
    print("Flows panel rendered with three synthetic observations")
    if os.getenv("LAB_SCREENSHOT"):
        page.screenshot(path=os.environ["LAB_SCREENSHOT"])
    browser.close()
