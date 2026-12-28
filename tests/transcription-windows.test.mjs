
import test from "node:test";
import assert from "node:assert/strict";
import { speechWindows, joinSpeech } from "../src/transcription-windows.js";
const rate = 16000;

test("short speech stays intact and silence is skipped", () => {
  const audio = new Float32Array(5 * rate).fill(.04);
  assert.deepEqual([...speechWindows(audio)].map(window => window.end), [audio.length]);
  assert.equal([...speechWindows(new Float32Array(rate))].length, 0);
});

test("uses a pause between languages without duplicated audio", () => {
  const audio = new Float32Array(16 * rate).fill(.04);
  audio.fill(0, 7 * rate, 9 * rate);
  const [first, second] = [...speechWindows(audio)];
  assert.ok(first.end >= 7 * rate && first.end <= 9 * rate);
  assert.equal(first.overlapsNext, false);
  assert.equal(first.audio.length + second.audio.length, audio.length);
});

test("continuous longer speech keeps an overlap and includes the final sample", () => {
  const audio = new Float32Array(49 * rate).fill(.03);
  audio[audio.length - 1] = .08;
  const windows = [...speechWindows(audio)];
  assert.equal(windows.length, 3);
  assert.equal(windows[0].overlapsNext, true);
  assert.equal(windows[1].audio.byteOffset / 4, windows[0].end - rate);
  assert.ok(windows.at(-1).audio.at(-1) > .079);
});

test("deduplicates boundaries conservatively and keeps scripts and paragraphs", () => {
  assert.equal(joinSpeech("Ready for New Delhi.", "New Delhi opens tomorrow.", true), "Ready for New Delhi opens tomorrow.");
  assert.equal(joinSpeech("The venue is here.", "नाम: अमन।", false), "The venue is here.\nनाम: अमन।");
  assert.equal(joinSpeech("One", "One more", true), "One One more");
});

test("keeps short spoken names between clear pauses and joins phrase continuations", () => {
  const audio = new Float32Array(Math.floor(7.4 * rate)).fill(.04);
  audio.fill(0, 2 * rate, Math.floor(2.85 * rate));
  audio.fill(0, Math.floor(3.75 * rate), Math.floor(4.55 * rate));
  const windows = [...speechWindows(audio)];
  assert.equal(windows.length, 3);
  assert.ok(windows[1].audio.length < 2 * rate);
  assert.equal(windows[0].paragraphAfter, false);
  assert.equal(joinSpeech("मीरा शर्मा Daniel Reed.", "और कबीर मेहता आए थे।", false, false),
    "मीरा शर्मा Daniel Reed और कबीर मेहता आए थे।");
});
