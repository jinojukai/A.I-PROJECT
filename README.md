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

### AURA Anime Voice V1 — VoxCPM2

Speech output now prefers a locally hosted VoxCPM2 service. The voice-design instruction combines a bright anime-inspired feminine timbre, medium-high pitch, soft resonance, playful/intelligent delivery, subtle futuristic texture, and Vietnamese/English pronunciation. This is an original style description, not a reproduction or clone of a real person's voice.

The Electron main process sends only the text to `http://127.0.0.1:8765/synthesize`. The local service binds to loopback, loads `openbmb/VoxCPM2` once, applies the fixed AURA voice-design prompt, and returns WAV audio. No microphone audio or voice reference is sent to this service. Requests are capped at 2,000 text characters and returned audio is capped at 24 MiB in Electron.

#### Start the local VoxCPM2 service

Requirements follow the upstream VoxCPM2 installation guidance: Python 3.10–3.12, a compatible PyTorch installation (CUDA 12+ for supported NVIDIA GPU setups), and enough memory/storage for the model. CPU/MPS support depends on the installed PyTorch/device combination and may be much slower.

1. Create and activate a Python virtual environment.
2. Install PyTorch appropriate for the computer from the official PyTorch installation selector.
3. Install the service requirements: `python -m pip install -r voice-server/requirements.txt`.
4. Start the local service with `npm run voice:server`. The first start downloads the model weights; subsequent starts reuse the local cache.
5. Open AURA and choose **Nghe thử giọng AURA**.

The service listens only on `127.0.0.1:8765`; it is not exposed to the local network. Stop the Python process to release the model memory.

#### Fallbacks

If VoxCPM2 is not running or synthesis fails, AURA tries Azure Speech when `AZURE_SPEECH_KEY` and `AZURE_SPEECH_REGION` are configured. Otherwise it uses the operating system's speech synthesis. Azure credentials remain in the Electron main process and are not exposed to the renderer. Azure is an online service and its own terms/privacy settings apply.

The current local service is an optional development/runtime component and is not bundled with the Windows installer yet. The installer still needs a separate packaging and first-run setup design for Python, PyTorch, and model weights.

Voice Talk is not yet connected to an AI conversational model. It can recognize speech and synthesize a test phrase, but it does not generate answers to user utterances.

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
