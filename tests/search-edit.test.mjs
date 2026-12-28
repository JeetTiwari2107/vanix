import assert from "node:assert/strict";
import test from "node:test";
import { planSearchReplacement } from "../src/notebook-editor.js";
import { findMatches } from "../src/search-index.js";

test("replacing folded matches uses original offsets and preserves unaffected bold marks", () => {
  const text = "Café 🌿 café notes";
  const hits = findMatches(text, "CAFÉ");
  const result = planSearchReplacement(text, [[0, 5], [15, 20]], hits, "Study");
  assert.equal(result.text, "Study 🌿 Study notes");
  assert.deepEqual(result.marks.map(([start, end]) => result.text.slice(start, end)), ["Study", "notes"]);
});

test("removing a matched word discards internal marks and shifts the following span", () => {
  const result = planSearchReplacement("alpha beta", [[1, 3], [6, 10]], [{ start: 0, end: 5 }], "");
  assert.deepEqual(result, { text: " beta", marks: [[1, 5]] });
});

test("deleting a separator keeps adjacent bold spans in the editor’s normalized form", () => {
  const result = planSearchReplacement("ab x cd", [[0, 2], [5, 7]], [{ start: 2, end: 5 }], "");
  assert.deepEqual(result, { text: "abcd", marks: [[0, 4]] });
});
