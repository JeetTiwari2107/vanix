
import test from "node:test";
import assert from "node:assert/strict";
import { formatTranscript, chooseLiveLanguage, soundsLikeRomanHindi, validLiveText } from "../src/transcript-quality.js";

test("Auto uses hints only with plausible Hindi-English evidence", () => {
  assert.equal(chooseLiveLanguage({ language: "hi", probabilities: { hi: .43, en: .38 } }, "hi"), "hi");
  assert.equal(chooseLiveLanguage({ language: "en", probabilities: { hi: .39, en: .49 } }), null);
  assert.equal(chooseLiveLanguage({ language: "en", probabilities: { hi: .05, en: .9 } }), "en");
  assert.equal(chooseLiveLanguage({ language: "ur", probabilities: { hi: .44, ur: .51 } }, "hi"), null);
});

test("detects Romanized Hindi from sentence cues, not from names in English", () => {
  assert.equal(soundsLikeRomanHindi("Aaj humne Meera Sharma aur Daniel Reed se baat ki hai."), true);
  assert.equal(soundsLikeRomanHindi("Meera Sharma and Daniel Reed spoke to Hai Wong."), false);
});

test("formats paragraphs without changing wording or mixing scripts", () => {
  assert.equal(formatTranscript("  मीरा शर्मा,  Daniel Reed और कबीर मेहता।\n\n Daniel will send the report.  "),
    "मीरा शर्मा, Daniel Reed और कबीर मेहता।\n\nDaniel will send the report.");
});

test("keeps mixed script and abstains on implausible script and strongly Roman Hindi output", () => {
  assert.equal(validLiveText("आज Daniel Reed आए।", "hi"), "आज Daniel Reed आए।");
  assert.equal(validLiveText("Aaj humne Daniel Reed se baat ki hai.", "hi"), "");
  assert.equal(validLiveText("اللغة العربية", "hi"), "");
  assert.equal(validLiveText("−42", "en"), "−42");
});

test("rejects cyclic model output while retaining regular repeated words", () => {
  assert.equal(validLiveText("No, no, I did not spend 42 rupees.", "en"), "No, no, I did not spend 42 rupees.");
  assert.equal(validLiveText("vegetables and vegetables and vegetables and vegetables and vegetables", "en"), "");
  assert.equal(validLiveText("यह ठीक है यह ठीक है यह ठीक है यह ठीक है", "hi"), "");
});
