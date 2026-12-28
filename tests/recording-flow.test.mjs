import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { setupRecorder } from "../src/recorder.js";

test("requests one mic, decodes before Stop, flushes the tail and releases late permission", async t => {
  class Element extends EventTarget { toggleAttribute() {} }
  const keys = ["mic", "label", "status", "file", "language", "cancel", "live", "detected", "meter", "time", "pause"];
  const ui = Object.fromEntries(keys.map(key => [key, new Element()]));
  ui.language.value = "";
  let allow, feed, finishEmptyDecode;
  let emptyFirst = true;
  let failWorklet = false;
  let requests = 0, stopped = 0, calls = 0;
  const track = { stop() { stopped++; }, enabled: true };
  const globals = {
    isSecureContext: true,
    navigator: { mediaDevices: { getUserMedia() { requests++; return new Promise(resolve => { allow = resolve; }); } } },
  };
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => { if (previous) Object.defineProperty(globalThis, key, previous); else delete globalThis[key]; });
  }
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  const click = key => ui[key].dispatchEvent(new Event("click"));
  const events = [];
  setupRecorder(ui, () => assert.fail("Live audio must use the segmented path"), event => events.push(event), {
    isPrepared: () => true,
    createContext: () => ({ async close() {}, async resume() {} }),
    connect: async (_context, _stream, receive) => {
      feed = receive;
      return {
        async pause() { if (failWorklet) throw new Error("Worklet disconnected"); return true; },
        resume() {}, close() {},
        async stop() {
          if (failWorklet) throw new Error("Worklet disconnected");
          feed(new Float32Array(4000).fill(.1));
          return true;
        },
      };
    },
    transcribe: async () => {
      if (emptyFirst) {
        emptyFirst = false;
        return new Promise(resolve => { finishEmptyDecode = resolve; });
      }
      return ++calls === 1 ? "first spoken section" : "spoken section final words";
    },
  });
  click("mic");
  click("mic");
  await setImmediate();
  assert.equal(requests, 1);
  assert.equal(ui.mic.disabled, true);
  allow(stream);
  await setImmediate();
  assert.equal(ui.label.textContent, "Stop");
  feed(new Float32Array(80_000).fill(.1));
  await setImmediate();
  assert.match(ui.status.textContent, /Processing the first speech section/u);
  finishEmptyDecode("");
  await setImmediate();
  assert.match(ui.status.textContent, /Waiting for clear speech/u);
  feed(new Float32Array(80_000).fill(.1));
  await setImmediate();
  assert.equal(events.at(-1).type, "provisional");
  assert.equal(events.at(-1).text, "first spoken section");
  assert.equal(ui.status.textContent, "Listening…");
  click("pause");
  await setImmediate();
  assert.equal(track.enabled, false);
  click("pause");
  assert.equal(track.enabled, true);
  click("mic");
  await setImmediate();
  assert.equal(stopped, 1);
  assert.equal(ui.mic.disabled, false);
  assert.equal(events.filter(event => event.type === "final").length, 2);
  assert.equal(events.at(-1).type, "stopped");
  click("mic");
  await setImmediate();
  click("cancel");
  allow(stream);
  await setImmediate();
  assert.equal(stopped, 2);
  assert.match(ui.status.textContent, /Cancelled/u);

  failWorklet = true;
  click("mic");
  await setImmediate();
  allow(stream);
  await setImmediate();
  click("pause");
  await setImmediate();
  assert.equal(track.enabled, false);
  assert.match(ui.status.textContent, /did not acknowledge the pause/u);
  click("mic");
  await setImmediate();
  assert.equal(stopped, 3);
  assert.equal(ui.mic.disabled, false);
  assert.match(ui.status.textContent, /last buffer was confirmed/u);
});


test("marks an audio import partial when recognition skips a window", async t => {
  class Element extends EventTarget { toggleAttribute() {} }
  const keys = ["mic", "label", "status", "file", "language", "cancel", "live", "detected", "meter", "time", "pause"];
  const ui = Object.fromEntries(keys.map(key => [key, new Element()]));
  ui.language.value = "";
  const prior = Object.getOwnPropertyDescriptor(globalThis, "AudioContext");
  Object.defineProperty(globalThis, "AudioContext", { configurable: true, value: class {
    async decodeAudioData() {
      return { length: 16000, numberOfChannels: 1, sampleRate: 16000,
        getChannelData: () => new Float32Array(16000).fill(.1) };
    }
    async close() {}
  } });
  t.after(() => { if (prior) Object.defineProperty(globalThis, "AudioContext", prior); else delete globalThis.AudioContext; });
  let written;
  setupRecorder(ui, text => { if (text) written = text; }, undefined, {
    isPrepared: () => true,
    transcribe: async (_samples, _language, status) => {
      status({status:"uncertain"});
      status({status:"recognizing", language:"hi"});
      return "मान्यता प्राप्त अंश";
    },
  });
  ui.file.files = [new Blob(["fixture"])];
  ui.file.dispatchEvent(new Event("change"));
  await setImmediate();
  assert.equal(written, "मान्यता प्राप्त अंश");
  assert.match(ui.status.textContent, /Partial transcript added/u);
  assert.equal(ui.file.disabled, false);
});
