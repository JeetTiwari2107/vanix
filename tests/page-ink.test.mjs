import assert from "node:assert/strict";
import test from "node:test";
import { setupPageInk } from "../src/page-ink.js";

const inkKey = "vanix.page-ink.v1";
const pen = "#22564d";

class Surface extends EventTarget {
  children = [];
  style = { setProperty() {} };
  attributes = new Map();
  captured = new Set();

  setAttribute(name, value) { this.attributes.set(name, value); }
  getBoundingClientRect() { return { width: 1000, height: 800, left: 0, top: 0 }; }
  setPointerCapture(id) { this.captured.add(id); }
  hasPointerCapture(id) { return this.captured.has(id); }
  releasePointerCapture(id) { this.captured.delete(id); }
  append(child) { child.parent = this; this.children.push(child); }
  replaceChildren(...children) { this.children = []; children.forEach(child => this.append(child)); }
  remove() { this.parent.children = this.parent.children.filter(child => child !== this); }
}

function sketch(t) {
  for (const [name, value] of Object.entries({
    document: { createElementNS: () => new Surface() },
    ResizeObserver: class { observe() {} },
    MutationObserver: class { observe() {} },
  })) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (old) Object.defineProperty(globalThis, name, old);
      else delete globalThis[name];
    });
  }
  const surface = new Surface(), paper = new Surface();
  const settings = { color: pen, tool: "pen" };
  const undo = new EventTarget(), redo = new EventTarget();
  const values = new Map();
  let writes = 0;
  const clear = setupPageInk({ surface, paper, settings, width: { value: "7" }, undo, redo, status: {} }, {
    getItem: key => values.get(key),
    setItem(key, value) { writes++; values.set(key, value); },
    removeItem: key => values.delete(key),
  });
  const pointer = (type, clientX, clientY) => (type === "pointerdown" ? surface : paper).dispatchEvent(Object.assign(new Event(type), {
    pointerId: 7, isPrimary: true, button: 0, clientX, clientY,
  }));
  function drawLine(x) {
    pointer("pointerdown", x, 50);
    pointer("pointermove", x, 250);
    pointer("pointerup", x, 250);
  }
  return {
    paper, settings, undo, redo, clear, drawLine, pointer,
    click: button => button.dispatchEvent(new Event("click")),
    saved: () => JSON.parse(values.get(inkKey) || "null"),
    strokeCount: () => surface.children.length - 1,
    writes: () => writes,
  };
}

test("a single eraser drag hits line interiors and crossing points and makes one undo", t => {
  const state = sketch(t);
  state.drawLine(60);
  state.settings.tool = "highlight";
  state.drawLine(180);
  const original = state.saved();
  assert.equal(original.length, 2);
  assert.equal(original[1].highlight, true);
  state.settings.tool = "erase";
  state.pointer("pointerdown", 60, 135);
  state.pointer("pointermove", 230, 135);
  assert.equal(state.strokeCount(), 0);
  assert.equal(state.writes(), 2, "erase previews do not write");
  state.pointer("pointerup", 230, 135);
  assert.deepEqual(state.saved(), []);
  state.click(state.undo);
  assert.deepEqual(state.saved(), original);
  state.click(state.undo);
  assert.deepEqual(state.saved(), original.slice(0, 1));
  state.click(state.redo);
  assert.deepEqual(state.saved(), original);
  state.click(state.redo);
  assert.deepEqual(state.saved(), []);
});

test("cancelled eraser previews restore the original and clearing drops all history", t => {
  const state = sketch(t);
  state.drawLine(60);
  const original = state.saved();
  state.settings.tool = "erase";
  state.pointer("pointerdown", 60, 135);
  assert.equal(state.strokeCount(), 0);
  state.pointer("pointercancel", 60, 135);
  assert.equal(state.strokeCount(), 1);
  assert.deepEqual(state.saved(), original);
  assert.equal(state.writes(), 1);
  state.pointer("pointerdown", 60, 135);
  assert.equal(state.clear(), true);
  state.pointer("pointerup", 70, 135);
  state.click(state.undo);
  state.click(state.redo);
  assert.equal(state.saved(), null);
  assert.equal(state.strokeCount(), 0);
  assert.equal(state.paper.hasPointerCapture(7), false);
});

test("a new gesture after undo drops the old redo and captures its final point", t => {
  const state = sketch(t);
  state.drawLine(60);
  state.click(state.undo);
  state.pointer("pointerdown", 180, 50);
  state.pointer("pointerup", 200, 250);
  state.click(state.redo);
  assert.deepEqual(state.saved(), [{
    color: pen, width: 7, highlight: false, points: [[180, 50], [200, 250]],
  }]);
  assert.equal(state.redo.disabled, true);
});

test("lost pointer capture cancels the preview without recording a history step", t => {
  const state = sketch(t);
  state.drawLine(60);
  const original = state.saved();
  state.settings.tool = "erase";
  state.pointer("pointerdown", 60, 135);
  state.paper.releasePointerCapture(7);
  state.pointer("lostpointercapture", 60, 135);
  assert.equal(state.strokeCount(), 1);
  assert.deepEqual(state.saved(), original);
  state.click(state.undo);
  assert.deepEqual(state.saved(), []);
});

test("drawing history retains only the last 32 changes", t => {
  const state = sketch(t);
  for (let index = 0; index < 35; index++) state.drawLine(20 + index);
  for (let index = 0; index < 35; index++) state.click(state.undo);
  assert.equal(state.saved().length, 3);
  assert.equal(state.undo.disabled, true);
  for (let index = 0; index < 32; index++) state.click(state.redo);
  assert.equal(state.saved().length, 35);
  assert.equal(state.redo.disabled, true);
});
