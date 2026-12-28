let worker;
let sequence = 0;
let preparedModel;
const pending = new Map();

function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL("./asr-worker.js", import.meta.url), { type: "module" });
  worker.addEventListener("message", ({ data }) => {
    const request = pending.get(data.id);
    if (!request) return;
    if (data.type === "progress") {
      request.onProgress?.(data.progress);
      return;
    }
    pending.delete(data.id);
    clearTimeout(request.timer);
    if (data.type === "result") request.resolve(data.text);
    else if (data.type === "ready") {
      preparedModel = request.model;
      request.resolve();
    } else request.reject(new Error(data.message || "On-device speech recognition failed."));
  });
  worker.addEventListener("error", event => {
    cancelTranscription(event.message || "Speech worker stopped.");
  });
  worker.addEventListener("messageerror", () => cancelTranscription("Could not read the speech worker response."));
  return worker;
}

export function cancelTranscription(message = "Transcription cancelled.") {
  for (const request of pending.values()) {
    clearTimeout(request.timer);
    request.reject(new Error(message));
  }
  pending.clear();
  worker?.terminate();
  worker = undefined;
  preparedModel = undefined;
}

export const isSpeechPrepared = model => Boolean(worker && preparedModel === model);

function requestWorker(message, onProgress, limit, transfer) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => cancelTranscription("Speech processing timed out. Check the model and try again."), limit);
    pending.set(id, { resolve, reject, onProgress, timer, model: message.model });
    try {
      getWorker().postMessage({ ...message, id }, transfer || []);
    } catch (error) {
      pending.delete(id);
      clearTimeout(timer);
      reject(error);
    }
  });
}

export function prepareSpeechModel(model = "base", onProgress) {
  if (isSpeechPrepared(model)) return Promise.resolve();
  return requestWorker({ type: "prepare", model }, onProgress, 420_000);
}

export function transcribeOnDevice(audio, language, onProgress, { model = "base", live = false, preferred, translateToEnglish = false } = {}) {
  const limit = live ? 90_000 : 420_000;
  return requestWorker({ type: "transcribe", audio, language, model, live, preferred, translateToEnglish }, onProgress, limit, [audio.buffer]);
}
