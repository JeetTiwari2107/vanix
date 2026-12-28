
import { resampleAudio, SPEECH_SAMPLE_RATE } from "./audio-capture.js";

export function createCaptureContext() {
  const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!Context || typeof AudioWorkletNode === "undefined") throw new Error("Live audio is unavailable in this browser. Open an audio file or type in the notebook.");
  let context;
  try { context = new Context({ sampleRate: SPEECH_SAMPLE_RATE }); }
  catch { context = new Context(); }
  if (!context.audioWorklet) {
    void context.close().catch(() => {});
    throw new Error("Live audio is unavailable in this browser. Open an audio file or type in the notebook.");
  }
  return context;
}

export async function connectPcm(context, stream, onPcm, onError) {
  await context.audioWorklet.addModule(new URL("./pcm-worklet.js", import.meta.url));
  const input = context.createMediaStreamSource(stream);
  const node = new AudioWorkletNode(context, "vanix-pcm");
  let command = 0;
  let pending;
  let closed = false;
  node.port.onmessage = ({ data }) => {
    if (data.type === "pcm") onPcm(resampleAudio(data.pcm, context.sampleRate));
    if (data.type === "flushed" && data.id === pending?.id) pending.finish(true);
  };
  node.addEventListener("processorerror", () => onError("Audio processing was interrupted."));
  try {
    input.connect(node);
    node.connect(context.destination);
    await context.resume();
  } catch (error) {
    input.disconnect();
    node.disconnect();
    node.port.close();
    throw error;
  }

  function flush(type) {
    if (pending) return pending.promise;
    const id = ++command;
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    const timeout = setTimeout(() => pending?.finish(false), 1500);
    pending = {
      id, promise,
      finish(completed) {
        clearTimeout(timeout);
        pending = undefined;
        resolve(completed);
      },
    };
    node.port.postMessage({ type, id });
    return promise;
  }

  return {
    pause: () => flush("pause"),
    stop: () => flush("stop"),
    resume: () => node.port.postMessage({ type: "resume" }),
    close() {
      if (closed) return;
      closed = true;
      pending?.finish(false);
      input.disconnect();
      node.disconnect();
      node.port.close();
    },
  };
}
