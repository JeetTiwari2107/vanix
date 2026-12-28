
const CACHE_NAME = "vanix-shell-v26";
const SHELL_ASSETS = [
  "./", "./index.html", "./styles.css", "./vanix-mark.svg", "./manifest.webmanifest",
  ...["start", "app", "analysis", "render-results", "audio-capture", "recorder", "asr-client", "asr-worker",
    "transcription-windows", "transcript-quality", "whisper-language", "pcm-input", "pcm-worklet", "live-session", "capture-draft", "text-import", "language-tools", "audio-file-recording", "dictation-output", "page-ink", "notebook-editor", "sticky-notes", "notebook-library", "notebook-backup", "search-index", "section-storage"].map(name => "./src/" + name + ".js"),
];
self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(SHELL_ASSETS.map(path => new Request(path, { cache: "reload" })));
    // Wait for tabs on the previous version to close before taking over.
  })());
});
self.addEventListener("activate", event => {
  // Keep prior shell caches available for explicit rollback.
  event.waitUntil(self.clients.claim());
});
self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) return;
  const path = new URL(request.url).pathname;
  const root = new URL(self.registration.scope).pathname;
  const navigation = request.mode === "navigate" && (path === root || path === root + "index.html");
  const shellAsset = SHELL_ASSETS.some(path => new URL(path, self.registration.scope).href === request.url);
  if (!navigation && !shellAsset) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    // A controlled page uses one installed shell version, including during a partial server update.
    const cached = await cache.match(navigation ? "./index.html" : request);
    return cached || fetch(request);
  })());
});
