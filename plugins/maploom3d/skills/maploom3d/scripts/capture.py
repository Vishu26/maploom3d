"""Capture repeatable walking views using Playwright and Chromium."""
import argparse
import json
import math
from pathlib import Path
import sys
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit


def url_for_station(url, station):
    parts = urlsplit(url)
    query = dict(parse_qsl(parts.query))
    if station.get("view") is not None:
        view = station["view"]
        if len(view) != 4 or not all(isinstance(v, (float, int)) and math.isfinite(v) for v in view):
            raise ValueError("A view needs four finite numbers: east, south, bearing and tilt.")
        query["view"] = ",".join(map(str, view))
    if station.get("time"):
        query["time"] = station["time"]
    return urlunsplit(parts._replace(query=urlencode(query)))


def capture(args):
    from playwright.sync_api import sync_playwright
    stations = json.loads(args.stations.read_text()) if args.stations else [{"name": "Starting approach"}]
    if not isinstance(stations, list) or not stations:
        raise ValueError("Supply at least one station.")
    args.out.mkdir(parents=True, exist_ok=False)
    reports = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=args.chrome, args=["--enable-unsafe-swiftshader"])
        context = browser.new_context(viewport={"width": args.width, "height": args.height}, device_scale_factor=args.dpr)
        try:
            for index, station in enumerate(stations):
                errors = []
                url = url_for_station(args.url, station)
                page = context.new_page()
                page.on("pageerror", lambda e: errors.append(str(e)))
                page.on("console", lambda m: errors.append(m.text) if m.type == "error" and "favicon" not in m.location.get("url", "") else None)
                page.on("response", lambda r: errors.append(f"HTTP {r.status} {r.url}") if r.status >= 400 and not r.url.endswith("/favicon.ico") else None)
                report = {"name": station["name"], "url": url, "errors": errors}
                reports.append(report)
                try:
                    page.goto(url, wait_until="domcontentloaded", timeout=90000)
                    page.locator("#play:not(:disabled)").click(timeout=90000)
                    page.wait_for_selector("body.playing #viewport canvas")
                    if station.get("firstPerson"):
                        page.keyboard.press("t")
                    page.evaluate("() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))")
                    report["render"] = page.locator("#viewport").evaluate("""v => {
                        const c=v.querySelector('canvas');
                        return {buffer:[c.width,c.height],css:[c.clientWidth,c.clientHeight],
                                dpr:devicePixelRatio,view:JSON.parse(v.dataset.view||'null')};
                    }""")
                    requested, actual = station.get("view"), report["render"]["view"]
                    if requested and (actual is None or any(abs(a-b) > .05 for a,b in zip(actual, requested))):
                        errors.append("The requested station was not reached. Check walkable ground and viewer version.")
                    report["image"] = f"{index + 1:02}.png"
                    page.screenshot(path=args.out / report["image"], timeout=90000)
                except Exception as exc:
                    errors.append(str(exc))
                finally:
                    page.close()
        finally:
            browser.close()
            (args.out / "checks.json").write_text(json.dumps(reports, indent=2) + "\n")
    return all(not r["errors"] for r in reports)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__, epilog='Stations example: [{"name":"West approach","view":[12,-8,270,5],"time":"2026-06-01T11:00:00Z","firstPerson":false}]. Coordinates are east and south in metres; bearing and tilt are degrees. Omit view to use the normal spawn.')
    p.add_argument("--url", required=True, help="HTTP(S) URL of the playable scene")
    p.add_argument("--out", required=True, type=Path, help="New directory for full-resolution PNGs and checks.json")
    p.add_argument("--stations", type=Path)
    p.add_argument("--chrome", help="Optional path to an installed Chrome/Chromium executable")
    p.add_argument("--width", type=int, default=1600)
    p.add_argument("--height", type=int, default=900)
    p.add_argument("--dpr", type=float, default=1)
    try:
        sys.exit(0 if capture(p.parse_args()) else 1)
    except ImportError:
        sys.exit("Install the Python playwright package and run python -m playwright install chromium, or supply --chrome for an installed browser.")
    except (ValueError, OSError) as exc:
        sys.exit(str(exc))
