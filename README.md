# A.I Project Version 1 Beta

**AURA** is a local-first personal AI project. Its cognitive architecture is event-driven: components respond to explicit events rather than running an endless background thinking loop.

## Current milestone: Core Foundation (0.1.0)

Implemented:
- Event bus with unsubscribe support and isolated listener failures.
- Event-driven cognitive scheduler.
- Approval gate for actions that are not explicitly classified as low risk.
- Node.js built-in test suite.
- GitHub Actions workflow to run tests on pushes and pull requests.

Not implemented yet:
- Language model connection or adaptive model routing.
- Persistent memory and learning workflows.
- Voice, Discord integration, or 3D avatar.
- Computer control or game interaction.

## Requirements

- Node.js 20 or newer.

## Run tests

```bash
npm test
```

No third-party npm packages are required for the current core foundation.

## Architecture principles

1. **Local-first:** prefer local inference and local data storage.
2. **Event-driven:** process work when an event arrives.
3. **Human approval:** sensitive actions must be approved before execution.
4. **Auditable improvement:** learning and configuration changes should be testable and versioned.
5. **Honest capability reporting:** planned features are not described as implemented.

> The approval gate is an application-level policy check, not a replacement for operating-system permissions or a security sandbox.
