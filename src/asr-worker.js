import { joinSpeech, speechWindows } from "./transcription-windows.js";
import { detectWhisperLanguage } from "./whisper-language.js";
import { chooseLiveLanguage, validLiveText, formatTranscript } from "./transcript-quality.js";

const MODELS = {
  base: { id: "onnx-community/whisper-base", revision: "27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c" },
  hindi: { id: "John-Elliot/whisper-hindi-small-onnx", revision: "9232f7044c9c1f52eb88432ba8d56775c2cf51e0" },
};
const TRANSFORMERS_URL = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2";
let transcriberPromise;
let loadedModel;
let progressId;

async function loadTranscriber(id, modelKey = "base") {
  progressId = id;
  if (!transcriberPromise || loadedModel !== modelKey) {
    const previous = transcriberPromise;
    loadedModel = modelKey;
    const model = MODELS[modelKey];
    const pending = (async () => {
      if (previous) await previous.then(({ transcriber }) => transcriber.dispose()).catch(() => {});
      const { env, pipeline, LogitsProcessorList } = await import(TRANSFORMERS_URL);
      env.useBrowserCache = true;
      env.allowLocalModels = false;
      // Import ONNX Runtime's factory from the pinned CDN without a blob script.
      // The speech worker stays off the UI thread even with one WASM thread.
      env.useWasmCache = false;
      env.backends.onnx.wasm.numThreads = 1;
      const supportsWebGPU = typeof navigator !== "undefined" && "gpu" in navigator;
      const devices = supportsWebGPU ? ["wasm", "webgpu"] : ["wasm"];
      let lastError;
      for (const device of devices) {
        try {
          const transcriber = await pipeline("automatic-speech-recognition", model.id, {
            dtype: "q8",
            device,
            ...(model.revision ? { revision: model.revision } : {}),
            progress_callback: progress => {
              if (progressId !== undefined) self.postMessage({ id: progressId, type: "progress", progress });
            },
          });
          return { transcriber, LogitsProcessorList };
        } catch (error) {
          lastError = error;
        }
      }
      throw lastError || new Error("Could not load the speech model.");
    })().catch(error => {
      if (transcriberPromise === pending) transcriberPromise = undefined;
      throw error;
    });
    transcriberPromise = pending;
  }
  return transcriberPromise;
}

async function recognize(transcriber, audio, language, task = "transcribe") {
  const result = await transcriber(audio, {
    sampling_rate: 16000,
    task,
    chunk_length_s: 30,
    stride_length_s: 5,
    max_new_tokens: Math.min(210, Math.max(24, Math.ceil(audio.length / 16000 * 9))),
    language,
  });
  return String(result?.text || "").trim();
}

async function recognizeAuto(id, audio, report, preferred) {
  const { transcriber, LogitsProcessorList } = await loadTranscriber(id);
  const windows = [...speechWindows(audio)];
  let text = "";
  let overlap = false;
  let paragraph = false;
  let hint = preferred;
  for (const [index, window] of windows.entries()) {
    report({ status: "detecting", segment: index + 1, total: windows.length });
    const detection = await detectWhisperLanguage(transcriber, window.audio, LogitsProcessorList, { scores: true });
    const language = chooseLiveLanguage(detection, hint);
    if (!language) {
      report({ status: "uncertain" });
      continue;
    }
    report({ status: "recognizing", language });
    const next = validLiveText(await recognize(transcriber, window.audio, language), language);
    if (next) {
      text = joinSpeech(text, next, overlap, paragraph);
      hint ||= language;
    } else report({ status: "uncertain" });
    overlap = window.overlapsNext;
    paragraph = window.paragraphAfter;
  }
  return formatTranscript(text);
}

self.addEventListener("message", async ({ data }) => {
  const model = data?.model === "hindi" ? "hindi" : "base";
  if (!Number.isInteger(data?.id)) return;
  if (data.type === "prepare") {
    try {
      await loadTranscriber(data.id, model);
      self.postMessage({ id: data.id, type: "ready" });
    } catch (error) {
      self.postMessage({ id: data.id, type: "error", message: String(error?.message || "Could not prepare the model.").slice(0, 240) });
    }
    return;
  }
  if (data.type !== "transcribe") return;
  try {
    const report = progress => self.postMessage({ id: data.id, type: "progress", progress });
    const manualLanguage = model === "hindi" ? "hi" : data.language;
    let text;
    if (data.translateToEnglish) {
      const { transcriber } = await loadTranscriber(data.id, "base");
      text = validLiveText(formatTranscript(await recognize(transcriber, data.audio, "hi", "translate")), "en");
    } else if (data.live) {
      const { transcriber, LogitsProcessorList } = await loadTranscriber(data.id, model);
      let language = manualLanguage;
      if (!language) {
        report({ status: "detecting" });
        const detection = await detectWhisperLanguage(transcriber, data.audio, LogitsProcessorList, { scores: true });
        language = chooseLiveLanguage(detection, data.preferred);
      }
      if (language) {
        report({ status: "recognizing", language });
        text = validLiveText(formatTranscript(await recognize(transcriber, data.audio, language)), language);
      }
      if (!text) report({ status: "uncertain" });
      text ||= "";
    } else if (!manualLanguage) {
      text = await recognizeAuto(data.id, data.audio, report, data.preferred);
    } else {
      const { transcriber } = await loadTranscriber(data.id, model);
      report({ status: "recognizing", language: manualLanguage });
      text = validLiveText(formatTranscript(await recognize(transcriber, data.audio, manualLanguage)), manualLanguage);
      if (!text) report({ status: "uncertain" });
    }
    self.postMessage({ id: data.id, type: "result", text });
  } catch (error) {
    self.postMessage({ id: data.id, type: "error", message: String(error?.message || "Speech recognition failed.").slice(0, 240) });
  }
});
