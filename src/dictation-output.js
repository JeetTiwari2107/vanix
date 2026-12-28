import { createLocalTranslator, requireTranslationFidelity, splitAtBreaks } from "./language-tools.js";
import { soundsLikeRomanHindi } from "./transcript-quality.js";

const hindi = /\p{Script=Devanagari}/u;
const otherScripts = /[\p{Script=Arabic}\p{Script=Cyrillic}\p{Script=Han}\p{Script=Hebrew}]/u;
const letters = /\p{L}/u;

function tidyEnglish(text) {
  return text.replace(/(^|[.!?]\s+)([a-z])/gu, (_, prefix, letter) => prefix + letter.toUpperCase())
    .replace(/\bi\b/gu, "I").replace(/ +([,.!?])/gu, "$1");
}

function englishSections(raw) {
  if (raw.length <= 165) return [raw];
  return raw.split(/(?<=[।.!?])\s+|(?<=।)(?=\S)/u)
    .flatMap(sentence => {
      if (sentence.length <= 165) return [sentence];
      // Prefer clause edges over cutting a name or phrase at the length limit.
      const clauses = sentence.split(/(?<=,)\s+|(?=\s+(?:लेकिन|मगर|मतलब|इसलिए|because|however)\s+)/iu);
      return clauses.flatMap(clause => splitAtBreaks(clause.trim(), 165));
    }).filter(Boolean);
}

async function translateToEnglish(raw, translator, signal) {
  const output = [];
  for (const section of englishSections(raw)) {
    signal?.throwIfAborted();
    const translated = (await translator.translate(section, { signal })).trim();
    if (!translated) throw new Error("An English section was empty. Review the original speech.");
    output.push(requireTranslationFidelity(section, translated, "hi", "en"));
  }
  return output.join(" ");
}

async function translateEnglishPhrases(raw, translator, signal) {
  const phrases = raw.matchAll(/\b[A-Za-z]+(?:['’][A-Za-z]+)?(?:[ \t]+[A-Za-z]+(?:['’][A-Za-z]+)?){2,}\b/gu);
  let output = "";
  let offset = 0;
  for (const match of phrases) {
    const phrase = match[0];
    if (phrase.split(/\s+/u).every(word => /^[A-Z]/u.test(word))) continue;
    signal?.throwIfAborted();
    const translated = String(await translator.translate(phrase, { signal })).trim();
    if (!hindi.test(translated) || otherScripts.test(translated)) {
      throw new Error("An English phrase could not be translated safely. Review the original speech.");
    }
    output += raw.slice(offset, match.index) + requireTranslationFidelity(phrase, translated, "en", "hi");
    offset = match.index + phrase.length;
  }
  return output + raw.slice(offset);
}

export function createDictationOutput(createTranslator = createLocalTranslator, { splitLongEnglish = false } = {}) {
  let active;
  let preparation;

  function reset() {
    preparation?.abort();
    active?.translator.destroy();
    active = undefined;
  }

  return {
    ready(target, textEnglish = false) {
      return target === "original" || (target === "en" && !textEnglish) || active?.target === target;
    },
    reset,
    async prepare(target, onProgress, textEnglish = false) {
      if (target === "original" || (target === "en" && !textEnglish) || active?.target === target) return;
      reset();
      const controller = new AbortController();
      preparation = controller;
      try {
        const translator = await createTranslator(target === "en" ? "hi" : "en", target, {
          signal: controller.signal, onProgress,
        });
        if (controller.signal.aborted) { translator.destroy(); controller.signal.throwIfAborted(); }
        active = { target, translator };
      } finally {
        if (preparation === controller) preparation = undefined;
      }
    },
    async convert(raw, source, target, signal, translateEnglish) {
      if (target === "original") return raw;
      signal?.throwIfAborted();
      if (!["hi", "en"].includes(source) || otherScripts.test(raw)) {
        throw new Error("Source language is uncertain or unsupported. The original is available for review.");
      }
      if (!letters.test(raw)) return raw;
      const sourceIsHindi = hindi.test(raw) || soundsLikeRomanHindi(raw);
      const needsTranslation = target === "en" ? sourceIsHindi : !hindi.test(raw);
      let output = raw;
      if (needsTranslation) {
        if (target === "en") {
          if (active?.target === "en") {
            output = splitLongEnglish
              ? await translateToEnglish(raw, active.translator, signal)
              : (await active.translator.translate(raw, { signal })).trim();
          } else {
            if (!translateEnglish) throw new Error("English speech translation is unavailable for this section.");
            output = (await translateEnglish()).trim();
          }
        } else {
          if (sourceIsHindi) throw new Error("The speech model wrote Hindi in Latin letters. Review the original speech.");
          if (active?.target !== target) throw new Error("Prepare the selected output language first.");
          output = (await active.translator.translate(raw, { signal })).trim();
        }
      } else if (target === "hi" && /\b[A-Za-z]+\s+[A-Za-z]+\s+[A-Za-z]+/u.test(raw)) {
        if (active?.target !== target) throw new Error("Prepare the selected output language first.");
        output = await translateEnglishPhrases(raw, active.translator, signal);
      }
      signal?.throwIfAborted();
      if (!output || otherScripts.test(output) || (target === "en" && (hindi.test(output) || soundsLikeRomanHindi(output))) ||
          (target === "hi" && !hindi.test(output))) {
        throw new Error("The output language could not be confirmed. The original is available for review.");
      }
      if (needsTranslation) requireTranslationFidelity(raw, output, target === "en" ? "hi" : "en", target);
      return target === "en" ? tidyEnglish(output) : output;
    },
  };
}
