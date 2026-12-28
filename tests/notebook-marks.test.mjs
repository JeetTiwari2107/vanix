import assert from "node:assert/strict";
import test from "node:test";
import { normalizeMarks, planSearchReplacement, toggleTextMark } from "../src/notebook-editor.js";

test("keeps legacy bold and merges equal styles without losing overlapping styles", () => {
  assert.deepEqual(normalizeMarks("notes for class", [
    [0, 5], [5, 6, "bold"], [2, 8, "italic"], [2, 4, "underline"],
    [9, 14, "highlight"], [12, 15, "highlight"],
  ]), [[0, 6], [2, 8, "italic"], [2, 4, "underline"], [9, 15, "highlight"]]);
});

test("validates style names and offset shape without reading imported markup", () => {
  assert.deepEqual(normalizeMarks("🌿Notes", [
    [1, 4], [0, 1], [0, 8], [0, 2, "<img>"], [2, 3, null],
    [2, 3, "italic", "unexpected attribute"], null, [-1, 4, "highlight"], [3.5, 5, "underline"],
    [0, 2, "highlight"],
  ]), [[0, 2, "highlight"]]);
  assert.deepEqual(normalizeMarks("a", [
    [0, 1], [0, 1, "italic"], [0, 1, "underline"], [0, 1, "highlight"],
  ]), [[0, 1], [0, 1, "italic"], [0, 1, "underline"], [0, 1, "highlight"]]);
});

test("selection boundaries preserve full emoji and Hindi graphemes when toggling", () => {
  const first = toggleTextMark("🌿कक्षा", [], 1, 2, "highlight");
  assert.deepEqual(first, { marks: [[0, 2, "highlight"]], start: 0, end: 2 });
  const text = "🌿कक्षा";
  const second = toggleTextMark(text, first.marks, 4, 5, "underline");
  assert.equal(text.slice(second.start, second.end), "क्षा");
  assert.deepEqual(second.marks[0], [0, 2, "highlight"]);
});

test("clearing one style from a selection does not disturb another", () => {
  assert.deepEqual(toggleTextMark("Notebook", [
    [0, 8], [0, 8, "italic"], [2, 5, "highlight"],
  ], 2, 5, "italic"), {
    marks: [[0, 8], [0, 2, "italic"], [2, 5, "highlight"], [5, 8, "italic"]],
    start: 2,
    end: 5,
  });
  assert.equal(toggleTextMark("Notebook", [], 2, 2, "bold"), null);
});

test("search replacement shifts formatted spans and retains shared marks", () => {
  const source = "Café class";
  const result = planSearchReplacement(source, [[0, 5], [0, 11, "italic"], [6, 11, "underline"]],
    [{ start: 0, end: 5 }], "Tea");
  assert.deepEqual(result, { text: "Tea class", marks: [[0, 3], [0, 9, "italic"], [4, 9, "underline"]] });
});
