import { findMatches } from "./search-index.js";
import { MAX_SECTION_LENGTH, splitSections } from "./section-storage.js";
import { collectNotebookBackup, MAX_BACKUP_PAGES, MAX_PAGES, NOTE_KEY, PAGE_KEYS, readPageEnvelope,
  readVanixBackup, serializePageBackup, splitLegacyPage } from "./notebook-backup.js";

const legacy = { id: "", title: "Original page", notebook: "My notebook" };
export const LEGACY_NOTE_KEYS = ["notepatter.note.v1", "voxlekh.note.v1"];

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("vanix-notebook-library", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("pages", { keyPath: "id" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Close the older Vanix tabs and try again."));
  });
}

function read(db, id) {
  return new Promise((resolve, reject) => {
    const store = db.transaction("pages").objectStore("pages");
    const query = id ? store.get(id) : store.getAll(undefined, MAX_BACKUP_PAGES);
    query.onsuccess = () => resolve(query.result);
    query.onerror = () => reject(query.error);
  });
}

function restoredNotebookName(name, existing) {
  for (let number = 1; ; number++) {
    const suffix = number === 1 ? " (restored)" : " (restored " + number + ")";
    // Avoid cutting a surrogate pair when reserving space for the suffix.
    const prefix = name.slice(0, 80 - suffix.length).replace(/[\uD800-\uDBFF]$/u, "").trimEnd();
    const candidate = prefix + suffix;
    if (!existing.has(candidate)) return candidate;
  }
}

function insertPages(db, pages, { signal, copyNotebook } = {}) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    if (!db) throw new Error("The notebook library is unavailable.");
    const tx = db.transaction("pages", "readwrite");
    const store = tx.objectStore("pages");
    let failure;
    const cancel = () => {
      try { tx.abort(); } catch { /* The transaction finished before cancellation. */ }
    };
    signal?.addEventListener("abort", cancel, { once: true });
    function add(notebook) {
      try {
        for (const page of pages) store.add({ ...page, ...(notebook ? { notebook } : {}), revision: 1 });
      } catch (error) {
        failure = error;
        if (!signal?.aborted) tx.abort();
      }
    }
    const count = store.count();
    count.onsuccess = () => {
      // A full 101-entry backup can be recovered into an empty library.
      const limit = copyNotebook && pages.length === MAX_BACKUP_PAGES ? MAX_BACKUP_PAGES : MAX_PAGES;
      if (count.result + pages.length > limit) {
        failure = new Error(`The notebook library can hold ${limit} pages for this operation. Free enough space before importing this note.`);
        tx.abort();
      } else if (copyNotebook) {
        // Resolve the restored name in the same write transaction as the inserts.
        const names = new Set([legacy.notebook]);
        const request = store.openCursor();
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) add(restoredNotebookName(copyNotebook, names));
          else {
            names.add(cursor.value.notebook);
            cursor.continue();
          }
        };
      } else add();
    };
    tx.oncomplete = () => {
      signal?.removeEventListener("abort", cancel);
      resolve();
    };
    tx.onabort = () => {
      signal?.removeEventListener("abort", cancel);
      reject(signal?.reason || failure || tx.error || new Error("The browser could not create these pages."));
    };
  });
}

function write(db, page, { remove = false } = {}) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction("pages", "readwrite");
    const store = tx.objectStore("pages");
    let failure;
    const current = store.get(page.id);
    current.onsuccess = () => {
      if ((current.result?.revision ?? 0) !== page.revision) {
        failure = new DOMException("Another tab changed this page. Back up your edits before reopening it.", "InvalidStateError");
        tx.abort();
        return;
      }
      const put = () => store.put({ ...page, revision: page.revision + 1 });
      if (remove && page.documentId) {
        const group = new Map();
        const request = store.openCursor();
        function invalidGroup() {
          failure = new Error("This note has inconsistent sections. Back up the available sections before making changes.");
          tx.abort();
        }
        request.onsuccess = () => {
          const cursor = request.result;
          if (cursor) {
            const row = cursor.value;
            if (row.documentId === page.documentId) {
              const section = sectionInfo(row);
              if (row.notebook !== page.notebook || section.sectionCount !== page.sectionCount ||
                  group.has(section.sectionIndex) || !Number.isSafeInteger(row.revision)) {
                invalidGroup();
                return;
              }
              group.set(section.sectionIndex, row);
            }
            cursor.continue();
            return;
          }
          if (group.size !== page.sectionCount || group.get(page.sectionIndex)?.id !== page.id) {
            invalidGroup();
            return;
          }
          store.delete(page.id);
          const sectionCount = page.sectionCount - 1;
          for (const [index, row] of group) {
            if (row.id === page.id) continue;
            const record = { ...row };
            if (sectionCount > 1) {
              record.sectionIndex = index > page.sectionIndex ? index - 1 : index;
              record.sectionCount = sectionCount;
            } else {
              delete record.documentId;
              delete record.sectionIndex;
              delete record.sectionCount;
            }
            store.put({ ...record, revision: row.revision + 1 });
          }
        };
      } else if (remove) store.delete(page.id);
      else if (page.notebook === legacy.notebook && current.result?.notebook !== legacy.notebook) {
        let originalPages = 0;
        const request = store.openCursor();
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) put();
          else if (cursor.value.notebook === legacy.notebook && ++originalPages >= MAX_PAGES) {
            failure = new Error("This move would leave too many pages in the original notebook to back it up.");
            tx.abort();
          } else cursor.continue();
        };
      } else put();
    };
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(failure || tx.error || new Error("The browser could not save this page. Back up your edits."));
  });
}

function scanPages(db, visit, signal) {
  signal?.throwIfAborted();
  if (!db) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("pages");
    const request = tx.objectStore("pages").openCursor();
    let failure;
    const cancel = () => {
      try { tx.abort(); } catch { /* The transaction finished before cancellation. */ }
    };
    signal?.addEventListener("abort", cancel, { once: true });
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      try {
        signal?.throwIfAborted();
        if (visit(cursor.value) !== false) cursor.continue();
      } catch (error) {
        failure = error;
        tx.abort();
      }
    };
    tx.oncomplete = () => {
      signal?.removeEventListener("abort", cancel);
      if (signal?.aborted) reject(signal.reason);
      else resolve();
    };
    tx.onabort = () => {
      signal?.removeEventListener("abort", cancel);
      reject(failure || signal?.reason || tx.error || new Error("The browser could not read the notebook library."));
    };
  });
}

function sectionInfo(record) {
  const { documentId, sectionIndex, sectionCount } = record;
  if (typeof documentId !== "string" || !/^[a-f\d-]{36}$/u.test(documentId) ||
      !Number.isSafeInteger(sectionCount) || sectionCount < 2 || sectionCount > MAX_PAGES ||
      !Number.isSafeInteger(sectionIndex) || sectionIndex < 0 || sectionIndex >= sectionCount) return {};
  return { documentId, sectionIndex, sectionCount };
}

function summarize(record) {
  const { id, title, notebook, revision } = record;
  return { id, title, notebook, revision, ...sectionInfo(record) };
}

function resultFor(record, text, query) {
  const match = findMatches(text, query, { max: 1 })[0] || null;
  if (!match && ![record.title, record.notebook].some(value =>
    typeof value === "string" && findMatches(value, query, { max: 1 }).length)) return null;
  if (!match) return { ...summarize(record), match: null, snippet: "" };
  const start = Math.max(0, match.start - 40);
  const end = Math.min(text.length, match.end + 60);
  const slice = text.slice(start, end).replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/gu, "");
  return { ...summarize(record), match, snippet: `${start ? "…" : ""}${slice}${end < text.length ? "…" : ""}` };
}

function snapshot(storage) {
  return Object.fromEntries(PAGE_KEYS.flatMap(key => {
    try {
      const value = storage.getItem(key);
      return value === null ? [] : [[key, value]];
    } catch { throw new Error("Vanix could not read this page for backup."); }
  }));
}

export function readOriginalText(storage = localStorage) {
  const current = storage.getItem(NOTE_KEY);
  if (current !== null) return current;
  for (const key of LEGACY_NOTE_KEYS) {
    const text = storage.getItem(key);
    if (text !== null) return text;
  }
  return null;
}

let initialLibrary;
export function openInitialNotebook(report) {
  return initialLibrary ??= openNotebookLibrary(report);
}

export async function openNotebookLibrary(report) {
  const id = new URL(location.href).searchParams.get("page");
  let db, page;
  try {
    db = await openDatabase();
    if (id && /^[a-f\d-]{36}$/u.test(id)) {
      const record = await read(db, id);
      if (record && Number.isSafeInteger(record.revision)) {
        const validated = readPageEnvelope({ ...record, format: "vanix-page", version: 1 });
        page = { ...validated, id, revision: record.revision, ...sectionInfo(record) };
      }
    }
  } catch { report("The notebook library is unavailable. Your original page remains accessible."); }

  if (id && !page) {
    history.replaceState(null, "", location.pathname);
    report("This page could not be opened. Showing your original page.");
  }

  let dirty = false;
  let timer;
  let saving;
  let failure;
  async function flush() {
    clearTimeout(timer);
    if (saving) await saving;
    if (!dirty) return;
    if (failure) throw failure;
    dirty = false;
    // Freeze the snapshot while IndexedDB checks the revision.
    const payload = { ...page, data: { ...page.data } };
    saving = write(db, payload);
    try {
      await saving;
      page.revision++;
    } catch (error) {
      dirty = true;
      if (error.name === "InvalidStateError") failure = error;
      report(error.message);
      throw error;
    } finally { saving = undefined; }
    if (dirty) await flush();
  }
  function queueSave() {
    dirty = true;
    clearTimeout(timer);
    timer = setTimeout(() => { void flush().catch(() => {}); }, 150);
  }
  const storage = page ? {
    getItem(key) { return Object.hasOwn(page.data, key) ? page.data[key] : null; },
    setItem(key, value) {
      if (page.data[key] === value) return;
      page.data[key] = String(value);
      queueSave();
    },
    removeItem(key) {
      if (Object.hasOwn(page.data, key)) { delete page.data[key]; queueSave(); }
    },
  } : {
    getItem: key => localStorage.getItem(key),
    setItem: (key, value) => localStorage.setItem(key, value),
    removeItem: key => localStorage.removeItem(key),
  };

  return {
    current: page || legacy, available: Boolean(db), storage, flush,
    async list() {
      return [legacy, ...await read(db)];
    },
    oversizedPage() {
      let text;
      try { text = page ? storage.getItem(NOTE_KEY) : readOriginalText(storage); }
      catch { return null; }
      if ((text?.length ?? 0) <= MAX_SECTION_LENGTH) return null;
      const { title, notebook } = page || legacy;
      return { title, notebook, data: { ...snapshot(storage), [NOTE_KEY]: text } };
    },
    async listSummaries({ signal } = {}) {
      const summaries = [legacy];
      await scanPages(db, record => { summaries.push(summarize(record)); }, signal);
      return summaries;
    },
    async matchesRevision(id, revision) {
      if (!id) return true;
      const record = db && await read(db, id);
      return Boolean(record && record.revision === revision);
    },
    async searchPages(query, { signal, max = 50, originalText = "" } = {}) {
      signal?.throwIfAborted();
      if (typeof query !== "string" || !query.trim()) return [];
      const cap = Number.isSafeInteger(max) ? Math.min(50, Math.max(0, max)) : 50;
      if (!cap) return [];
      const results = [];
      const original = resultFor(legacy, originalText, query);
      if (original) results.push(original);
      if (results.length < cap) await scanPages(db, record => {
        const text = record.data?.[NOTE_KEY];
        const result = resultFor(record, typeof text === "string" ? text : "", query);
        if (result) results.push(result);
        return results.length < cap;
      }, signal);
      return results;
    },
    async create({ title, notebook, data = {} }) {
      if ((data[NOTE_KEY]?.length ?? 0) > MAX_SECTION_LENGTH) {
        throw new Error("This page exceeds the editable text limit. Open it as sections.");
      }
      const id = crypto.randomUUID();
      await insertPages(db, [{ id, title, notebook, data }]);
      return id;
    },
    async createSections({ title, notebook, text, signal }) {
      signal?.throwIfAborted();
      const sections = splitSections(text);
      const documentId = sections.length > 1 ? crypto.randomUUID() : null;
      const labels = readPageEnvelope({ format: "vanix-page", version: 1, title, notebook, data: {} });
      const pages = sections.map((section, sectionIndex) => ({
        id: crypto.randomUUID(), title: labels.title, notebook: labels.notebook, data: { [NOTE_KEY]: section },
        ...(documentId ? { documentId, sectionIndex, sectionCount: sections.length } : {}),
      }));
      await insertPages(db, pages, { signal });
      return pages[0].id;
    },
    async sections() {
      if (!page?.documentId) return [page ? summarize(page) : legacy];
      const sections = [];
      await scanPages(db, record => {
        if (record.documentId === page.documentId && sectionInfo(record).documentId) sections.push(summarize(record));
      });
      return sections.sort((a, b) => a.sectionIndex - b.sectionIndex);
    },
    async documentText(currentText) {
      if (!page?.documentId) return currentText ?? storage.getItem(NOTE_KEY) ?? "";
      const sections = new Map();
      await scanPages(db, record => {
        const metadata = sectionInfo(record);
        if (metadata.documentId !== page.documentId) return;
        const saved = record.data?.[NOTE_KEY];
        if (metadata.sectionCount !== page.sectionCount || sections.has(metadata.sectionIndex) ||
            !record.data || typeof record.data !== "object" || Array.isArray(record.data) ||
            (saved !== undefined && typeof saved !== "string")) {
          throw new Error("A section is inconsistent. Download the available sections individually.");
        }
        sections.set(metadata.sectionIndex, (record.id === page.id ? currentText ?? saved : saved) ?? "");
      });
      if (sections.size !== page.sectionCount) {
        throw new Error("A section is missing. Download the available sections individually.");
      }
      return Array.from({ length: page.sectionCount }, (_, index) => sections.get(index)).join("");
    },
    async rename(title, notebook) {
      if (page?.documentId && page.notebook !== notebook) {
        throw new Error("This page is part of a multi-section note. Its sections must stay in the same notebook.");
      }
      await flush();
      await write(db, { ...page, title, notebook });
      Object.assign(page, { title, notebook, revision: page.revision + 1 });
    },
    async remove() {
      await flush();
      await write(db, page, { remove: true });
    },
    export(edits = {}) {
      const { title, notebook } = page || legacy;
      return serializePageBackup(title, notebook, { ...snapshot(storage), ...edits });
    },
    async exportNotebook() {
      await flush();
      const current = page || legacy;
      const backup = collectNotebookBackup(current.notebook, current.id);
      if (current.notebook === legacy.notebook) {
        const data = snapshot(localStorage);
        if (!Object.hasOwn(data, NOTE_KEY)) {
          const oldText = LEGACY_NOTE_KEYS.map(key => localStorage.getItem(key)).find(value => value !== null);
          if (oldText !== undefined) data[NOTE_KEY] = oldText;
        }
        if (Object.keys(data).length) backup.add({ ...legacy, data });
      }
      await scanPages(db, record => backup.add(record));
      return backup.serialize();
    },
    async restore(file) {
      const backup = await readVanixBackup(file);
      if (backup.page) return this.create(backup.page);
      if (backup.oversizedPage) return this.recoverSections(backup.oversizedPage);
      return this.restoreDocuments(backup);
    },
    async recoverSections(pageToSplit) {
      return this.restoreDocuments({
        notebook: pageToSplit.notebook,
        documents: [{ sections: splitLegacyPage(pageToSplit) }],
        open: [0, 0],
      });
    },
    async restoreDocuments(backup) {
      const documents = backup.documents.map(({ sections }) => {
        const documentId = sections.length > 1 ? crypto.randomUUID() : null;
        return sections.map(({ title, data }, sectionIndex) => ({
          id: crypto.randomUUID(), title, data,
          ...(documentId ? { documentId, sectionIndex, sectionCount: sections.length } : {}),
        }));
      });
      await insertPages(db, documents.flat(), { copyNotebook: backup.notebook });
      return documents[backup.open[0]][backup.open[1]].id;
    },
  };
}

export function setupLibraryMenu(library, ui, saveBeforeLeaving, download, report) {
  ui.title.value = library.current.id ? library.current.title : "";
  ui.notebook.value = library.current.notebook;
  ui.rename.disabled = ui.remove.disabled = !library.current.id;
  if (library.current.documentId) ui.remove.textContent = "Delete section";
  for (const control of [ui.add, ui.import, ui.exportNotebook]) control.disabled = !library.available;
  function showBackupScope(notebook) {
    ui.backupScope.textContent = notebook + " · up to 16 MB. Includes saved transcripts and drafts.";
  }
  showBackupScope(library.current.notebook);

  let busy = false;
  function go(id) {
    const next = new URL(location.href);
    next.search = id ? "?page=" + encodeURIComponent(id) : "";
    location.assign(next);
  }
  async function run(action) {
    if (busy) return;
    busy = true;
    try { await action(); }
    catch (error) { report(error?.message || "Could not finish the page action."); }
    finally { busy = false; }
  }
  function details(isNew = false) {
    const enteredTitle = ui.title.value.trim();
    const title = isNew && (!enteredTitle || enteredTitle === library.current.title) ? "Untitled page" : enteredTitle;
    if (!title) throw new Error("Enter a page title.");
    return { title, notebook: ui.notebook.value.trim() || "My notebook" };
  }
  let searchTimer;
  let searchController;
  function stopSearch() {
    clearTimeout(searchTimer);
    searchController?.abort();
  }
  function searchStatus(message) {
    if (ui.searchStatus) ui.searchStatus.textContent = message;
  }
  function render(pages, query) {
    ui.list.replaceChildren();
    const groups = new Map();
    for (const page of pages) {
      const key = page.documentId || page.id;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(page);
    }
    const ordered = Array.from(groups.values()).flatMap(group =>
      group.sort((a, b) => (a.sectionIndex || 0) - (b.sectionIndex || 0)));
    for (const page of ordered) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = page.notebook + " / " + page.title;
      if (page.documentId) button.append(` · Section ${page.sectionIndex + 1} of ${page.sectionCount}`);
      if (page.snippet) {
        const snippet = document.createElement("span");
        snippet.className = "library-search-snippet";
        snippet.textContent = page.snippet;
        button.append(snippet);
      }
      button.disabled = page.id === library.current.id;
      button.addEventListener("click", () => void run(async () => {
        await saveBeforeLeaving();
        if (query && !await library.matchesRevision(page.id, page.revision)) {
          refreshPages();
          throw new Error("That search result changed. Choose it again from the refreshed results.");
        }
        ui.beforeResultOpen?.(page, query);
        go(page.id);
      }));
      ui.list.append(button);
    }
  }
  function refreshPages(delay = 0) {
    stopSearch();
    if (!ui.menu.open) return;
    const query = ui.search.value.trim();
    const controller = new AbortController();
    searchController = controller;
    ui.list.replaceChildren();
    searchStatus(query ? "Searching saved pages…" : "Loading saved pages…");
    searchTimer = setTimeout(async () => {
      try {
        const pages = query ? await library.searchPages(query, {
          signal: controller.signal, originalText: ui.readOriginal() || "",
        }) : await library.listSummaries({ signal: controller.signal });
        if (controller.signal.aborted || !ui.menu.open) return;
        render(pages, query);
        searchStatus(query ? (pages.length === 50 ? "Showing the first 50 matching pages." :
          `${pages.length} matching ${pages.length === 1 ? "page" : "pages"}.`) : "");
      } catch (error) {
        if (!controller.signal.aborted) searchStatus(error.message || "Saved pages could not be read.");
      }
    }, delay);
  }
  ui.menu.addEventListener("toggle", () => {
    if (ui.menu.open) refreshPages();
    else stopSearch();
  });
  ui.search.addEventListener("input", () => refreshPages(100));
  ui.add.addEventListener("click", () => void run(async () => {
    const inputs = details(true);
    await saveBeforeLeaving();
    go(await library.create(inputs));
  }));
  ui.rename.addEventListener("click", () => void run(async () => {
    const { title, notebook } = details();
    await saveBeforeLeaving();
    await library.rename(title, notebook);
    refreshPages();
    ui.name.textContent = title;
    showBackupScope(notebook);
    report("Page renamed.");
  }));
  ui.remove.addEventListener("click", () => void run(async () => {
    const message = library.current.documentId ? "Delete this section and its local contents? The remaining sections will be kept." :
      "Delete this page and its local contents?";
    if (!confirm(message)) return;
    await saveBeforeLeaving();
    await library.remove();
    go("");
  }));
  ui.export.addEventListener("click", () => {
    try { download(library.export(ui.getBackupEdits?.()), "vanix-page.json", "application/json"); }
    catch (error) { report(error.message); }
  });
  ui.exportNotebook.addEventListener("click", () => void run(async () => {
    report("Preparing notebook backup…");
    await saveBeforeLeaving();
    download(await library.exportNotebook(), "vanix-notebook.json", "application/json");
    report("Notebook backup downloaded. Keep it somewhere private.");
  }));
  ui.import.addEventListener("change", () => {
    const file = ui.import.files?.[0];
    ui.import.value = "";
    if (file) void run(async () => { await saveBeforeLeaving(); go(await library.restore(file)); });
  });
  if (library.current.id) ui.name.textContent = library.current.title;
}
