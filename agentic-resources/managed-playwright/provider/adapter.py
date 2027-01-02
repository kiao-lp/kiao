"""Run an owner-defined browser journey with an exact network allowlist."""
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright


def origin(url):
    fields = urlsplit(url)
    if fields.scheme != "https" or not fields.hostname or fields.username is not None:
        return None
    return f"https://{fields.netloc}"


def run(action, config, _server):
    if action != "render":
        raise ValueError("unknown action")
    allowed = set(config["origins"])
    if origin(config["page"]) not in allowed or any(origin(item) != item for item in allowed):
        raise ValueError("invalid journey")
    with sync_playwright() as playwright, playwright.chromium.launch(
        headless=True, args=["--disable-background-networking"]
    ) as browser:
        context = browser.new_context(service_workers="block", accept_downloads=False)
        context.set_default_timeout(3500)
        unauthorized = []

        def guard(route):
            if origin(route.request.url) in allowed:
                response = route.fetch(max_redirects=0, timeout=3500)
                if 300 <= response.status < 400:
                    unauthorized.append(True)
                    route.abort("blockedbyclient")
                else:
                    route.fulfill(response=response)
            else:
                unauthorized.append(True)
                route.abort("blockedbyclient")

        def record_request(request):
            if origin(request.url) not in allowed:
                unauthorized.append(True)

        context.route("**/*", guard)
        context.on("request", record_request)
        context.route_web_socket("**/*", lambda ws: ws.close())
        page = context.new_page()
        page.goto(config["page"], wait_until="load")
        if config.get("consent"):
            page.locator(config["consent"]).click()
        text = page.locator(config.get("content", "main")).inner_text()
        if unauthorized or origin(page.url) not in allowed:
            raise ValueError("journey left its allowed origins")
        return {"title": page.title(), "text": text[:32768]}
