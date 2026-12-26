/**
 * Event-driven scheduler: modules run only for explicitly submitted events.
 * It deliberately has no background polling loop.
 */
export class CognitiveScheduler {
  #handlers = new Map();
  #running = false;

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
    this.#handlers.set(eventType, handler);
    return () => this.#handlers.delete(eventType);
  }

  async process(event) {
    if (this.#running) throw new Error("Scheduler is already processing an event");
    if (!event || typeof event.type !== "string" || !event.type) {
      throw new TypeError("event.type must be a non-empty string");
    }

    const handler = this.#handlers.get(event.type);
    if (!handler) return { handled: false, reason: "No handler registered" };

    this.#running = true;
    try {
      const output = await handler(event);
      return { handled: true, output };
    } finally {
      this.#running = false;
    }
  }
}
