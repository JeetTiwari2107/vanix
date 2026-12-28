
"""Serve only Vanix's public assets on a loopback address."""
import argparse
import re
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent
HEADERS = dict(re.findall(r'^\s*add_header ([\w-]+) "([^"]+)" always;',
                          (ROOT / "nginx.conf").read_text(encoding="utf-8"), re.MULTILINE))
PUBLIC = {"/", "/index.html", "/styles.css", "/vanix-mark.svg", "/sw.js", "/manifest.webmanifest"}
PUBLIC.update("/src/" + name + ".js" for name in (
    "start", "app", "analysis", "render-results", "audio-capture", "recorder",
    "asr-client", "asr-worker", "transcription-windows", "transcript-quality", "whisper-language", "pcm-input", "pcm-worklet", "live-session", "capture-draft", "text-import", "language-tools", "audio-file-recording", "dictation-output", "page-ink", "notebook-editor", "sticky-notes", "notebook-library", "notebook-backup", "search-index", "section-storage",
))


class AppHandler(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".webmanifest": "application/manifest+json"}

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def send_head(self):
        port = self.server.server_port
        if self.headers.get("Host") not in {f"127.0.0.1:{port}", f"localhost:{port}"}:
            self.send_error(403)
            return None
        if urlsplit(self.path).path not in PUBLIC:
            self.send_error(404)
            return None
        return super().send_head()

    def end_headers(self):
        for name, value in HEADERS.items():
            self.send_header(name, value)
        super().end_headers()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8080)
    args = parser.parse_args()
    with ThreadingHTTPServer(("127.0.0.1", args.port), AppHandler) as server:
        print(f"Vanix is open at http://127.0.0.1:{server.server_port}/", flush=True)
        server.serve_forever()
