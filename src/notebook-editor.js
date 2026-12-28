const BLOCKS = new Set(["DIV", "P"]);
const MARK_TAGS = new Map([
  ["bold", "strong"], ["italic", "em"], ["underline", "u"], ["highlight", "mark"],
  ["text-forest", "span"], ["text-plum", "span"], ["text-blue", "span"],
  ["highlight-mint", "mark"], ["highlight-rose", "mark"], ["highlight-lilac", "mark"],
  ["calligraphy", "span"],
]);
const markFamily = type => type.startsWith("text-") ? "text" : type.startsWith("highlight") ? "highlight" : null;
const MARK_FLAGS = new Map(Array.from(MARK_TAGS.keys(), (name, index) => [name, 1 << index]));
const ELEMENT_FLAGS = new Map([["B", 1], ["STRONG", 1], ["I", 2], ["EM", 2], ["U", 4], ["MARK", 8]]);
const graphemes = typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;

const markType = range => range.length === 2 ? "bold" : range[2];
const markRange = (start, end, type) => type === "bold" ? [start, end] : [start, end, type];

export function validTextMark(text, range) {
  if (!Array.isArray(range) || (range.length !== 2 && range.length !== 3)) return false;
  const [start, end] = range;
  return MARK_TAGS.has(markType(range)) && Number.isInteger(start) && Number.isInteger(end) &&
    start >= 0 && end <= text.length && end > start &&
    !/[\udc00-\udfff]/u.test(text[start] ?? "") && !/[\udc00-\udfff]/u.test(text[end] ?? "");
}

export const maxTextMarks = text => Math.min(text.length * MARK_TAGS.size, 100_000);

export function normalizeMarks(text, marks) {
  if (!Array.isArray(marks) || marks.length > maxTextMarks(text)) return [];
  const groups = new Map();
  for (const range of marks) {
    if (!validTextMark(text, range)) continue;
    const [start, end] = range;
    const type = markType(range);
    if (!groups.has(type)) groups.set(type, []);
    groups.get(type).push([start, end]);
  }
  const merged = [];
  for (const [type, ranges] of groups) {
    let previous;
    for (const [start, end] of ranges.sort((a, b) => a[0] - b[0])) {
      if (previous && start <= previous[1]) previous[1] = Math.max(previous[1], end);
      else {
        previous = markRange(start, end, type);
        merged.push(previous);
      }
    }
  }
  return merged.sort((a, b) => a[0] - b[0] || MARK_FLAGS.get(markType(a)) - MARK_FLAGS.get(markType(b)));
}

export function toggleTextMark(text, marks, start, end, type) {
  if (!MARK_TAGS.has(type) || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
      start < 0 || end > text.length || end <= start) return null;
  if (graphemes) {
    const clusters = graphemes.segment(text);
    start = clusters.containing(start).index;
    const final = clusters.containing(end - 1);
    end = final.index + final.segment.length;
  } else {
    if (/[\udc00-\udfff]/u.test(text[start] ?? "")) start--;
    if (/[\udc00-\udfff]/u.test(text[end] ?? "")) end++;
  }
  const normalized = normalizeMarks(text, marks);
  const covering = normalized.find(mark => markType(mark) === type && mark[0] <= start && mark[1] >= end);
  const family = markFamily(type);
  const next = [];
  for (const mark of normalized) {
    const current = markType(mark);
    const sameStyle = current === type || (family && markFamily(current) === family);
    if (!sameStyle || mark[0] >= end || mark[1] <= start) next.push(mark);
    else {
      if (mark[0] < start) next.push(markRange(mark[0], start, current));
      if (mark[1] > end) next.push(markRange(end, mark[1], current));
    }
  }
  if (!covering) next.push(markRange(start, end, type));
  return { marks: normalizeMarks(text, next), start, end };
}

export function planSearchReplacement(text, marks, matches, value) {
  const pieces = [];
  const offsets = [0];
  let cursor = 0;
  for (const { start, end } of matches) {
    pieces.push(text.slice(cursor, start), value);
    offsets.push(offsets.at(-1) + value.length - (end - start));
    cursor = end;
  }
  pieces.push(text.slice(cursor));

  function boundary(at, isStart) {
    let lower = 0;
    let upper = matches.length;
    while (lower < upper) {
      const mid = Math.floor((lower + upper) / 2);
      if (matches[mid].end <= at) lower = mid + 1;
      else upper = mid;
    }
    const edit = matches[lower];
    if (edit && edit.start < at) return edit.start + offsets[lower] + (isStart ? value.length : 0);
    return at + offsets[lower];
  }

  const next = pieces.join("");
  const kept = [];
  for (const range of normalizeMarks(text, marks)) {
    const [start, end] = range;
    const from = boundary(start, true);
    const to = boundary(end, false);
    if (to > from) kept.push(markRange(from, to, markType(range)));
  }
  return { text: next, marks: normalizeMarks(next, kept) };
}

function inspect(editor) {
  const parts = [];
  const offsets = new WeakMap();
  let size = 0;
  function push(text, styles, start, end) {
    if (!text) return;
    parts.push({ text, styles, start, end, from: size });
    size += text.length;
  }
  function walk(parent, styles) {
    const marks = [size];
    const children = [...parent.childNodes];
    for (const [index, node] of children.entries()) {
      const before = [parent, index], after = [parent, index + 1];
      if (node.nodeType === Node.TEXT_NODE) {
        push(node.data, styles, [node, 0], [node, node.length]);
      } else if (node.nodeName === "BR") {
        if (index < children.length - 1) push("\n", 0, before, after);
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        if (BLOCKS.has(node.nodeName) && index > 0 && children[index - 1].nodeName !== "BR") {
          push("\n", 0, before, [node, 0]);
        }
        const custom = MARK_FLAGS.get(node.dataset?.vanixMark);
        walk(node, styles | (custom ?? ELEMENT_FLAGS.get(node.nodeName) ?? 0));
      }
      marks.push(size);
    }
    offsets.set(parent, marks);
  }
  walk(editor, 0);
  return { parts, offsets, size };
}

export function setupNotebookEditor(editor, limit, onLimit = () => {}) {
  let remembered = [0, 0];
  let composing = false;
  let markHistory;
  const getSelection = () => document.getSelection();
  function selected(state = inspect(editor)) {
    const selection = getSelection();
    if (!selection?.rangeCount || !editor.contains(selection.anchorNode) || !editor.contains(selection.focusNode)) return remembered;
    const range = selection.getRangeAt(0);
    const number = (node, offset) => {
      if (node.nodeType === Node.TEXT_NODE) return (state.parts.find(part => part.start[0] === node)?.from ?? 0) + offset;
      return state.offsets.get(node)?.[offset] ?? 0;
    };
    return [number(range.startContainer, range.startOffset), number(range.endContainer, range.endOffset)];
  }
  function select(start, end = start) {
    const state = inspect(editor);
    function point(offset) {
      if (offset >= state.size) return [editor, editor.childNodes.length];
      for (const part of state.parts) {
        if (offset < part.from + part.text.length) {
          return part.start[0].nodeType === Node.TEXT_NODE ? [part.start[0], offset - part.from] : part.start;
        }
      }
      return [editor, 0];
    }
    const range = document.createRange();
    range.setStart(...point(start));
    range.setEnd(...point(end));
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    remembered = [start, end];
  }
  function render(text, marks = []) {
    const events = [];
    for (const range of normalizeMarks(text, marks)) {
      const flag = MARK_FLAGS.get(markType(range));
      events.push([range[0], flag], [range[1], flag]);
    }
    const fragment = document.createDocumentFragment();
    let styles = 0;
    let previous = 0;
    function append(end) {
      if (end <= previous) return;
      let node = document.createTextNode(text.slice(previous, end));
      for (const [type, tag] of MARK_TAGS) {
        if (!(styles & MARK_FLAGS.get(type))) continue;
        const wrapper = document.createElement(tag);
        if (tag === "span" || type.startsWith("highlight-")) wrapper.dataset.vanixMark = type;
        wrapper.append(node);
        node = wrapper;
      }
      fragment.append(node);
      previous = end;
    }
    for (const [at, flag] of events.sort((a, b) => a[0] - b[0])) {
      append(at);
      styles ^= flag;
    }
    append(text.length);
    editor.replaceChildren(fragment);
    remembered = [0, 0];
  }
  function insert(text) {
    const state = inspect(editor);
    const [start, end] = selected(state);
    const safe = text.slice(0, Math.max(0, limit - state.size + end - start)).replace(/[\uD800-\uDBFF]$/u, "");
    if (!safe) { if (text) onLimit(); return false; }
    if (document.activeElement !== editor) editor.focus();
    select(start, end);
    const inserted = document.execCommand("insertText", false, safe);
    if (safe.length < text.length) onLimit();
    return inserted;
  }
  function change() {
    editor.toggleAttribute("data-empty", !inspect(editor).size);
  }
  function getMarks(state = inspect(editor)) {
    const result = [];
    const latest = new Map();
    for (const part of state.parts) {
      if (!part.styles) continue;
      for (const [type, flag] of MARK_FLAGS) {
        if (!(part.styles & flag)) continue;
        const end = part.from + part.text.length;
        if (latest.get(type)?.[1] === part.from) latest.get(type)[1] = end;
        else {
          const span = markRange(part.from, end, type);
          latest.set(type, span);
          result.push(span);
        }
      }
    }
    return result;
  }
  const textOf = state => state.parts.map(part => part.text).join("");
  function activeMarks() {
    const state = inspect(editor);
    const [start, end] = selected(state);
    return start === end ? [] : getMarks(state)
      .filter(range => range[0] <= start && range[1] >= end).map(markType);
  }
  function showMarks(text, marks, start, end) {
    render(text, marks);
    change();
    editor.focus({ preventScroll: true });
    select(start, end);
  }
  function toggleMark(type) {
    if (composing) return false;
    const state = inspect(editor);
    const [from, to] = selected(state);
    if (from === to) return false;
    const text = textOf(state);
    const before = getMarks(state);
    const updated = toggleTextMark(text, before, from, to, type);
    if (!updated) return false;
    const { marks: after, start, end } = updated;
    showMarks(text, after, start, end);
    markHistory = { text, before, after, start, end, undone: false };
    return true;
  }
  function canMoveMarkHistory(redo) {
    if (composing || !markHistory || markHistory.undone !== redo) return false;
    const state = inspect(editor);
    return textOf(state) === markHistory.text &&
      JSON.stringify(getMarks(state)) === JSON.stringify(redo ? markHistory.before : markHistory.after);
  }
  function moveMarkHistory(redo) {
    if (!canMoveMarkHistory(redo)) return false;
    const { text, before, after, start, end } = markHistory;
    showMarks(text, redo ? after : before, start, end);
    markHistory.undone = !redo;
    return true;
  }
  editor.addEventListener("beforeinput", event => {
    if (event.isComposing || !event.cancelable) return;
    if (event.inputType === "insertFromDrop" || event.inputType === "insertFromPaste") event.preventDefault();
    if (event.inputType.startsWith("insert") && event.data) {
      const state = inspect(editor);
      const [start, end] = selected(state);
      if (state.size + event.data.length + start - end > limit) {
        event.preventDefault();
        onLimit();
      }
    }
  });
  editor.addEventListener("paste", event => {
    event.preventDefault();
    insert(event.clipboardData?.getData("text/plain") || "");
  });
  editor.addEventListener("drop", event => event.preventDefault());
  editor.addEventListener("compositionstart", () => { composing = true; });
  editor.addEventListener("compositionend", () => { composing = false; change(); });
  editor.addEventListener("input", () => {
    markHistory = undefined;
    change();
  });
  editor.addEventListener("blur", () => { remembered = selected(); });
  document.addEventListener("selectionchange", () => {
    if (document.activeElement === editor) remembered = selected();
  });
  change();
  return {
    element: editor,
    get composing() { return composing; },
    get value() { return textOf(inspect(editor)); },
    set value(text) { markHistory = undefined; render(text.slice(0, limit)); change(); },
    get selectionStart() { return selected()[0]; },
    get selectionEnd() { return selected()[1]; },
    setSelectionRange: select,
    focus: () => editor.focus(),
    select() { select(0, inspect(editor).size); },
    append(text) { markHistory = undefined; editor.append(document.createTextNode(text)); change(); },
    replace(start, end, text) { editor.focus(); select(start, end); return insert(text); },
    bold: () => toggleMark("bold"),
    toggleMark, activeMarks,
    undoMark: () => moveMarkHistory(false),
    redoMark: () => moveMarkHistory(true),
    canUndoMark: () => !composing && Boolean(markHistory && !markHistory.undone),
    canRedoMark: () => !composing && Boolean(markHistory?.undone),
    marks: getMarks,
    restore(text, marks) { markHistory = undefined; render(text.slice(0, limit), marks); change(); },
  };
}
