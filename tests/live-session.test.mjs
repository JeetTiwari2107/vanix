import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { createLiveSession, removeOverlap } from "../src/live-session.js";
import { readDraft, writeDraft, DRAFT_KEY } from "../src/capture-draft.js";

test("deduplicates complete overlap phrases without collapsing a repeated single word", () => {
  assert.equal(removeOverlap("Check with Meera Shah", "Meera Shah confirmed."), "confirmed.");
  assert.equal(removeOverlap("No, no", "no change"), "no change");
});

test("keeps silence out of the decode queue and ignores stale responses after cancel", async () => {
  const events = [];
  let finishDecode;
  const session = createLiveSession({ id: "fixture", onEvent: event => events.push(event), onPressure: assert.fail,
    decode: () => new Promise(resolve => { finishDecode = resolve; }),
  }, { block: 1600, minimum: 800, overlap: 160 });
  session.feed(new Float32Array(1600));
  assert.equal(finishDecode, undefined);
  session.feed(new Float32Array(1600).fill(.08));
  assert.equal(typeof finishDecode, "function");
  session.abort();
  finishDecode({ text: "stale result" });
  await setImmediate();
  assert.deepEqual(events, []);
});

test("draft snapshots recover text with bounded metadata and reject corrupt segments", () => {
  const map = new Map();
  const storage = { setItem: map.set.bind(map), getItem: map.get.bind(map) };
  writeDraft(storage, { text: "Edited text", segments: [{ text: "Raw text", audio: [1, 2] }], sessionId: "one" });
  const snapshot = readDraft(storage, 200);
  assert.equal(snapshot.text, "Edited text");
  assert.equal(snapshot.segments[0].text, "Raw text");
  assert.equal("audio" in snapshot.segments[0], false);
  storage.setItem(DRAFT_KEY, JSON.stringify({ version: 1, text: "Note", segments: [null] }));
  assert.equal(readDraft(storage, 200), null);
});


test("reports full-queue gaps with timestamps and drains acknowledged windows on finish", async () => {
  const events = [];
  let releaseFirst;
  let calls = 0;
  const session = createLiveSession({
    id: "queue",
    decode: async () => {
      if (++calls === 1) await new Promise(resolve => { releaseFirst = resolve; });
      return { text: "section " + calls, language: "en" };
    },
    onEvent: event => events.push(event),
    onPressure: () => {},
  }, { block: 1600, minimum: 800, overlap: 160, queueLimit: 4 });
  for (let i = 0; i < 8; i++) session.feed(new Float32Array(1600).fill(.08));
  assert.equal(session.canResume(), false);
  assert.deepEqual(events.filter(event => event.type === "gap").map(event => [event.startMs, event.endMs]),
    [[500, 600], [600, 700], [700, 800]]);
  const drained = session.finish();
  releaseFirst();
  await drained;
  assert.equal(calls, 5);
  assert.equal(events.filter(event => event.type === "final").length, 5);
});
