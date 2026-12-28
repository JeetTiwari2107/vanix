
import { setupRecorder } from "./recorder.js";
import { anchorResult, analyzeBuiltIn, analysisCsv, MAX_NOTE } from "./analysis.js";
import { renderResult } from "./render-results.js";
import { createReader, translateLocal } from "./language-tools.js";
import { wireAudioFileRecording } from "./audio-file-recording.js";
import { createDictationOutput } from "./dictation-output.js";
import { planSearchReplacement, setupNotebookEditor } from "./notebook-editor.js";
import { LEGACY_NOTE_KEYS, openInitialNotebook, readOriginalText, setupLibraryMenu } from "./notebook-library.js";
import { PAGE_KEYS } from "./notebook-backup.js";
import { setupStickyNotes } from "./sticky-notes.js";
import { setInkCursor, setupPageInk } from "./page-ink.js";
import { readLocalText } from "./text-import.js";
import { findMatches } from "./search-index.js";
import { MAX_DOCUMENT_IMPORT_LENGTH } from "./section-storage.js";
import { readDraft, writeDraft, DRAFT_KEY, MAX_DRAFT_SEGMENTS } from "./capture-draft.js";

const byId = id => document.getElementById(id);
const editor = byId("transcript");
const transcript = setupNotebookEditor(editor, MAX_NOTE, () => {
  byId("note-status").textContent = "This page reached its text limit. Add a new page to continue.";
});
const prompt = byId("analysis-prompt");
const form = byId("analysis-form");
const resultPanel = byId("analysis-result");
const status = byId("analysis-status");
const noteStatus = byId("note-status");
const library = await openInitialNotebook(message => { noteStatus.textContent = message; });
const previousSaveKeys = library.current.id ? [] : LEGACY_NOTE_KEYS;
const originalSnapshot = new Map();
if (!library.current.id) {
  for (const key of [...PAGE_KEYS, ...LEGACY_NOTE_KEYS]) {
    try { originalSnapshot.set(key, library.storage.getItem(key)); }
    catch { /* A failed read must not be treated as an empty saved field. */ }
  }
}
const pageStorage = library.current.id ? library.storage : {
  getItem: key => library.storage.getItem(key),
  setItem(key, value) {
    library.storage.setItem(key, value);
    originalSnapshot.set(key, String(value));
  },
  removeItem(key) {
    library.storage.removeItem(key);
    originalSnapshot.set(key, null);
  },
};
const saveKey = "vanix.note.v1";
const formatKey = "vanix.note-format.v1";
const sourceKey = "vanix.page-source.v1";
const studyKey = "vanix.study-source.v1";
const initialText = library.current.id ? pageStorage.getItem(saveKey) :
  originalSnapshot.get(saveKey) ?? previousSaveKeys.map(key => originalSnapshot.get(key)).find(text => text != null);
// The original page may have changed between startup and this module loading.
if ((initialText?.length ?? 0) > MAX_NOTE) throw new Error("The saved page requires recovery.");
const wordCounter = new Intl.NumberFormat();
const examples = {
  extract: "Extract names and count them",
  mindmap: "Map the main topics",
  chart: "Compare the values",
  diagram: "Show the steps in order",
  outline: "Organize the note",
  highlights: "Find explicitly marked key passages",
};
const actionLabels = { extract: "Create tables", mindmap: "Create mind map", chart: "Create graph", diagram: "Create diagram", outline: "Create outline", highlights: "Find highlights" };
const emptyResult = {
  extract: "No matching entries found.",
  mindmap: "No matching topics found.",
  chart: "No matching numeric measurements found. Try a clear label and value such as “March visits: 42”.",
  outline: "No text to organize.",
  highlights: "Add labels such as Definition, Formula or Key point to find those passages here.",
  diagram: "No ordered steps found. Try explicit phrases such as “First” and “Then”.",
};
const sample = [
  "Project: Community workshop planning",
  "Names: Meera Shah, Kabir, Aisha and Ravi",
  "Places: Pune and New Delhi",
  "Attendance: January 24 people",
  "Attendance: February 31 people",
  "Attendance: March 42 people",
  "Venue: A room for a hands-on demo and a follow-up discussion",
  "Equipment: Two microphones, a projector and a spare cable",
  "तारीख: 15 जुलाई",
  "First, reserve the training room.",
  "Then, send the agenda to participants.",
  "Next, confirm the equipment is ready.",
  "Finally, collect feedback and plan the next session.",
].join("\n");
let result;
let hasSavedNote = false;
let activeCapture;
let recentSegments = [];
let recovered;
let translationOperation;
let saveTimer;
let lastSavedText = null;
let lastSavedFormatting = null;
let stickyCount = 0;
let mapSource;
let readerState = "stopped";
const reader = createReader({ onState(state) {
  readerState = state;
  byId("pause-reading").hidden = byId("stop-reading").hidden = state !== "playing" && state !== "paused";
  byId("pause-reading").textContent = state === "paused" ? "Resume" : "Pause";
  if (state === "error") noteStatus.textContent = "The local voice stopped unexpectedly.";
} });

function changeStatus(message, isError = false) {
  status.textContent = message;
  status.toggleAttribute("data-error", isError);
}

function showResult(next) {
  result = next;
  renderResult(resultPanel, next || { groups: [] }, selectEvidence, group => {
    download(analysisCsv({ groups: [group] }), "vanix-table.csv", "text/csv;charset=utf-8");
  });
  const available = Boolean(next?.groups.length);
  byId("page-results").hidden = !available;
  byId("download-analysis").hidden = !available;
  byId("print-analysis").hidden = !available;
  byId("download-csv").hidden = !available || next.mode !== "extract";
}

function savePage() {
  const text = transcript.value;
  if (text.length > MAX_NOTE) throw new Error("This page exceeds the editable text limit. Download your text before leaving.");
  const marks = transcript.marks();
  const formatting = marks.length ? JSON.stringify({ version: 2, text, marks }) : null;
  pageStorage.setItem(saveKey, text);
  lastSavedText = text;
  if (formatting !== null) pageStorage.setItem(formatKey, formatting);
  else pageStorage.removeItem(formatKey);
  lastSavedFormatting = formatting;
}

function savedPageChanged() {
  return pageStorage.getItem(saveKey) !== lastSavedText ||
    pageStorage.getItem(formatKey) !== lastSavedFormatting ||
    previousSaveKeys.some(key => pageStorage.getItem(key) !== originalSnapshot.get(key));
}

function persistPendingText() {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  if (!transcript.value && lastSavedText === null && initialText == null) return Promise.resolve();
  try {
    if (savedPageChanged()) {
      noteStatus.textContent = "Another tab saved this notebook. Back up your edits before reopening it.";
      return Promise.resolve();
    }
    savePage();
    return library.flush().then(() => {
      hasSavedNote = true;
      updateClearControl();
      if (!activeCapture) noteStatus.textContent = "Saved on this device.";
    }).catch(error => {
      noteStatus.textContent = error?.message || "Could not save here. Back up the page to keep a copy.";
    });
  } catch (error) {
    noteStatus.textContent = error?.message || "Could not save here. Back up the page to keep a copy.";
    return Promise.resolve();
  }
}

function autosave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(persistPendingText, 450);
}

window.addEventListener("pagehide", () => {
  if (saveTimer && !transcript.composing) void persistPendingText();
});

function updateClearControl() {
  byId("clear-note").disabled = !hasSavedNote && !transcript.value && !stickyCount;
}

function noteChanged(scheduleSave = true) {
  const text = transcript.value;
  if (findState && text !== findState.text) clearReplacementPreview();
  const words = text.match(/\S+/gu)?.length || 0;
  byId("note-size").textContent = wordCounter.format(words) + (words === 1 ? " word" : " words");
  byId("copy-note").disabled = byId("export-note").disabled = byId("save-note").disabled = !text.trim();
  updateClearControl();
  if (scheduleSave) noteStatus.textContent = "";
  invalidateAnalysis("Transcript changed. Run analysis again.");
  if (mapSource !== undefined) byId("page-map-status").textContent = mapSource === text ? "" :
    "The note changed. This map still uses the earlier text.";
  if (scheduleSave) autosave();
}

function invalidateAnalysis(message) {
  if (result) {
    showResult(null);
    changeStatus(message);
  }
}

function checkpoint() {
  if (!activeCapture || !recentSegments.length) return;
  try { writeDraft(pageStorage, { text: transcript.value, segments: recentSegments, sessionId: activeCapture }); }
  catch { noteStatus.textContent = "This browser could not save a recovery draft. Save or download the note."; }
}

function appendText(text, separator = "\n\n") {
  const before = transcript.value;
  const joiner = before.trim() && !/\s$/u.test(before) ? separator : "";
  if (before.length + joiner.length + text.length > MAX_NOTE) {
    noteStatus.textContent = "The note reached its text limit. The latest recognized text remains available in the raw transcript.";
    return false;
  }
  transcript.append(joiner + text);
  noteChanged();
  return true;
}

function insertTranscript(text, original = text) {
  byId("raw-text").textContent = original;
  byId("raw-note").hidden = false;
  try { pageStorage.setItem(sourceKey, original); } catch {}
  if (text) appendText(text);
}

function showRaw() {
  byId("raw-text").textContent = recentSegments.map(segment => {
    const second = Math.floor((segment.startMs || 0) / 1000);
    const time = Math.floor(second / 60) + ":" + String(second % 60).padStart(2, "0");
    return "[" + time + "] " + (segment.text || "[" + segment.reason + "]");
  }).join("\n");
  byId("raw-note").hidden = !recentSegments.length;
  if (recentSegments.length) try {
    pageStorage.setItem(sourceKey, byId("raw-text").textContent);
  } catch { /* The live draft may still be available. */ }
}

function onLive(event) {
  const draft = byId("live-draft");
  if (event.type === "started") {
    activeCapture = event.sessionId;
    recentSegments = [];
    showRaw();
  }
  if (event.type === "provisional") {
    draft.textContent = event.text;
    draft.hidden = false;
  }
  if (event.type === "source" || event.type === "gap") {
    recentSegments.push(event);
    if (recentSegments.length > MAX_DRAFT_SEGMENTS) recentSegments.shift();
    showRaw();
    checkpoint();
  }
  if (event.type === "final" || event.type === "gap") {
    draft.hidden = true;
    if (event.type === "final" && !appendText(event.text, " ")) {
      byId("pause-record").click();
    }
    checkpoint();
  }
  if (event.type === "stopped") {
    draft.hidden = true;
    checkpoint();
    activeCapture = undefined;
  }
}

function selectEvidence(quote, range) {
  if (!range || transcript.value.slice(range.start, range.end) !== quote) {
    noteStatus.textContent = "The note changed. Analyze it again to locate that quote.";
    return;
  }
  transcript.focus();
  transcript.setSelectionRange(range.start, range.end);
  noteStatus.textContent = "Source quote selected.";
}

const findTools = byId("find-tools");
const replaceValue = byId("replace-value");
const replaceMessage = byId("replace-message");
let findState;
let replacementPreview;
let replacementUndo;

function clearReplacementPreview() {
  replacementPreview = undefined;
  byId("replace-one").disabled = byId("replace-all").disabled = true;
}

function refreshFind(query, caseSensitive, direction = 0) {
  const text = transcript.value;
  if (!findState || findState.text !== text || findState.query !== query || findState.caseSensitive !== caseSensitive) {
    findState = { text, query, caseSensitive, matches: findMatches(text, query, { caseSensitive }), index: 0 };
  } else if (findState.matches.length && direction) {
    const count = findState.matches.length;
    findState.index = (findState.index + direction + count) % count;
  }
  clearReplacementPreview();
  replaceMessage.textContent = "";
  findTools.hidden = false;
  const { matches, index } = findState;
  byId("find-prev").disabled = byId("find-next").disabled = !matches.length;
  byId("replace-preview").disabled = !matches.length;
  byId("find-count").textContent = matches.length
    ? String(index + 1) + " of " + matches.length + (matches.length === 500 ? "+" : "")
    : "No matches in this section.";
  if (!matches.length) return;
  const { start, end } = matches[index];
  transcript.focus();
  transcript.setSelectionRange(start, end);
  const selected = document.getSelection();
  if (!selected?.rangeCount) return;
  const box = selected.getRangeAt(0).getBoundingClientRect();
  const toolbar = document.querySelector(".app-chrome").getBoundingClientRect();
  if (box.top < toolbar.bottom || box.bottom > window.innerHeight) {
    window.scrollBy(0, box.top - Math.max(toolbar.bottom, window.innerHeight / 2));
  }
}

function currentFind(direction = 0) {
  if (findState) refreshFind(findState.query, findState.caseSensitive, direction);
}

function applyReplacement(all) {
  const preview = replacementPreview;
  const current = transcript.value;
  if (!preview || current !== preview.state.text || transcript.composing ||
      replaceValue.value !== preview.value || (all && preview.state.matches.length === 500)) {
    clearReplacementPreview();
    replaceMessage.textContent = "The section or preview changed. Preview again.";
    return;
  }
  const matches = all ? preview.state.matches : [preview.state.matches[preview.state.index]];
  const previousMarks = transcript.marks();
  const result = planSearchReplacement(current, previousMarks, matches, preview.value);
  if (result.text.length > MAX_NOTE) {
    replaceMessage.textContent = "The replacement would exceed this section’s text limit.";
    return;
  }
  transcript.restore(result.text, result.marks);
  replacementUndo = { before: current, beforeMarks: previousMarks, after: result.text, afterMarks: result.marks };
  noteChanged();
  currentFind();
  byId("replace-undo").disabled = false;
  replaceMessage.textContent = matches.length === 1 ? "Replaced 1 match." : "Replaced " + matches.length + " matches.";
}

function download(content, filename, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

setupRecorder({
  mic: byId("record"), status: byId("record-status"), language: byId("speech-language"),
  file: byId("audio-file"), output: byId("dictation-output"), cancel: byId("cancel-record"), live: byId("live-capture"),
  meter: byId("mic-level"), time: byId("mic-time"), detected: byId("detected-languages"),
  pause: byId("pause-record"), pauseCaption: byId("pause-caption"), noise: byId("noise-reduction"),
}, insertTranscript, onLive, { output: createDictationOutput(), prepareOnRecord: true, beforeStart() {
  if (fileRecordingActive()) throw new Error("Stop the audio recording before starting dictation.");
  reader.stop();
} });

const notebookChrome = document.querySelector(".app-chrome");
const measureNotebookChrome = () => {
  notebookChrome.parentElement.style.setProperty("--notebook-chrome-height",
    notebookChrome.getBoundingClientRect().height + "px");
};
measureNotebookChrome();
new ResizeObserver(measureNotebookChrome).observe(notebookChrome);
const speechSource = byId("speech-language");
const speechOutput = byId("dictation-output");
function showSpeechSetting() {
  const labels = { "": "Auto", "auto-hi": "Auto", hi: "Hindi", en: "English", "hi-enhanced": "Hindi+" };
  const summary = byId("speech-setting-summary");
  const input = speechSource.selectedOptions[0].textContent;
  const output = speechOutput.selectedOptions[0].textContent;
  summary.textContent = labels[speechSource.value] || "Auto";
  const description = "Speech settings: input " + input + ", output " + output;
  summary.setAttribute("aria-label", description);
  summary.title = description;
  byId("speech-setting-hint").textContent = speechSource.value === "hi-enhanced" ?
    "Uses the Hindi-tuned model. Processing can lag and mixed-language speech may need corrections." :
    speechSource.value === "auto-hi" ? "Detects Hindi and English, with a Hindi preference when unclear." :
    speechSource.value ? "Recognizes " + input + " using Whisper Base." : "Detects Hindi and English automatically.";
}
speechSource.addEventListener("change", showSpeechSetting);
speechOutput.addEventListener("change", showSpeechSetting);
showSpeechSetting();

const stickyNotes = setupStickyNotes({
  board: byId("sticky-board"), addButton: byId("add-sticky-note"), status: noteStatus,
  template: byId("sticky-template"), storage: () => pageStorage,
  onChange(count) { stickyCount = count; updateClearControl(); },
});

byId("sample").disabled = false;
byId("analyze").disabled = false;

try {
  lastSavedText = library.current.id ? pageStorage.getItem(saveKey) : originalSnapshot.get(saveKey) ?? null;
  const saved = initialText;
  hasSavedNote = typeof saved === "string";
  transcript.value = saved || "";
  try {
    lastSavedFormatting = library.current.id ? pageStorage.getItem(formatKey) : originalSnapshot.get(formatKey) ?? null;
    const formatting = JSON.parse(lastSavedFormatting || "null");
    if (formatting?.text === saved && Array.isArray(formatting.marks) && formatting.marks.length <= MAX_NOTE) {
      transcript.restore(saved, formatting.marks);
    }
  } catch { /* Preserve plain text when formatting metadata is unavailable. */ }
  const original = pageStorage.getItem(sourceKey);
  if (original) {
    byId("raw-text").textContent = original.slice(0, MAX_NOTE);
    byId("raw-note").hidden = false;
  }
  recovered = readDraft(pageStorage, MAX_NOTE);
  byId("recovery").hidden = !recovered || recovered.text === transcript.value;
}
catch { /* The notebook is usable without browser storage. */ }
noteChanged(false);
editor.addEventListener("input", event => {
  if (!event.isComposing && !transcript.composing) { noteChanged(); checkpoint(); }
});
editor.addEventListener("compositionend", () => { noteChanged(); checkpoint(); });
byId("recover-draft").addEventListener("click", () => {
  if (!recovered || (transcript.value && !window.confirm("Replace the current text with the recovered draft?"))) return;
  transcript.value = recovered.text;
  recentSegments = recovered.segments.slice(-MAX_DRAFT_SEGMENTS);
  showRaw();
  byId("recovery").hidden = true;
  noteChanged();
});
byId("discard-draft").addEventListener("click", () => {
  if (!window.confirm("Discard the recovered text?")) return;
  try {
    pageStorage.removeItem(DRAFT_KEY);
    recovered = undefined;
    byId("recovery").hidden = true;
  } catch { noteStatus.textContent = "Could not remove the local recovery draft."; }
});
byId("sample").addEventListener("click", () => {
  if (transcript.value.trim() && !window.confirm("Replace the current transcript with the sample?")) return;
  byId("sample").closest("details").open = false;
  transcript.value = sample;
  noteChanged();
  transcript.focus();
});
byId("save-note").addEventListener("click", async () => {
  try {
    if (savedPageChanged()) {
      noteStatus.textContent = "Another tab saved this page. Back up your edits before reopening it.";
      return;
    }
    flushStickyEdits();
    savePage();
    if (!activeCapture) pageStorage.removeItem(DRAFT_KEY);
    // Keep the original legacy values available for rollback.
    await library.flush();
    hasSavedNote = true;
    byId("clear-note").disabled = false;
    noteStatus.textContent = "Saved in this browser.";
  } catch (error) {
    noteStatus.textContent = error?.name === "InvalidStateError" ? error.message :
      "Browser storage is unavailable. Download the note to keep a copy.";
  }
});
byId("clear-note").addEventListener("click", async () => {
  if (!window.confirm("Clear this transcript, sticky notes and the saved copy from this browser? Downloaded copies are not deleted.")) return;
  if (!library.current.id) {
    try {
      if ([...PAGE_KEYS, ...LEGACY_NOTE_KEYS].some(key => pageStorage.getItem(key) !== originalSnapshot.get(key))) {
        noteStatus.textContent = "Another tab changed this page. Reopen it before clearing its saved contents.";
        return;
      }
    } catch {
      noteStatus.textContent = "Vanix could not verify the saved page. Reopen it before clearing.";
      return;
    }
  }
  clearTimeout(saveTimer);
  const inkCleared = clearInk();
  const stickyCleared = stickyNotes.clear();
  const mapCleared = removeMap();
  let savedCleared = false;
  try {
    previousSaveKeys.forEach(key => pageStorage.removeItem(key));
    pageStorage.removeItem(saveKey);
    pageStorage.removeItem(formatKey);
    pageStorage.removeItem(sourceKey);
    pageStorage.removeItem(studyKey);
    pageStorage.removeItem(DRAFT_KEY);
    savedCleared = inkCleared && stickyCleared && mapCleared;
    lastSavedText = null;
    lastSavedFormatting = null;
    hasSavedNote = false;
  } catch { /* Clearing the visible note must still work when storage is blocked. */ }
  activeCapture = recovered = undefined;
  textImport?.abort();
  resetTranslation();
  reader.stop();
  if (!byId("cancel-record").hidden) byId("cancel-record").click();
  recentSegments = [];
  byId("recovery").hidden = true;
  transcript.value = "";
  byId("raw-text").textContent = "";
  byId("raw-note").hidden = true;
  byId("search-query").value = "";
  findState = replacementUndo = undefined;
  findTools.hidden = true;
  clearReplacementPreview();
  byId("replace-undo").disabled = true;
  replaceValue.value = replaceMessage.textContent = "";
  prompt.value = "";
  noteChanged();
  byId("clear-note").closest("details").open = false;
  noteStatus.textContent = "Checking saved copy…";
  transcript.focus();
  try { await library.flush(); }
  catch { savedCleared = false; }
  noteStatus.textContent = savedCleared ? "Current and saved note cleared from this browser." :
    "Current note cleared. A saved copy could not be removed or verified. Reopen the page and check before relying on deletion.";
});
byId("copy-note").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(transcript.value);
    noteStatus.textContent = "Transcript copied.";
  } catch {
    transcript.focus();
    transcript.select();
    noteStatus.textContent = "Transcript selected. Copy it using your browser.";
  }
});
byId("export-note").addEventListener("click", () => download(transcript.value, "vanix-transcript.txt", "text/plain;charset=utf-8"));
byId("search-note").addEventListener("submit", event => {
  event.preventDefault();
  const query = byId("search-query").value;
  if (!query.trim()) return;
  findState = undefined;
  byId("search-note").closest("details").open = false;
  refreshFind(query, byId("search-case").checked);
});
byId("find-prev").addEventListener("click", () => currentFind(-1));
byId("find-next").addEventListener("click", () => currentFind(1));
byId("find-close").addEventListener("click", () => {
  findTools.hidden = true;
  clearReplacementPreview();
  transcript.focus();
});
replaceValue.addEventListener("input", clearReplacementPreview);
byId("replace-preview").addEventListener("click", () => {
  if (!findState || findState.text !== transcript.value) currentFind();
  const match = findState?.matches[findState.index];
  if (!match) return;
  const value = replaceValue.value;
  replacementPreview = { state: findState, value };
  const original = findState.text.slice(match.start, match.end);
  replaceMessage.textContent = value ? `“${original}” → “${value}”` : `Remove “${original}”.`;
  byId("replace-one").disabled = false;
  byId("replace-all").disabled = findState.matches.length === 500;
});
byId("replace-one").addEventListener("click", () => applyReplacement(false));
byId("replace-all").addEventListener("click", () => applyReplacement(true));
byId("replace-undo").addEventListener("click", () => {
  const undo = replacementUndo;
  if (!undo || transcript.composing || transcript.value !== undo.after ||
      JSON.stringify(transcript.marks()) !== JSON.stringify(undo.afterMarks)) {
    replaceMessage.textContent = "The section changed after the replacement.";
    return;
  }
  transcript.restore(undo.before, undo.beforeMarks);
  replacementUndo = undefined;
  byId("replace-undo").disabled = true;
  noteChanged();
  currentFind();
  replaceMessage.textContent = "Replacement undone.";
});

const currentMode = () => new FormData(form).get("mode");
function updateMode() {
  invalidateAnalysis("Output changed. Create a new result.");
  const mode = currentMode();
  const tables = mode === "extract";
  prompt.placeholder = tables ? "Names, places, tasks, or a field from your note" : examples[mode];
  prompt.value = "";
  prompt.disabled = mode === "outline" || mode === "highlights";
  byId("analyze").textContent = actionLabels[mode];
  byId("example-prompt").hidden = prompt.disabled;
  byId("example-prompt").textContent = tables ? "Names" : "Use example";
  byId("quick-places").hidden = byId("quick-actions").hidden = !tables;
}
form.querySelectorAll("input[name=mode]").forEach(radio => radio.addEventListener("change", updateMode));
prompt.addEventListener("input", () => invalidateAnalysis("Request changed. Create a new result."));
function runPreset(request) {
  prompt.value = request;
  form.requestSubmit();
}
byId("example-prompt").addEventListener("click", () => runPreset(examples[currentMode()]));
byId("quick-places").addEventListener("click", () => runPreset("Extract places"));
byId("quick-actions").addEventListener("click", () => runPreset("Extract action items"));
function buildStudyOutput(note, mode, request, start) {
  const next = analyzeBuiltIn(note, request, mode);
  const anchored = anchorResult(next, note);
  if (start) for (const group of anchored.groups) for (const entry of group.entries) {
    entry.evidence.start += start;
    entry.evidence.end += start;
  }
  showResult(anchored);
  changeStatus([anchored.groups.length ? "" : emptyResult[mode], next.note].filter(Boolean).join(" "));
  return anchored.groups.length > 0;
}

form.addEventListener("submit", event => {
  event.preventDefault();
  const selection = byId("analyze-selection").checked;
  const start = selection ? transcript.selectionStart : 0;
  const note = selection ? transcript.value.slice(start, transcript.selectionEnd) : transcript.value;
  if (selection && !note.trim()) {
    changeStatus("Select some text in the note first.", true);
    transcript.focus();
    return;
  }
  if (!note.trim()) {
    changeStatus("Record, paste, or type a transcript first.", true);
    transcript.focus();
    return;
  }
  const mode = currentMode();
  try {
    const request = prompt.value.trim();
    if (buildStudyOutput(note, mode, request, start)) {
      try { pageStorage.setItem(studyKey, JSON.stringify({ mode, request, start, note })); }
      catch { changeStatus("Result created. The browser could not save it with the page.", true); }
    }
  } catch { changeStatus("Could not create the output. Your note is still here.", true); }
});
try {
  const saved = JSON.parse(pageStorage.getItem(studyKey) || "null");
  if (saved && Object.hasOwn(actionLabels, saved.mode) &&
      typeof saved.request === "string" && saved.request.length <= 500 &&
      Number.isInteger(saved.start) && saved.start >= 0 &&
      typeof saved.note === "string" && saved.note.length <= MAX_NOTE) {
    if (transcript.value.slice(saved.start, saved.start + saved.note.length) === saved.note) {
      form.querySelector('[value="' + saved.mode + '"]').checked = true;
      updateMode();
      prompt.value = saved.request;
      buildStudyOutput(saved.note, saved.mode, saved.request, saved.start);
    } else {
      changeStatus("The source for the saved result changed. Create a new result to verify the evidence.");
    }
  }
} catch { /* Invalid saved study data is not rendered. */ }
byId("download-analysis").addEventListener("click", () => {
  if (result) download(JSON.stringify(result, null, 2), "vanix-" + result.mode + ".json", "application/json");
});
byId("download-csv").addEventListener("click", () => {
  if (result?.mode === "extract") download(analysisCsv(result), "vanix-tables.csv", "text/csv;charset=utf-8");
});
const sketchesOpenedForPrint = new Set();
window.addEventListener("beforeprint", () => {
  byId("print-title").textContent = library.current.id ? byId("notebook-title").textContent : "Vanix notebook";
  if (document.body.dataset.printMode === "analysis") return;
  for (const sketch of document.querySelectorAll(".sticky-sketch:not([open])")) {
    if (!sketch.querySelector("polyline")) continue;
    sketchesOpenedForPrint.add(sketch);
    sketch.open = true;
  }
});
window.addEventListener("afterprint", () => {
  for (const sketch of sketchesOpenedForPrint) sketch.open = false;
  sketchesOpenedForPrint.clear();
  delete document.body.dataset.printMode;
});
byId("print-note").addEventListener("click", () => {
  byId("note-menu").open = false;
  document.body.dataset.printMode = "note";
  window.print();
});
byId("print-analysis").addEventListener("click", () => {
  document.body.dataset.printMode = "analysis";
  window.print();
});


const paper = byId("notebook-paper");
paper.addEventListener("click", event => {
  if (event.target !== paper || paper.hasAttribute("data-drawing") || paper.hasAttribute("data-panning")) return;
  transcript.focus();
  transcript.setSelectionRange(transcript.value.length);
});
const draw = byId("draw-toggle");
const pan = byId("ink-pan");
const mobileWrite = byId("mobile-write");
const mobileDraw = byId("mobile-draw");
const inkSettings = { tool: "pen", color: "#22564d" };
const inkSurface = byId("page-ink");
const clearInk = setupPageInk({
  surface: inkSurface, paper, settings: inkSettings, width: byId("ink-width"),
  undo: byId("ink-undo"), redo: byId("ink-redo"), status: byId("ink-status"),
}, pageStorage);
let drawingMode = false;
let panning = false;
function setDrawingMode(enabled, scroll = false) {
  drawingMode = enabled;
  panning = enabled && scroll;
  paper.toggleAttribute("data-drawing", enabled && !panning);
  paper.toggleAttribute("data-panning", panning);
  draw.setAttribute("aria-pressed", String(enabled));
  mobileDraw.setAttribute("aria-pressed", String(enabled));
  mobileWrite.setAttribute("aria-pressed", String(!enabled));
  pan.setAttribute("aria-pressed", String(panning));
  pan.textContent = panning ? "Resume drawing" : "Pan";
  byId("ink-tools").hidden = !enabled;
  if (enabled) editor.blur();
}
draw.addEventListener("click", () => setDrawingMode(!drawingMode));
pan.addEventListener("click", () => setDrawingMode(true, !panning));
mobileDraw.addEventListener("click", () => setDrawingMode(!drawingMode));
mobileWrite.addEventListener("click", () => { setDrawingMode(false); transcript.focus(); });
byId("mobile-sticky").addEventListener("click", () => {
  setDrawingMode(false);
  byId("add-sticky-note").click();
});
byId("mobile-study").addEventListener("click", () => {
  setDrawingMode(false);
  byId("open-study").click();
});
const mic = byId("record");
const mobileMic = byId("mobile-mic");
function syncMobileMic() {
  const label = mic.getAttribute("aria-label");
  const recording = mic.hasAttribute("data-recording");
  mobileMic.disabled = mic.disabled;
  mobileMic.setAttribute("aria-label", recording ? label : "Mic — " + label);
  mobileMic.textContent = recording ? "Stop" : "Mic";
  mobileMic.toggleAttribute("data-recording", recording);
}
new MutationObserver(syncMobileMic).observe(mic, { attributes: true,
  attributeFilter: ["disabled", "aria-label", "data-recording"] });
syncMobileMic();
mobileMic.addEventListener("click", () => { setDrawingMode(false); mic.click(); });
function syncKeyboardDock() {
  const focused = document.activeElement?.closest("input, textarea, [contenteditable=true]");
  const viewport = window.visualViewport;
  const covered = viewport && Math.abs(viewport.scale - 1) < 0.05 && window.innerHeight - viewport.height > 120;
  document.body.toggleAttribute("data-keyboard-open", Boolean(focused && covered));
}
window.visualViewport?.addEventListener("resize", syncKeyboardDock);
document.addEventListener("focusin", syncKeyboardDock);
document.addEventListener("focusout", () => queueMicrotask(syncKeyboardDock));
for (const property of ["tool", "color"]) {
  const buttons = [...document.querySelectorAll("[data-ink-" + property + "]")];
  for (const button of buttons) button.addEventListener("click", () => {
    inkSettings[property] = button.getAttribute("data-ink-" + property);
    for (const item of buttons) item.setAttribute("aria-pressed", String(item === button));
    setInkCursor(inkSurface, inkSettings);
  });
}

for (const [name, attribute] of [["paper-pattern", "pattern"], ["paper-spacing", "spacing"],
  ["paper-color", "color"], ["text-color", "text"]]) {
  const control = byId(name);
  const key = "vanix." + name;
  try {
    const saved = pageStorage.getItem(key);
    if ([...control.options].some(option => option.value === saved)) control.value = saved;
  } catch {}
  const updatePaper = () => {
    paper.dataset[attribute] = control.value;
    byId("paper-spacing-row").hidden = paper.dataset.pattern === "blank";
  };
  updatePaper();
  control.addEventListener("change", () => {
    updatePaper();
    try { pageStorage.setItem(key, control.value); } catch {}
  });
}

const marksTools = [...document.querySelectorAll("[data-text-mark]")];
function showTextStyles() {
  const enabled = transcript.activeMarks();
  for (const button of marksTools) {
    button.setAttribute("aria-pressed", String(enabled.includes(button.dataset.textMark)));
  }
  byId("undo-text-style").disabled = !transcript.canUndoMark();
  byId("redo-text-style").disabled = !transcript.canRedoMark();
}
function applyTextStyle(type) {
  if (transcript.toggleMark(type)) autosave();
  else noteStatus.textContent = "Select text before applying a style.";
  showTextStyles();
}
for (const button of marksTools) {
  button.addEventListener("pointerdown", event => event.preventDefault());
  button.addEventListener("click", () => applyTextStyle(button.dataset.textMark));
}
for (const [id, action] of [["undo-text-style", transcript.undoMark], ["redo-text-style", transcript.redoMark]]) {
  byId(id).addEventListener("pointerdown", event => event.preventDefault());
  byId(id).addEventListener("click", () => {
    if (action()) autosave();
    showTextStyles();
  });
}
editor.addEventListener("input", showTextStyles);
const styleMenu = document.querySelector(".mark-colors");
styleMenu.addEventListener("keydown", event => {
  if (event.key !== "Escape" || !styleMenu.open) return;
  event.preventDefault();
  styleMenu.open = false;
  styleMenu.querySelector("summary").focus();
});
document.addEventListener("selectionchange", showTextStyles);
showTextStyles();
editor.addEventListener("keydown", event => {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.isComposing || transcript.composing) return;
  const key = event.key.toLowerCase();
  if (!event.shiftKey && ["b", "i", "u"].includes(key)) {
    event.preventDefault();
    applyTextStyle({ b: "bold", i: "italic", u: "underline" }[key]);
  } else if ((key === "z" || key === "y") &&
      (key === "y" || event.shiftKey ? transcript.redoMark() : transcript.undoMark())) {
    event.preventDefault();
    autosave();
    showTextStyles();
  }
});

const font = byId("page-font");
const fontKey = "vanix.page-font";
function applyFont() {
  editor.dataset.font = font.value;
}
try {
  const saved = pageStorage.getItem(fontKey);
  if (["sans", "serif", "mono"].includes(saved)) font.value = saved;
} catch {}
applyFont();
font.addEventListener("change", () => {
  applyFont();
  try { pageStorage.setItem(fontKey, font.value); } catch {}
});

const mapKey = "vanix.page-map.v1";
const mapTitle = byId("page-map-title");
const branches = byId("page-map-branches");
function saveMap() {
  try {
    pageStorage.setItem(mapKey, JSON.stringify({ title: mapTitle.value,
      branches: [...branches.querySelectorAll("textarea")].map(field => field.value) }));
  } catch { byId("page-map-status").textContent = "The map could not be saved on this device."; }
}
function renderPageMap(title, labels, original) {
  mapTitle.value = title;
  branches.replaceChildren();
  for (const [index, label] of labels.entries()) {
    const field = document.createElement("textarea");
    field.value = label;
    field.rows = 3;
    field.dir = "auto";
    field.maxLength = 1200;
    field.setAttribute("aria-label", "Mind map branch " + (index + 1));
    branches.append(field);
  }
  mapSource = original;
  byId("page-map-status").textContent = original === undefined ? "Saved map. Verify against the current note." : "";
  byId("page-map").hidden = false;
}
function removeMap() {
  mapSource = undefined;
  byId("page-map").hidden = true;
  mapTitle.value = "";
  branches.replaceChildren();
  try { pageStorage.removeItem(mapKey); return true; }
  catch { return false; }
}
byId("page-map").addEventListener("input", saveMap);
byId("remove-page-map").addEventListener("click", () => {
  if (window.confirm("Remove the editable mind map from this notebook?")) removeMap();
});
byId("insert-page-map").addEventListener("click", event => {
  event.currentTarget.closest("details").open = false;
  const note = selectedOrNote().trim();
  if (!note) { noteStatus.textContent = "Write or select some text first."; return; }
  if (!byId("page-map").hidden && !window.confirm("Replace this notebook’s current mind map?")) return;
  const result = analyzeBuiltIn(note, "", "mindmap");
  const labels = result.groups.slice(0, 12).map(group => [group.label,
    ...group.entries.slice(0, 6).map(item => "• " + item.label)].join("\n").slice(0, 1200));
  if (!labels.length) return;
  renderPageMap("Mind map", labels, transcript.value);
  saveMap();
  mapTitle.focus();
});
try {
  const saved = JSON.parse(pageStorage.getItem(mapKey) || "null");
  if (typeof saved?.title === "string" && saved.title.length <= 100 && Array.isArray(saved.branches) &&
      saved.branches.length <= 12 && saved.branches.every(branch => typeof branch === "string" && branch.length <= 1200)) {
    renderPageMap(saved.title, saved.branches);
  }
} catch {}

const fileRecordingActive = wireAudioFileRecording({
  start: byId("record-file"), pause: byId("pause-file-recording"), cancel: byId("cancel-file-recording"),
  status: byId("file-recording-status"), time: byId("file-recording-time"), noise: byId("noise-reduction"),
}, () => {
  if (!byId("cancel-record").hidden) throw new Error("Stop dictation before recording an audio file.");
  reader.stop();
});

let textImport;
const textInput = byId("text-file");
textInput.addEventListener("change", async () => {
  const file = textInput.files?.[0];
  textInput.value = "";
  if (!file || textImport) return;
  const request = new AbortController();
  textImport = request;
  byId("cancel-import").hidden = false;
  noteStatus.textContent = "Reading the local file…";
  try {
    const { text, partial } = await readLocalText(file, MAX_DOCUMENT_IMPORT_LENGTH, request.signal);
    request.signal.throwIfAborted();
    if (partial) throw new Error("Choose a text file with up to 1,000,000 characters. No text was imported.");
    const current = transcript.value;
    const available = MAX_NOTE - current.length - (current.trim() && !/\s$/u.test(current) ? 2 : 0);
    if (text.length <= available) {
      if (appendText(text)) noteStatus.textContent = "Imported " + file.name + ".";
      return;
    }
    if (!library.available) throw new Error("The notebook library is needed to import this file as a new note.");
    await saveBeforePageChange(request);
    request.signal.throwIfAborted();
    const id = await library.createSections({
      title: file.name.replace(/\.(?:txt|md|markdown)$/iu, ""),
      notebook: library.current.notebook,
      text,
      signal: request.signal,
    });
    openSection(id);
  } catch (error) { noteStatus.textContent = request.signal.aborted ? "Import cancelled." : error.message; }
  finally { textImport = undefined; byId("cancel-import").hidden = true; }
});
byId("cancel-import").addEventListener("click", () => textImport?.abort());

const translateButton = byId("translate-note");
const selectionPanel = byId("selection-panel");
const translated = byId("translation-text");
const languageStatus = byId("language-status");
let selection;
let suggestion;

function selectedOrNote() {
  return transcript.value.slice(transcript.selectionStart, transcript.selectionEnd).trim() || transcript.value;
}

function resetTranslation() {
  translationOperation?.abort();
  suggestion = undefined;
  selection = undefined;
  translated.value = "";
  byId("translation-preview").hidden = true;
  languageStatus.textContent = "";
  selectionPanel.hidden = true;
}

function updateSelection() {
  if (translationOperation || suggestion || selectionPanel.contains(document.activeElement)) return;
  const start = transcript.selectionStart;
  const end = transcript.selectionEnd;
  const text = document.activeElement === editor && transcript.value.slice(start, end);
  if (!text || !text.trim()) { resetTranslation(); return; }
  const source = /\p{Script=Devanagari}/u.test(text) ? "hi" : "en";
  selection = { start, end, text, source };
  byId("translate-label").textContent = source === "hi" ? "Translate to English" : "Translate to Hindi";
  selectionPanel.hidden = false;
}
document.addEventListener("selectionchange", updateSelection);
editor.addEventListener("keyup", updateSelection);
editor.addEventListener("pointerup", updateSelection);
translateButton.addEventListener("pointerdown", event => event.preventDefault());
translateButton.addEventListener("click", async () => {
  if (!selection || translationOperation) return;
  const base = { ...selection, prefix: transcript.value.slice(0, selection.end) };
  const controller = new AbortController();
  translationOperation = controller;
  suggestion = undefined;
  byId("translation-preview").hidden = true;
  translateButton.disabled = true;
  byId("cancel-translation").hidden = false;
  languageStatus.textContent = "Translating on this device…";
  try {
    const next = await translateLocal(base.text, base.source, base.source === "hi" ? "en" : "hi", {
      signal: controller.signal,
      onProgress(message) { if (!controller.signal.aborted) languageStatus.textContent = message; },
    });
    if (transcript.value.slice(0, base.end) !== base.prefix) {
      languageStatus.textContent = "The selected text changed. Select it again to translate.";
      return;
    }
    suggestion = base;
    translated.value = next;
    byId("translation-preview").hidden = false;
    languageStatus.textContent = "";
  } catch (error) {
    if (!controller.signal.aborted) languageStatus.textContent = error.message;
  } finally {
    translationOperation = undefined;
    translateButton.disabled = false;
    byId("cancel-translation").hidden = true;
  }
});
byId("cancel-translation").addEventListener("click", resetTranslation);
byId("dismiss-translation").addEventListener("click", resetTranslation);
byId("apply-translation").addEventListener("click", () => {
  if (!suggestion || !translated.value.trim()) return;
  const { start, end, prefix } = suggestion;
  if (transcript.value.slice(0, end) !== prefix) {
    languageStatus.textContent = "The note changed. Select the text again to translate.";
    return;
  }
  if (transcript.value.length + translated.value.length - (end - start) > MAX_NOTE) {
    languageStatus.textContent = "This translation will not fit in the note.";
    return;
  }
  const replacement = translated.value;
  resetTranslation();
  if (transcript.replace(start, end, replacement)) {
    noteChanged();
    noteStatus.textContent = "Selection translated. Undo to restore the original.";
  }
});
function readText(text, language, status) {
  if (fileRecordingActive() || !byId("cancel-record").hidden) {
    status.textContent = "Stop recording before using read aloud.";
    return;
  }
  if (!text.trim()) { status.textContent = "There is no text to read yet."; return; }
  try {
    reader.start(text, language, 1);
    status.textContent = "Reading with an installed voice.";
  } catch (error) { status.textContent = error.message; }
}
byId("read-note").addEventListener("click", event => {
  event.currentTarget.closest("details").open = false;
  const text = selectedOrNote();
  readText(text, /\p{Script=Devanagari}/u.test(text) ? "hi-IN" : "en-IN", noteStatus);
});
byId("listen-translation").addEventListener("click", () => {
  if (suggestion) readText(translated.value, suggestion.source === "hi" ? "en-IN" : "hi-IN", languageStatus);
});
byId("pause-reading").addEventListener("click", () => { if (readerState === "paused") reader.resume(); else reader.pause(); });
byId("stop-reading").addEventListener("click", () => { reader.stop(); noteStatus.textContent = "Read aloud stopped."; });

const study = document.querySelector(".insights");
byId("open-study").addEventListener("click", event => {
  event.currentTarget.closest("details").open = false;
  study.hidden = false;
  study.open = true;
  study.querySelector("summary").focus();
});
byId("insert-page-graph").addEventListener("click", event => {
  event.currentTarget.closest("details").open = false;
  study.hidden = false;
  study.open = false;
  form.querySelector('[value="chart"]').click();
  byId("analyze-selection").checked = transcript.selectionStart !== transcript.selectionEnd;
  form.requestSubmit();
  const target = byId("page-results");
  if (target.hidden) study.open = true;
  else target.scrollIntoView({ block: "nearest" });
});
function flushStickyEdits() {
  if (!stickyNotes.flush()) throw new Error("Could not save the latest sticky note edits.");
}

async function saveBeforePageChange(currentImport) {
  if (fileRecordingActive() || !byId("cancel-record").hidden || (textImport && textImport !== currentImport) ||
      translationOperation || transcript.composing) {
    throw new Error("Finish the current recording, import or edit before switching pages.");
  }
  clearTimeout(saveTimer);
  if (savedPageChanged()) {
    throw new Error("Another tab saved this page. Keep a backup of your edits before leaving.");
  }
  flushStickyEdits();
  if (transcript.value || lastSavedText !== null) savePage();
  await library.flush();
}
function openSection(id) {
  const next = new URL(location.href);
  next.search = id ? "?page=" + encodeURIComponent(id) : "";
  location.assign(next);
}

async function configureSections() {
  if (!library.current.documentId) return;
  const select = byId("section-select");
  try {
    const sections = await library.sections();
    if (!sections.length) return;
    select.replaceChildren(...sections.map(section =>
      new Option(`Section ${section.sectionIndex + 1} of ${section.sectionCount}`, section.id)));
    select.value = library.current.id;
    byId("section-nav").hidden = false;
    byId("export-document").hidden = false;
    byId("export-note").textContent = "Download section";
    byId("backup-label").textContent = "Back up section";
  } catch (error) { noteStatus.textContent = error.message; }
}
byId("section-select").addEventListener("change", async event => {
  const select = event.currentTarget;
  const id = select.value;
  select.disabled = true;
  try {
    await saveBeforePageChange();
    openSection(id);
  } catch (error) {
    select.value = library.current.id;
    noteStatus.textContent = error.message;
  } finally { select.disabled = false; }
});
byId("export-document").addEventListener("click", async () => {
  try {
    const text = await library.documentText(transcript.value);
    download(text, "vanix-full-note.txt", "text/plain;charset=utf-8");
  } catch (error) { noteStatus.textContent = error.message; }
});
void configureSections();
const pendingFindKey = "vanix.pending-library-find";
byId("quick-new-page").disabled = !library.available;
byId("quick-new-page").addEventListener("click", () => byId("library-add").click());
setupLibraryMenu(library, {
  menu: byId("page-library"), name: byId("notebook-title"), list: byId("library-pages"),
  title: byId("library-title"), notebook: byId("library-notebook"), search: byId("library-search"),
  add: byId("library-add"), rename: byId("library-rename"), remove: byId("library-remove"),
  export: byId("library-export"), import: byId("library-import"),
  exportNotebook: byId("library-export-notebook"), backupScope: byId("library-backup-scope"),
  searchStatus: byId("library-search-status"),
  beforeResultOpen(page, query) {
    if (!page.match || !query) return;
    try { sessionStorage.setItem(pendingFindKey, JSON.stringify({ id: page.id, query })); } catch {}
  },
  readOriginal() {
    try { return readOriginalText(); } catch { return ""; }
  },
  getBackupEdits() {
    flushStickyEdits();
    const text = transcript.value;
    return { [saveKey]: text, [formatKey]: JSON.stringify({ version: 2, text, marks: transcript.marks() }) };
  },
}, saveBeforePageChange, download, message => { noteStatus.textContent = message; });
try {
  const jump = JSON.parse(sessionStorage.getItem(pendingFindKey) || "null");
  sessionStorage.removeItem(pendingFindKey);
  if (jump?.id === library.current.id && typeof jump.query === "string" && jump.query.length <= 80) {
    byId("search-query").value = jump.query;
    refreshFind(jump.query, false);
  }
} catch {}

const menus = [...document.querySelectorAll(".tool-menu")];
for (const menu of menus) menu.querySelector("summary").addEventListener("click", () => {
  for (const other of menus) if (other !== menu) other.open = false;
});
document.addEventListener("pointerdown", event => {
  for (const menu of menus) if (!menu.contains(event.target)) menu.open = false;
});
function connection() {
  byId("connection-status").textContent = navigator.onLine ? "" : "Offline";
}
connection();
window.addEventListener("online", connection);
window.addEventListener("offline", connection);

if (library.current.id) paper.setAttribute("data-page-open", "");

if ("serviceWorker" in navigator && globalThis.isSecureContext) {
  void navigator.serviceWorker.register(new URL("../sw.js", import.meta.url)).catch(() => {});
}
