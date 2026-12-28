import assert from "node:assert/strict";
import test from "node:test";
import { MAX_DOCUMENT_IMPORT_LENGTH, MAX_SECTION_LENGTH, splitSections } from "../src/section-storage.js";

test("a million UTF-16 units split into ten editable sections and rejoin exactly", () => {
  const text = "0123456789".repeat(MAX_DOCUMENT_IMPORT_LENGTH / 10);
  const sections = splitSections(text);
  assert.equal(sections.length, 10);
  assert.ok(sections.every(section => section.length === MAX_SECTION_LENGTH));
  assert.equal(sections.join(""), text);
});

test("section boundaries preserve decomposed accents, Indic conjuncts, ZWJ emoji and CRLF", () => {
  const fixtures = ["a\u0301", "क्ष", "👩🏽‍💻", "\r\n"];
  for (const cluster of fixtures) {
    const text = "abcdefghijk" + cluster + " tail";
    const sections = splitSections(text, 12);
    assert.equal(sections[0], "abcdefghijk");
    assert.ok(sections[1].startsWith(cluster));
    assert.ok(sections.every(section => section.length <= 12));
    assert.equal(sections.join(""), text);
  }
});

test("rejects oversized text and a single cluster wider than a section without returning partial text", () => {
  assert.throws(() => splitSections("x".repeat(MAX_DOCUMENT_IMPORT_LENGTH + 1)), /import limit/u);
  assert.throws(() => splitSections("a" + "\u0301".repeat(80), 12), /character cluster/u);
  assert.throws(() => splitSections("valid text", 0), TypeError);
  assert.deepEqual(splitSections(""), [""]);
});
