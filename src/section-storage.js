export const MAX_SECTION_LENGTH = 100_000;
export const MAX_DOCUMENT_IMPORT_LENGTH = 1_000_000;

export function splitSections(text, limit = MAX_SECTION_LENGTH, maxLength = MAX_DOCUMENT_IMPORT_LENGTH) {
  if (typeof text !== "string" || !Number.isSafeInteger(limit) || limit < 1 || limit > MAX_SECTION_LENGTH) {
    throw new TypeError("Choose a valid text section length.");
  }
  if (text.length > maxLength) {
    throw new RangeError("This text exceeds the " + maxLength.toLocaleString("en") + " UTF-16 unit import limit.");
  }
  if (text.length <= limit) return [text];
  if (typeof Intl.Segmenter !== "function") throw new Error("This browser cannot safely split a large text file.");

  const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text);
  const sections = [];
  let start = 0;
  while (start + limit < text.length) {
    const end = graphemes.containing(start + limit).index;
    if (end <= start) throw new RangeError("One character cluster is too large for an editable section.");
    sections.push(text.slice(start, end));
    start = end;
  }
  sections.push(text.slice(start));
  return sections;
}
