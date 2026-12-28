# Security and privacy

This source-only preview is for local development with disposable test notes. The Python server binds to IPv4 loopback, checks the Host header and serves an explicit public-asset allowlist. Never expose it to the public network without reviewing deployment security. The container configuration also maps to loopback.

Notes, sketches, backup data and recent text may persist in the browser profile. Keep backups private; possession of a browser profile or an exported notebook may expose its content. Do not use real confidential notes or recordings for preview tests. Imports and exports should be treated as untrusted/private data.

Microphone access follows browser consent and an explicit record action. Optional speech setup downloads external model/runtime assets and may use browser language packs. This code intends local inference but external dependency trust and actual model network behavior have not been exhaustively verified. No app telemetry endpoint or API key is needed for core notebook features.

Older versions must not share the new notebook store. Keep editable archives, restore to a fresh copy and verify before relying on them. An independent scoped desktop review accepted the latest Library repair; complete security, physical device, speech and native-release gates remain open. Report security concerns privately via GitHub security advisories if enabled; otherwise avoid posting credentials, notes or exploit payloads in public issues.
