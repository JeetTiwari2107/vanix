import test from "node:test";
import assert from "node:assert/strict";
import { decodeToMono16k, raiseQuietSpeech, hasSpeechEnergy, MAX_IMPORT_SECONDS, microphoneConstraints, microphoneErrorMessage, recorderMimeType, resampleAudio } from "../src/audio-capture.js";
import { cancelTranscription, transcribeOnDevice } from "../src/asr-client.js";

test("requests the device default mic and asks the browser to reduce noise", () => {
  const { audio } = microphoneConstraints();
  assert.equal(audio.noiseSuppression.ideal, true);
  assert.equal(audio.echoCancellation.ideal, true);
  assert.equal(audio.autoGainControl.ideal, true);
  assert.equal("deviceId" in audio, false);
});

test("bounds decoded audio imports separately from live dictation", () => assert.equal(MAX_IMPORT_SECONDS, 120));

test("explains microphone permission and device errors", () => {
  assert.match(microphoneErrorMessage({ name: "NotAllowedError" }), /system microphone privacy settings/);
  assert.match(microphoneErrorMessage({ name: "NotFoundError" }), /No microphone/);
  assert.match(microphoneErrorMessage({ name: "NotReadableError" }), /busy in another app/);
});

test("selects only browser-supported recorder formats", () => {
  class Recorder { static isTypeSupported(type) { return type === "audio/mp4"; } }
  assert.equal(recorderMimeType(Recorder), "audio/mp4");
  assert.equal(recorderMimeType(), "");
});

test("resamples mono audio to the speech model sample rate", () => {
  const result = resampleAudio(new Float32Array([0, 1, 0, -1]), 32000);
  assert.equal(result.length, 2);
  assert.deepEqual([...result], [0, 0]);
});

test("rejects silent or near-silent audio before transcription", () => {
  assert.equal(hasSpeechEnergy(new Float32Array(1600)), false);
  assert.equal(hasSpeechEnergy(new Float32Array([0.0005, -0.0005, 0.0004])), false);
  assert.equal(hasSpeechEnergy(new Float32Array([0.05, -0.04, 0.03])), true);
});

test("decodes even a small nonempty recording and rejects overlong decoded input", async () => {
  let closed = 0;
  let length = 3;
  class TestAudioContext {
    async decodeAudioData(bytes) {
      assert.equal(bytes.byteLength, 3);
      return { length, numberOfChannels: 1, sampleRate: 16000, getChannelData: () => Float32Array.of(0.02, 0, -0.02) };
    }
    async close() { closed++; }
  }
  const blob = new Blob([Uint8Array.of(1, 2, 3)]);
  assert.equal(hasSpeechEnergy(await decodeToMono16k(blob, TestAudioContext)), true);
  length = 122 * 16000;
  await assert.rejects(decodeToMono16k(blob, TestAudioContext), /up to two minutes/);
  assert.equal(closed, 2);
});

test("worker failure or cancellation rejects safely and the next request starts a new worker", async () => {
  const previousWorker = globalThis.Worker;
  const workers = [];
  class TestWorker extends EventTarget {
    constructor() { super(); workers.push(this); }
    postMessage(message, transfer) { this.message = structuredClone(message, { transfer }); }
    terminate() { this.terminated = true; }
  }
  globalThis.Worker = TestWorker;
  try {
    const audio = Float32Array.of(0.1);
    const failed = transcribeOnDevice(audio, null);
    assert.equal(audio.byteLength, 0);
    workers[0].dispatchEvent(new Event("messageerror"));
    await assert.rejects(failed, /speech worker response/);
    assert.equal(workers[0].terminated, true);
    const cancelled = transcribeOnDevice(Float32Array.of(0.1), null);
    cancelTranscription();
    await assert.rejects(cancelled, /cancelled/);
    const completed = transcribeOnDevice(Float32Array.of(0.1), "hindi");
    const worker = workers[2];
    assert.equal(worker.message.language, "hindi");
    worker.dispatchEvent(new MessageEvent("message", { data: { id: worker.message.id, type: "result", text: "24 बच्चे आए" } }));
    assert.equal(await completed, "24 बच्चे आए");
  } finally {
    cancelTranscription();
    if (previousWorker) globalThis.Worker = previousWorker;
    else delete globalThis.Worker;
  }
});

test("rejects excessive decoded PCM before reading the channel buffers", async () => {
  const audio = new Blob(["fixture"]);
  let closed = false;
  class Decoder {
    async decodeAudioData() {
      return { sampleRate: 48000, numberOfChannels: 4, length: 48000 * 100,
               getChannelData() { assert.fail("oversized channels must not be copied"); } };
    }
    async close() { closed = true; }
  }
  await assert.rejects(decodeToMono16k(audio, Decoder), /too large or uses an unsupported format/u);
  assert.equal(closed, true);
});

test("raises quiet varied source audio without amplifying silence or a low flat signal", () => {
  const silence = new Float32Array(100);
  assert.equal(raiseQuietSpeech(silence), silence);
  const flat = Float32Array.from({length:100}, () => .0011);
  assert.equal(raiseQuietSpeech(flat), flat);
  const quiet = Float32Array.from({length:100}, (_, index) => index % 12 === 0 ? .006 : .0001);
  assert.equal(hasSpeechEnergy(quiet), false);
  const corrected = raiseQuietSpeech(quiet);
  assert.equal(hasSpeechEnergy(corrected), true);
  assert.ok(corrected[0] <= quiet[0] * 4);
});
