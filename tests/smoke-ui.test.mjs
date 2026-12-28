
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("notebook shell serves local assets and all four outputs", async () => {
  const html = await readFile("index.html", "utf8");
  const js = await readFile("src/app.js", "utf8");
  for (const match of js.matchAll(/byId\("([^"]+)"\)/gu)) {
    assert.ok(html.includes('id="' + match[1] + '"'), match[1]);
  }
  for (const mode of ["extract", "mindmap", "chart", "diagram"]) assert.match(html, new RegExp('name="mode" value="' + mode + '"', "u"));
  assert.match(html, /<div id="transcript" dir="auto" contenteditable="true"/u);
  assert.match(html, /<option value="">Auto · Hindi \+ English<\/option>/u);
  assert.match(html, /Vanix/u);
  assert.match(html, /Copy note/u);
  assert.match(html, /id="audio-file" type="file" aria-label="Open audio"/u);
  assert.match(html, /src="\.\/src\/start\.js"/u);
  assert.doesNotMatch(html, /<audio\b|retry-recording|recording-audio/iu);
  assert.doesNotMatch(html, /anganwadi|didi|poshan|<script[^>]*>[\s\S]*?[^>\s]<\/script>/iu);
});

test("container can load without configuration and permits only explicit inference endpoints", async () => {
  const csp = await readFile("nginx.conf", "utf8");
  const compose = await readFile("compose.yaml", "utf8");
  assert.doesNotMatch(csp, /11434|ollama/u);
  assert.match(csp, /worker-src 'self' blob:/u);
  assert.match(csp, /microphone=\(self\)/u);
  assert.doesNotMatch(csp, /supabase/u);
  assert.match(compose, /127\.0\.0\.1:8080:8080/u);
  assert.doesNotMatch(compose, /env_file|environment:/u);
});

test("saved notebook has explicit confirmation and deletion path", async () => {
  const html = await readFile("index.html", "utf8");
  const js = await readFile("src/app.js", "utf8");
  assert.match(html, /id="clear-note"/u);
  assert.match(js, /window\.confirm\("Clear this transcript/u);
  assert.match(js, /pageStorage\.removeItem\(saveKey\)/u);
});
test("server and container use asset allowlists rather than exposing entire source directories", async () => {
  const server = await readFile("serve.py", "utf8");
  const docker = await readFile("Dockerfile", "utf8");
  assert.doesNotMatch(server, /glob\("\*\.js"\)/u);
  assert.doesNotMatch(docker, /COPY src\/ /u);
  assert.match(server, /"\/src\/" \+ name \+ "\.js"/u);
});
