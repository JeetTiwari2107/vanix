import { microphoneConstraints, microphoneErrorMessage, recorderMimeType } from "./audio-capture.js";
import { microphoneLock } from "./recorder.js";

const QUEUE_BYTES = 8 * 1024 * 1024;
const formats = { "audio/webm": ".webm", "audio/mp4": ".m4a", "audio/ogg": ".ogg" };

/** Keep encoded fragments in order from the same recorder, with a bounded disk queue. */
export function encodedFileWriter(writable, onError, limit = QUEUE_BYTES) {
  let pending = 0;
  let finished = false;
  let writing = Promise.resolve();
  let failure;
  function fail(error) {
    if (failure) return;
    failure = error;
    onError(error);
  }
  return {
    push(data) {
      if (finished || failure || !data.size) return;
      if (pending + data.size > limit) {
        fail(new Error("Saving could not keep up. The recording was not written."));
        return;
      }
      pending += data.size;
      writing = writing.then(async () => {
        if (!failure && !finished) await writable.write(data);
      }).catch(fail).finally(() => { pending -= data.size; });
    },
    async close() {
      await writing;
      if (finished) return false;
      if (failure) throw failure;
      await writable.close();
      finished = true;
      return true;
    },
    async abort() {
      if (finished) return;
      finished = true;
      await writing;
      await writable.abort();
    },
  };
}

export function wireAudioFileRecording({ start, pause, cancel, status, noise, time }, beforeStart) {
  let capture;
  let clock;

  function controls(phase, message) {
    start.disabled = phase === "starting" || phase === "saving";
    start.textContent = ["recording", "paused"].includes(phase) ? "Stop & save audio" : "Record audio only";
    pause.hidden = !["recording", "paused"].includes(phase);
    pause.textContent = phase === "paused" ? "Resume audio" : "Pause audio";
    cancel.hidden = phase === "idle" || phase === "saving";
    time.hidden = !["recording", "paused"].includes(phase);
    status.textContent = message;
  }

  function release(current) {
    clearInterval(clock);
    current.stream?.getTracks().forEach(track => track.stop());
    current.unlock?.();
  }

  function updateTime(current) {
    const elapsed = Math.floor(((current.paused || performance.now()) - current.started - current.pausedFor) / 1000);
    time.textContent = Math.floor(elapsed / 60) + ":" + String(elapsed % 60).padStart(2, "0");
  }

  async function discard(current, message) {
    if (capture !== current) return;
    capture = undefined;
    if (current.recorder && current.recorder.state !== "inactive") current.recorder.stop();
    release(current);
    controls("saving", "Closing the local recording…");
    try { await current.file?.abort(); }
    catch { message = "Could not verify the partial file was discarded. Check the selected location."; }
    controls("idle", message);
  }

  async function begin() {
    const type = recorderMimeType();
    if (!globalThis.isSecureContext || !globalThis.showSaveFilePicker || !type || !navigator.mediaDevices?.getUserMedia) {
      controls("idle", "Saving directly to a file is unavailable in this browser. You can still dictate or open an audio file.");
      return;
    }
    const current = { paused: 0, pausedFor: 0 };
    capture = current;
    controls("starting", "Choose a destination before opening the microphone.");
    const mime = type.split(";")[0];
    const extension = formats[mime];
    try {
      beforeStart?.();
      const destination = await showSaveFilePicker({ suggestedName: "vanix-recording" + extension,
        types: [{ description: "Local recording", accept: { [mime]: [extension] } }] });
      if (capture !== current) return;
      const unlock = await microphoneLock();
      if (capture !== current) { unlock?.(); return; }
      if (!unlock) throw new Error("A different Vanix capture is already using the microphone.");
      current.unlock = unlock;
      const writable = await destination.createWritable();
      if (capture !== current) { await writable.abort(); return; }
      current.file = encodedFileWriter(writable, () => { void discard(current, "Recording could not be saved. Check disk space and try again."); });
      const stream = await navigator.mediaDevices.getUserMedia(microphoneConstraints(noise.checked));
      if (capture !== current) { stream.getTracks().forEach(track => track.stop()); return; }
      current.stream = stream;
      const recorder = new MediaRecorder(stream, { mimeType: type, audioBitsPerSecond: 64_000 });
      current.recorder = recorder;
      recorder.addEventListener("dataavailable", event => current.file.push(event.data));
      recorder.addEventListener("error", () => { void discard(current, "The device stopped recording unexpectedly."); });
      recorder.addEventListener("stop", async () => {
        if (capture !== current) return;
        release(current);
        controls("saving", "Saving the final audio chunk…");
        try {
          if (await current.file.close()) controls("idle", "Audio saved to the selected file.");
        } catch {
          await discard(current, "Audio could not be finalized. Check the destination and available storage.");
        } finally {
          if (capture === current) capture = undefined;
        }
      });
      recorder.start(1000);
      current.started = performance.now();
      updateTime(current);
      clock = setInterval(() => updateTime(current), 250);
      controls("recording", "Recording to your selected file. Keep this page in the foreground.");
    } catch (error) {
      const message = error?.name === "AbortError" ? "Audio recording cancelled." :
        error?.name === "Error" ? error.message : microphoneErrorMessage(error);
      await discard(current, message);
    }
  }

  start.addEventListener("click", () => {
    if (!capture) void begin();
    else if (capture.recorder?.state && capture.recorder.state !== "inactive") {
      controls("saving", "Saving the final audio chunk…");
      capture.recorder.stop();
    }
  });
  pause.addEventListener("click", () => {
    const current = capture;
    if (current?.recorder?.state === "recording") {
      current.recorder.pause();
      current.paused = performance.now();
      controls("paused", "Audio recording paused.");
    } else if (current?.recorder?.state === "paused") {
      current.recorder.resume();
      current.pausedFor += performance.now() - current.paused;
      current.paused = 0;
      controls("recording", "Recording to your selected file.");
    }
  });
  cancel.addEventListener("click", () => { if (capture) void discard(capture, "Recording discarded."); });
  globalThis.addEventListener("pagehide", () => { if (capture) void discard(capture, "Recording discarded."); });
  controls("idle", "");
  return () => Boolean(capture);
}
