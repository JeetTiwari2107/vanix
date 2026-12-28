
const MAX_TRANSLATE = 24_000;
const TRANSLATE_SECTION = 1800;

export function splitAtBreaks(text, limit) {
  const chunks = [];
  let offset = 0;
  while (offset < text.length) {
    let end = Math.min(text.length, offset + limit);
    if (end < text.length) {
      const newline = text.lastIndexOf("\n", end - 1);
      const space = text.lastIndexOf(" ", end - 1);
      const split = Math.max(newline, space);
      if (split >= offset + limit / 2) end = split + 1;
      else if (/[\uD800-\uDBFF]/u.test(text[end - 1])) end--;
    }
    chunks.push(text.slice(offset, end));
    offset = end;
  }
  return chunks;
}

export async function createLocalTranslator(sourceLanguage, targetLanguage, { signal, onProgress,
  api = globalThis.Translator } = {}) {
  if (!api?.create || !api?.availability) throw new Error("This browser has no on-device translation API. Try original speech mode.");
  if (sourceLanguage === targetLanguage) throw new Error("Choose a different target language.");
  const pair = { sourceLanguage, targetLanguage };
  const readiness = await api.availability(pair);
  if (readiness === "unavailable") throw new Error("This language pair is unavailable on this device. Try original speech mode.");
  signal?.throwIfAborted();
  return api.create({ ...pair, signal, monitor(monitor) {
    monitor.addEventListener("downloadprogress", event => onProgress?.("Preparing local language pack · " + Math.round(event.loaded * 100) + "%"));
  } });
}

export async function translateLocal(text, sourceLanguage, targetLanguage, options = {}) {
  if (!text.trim() || text.length > MAX_TRANSLATE) throw new Error("Select up to 24,000 characters for translation.");
  const translator = await createLocalTranslator(sourceLanguage, targetLanguage, options);
  try {
    const output = [];
    for (const section of splitAtBreaks(text, TRANSLATE_SECTION)) {
      options.signal?.throwIfAborted();
      output.push(await translator.translate(section, { signal: options.signal }));
    }
    options.signal?.throwIfAborted();
    return requireTranslationFidelity(text, output.join("\n"), sourceLanguage, targetLanguage);
  } finally { translator.destroy(); }
}

const negation = {
  hi: /(?:^|[^\p{L}\p{M}])(?:नहीं|नही|मत|न|बिना)(?=$|[^\p{L}\p{M}])/u,
  en: /\b(?:no|not|never|nothing|neither|none|without|cannot)\b|n['’]t\b/iu,
};

function numericValues(text) {
  return text.replace(/[०-९]/gu, digit => String(digit.codePointAt(0) - 0x966))
    .match(/[-−+]?\d+(?:[,.]\d+)*(?:\s*%)?/gu)?.map(value => value.replace(/[,\s]/gu, "").replace("−", "-")) || [];
}

export function requireTranslationFidelity(source, target, sourceLanguage, targetLanguage) {
  const remaining = numericValues(target);
  for (const value of numericValues(source)) {
    const index = remaining.indexOf(value);
    if (index < 0) throw new Error("Translation changed a written number. Review the original before replacing it.");
    remaining.splice(index, 1);
  }
  if (negation[sourceLanguage]?.test(source) && !negation[targetLanguage]?.test(target)) {
    throw new Error("Translation may have dropped a negation. Review the original before replacing it.");
  }
  return target;
}

export function getLocalVoice(voices, language) {
  const code = language.toLowerCase();
  const valid = voices.filter(voice => voice.localService && typeof voice.lang === "string");
  return valid.find(voice => voice.lang.toLowerCase() === code) ||
    valid.find(voice => voice.lang.toLowerCase().split("-")[0] === code.split("-")[0]);
}

export function createReader({ service = globalThis.speechSynthesis, Utterance = globalThis.SpeechSynthesisUtterance,
  onState = () => {} } = {}) {
  let turn = 0;
  let active = false;
  function stop() {
    turn++;
    if (active) service?.cancel();
    active = false;
    onState("stopped");
  }
  return {
    start(text, language, rate) {
      if (!service || !Utterance) throw new Error("Read aloud is unavailable in this browser.");
      const voice = getLocalVoice(service.getVoices(), language);
      if (!voice) throw new Error("No installed local voice matches this language. Choose another language or install a system voice.");
      const chunks = splitAtBreaks(text, 350);
      if (!chunks.length) return;
      stop();
      const session = turn;
      active = true;
      const play = index => {
        if (session !== turn) return;
        if (!chunks[index]) { stop(); return; }
        const utterance = new Utterance(chunks[index]);
        utterance.voice = voice;
        utterance.lang = voice.lang;
        utterance.rate = rate;
        utterance.onend = () => play(index + 1);
        utterance.onerror = () => { if (session === turn) { stop(); onState("error"); } };
        service.speak(utterance);
      };
      onState("playing");
      play(0);
    },
    pause() { if (active) { service.pause(); onState("paused"); } },
    resume() { if (active) { service.resume(); onState("playing"); } },
    stop,
  };
}
