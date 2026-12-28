
"""Run Vanix's dependency-free checks and optional isolated browser test."""
import argparse
import gzip
import json
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--chromium", help="Path to Chromium, Chrome, or Edge to also run browser tests")
    parser.add_argument("--url", help="Existing localhost origin for the optional browser test")
    args = parser.parse_args()
    if args.url and not args.chromium:
        parser.error("--url requires --chromium")

    steps = [("unit", ["node", "--test", "tests/*.test.mjs"])]
    if args.chromium:
        command = [sys.executable, "scripts/browser-smoke.py", "--chrome", args.chromium]
        if args.url:
            command.extend(["--url", args.url])
        steps.append(("browser", command))

    outcomes = {}
    for name, command in steps:
        try:
            outcomes[name] = "PASS" if subprocess.run(command, cwd=ROOT).returncode == 0 else "FAIL"
        except FileNotFoundError:
            outcomes[name] = "BLOCKED"

    shell = ["index.html", "styles.css", "vanix-mark.svg", "sw.js", "src/start.js", "src/app.js",
             "src/recorder.js", "src/audio-capture.js", "src/asr-client.js", "src/analysis.js", "src/render-results.js", "src/pcm-input.js", "src/live-session.js", "src/capture-draft.js", "src/text-import.js", "src/language-tools.js", "src/audio-file-recording.js", "src/dictation-output.js", "src/page-ink.js", "src/notebook-editor.js", "src/sticky-notes.js", "src/notebook-library.js", "manifest.webmanifest"]
    shell.extend(["src/search-index.js", "src/section-storage.js", "src/notebook-backup.js"])
    gzip_bytes = sum(len(gzip.compress((ROOT / asset).read_bytes(), mtime=0)) for asset in shell)
    outcomes["initial_shell_budget"] = "PASS" if gzip_bytes <= 150 * 1024 else "FAIL"
    print(json.dumps({"checks": outcomes, "initial_shell_gzip_bytes": gzip_bytes, "model_downloads_included": False}))
    return int(any(status != "PASS" for status in outcomes.values()))


if __name__ == "__main__":
    raise SystemExit(main())
