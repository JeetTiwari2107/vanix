const MAX_QUERY = 256;
const MAX_MATCHES = 500;
const NON_ASCII = /[^\x00-\x7f]/u;
const SURROGATE = /[\ud800-\udfff]/u;
const EXPANDING_LOWERCASE = /[ßẞİ]/gu;
const LOWER_EQUIVALENTS = { "ß": "ss", "ς": "σ" };
const graphemes = typeof Intl.Segmenter === "function" ? new Intl.Segmenter("und", { granularity: "grapheme" }) : null;

function searchForm(text, caseSensitive) {
  const canonical = text.normalize("NFC");
  if (caseSensitive) return canonical;
  return lowerCase(canonical).normalize("NFC");
}

function lowerCase(text) {
  // Locale-independent lowercase plus common sharp-s and sigma equivalences.
  // Accents stay significant, including the dot in the lowercase form of İ.
  return text.toLowerCase().replace(/[ßς]/gu, letter => LOWER_EQUIVALENTS[letter]);
}

function asciiOffset(text, offset) {
  // CRLF is a single grapheme, even when the rest of a note is ASCII.
  return text[offset - 1] === "\r" && text[offset] === "\n" ? -1 : offset;
}

function clusterOffset(clusters, offset) {
  return clusters.containing(offset)?.index === offset ? offset : -1;
}

function originalOffsets(text, firstUnicode, stableOffsets, firstExpansion, caseSensitive) {
  if (firstUnicode < 0) return offset => asciiOffset(text, offset);
  if (!graphemes) return () => -1;
  if (stableOffsets) {
    const clusters = graphemes.segment(text);
    return offset => offset === text.length ? offset : clusterOffset(clusters, offset);
  }

  // The last ASCII letter can be the base of a non-ASCII combining mark.
  // Keep it in the segmented suffix, along with both units of any CRLF.
  let prefix = Math.max(0, firstUnicode - 1);
  if (asciiOffset(text, prefix) < 0) prefix--;
  let prefixOffset = offset => asciiOffset(text, offset);
  if (firstExpansion > prefix) {
    const clusters = graphemes.segment(text);
    prefix = clusters.containing(firstExpansion)?.index ?? prefix;
    prefixOffset = offset => clusterOffset(clusters, offset);
  }
  const boundaries = [prefix];
  let foldedEnd = prefix;
  const iterator = graphemes.segment(text.slice(prefix))[Symbol.iterator]();
  return offset => {
    if (offset < prefix) return prefixOffset(offset);
    // Search only builds offsets as far as the candidates actually visited.
    while (foldedEnd < offset) {
      const { value, done } = iterator.next();
      if (done) return -1;
      const { segment, index } = value;
      foldedEnd += searchForm(segment, caseSensitive).length;
      boundaries[foldedEnd - prefix] = prefix + index + segment.length;
    }
    return boundaries[offset - prefix] ?? -1;
  };
}

/** Returns nonoverlapping literal matches in original UTF-16 units. */
export function findMatches(text, query, { caseSensitive = false, max = MAX_MATCHES } = {}) {
  if (typeof text !== "string" || typeof query !== "string" || !query.trim() ||
      query.length > MAX_QUERY || !Number.isFinite(max) || max < 1) return [];
  const limit = Math.min(Math.floor(max), MAX_MATCHES);
  const needle = searchForm(query, caseSensitive);
  const firstUnicode = text.search(NON_ASCII);
  const canonical = firstUnicode < 0 ? text : text.normalize("NFC");
  const lowered = caseSensitive ? canonical : lowerCase(canonical);
  const folded = firstUnicode < 0 ? lowered : lowered.normalize("NFC");
  let offset = folded.indexOf(needle);
  if (offset < 0) return [];

  // A canonical BMP string that lowercases without changing its total
  // length has one UTF-16 unit per original unit, provided NFC didn't combine them.
  const simpleWidths = canonical === text && lowered === folded && !SURROGATE.test(text);
  const stableOffsets = text === folded || (simpleWidths && folded.length === text.length);
  let firstExpansion = -1;
  if (simpleWidths && !stableOffsets) {
    let first = -1, count = 0;
    for (const match of text.matchAll(EXPANDING_LOWERCASE)) {
      if (!count) first = match.index;
      count++;
    }
    if (count === folded.length - text.length) firstExpansion = first;
  }
  const offsets = originalOffsets(text, firstUnicode, stableOffsets, firstExpansion, caseSensitive);
  const results = [];
  while (offset >= 0 && results.length < limit) {
    const next = offset + needle.length;
    const start = offsets(offset);
    const end = offsets(next);
    if (start >= 0 && end > start) {
      results.push({ start, end });
      offset = folded.indexOf(needle, next);
    } else {
      offset = folded.indexOf(needle, offset + 1);
    }
  }
  return results;
}
