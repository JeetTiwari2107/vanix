import test from "node:test";
import assert from "node:assert/strict";
import { getLocalVoice, translateLocal } from "../src/language-tools.js";
import { readLocalText } from "../src/text-import.js";
import { encodedFileWriter } from "../src/audio-file-recording.js";

test("streams a text import, preserves Unicode and rejects binary", async () => {
  const text = Object.assign(new Blob(["नाम: Ana"]), { name: "lesson.md" });
  assert.deepEqual(await readLocalText(text, 40), { text: "नाम: Ana", partial: false, encoding: "utf-8" });
  assert.equal((await readLocalText(text, 4)).partial, true);
  await assert.rejects(readLocalText(Object.assign(new Blob(["binary\u0000"]), { name: "bad.txt" }), 40), /binary/);
});

test("translates through an explicitly available adapter and chooses only a matching local voice", async () => {
  let closed = 0;
  const api = { async availability() { return "available"; }, async create() {
    return { async translate(value) { return "Translated " + value; }, destroy() { closed++; } };
  } };
  assert.equal(await translateLocal("Example", "en", "hi", { api }), "Translated Example");
  assert.equal(closed, 1);
  const voices = [{ lang: "hi-IN", localService: false }, { lang: "en-IN", localService: true }];
  assert.equal(getLocalVoice(voices, "hi-IN"), undefined);
  assert.equal(getLocalVoice(voices, "en-GB"), voices[1]);
});

test("commits encoded chunks in sequence and rejects overflow without committing a broken file", async () => {
  const data = [];
  const writable = { async write(blob) { data.push(await blob.text()); }, async close() { data.push("commit"); },
    async abort() { data.push("abort"); } };
  const recording = encodedFileWriter(writable, assert.fail, 10);
  recording.push(new Blob(["first"]));
  recording.push(new Blob(["last"]));
  assert.equal(await recording.close(), true);
  assert.deepEqual(data, ["first", "last", "commit"]);
  const errors = [];
  const overflow = encodedFileWriter(writable, error => errors.push(error.message), 4);
  overflow.push(new Blob(["large"]));
  await assert.rejects(overflow.close(), /keep up/);
  await overflow.abort();
  assert.equal(errors.length, 1);
  assert.equal(data.at(-1), "abort");
});
