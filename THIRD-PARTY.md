# Historical runtime and model notices

These notices describe the earlier MIT source preview retained in Git history. The current two-page demo uses browser capabilities and local assets. The dependencies listed below are absent from the current demo.

Vanix source is MIT licensed. Optional speech uses external assets at runtime; no external package content, model weights or datasets are bundled or relicensed here.

- Transformers.js 4.3.2 (upstream Apache-2.0): https://github.com/huggingface/transformers.js ; runtime URL pinned to https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2 .
- Multilingual Whisper Base ONNX, model card Apache-2.0: https://huggingface.co/onnx-community/whisper-base ; runtime revision `27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c`.
- Optional Hindi Whisper Small ONNX, current model card Apache-2.0: https://huggingface.co/John-Elliot/whisper-hindi-small-onnx ; runtime revision `9232f7044c9c1f52eb88432ba8d56775c2cf51e0`. The current card attributes the base to SPRING Lab, IIT Madras (`vasista22/whisper-hindi-small`), converted by Grand Finale. Exact pinned revision terms were not independently reopened here; verify before redistribution or fine-tuning. Model weights are not included.
- Optional Docker image: nginx/nginx-unprivileged, pinned by digest in Dockerfile; base-image and OS package licenses remain their own terms. https://github.com/nginxinc/docker-nginx-unprivileged .
- Optional browser test dependency: Python websocket-client, external install, not bundled; https://github.com/websocket-client/websocket-client .

The model and runtime revision pins are provenance, not an independent integrity attestation for all downloaded content. Device performance and speech reliability remain experimental. No Vanix fine-tuning or model training is part of this preview.
