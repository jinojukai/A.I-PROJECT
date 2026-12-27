# AURA — A.I Project

AURA is a local-first, event-driven cognitive engine. This repository is being rebuilt as a small, auditable Node.js foundation. It does not run an unbounded background thinking loop and does not claim autonomous learning or operating-system-level security.

## Runtime and supported CI

- Node.js 22 or newer.
- CI targets Windows and Linux.
- Node.js 22, 24, and 26 are tested on both platforms.
- No third-party runtime dependencies are required by the current foundation.

## Architecture

```text
src/
  core/
    event-bus.js
    cognitive-scheduler.js
    approval-gate.js
  memory/
    aura-memory.js
    memory-store.js
    memory-intelligence.js
desktop/
  voice-synthesis.cjs       # Azure SSML builder and configuration validation
test/
  core.test.js
  aura-memory.test.js
  memory.test.js
  memory-intelligence.test.js
  voice-synthesis.test.js
```

## Core principles

- **Local-first:** private application data stays on the local machine by default.
- **Explicit work:** the scheduler processes submitted events; it does not poll continuously.
- **Fail closed:** an absent or failing approval policy never grants permission; approval policies are synchronous.
- **Bounded processing:** the cognitive scheduler caps pending work (default 1,000 events).
- **Listener isolation:** EventBus listeners receive independent structured-cloned payloads.
- **Reviewable behavior:** memory capture requires an external trusted approval workflow.
- **Honest security claims:** an application policy gate is not a sandbox; file permissions do not protect against malware running as the same user.

## Memory

The AURA-facing API is intentionally small:

```js
import { createAuraMemoryStore } from "./src/memory/aura-memory.js";

const memory = createAuraMemoryStore();
const saved = await memory.remember({
  kind: "fact",
  content: "AURA is local-first",
  source: "user"
});
console.log(await memory.get(saved.id));
```

The storage layer encrypts records at rest using Node.js cryptography. The encryption key is stored separately from the event log. On Windows, AURA resets inherited key-file ACLs and grants full access only to the current account and SYSTEM; on POSIX systems it applies mode 0600. This does not secure a parent directory that is writable by untrusted accounts. Back up the key securely and separately: an encrypted log without its matching key cannot be recovered. Tombstones hide forgotten records from the active view but do not securely erase old ciphertext from an append-only log. Revision history remains available through `memory.history(id)` after a tombstone: forgetting removes a record from active lookup and search, not from the historical audit trail.

The append-only log currently has a 64 MiB limit. It does not yet implement segmented archival, a cryptographic hash chain, or an external anti-rollback checkpoint. AES-GCM authenticates individual encrypted events, but this is not equivalent to tamper-evident whole-log history. Keep independent encrypted backups and the matching key in separate trusted storage.

Memory search is deterministic keyword matching, not semantic/vector retrieval. The intelligence layer does not extract memories from raw conversations, call a language model, resolve conflicting facts, or automatically forget records.

## Voice Talk

The desktop shell supports opt-in microphone recognition through the Chromium Web Speech API when available. Recognition can be switched between Vietnamese and English in the widget; it does not automatically detect both at once. Actual recognition accuracy depends on the Chromium speech service and environment.

### Anime-inspired bilingual speech output

AURA can use Azure Speech Text-to-Speech with the multilingual `en-US-AvaMultilingualNeural` voice. The voice supports Vietnamese and English, while SSML prosody raises pitch and slightly increases speaking rate for a youthful, anime-inspired presentation. This is a style direction, not a clone of any real person's voice. The same voice identity is used for both languages; Azure's multilingual voice can auto-detect the spoken language in text submitted for synthesis. Microphone recognition currently requires the user to select Vietnamese or English manually.

Configure these environment variables before launching AURA:

- `AZURE_SPEECH_KEY`: key for your Azure Speech resource.
- `AZURE_SPEECH_REGION`: resource region, such as `southeastasia`.
- `AURA_AZURE_TTS_VOICE`: optional voice override; defaults to `en-US-AvaMultilingualNeural`.

Keep the key private. It is read only by Electron's main process and is never exposed through the renderer bridge or committed to the repository. Speech text is sent to Azure only when Azure credentials are configured and a user activates speech output. Azure is an online service and its own service terms/privacy settings apply.

Without Azure credentials, AURA falls back to the operating system's speech synthesis with a higher pitch and language selection based on the text. The fallback voice and bilingual quality depend on installed system voices. No audio is written to disk.

Voice Talk is not yet connected to an AI conversational model. It can recognize speech and speak the provided test phrase, but it does not yet generate answers to user utterances.

## Development

```bash
npm test
npm run check
```

## Project status

This is a beta foundation, not a complete personal AI assistant. The desktop shell has opt-in voice input and configurable speech output, but model integration, semantic retrieval, secure compaction, and a full human approval/action-execution workflow are not implemented.

Contributions should preserve the local-first design, explicit approval boundaries, cross-platform behavior, and test coverage.

## Windows desktop app

The Electron desktop shell opens as a compact floating widget at the upper-left corner (16 px from each edge), stays above other windows, and is omitted from the taskbar. Pointer requests are validated in Electron DIP coordinates and converted to physical screen pixels before calling Win32, to account for Windows display scaling. The plus control collapses or expands the widget; the close control exits AURA. The widget is draggable by its background. This is currently a desktop shell for the local-first engine, not a conversational AI interface or model integration.

On Windows, create the installer with:

```bash
npm install
npm run dist:win
```

The installer is written to `release/`. The GitHub Actions workflow `.github/workflows/windows-desktop.yml` also builds the installer and uploads it as the `AURA-Windows-Installer` artifact (available for 14 days) when run on the feature branch or started manually. No compiled installer is committed to the repository.

## Windows helpers

- `scripts/AURA-Minimize.bat` minimizes a visible window of a running process named `AURA`; it does not stop the process or pause memory writes. The Electron floating widget itself is intentionally excluded from the taskbar and uses its own compact/expanded control.
- `scripts/Restore-AURA-Memory.bat <memory-id> <revision-number>` restores a historical memory revision as a new active revision. The original revisions and forget tombstone remain in the append-only history. Run it from a Windows terminal with Node.js 22+ installed.
- The memory file defaults to `data/memory/aura-memory.jsonl`. Set `AURA_MEMORY_FILE` to select another store path. Keep the matching encryption key file with the store; a log without its key cannot be decrypted.

Example:

```bat
scripts\\Restore-AURA-Memory.bat 00000000-0000-0000-0000-000000000000 1
```

The minimize helper is not a system tray implementation and does not create a GUI by itself.
