
import { SPEECH_SAMPLE_RATE as RATE, hasSpeechEnergy } from "./audio-capture.js";

// Recheck language around pauses or within a long continuous recording.
export function* speechWindows(audio) {
  const frame = RATE / 20;
  let offset = 0;
  while (offset < audio.length) {
    const remaining = audio.length - offset;
    const boundary = Math.min(audio.length, offset + 23 * RATE);
    let pauseFrame;
    let pauseLength = 0;
    let silence = 0;
    for (let position = offset; position < Math.min(boundary, audio.length); position += frame) {
      const quiet = !hasSpeechEnergy(audio.subarray(position, position + frame), .005, .018);
      if (quiet) { silence++; continue; }
      if (silence >= 10) {
        const middle = position - Math.floor(silence / 2) * frame;
        const minSection = silence >= 14 ? 1.4 : 3;
        if (middle - offset >= minSection * RATE && audio.length - middle >= RATE) {
          pauseFrame = middle;
          pauseLength = silence * frame / RATE;
          break;
        }
      }
      silence = 0;
    }
    const end = pauseFrame || (remaining <= 25 * RATE ? audio.length : boundary);
    const audioWindow = audio.subarray(offset, end);
    if (hasSpeechEnergy(audioWindow)) yield { audio: audioWindow, end, overlapsNext: !pauseFrame && end < audio.length,
      paragraphAfter: pauseLength >= 1.05 };
    offset = !pauseFrame && end < audio.length ? end - RATE : end;
  }
}

export function joinSpeech(previous, next, overlap, paragraph = true) {
  const text = next.trim();
  if (!previous || !text) return previous || text;
  if (!overlap) {
    if (paragraph) return previous + "\n" + text;
    const continuation = /^(?:(?:और|तथा|एवं)(?=\s)|(?:and|or)\b)/iu.test(text);
    return (continuation ? previous.replace(/[.!?।]+$/u, "") : previous) + " " + text;
  }
  const first = previous.split(/\s+/u);
  const second = [...text.matchAll(/\S+/gu)];
  const word = value => value.toLowerCase().replace(/^\p{P}+|\p{P}+$/gu, "");
  for (let size = Math.min(8, first.length, second.length); size >= 2; size--) {
    if (first.slice(-size).every((item, index) => word(item) && word(item) === word(second[index][0]))) {
      if (!second[size]) return previous;
      const prefix = /[,.;:!?।]\s*$/u.test(first.at(-1)) && !/[,.;:!?।]\s*$/u.test(second[size - 1][0])
        ? previous.replace(/[,.;:!?।]+$/u, "") : previous;
      return prefix + " " + text.slice(second[size].index);
    }
  }
  return previous + " " + text;
}
