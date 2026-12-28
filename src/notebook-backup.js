import { maxTextMarks, validTextMark } from "./notebook-editor.js";
import { validInk } from "./page-ink.js";
import { MAX_SECTION_LENGTH, splitSections } from "./section-storage.js";
import { validStickyNotes } from "./sticky-notes.js";

export const MAX_PAGES = 100;
// The original page lives outside the 100-page IndexedDB library.
export const MAX_BACKUP_PAGES = MAX_PAGES + 1;
export const MAX_PAGE_BYTES = 2_000_000;
export const MAX_NOTEBOOK_BYTES = 16_000_000;
export const NOTE_KEY = "vanix.note.v1";
export const PAGE_KEYS = [NOTE_KEY, "vanix.note-format.v1", "vanix.page-ink.v1", "vanix.page-map.v1",
  "vanix.sticky-notes.v1", "vanix.capture-draft.v1", "vanix.page-font", "vanix.paper-pattern",
  "vanix.paper-spacing", "vanix.paper-color", "vanix.text-color", "vanix.page-source.v1", "vanix.study-source.v1"];

const encoder = new TextEncoder();
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const label = (value, fallback) => value.trim().slice(0, 80) || fallback;
const tooBig = () => new Error("This notebook backup exceeds 16 MB. Back up individual pages or sections instead.");
const badGroup = () => new Error("A section group is incomplete or inconsistent. Back up available sections individually.");

function allowedData(data) {
  return object(data) && Object.entries(data).every(([key, value]) =>
    PAGE_KEYS.includes(key) && typeof value === "string");
}

export function readPageEnvelope(bundle) {
  if (bundle?.format !== "vanix-page" || bundle.version !== 1 || !object(bundle.data) ||
      typeof bundle.title !== "string" || typeof bundle.notebook !== "string") throw new Error("This is not a supported Vanix page backup.");
  if (!allowedData(bundle.data)) throw new Error("The backup contains unsupported fields.");
  return { title: label(bundle.title, "Imported page"), notebook: label(bundle.notebook, "My notebook"), data: { ...bundle.data } };
}

export function serializePageBackup(title, notebook, data) {
  const bundle = { format: "vanix-page", version: 1, title, notebook, data };
  readPageEnvelope(bundle);
  const text = JSON.stringify(bundle);
  if (encoder.encode(text).length > MAX_PAGE_BYTES) {
    throw new Error("This page backup exceeds the 2 MB limit. You can still download the note as text.");
  }
  return text;
}

export function splitLegacyPage(page) {
  const { data, title } = page;
  const text = data[NOTE_KEY];
  const sections = splitSections(text, MAX_SECTION_LENGTH, MAX_PAGE_BYTES);
  const formatKey = "vanix.note-format.v1";
  let marks = [];
  if (data[formatKey] !== undefined) {
    try {
      const format = JSON.parse(data[formatKey]);
      if (!object(format) || format.text !== text ||
          ![undefined, 1, 2].includes(format.version) ||
          !Array.isArray(format.marks) || format.marks.length > maxTextMarks(text) ||
          !format.marks.every(mark => validTextMark(text, mark))) throw new Error();
      marks = format.marks;
    } catch {
      throw new Error("These saved styles could not be migrated safely. Keep the original backup.");
    }
  }
  let start = 0;
  return sections.map((section, index) => {
    const end = start + section.length;
    const next = index === 0 ? { ...data } : {};
    next[NOTE_KEY] = section;
    const localMarks = [];
    for (const [from, to, type] of marks) {
      const left = Math.max(start, from), right = Math.min(end, to);
      if (right > left) localMarks.push(type ? [left - start, right - start, type] : [left - start, right - start]);
    }
    if (localMarks.length) next[formatKey] = JSON.stringify({ version: 2, text: section, marks: localMarks });
    else delete next[formatKey];
    start = end;
    const part = { title, data: next };
    validateNotebookPage(part);
    return part;
  });
}

function readField(value, check, description) {
  if (value === undefined) return;
  let valid = false;
  try { valid = check(JSON.parse(value)); } catch { /* Use a message without backup contents. */ }
  if (!valid) throw new Error("A page contains invalid " + description + ". Check its contents before trying again.");
}

function validateNotebookPage(page) {
  if (!object(page) || typeof page.title !== "string" || page.title.length > 80 || !page.title.trim() ||
      !allowedData(page.data)) throw new Error("The notebook backup contains an invalid page.");
  const data = page.data;
  const text = data[NOTE_KEY] ?? "";
  if (text.length > MAX_SECTION_LENGTH) throw new Error("A page exceeds the editable text limit.");
  const size = encoder.encode(JSON.stringify({ title: page.title, data })).length;
  if (size > MAX_PAGE_BYTES) throw new Error("A page in the notebook backup exceeds 2 MB.");
  readField(data["vanix.note-format.v1"], format => object(format) && format.text === text &&
    (format.version === undefined || format.version === 1 || format.version === 2) &&
    Array.isArray(format.marks) && format.marks.length <= maxTextMarks(text) &&
    format.marks.every(mark => validTextMark(text, mark)), "text styles");
  readField(data["vanix.page-ink.v1"], validInk, "drawing data");
  readField(data["vanix.sticky-notes.v1"], validStickyNotes, "sticky notes");
  return size;
}

// Collect only the selected notebook in one storage snapshot. Keep section order
// separate from database key order and never silently omit a missing section.
export function collectNotebookBackup(notebook, activeId) {
  const groups = new Map();
  let bytes = 0;
  let pages = 0;
  let active;
  return {
    add(record) {
      if (record.notebook !== notebook) return;
      if (++pages > MAX_BACKUP_PAGES) throw new Error("A notebook backup can contain up to 101 pages and sections.");
      bytes += validateNotebookPage(record);
      if (bytes > MAX_NOTEBOOK_BYTES) throw tooBig();
      const grouped = record.documentId !== undefined || record.sectionIndex !== undefined || record.sectionCount !== undefined;
      const { documentId, sectionIndex, sectionCount } = record;
      if (grouped && (typeof documentId !== "string" || !/^[a-f\d-]{36}$/u.test(documentId) ||
          !Number.isInteger(sectionCount) || sectionCount < 2 || sectionCount > MAX_PAGES ||
          !Number.isInteger(sectionIndex) || sectionIndex < 0 || sectionIndex >= sectionCount)) throw badGroup();
      const key = grouped ? documentId : Symbol();
      const index = grouped ? sectionIndex : 0;
      if (!groups.has(key)) groups.set(key, { count: grouped ? sectionCount : 1, pages: new Map() });
      const group = groups.get(key);
      if (group.count !== (grouped ? sectionCount : 1) || group.pages.has(index)) throw badGroup();
      group.pages.set(index, { title: record.title, data: record.data });
      if (record.id === activeId) active = { key, index };
    },
    serialize() {
      if (!pages) throw new Error("This notebook has no saved pages to back up.");
      if (activeId && !active) throw new Error("The open page moved or was removed. Reopen it before backing up the notebook.");
      let open = [0, 0];
      const documents = Array.from(groups, ([key, group], index) => {
        if (group.pages.size !== group.count) throw badGroup();
        if (active?.key === key) open = [index, active.index];
        return { sections: Array.from({ length: group.count }, (_, i) => group.pages.get(i)) };
      });
      const text = JSON.stringify({ format: "vanix-notebook", version: 1, notebook, open, documents });
      if (encoder.encode(text).length > MAX_NOTEBOOK_BYTES) throw tooBig();
      return text;
    },
  };
}

export async function readVanixBackup(file) {
  if (!file?.size || file.size > MAX_NOTEBOOK_BYTES) throw new Error("Choose a Vanix JSON backup up to 16 MB.");
  const text = await file.text();
  let bundle;
  try { bundle = JSON.parse(text); }
  catch { throw new Error("This is not a valid Vanix JSON backup."); }
  if (bundle?.format !== "vanix-notebook") {
    if (file.size > MAX_PAGE_BYTES) throw new Error("Choose a Vanix page backup up to 2 MB.");
    const page = readPageEnvelope(bundle);
    if ((page.data[NOTE_KEY]?.length ?? 0) <= MAX_SECTION_LENGTH) return { page };
    return { oversizedPage: page };
  }
  const { version, notebook, open, documents } = bundle;
  if (version !== 1 || typeof notebook !== "string" || !notebook.trim() || notebook.length > 80 ||
      !Array.isArray(documents) || !documents.length || documents.length > MAX_BACKUP_PAGES ||
      !Array.isArray(open) || open.length !== 2 || !open.every(index => Number.isInteger(index) && index >= 0)) {
    throw new Error("This is not a supported Vanix notebook backup.");
  }
  let count = 0;
  for (const document of documents) {
    if (!object(document) || !Array.isArray(document.sections) || !document.sections.length ||
        document.sections.length > MAX_PAGES ||
        (count += document.sections.length) > MAX_BACKUP_PAGES) throw new Error("The notebook backup has an invalid number of pages or sections.");
    for (const page of document.sections) validateNotebookPage(page);
  }
  if (!documents[open[0]]?.sections[open[1]]) throw new Error("The notebook backup has an invalid opening page.");
  return { notebook: notebook.trim(), open, documents };
}
