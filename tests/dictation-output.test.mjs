import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { createDictationOutput } from "../src/dictation-output.js";
import { createLiveSession } from "../src/live-session.js";

test("default English uses the speech model for Hindi and preserves English names and numbers", async () => {
  const output = createDictationOutput(() => assert.fail("English needs no separate translator"));
  await output.prepare("en");
  assert.equal(output.ready("en"), true);
  assert.equal(await output.convert("आज Daniel Reed ने 42 लिखे।", "hi", "en", undefined,
    async () => "daniel Reed wrote 42."), "Daniel Reed wrote 42.");
  assert.equal(await output.convert("i paid 42 , no more.", "en", "en"), "I paid 42, no more.");
  await assert.rejects(output.convert("Aaj humne baat ki hai.", "hi", "en", undefined,
    async () => "Aaj humne baat ki hai."), /could not be confirmed/);
  await assert.rejects(output.convert("42 привет", "en", "en"), /uncertain or unsupported/);
});

test("Hindi output uses the prepared pair and fails closed on unconfirmed script", async () => {
  let closed = 0;
  const output = createDictationOutput(async (from, to) => {
    assert.deepEqual([from, to], ["en", "hi"]);
    return { async translate(raw) { return raw === "42 people." ? "42 लोग।" : "No change"; },
      destroy() { closed++; } };
  });
  assert.equal(output.ready("hi"), false);
  await output.prepare("hi");
  assert.equal(await output.convert("42 people.", "en", "hi"), "42 लोग।");
  await assert.rejects(output.convert("No change", "en", "hi"), /could not be confirmed/);
  assert.equal(await output.convert("No change", "en", "original"), "No change");
  output.reset();
  assert.equal(closed, 1);
});

test("live writes only converted output, while preserving source even if translation fails", async () => {
  let calls = 0;
  const events = [];
  const output = createDictationOutput();
  const live = createLiveSession({
    id: "test-session",
    decode: async () => ({ text: ++calls === 1 ? "आज Daniel आए।" : "यह अंतिम वाक्य है।", language: "hi",
      translateEnglish: async () => calls === 1 ? "Daniel arrived today." : "यह अंतिम वाक्य है।" }),
    transform: (raw, language, signal, translate) => output.convert(raw, language, "en", signal, translate),
    onEvent: event => events.push(event),
    onPressure: assert.fail,
  }, { block: 1600, minimum: 800, overlap: 160 });
  live.feed(new Float32Array(1600).fill(.1));
  await setImmediate();
  assert.deepEqual(events.map(({ type, text }) => [type, text]),
    [["source", "आज Daniel आए।"], ["provisional", "Daniel arrived today."]]);
  live.feed(new Float32Array(720).fill(.1));
  await live.finish();
  assert.deepEqual(events.filter(event => event.type === "final").map(event => event.text), ["Daniel arrived today."]);
  assert.equal(events.filter(event => event.type === "source").at(-1).text, "यह अंतिम वाक्य है।");
  assert.equal(events.at(-1).type, "gap");
});


test("Hindi mode translates only longer English phrases and preserves the surrounding Hindi", async () => {
  const calls = [];
  const output = createDictationOutput(async () => ({
    async translate(text) { calls.push(text); return "अंतिम रिपोर्ट भेजी"; },
    destroy() {},
  }));
  await output.prepare("hi");
  const local = "आज मीरा ने budget review किया और 42 रुपये खर्च नहीं किए।";
  assert.equal(await output.convert(local, "hi", "hi"), local);
  assert.deepEqual(calls, []);
  assert.equal(await output.convert("आज मीरा ने sent the final report और पैसे नहीं दिए।", "hi", "hi"),
    "आज मीरा ने अंतिम रिपोर्ट भेजी और पैसे नहीं दिए।");
  assert.deepEqual(calls, ["sent the final report"]);
});

test("fails closed when English output loses a written value or explicit negation", async () => {
  const output = createDictationOutput();
  const source = "मीरा ने ४२ रुपये खर्च नहीं किए।";
  await assert.rejects(output.convert(source, "hi", "en", undefined, async () => "Meera did not spend 24 rupees."),
    /changed a written number/);
  await assert.rejects(output.convert(source, "hi", "en", undefined, async () => "Meera spent 42 rupees."),
    /dropped a negation/);
  assert.equal(await output.convert(source, "hi", "en", undefined, async () => "Meera did not spend 42 rupees."),
    "Meera did not spend 42 rupees.");
});

test("enhanced Hindi keeps the ASR model loaded by using a prepared Hindi-to-English text pack", async () => {
  const output = createDictationOutput(async (from, to) => {
    assert.deepEqual([from, to], ["hi", "en"]);
    return { async translate() { return "Meera did not spend 42 rupees."; }, destroy() {} };
  });
  assert.equal(output.ready("en", true), false);
  await output.prepare("en", undefined, true);
  assert.equal(output.ready("en", true), true);
  assert.equal(await output.convert("मीरा ने 42 रुपये खर्च नहीं किए।", "hi", "en", undefined,
    () => assert.fail("Do not swap to Whisper Base mid-dictation")), "Meera did not spend 42 rupees.");
});

const firstClause = "आज पुस्तकालय की meeting में Tara Sen ने पिछले महीने की रिपोर्ट का प्रारूप किसी के कहने पर नहीं बदला,";
const middleClause = "लेकिन अगले सप्ताह के workshop के लिए उन्होंने सभी विद्यार्थियों को पुरानी सामग्री फिर से भेजने का अनुरोध किया";
const finalClause = "इसलिए Omar Rao ने अंत में ४२ रुपये नहीं दिए।";
const longHinglish = [firstClause, middleClause, finalClause].join(" ");
const firstEnglish = "Tara Sen did not change the draft at today's library meeting.";
const middleEnglish = "But she asked the students to resend the materials for next week's workshop.";
const finalEnglish = "So Omar Rao did not pay 42 rupees in the end.";

test("long Hinglish translation preserves clause order and submits the final phrase", async () => {
  const translated = new Map([
    [firstClause, firstEnglish], [middleClause, middleEnglish], [finalClause, finalEnglish],
  ]);
  const calls = [];
  const output = createDictationOutput(async () => ({
    async translate(section) { calls.push(section); return translated.get(section); },
    destroy() {},
  }), { splitLongEnglish: true });
  await output.prepare("en", undefined, true);
  assert.equal(await output.convert(longHinglish, "hi", "en"),
    [firstEnglish, middleEnglish, finalEnglish].join(" "));
  assert.deepEqual(calls, [firstClause, middleClause, finalClause]);
});

test("long Hindi-to-English translation still rejects changed numbers and dropped negation in the last clause", async () => {
  const translated = new Map([
    [firstClause, firstEnglish], [middleClause, middleEnglish],
  ]);
  const output = createDictationOutput(async () => ({
    async translate(section) { return translated.get(section); },
    destroy() {},
  }), { splitLongEnglish: true });
  await output.prepare("en", undefined, true);
  translated.set(finalClause, "So Omar Rao did not pay 24 rupees in the end.");
  await assert.rejects(output.convert(longHinglish, "hi", "en"), /changed a written number/);
  translated.set(finalClause, "So Omar Rao paid 42 rupees in the end.");
  await assert.rejects(output.convert(longHinglish, "hi", "en"), /dropped a negation/);
});

test("cancelled long translation does not send later clauses or return partial English", async () => {
  const controller = new AbortController();
  const calls = [];
  const output = createDictationOutput(async () => ({
    async translate(section, { signal }) {
      calls.push(section);
      assert.equal(signal, controller.signal);
      controller.abort();
      return firstEnglish;
    },
    destroy() {},
  }), { splitLongEnglish: true });
  await output.prepare("en", undefined, true);
  await assert.rejects(output.convert(longHinglish, "hi", "en", controller.signal), { name: "AbortError" });
  assert.deepEqual(calls, [firstClause]);
});
