
export const MAX_TEXT_FILE = 25 * 1024 * 1024;

export async function readLocalText(file, maxCharacters, signal) {
  if (!/\.(?:txt|md|markdown)$/iu.test(file.name)) throw new Error("This reader accepts TXT and Markdown.");
  if (file.size > MAX_TEXT_FILE || !file.size) throw new Error("Choose a nonempty text file up to 25 MiB.");
  const signature = new Uint8Array(await file.slice(0, 3).arrayBuffer());
  const encoding = signature[0] === 255 && signature[1] === 254 ? "utf-16le" :
    signature[0] === 254 && signature[1] === 255 ? "utf-16be" : "utf-8";
  const reader = file.stream().getReader();
  const decoder = new TextDecoder(encoding, { fatal: true });
  let text = "";
  let partial = false;
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal?.addEventListener("abort", cancel, { once: true });
  function add(part) {
    if (/\u0000/u.test(part)) throw new Error("The file appears to be binary. Export it as plain text and try again.");
    text += part;
    if (text.length > maxCharacters) {
      text = text.slice(0, maxCharacters).replace(/[\uD800-\uDBFF]$/u, "");
      partial = true;
    }
  }
  try {
    while (!partial) {
      signal?.throwIfAborted();
      const { value, done } = await reader.read();
      signal?.throwIfAborted();
      add(done ? decoder.decode() : decoder.decode(value, { stream: true }));
      if (done) break;
    }
    return { text, partial, encoding };
  } catch (error) {
    if (error instanceof TypeError && !signal?.aborted) throw new Error("This text encoding is unsupported. Save the file as UTF-8 or UTF-16 with a BOM.");
    throw error;
  } finally {
    signal?.removeEventListener("abort", cancel);
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
