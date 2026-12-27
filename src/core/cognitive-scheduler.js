/**
 * FIFO event processor. It has no polling loop and starts work only when
 * process() is called. A failed handler rejects only its own task.
 */
export class CognitiveScheduler {
  #handlers = new Map();
  #queue = [];
  #running = false;
  #closed = false;
  #maxPending;

  constructor({ maxPending = 1000 } = {}) {
    if (!Number.isInteger(maxPending) || maxPending < 1 || maxPending > 100_000) {
      throw new TypeError("maxPending must be an integer between 1 and 100000");
    }
    this.#maxPending = maxPending;
  }

  register(type, handler) {
    if (typeof type !== "string" || !type.trim()) throw new TypeError("type must be a non-empty string");
    if (typeof handler !== "function") throw new TypeError("handler must be a function");
    if (this.#closed) throw new Error("scheduler is closed");
    if (this.#handlers.has(type)) throw new Error(`handler already registered for "${type}"`);

    const registration = { handler };
    this.#handlers.set(type, registration);
    return () => {
      if (this.#handlers.get(type) !== registration) return false;
      return this.#handlers.delete(type);
    };
  }

  process(event) {
    if (this.#closed) return Promise.reject(new Error("scheduler is closed"));
    if (!event || typeof event !== "object" || Array.isArray(event)
      || typeof event.type !== "string" || !event.type.trim()) {
      return Promise.reject(new TypeError("event.type must be a non-empty string"));
    }
    let snapshot;
    try {
      snapshot = structuredClone(event);
    } catch {
      return Promise.reject(new TypeError("event must contain structured-cloneable data"));
    }

    if (this.pendingCount >= this.#maxPending) {
      return Promise.reject(new Error("scheduler queue is full"));
    }

    return new Promise((resolve, reject) => {
      this.#queue.push({ event: snapshot, resolve, reject });
      void this.#drain();
    });
  }

  close({ rejectPending = true } = {}) {
    this.#closed = true;
    if (rejectPending) {
      const error = new Error("scheduler closed before event processing");
      for (const item of this.#queue.splice(0)) item.reject(error);
      this.#handlers.clear();
    } else if (!this.#running && this.#queue.length === 0) {
      this.#handlers.clear();
    }
  }

  get pendingCount() {
    return this.#queue.length + Number(this.#running);
  }

  async #drain() {
    if (this.#running) return;
    this.#running = true;
    try {
      while (this.#queue.length) {
        const item = this.#queue.shift();
        const registration = this.#handlers.get(item.event.type);
        if (!registration) {
          item.resolve({ handled: false, reason: "No handler registered" });
          continue;
        }
        try {
          const output = await registration.handler(item.event);
          item.resolve({ handled: true, output });
        } catch (error) {
          item.reject(error);
        }
      }
    } finally {
      this.#running = false;
      if (this.#queue.length) void this.#drain();
      else if (this.#closed) this.#handlers.clear();
    }
  }
}
