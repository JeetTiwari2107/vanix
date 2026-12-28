import assert from "node:assert/strict";
import test from "node:test";
import { findMatches } from "../src/search-index.js";

function matchedText(text, query, options) {
  return findMatches(text, query, options).map(({ start, end }) => text.slice(start, end));
}

test("finds literal nonoverlapping matches and keeps query spacing", () => {
  assert.deepEqual(findMatches("banana BANANA", "ana"), [
    { start: 1, end: 4 }, { start: 8, end: 11 },
  ]);
  assert.deepEqual(matchedText("ab a.b a   b", "a.b"), ["a.b"]);
  assert.deepEqual(matchedText("a b a  b", "a  b"), ["a  b"]);
  assert.deepEqual(matchedText("ab ab", " ab"), [" ab"]);
  assert.deepEqual(matchedText("Cat cat", "cat", { caseSensitive: true }), ["cat"]);
});

test("maps sharp-s, dotted I, and Greek sigma to original UTF-16 spans", () => {
  const text = "İstanbul Straße ẞ διος ΔΙΟΣ";
  assert.deepEqual(matchedText(text, "STRASSE"), ["Straße"]);
  assert.deepEqual(matchedText(text, "ss"), ["ß", "ẞ"]);
  assert.deepEqual(matchedText(text, "i\u0307stanbul"), ["İstanbul"]);
  assert.deepEqual(matchedText(text, "istanbul"), []);
  assert.deepEqual(matchedText(text, "ΔΙΟΣ"), ["διος", "ΔΙΟΣ"]);
  assert.deepEqual(matchedText("ßs", "s"), ["s"]);
});

test("matches canonically equivalent forms in both case modes", () => {
  const text = "cafe\u0301 café Café क\u093c क़";
  assert.deepEqual(matchedText(text, "café", { caseSensitive: true }), ["cafe\u0301", "café"]);
  assert.deepEqual(matchedText(text, "CAFÉ"), ["cafe\u0301", "café", "Café"]);
  assert.deepEqual(matchedText(text, "क़"), ["क\u093c", "क़"]);
  assert.deepEqual(matchedText("É e\u0301 E", "e"), ["E"]);
});

test("selects complete emoji and Indic graphemes without slicing them", () => {
  const text = "🧑🏽\u200d💻 🧑 हिंदी क्\u200dष 🇮🇳";
  assert.deepEqual(matchedText(text, "🧑"), ["🧑"]);
  assert.deepEqual(matchedText(text, "🧑🏽\u200d💻"), ["🧑🏽\u200d💻"]);
  assert.deepEqual(matchedText(text, "🇮"), []);
  assert.deepEqual(matchedText(text, "क्"), []);
  assert.deepEqual(matchedText(text, "हिंदी"), ["हिंदी"]);
  assert.deepEqual(matchedText("ab\r\ncd", "\r\ncd"), ["\r\ncd"]);
  assert.deepEqual(matchedText("ab\r\ncd", "ab\r"), []);
  assert.deepEqual(matchedText("ab\r\ncd\nX", "\n"), []);
  assert.deepEqual(matchedText("ab\r\ncd\nX", "\nX"), ["\nX"]);
});

test("bounds the literal query and result count", () => {
  assert.deepEqual(findMatches("abc", ""), []);
  assert.deepEqual(findMatches("abc", "   "), []);
  assert.deepEqual(findMatches("x".repeat(300), "x".repeat(257)), []);
  assert.equal(findMatches("x".repeat(2_000), "x").length, 500);
  assert.deepEqual(findMatches("xx", "x", { max: 1 }), [{ start: 0, end: 1 }]);
  assert.deepEqual(findMatches("xx", "x", { max: 0 }), []);
});

test("maps matches across a long mixed prefix and multiple length-changing folds", () => {
  const prefix = "REVIEW हिंदी ".repeat(5_000);
  const text = prefix + "Straße İSTANBUL हिंदी";
  assert.deepEqual(findMatches(text, "STRASSE i\u0307stanbul"), [
    { start: prefix.length, end: prefix.length + "Straße İSTANBUL".length },
  ]);
  assert.deepEqual(matchedText("HELLO हिंदी ß\u0301", "sś"), ["ß\u0301"]);
});
