export const SPEECH_SAMPLE_RATE = 16000;
export const MAX_IMPORT_SECONDS = 120;
export const MAX_AUDIO_BYTES = 20 * 1024 * 1024;
const MAX_DECODED_BYTES = 64 * 1024 * 1024;

export function microphoneConstraints(noiseReduction = true) {
  return {
    audio: {
      channelCount: { ideal: 1 },
      echoCancellation: { ideal: true },
      noiseSuppression: { ideal: noiseReduction },
      autoGainControl: { ideal: true },
    },
  };
}

export function microphoneErrorMessage(error) {
  switch (error?.name) {
    case "NotAllowedError":
    case "SecurityError":
      return "Microphone access is blocked by your browser or device. Check this site's permission and your system microphone privacy settings (on Windows, allow desktop apps to use the microphone), then try again.";
    case "NotFoundError":
      return "No microphone is available. Connect a microphone or type your notes.";
    case "NotReadableError":
      return "The microphone is busy in another app. Close that app and try again.";
    case "OverconstrainedError":
      return "This microphone does not support the requested audio settings.";
    default:
      return "The microphone could not start. Check the selected device and try again.";
  }
}

export function recorderMimeType(Recorder = globalThis.MediaRecorder) {
  if (!Recorder?.isTypeSupported) return "";
  return ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"]
    .find(type => Recorder.isTypeSupported(type)) || "";
}

export function hasSpeechEnergy(samples, minRms = 0.002, minPeak = 0.008) {
  if (!(samples instanceof Float32Array) || samples.length === 0) return false;
  let sumSquares = 0;
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const abs = Math.abs(samples[i]);
    if (abs > peak) peak = abs;
    sumSquares += samples[i] * samples[i];
  }
  const rms = Math.sqrt(sumSquares / samples.length);
  return rms >= minRms || peak >= minPeak;
}

export function resampleAudio(samples, sourceRate, targetRate = SPEECH_SAMPLE_RATE) {
  if (!(samples instanceof Float32Array) || !Number.isFinite(sourceRate) || sourceRate <= 0) {
    throw new TypeError("Audio samples and a valid sample rate are required.");
  }
  if (sourceRate === targetRate) return samples;
  const outputLength = Math.ceil(samples.length * targetRate / sourceRate);
  const output = new Float32Array(outputLength);
  const step = sourceRate / targetRate;
  for (let index = 0; index < outputLength; index++) {
    const sourceIndex = index * step;
    const left = Math.floor(sourceIndex);
    const right = Math.min(left + 1, samples.length - 1);
    const fraction = sourceIndex - left;
    output[index] = (samples[left] || 0) * (1 - fraction) + (samples[right] || 0) * fraction;
  }
  return output;
}

// Raise very quiet imported speech to the normal gate. Leave silence and
// ordinary-level recordings untouched, and cap the gain to limit noise.
export function raiseQuietSpeech(samples) {
  if (hasSpeechEnergy(samples) || !hasSpeechEnergy(samples, .0009, .005)) return samples;
  let peak = 0;
  let energy = 0;
  for (const value of samples) {
    peak = Math.max(peak, Math.abs(value));
    energy += value * value;
  }
  const rms = Math.sqrt(energy / samples.length);
  if (peak < 3 * rms || rms < .0007) return samples;
  const gain = Math.min(4, .008 / rms);
  return samples.map(value => value * gain);
}

export async function decodeToMono16k(blob, AudioContextType = globalThis.AudioContext || globalThis.webkitAudioContext) {
  if (!AudioContextType) throw new Error("Audio processing is not supported in this browser.");
  const context = new AudioContextType();
  try {
    const buffer = await context.decodeAudioData(await blob.arrayBuffer());
    if (!buffer.length || buffer.length > buffer.sampleRate * MAX_IMPORT_SECONDS) {
      throw new RangeError("Use a recording up to two minutes long.");
    }
    if (!Number.isFinite(buffer.sampleRate) || buffer.sampleRate < 8000 || buffer.sampleRate > 192000 ||
        buffer.numberOfChannels < 1 || buffer.numberOfChannels > 8 ||
        buffer.length * buffer.numberOfChannels * Float32Array.BYTES_PER_ELEMENT > MAX_DECODED_BYTES) {
      throw new RangeError("This audio is too large or uses an unsupported format. Try a shorter mono or stereo recording.");
    }
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, channel) => buffer.getChannelData(channel));
    const mono = channels.length === 1 ? channels[0] : Float32Array.from(channels[0], (_, index) =>
      channels.reduce((sum, samples) => sum + (samples[index] || 0), 0) / channels.length);
    return raiseQuietSpeech(resampleAudio(mono, buffer.sampleRate));
  } finally {
    await context.close().catch(() => {});
  }
}
