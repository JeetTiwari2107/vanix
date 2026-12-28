import assert from "node:assert/strict";
import test from "node:test";
import { MAX_BACKUP_PAGES, NOTE_KEY, collectNotebookBackup, readVanixBackup, splitLegacyPage } from "../src/notebook-backup.js";
import { LEGACY_NOTE_KEYS, openNotebookLibrary } from "../src/notebook-library.js";

const formatKey = "vanix.note-format.v1";
const page = { title: "Recovered page", notebook: "My notebook" };
const archive = data => new Blob([JSON.stringify({ format: "vanix-page", version: 1, ...page, data })]);

test("legacy page restores at the editable boundary and splits only above it", async () => {
  for (const length of [99_999, 100_000, 100_001]) {
    const text = "a".repeat(length - 4) + "🌱Z!";
    const result = await readVanixBackup(archive({ [NOTE_KEY]: text }));
    if (length <= 100_000) assert.equal(result.page.data[NOTE_KEY], text);
    else {
      const parts = splitLegacyPage(result.oversizedPage);
      assert.equal(parts.length, 2);
      assert.equal(parts.map(part => part.data[NOTE_KEY]).join(""), text);
    }
  }
});

test("legacy split preserves graphemes, manual styles and first-page metadata", () => {
  const text = "a".repeat(99_999) + "🌱क\u093f tail";
  const data = { [NOTE_KEY]: text, [formatKey]: JSON.stringify({ text, marks: [[99_998, 100_003, "italic"], [0, 1]] }),
    "vanix.page-ink.v1": "[]", "vanix.sticky-notes.v1": "[]" };
  const parts = splitLegacyPage({ ...page, data });
  assert.equal(parts[0].data[NOTE_KEY].length, 99_999);
  assert.equal(parts[1].data[NOTE_KEY], text.slice(99_999));
  assert.deepEqual(JSON.parse(parts[0].data[formatKey]).marks, [[99_998, 99_999, "italic"], [0, 1]]);
  assert.deepEqual(JSON.parse(parts[1].data[formatKey]).marks, [[0, 4, "italic"]]);
  assert.equal(parts[0].data["vanix.page-ink.v1"], "[]");
  assert.equal(parts[0].data["vanix.sticky-notes.v1"], "[]");
  assert.equal(parts[1].data["vanix.page-ink.v1"], undefined);
  assert.throws(() => splitLegacyPage({ ...page, data: { ...data, [formatKey]: "{}" } }), /keep the original backup/i);
  assert.equal(data[NOTE_KEY], text);
});

test("full original notebook backup retains 100 named pages plus the original", async () => {
  const backup = collectNotebookBackup(page.notebook, "");
  for (let i = 0; i < MAX_BACKUP_PAGES; i++) backup.add({ ...page, id: i ? String(i) : "", data: { [NOTE_KEY]: "item " + i } });
  const result = await readVanixBackup(new Blob([backup.serialize()]));
  assert.equal(result.documents.length, 101);
  assert.equal(result.documents[0].sections[0].data[NOTE_KEY], "item 0");
});

test("storage denial leaves original legacy text accessible and reports the failed open", async t => {
  const saved = "legacy recovery text";
  const descriptors = {
    indexedDB: { open() { throw new DOMException("Synthetic", "SecurityError"); } },
    location: { href: "https://fixture.invalid/" },
    localStorage: { getItem: key => key === LEGACY_NOTE_KEYS[0] ? saved : null },
  };
  for (const [key, value] of Object.entries(descriptors)) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => { if (prior) Object.defineProperty(globalThis, key, prior); else delete globalThis[key]; });
  }
  const messages = [];
  const library = await openNotebookLibrary(message => messages.push(message));
  assert.equal(library.available, false);
  assert.equal(library.storage.getItem(LEGACY_NOTE_KEYS[0]), saved);
  assert.match(messages[0], /original page remains accessible/i);
  await assert.rejects(library.create({ ...page }), /unavailable/i);
});
