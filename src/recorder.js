
import { microphoneConstraints, microphoneErrorMessage, decodeToMono16k, hasSpeechEnergy, MAX_AUDIO_BYTES } from "./audio-capture.js";
import { cancelTranscription, isSpeechPrepared, prepareSpeechModel, transcribeOnDevice } from "./asr-client.js";
import { createCaptureContext, connectPcm } from "./pcm-input.js";
import { createLiveSession } from "./live-session.js";

const outputKey = "vanix.dictation-output";
const languageKey = "vanix.asr-language";

function speechOptions(value) {
  if (["", "auto-hi", "auto-en", "hinglish"].includes(value)) {
    return { model: "base", language: null, preferred: value === "auto-en" ? "en" :
      value === "auto-hi" || value === "hinglish" ? "hi" : undefined };
  }
  if (value === "hi-enhanced") return { model: "hindi", language: "hi" };
  return { model: "base", language: value };
}

export function microphoneLock() {
  if (!navigator.locks?.request) return Promise.resolve(() => {});
  return new Promise((resolve, reject) => {
    navigator.locks.request("vanix-microphone", { ifAvailable: true }, lock => {
      if (!lock) { resolve(null); return; }
      return new Promise(done => { resolve(done); });
    }).catch(reject);
  });
}

function modelMessage(progress) {
  if (progress.status === "progress" && Number.isFinite(progress.progress)) {
    return progress.progress >= 100 ? "Preparing the speech model…" :
      "Downloading a model file · " + Math.round(progress.progress) + "%";
  }
  return "";
}

export function setupRecorder(ui, onTranscript, onLive = () => {}, adapter = {}) {
  const makeContext = adapter.createContext || createCaptureContext;
  const connect = adapter.connect || connectPcm;
  const prepared = adapter.isPrepared || isSpeechPrepared;
  const prepare = adapter.prepare || prepareSpeechModel;
  const decodeSpeech = adapter.transcribe || transcribeOnDevice;
  const output = adapter.output;
  const selectedOutput = () => ui.output?.value || "original";
  const speechModel = () => speechOptions(ui.language.value).model;
  const useTextTranslation = () => speechModel() === "hindi" && selectedOutput() === "en";
  const outputReady = () => !output || output.ready(selectedOutput(), useTextTranslation());
  let operation = 0;
  let phase = "idle";
  let context, input, stream, session, clock, unlock;
  let started = 0;
  let recognizedSections = 0;
  let hadGaps = false;
  let pausedSince = 0;
  let pausedFor = 0;
  const languages = typeof Intl.DisplayNames === "function" ? new Intl.DisplayNames(["en"], { type: "language" }) : null;

  function setStatus(text, error = false) {
    if (ui.status.textContent !== text) ui.status.textContent = text;
    ui.status.toggleAttribute("data-error", error);
  }

  function setPhase(next) {
    phase = next;
    const recording = next === "recording";
    const paused = next === "paused";
    const idle = next === "idle";
    ui.mic.disabled = !(recording || paused || idle);
    ui.mic.toggleAttribute("data-recording", recording || paused);
    const label = recording || paused ? "Stop dictation" : "Start dictation";
    if (ui.label) ui.label.textContent = recording || paused ? "Stop" : "Record";
    ui.mic.setAttribute?.("aria-label", label);
    ui.mic.title = label;
    ui.cancel.hidden = idle;
    ui.live.hidden = !(recording || paused);
    ui.language.disabled = ui.file.disabled = !idle;
    if (ui.output) ui.output.disabled = !idle;
    if (ui.pause) {
      ui.pause.hidden = !(recording || paused);
      const action = paused ? "Resume" : "Pause";
      if (ui.pauseCaption) {
        ui.pauseCaption.textContent = paused ? "▶" : "Ⅱ";
        ui.pause.setAttribute("aria-label", action + " dictation");
        ui.pause.title = action + " dictation";
      } else ui.pause.textContent = action;
    }
    if (ui.prepare) {
      ui.prepare.disabled = !idle;
      ui.prepare.textContent = prepared(speechOptions(ui.language.value).model) && outputReady() ? "Speech ready" : "Prepare speech";
    }
  }

  function release() {
    clearInterval(clock);
    stream?.getTracks().forEach(track => track.stop());
    input?.close();
    if (context?.state !== "closed") void context?.close().catch(() => {});
    unlock?.();
    input = stream = context = unlock = undefined;
  }

  function nameOf(code) {
    try { return languages?.of(code) || code; } catch { return code; }
  }

  function report(progress, turn) {
    if (turn !== operation) return;
    const loading = modelMessage(progress);
    if (loading) setStatus(loading);
    if (progress.status === "recognizing" && progress.language) {
      ui.detected.textContent = nameOf(progress.language);
      ui.detected.hidden = false;
    }
    if (progress.status === "uncertain") {
      ui.detected.textContent = "Language uncertain";
      ui.detected.hidden = false;
    }
  }

  function tick() {
    const now = pausedSince || performance.now();
    const elapsed = Math.floor(Math.max(0, now - started - pausedFor) / 1000);
    ui.time.textContent = Math.floor(elapsed / 60) + ":" + String(elapsed % 60).padStart(2, "0");
  }

  async function pause(message = "Paused. Resume or stop when ready.") {
    if (phase !== "recording") return;
    const turn = operation;
    const capture = input;
    pausedSince = performance.now();
    setPhase("paused");
    if (ui.pause) ui.pause.disabled = true;
    setStatus(message);
    let complete = false;
    try { complete = await capture.pause(); } catch { /* Treat a worklet error as an unconfirmed pause. */ }
    if (turn !== operation || phase !== "paused") return;
    session.pause();
    stream.getAudioTracks().forEach(track => { track.enabled = false; });
    if (!complete) setStatus("The audio device did not acknowledge the pause. Review the final words before continuing.", true);
    if (ui.pause) ui.pause.disabled = false;
  }

  function resume() {
    if (phase !== "paused" || ui.pause?.disabled) return;
    if (!session.canResume()) {
      setStatus("Still processing earlier speech. Wait a moment, then resume.");
      return;
    }
    pausedFor += performance.now() - pausedSince;
    pausedSince = 0;
    stream.getAudioTracks().forEach(track => { track.enabled = true; });
    input.resume();
    setPhase("recording");
    setStatus("Listening…");
  }

  async function stop(details = "") {
    if (phase !== "recording" && phase !== "paused") return;
    const turn = operation;
    setPhase("transcribing");
    setStatus("Finishing the last speech section…");
    let complete = false;
    try { complete = await input.stop(); } catch { /* Release the microphone even if the worklet is gone. */ }
    if (turn !== operation) return;
    release();
    await session.finish();
    if (turn !== operation) return;
    setPhase("idle");
    if (!complete) onLive({ type: "gap", reason: "The final audio buffer was not confirmed." });
    onLive({ type: "stopped" });
    if (details || !complete) {
      setStatus(details || "The microphone stopped before the last buffer was confirmed.", true);
    } else if (!recognizedSections) {
      setStatus("No text was added. Check Original speech or try Hindi · larger model from the Auto menu.", true);
    } else if (hadGaps) {
      setStatus("Dictation stopped. Some sections need review in Original speech.", true);
    } else {
      setStatus("Dictation stopped. Review your note.");
    }
  }

  async function start() {
    if (phase !== "idle") return;
    if (!globalThis.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setStatus("Microphone needs a supported browser on HTTPS or localhost. You can still type or open a file.", true);
      return;
    }
    const options = speechOptions(ui.language.value);
    if (!prepared(options.model) || !outputReady()) {
      if (adapter.prepareOnRecord) {
        const pack = options.model === "hindi" ? "The Hindi speech model requires about 289 MB of model files." :
          "Whisper Base requires about 77 MB of model files.";
        const languagePack = selectedOutput() === "hi" || useTextTranslation() ?
          " Chrome may also download an on-device translation pack." : "";
        if (globalThis.confirm("Prepare local dictation? " + pack + languagePack +
          " The microphone opens when you tap it again after setup.")) {
          void prepareCapture();
        }
      } else setStatus("Choose Prepare speech first. This may download model files to this browser.", true);
      return;
    }
    const turn = ++operation;
    recognizedSections = 0;
    hadGaps = false;
    setPhase("requesting");
    setStatus("Opening the microphone…");
    ui.detected.hidden = true;
    let captured;
    try {
      adapter.beforeStart?.();
      context = makeContext();
      void context.resume().catch(() => {});
      const lock = await microphoneLock();
      if (turn !== operation) { lock?.(); return; }
      if (!lock) throw new Error("A different Vanix tab is already using the microphone.");
      unlock = lock;
      const reduction = ui.noise?.checked !== false;
      const constraints = microphoneConstraints(reduction);
      try { captured = await navigator.mediaDevices.getUserMedia(constraints); }
      catch (error) {
        if (error?.name !== "OverconstrainedError" || turn !== operation) throw error;
        captured = await navigator.mediaDevices.getUserMedia({ audio: true });
      }
      if (turn !== operation) { captured.getTracks().forEach(track => track.stop()); return; }
      stream = captured;
      const id = globalThis.crypto?.randomUUID?.() || "capture-" + performance.now();
      let preferred = options.preferred;
      const target = selectedOutput();
      session = createLiveSession({
        id,
        transform: output ? (raw, language, signal, translate) => output.convert(raw, language, target, signal, translate) : undefined,
        onEvent(event) {
          if (turn !== operation) return;
          onLive(event);
          if (event.type === "final") recognizedSections++;
          if (event.type === "provisional" && ui.status.textContent === "Processing the first speech section…") {
            setStatus("Listening…");
          }
          if (event.type === "gap") {
            hadGaps = true;
            setStatus(event.reason, true);
          }
        },
        onPressure(message) { if (turn === operation) void pause(message); },
        async decode(pcm, item) {
          if (phase === "recording" && !recognizedSections && ui.status.textContent.startsWith("Listening…")) {
            setStatus("Processing the first speech section…");
          }
          let language, uncertain = false;
          const copy = target === "en" && options.model === "base" ? pcm.slice(pcm.length - (item.end - item.start)) : undefined;
          const text = await decodeSpeech(pcm, options.language, progress => {
            if (progress.status === "recognizing") language = progress.language;
            if (progress.status === "uncertain") uncertain = true;
            report(progress, turn);
          }, { ...options, preferred, live: true });
          if (turn === operation && !/[\p{L}\p{N}]/u.test(text) &&
              ui.status.textContent === "Processing the first speech section…") {
            setStatus("Listening… Waiting for clear speech.");
          }
          if (text && language && !options.preferred) preferred = language;
          const translateEnglish = copy ? () => decodeSpeech(copy, "hi", () => {}, {
            model: "base", live: true, translateToEnglish: true,
          }) : undefined;
          return { text, language, uncertain, translateEnglish };
        },
      });
      const capture = await connect(context, stream, pcm => {
        if (turn !== operation) return;
        let power = 0, clipped = 0;
        for (const sample of pcm) {
          power += sample * sample;
          if (Math.abs(sample) >= .985) clipped++;
        }
        ui.meter.value = Math.min(1, Math.sqrt(power / pcm.length) * 8);
        if (clipped / pcm.length > .025 && phase === "recording") setStatus("Microphone signal is loud and may be distorted.", true);
        session.feed(pcm);
      }, details => { if (turn === operation) void stop(details); });
      if (turn !== operation) { capture.close(); return; }
      input = capture;
      for (const track of stream.getAudioTracks()) {
        track.addEventListener?.("ended", () => { if (turn === operation) void stop("Microphone disconnected. Review the available text."); }, { once: true });
        track.addEventListener?.("mute", () => {
          if (turn === operation && phase === "recording") setStatus("The microphone is muted or interrupted.", true);
        });
        track.addEventListener?.("unmute", () => { if (turn === operation && phase === "recording") setStatus("Listening…"); });
      }
      started = performance.now();
      pausedSince = pausedFor = 0;
      clock = setInterval(tick, 250);
      onLive({ type: "started", sessionId: id });
      setPhase("recording");
      tick();
      const noise = stream.getAudioTracks()[0]?.getSettings?.().noiseSuppression;
      setStatus("Listening…" + (noise === true ? " Browser noise reduction is enabled." : ""));
    } catch (error) {
      if (turn !== operation) return;
      release();
      session?.abort();
      setPhase("idle");
      setStatus(error?.name === "Error" ? error.message : microphoneErrorMessage(error), true);
    }
  }

  async function openFile(file) {
    const turn = ++operation;
    setPhase("transcribing");
    setStatus("Checking the audio file…");
    try {
      if (!file.size || file.size > MAX_AUDIO_BYTES) throw new Error("Audio import supports files up to 20 MiB and two minutes for now.");
      const pcm = await decodeToMono16k(file);
      if (turn !== operation) return;
      if (!hasSpeechEnergy(pcm)) throw new Error("This file contains no recognizable audio signal.");
      const options = speechOptions(ui.language.value);
      if (!prepared(options.model) || !outputReady()) throw new Error("Tap the mic to prepare speech, then reopen this audio file.");
      setStatus("Transcribing the selected file…");
      let source;
      let skippedSpeech = false;
      const target = selectedOutput();
      const copy = target === "en" && options.model === "base" ? pcm.slice() : undefined;
      const text = await decodeSpeech(pcm, options.language, progress => {
        if (progress.status === "recognizing") {
          source = source && source !== progress.language ? "mixed" : progress.language;
        }
        if (progress.status === "uncertain") skippedSpeech = true;
        report(progress, turn);
      }, options);
      if (turn !== operation) return;
      if (!text) throw new Error("The model did not recognize words. Try a language hint.");
      onTranscript("", text);
      const translateEnglish = copy ? () => decodeSpeech(copy, "hi", () => {}, {
        model: "base", translateToEnglish: true,
      }) : undefined;
      const converted = output ? await output.convert(text, source === "mixed" ? "hi" : source,
        target, undefined, translateEnglish) : text;
      if (turn !== operation) return;
      onTranscript(converted, text);
      setStatus(skippedSpeech ? "Partial transcript added. Some speech was uncertain. Compare with the audio file." :
        "Audio file added to the note.", skippedSpeech);
    } catch (error) {
      if (turn === operation) setStatus(error?.name === "EncodingError" ?
        "Your browser could not decode this audio. Try a supported WAV, MP3, or M4A." : String(error?.message || "Could not import the audio."), true);
    } finally {
      if (turn === operation) setPhase("idle");
    }
  }

  function cancel() {
    if (phase === "idle") return;
    operation++;
    session?.abort();
    release();
    cancelTranscription();
    if (phase === "preparing") output?.reset();
    setPhase("idle");
    onLive({ type: "stopped" });
    setStatus("Cancelled. Text already added to the note is still there.");
  }

  async function prepareCapture() {
    if (phase !== "idle") return;
    const turn = ++operation;
    const { model } = speechOptions(ui.language.value);
    setPhase("preparing");
    setStatus("Preparing speech on this device…");
    try {
      if (!outputReady()) await output.prepare(selectedOutput(), message => {
        if (turn === operation) setStatus(message);
      }, useTextTranslation());
      if (turn !== operation) return;
      await prepare(model, progress => report(progress, turn));
      if (turn === operation) setStatus("Speech is ready. Tap the mic to start.");
    } catch (error) {
      if (turn === operation) setStatus(String(error?.message || "Could not prepare the speech model.").replace(/https?:\/\/\S+/gu, ""), true);
    } finally {
      if (turn === operation) setPhase("idle");
    }
  }
  ui.prepare?.addEventListener("click", prepareCapture);
  try {
    const saved = localStorage.getItem(languageKey);
    if ([...ui.language.options].some(option => option.value === saved)) ui.language.value = saved;
  } catch { /* Optional setting. */ }
  if (ui.output) {
    try {
      const saved = localStorage.getItem(outputKey);
      if ([...ui.output.options].some(option => option.value === saved)) ui.output.value = saved;
    } catch {}
    ui.output.addEventListener("change", () => {
      output?.reset();
      try { localStorage.setItem(outputKey, ui.output.value); } catch {}
      setPhase("idle");
      setStatus(selectedOutput() === "en" ? "Dictation will be written in English." :
        outputReady() ? "Original speech will be written as recognized." :
        "Prepare speech to enable the selected writing language.");
    });
  }
  ui.language.addEventListener("change", () => {
    output?.reset();
    try { localStorage.setItem(languageKey, ui.language.value); } catch {}
    setPhase("idle");
  });
  ui.mic.addEventListener("click", () => { if (phase === "idle") void start(); else void stop(); });
  ui.pause?.addEventListener("click", () => { if (phase === "paused") resume(); else void pause(); });
  ui.cancel.addEventListener("click", cancel);
  ui.file.addEventListener("change", () => {
    const file = ui.file.files?.[0];
    ui.file.value = "";
    if (file && phase === "idle") void openFile(file);
  });
  globalThis.addEventListener?.("pagehide", cancel);
  setPhase("idle");
  setStatus(adapter.prepareOnRecord ? "" : "Type anytime. Prepare speech before your first recording.");
}
