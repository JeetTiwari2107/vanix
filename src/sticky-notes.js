const storageKey = "vanix.sticky-notes.v1";
const palette = { lemon: "Lemon", rose: "Rose", mint: "Mint", lilac: "Lilac", blue: "Blue" };
const limits = { width: [150, 360], height: [120, 300], tilt: [-180, 180] };
const defaults = { width: 200, height: 155, tilt: -4 };
const maxNotes = 18;
const maxText = 1800;
const sketchWidth = 240, sketchHeight = 120;
const maxSketchStrokes = 20, maxSketchPoints = 80;

function validSketch(strokes) {
  return Array.isArray(strokes) && strokes.length <= maxSketchStrokes && strokes.every(stroke =>
    Array.isArray(stroke) && stroke.length > 0 && stroke.length <= maxSketchPoints &&
    stroke.every(point => Array.isArray(point) && point.length === 2 &&
      point.every(Number.isInteger) && point[0] >= 0 && point[0] <= sketchWidth &&
      point[1] >= 0 && point[1] <= sketchHeight));
}

function bounded(value, field) {
  const [minimum, maximum] = limits[field];
  if (!Number.isFinite(value)) return defaults[field];
  return Math.max(minimum, Math.min(maximum, Math.round(value)));
}

export function validStickyNotes(items) {
  return Array.isArray(items) && items.length <= maxNotes && items.every(note =>
    note && typeof note.text === "string" && note.text.length <= maxText && Object.hasOwn(palette, note.color) &&
    Object.keys(limits).every(field => Number.isInteger(note[field]) && bounded(note[field], field) === note[field]) &&
    (note.sketch === undefined || validSketch(note.sketch)));
}

function readNotes(storage) {
  try {
    const items = JSON.parse(storage().getItem(storageKey) || "[]");
    if (!Array.isArray(items)) return [];
    return items.slice(0, maxNotes).flatMap(note => !note || typeof note.text !== "string" ? [] : [{
      text: note.text.slice(0, maxText),
      color: Object.hasOwn(palette, note.color) ? note.color : "lemon",
      width: bounded(note.width, "width"),
      height: bounded(note.height, "height"),
      tilt: bounded(note.tilt, "tilt"),
      ...(validSketch(note.sketch) && note.sketch.length ? { sketch: note.sketch } : {}),
    }]);
  } catch {
    return [];
  }
}

function setupSketch(card, note, save, report) {
  const panel = card.querySelector(".sticky-sketch");
  const surface = panel.querySelector("svg");
  const undo = panel.querySelector(".sticky-sketch-undo");
  const redo = panel.querySelector(".sticky-sketch-redo");
  const strokes = note.sketch ?? [];
  const future = [];
  let active;

  function draw(stroke) {
    const line = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
    updateLine(line, stroke);
    surface.append(line);
    return line;
  }
  function updateLine(line, stroke) {
    const points = stroke.length > 1 ? stroke : [stroke[0], [stroke[0][0] + .01, stroke[0][1]]];
    line.setAttribute("points", points.map(point => point.join(",")).join(" "));
  }
  function commit() {
    if (strokes.length) note.sketch = strokes;
    else delete note.sketch;
    undo.disabled = !strokes.length;
    redo.disabled = !future.length;
    save();
  }
  function append(stroke) {
    if (active || strokes.length >= maxSketchStrokes) {
      report("The sticky sketch is full. Undo a stroke or add another sticky.");
      return;
    }
    strokes.push(stroke);
    future.length = 0;
    draw(stroke);
    commit();
  }
  if (strokes.length) panel.open = true;
  for (const stroke of strokes) draw(stroke);
  undo.disabled = !strokes.length;
  redo.disabled = true;
  undo.addEventListener("click", () => {
    if (active || !strokes.length) return;
    future.push(strokes.pop());
    surface.lastElementChild.remove();
    commit();
  });
  redo.addEventListener("click", () => {
    if (active || !future.length || strokes.length >= maxSketchStrokes) return;
    const stroke = future.pop();
    strokes.push(stroke);
    draw(stroke);
    commit();
  });
  panel.querySelector(".sticky-sketch-box").addEventListener("click", () =>
    append([[30, 24], [145, 24], [145, 96], [30, 96], [30, 24]]));
  panel.querySelector(".sticky-sketch-arrow").addEventListener("click", () =>
    append([[145, 60], [211, 60], [197, 47], [211, 60], [197, 73]]));

  function point(event) {
    const rect = surface.getBoundingClientRect();
    return [Math.round(Math.max(0, Math.min(sketchWidth, (event.clientX - rect.left) * sketchWidth / rect.width))),
      Math.round(Math.max(0, Math.min(sketchHeight, (event.clientY - rect.top) * sketchHeight / rect.height)))];
  }
  surface.addEventListener("pointerdown", event => {
    if (active || event.button !== 0) return;
    if (strokes.length >= maxSketchStrokes) {
      report("The sticky sketch is full. Undo a stroke or add another sticky.");
      return;
    }
    const points = [point(event)];
    surface.setPointerCapture(event.pointerId);
    active = { pointer: event.pointerId, points, line: draw(points) };
  });
  surface.addEventListener("pointermove", event => {
    if (event.pointerId !== active?.pointer || active.points.length >= maxSketchPoints) return;
    const next = point(event);
    const last = active.points.at(-1);
    if (Math.abs(next[0] - last[0]) + Math.abs(next[1] - last[1]) < 2) return;
    active.points.push(next);
    updateLine(active.line, active.points);
  });
  function finish(event, keep) {
    if (event.pointerId !== active?.pointer) return;
    const { points, line } = active;
    active = undefined;
    if (!keep) {
      line.remove();
      return;
    }
    strokes.push(points);
    future.length = 0;
    commit();
  }
  surface.addEventListener("pointerup", event => finish(event, true));
  surface.addEventListener("pointercancel", event => finish(event, false));
  surface.addEventListener("lostpointercapture", event => finish(event, false));
}

function colorButton(label) {
  const button = document.createElement("button");
  button.className = "sticky-swatch";
  button.type = "button";
  button.title = label;
  button.setAttribute("aria-label", label);
  return button;
}

export function setupStickyNotes({ board, addButton, status, template, onChange, storage = () => localStorage }) {
  const notes = new Map();
  let placement;
  let timer;
  let dirty = false;

  function report(message) {
    status.textContent = message;
  }

  function save() {
    clearTimeout(timer);
    timer = undefined;
    dirty = true;
    try {
      const ordered = [...board.children].map(card => notes.get(card));
      if (ordered.length) storage().setItem(storageKey, JSON.stringify(ordered));
      else storage().removeItem(storageKey);
      dirty = false;
      return true;
    } catch {
      report("Could not save sticky notes in this browser.");
      return false;
    }
  }

  function updateBoard() {
    board.hidden = !notes.size;
    addButton.disabled = notes.size >= maxNotes;
    onChange(notes.size);
  }

  function layout(card, note) {
    const radians = note.tilt * Math.PI / 180;
    const cosine = Math.abs(Math.cos(radians));
    const sine = Math.abs(Math.sin(radians));
    const width = note.width * cosine + note.height * sine;
    const height = note.width * sine + note.height * cosine;
    const room = board.clientWidth || note.width;
    const scale = Math.min(1, room / width);
    card.style.setProperty("--sticky-space", Math.ceil(width * scale) + "px");
    card.style.setProperty("--sticky-rise", Math.ceil(height * scale) + "px");
    card.style.setProperty("--sticky-width", note.width + "px");
    card.style.setProperty("--sticky-height", note.height + "px");
    card.style.setProperty("--sticky-scale", String(scale));
    card.style.setProperty("--sticky-tilt", note.tilt + "deg");
    card.dataset.color = note.color;
  }

  function move(card, target, after) {
    if (!target || target === card) return;
    target.insertAdjacentElement(after ? "afterend" : "beforebegin", card);
    save();
    report("Sticky note moved.");
  }

  function add(note) {
    const card = template.content.firstElementChild.cloneNode(true);
    const text = card.querySelector("textarea");
    const handle = card.querySelector(".sticky-move");
    const details = card.querySelector(".sticky-settings");
    setupSketch(card, note, save, report);
    text.value = note.text;
    text.maxLength = maxText;
    notes.set(card, note);
    board.append(card);
    updateBoard();

    const colors = card.querySelector(".sticky-colors");
    for (const [color, name] of Object.entries(palette)) {
      const button = colorButton(name);
      button.dataset.color = color;
      button.setAttribute("aria-pressed", String(color === note.color));
      button.addEventListener("click", () => {
        note.color = color;
        card.dataset.color = color;
        for (const swatch of colors.children) swatch.setAttribute("aria-pressed", String(swatch === button));
        save();
      });
      colors.append(button);
    }

    const fields = new Map();
    for (const control of card.querySelectorAll("input[type=range]")) {
      const field = control.name;
      const output = control.nextElementSibling;
      fields.set(field, { control, output });
      [control.min, control.max] = limits[field];
      control.addEventListener("input", () => {
        note[field] = bounded(control.valueAsNumber, field);
        refresh();
        save();
      });
    }
    function refresh() {
      layout(card, note);
      for (const [field, { control, output }] of fields) {
        control.value = note[field];
        output.textContent = note[field] + (field === "tilt" ? "°" : " px");
      }
    }

    text.addEventListener("input", () => {
      note.text = text.value;
      clearTimeout(timer);
      dirty = true;
      timer = setTimeout(save, 250);
    });
    text.addEventListener("blur", () => { if (dirty) save(); });

    details.addEventListener("toggle", () => {
      if (!details.open) return;
      for (const other of board.querySelectorAll(".sticky-settings[open]")) if (other !== details) other.open = false;
    });
    card.querySelector(".sticky-remove").addEventListener("click", () => {
      if ((note.text.trim() || note.sketch?.length) && !window.confirm("Remove this sticky note?")) return;
      notes.delete(card);
      card.remove();
      updateBoard();
      save();
      addButton.closest("details").querySelector("summary").focus();
      report("Sticky note removed.");
    });

    handle.addEventListener("keydown", event => {
      const previous = ["ArrowLeft", "ArrowUp"].includes(event.key);
      const next = ["ArrowRight", "ArrowDown"].includes(event.key);
      if (!previous && !next) return;
      event.preventDefault();
      move(card, previous ? card.previousElementSibling : card.nextElementSibling, next);
      handle.focus();
    });
    handle.addEventListener("pointerdown", event => {
      if (!event.isPrimary || event.button !== 0) return;
      handle.setPointerCapture(event.pointerId);
      placement = { card, left: event.clientX, top: event.clientY };
    });
    handle.addEventListener("pointermove", event => {
      if (placement?.card !== card || Math.hypot(event.clientX - placement.left, event.clientY - placement.top) < 7) return;
      const target = document.elementFromPoint(event.clientX, event.clientY)?.closest(".sticky-note");
      placement.target?.removeAttribute("data-drop");
      placement.target = target && target !== card ? target : undefined;
      placement.target?.setAttribute("data-drop", "");
    });
    function finishMove(event) {
      if (placement?.card !== card) return;
      const target = placement.target;
      placement = undefined;
      if (!target) return;
      target.removeAttribute("data-drop");
      if (event.type === "pointerup") {
        const rect = target.getBoundingClientRect();
        const sameRow = Math.abs(rect.top - card.getBoundingClientRect().top) < rect.height / 2;
        const after = sameRow ? event.clientX > rect.left + rect.width / 2 :
          event.clientY > rect.top + rect.height / 2;
        move(card, target, after);
      }
    }
    handle.addEventListener("pointerup", finishMove);
    handle.addEventListener("pointercancel", finishMove);

    const grip = card.querySelector(".sticky-resize");
    let resizing;
    grip.addEventListener("pointerdown", event => {
      if (!event.isPrimary || event.button !== 0) return;
      grip.setPointerCapture(event.pointerId);
      resizing = { x: event.clientX, y: event.clientY, width: note.width, height: note.height };
    });
    grip.addEventListener("pointermove", event => {
      if (!resizing) return;
      note.width = bounded(resizing.width + event.clientX - resizing.x, "width");
      note.height = bounded(resizing.height + event.clientY - resizing.y, "height");
      refresh();
    });
    function endResize() {
      if (!resizing) return;
      resizing = undefined;
      save();
    }
    grip.addEventListener("pointerup", endResize);
    grip.addEventListener("pointercancel", endResize);
    grip.addEventListener("click", event => {
      if (event.detail === 0) {
        details.open = true;
        fields.get("width").control.focus();
      }
    });

    refresh();
    return text;
  }

  for (const note of readNotes(storage)) add(note);
  updateBoard();
  const observer = new ResizeObserver(() => {
    for (const [card, note] of notes) layout(card, note);
  });
  observer.observe(board);
  addButton.addEventListener("click", () => {
    if (notes.size >= maxNotes) return;
    addButton.closest("details").open = false;
    const text = add({ ...defaults, text: "", color: Object.keys(palette)[notes.size % Object.keys(palette).length] });
    const saved = save();
    text.focus({ preventScroll: true });
    text.scrollIntoView({ block: "nearest" });
    if (saved) report("Sticky note added.");
  });
  window.addEventListener("pagehide", () => { if (dirty) save(); });
  return {
    flush() { return !dirty || save(); },
    clear() {
      notes.clear();
      board.replaceChildren();
      updateBoard();
      return save();
    },
  };
}
