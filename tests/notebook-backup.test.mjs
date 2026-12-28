import assert from "node:assert/strict";
import test from "node:test";
import { collectNotebookBackup, MAX_NOTEBOOK_BYTES, MAX_BACKUP_PAGES, NOTE_KEY, readVanixBackup } from
  "../src/notebook-backup.js";

const notebook = "Example notebook";
const documentId = "bdea0a61-3e35-45cc-8e14-767941fbfd4b";
const text = "कक्षा 🌱";
const formatKey = "vanix.note-format.v1";
const inkKey = "vanix.page-ink.v1";
const stickyKey = "vanix.sticky-notes.v1";
const editable = {
  [NOTE_KEY]: text,
  [formatKey]: JSON.stringify({ version: 2, text, marks: [[0, text.length, "highlight"]] }),
  [inkKey]: JSON.stringify([{ color: "#22564d", width: 7, highlight: false, points: [[0, 2], [7, 12]] }]),
  [stickyKey]: JSON.stringify([{ text: "Practice", color: "mint", width: 200, height: 155, tilt: -4 }]),
};
const section = (index, data = {}, extra = {}) => ({
  id: "section-" + index, title: "Section " + (index + 1), notebook, documentId,
  sectionIndex: index, sectionCount: 2, data, ...extra,
});
const archive = (sections, extra = {}) => ({
  format: "vanix-notebook", version: 1, notebook, open: [0, 0], documents: [{ sections }], ...extra,
});
const read = value => readVanixBackup(new Blob([typeof value === "string" ? value : JSON.stringify(value)]));

test("collects one notebook, preserves editable data and remembers the open section in logical order", async () => {
  const sections = collectNotebookBackup(notebook, "section-1");
  const legacyMarks = { [NOTE_KEY]: text, [formatKey]: JSON.stringify({ text, marks: [[0, text.length]] }) };
  sections.add(section(1, editable, { revision: 7 }));
  sections.add({ id: "private", title: "Other notebook", notebook: "Unrelated", data: { [NOTE_KEY]: "Other text" } });
  sections.add({ id: "loose", title: "Standalone", notebook, data: {} });
  sections.add(section(0, legacyMarks));

  const backup = sections.serialize();
  const documents = [
    { sections: [{ title: "Section 1", data: legacyMarks }, { title: "Section 2", data: editable }] },
    { sections: [{ title: "Standalone", data: {} }] },
  ];
  assert.deepEqual(JSON.parse(backup), archive([], { open: [0, 1], documents }));
  assert.deepEqual(await read(backup), { notebook, open: [0, 1], documents });
});

test("rejects incomplete, inconsistent, duplicate, and out-of-range section groups", () => {
  const missing = collectNotebookBackup(notebook, "section-0");
  missing.add(section(0));
  missing.add(section(1, {}, { notebook: "Different notebook" }));
  assert.throws(() => missing.serialize(), /section group is incomplete or inconsistent/i);

  const conflict = collectNotebookBackup(notebook, "section-0");
  conflict.add(section(0));
  assert.throws(() => conflict.add(section(1, {}, { sectionCount: 3 })), /section group/i);
  const duplicate = collectNotebookBackup(notebook, "section-0");
  duplicate.add(section(0));
  assert.throws(() => duplicate.add(section(0, {}, { id: "different-id" })), /section group/i);
  assert.throws(() => collectNotebookBackup(notebook).add(section(2)), /section group/i);
});

test("rejects an empty notebook or an open page that fell out of the snapshot", () => {
  assert.throws(() => collectNotebookBackup(notebook, "").serialize(), /no saved pages/i);
  const backup = collectNotebookBackup(notebook, "missing-page");
  backup.add({ id: "present-page", title: "Saved page", notebook, data: {} });
  assert.throws(() => backup.serialize(), /open page moved or was removed/i);
});

test("rejects invalid editable payloads before returning records for restore", async () => {
  const invalid = [
    [formatKey, JSON.stringify({ version: 2, text, marks: [[text.length - 1, text.length, "bold"]] }), /text styles/i],
    [formatKey, JSON.stringify({ version: 2, text: "different", marks: [] }), /text styles/i],
    [inkKey, JSON.stringify([{ color: "#22564d", width: 7, highlight: false, points: [[1001, 0]] }]), /drawing data/i],
    [stickyKey, JSON.stringify([{ text: "Practice", color: "mint", width: 200, height: 155, tilt: 181 }]), /sticky notes/i],
    ["vanix.audio", "unsupported record", /invalid page/i],
    [NOTE_KEY, 33, /invalid page/i],
  ];
  for (const [key, value, error] of invalid) {
    const invalidPage = { title: "Invalid example", data: { ...editable, [key]: value } };
    await assert.rejects(read(archive([{ title: "Valid example", data: editable }, invalidPage])), error, key);
  }
});

test("checks archive and page budgets, section count, and opening pointer", async () => {
  const oversized = {
    size: MAX_NOTEBOOK_BYTES + 1,
    text() { assert.fail("The size check must happen before reading the archive"); },
  };
  await assert.rejects(readVanixBackup(oversized), /16 MB/i);
  const page = { title: "Example", data: {} };
  await assert.rejects(read(archive(Array(MAX_BACKUP_PAGES + 1).fill(page))), /number of pages or sections/i);
  await assert.rejects(read(archive([page], { open: [0, 1] })), /invalid opening page/i);
  await assert.rejects(read(archive([page], { version: 99 })), /not a supported Vanix notebook/i);
  await assert.rejects(read(archive([{ ...page, data: { "vanix.page-source.v1": "é".repeat(1_000_000) } }])), /2 MB/i);
  await assert.rejects(read(archive([{ ...page, data: { [NOTE_KEY]: "x".repeat(100_001) } }])), /editable text limit/i);
});

test("export bounds the total UTF-8 size of many individually valid pages", () => {
  const backup = collectNotebookBackup(notebook, "");
  const data = { "vanix.page-source.v1": "é".repeat(950_000) };
  for (let index = 0; index < 8; index++) {
    backup.add({ id: "page-" + index, title: "Page " + index, notebook, data });
  }
  assert.throws(() => backup.add({ id: "overflow", title: "Overflow", notebook, data }), /16 MB/i);
});

test("legacy page archives retain their format and payload", async () => {
  const title = "Existing page";
  const data = { [NOTE_KEY]: text, [formatKey]: JSON.stringify({ text, marks: [[0, text.length]] }) };
  assert.deepEqual(await read({ format: "vanix-page", version: 1, title, notebook, data }), {
    page: { title, notebook, data },
  });
});
