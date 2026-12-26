/**
 * Event-driven scheduler: modules run only for explicitly submitted events.
 * Events are processed sequentially in submission order; there is no
 * background polling loop.
 */
export class CognitiveScheduler {
  #handlers = new Map();
  #queue = [];
  #processing = false;

  register(eventType, handler) {
    if (typeof eventType !== "string" || !eventType.trim()) {
      throw new TypeError("eventType must be a non-empty string");
    }
    if (typeof handler !== "function") {
      throw new TypeError("handler must be a function");
    }
    if (this.#handlers.has(eventType)) {
      throw new Error(`A handler is already registered for "${eventType}"`);
    }
    // Store a unique wrapper so even re-registering the same function creates
    // a distinct subscription identity.
    const registration = (event) => handler(event);
    this.#handlers.set(eventType, registration);
    // A stale disposer must not remove a newer registration.
    return () => {
      if (this.#handlers.get(eventType) !== registration) return false;
      return this.#handlers.delete(eventType);
    };
  }

  process(event) {
    if (!event || typeof event !== "object" || Array.isArray(event)
      || typeof event.type !== "string" || !event.type.trim()) {
      return Promise.reject(new TypeError("event.type must be a non-empty string"));
    }

    // Snapshot the top-level event so changing event.type after submission
    // cannot redirect an item that is already waiting in the queue.
    const queuedEvent = { ...event };
    return new Promise((resolve, reject) => {
      this.#queue.push({ event: queuedEvent, resolve, reject });
      void this.#drain();
    });
  }

  async #drain() {
    if (this.#processing) return;
    this.#processing = true;

    try {
      while (this.#queue.length > 0) {
        const item = this.#queue.shift();
        const handler = this.#handlers.get(item.event.type);

        if (!handler) {
          item.resolve({ handled: false, reason: "No handler registered" });
          continue;
        }

        try {
          const output = await handler(item.event);
          item.resolve({ handled: true, output });
        } catch (error) {
          item.reject(error);
        }
      }
    } finally {
      this.#processing = false;
      // Defensive restart if work was queued while the drain was finishing.
      if (this.#queue.length > 0) void this.#drain();
    }
  }
}
