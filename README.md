# A.I Project Version 1 Beta

**AURA** is a local-first personal AI project. Its current foundation is event-driven: components respond to explicitly submitted events instead of running an endless background thinking loop.

## Current milestone: Core Foundation (0.1.0)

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
- **ApprovalGate**
  - Uses a trusted application-supplied policy callback.
  - Fails closed by default: without an allowing policy, an action requires approval.
  - Does not treat a risk label supplied by an action request as proof that the action is safe.
- Node.js built-in test suite covering core behavior, concurrency, invalid inputs, and policy defaults.
- GitHub Actions workflow that runs the test suite on pushes and pull requests targeting `main`.

### Current limitations

- The scheduler makes a **shallow** copy of each event. Nested objects and arrays are not made immutable; callers should not mutate them after submission.
- The scheduler is an in-memory queue. Events are not persisted across process restarts.
- The EventBus `Set` means duplicate registrations of the same listener function for one event are coalesced.
- ApprovalGate evaluates policy; it does not itself prompt a human, execute actions, enforce operating-system permissions, or provide a security sandbox. Those protections must be implemented by the application and operating system around it.

## Not implemented yet

- Language-model connection or adaptive model routing.
- Persistent memory and learning workflows.
- Voice, Discord integration, or a 3D avatar.
- Computer control or game interaction.
- A complete human approval and action-execution workflow.

## Requirements

- Node.js 20 or newer.

## Run tests

```bash
npm test
```

No third-party npm packages are required for the current core foundation.

## Architecture principles

1. **Local-first:** prefer local inference and local data storage.
2. **Event-driven:** process work when an event arrives; do not run an unbounded background thinking loop.
3. **Human oversight:** sensitive actions need explicit approval and appropriate operating-system permissions before execution.
4. **Auditable improvement:** learning and configuration changes should be testable, reviewable, and versioned.
5. **Honest capability reporting:** planned features and application-level policy checks must not be presented as implemented security controls or completed capabilities.

