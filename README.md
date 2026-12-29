# Vanix · Two-page notebook demo

[Open the notebook](https://jeettiwari2107.github.io/vanix/) · [Ask Jeet about the full app](mailto:jeet21tiwari@gmail.com?subject=Vanix%20access)

Write or sketch on two pages, move sticky notes and meet Vega. Download your pages before leaving. Use sample notes. Dictation depends on your browser, microphone permission and available on-device language packs.

The full application is private and in development. For pricing and availability, email **jeet21tiwari@gmail.com** and mention your device. Planned platforms include iPad, iPhone, Android phones and tablets, Windows and Mac.

The website serves only the demo in `docs/`. The following development notes describe the earlier MIT source preview that remains in this repository. No private app build is included.

## Run locally

With Python 3.10+ installed, run `python serve.py`, then open http://127.0.0.1:8080/. The server binds only to loopback. No account or API key is required for typing and study tools. Docker is optional (`docker compose up --build`); its image must be available or downloaded. No Docker execution was repeated for this package.

Use **Notebook library → Back up notebook** before changes. Restore opens a separate editable copy. Keep backups private and retain originals before testing. Do not reopen an older build against the same browser store: older versions can discard rich fields. The separately verified Windows v2 rollback helper and sibling build are intentionally absent from this public preview; rollback is not offered here. Use a separate isolated browser profile/origin for any older version, never the current store.

## What was verified

The isolated source candidate was checked on Windows Chrome at actual 200% browser zoom, including keyboard/pointer access to the Library backup/restore controls and editable synthetic archives. Previous scoped checks included mobile-width and touch emulation. These are not physical Android/iPhone, pen/stylus, speech, browser-version-wide or native-package verification. Native packaging and production rollout remain open. Do not use the preview as the only copy of important data.

Speech is experimental and requires explicit preparation. Depending on browser and device, it downloads a pinned runtime and model assets, and may require browser language packs. Hindi/Hinglish recognition quality, real speech and latency are not certified; no Vanix model training is included. See [model notices](THIRD-PARTY.md) and [security and privacy](SECURITY.md).

## Development

Run `node --test tests/*.test.mjs` (Node.js with the built-in test runner) or `python scripts/verify.py` with Python and Node installed. Optional isolated browser checks use `python scripts/verify.py --chromium PATH_TO_CHROME` with a compatible Chromium installation and Python websocket-client. These checks are not device certification.

Source code is MIT-licensed; see [LICENSE](LICENSE). External runtimes/models and containers retain their own terms. No audio, dataset, model weights, private evaluation results, local credentials, user notes or older app builds are redistributed here.
