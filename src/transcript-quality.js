
const romanHindiCues = [
  /\b(?:maine|mein|mere|humne|humko|hamare|aapne|aapko|unhone|mujhe)\b/iu,
  /\b(?:hai|hain|nahi|nahin|tha|thi|theek|gaya|gayi|liye|kiya|karo)\b/iu,
  /\b(?:aaj|kal|aur|phir|lekin|abhi|naam|kaam|jaise|saath|bahut|wala|wali)\b/iu,
];

export function soundsLikeRomanHindi(text) {
  return romanHindiCues.filter(pattern => pattern.test(text)).length >= 2;
}

export function formatTranscript(text) {
  return text.split(/\r?\n+/u).map(line => line.trim().replace(/[ \t]+/gu, " "))
    .filter(Boolean).join("\n\n").normalize("NFC");
}

export function chooseLiveLanguage(detection, preferred) {
  const hi = detection.probabilities?.hi || 0;
  const en = detection.probabilities?.en || 0;
  const highest = Math.max(hi, en);
  if (highest < .32 || (!["hi", "en"].includes(detection.language) && highest < .55)) return null;
  if (Math.abs(hi - en) >= .16) return hi > en ? "hi" : "en";
  if (preferred === "hi" && hi >= .25) return "hi";
  if (preferred === "en" && en >= .25) return "en";
  return null;
}

export function hasRepeatedPhrase(text) {
  const words = text.toLocaleLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) || [];
  for (let end = 6; end <= words.length; end++) {
    for (let width = 1; width <= Math.min(8, Math.floor(end / 4)); width++) {
      const count = width === 1 ? 6 : 4;
      const start = end - width * count;
      if (start >= 0 && words.slice(start, end - width).every((word, index) => word === words[start + index + width])) return true;
    }
  }
  return false;
}

export function validLiveText(text, language) {
  if (!/[\p{L}\p{N}]/u.test(text) || hasRepeatedPhrase(text)) return "";
  if ((language === "hi" || language === "en") && /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Cyrillic}]/u.test(text)) return "";
  if (language === "hi" && soundsLikeRomanHindi(text) && !/\p{Script=Devanagari}/u.test(text)) return "";
  return text;
}
