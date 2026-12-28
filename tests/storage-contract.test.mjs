import assert from "node:assert/strict";
import test from "node:test";
import { openNotebookLibrary } from "../src/notebook-library.js";
import { readVanixBackup } from "../src/notebook-backup.js";

const limit = 2_000_000;
const byteLength = text => new TextEncoder().encode(text).length;
const legacyEnvelope = data => JSON.stringify({
  format: "vanix-page", version: 1, title: "Original page", notebook: "My notebook", data,
});

async function openLegacy(t, getItem) {
  for (const [key, value] of Object.entries({
    location: { href: "http://127.0.0.1:49387/" },
    localStorage: { getItem },
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else delete globalThis[key];
    });
  }
  return openNotebookLibrary(() => {});
}

test("v1 backup uses the same UTF-8 limit to export and restore", async t => {
  const prefix = "क🌱";
  const overhead = byteLength(legacyEnvelope({ "vanix.note.v1": prefix }));
  let note = prefix + "x".repeat(limit - overhead);
  const library = await openLegacy(t, key => key === "vanix.note.v1" ? note : null);
  const backup = library.export();
  assert.equal(byteLength(backup), limit);
  const { oversizedPage } = await readVanixBackup(new Blob([backup]));
  assert.equal(oversizedPage.data["vanix.note.v1"], note);
  note += "x";
  assert.throws(() => library.export(), /2 MB/u);
  await assert.rejects(library.restore(new Blob([legacyEnvelope({ "vanix.note.v1": note })])), /2 MB/u);
});

test("v1 backup round-trips note metadata and rejects unsupported values before creation", async t => {
  const data = {
    "vanix.note.v1": "कक्षा और café 🌱",
    "vanix.note-format.v1": '{"marks":[[0,4]]}',
    "vanix.page-ink.v1": "[]",
  };
  const library = await openLegacy(t, key => data[key] ?? null);
  const restored = [];
  library.create = async record => restored.push(record);
  assert.equal(library.export(), legacyEnvelope(data));
  await library.restore(new Blob([library.export()]));
  assert.deepEqual(restored, [{ title: "Original page", notebook: "My notebook", data }]);
  await assert.rejects(library.restore(new Blob([legacyEnvelope({ "vanix.note.v1": { text: "wrong type" } })])), /unsupported fields/u);
  await assert.rejects(library.restore(new Blob(['{"format":"vanix-page","version":1,"title":"t","notebook":"n","data":{"__proto__":"hostile"}}'])), /unsupported fields/u);
  await assert.rejects(library.restore(new Blob(["invalid private content"])), /^Error: This is not a valid Vanix JSON backup\.$/u);
  assert.equal(restored.length, 1);
});

test("backup fails explicitly when part of the original note cannot be read", async t => {
  const library = await openLegacy(t, key => {
    if (key === "vanix.page-ink.v1") throw new Error("local storage unreadable");
    return key === "vanix.note.v1" ? "note" : null;
  });
  assert.throws(() => library.export(), /could not read this page/u);
});
