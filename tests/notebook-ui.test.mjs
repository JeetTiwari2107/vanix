import assert from "node:assert/strict";
import test from "node:test";
import { toggleTextMark, validTextMark } from "../src/notebook-editor.js";
import { collectNotebookBackup, NOTE_KEY, readVanixBackup } from "../src/notebook-backup.js";
import { validStickyNotes } from "../src/sticky-notes.js";

test("inline colors replace only their own family and keep graphemes intact", () => {
  const text = "AB\u{1F331}CD";
  const original = [[0, 6, "text-forest"], [0, 6, "highlight"], [0, 6]];
  const { marks, start, end } = toggleTextMark(text, original, 3, 4, "text-plum");
  assert.deepEqual([start, end], [2, 4]);
  assert.deepEqual(marks.filter(m => m[2]?.startsWith("text-")),
    [[0, 2, "text-forest"], [2, 4, "text-plum"], [4, 6, "text-forest"]]);
  const next = toggleTextMark(text, marks, 2, 4, "highlight-mint").marks;
  assert.ok(next.some(m => m[2] === "highlight-mint"));
  assert.ok(next.some(m => m[2] === "text-plum"));
  assert.ok(next.some(m => m.length === 2));
  assert.equal(validTextMark(text, [0, 6, "arbitrary-color"]), false);
});

test("editable notebook backup round-trips new text styles and bounded sticky sketches", async () => {
  const title = "Synthetic", notebook = "Sketch fixture";
  const text = "diagram";
  const sticky = { text: "synthetic \u{1F331}", color: "lemon", width: 200, height: 155, tilt: 0, sketch: [[[1, 1], [30, 40]]] };
  const data = { [NOTE_KEY]: text, "vanix.note-format.v1": JSON.stringify({ version: 2, text,
    marks: [[0, 7, "text-blue"], [0, 7, "highlight-rose"], [0, 7, "calligraphy"]] }),
    "vanix.sticky-notes.v1": JSON.stringify([sticky]) };
  const backup = collectNotebookBackup(notebook, "page");
  backup.add({ notebook, id: "page", title, data });
  const parsed = await readVanixBackup(new Blob([backup.serialize()]));
  assert.deepEqual(parsed.documents[0].sections[0], { title, data });
  assert.equal(validStickyNotes([{ ...sticky, sketch: [[[241, 0]]] }]), false);
  assert.equal(validStickyNotes([{ ...sticky, sketch: Array.from({ length: 21 }, () => [[0, 0]]) }]), false);
});
