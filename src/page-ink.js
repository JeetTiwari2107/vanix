const INK_KEY = "vanix.page-ink.v1";
const MAX_STROKES = 180;
const MAX_POINTS = 300;
const MAX_HISTORY = 32;
const palette = ["#22564d", "#78365b", "#333271", "#efb748"];
const SIZE = 1000;
const MAX_HEIGHT = 1_000_000;
const END_SPACE = 180;

function validStroke(stroke) {
  return stroke && palette.includes(stroke.color) && [3, 7, 13].includes(stroke.width) &&
    typeof stroke.highlight === "boolean" && Array.isArray(stroke.points) &&
    stroke.points.length <= MAX_POINTS && stroke.points.every(point => Array.isArray(point) && point.length === 2 &&
      Number.isInteger(point[0]) && point[0] >= 0 && point[0] <= SIZE &&
      Number.isInteger(point[1]) && point[1] >= 0 && point[1] <= MAX_HEIGHT);
}

export function validInk(strokes) {
  return Array.isArray(strokes) && strokes.length <= MAX_STROKES && strokes.every(validStroke);
}

function distanceToLineSquared([x, y], [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay;
  const projection = ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1);
  const t = Math.max(0, Math.min(1, projection));
  return (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2;
}

function side([ax, ay], [bx, by], [x, y]) {
  return (bx - ax) * (y - ay) - (by - ay) * (x - ax);
}

function touchesStroke(stroke, a, b) {
  const radius = Math.max(14, stroke.width);
  const limit = radius ** 2;
  const left = Math.min(a[0], b[0]) - radius, right = Math.max(a[0], b[0]) + radius;
  const top = Math.min(a[1], b[1]) - radius, bottom = Math.max(a[1], b[1]) + radius;
  return stroke.points.some((p, index) => {
    const q = stroke.points[index - 1] || p;
    if (Math.max(p[0], q[0]) < left || Math.min(p[0], q[0]) > right ||
        Math.max(p[1], q[1]) < top || Math.min(p[1], q[1]) > bottom) return false;
    return (side(a, b, p) * side(a, b, q) < 0 && side(p, q, a) * side(p, q, b) < 0) ||
      Math.min(distanceToLineSquared(a, p, q), distanceToLineSquared(b, p, q),
        distanceToLineSquared(p, a, b), distanceToLineSquared(q, a, b)) <= limit;
  });
}

export function setInkCursor(surface, { tool, color }) {
  const ink = palette.includes(color) ? color : palette[0];
  const pen = `<path d="m3 21 5-1L21 7l-4-4L4 16Z" fill="${ink}" stroke="white" stroke-width="1.5"/><path d="m4 17 3 3" stroke="#20282b"/>`;
  const eraser = '<path d="m3 16 10-12 8 7-9 10H8Z" fill="#f3c6ba" stroke="#20282b" stroke-width="1.5"/><path d="m8 10 8 7" stroke="#20282b"/>';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24">${tool === "erase" ? eraser : pen}</svg>`;
  surface.style.setProperty("--ink-cursor", `url("data:image/svg+xml,${encodeURIComponent(svg)}") 3 21, default`);
}

export function setupPageInk({ surface, paper, settings, width, undo, redo, status }, storage = globalThis.localStorage) {
  const target = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  target.setAttribute("width", "100%");
  target.setAttribute("height", "100%");
  target.setAttribute("fill", "transparent");
  function discardSavedInk() {
    try { storage.removeItem(INK_KEY); return true; }
    catch { return false; }
  }
  let strokes = [];
  let active;
  const past = [], future = [];
  const paths = new Map();
  try {
    const saved = JSON.parse(storage.getItem(INK_KEY) || "[]");
    if (validInk(saved)) strokes = saved;
  } catch {}

  function updatePath(path, points) {
    const [x, y] = points[0];
    const line = points.length === 1 ? `${x + .01} ${y}` : points.slice(1).map(point => point.join(" ")).join(" ");
    path.setAttribute("d", `M ${x} ${y} L ${line}`);
  }

  function makePath(stroke) {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", stroke.color);
    path.setAttribute("stroke-width", stroke.width);
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");
    path.setAttribute("opacity", stroke.highlight ? ".32" : "1");
    updatePath(path, stroke.points);
    return path;
  }

  function resize() {
    const box = paper.getBoundingClientRect();
    if (!box.width) return;
    const scale = SIZE / box.width;
    const height = Math.max(1, box.height * scale);
    surface.setAttribute("viewBox", `0 0 ${SIZE} ${height}`);
    paper.style.setProperty("--ink-space", end ? `${(end + END_SPACE) / scale}px` : "0px");
  }

  let end = 0;
  function updateControls() {
    undo.disabled = Boolean(active) || !past.length;
    if (redo) redo.disabled = Boolean(active) || !future.length;
  }
  function render() {
    const visible = strokes.filter(stroke => stroke.points.length);
    end = visible.reduce((max, stroke) => Math.max(max, ...stroke.points.map(point => point[1])), 0);
    paths.clear();
    for (const stroke of visible) paths.set(stroke, makePath(stroke));
    surface.replaceChildren(target, ...paths.values());
    resize();
    updateControls();
  }

  function save(message) {
    render();
    try { storage.setItem(INK_KEY, JSON.stringify(strokes)); status.textContent = message; }
    catch { status.textContent = "Could not save this drawing on this device."; }
  }

  function point(event) {
    const box = surface.getBoundingClientRect();
    const scale = SIZE / Math.max(1, box.width);
    return [Math.min(SIZE, Math.max(0, Math.round((event.clientX - box.left) * scale))),
      Math.min(MAX_HEIGHT, Math.max(0, Math.round((event.clientY - box.top) * scale)))];
  }

  function saveChange(next, message) {
    past.push(strokes);
    if (past.length > MAX_HISTORY) past.shift();
    future.length = 0;
    strokes = next;
    save(message);
  }

  function sweep(gesture, location) {
    for (const stroke of strokes) {
      if (gesture.removed.has(stroke) || !touchesStroke(stroke, gesture.location, location)) continue;
      gesture.removed.add(stroke);
      paths.get(stroke)?.remove();
    }
    gesture.location = location;
  }

  function addPoint(gesture, location) {
    const [x, y] = gesture.stroke.points.at(-1);
    if (Math.hypot(x - location[0], y - location[1]) < 2) return;
    const points = gesture.stroke.points;
    if (points.length >= MAX_POINTS) gesture.stroke.points = points.filter((_, index) => index % 2 === 0);
    gesture.stroke.points.push(location);
    updatePath(gesture.path, gesture.stroke.points);
  }

  function endGesture() {
    const gesture = active;
    active = undefined;
    if (paper.hasPointerCapture(gesture.pointer)) paper.releasePointerCapture(gesture.pointer);
    return gesture;
  }

  surface.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0 || active) return;
    const erase = settings.tool === "erase";
    if (!erase && strokes.length >= MAX_STROKES) {
      status.textContent = "This sketch reached its stroke limit.";
      return;
    }
    const location = point(event);
    // Keep capture on the page while transient SVG stroke elements change.
    paper.setPointerCapture(event.pointerId);
    if (erase) {
      active = { pointer: event.pointerId, location, removed: new Set() };
      sweep(active, location);
      updateControls();
      return;
    }
    const selectedWidth = Number(width.value);
    const stroke = { points: [location], color: palette.includes(settings.color) ? settings.color : palette[0],
      width: [3, 7, 13].includes(selectedWidth) ? selectedWidth : 3, highlight: settings.tool === "highlight" };
    active = { pointer: event.pointerId, stroke, path: makePath(stroke) };
    surface.append(active.path);
    updateControls();
  });
  paper.addEventListener("pointermove", event => {
    if (active?.pointer !== event.pointerId) return;
    const location = point(event);
    if (active.removed) sweep(active, location);
    else addPoint(active, location);
  });
  paper.addEventListener("pointerup", event => {
    if (active?.pointer !== event.pointerId) return;
    const gesture = endGesture();
    const location = point(event);
    if (gesture.removed) {
      sweep(gesture, location);
      if (gesture.removed.size) {
        saveChange(strokes.filter(stroke => !gesture.removed.has(stroke)), "Drawing erased.");
      } else updateControls();
    } else {
      addPoint(gesture, location);
      saveChange([...strokes, gesture.stroke], "Drawing saved on this device.");
    }
  });
  function cancelGesture(event) {
    if (!active || (event && active.pointer !== event.pointerId)) return;
    endGesture();
    render();
  }
  paper.addEventListener("pointercancel", cancelGesture);
  paper.addEventListener("lostpointercapture", cancelGesture);
  new MutationObserver(() => {
    if (!paper.hasAttribute("data-drawing")) cancelGesture();
  }).observe(paper, { attributes: true, attributeFilter: ["data-drawing"] });
  undo.addEventListener("click", () => {
    if (active || !past.length) return;
    future.push(strokes);
    strokes = past.pop();
    save("Last drawing change undone.");
  });
  redo?.addEventListener("click", () => {
    if (active || !future.length) return;
    past.push(strokes);
    strokes = future.pop();
    save("Drawing change redone.");
  });
  new ResizeObserver(resize).observe(paper);
  setInkCursor(surface, settings);
  render();
  return () => {
    if (active) endGesture();
    strokes = [];
    past.length = future.length = 0;
    render();
    status.textContent = "";
    return discardSavedInk();
  };
}
