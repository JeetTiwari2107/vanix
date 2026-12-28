FROM nginx/nginx-unprivileged:1.31.7-alpine3.24@sha256:bc2c6cf6c2ec2ca26ee495cb23e4599adc8a5d0b90abbd5621c4605abc59ddd5
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY index.html styles.css sw.js vanix-mark.svg manifest.webmanifest /usr/share/nginx/html/
COPY src/start.js src/app.js src/analysis.js src/render-results.js src/audio-capture.js src/recorder.js src/asr-client.js src/asr-worker.js src/transcription-windows.js src/transcript-quality.js src/whisper-language.js src/pcm-input.js src/pcm-worklet.js src/live-session.js src/capture-draft.js src/text-import.js src/language-tools.js src/audio-file-recording.js src/dictation-output.js src/page-ink.js src/notebook-editor.js src/sticky-notes.js src/notebook-library.js src/notebook-backup.js src/search-index.js src/section-storage.js /usr/share/nginx/html/src/
EXPOSE 8080
