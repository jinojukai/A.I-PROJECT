import { MemoryStore } from "./memory-store.js";

/** Public application API. Storage and encryption details stay internal. */
export function createAuraMemoryStore(options = {}) {
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("options must be an object");
  }
  const allowed = new Set(["filePath"]);
  const unknown = Object.keys(options).filter((key) => !allowed.has(key));
  if (unknown.length) throw new TypeError(`Unsupported AURA memory option: ${unknown.join(", ")}`);
  return new MemoryStore({ filePath: options.filePath ?? "data/memory/aura-memory.jsonl" });
}
