"""Optional disposable-browser smoke test. Requires Chromium and websocket-client.

Runs only against a new local Chromium profile and a loopback Vanix server.
No microphone, speech model, external service or real note is used.
"""
import argparse
import base64
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from urllib.parse import urlsplit
from websocket import create_connection

ROOT = Path(__file__).resolve().parents[1]


def wait_for(check, timeout=12):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            result = check()
            if result:
                return result
        except (OSError, urllib.error.URLError, ValueError):
            pass
        time.sleep(.1)
    raise AssertionError("Timed out waiting for expected state.")


class CDP:
    def __init__(self, socket_url):
        self.ws = create_connection(socket_url, timeout=12, suppress_origin=True)
        self.seq = 0
        self.events = []

    def call(self, method, params=None):
        self.seq += 1
        self.ws.send(json.dumps({"id": self.seq, "method": method, "params": params or {}}))
        while True:
            message = json.loads(self.ws.recv())
            if message.get("id") == self.seq:
                if "error" in message:
                    raise RuntimeError(message["error"])
                return message.get("result", {})
            self.events.append(message)

    def evaluate(self, code):
        result = self.call("Runtime.evaluate", {"expression": code, "returnByValue": True, "awaitPromise": True})
        if "exceptionDetails" in result:
            raise RuntimeError(result["exceptionDetails"])
        return result.get("result", {}).get("value")

    def next_event(self, method):
        while True:
            for index, event in enumerate(self.events):
                if event.get("method") == method:
                    return self.events.pop(index)
            self.events.append(json.loads(self.ws.recv()))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--chrome", required=True, help="Path to a Chrome/Chromium executable")
    parser.add_argument("--screenshots", type=Path, help="Optional output folder for fictional demo screenshots")
    parser.add_argument("--url", help="Existing loopback Vanix origin, for example http://127.0.0.1:8080")
    args = parser.parse_args()
    if args.url:
        origin = urlsplit(args.url)
        if (origin.scheme != "http" or origin.hostname != "127.0.0.1" or not origin.port
                or origin.username or origin.password or origin.path not in ("", "/")
                or origin.query or origin.fragment):
            parser.error("--url requires a loopback HTTP origin with an explicit port")
        url = f"http://127.0.0.1:{origin.port}/"
    else:
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        url = f"http://127.0.0.1:{port}/"
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    with tempfile.TemporaryDirectory(prefix="vanix-smoke-", ignore_cleanup_errors=True) as directory:
        temp = Path(directory)
        server = None
        if not args.url:
            server = subprocess.Popen(
                [sys.executable, str(ROOT / "serve.py"), "--port", str(port)], cwd=ROOT,
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=flags,
            )
        chrome = None
        client = None
        try:
            response = wait_for(lambda: urllib.request.urlopen(url, timeout=1))
            assert response.headers["Content-Security-Policy"]
            assert response.headers["Permissions-Policy"] == "microphone=(self), camera=(), geolocation=()"
            response.close()
            try:
                urllib.request.urlopen(urllib.request.Request(url, headers={"Host": "outside.example"}), timeout=2).close()
            except urllib.error.HTTPError as error:
                assert error.code == 403
            else:
                raise AssertionError("A foreign Host header was accepted.")
            for route in (".git/config", ".env", "README.md", "src/config.js", "training/README.md", "src/%2e%2e/.git/config"):
                try:
                    urllib.request.urlopen(url + route, timeout=2).close()
                except urllib.error.HTTPError as error:
                    assert error.code == 404, (route, error.code)
                else:
                    raise AssertionError("Non-public route served: " + route)
            chrome = subprocess.Popen([args.chrome, "--headless=new", "--remote-debugging-port=0",
                                 "--remote-debugging-address=127.0.0.1", "--user-data-dir=" + str(temp / "profile"),
                                 "--no-first-run", "--disable-sync", "--disable-background-networking", "about:blank"],
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=flags)
            active = temp / "profile" / "DevToolsActivePort"
            devport = int(wait_for(lambda: active.read_text().splitlines()[0]))
            tabs = wait_for(lambda: json.load(urllib.request.urlopen(f"http://127.0.0.1:{devport}/json/list", timeout=1)))
            page = next(tab for tab in tabs if tab.get("type") == "page")
            client = CDP(page["webSocketDebuggerUrl"])
            client.call("Page.enable")
            client.call("Runtime.enable")
            client.call("Network.enable")
            client.call("Page.addScriptToEvaluateOnNewDocument", {"source": """
                window.Translator = {
                    async availability() { return 'available'; },
                    async create({ sourceLanguage, targetLanguage }) {
                        return { async translate(text) {
                            if (sourceLanguage !== 'en' || targetLanguage !== 'hi' || text !== 'Chapter review') {
                                throw new Error('Unexpected test selection or language');
                            }
                            return 'अध्याय की समीक्षा';
                        }, destroy() {} };
                    },
                };
                Object.defineProperty(window, 'speechSynthesis', {value:{
                    getVoices() {return [{lang:'hi-IN', localService:true}];},
                    speak(utterance) {window.readAloudEvidence={text:utterance.text,lang:utterance.lang};},
                    cancel() {},
                }});
                window.SpeechSynthesisUtterance = class { constructor(text) {this.text=text;} };
                const NativeWorker = window.Worker;
                window.Worker = class extends EventTarget {
                    constructor(url, options) {
                        super();
                        if (!String(url).endsWith('/asr-worker.js')) return new NativeWorker(url, options);
                    }
                    postMessage({id, type}) {
                        if (type !== 'prepare') throw new Error('This test does not run speech inference');
                        queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', {data:{type:'ready', id}})));
                    }
                    terminate() {}
                };
            """})
            client.call("Page.navigate", {"url": url})
            try:
                wait_for(lambda: client.evaluate("document.title.includes('Vanix') && document.querySelector('#record')?.disabled === false"), timeout=25)
            except AssertionError as error:
                details = client.evaluate("({url:location.href,title:document.title,status:document.querySelector('#record-status')?.textContent})")
                raise AssertionError(f"Vanix did not initialize: {details}") from error
            assert client.evaluate("document.querySelector('#dictation-output').value") == "en"
            client.evaluate("""const source = document.querySelector('#speech-language');
                source.value='hi-enhanced'; source.dispatchEvent(new Event('change'));""")
            assert client.evaluate("document.querySelector('#speech-setting-summary').textContent") == "Hindi+"
            assert "output English" in client.evaluate("document.querySelector('#speech-setting-summary').getAttribute('aria-label')")
            client.evaluate("""source.value=''; source.dispatchEvent(new Event('change'));""")
            client.evaluate("document.querySelector('#transcript').focus()")
            client.call("Input.insertText", {"text": "First lesson"})
            enter = {"code": "Enter", "key": "Enter", "windowsVirtualKeyCode": 13}
            client.call("Input.dispatchKeyEvent", {"type": "keyDown", "text": "\r", **enter})
            client.call("Input.dispatchKeyEvent", {"type": "keyUp", **enter})
            client.call("Input.insertText", {"text": "दूसरी पंक्ति"})
            first_note = "First lesson\nदूसरी पंक्ति"
            try:
                wait_for(lambda: client.evaluate("localStorage.getItem('vanix.note.v1')") == first_note)
            except AssertionError as error:
                evidence = client.evaluate("({html:document.querySelector('#transcript').innerHTML, saved:localStorage.getItem('vanix.note.v1')})")
                raise AssertionError(f"Multiline keyboard save differed: {evidence}") from error
            client.evaluate("""(() => {
                const note = document.querySelector('#transcript');
                const clip = new DataTransfer();
                clip.setData('text/plain', '<em>plain text</em>');
                clip.setData('text/html', '<em>should never be inserted</em>');
                note.dispatchEvent(new ClipboardEvent('paste', { clipboardData:clip, cancelable:true }));
            })()""")
            assert client.evaluate("document.querySelector('#transcript').textContent.includes('<em>plain text</em>') && !document.querySelector('#transcript em')")
            client.evaluate("document.querySelector('#transcript').textContent = ''; document.querySelector('#transcript').dispatchEvent(new Event('input'))")
            client.evaluate("document.querySelector('.note-menu summary').click(); document.querySelector('#sample').click()")
            assert wait_for(lambda: client.evaluate("document.querySelector('#transcript').textContent.includes('Community workshop planning')"))
            # Native file input opens the picker from a real click and handles an invalid clip.
            invalid = temp / "bad.wav"
            invalid.write_bytes(b"not a WAV file")
            client.call("Page.setInterceptFileChooserDialog", {"enabled": True})
            client.evaluate("document.querySelector('#note-menu').open = true")
            pos = client.evaluate("""(() => {
                const input = document.querySelector('#audio-file');
                input.scrollIntoView({block: 'center'});
                const rect = input.getBoundingClientRect();
                const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
                return {x, y, target: document.elementFromPoint(x, y)?.id};
            })()""")
            assert pos.pop("target") == "audio-file", "The native picker is covered or outside the viewport."
            for kind in ("mousePressed", "mouseReleased"):
                client.call("Input.dispatchMouseEvent", {"type": kind, **pos, "button": "left", "clickCount": 1})
            chooser = client.next_event("Page.fileChooserOpened")
            client.call("DOM.setFileInputFiles", {"files": [str(invalid)], "backendNodeId": chooser["params"]["backendNodeId"]})
            assert wait_for(lambda: client.evaluate("document.querySelector('#record-status').hasAttribute('data-error')"))
            assert client.evaluate("!document.querySelector('#record').disabled")
            client.call("Page.setInterceptFileChooserDialog", {"enabled": False})
            client.evaluate("document.querySelector('#note-menu').open = false")
            client.evaluate("setTimeout(() => document.querySelector('#record').click(), 0)")
            setup = client.next_event("Page.javascriptDialogOpening")
            assert "Prepare local dictation" in setup["params"]["message"]
            client.call("Page.handleJavaScriptDialog", {"accept": True})
            assert wait_for(lambda: client.evaluate("document.querySelector('#record-status').textContent.includes('Speech is ready')"))
            # Record now takes the real browser permission path with an isolated stubbed pack.
            client.call("Browser.setPermission", {
                "origin": url.rstrip("/"), "permission": {"name": "microphone"}, "setting": "denied",
            })
            client.call("Runtime.evaluate", {
                "expression": "document.querySelector('#record').click()", "userGesture": True,
            })
            assert wait_for(lambda: client.evaluate("document.querySelector('#record-status').textContent.includes('Microphone access is blocked')"))
            assert client.evaluate("!document.querySelector('#record').disabled")
            client.evaluate("document.querySelector('.insights').open = true;")
            client.evaluate("""for (const [id, value] of [['paper-pattern','grid'], ['paper-spacing','wide'],
                ['paper-color','sage'], ['text-color','blue']]) {
                const field = document.getElementById(id);
                field.value = value; field.dispatchEvent(new Event('change'));
            }""")
            assert client.evaluate("document.querySelector('#notebook-paper').dataset.pattern === 'grid'")
            assert client.evaluate("getComputedStyle(document.querySelector('#notebook-paper')).backgroundImage.includes('linear-gradient')")
            source = temp / "study-note.txt"
            source.write_text("Chapter review", encoding="utf-8")
            node = client.call("DOM.getDocument")["root"]["nodeId"]
            text_file = client.call("DOM.querySelector", {"nodeId": node, "selector": "#text-file"})["nodeId"]
            client.call("DOM.setFileInputFiles", {"files": [str(source)], "nodeId": text_file})
            assert wait_for(lambda: client.evaluate("document.querySelector('#transcript').textContent.includes('Chapter review')"))
            client.evaluate("""(() => {
                const note = document.querySelector('#transcript');
                note.focus();
                const last = note.lastChild;
                const start = last.textContent.indexOf('Chapter review');
                document.getSelection().setBaseAndExtent(last, start, last, start + 'Chapter review'.length);
            })()""")
            assert wait_for(lambda: client.evaluate("!document.querySelector('#selection-panel').hidden"))
            assert client.evaluate("document.querySelector('#translate-label').textContent === 'Translate to Hindi'")
            client.evaluate("document.querySelector('#translate-note').click()")
            assert wait_for(lambda: client.evaluate("document.querySelector('#translation-text').value.includes('समीक्षा')"))
            client.evaluate("document.querySelector('#listen-translation').click()")
            assert client.evaluate("window.readAloudEvidence?.lang") == "hi-IN"
            assert "समीक्षा" in client.evaluate("window.readAloudEvidence.text")
            client.evaluate("document.querySelector('#stop-reading').click()")
            client.evaluate("document.querySelector('#apply-translation').click()")
            assert client.evaluate("document.querySelector('#transcript').textContent.includes('अध्याय की समीक्षा')")
            client.evaluate("""(() => {
                const note = document.querySelector('#transcript');
                note.focus();
                const first = note.firstChild;
                document.getSelection().setBaseAndExtent(first, 0, first, 'Project:'.length);
                document.querySelector('#bold-note').click();
            })()""")
            assert client.evaluate("document.querySelector('#transcript b, #transcript strong')?.textContent === 'Project:'")
            client.evaluate("""(() => {
                for (const kind of ['italic','underline','highlight'])
                    document.querySelector('[data-text-mark=' + kind + ']').click();
            })()""")
            for tag in ("em", "u", "mark"):
                assert client.evaluate(f"document.querySelector('#transcript {tag}')?.textContent === 'Project:'"), tag
            client.evaluate("""document.querySelector('#transcript').dispatchEvent(
                new KeyboardEvent('keydown', {key:'z',ctrlKey:true,cancelable:true,bubbles:true}));""")
            assert client.evaluate("!document.querySelector('#transcript mark')")
            client.evaluate("""document.querySelector('#transcript').dispatchEvent(
                new KeyboardEvent('keydown', {key:'z',ctrlKey:true,shiftKey:true,cancelable:true,bubbles:true}));""")
            assert client.evaluate("document.querySelector('#transcript mark')?.textContent === 'Project:'")
            client.evaluate("""document.querySelector('#page-font').value = 'serif';
                document.querySelector('#page-font').dispatchEvent(new Event('change'));
                document.getSelection().collapseToEnd();
                document.querySelector('#transcript').blur();
                document.querySelector('#insert-page-map').click();
                const title = document.querySelector('#page-map-title');
                title.value = 'Chapter map'; title.dispatchEvent(new Event('input', {bubbles:true}));""")
            assert client.evaluate("document.querySelector('#transcript').dataset.font") == "serif"
            assert client.evaluate("document.querySelectorAll('#page-map-branches textarea').length") > 1
            client.evaluate("document.querySelector('#draw-toggle').click(); document.querySelectorAll('.swatch')[1].click()")
            base = client.evaluate("""(async () => {
                const canvas = document.querySelector('#page-ink');
                canvas.scrollIntoView({block:'center'});
                await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                const box = canvas.getBoundingClientRect();
                const toolbar = document.querySelector('.app-chrome').getBoundingClientRect();
                return {x:box.left + 35, y:Math.max(box.top + 22, toolbar.bottom + 30)};
            })()""")
            hit = client.evaluate(f"document.elementFromPoint({base['x']}, {base['y']})?.closest('#page-ink')?.id")
            assert hit == "page-ink", f"Drawing surface not reachable at {base}, hit {hit}"
            assert client.evaluate("getComputedStyle(document.querySelector('#page-ink')).cursor.includes('%2378365b')")
            client.call("Input.dispatchMouseEvent", {"type":"mousePressed", **base, "button":"left", "buttons":1, "clickCount":1})
            assert client.evaluate("Boolean(document.querySelector('#page-ink path'))"), base
            next_point = {"x":base["x"] + 40, "y":base["y"] + 22}
            client.call("Input.dispatchMouseEvent", {"type":"mouseMoved", **next_point, "buttons":1})
            client.call("Input.dispatchMouseEvent", {"type":"mouseReleased", **next_point, "button":"left", "clickCount":1})
            assert wait_for(lambda: client.evaluate("JSON.parse(localStorage.getItem('vanix.page-ink.v1'))?.[0]?.color") == "#78365b"), client.evaluate("""({
                ink:JSON.parse(localStorage.getItem('vanix.page-ink.v1')),
                status:document.querySelector('#note-status').textContent,
                paths:document.querySelectorAll('#page-ink path').length,
                drawing:document.querySelector('.paper').hasAttribute('data-drawing'),
                hit:document.elementFromPoint(""" + str(next_point['x']) + "," + str(next_point['y']) + """)?.tagName
            })""")
            client.evaluate("document.querySelector('[data-ink-tool=erase]').click()")
            assert client.evaluate("getComputedStyle(document.querySelector('#page-ink')).cursor.includes('%23f3c6ba')")
            erase_at = client.evaluate("""(() => {
                const path = document.querySelector('#page-ink path');
                const point = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(path.getScreenCTM());
                return {x:Math.round(point.x), y:Math.round(point.y)};
            })()""")
            assert client.evaluate(f"document.elementFromPoint({erase_at['x']}, {erase_at['y']})?.closest('#page-ink')?.id") == "page-ink"
            client.call("Input.dispatchMouseEvent", {"type":"mousePressed", **erase_at, "button":"left", "buttons":1, "clickCount":1})
            client.call("Input.dispatchMouseEvent", {"type":"mouseReleased", **erase_at, "button":"left", "clickCount":1})
            assert client.evaluate("JSON.parse(localStorage.getItem('vanix.page-ink.v1')).length") == 0
            client.evaluate("document.querySelector('#ink-undo').click()")
            assert client.evaluate("JSON.parse(localStorage.getItem('vanix.page-ink.v1')).length") == 1
            client.evaluate("document.querySelector('#ink-undo').click()")
            assert client.evaluate("JSON.parse(localStorage.getItem('vanix.page-ink.v1')).length") == 0
            client.evaluate("document.querySelector('#ink-redo').click()")
            assert client.evaluate("JSON.parse(localStorage.getItem('vanix.page-ink.v1')).length") == 1
            client.evaluate("document.querySelector('#ink-redo').click()")
            assert client.evaluate("JSON.parse(localStorage.getItem('vanix.page-ink.v1')).length") == 0
            client.evaluate("document.querySelector('#ink-undo').click()")
            client.evaluate("document.querySelector('#ink-pan').click()")
            assert client.evaluate("getComputedStyle(document.querySelector('#page-ink')).pointerEvents === 'none'")
            client.evaluate("document.querySelector('#ink-pan').click()")
            assert client.evaluate("getComputedStyle(document.querySelector('#page-ink')).pointerEvents === 'auto'")
            client.evaluate("document.querySelector('#draw-toggle').click()")
            assert wait_for(lambda: client.evaluate("localStorage.getItem('vanix.note.v1')?.includes('अध्याय की समीक्षा')"))
            # Visible app route, all four analysis modes.
            expected = {"extract":"Meera Shah", "mindmap":"Equipment", "chart":"42", "diagram":"reserve the training room"}
            for mode, text in expected.items():
                client.evaluate(f"document.querySelector('input[value={mode}]').click(); document.querySelector('#example-prompt').click(); document.querySelector('#analyze').click()")
                assert wait_for(lambda: client.evaluate("document.querySelector('#analysis-result').innerText.includes(" + json.dumps(text) + ")")), mode
                assert client.evaluate("document.querySelectorAll('.evidence').length") > 0
                assert not client.evaluate("document.querySelector('#download-analysis').hidden")
            assert client.evaluate("document.querySelector('table.data-table') === null")
            client.evaluate("document.querySelector('input[value=extract]').click(); document.querySelector('#example-prompt').click()")
            assert client.evaluate("document.querySelector('table.data-table caption').textContent.includes('Names')")
            assert client.evaluate("!document.querySelector('#download-csv').hidden")
            client.evaluate("document.querySelector('.evidence summary').click(); document.querySelector('.evidence button').click()")
            assert client.evaluate("document.getSelection().toString().length > 0")
            highlights_before = client.evaluate("document.querySelectorAll('#transcript mark').length")
            client.evaluate("document.querySelector('[data-text-mark=highlight]').click()")
            assert client.evaluate("!document.querySelector('#page-results').hidden")
            assert client.evaluate("document.querySelectorAll('#transcript mark').length") > highlights_before
            client.evaluate("document.getSelection().collapseToEnd(); document.querySelector('#insert-page-graph').click()")
            assert client.evaluate("!document.querySelector('#page-results').hidden && Boolean(document.querySelector('#page-results .chart-row'))")
            client.evaluate("""document.querySelector('#add-sticky-note').click();
                const field = document.querySelector('.sticky-sheet');
                field.value = 'Review definitions'; field.dispatchEvent(new Event('input'));
                document.querySelector('#add-sticky-note').click();
                const card = document.querySelector('.sticky-note');
                card.querySelector('[data-color=rose]').click();
                for (const [name,value] of [['tilt','27'],['width','280'],['height','190']]) {
                    const input = card.querySelector('input[name=' + name + ']');
                    input.value = value; input.dispatchEvent(new Event('input'));
                }
                card.querySelector('.sticky-move').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight'}));""")
            sticky = client.evaluate("JSON.parse(localStorage.getItem('vanix.sticky-notes.v1'))[1]")
            assert sticky == {"text":"Review definitions","color":"rose","width":280,"height":190,"tilt":27}, sticky
            # Local save survives reload; clear confirmation can be declined and then accepted.
            client.evaluate("document.querySelector('.note-menu summary').click(); document.querySelector('#save-note').click()")
            client.call("Page.reload")
            assert wait_for(lambda: client.evaluate("document.querySelector('#transcript')?.textContent.includes('Community workshop planning')"))
            assert client.evaluate("document.querySelector('#page-map-title').value") == "Chapter map"
            assert client.evaluate("document.querySelectorAll('.sticky-sheet')[1].value") == "Review definitions"
            assert client.evaluate("document.querySelector('#notebook-paper').dataset.pattern") == "grid"
            assert client.evaluate("document.querySelector('#transcript strong')?.textContent") == "Project:"
            for tag in ("em", "u", "mark"):
                assert client.evaluate(f"document.querySelector('#transcript {tag}')?.textContent === 'Project:'"), tag
            # The old unversioned format stored bold ranges as pairs.
            client.evaluate("""localStorage.setItem('vanix.note-format.v1', JSON.stringify({
                text: localStorage.getItem('vanix.note.v1'),
                marks: [[0, 'Project:'.length]],
            }))""")
            client.evaluate("document.querySelector('#save-note').click()")
            assert "Another tab saved" in client.evaluate("document.querySelector('#note-status').textContent")
            assert client.evaluate("JSON.parse(localStorage.getItem('vanix.note-format.v1')).version === undefined")
            client.call("Page.reload")
            assert wait_for(lambda: client.evaluate("""document.querySelector('#transcript strong')?.textContent === 'Project:' &&
                !document.querySelector('#transcript :is(em,u,mark)')"""))
            client.evaluate("document.querySelector('#open-study').click()")
            for accept in (False, True):
                client.evaluate("setTimeout(() => document.querySelector('#clear-note').click(), 0); true")
                dialog = client.next_event("Page.javascriptDialogOpening")
                assert "saved copy" in dialog["params"]["message"]
                client.call("Page.handleJavaScriptDialog", {"accept": accept})
                wait_for(lambda: client.evaluate("Boolean(document.querySelector('#transcript').textContent) === " + str(not accept).lower()))
            assert client.evaluate("localStorage.getItem('vanix.note.v1') === null")
            assert client.evaluate("document.querySelector('#page-map').hidden")
            assert client.evaluate("document.querySelector('#sticky-board').hidden && localStorage.getItem('vanix.sticky-notes.v1') === null")
            # Test rendering of an untrusted note as inert text.
            client.evaluate("""const t = document.querySelector('#transcript'); t.textContent = 'Topic: <img src=x onerror=window.__voxTest=1>'; t.dispatchEvent(new Event('input')); document.querySelector('input[value=mindmap]').click(); document.querySelector('#example-prompt').click(); document.querySelector('#analyze').click();""")
            assert wait_for(lambda: client.evaluate("document.querySelector('#analysis-result').textContent.includes('<img')"))
            assert client.evaluate("!document.querySelector('#analysis-result img') && !window.__voxTest")
            # Clipboard permissions are scoped to the disposable loopback origin.
            client.call("Browser.grantPermissions", {
                "origin": url.rstrip("/"),
                "permissions": ["clipboardReadWrite", "clipboardSanitizedWrite"],
            })
            client.call("Runtime.evaluate", {
                "expression": "document.querySelector('#copy-note').click()",
                "userGesture": True,
            })
            assert wait_for(lambda: client.evaluate("document.querySelector('#note-status').textContent === 'Transcript copied.'"))
            assert client.evaluate("navigator.clipboard.readText()") == client.evaluate("document.querySelector('#transcript').textContent")
            # Verify the app's print stylesheet and a real PDF from Chromium.
            client.call("Emulation.setEmulatedMedia", {"media": "print"})
            assert client.evaluate("getComputedStyle(document.querySelector('#transcript')).display !== 'none'")
            assert client.evaluate("getComputedStyle(document.querySelector('#page-results')).display === 'none'")
            client.evaluate("document.body.dataset.printMode = 'analysis'")
            assert client.evaluate("getComputedStyle(document.querySelector('#transcript')).display === 'none'")
            assert client.evaluate("getComputedStyle(document.querySelector('#page-results')).display !== 'none'")
            pdf = base64.b64decode(client.call("Page.printToPDF", {"printBackground": True})["data"])
            assert pdf.startswith(b"%PDF-") and len(pdf) > 1000
            client.call("Emulation.setEmulatedMedia", {"media": "screen"})
            client.evaluate(r"""window.shortPrintNote = document.querySelector('#transcript').textContent;
                document.querySelector('#transcript').textContent =
                  Array.from({length:160}, (_, i) => 'Study note line ' + (i + 1)).join('\n');
                document.querySelector('#draw-toggle').click();
                document.querySelector('[data-ink-tool=pen]').click();
                const latePaper = document.querySelector('#notebook-paper').getBoundingClientRect();
                window.scrollTo(0, scrollY + latePaper.top + 4 * latePaper.width - 230);
                true""")
            late = client.evaluate("""(() => {
                const box = document.querySelector('#page-ink').getBoundingClientRect();
                return {x:Math.round(box.left + 45), y:Math.round(box.top + 4 * box.width)};
            })()""")
            assert client.evaluate(f"document.elementFromPoint({late['x']}, {late['y']})?.closest('#page-ink')?.id") == "page-ink"
            client.call("Input.dispatchMouseEvent", {"type":"mousePressed", **late, "button":"left", "buttons":1, "clickCount":1})
            client.call("Input.dispatchMouseEvent", {"type":"mouseReleased", **late, "button":"left", "clickCount":1})
            assert client.evaluate("JSON.parse(localStorage.getItem('vanix.page-ink.v1')).at(-1).points[0][1] > 3500")
            client.evaluate("document.querySelector('#draw-toggle').click(); document.body.dataset.printMode = 'note'; true")
            client.call("Emulation.setEmulatedMedia", {"media": "print"})
            assert client.evaluate("getComputedStyle(document.querySelector('#transcript')).display !== 'none'")
            assert client.evaluate("getComputedStyle(document.querySelector('#page-results')).display === 'none'")
            pdf = base64.b64decode(client.call("Page.printToPDF", {"printBackground": True})["data"])
            assert len(re.findall(rb"/Type\s*/Page\b", pdf)) >= 3, "Long notes must print across pages"
            client.evaluate("""document.querySelector('#ink-undo').click();
                document.querySelector('#transcript').textContent = shortPrintNote;
                delete document.body.dataset.printMode; window.scrollTo(0, 0); true""")
            client.call("Emulation.setEmulatedMedia", {"media": "screen"})
            # Export downloads are scoped to this disposable profile.
            downloads = temp / "downloads"
            downloads.mkdir()
            client.call("Page.setDownloadBehavior", {"behavior": "allow", "downloadPath": str(downloads)})
            client.evaluate("document.querySelector('#export-note').click(); document.querySelector('#download-analysis').click()")
            exported = wait_for(lambda: (downloads / "vanix-transcript.txt").is_file() and (downloads / "vanix-mindmap.json").is_file())
            assert "<img" in (downloads / "vanix-transcript.txt").read_text(encoding="utf-8")
            assert json.loads((downloads / "vanix-mindmap.json").read_text(encoding="utf-8"))["mode"] == "mindmap"
            # Reset fictional content before taking measurements or screenshots.
            client.evaluate("document.querySelector('#transcript').textContent=''; document.querySelector('#sample').click(); document.querySelector('input[value=extract]').click(); document.querySelector('#example-prompt').click(); document.querySelector('#analyze').click()")
            client.evaluate("document.querySelector('#download-csv').click(); document.querySelector('.table-export').click()")
            assert wait_for(lambda: (downloads / "vanix-tables.csv").is_file() and (downloads / "vanix-table.csv").is_file())
            assert '"Meera Shah"' in (downloads / "vanix-table.csv").read_text(encoding="utf-8-sig")
            for width, height in ((320, 780), (360, 740), (390, 844), (768, 1024), (844, 390), (1280, 800), (1440, 900)):
                mobile = (width, height) != (1440, 900)
                client.call("Emulation.setDeviceMetricsOverride", {
                    "width": width, "height": height, "deviceScaleFactor": 1, "mobile": mobile,
                })
                client.call("Emulation.setTouchEmulationEnabled", {"enabled": mobile})
                width_check = client.evaluate("({actual: document.documentElement.scrollWidth, viewport: document.documentElement.clientWidth})")
                assert width_check["actual"] <= width_check["viewport"] + 1, (width, width_check)
                if mobile:
                    assert client.evaluate("navigator.maxTouchPoints > 0")
                    assert client.evaluate("""(innerWidth <= 650
                        ? ['#mobile-write','#mobile-draw','#mobile-sticky','#mobile-study','#mobile-mic','#bold-note']
                        : ['#record','#draw-toggle','#bold-note']).every(selector => {
                        const rect = document.querySelector(selector).getBoundingClientRect();
                        return rect.height >= 44 && rect.width >= 44 &&
                            rect.left >= 0 && rect.right <= document.documentElement.clientWidth;
                    })"""), width
                if width == 390:
                    assert client.evaluate("document.querySelector('#mobile-mic').getAttribute('aria-label').startsWith('Mic')")
                    tap = client.evaluate("""(() => {
                        const box = document.querySelector('#mobile-draw').getBoundingClientRect();
                        return {x:Math.round(box.x+box.width/2),y:Math.round(box.y+box.height/2)};
                    })()""")
                    client.call("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints":[tap]})
                    client.call("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints":[]})
                    assert wait_for(lambda: client.evaluate("document.querySelector('#notebook-paper').hasAttribute('data-drawing')"))
                    client.evaluate("document.querySelector('#mobile-write').click()")
                    assert client.evaluate("!document.querySelector('#notebook-paper').hasAttribute('data-drawing')")
                    client.evaluate("document.activeElement.blur()")
                if args.screenshots and width in (390, 1440):
                    client.evaluate("window.scrollTo(0, 0)")
                    args.screenshots.mkdir(parents=True, exist_ok=True)
                    png = client.call("Page.captureScreenshot", {"format":"png","captureBeyondViewport":False})["data"]
                    (args.screenshots / f"workspace-{width}.png").write_bytes(base64.b64decode(png))
            assert wait_for(lambda: client.evaluate("Boolean(navigator.serviceWorker.controller)"))
            client.call("Network.emulateNetworkConditions", {
                "offline": True, "latency": 0, "downloadThroughput": 0, "uploadThroughput": 0,
            })
            client.call("Page.reload")
            assert wait_for(lambda: client.evaluate("document.querySelector('#connection-status')?.textContent === 'Offline'"))
            assert client.evaluate("document.querySelector('#record').disabled === false")
            observed = [event["params"]["request"]["url"] for event in client.events
                        if event.get("method") == "Network.requestWillBeSent"]
            assert not [link for link in observed if link.startswith(("http:", "https:")) and not link.startswith(url)], observed
            client.call("Network.emulateNetworkConditions", {"offline": False, "latency": 0,
                         "downloadThroughput": -1, "uploadThroughput": -1})
            client.evaluate("""document.querySelector('#page-library').open = true;
                document.querySelector('#library-title').value = 'Lecture notes';
                document.querySelector('#library-notebook').value = 'Systems';
                document.querySelector('#library-add').click()""")
            wait_for(lambda: client.evaluate("document.querySelector('#notebook-title')?.textContent === 'Lecture notes'"))
            assert client.evaluate("!document.querySelector('#transcript').textContent.trim()")
            client.evaluate("""const field = document.querySelector('#transcript');
                field.textContent = 'Systems lecture: scheduler fairness.\\nLatency: 21 ms';
                field.dispatchEvent(new Event('input'));
                document.querySelector('#add-sticky-note').click();
                const sticky = document.querySelector('.sticky-sheet');
                sticky.value = 'Review context switches'; sticky.dispatchEvent(new Event('input'));
                sticky.blur(); document.querySelector('#insert-page-graph').click();""")
            wait_for(lambda: client.evaluate("document.querySelector('#note-status').textContent === 'Saved on this device.'"))
            assert client.evaluate("Boolean(document.querySelector('#page-results .chart-row'))")
            page_url = client.evaluate("location.href")
            client.call("Page.reload")
            wait_for(lambda: client.evaluate("document.querySelector('#transcript')?.textContent.includes('scheduler fairness')"))
            assert client.evaluate("document.querySelector('.sticky-sheet').value") == "Review context switches"
            client.evaluate("document.querySelector('#page-library').open = true; document.querySelector('#library-export').click()")
            backup_path = downloads / "vanix-page.json"
            wait_for(backup_path.is_file)
            backup = json.loads(backup_path.read_text(encoding="utf-8"))
            assert "vanix.study-source.v1" in backup["data"]
            assert backup["version"] == 1 and "scheduler fairness" in backup["data"]["vanix.note.v1"]
            assert "Review context switches" in backup["data"]["vanix.sticky-notes.v1"]
            invalid_backup = temp / "invalid.json"
            invalid_backup.write_text('{"format":"vanix-page","version":99}', encoding="utf-8")
            for path in (invalid_backup, backup_path):
                root = client.call("DOM.getDocument")["root"]["nodeId"]
                picker = client.call("DOM.querySelector", {"nodeId": root, "selector": "#library-import"})["nodeId"]
                client.call("DOM.setFileInputFiles", {"files": [str(path)], "nodeId": picker})
                if path == invalid_backup:
                    wait_for(lambda: client.evaluate("document.querySelector('#note-status').textContent.includes('supported Vanix')"))
            wait_for(lambda: client.evaluate("location.href") != page_url and client.evaluate(
                "document.querySelector('#transcript')?.textContent.includes('scheduler fairness')"))
            assert client.evaluate("document.querySelector('.sticky-sheet').value") == "Review context switches"
            assert client.evaluate("!document.querySelector('#page-results').hidden && Boolean(document.querySelector('#page-results .chart-row'))")
            client.evaluate("""document.querySelector('#page-library').open = true;
                const search = document.querySelector('#library-search');
                search.value = 'scheduler'; search.dispatchEvent(new Event('input'));""")
            wait_for(lambda: client.evaluate("document.querySelectorAll('#library-pages button').length === 2"))
            client.evaluate("setTimeout(() => document.querySelector('#library-remove').click(), 0); true")
            dialog = client.next_event("Page.javascriptDialogOpening")
            assert "Delete this page" in dialog["params"]["message"]
            client.call("Page.handleJavaScriptDialog", {"accept": True})
            try:
                wait_for(lambda: client.evaluate("!location.search && document.querySelector('#transcript')?.textContent.includes('Community workshop planning')"))
            except AssertionError as error:
                flags = client.evaluate("({search:location.search, ready:!document.querySelector('#record')?.disabled, note:document.querySelector('#transcript')?.textContent, status:document.querySelector('#note-status')?.textContent})")
                raise AssertionError(f"Original page did not restore after deleting the copy: {flags}") from error
            # Simulate a second open tab saving first. The current tab must keep its
            # unsaved edit and refuse to overwrite a newer IndexedDB revision.
            client.evaluate("""document.querySelector('#page-library').open = true;
                document.querySelector('#library-title').value = 'Concurrent page';
                document.querySelector('#library-add').click()""")
            wait_for(lambda: client.evaluate("document.querySelector('#notebook-title')?.textContent === 'Concurrent page'"))
            client.evaluate("""new Promise((resolve, reject) => {
                const request = indexedDB.open('vanix-notebook-library', 1);
                request.onsuccess = () => {
                    const db = request.result, tx = db.transaction('pages','readwrite');
                    const store = tx.objectStore('pages');
                    const loaded = store.get(new URL(location.href).searchParams.get('page'));
                    loaded.onsuccess = () => {
                        const page = loaded.result;
                        page.revision++;
                        page.data['vanix.note.v1'] = 'Other tab saved.';
                        store.put(page);
                    };
                    tx.oncomplete = () => { db.close(); resolve(true); };
                    tx.onerror = reject;
                };
                request.onerror = reject;
            })""")
            client.evaluate("""const note = document.querySelector('#transcript');
                note.textContent = 'Unsaved edit stays available.';
                note.dispatchEvent(new Event('input'));""")
            wait_for(lambda: client.evaluate("document.querySelector('#note-status').textContent.includes('Another tab changed')"))
            assert client.evaluate("document.querySelector('#transcript').textContent") == "Unsaved edit stays available."
            client.evaluate("""new Promise(resolve => {
                document.querySelector('#save-note').click();
                setTimeout(resolve, 0);
            })""")
            assert client.evaluate("document.querySelector('#note-status').textContent.includes('Back up your edits')")
            client.evaluate("setTimeout(() => document.querySelector('#clear-note').click(), 0); true")
            dialog = client.next_event("Page.javascriptDialogOpening")
            assert "saved copy" in dialog["params"]["message"]
            client.call("Page.handleJavaScriptDialog", {"accept": True})
            wait_for(lambda: client.evaluate("document.querySelector('#note-status').textContent.includes('could not be removed or verified')"))
            assert client.evaluate("!document.querySelector('#transcript').textContent.trim()")
            client.call("Page.reload")
            wait_for(lambda: client.evaluate("document.querySelector('#transcript')?.textContent === 'Other tab saved.'"))
            client.evaluate("location.assign(location.pathname); true")
            wait_for(lambda: client.evaluate("!location.search && !document.querySelector('#record')?.disabled"))
            # Import, reopen, navigate, find and export one million synthetic UTF-16 units.
            blocks = []
            for section in range(10):
                heading = f"Section {section + 1} · Café और বাংলা\n"
                suffix = "\nQuiet mountain ending" if section == 9 else "\n"
                filler = ("study lines and data.\n" * 5000)[:100_000 - len(heading) - len(suffix)]
                blocks.append(heading + filler + suffix)
            long_note = temp / "Synthetic large study note.txt"
            expected_text = "".join(blocks)
            assert len(expected_text.encode("utf-16-le")) == 2_000_000
            long_note.write_bytes(expected_text.encode("utf-8"))
            node = client.call("DOM.getDocument")["root"]["nodeId"]
            picker = client.call("DOM.querySelector", {"nodeId": node, "selector": "#text-file"})["nodeId"]
            client.call("DOM.setFileInputFiles", {"files": [str(long_note)], "nodeId": picker})
            wait_for(lambda: client.evaluate("""location.search.startsWith('?page=') &&
                document.querySelector('#section-select')?.options.length === 10"""), timeout=25)
            assert client.evaluate("document.querySelector('#transcript').textContent.length") == 100_000
            client.evaluate("document.querySelector('#export-document').click()")
            exported_note = downloads / "vanix-full-note.txt"
            wait_for(exported_note.is_file)
            assert exported_note.read_bytes() == long_note.read_bytes()
            client.evaluate("""document.querySelector('#page-library').open = true;
                const field = document.querySelector('#library-search');
                field.value = 'Quiet mountain ending';
                field.dispatchEvent(new Event('input'));""")
            wait_for(lambda: client.evaluate("document.querySelector('#library-search-status').textContent === '1 matching page.'"))
            assert client.evaluate("document.querySelector('#library-pages button')?.textContent.includes('Section 10 of 10')")
            client.evaluate("document.querySelector('#library-pages button').click()")
            wait_for(lambda: client.evaluate("document.querySelector('#transcript')?.textContent.endsWith('Quiet mountain ending')"))
            wait_for(lambda: client.evaluate("document.getSelection()?.toString() === 'Quiet mountain ending'"))
            client.evaluate("""document.querySelector('#search-query').value = 'CAFÉ';
                document.querySelector('#search-note').requestSubmit()""")
            assert client.evaluate("document.getSelection().toString()") == "Café"
            client.evaluate("""document.querySelector('#replace-value').value = 'Library';
                document.querySelector('#replace-preview').click()""")
            assert client.evaluate("document.querySelector('#transcript').textContent.includes('Café')")
            preview = client.evaluate("""({
                message: document.querySelector('#replace-message').textContent,
                disabled: document.querySelector('#replace-one').disabled,
                text: document.querySelector('#transcript').textContent.slice(0, 54)
            })""")
            assert not preview["disabled"], preview
            client.evaluate("document.querySelector('#replace-one').click()")
            after = client.evaluate("""({
                text: document.querySelector('#transcript').textContent.slice(0, 54),
                message: document.querySelector('#replace-message').textContent
            })""")
            assert after["text"] == preview["text"] and "text limit" in after["message"], (preview, after)
            client.evaluate("""document.querySelector('#replace-value').value = 'Class';
                document.querySelector('#replace-preview').click();
                document.querySelector('#replace-one').click()""")
            assert client.evaluate("document.querySelector('#transcript').textContent.includes('Class और')")
            client.evaluate("document.querySelector('#replace-undo').click()")
            assert client.evaluate("document.querySelector('#transcript').textContent.includes('Café और')")
            assert client.evaluate("document.querySelector('#transcript').textContent.endsWith('Quiet mountain ending')")
            client.call("Page.reload")
            wait_for(lambda: client.evaluate("document.querySelector('#transcript')?.textContent.endsWith('Quiet mountain ending')"))
            client.evaluate("""document.querySelector('#search-query').value = 'CAFÉ';
                document.querySelector('#search-note').requestSubmit();
                document.querySelector('#replace-value').value = 'Class';
                document.querySelector('#replace-preview').click();
                document.querySelector('#replace-one').click();
                document.querySelector('#replace-preview').click()""")
            assert client.evaluate("!document.querySelector('#replace-undo').disabled")
            client.evaluate("setTimeout(() => document.querySelector('#clear-note').click(), 0); true")
            dialog = client.next_event("Page.javascriptDialogOpening")
            assert "saved copy" in dialog["params"]["message"]
            client.call("Page.handleJavaScriptDialog", {"accept": True})
            wait_for(lambda: client.evaluate("document.querySelector('#note-status').textContent.includes('saved note cleared')"))
            assert client.evaluate("document.querySelector('#find-tools').hidden && document.querySelector('#replace-undo').disabled")
            assert client.evaluate("!document.querySelector('#replace-value').value && !document.querySelector('#replace-message').textContent")
            sibling_export = client.evaluate("""(async () => {
                const {openNotebookLibrary} = await import('./src/notebook-library.js');
                const library = await openNotebookLibrary(() => {});
                const text = await library.documentText();
                return {units: text.length, starts: text.startsWith('Section 1'), containsDeleted: text.includes('Quiet mountain ending')};
            })()""")
            assert sibling_export == {"units": 900_000, "starts": True, "containsDeleted": False}, sibling_export

            # Populate both sections through the editor, ink surface and sticky tools.
            original_backup_id = client.evaluate("""(async () => {
                const {openNotebookLibrary} = await import('./src/notebook-library.js');
                const library = await openNotebookLibrary(() => {});
                await library.create({title:'Reference index', notebook:'Backup lab', data:{'vanix.note.v1':'Extra notebook page'}});
                await library.create({title:'Separate page', notebook:'Outside backup', data:{'vanix.note.v1':'Unrelated notebook text'}});
                return library.createSections({title:'Editable sections', notebook:'Backup lab', text:'a'.repeat(100_001)});
            })()""")
            client.evaluate("location.assign('?page=' + " + json.dumps(original_backup_id) + "); true")
            wait_for(lambda: client.evaluate("document.querySelector('#section-select')?.options.length === 2"))
            sample_sections = [
                ("अध्ययन 👩🏽‍💻 first section", "italic", "rose", "Check the Hindi notes", "#78365b", 21),
                ("Definitions & café in section two", "underline", "blue", "Review the second section", "#333271", -17),
            ]
            original_section_ids = client.evaluate("Array.from(document.querySelector('#section-select').options, option => option.value)")
            for index, (text, style, color, sticky_text, ink_color, angle) in enumerate(sample_sections):
                if index:
                    client.evaluate("""const section = document.querySelector('#section-select');
                        section.selectedIndex = 1; section.dispatchEvent(new Event('change'));""")
                    wait_for(lambda: client.evaluate("location.search === " +
                        json.dumps("?page=" + original_section_ids[1]) + " && document.querySelector('#section-select')?.selectedIndex === 1"))
                client.evaluate("""(([text, style, color, stickyText, inkColor, angle]) => {
                    const editor = document.querySelector('#transcript');
                    editor.textContent = text;
                    editor.dispatchEvent(new Event('input'));
                    editor.focus();
                    const start = editor.firstChild;
                    document.getSelection().setBaseAndExtent(start, 0, start, text.indexOf(' '));
                    document.querySelector('[data-text-mark="' + style + '"]').click();
                    document.getSelection().collapseToEnd();
                    document.querySelector('#add-sticky-note').click();
                    const card = document.querySelector('.sticky-note');
                    const sheet = card.querySelector('.sticky-sheet');
                    sheet.value = stickyText; sheet.dispatchEvent(new Event('input'));
                    card.querySelector('[data-color="' + color + '"]').click();
                    for (const [name,value] of [['tilt',angle],['width',250],['height',180]]) {
                        const control = card.querySelector('input[name=' + name + ']');
                        control.value = value; control.dispatchEvent(new Event('input'));
                    }
                    document.querySelector('#draw-toggle').click();
                    document.querySelector('[data-ink-color="' + inkColor + '"]').click();
                })(""" + json.dumps([text, style, color, sticky_text, ink_color, angle]) + ")")
                start = client.evaluate("""(async () => {
                    const surface = document.querySelector('#page-ink');
                    surface.scrollIntoView({block:'center'});
                    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                    return {x:Math.round(surface.getBoundingClientRect().left + 36),
                        y:Math.round(Math.max(surface.getBoundingClientRect().top + 24,
                            document.querySelector('.app-chrome').getBoundingClientRect().bottom + 26))};
                })()""")
                assert client.evaluate(f"Boolean(document.elementFromPoint({start['x']}, {start['y']})?.closest('#page-ink'))"), start
                end = {"x":start["x"] + 35, "y":start["y"] + 12}
                client.call("Input.dispatchMouseEvent", {"type":"mousePressed", **start, "button":"left", "buttons":1, "clickCount":1})
                client.call("Input.dispatchMouseEvent", {"type":"mouseMoved", **end, "buttons":1})
                client.call("Input.dispatchMouseEvent", {"type":"mouseReleased", **end, "button":"left", "clickCount":1})
                assert client.evaluate("document.querySelector('#page-ink path')?.getAttribute('stroke')") == ink_color
                client.evaluate("document.querySelector('#draw-toggle').click()")

            client.evaluate("""document.querySelector('#page-library').open = true;
                document.querySelector('#library-export-notebook').click();""")
            notebook_path = downloads / "vanix-notebook.json"
            assert wait_for(notebook_path.is_file, timeout=15)
            notebook_backup = json.loads(notebook_path.read_text(encoding="utf-8"))
            assert notebook_backup["format"] == "vanix-notebook" and notebook_backup["version"] == 1
            assert notebook_backup["notebook"] == "Backup lab"
            assert sorted(len(group["sections"]) for group in notebook_backup["documents"]) == [1, 2]
            assert "Unrelated notebook text" not in notebook_path.read_text(encoding="utf-8")
            assert "Extra notebook page" in notebook_path.read_text(encoding="utf-8")
            active_group, active_section = notebook_backup["open"]
            assert active_section == 1
            archived_sections = notebook_backup["documents"][active_group]["sections"]
            for (text, style, color, sticky_text, ink_color, angle), entry in zip(sample_sections, archived_sections):
                data = entry["data"]
                assert data["vanix.note.v1"] == text
                assert json.loads(data["vanix.note-format.v1"])["marks"] == [[0, text.index(" "), style]]
                assert json.loads(data["vanix.page-ink.v1"])[0]["color"] == ink_color
                assert json.loads(data["vanix.sticky-notes.v1"]) == [
                    {"text":sticky_text, "color":color, "width":250, "height":180, "tilt":angle}]

            for attempt in (1, 2):
                node = client.call("DOM.getDocument")["root"]["nodeId"]
                picker = client.call("DOM.querySelector", {"nodeId": node, "selector":"#library-import"})["nodeId"]
                client.call("DOM.setFileInputFiles", {"files":[str(notebook_path)], "nodeId":picker})
                expected_name = "Backup lab (restored)" if attempt == 1 else "Backup lab (restored 2)"
                wait_for(lambda: client.evaluate("document.querySelector('#library-notebook')?.value === "
                    + json.dumps(expected_name) + " && document.querySelector('#section-select')?.selectedIndex === 1"))
                restored_ids = client.evaluate("Array.from(document.querySelector('#section-select').options, item => item.value)")
                assert len(restored_ids) == 2 and not set(restored_ids).intersection(original_section_ids)
                for index in (1, 0):
                    if not index:
                        client.evaluate("""const section = document.querySelector('#section-select');
                            section.selectedIndex = 0; section.dispatchEvent(new Event('change'));""")
                        wait_for(lambda: client.evaluate("location.search === " + json.dumps("?page=" + restored_ids[0]) +
                            " && document.querySelector('#section-select')?.selectedIndex === 0"))
                    text, style, color, sticky_text, ink_color, angle = sample_sections[index]
                    tag = "em" if style == "italic" else "u"
                    assert client.evaluate("document.querySelector('#transcript').textContent") == text
                    assert client.evaluate(f"document.querySelector('#transcript {tag}')?.textContent") == text.split()[0]
                    assert client.evaluate("document.querySelector('.sticky-sheet').value") == sticky_text
                    assert client.evaluate("document.querySelector('input[name=tilt]').value") == str(angle)
                    assert client.evaluate("document.querySelector('#page-ink path')?.getAttribute('stroke')") == ink_color
                if attempt == 1:
                    client.evaluate("""document.querySelector('#draw-toggle').click();
                        document.querySelector('[data-ink-tool=erase]').click();""")
                    point = client.evaluate("""(async () => {
                        const path = document.querySelector('#page-ink path');
                        path.scrollIntoView({block:'center'});
                        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                        const center = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(path.getScreenCTM());
                        return {x:Math.round(center.x), y:Math.round(center.y)};
                    })()""")
                    assert client.evaluate(f"Boolean(document.elementFromPoint({point['x']}, {point['y']})?.closest('#page-ink'))"), point
                    client.call("Input.dispatchMouseEvent", {"type":"mousePressed", **point, "button":"left", "buttons":1, "clickCount":1})
                    client.call("Input.dispatchMouseEvent", {"type":"mouseReleased", **point, "button":"left", "clickCount":1})
                    assert client.evaluate("!document.querySelector('#page-ink path') && !document.querySelector('#ink-undo').disabled")
                    client.evaluate("""document.querySelector('#ink-undo').click();
                        document.querySelector('#draw-toggle').click();""")
                    assert client.evaluate("document.querySelector('#page-ink path')?.getAttribute('stroke')") == sample_sections[0][4]
                # Edit the restored section using normal UI controls, then reopen the original.
                client.evaluate("""const sheet = document.querySelector('.sticky-sheet');
                    sheet.value = 'Changed in restored copy'; sheet.dispatchEvent(new Event('input'));
                    const editor = document.querySelector('#transcript');
                    editor.focus();
                    const styled = editor.querySelector('em').firstChild;
                    document.getSelection().setBaseAndExtent(styled, 0, styled, styled.length);
                    document.querySelector('#bold-note').click();
                    document.querySelector('#save-note').click();""")
                wait_for(lambda: client.evaluate("document.querySelector('#note-status').textContent === 'Saved in this browser.'"))
                client.call("Page.reload")
                wait_for(lambda: client.evaluate("""document.querySelector('#transcript strong')?.textContent === 'अध्ययन' &&
                    document.querySelector('.sticky-sheet')?.value === 'Changed in restored copy'"""))
                assert client.evaluate("document.querySelector('#page-ink path')?.getAttribute('stroke')") == sample_sections[0][4]
                client.evaluate("location.assign('?page=' + " + json.dumps(original_section_ids[0]) + "); true")
                wait_for(lambda: client.evaluate("document.querySelector('#library-notebook')?.value === 'Backup lab'"))
                assert client.evaluate("document.querySelector('.sticky-sheet').value") == sample_sections[0][3]
                assert client.evaluate("document.querySelector('#transcript em')?.textContent") == "अध्ययन"
                assert not client.evaluate("Boolean(document.querySelector('#transcript strong'))")

            # Exercise the actual IndexedDB transaction boundary with parallel callers.
            client.evaluate("location.assign(location.pathname); true")
            wait_for(lambda: client.evaluate("!location.search && !document.querySelector('#record')?.disabled"))
            limits = client.evaluate("""(async () => {
                const {openNotebookLibrary} = await import('./src/notebook-library.js');
                const library = await openNotebookLibrary(() => {});
                const portable = JSON.parse(library.export());
                const oldKeys = ['vanix.note.v1', 'vanix.note-format.v1', 'notepatter.note.v1'];
                const oldValues = oldKeys.map(key => localStorage.getItem(key));
                const newId = await library.create({title:'Legacy fixture companion', notebook:'My notebook'});
                let includesAlias = false;
                try {
                  localStorage.removeItem(oldKeys[0]);
                  localStorage.removeItem(oldKeys[1]);
                  localStorage.setItem(oldKeys[2], 'Fictional legacy original');
                  history.replaceState(null, '', '?page=' + newId);
                  const companion = await openNotebookLibrary(() => {});
                  const archive = JSON.parse(await companion.exportNotebook());
                  includesAlias = archive.documents.some(doc => doc.sections.some(section =>
                    section.title === 'Original page' && section.data[oldKeys[0]] === 'Fictional legacy original')) &&
                    localStorage.getItem(oldKeys[0]) === null;
                } finally {
                  history.replaceState(null, '', location.pathname);
                  oldKeys.forEach((key, i) => {
                    if (oldValues[i] === null) localStorage.removeItem(key); else localStorage.setItem(key, oldValues[i]);
                  });
                }
                const field = 'vanix.study-source.v1';
                const saved = localStorage.getItem(field);
                let rejected = false;
                let menuRejected = false;
                try {
                  localStorage.setItem(field, 'é'.repeat(1_000_001));
                  try { library.export(); } catch (error) { rejected = /2 MB/.test(error.message); }
                  localStorage.setItem(field, 'é'.repeat(999_900));
                  document.querySelector('#library-export').click();
                  menuRejected = document.querySelector('#note-status').textContent.includes('2 MB');
                } finally {
                  if (saved === null) localStorage.removeItem(field); else localStorage.setItem(field, saved);
                }
                const initial = (await library.list()).filter(page => page.id).length;
                const bundle = """ + json.dumps(notebook_backup, ensure_ascii=True) + """;
                const file = new Blob([JSON.stringify(bundle)]);
                const add = IDBObjectStore.prototype.add;
                let inserts = 0, writeFailed = false;
                try {
                  IDBObjectStore.prototype.add = function (...args) {
                    if (++inserts === 2) throw new DOMException('Fictional write failure', 'QuotaExceededError');
                    return add.apply(this, args);
                  };
                  await library.restore(file);
                } catch (error) {
                  writeFailed = error.name === 'QuotaExceededError' && inserts === 2;
                } finally {
                  IDBObjectStore.prototype.add = add;
                }
                const rolledBack = (await library.list()).filter(page => page.id).length === initial;
                const results = await Promise.allSettled(Array.from({length:105}, (_, i) =>
                  library.create({title:'Synthetic page ' + i, notebook:'Parallel creation test'})));
                const allPages = (await library.list()).filter(page => page.id);
                const spare = allPages.find(page => page.notebook === 'Parallel creation test');
                history.replaceState(null, '', '?page=' + spare.id);
                const filler = await openNotebookLibrary(() => {});
                await filler.remove();
                history.replaceState(null, '', location.pathname);
                let atomicRefusal = false;
                try { await library.restore(file); }
                catch (error) { atomicRefusal = /100 pages/.test(error.message); }
                const afterRefusal = (await library.list()).filter(page => page.id);
                const noPartial = afterRefusal.length === 99 &&
                    afterRefusal.every(page => allPages.some(old => old.id === page.id));
                await library.create({title:'Last available page', notebook:'Parallel creation test'});
                const count = await new Promise((resolve, reject) => {
                    const opened = indexedDB.open('vanix-notebook-library', 1);
                    opened.onsuccess = () => {
                        const request = opened.result.transaction('pages').objectStore('pages').count();
                        request.onsuccess = () => { opened.result.close(); resolve(request.result); };
                        request.onerror = () => reject(request.error);
                    };
                    opened.onerror = () => reject(opened.error);
                });
                return {rejected, menuRejected, version:portable.version, sample:portable.data['vanix.note.v1'],
                        count, accepted:results.filter(item => item.status === 'fulfilled').length,
                        initial, atomicRefusal, noPartial, includesAlias, writeFailed, rolledBack};
            })()""")
            assert limits["rejected"] and limits["menuRejected"] and limits["version"] == 1, limits
            assert "Community workshop planning" in limits["sample"]
            assert limits["count"] == 100 and limits["accepted"] == 100 - limits["initial"], limits
            assert limits["atomicRefusal"] and limits["noPartial"], limits
            assert limits["writeFailed"] and limits["rolledBack"], limits
            assert limits["includesAlias"], limits
            legacy_conflict = client.evaluate("""(() => {
                const note = document.querySelector('#transcript');
                note.textContent = 'Unsaved text from the original page.';
                note.dispatchEvent(new Event('input'));
                localStorage.setItem('vanix.note.v1', 'Original was saved in another tab.');
                document.querySelector('#save-note').click();
                return {known:localStorage.getItem('vanix.note.v1'), visible:note.textContent,
                        status:document.querySelector('#note-status').textContent};
            })()""")
            assert legacy_conflict["known"] == "Original was saved in another tab."
            assert legacy_conflict["visible"] == "Unsaved text from the original page."
            assert "Another tab saved" in legacy_conflict["status"]
            print("PASS: 1M-unit segmented import and exact export, section search, canonical Unicode selection, replacement undo, v1 backup byte limit and atomic 100-page IndexedDB limit.")
            print("PASS: whole-notebook backup through the library, ordered editable section text/styles/ink/stickies, two independent restores, unchanged originals, legacy Original-page text, rollback after a simulated write failure, and rejection with one library slot available.")
            print("PASS: four text styles, keyboard undo/redo, format persistence, style-only save conflict, legacy bold, pen and eraser undo/redo, draw/pan, mobile Draw tap, and layout/touch targets at 320/360/390/768/844/1280/1440 px.")
            print("PASS: loopback headers/allowlist, file picker and corrupt-file recovery, model gate, denied microphone, local TXT import, keyboard entry, plain-text paste, paper settings, contextual translation stub, editable maps and graphs, sticky notes, IndexedDB isolation/search/backup/restore/delete/conflict, autosave, offline shell, no external requests, four analysis modes, source navigation, clear dialog, inert rendering, clipboard, and TXT/CSV/JSON/PDF exports.")
            print("Not exercised: real microphone, model download/inference, physical mobile devices, real translation, local voice playback and the native print dialog.")
        finally:
            if client:
                try:
                    client.call("Browser.close")
                except Exception:
                    pass
                try:
                    client.ws.close()
                except Exception:
                    pass
            if chrome:
                try:
                    chrome.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    chrome.kill()
                    chrome.wait()
            if server:
                server.terminate()
                server.wait(timeout=10)


if __name__ == "__main__":
    main()
