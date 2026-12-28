
export const DRAFT_KEY = "vanix.capture-draft.v1";
export const MAX_DRAFT_SEGMENTS = 120;

/** Store a complete text snapshot atomically. Audio never enters this record. */
export function writeDraft(storage, { text, segments, sessionId }) {
  storage.setItem(DRAFT_KEY, JSON.stringify({
    version: 1, text, segments: segments.slice(-MAX_DRAFT_SEGMENTS).map(segment => ({
      sessionId: segment.sessionId, segmentId: segment.segmentId, startMs: segment.startMs,
      endMs: segment.endMs, text: segment.text, language: segment.language, reason: segment.reason,
    })), sessionId,
  }));
}

export function readDraft(storage, maxLength) {
  const raw = storage.getItem(DRAFT_KEY);
  if (!raw || raw.length > maxLength * 5) return null;
  try {
    const draft = JSON.parse(raw);
    return draft?.version === 1 && typeof draft.text === "string" &&
      draft.text.length <= maxLength && Array.isArray(draft.segments) && draft.segments.length <= MAX_DRAFT_SEGMENTS &&
      draft.segments.every(segment => segment && typeof segment === "object" &&
        (typeof segment.text === "string" || typeof segment.reason === "string")) ? draft : null;
  } catch { return null; }
}
