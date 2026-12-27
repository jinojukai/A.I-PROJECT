/**
 * Asynchronous in-process event dispatcher.
 * Listener failures are isolated; payload ownership remains with the caller.
 */
export class EventBus {
  #topics = new Map();

  on(type, listener) {
    if (typeof type !== "string" || !type.trim()) throw new TypeError("type must be a non-empty string");
    if (typeof listener !== "function") throw new TypeError("listener must be a function");

    let listeners = this.#topics.get(type);
    if (!listeners) this.#topics.set(type, listeners = new Map());
    const token = Symbol(type);
    listeners.set(token, listener);
    let active = true;

    return () => {
      if (!active) return false;
      active = false;
      const current = this.#topics.get(type);
      const removed = current?.delete(token) ?? false;
      if (current?.size === 0) this.#topics.delete(type);
      return removed;
    };
  }

  once(type, listener) {
    if (typeof listener !== "function") throw new TypeError("listener must be a function");
    let dispose = () => false;
    let fired = false;
    dispose = this.on(type, (payload) => {
      if (fired) return undefined;
      fired = true;
      dispose();
      return listener(payload);
    });
    return dispose;
  }

  async emit(type, payload = undefined) {
    if (typeof type !== "string" || !type.trim()) throw new TypeError("type must be a non-empty string");
    const listeners = [...(this.#topics.get(type)?.values() ?? [])];
    const results = await Promise.allSettled(
      listeners.map((listener) => Promise.resolve().then(() => listener(structuredClone(payload))))
    );
    return Object.freeze({ type, listenerCount: listeners.length, results });
  }

  listenerCount(type) {
    return this.#topics.get(type)?.size ?? 0;
  }

  clear(type) {
    if (type === undefined) {
      this.#topics.clear();
      return;
    }
    this.#topics.delete(type);
  }
}
