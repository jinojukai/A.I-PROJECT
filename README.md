# A.I Project Version 1 Beta

**AURA** is a local-first personal AI project. Its current foundation is event-driven: components respond to explicitly submitted events instead of running an endless background thinking loop.

## Current milestone: Core Foundation + Long-term Memory (0.2.0)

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
  - Persists memories in a local append-only JSONL log, with no third-party runtime dependencies.
  - Supports `fact`, `episode`, `preference`, and `feedback` records.
  - Stores provenance, confidence, tags, timestamps, and revision numbers.
  - Supports retrieval, keyword search, revision, and explicit forgetting (tombstone events).
  - Serializes complete in-process mutations, including concurrent read-modify-write revisions and forget operations, within one store instance.
  - Validates revision progression, canonical ISO timestamps, immutable creation timestamps, and tombstone ordering while replaying the log.
  - Applies restrictive 0600 file permissions on supported systems.
  - Fails visibly on corrupt log lines, invalid event metadata, and revision gaps instead of silently discarding data.
- Node.js built-in tests for core behavior and memory persistence.
- GitHub Actions workflow that runs the test suite on pushes and pull requests targeting `main`.

### Long-term Memory limitations and privacy

- The default memory file is `data/memory/aura-memory.jsonl`; runtime data is excluded from Git by `.gitignore`.
- The log is **plain text, not encrypted**. File permissions are restricted to the current user on supported systems, but this is not encryption and does not protect against a compromised account or privileged process. Protect the device account and local storage; do not store passwords, authentication tokens, or other secrets in memory.
- Use one `MemoryStore` instance per file in a running process. Mutations are serialized only within that instance; separate instances or processes writing the same file are not coordinated and can still cause lost updates or log corruption. Do not share one memory file across processes.
- Forgetting appends a tombstone; it removes the record from the active view but does not securely erase earlier text from the append-only file. Secure erasure/compaction is not implemented.
- Search is deterministic whole-token keyword matching, not semantic/vector search. No model automatically decides what should be remembered.
- Confidence is metadata supplied by the caller, not a verified probability or guarantee of truth.

### Memory Intelligence Layer (initial)

- `MemoryIntelligence.capture()` stores a candidate only after the caller's trusted approval workflow sets `approved: true` and the candidate meets a configurable confidence threshold; otherwise it returns `review_required`. The boolean flag itself is not a security boundary.
- `MemoryIntelligence.recall()` performs keyword retrieval and deterministic ranking using term coverage, caller-supplied confidence metadata, and recency. Scores are heuristics, not truth probabilities.
- `MemoryIntelligence.recordFeedback()` appends feedback as a separate memory and never silently rewrites the target record.
- This initial layer does not extract memories from raw conversations, call a language model, merge conflicting memories, or automatically forget anything.
- The layer uses the existing `MemoryStore`; its storage inherits the single-instance, plaintext JSONL, and tombstone limitations described above.

### Existing core limitations

- The scheduler makes a **shallow** copy of each event. Nested objects and arrays are not made immutable; callers should not mutate them after submission.
- The scheduler is an in-memory queue. Events are not persisted across process restarts.
- The EventBus `Set` means duplicate registrations of the same listener function for one event are coalesced.
- ApprovalGate evaluates policy; it does not itself prompt a human, execute actions, enforce operating-system permissions, or provide a security sandbox.

## Not implemented yet

- Language-model connection or adaptive model routing.
- Automatic memory extraction, semantic retrieval, consolidation, or forgetting policies.
- Voice, Discord integration, or a 3D avatar.
- Computer control or game interaction.
- A complete human approval and action-execution workflow.

## Requirements

- Node.js 20 or newer.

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
