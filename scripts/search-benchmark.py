"""Compare local library search strategies in a temporary Chrome profile."""

import argparse
import hashlib
import importlib.util
import json
import math
from pathlib import Path
import socket
import statistics
import subprocess
import sys
import tempfile
from urllib.request import ProxyHandler, build_opener

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("browser_smoke", ROOT / "scripts/browser-smoke.py")
SMOKE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(SMOKE)

PREPARE = r"""
(async () => {
    const {openNotebookLibrary} = await import('/src/notebook-library.js');
    const library = await openNotebookLibrary(() => {});
    if (!library.available || (await library.list()).length !== 1) {
        throw new Error('Expected a fresh, disposable database');
    }
    const paragraph = 'Revision notes: अध्याय में समय और प्रकाश की चर्चा है। ' +
        'Résumé. Confirm headings, terms and citations before class.\n';
    const shared = paragraph.repeat(Math.ceil(100000 / paragraph.length));
    const key = 'vanix.note.v1';
    const total = 100;
    for (let i = 0; i < total; i++) {
        const suffix = i % 25 === 0 ? 'archival beacon' : 'end of section';
        await library.create({
            title: 'Study page ' + (i + 1), notebook: 'Course notes',
            data: {[key]: shared.slice(0, 100000 - suffix.length) + suffix},
        });
    }
    const cached = await library.list();
    if (cached.length !== total + 1 || cached.slice(1).some(page => page.data[key].length !== 100000)) {
        throw new Error('Seed count or body size differs from the benchmark contract');
    }
    function eager(pages, query) {
        const needle = query.toLocaleLowerCase();
        return pages.filter(page => [page.title, page.notebook, page.data?.[key]].some(
            value => typeof value === 'string' && value.toLocaleLowerCase().includes(needle)
        )).slice(0, 50).map(page => page.id);
    }
    const paths = {
        eagerLoad: async query => eager(await library.list(), query),
        eagerCached: query => eager(cached, query),
        staged: async query => (await library.searchPages(query, {max: 50})).map(page => page.id),
    };
    window.runSearchSample = async (path, query) => {
        const start = performance.now();
        const ids = await paths[path](query);
        return {ids, ms: performance.now() - start};
    };
    return {pages: total, units: cached.slice(1).reduce((n, page) => n + page.data[key].length, 0),
        userAgent: navigator.userAgent};
})()
"""

SCENARIOS = {
    "common-mixed-script": ("अध्याय", 50),
    "sparse-tail": ("archival beacon", 4),
    "absent": ("unmatched comet", 0),
}
MODES = ("eagerLoad", "eagerCached", "staged")


def sample(client, mode, query):
    return client.evaluate(f"window.runSearchSample({json.dumps(mode)}, {json.dumps(query)})")


def run_cases(client, rounds):
    fixture = client.evaluate(PREPARE)
    cases = {}
    for name, (query, expected_hits) in SCENARIOS.items():
        reference = None
        first = {}
        warm = {mode: [] for mode in MODES}
        for round_index in range(rounds + 1):
            # Rotate order so no implementation always runs immediately after another.
            shift = round_index % len(MODES)
            for mode in MODES[shift:] + MODES[:shift]:
                result = sample(client, mode, query)
                if len(result["ids"]) != expected_hits or len(set(result["ids"])) != expected_hits:
                    raise AssertionError(f"{name} / {mode}: expected {expected_hits} unique results")
                if reference is None:
                    reference = result["ids"]
                if reference != result["ids"]:
                    raise AssertionError(f"{name} / {mode}: mismatched result IDs or order")
                if round_index == 0:
                    first[mode] = round(result["ms"], 2)
                else:
                    warm[mode].append(result["ms"])
        cases[name] = {
            "hits": expected_hits, "first_sample_ms": first,
            "warm": {mode: {
                "median_ms": round(statistics.median(values), 2),
                "p95_ms": round(sorted(values)[math.ceil(0.95 * len(values)) - 1], 2),
                "samples_ms": [round(value, 2) for value in values],
            } for mode, values in warm.items()},
        }
    return {
        "fixture": fixture,
        "warm_rounds": rounds,
        "revision_sha256": {
            name: hashlib.sha256((ROOT / name).read_bytes()).hexdigest()
            for name in ("src/notebook-library.js", "src/search-index.js", "src/section-storage.js")
        },
        "cases": cases,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--chrome", required=True, type=Path)
    parser.add_argument("--rounds", default=9, type=int, choices=range(3, 21), metavar="3–20")
    args = parser.parse_args()
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    origin = f"http://127.0.0.1:{port}"
    opener = build_opener(ProxyHandler({}))
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    quiet = {"stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL, "creationflags": flags}
    with tempfile.TemporaryDirectory(prefix="vanix-search-benchmark-", ignore_cleanup_errors=True) as directory:
        profile = Path(directory) / "profile"
        server = subprocess.Popen([sys.executable, str(ROOT / "serve.py"), "--port", str(port)],
                                  cwd=ROOT, **quiet)
        chrome = None
        client = None
        try:
            with SMOKE.wait_for(lambda: opener.open(origin, timeout=1)) as response:
                if not response.headers.get("Content-Security-Policy"):
                    raise RuntimeError("Expected the local Vanix server")
            chrome = subprocess.Popen([
                str(args.chrome.resolve(strict=True)), "--headless=new", "--remote-debugging-port=0",
                "--remote-debugging-address=127.0.0.1", "--user-data-dir=" + str(profile),
                "--no-first-run", "--disable-sync", "--disable-background-networking",
                "--proxy-server=http://127.0.0.1:9", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
                "about:blank",
            ], **quiet)
            active = profile / "DevToolsActivePort"
            devport = int(SMOKE.wait_for(lambda: active.read_text().splitlines()[0]))
            tabs = SMOKE.wait_for(lambda: json.load(opener.open(f"http://127.0.0.1:{devport}/json/list", timeout=1)))
            page = next(tab for tab in tabs if tab.get("type") == "page")
            client = SMOKE.CDP(page["webSocketDebuggerUrl"])
            client.ws.settimeout(35)
            client.call("Page.enable")
            client.call("Runtime.enable")
            client.call("Network.enable")
            client.call("Network.setBlockedURLs", {"urls": ["https://*"]})
            client.call("Page.navigate", {"url": origin})
            SMOKE.wait_for(lambda: client.evaluate(f"location.origin === {json.dumps(origin)} && document.readyState === 'complete'"))
            report = run_cases(client, args.rounds)
            outside = [event for event in client.events if event.get("method") == "Network.requestWillBeSent"
                       and event["params"]["request"]["url"].startswith(("http://", "https://"))
                       and not event["params"]["request"]["url"].startswith(origin + "/")]
            if outside:
                raise AssertionError("The benchmark attempted a non-loopback page request")
            print(json.dumps(report, indent=2))
        finally:
            if client:
                try:
                    client.call("Browser.close")
                except (OSError, RuntimeError):
                    pass
                finally:
                    client.ws.close()
            if chrome:
                stop(chrome)
            stop(server)


def stop(process):
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait(timeout=5)


if __name__ == "__main__":
    main()
