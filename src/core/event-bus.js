/**
 * Small asynchronous event bus for internal AURA modules.
 * Listeners run in registration order. A listener failure is isolated and
 * returned to the caller so one module cannot silently stop other listeners.
 */
export class EventBus {
  #listeners = new Map();

  on(eventName, listener) {
    if (typeof eventName !== "string" || !eventName.trim()) {
      throw new TypeError("eventName must be a non-empty string");
    }
    if (typeof listener !== "function") {
      throw new TypeError("listener must be a function");
    }

    const listeners = this.#listeners.get(eventName) ?? new Set();
    listeners.add(listener);
    this.#listeners.set(eventName, listeners);

    return () => this.off(eventName, listener);
  }

  once(eventName, listener) {
    if (typeof listener !== "function") {
      throw new TypeError("listener must be a function");
    }

    let unsubscribe = () => {};
    let called = false;
    unsubscribe = this.on(eventName, (event) => {
      // Set this synchronously before invoking user code so concurrent emits
      // cannot enter the callback more than once.
      if (called) return undefined;
      called = true;
      unsubscribe();
      return listener(event);
    });
    return unsubscribe;
  }

  off(eventName, listener) {
    const listeners = this.#listeners.get(eventName);
    if (!listeners) return false;
    const removed = listeners.delete(listener);
    if (listeners.size === 0) this.#listeners.delete(eventName);
    return removed;
  }

  async emit(eventName, payload = {}) {
    const listeners = [...(this.#listeners.get(eventName) ?? [])];
    const results = await Promise.allSettled(
      listeners.map((listener) => Promise.resolve().then(() => listener(payload)))
    );
    return {
      eventName,
      listenerCount: listeners.length,
      results
    };
  }

  clear() {
    this.#listeners.clear();
  }
}
