
import { hasSpeechEnergy, SPEECH_SAMPLE_RATE as RATE } from "./audio-capture.js";

const WORD = /[\p{L}\p{N}]/u;
const cleanWord = word => word.toLowerCase().replace(/^\p{P}+|\p{P}+$/gu, "");

export function removeOverlap(previous, next) {
  const last = previous.trim().split(/\s+/u);
  const incoming = [...next.matchAll(/\S+/gu)];
  for (let size = Math.min(6, last.length, incoming.length); size >= 2; size--) {
    if (last.slice(-size).every((word, index) =>
      cleanWord(word) && cleanWord(word) === cleanWord(incoming[index][0]))) {
      return incoming[size] ? next.slice(incoming[size].index) : "";
    }
  }
  return next;
}

export function createLiveSession({ id, decode, transform, onEvent, onPressure },
  { block = RATE * 5, minimum = RATE * 2, overlap = Math.floor(RATE * .65), queueLimit = 4 } = {}) {
  const queue = [];
  const samples = new Float32Array(block);
  let length = 0;
  let total = 0;
  let voiced = 0;
  let quiet = 0;
  let previousTail = new Float32Array();
  let segmentId = 0;
  let running = false;
  let active = true;
  let finishing;
  let previousText = "";
  let lastEnd = 0;
  let draft;
  let settleTimer;
  const conversion = new AbortController();
  const notify = (type, segment) => onEvent({ type, ...segment, sessionId: id });

  function finalize() {
    clearTimeout(settleTimer);
    if (draft) notify("final", draft);
    draft = undefined;
  }

  async function drain() {
    if (running || !active) return;
    running = true;
    while (active && queue.length) {
      const item = queue.shift();
      try {
        const { text = "", language, uncertain, translateEnglish } = await decode(item.audio, item);
        if (!active) break;
        finalize();
        const raw = String(text).trim();
        const next = item.overlaps && item.start === lastEnd ? removeOverlap(previousText, raw) : raw;
        previousText = raw;
        lastEnd = item.end;
        if (!next || !WORD.test(next)) {
          if (!raw && uncertain) notify("gap", { segmentId: item.segmentId, startMs: item.start / 16,
            endMs: item.end / 16, reason: "Language uncertain. Try a manual language hint." });
          continue;
        }
        const segment = { segmentId: item.segmentId, startMs: item.start / 16, endMs: item.end / 16,
          language, uncertain: Boolean(uncertain), text: next };
        notify("source", segment);
        let output = next;
        try {
          if (transform) output = await transform(next, language, conversion.signal, translateEnglish);
        } catch (error) {
          if (!active) break;
          notify("gap", { ...segment, text: undefined, reason: error.message || "Translation failed. Review the original." });
          continue;
        }
        if (!active) break;
        draft = { ...segment, text: output };
        notify("provisional", draft);
        settleTimer = setTimeout(finalize, 850);
      } catch (error) {
        if (!active) break;
        finalize();
        notify("gap", { segmentId: item.segmentId, startMs: item.start / 16,
          endMs: item.end / 16, reason: String(error?.message || "Could not decode this section.") });
        onPressure("Speech processing stopped on this section. Check the model before resuming.");
      }
    }
    running = false;
    if (finishing) {
      finalize();
      active = false;
      finishing();
    }
  }

  function flush() {
    if (!active || !length) return;
    const start = total - length;
    const end = total;
    const hasVoice = voiced >= Math.min(length * .3, RATE * .19);
    if (hasVoice && queue.length >= queueLimit) {
      notify("gap", { segmentId: ++segmentId, startMs: start / 16, endMs: end / 16,
        reason: "This section could not be queued because the device fell behind." });
      previousTail = new Float32Array();
      onPressure("The device fell behind. Recording paused. Resume after the backlog clears.");
    } else if (hasVoice) {
      const audio = new Float32Array(previousTail.length + length);
      audio.set(previousTail);
      audio.set(samples.subarray(0, length), previousTail.length);
      queue.push({ audio, segmentId: ++segmentId, start, end, overlaps: previousTail.length > 0 });
      previousTail = quiet >= RATE * .45 ? new Float32Array() : samples.slice(Math.max(0, length - overlap), length);
      void drain();
      if (queue.length >= queueLimit - 1) onPressure("The device is catching up. Recording paused. Resume when ready.");
    } else previousTail = new Float32Array();
    length = voiced = quiet = 0;
  }

  return {
    feed(frame) {
      if (!active || finishing) return;
      for (let offset = 0; offset < frame.length;) {
        const portion = frame.subarray(offset, offset + block - length);
        if (hasSpeechEnergy(portion, .0045, .022)) {
          voiced += portion.length;
          quiet = 0;
        } else quiet += portion.length;
        samples.set(portion, length);
        length += portion.length;
        total += portion.length;
        offset += portion.length;
        if (length === block || (length >= minimum && voiced && quiet >= RATE * .48)) flush();
      }
    },
    pause() { flush(); previousTail = new Float32Array(); },
    canResume: () => active && queue.length < queueLimit - 1,
    finish() {
      if (!active || finishing) return Promise.resolve();
      flush();
      if (!running && !queue.length) {
        finalize();
        active = false;
        return Promise.resolve();
      }
      return new Promise(resolve => { finishing = resolve; });
    },
    abort() {
      active = false;
      conversion.abort();
      queue.length = 0;
      clearTimeout(settleTimer);
      draft = undefined;
      finishing?.();
    },
  };
}
