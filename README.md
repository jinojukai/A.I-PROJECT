# A.I Project Version 1 Beta

**AURA** is a local-first personal AI project. Its current foundation is event-driven: components respond to explicitly submitted events instead of running an endless background thinking loop.

## Current milestone: Core Foundation + Encrypted Long-term Memory (0.4.0)

### Implemented

- **EventBus**
  - Subscribe with `on()` and unsubscribe with the returned function.
  - Subscribe once with `once()`; the callback is guarded against concurrent emits.
  - Listener failures are isolated and returned as settled results by `emit()`.
  - Listeners are stored in a `Set`; registering the same function for the same event more than once does not create duplicate subscriptions.
- **CognitiveScheduler**
  - Register one handler per event type.
  - Queue submitted events and process them sequentially in submission order.
  - Return a result for unhandled event types and reject the individual event promise if its handler throws.
  - Snapshot the event's top-level properties when it is submitted.
  - Return registration-specific unsubscribe functions; an old disposer cannot remove a replacement handler.
- **ApprovalGate**
  - Uses a trusted application-supplied policy callback.
  - Fails closed by default: without an allowing policy, an action requires approval.
  - Also fails closed if trusted policy evaluation throws an error.
  - Does not treat a risk label supplied by an action request as proof that the action is safe.
- **Long-term MemoryStore**
  - Persists memories in a local JSONL event log, with no third-party runtime dependencies.
  - Encrypts each event at rest with AES-256-GCM using a fresh random 96-bit nonce and authenticated metadata.
  - Supports `fact`, `episode`, `preference`, and `feedback` records.
  - Stores provenance, confidence, tags, timestamps, and revision numbers.
  - Supports retrieval, whole-token keyword search, revision, and explicit forgetting (tombstone events).
  - Uses an exclusive lock file shared by instances/processes targeting the same memory path; every read and mutation refreshes state while holding that lock. Each appended event is flushed with a file sync before the operation is acknowledged.
  - Never steals an existing lock automatically: live, stale, or malformed locks fail closed after a bounded wait. If a process crashes while holding the lock, an operator must verify that no writer is active before removing the stale `.lock` file.
  - Repairs a malformed final unterminated JSONL fragment as a likely interrupted append; corruption in earlier complete lines remains a hard error.
  - Validates revision progression, canonical ISO timestamps, immutable creation timestamps, and tombstone ordering while replaying the log.
  - Stores a separate 32-byte local encryption key in a `.key` file with restrictive 0600 permissions on supported systems; the key is never written into the memory log.
  - Automatically migrates valid legacy plaintext JSONL logs to encrypted events on first open. Back up important legacy data before upgrading because migration rewrites the log in place.
  - Refuses to generate a replacement key when an encrypted log exists but its key is missing, and fails closed if authentication or decryption fails.
  - Fails visibly on corrupt complete log lines, invalid event metadata, and revision gaps instead of silently discarding data.
  - Creates integrity-checked backups of the encrypted log with `createBackup(path)`; backup writes are atomic and use restrictive file permissions on supported systems.
  - Restores a backup with `MemoryStore.restoreBackup({ backupPath, filePath, keyFilePath })`; the encrypted log is written to a private staging file, fully validated with AES-GCM and event replay, then atomically linked into a new destination without overwriting an existing file.
  - Backup creation and restoration enforce a 64 MiB memory-log limit (and a 96 MiB backup-file limit) to bound memory use while parsing.
  - Backups intentionally exclude the encryption key. Keep a separate secure backup of the matching `.key` file; a log backup without its original key cannot be restored.
- **AURA-facing memory entry point**
  - Application code can import `createAuraMemoryStore()` from `src/memory/aura-memory.js`.
  - The normal AURA entry point accepts only a memory file path; encryption settings remain internal and are not part of the ordinary app configuration.
  - Saving and reading memories automatically encrypts and decrypts through the existing storage layer. No encryption toggle or per-save action is exposed by this API.
- Node.js built-in tests for core behavior and memory persistence.
- GitHub Actions matrix tests on Ubuntu, Windows, and macOS with supported Node.js LTS lines 22, 24, and 26.

### Long-term Memory limitations and privacy

- The default memory file is `data/memory/aura-memory.jsonl`; runtime data is excluded from Git by `.gitignore`.
- Memory events are encrypted at rest with Node.js AES-256-GCM. The default key path is the memory file path plus `.key`; trusted infrastructure code can provide a separate `keyFilePath` when constructing the low-level `MemoryStore`. Keep the key private and out of source control/cloud sync. On supported systems the key file is restricted to mode `0600`, but this does not protect against malware or a process running as the same user with access to both files.
- Losing the `.key` file makes the encrypted memories unrecoverable. Back up the key separately in a secure location; never replace it with a newly generated key. Restoring a memory log without its matching key is not sufficient.
- Legacy plaintext logs are automatically rewritten to encrypted events when first opened. Make a backup before upgrading; ensure old plaintext backups are also protected or securely disposed of. The migration does not encrypt unrelated copies or backups.
- The lock file coordinates cooperating AURA instances on filesystems that support exclusive file creation and reliable process IDs. Network filesystems, unusual container PID namespaces, forced process termination, and filesystem semantics can affect locking. Keep one writer per memory file where possible; treat lock timeout as a safe failure and investigate the stale lock rather than deleting it blindly.
- A lock left by a crashed process is not reclaimed automatically. After confirming that no AURA process is using the file, an operator must remove the adjacent `.lock` file; otherwise the store times out without writing. This conservative behavior avoids unsafe lock-stealing races in a lightweight cross-platform lock protocol.
- Final incomplete JSONL fragments are truncated during recovery. Complete but invalid events and corruption before the last newline are never silently skipped.
- Forgetting appends an encrypted tombstone; it removes the record from the active view but does not securely erase earlier ciphertext from the append-only file. Secure erasure/compaction is not implemented.
- Search is deterministic whole-token keyword matching, not semantic/vector search. No model automatically decides what should be remembered.
- Confidence is metadata supplied by the caller, not a verified probability or guarantee of truth.

### Memory Intelligence Layer (initial)

- `MemoryIntelligence.capture()` stores a candidate only after the caller's trusted approval workflow sets `approved: true` and the candidate meets a configurable confidence threshold; otherwise it returns `review_required`. The boolean flag itself is not a security boundary.
- `MemoryIntelligence.recall()` performs keyword retrieval and deterministic ranking using term coverage, caller-supplied confidence metadata, and recency. Scores are heuristics, not truth probabilities.
- `MemoryIntelligence.recordFeedback()` appends feedback as a separate memory and never silently rewrites the target record.
- This initial layer does not extract memories from raw conversations, call a language model, merge conflicting memories, or automatically forget anything.
- The layer uses the existing `MemoryStore`; memory events are encrypted at rest, while tombstones still do not physically erase earlier ciphertext from the append-only log.

### Existing core limitations

- The scheduler makes a **shallow** copy of each event. Nested objects and arrays are not made immutable; callers should not mutate them after submission.
- The scheduler is an in-memory queue. Events are not persisted across process restarts.
- The EventBus `Set` means duplicate registrations of the same listener function for one event are coalesced.
- ApprovalGate evaluates policy; it does not itself prompt a human, execute actions, enforce operating-system permissions, or provide a security sandbox.
- The repository currently has no graphical AURA interface. The simplified entry point keeps encryption controls out of normal application configuration; an actual settings panel can be hidden when the UI is implemented.

## Not implemented yet

- Language-model connection or adaptive model routing.
- Automatic memory extraction, semantic retrieval, consolidation, or forgetting policies.
- Secure deletion/compaction or a transactional snapshot format.
- Voice, Discord integration, or a 3D avatar.
- Computer control or game interaction.
- A complete human approval and action-execution workflow.

### Encrypted memory backup and restore

```js
import { MemoryStore } from "./src/memory/memory-store.js";

const store = new MemoryStore({ filePath: "data/memory/aura-memory.jsonl" });

// Create a backup of the encrypted event log.
await store.createBackup("backups/aura-memory.backup.json");

// Restore to a new path using the original matching key file.
// Keep the key in a separate secure backup; never put it in the backup archive.
await MemoryStore.restoreBackup({
  backupPath: "backups/aura-memory.backup.json",
  filePath: "data/recovered/aura-memory.jsonl",
  keyFilePath: "data/memory/aura-memory.jsonl.key"
});
```

The backup contains encrypted log bytes and a SHA-256 integrity checksum, not plaintext memories or key material. Store backup files and key backups separately in trusted locations. The checksum detects accidental corruption; AES-GCM authentication validates the encrypted events using the original key. A backup is not a substitute for testing recovery periodically.

## Requirements

- Node.js 22 or newer (tested against Node.js 22, 24, and 26 LTS lines).

## Run tests

```bash
npm test
```

No third-party npm packages are required for the current foundation.

## Architecture principles

1. **Local-first:** prefer local inference and local data storage.
2. **Event-driven:** process work when an event arrives; do not run an unbounded background thinking loop.
3. **Human oversight:** sensitive actions need explicit approval and appropriate operating-system permissions before execution.
4. **Auditable improvement:** learning and configuration changes should be testable, reviewable, and versioned.
5. **Honest capability reporting:** planned features and application-level policy checks must not be presented as implemented security controls or completed capabilities.
