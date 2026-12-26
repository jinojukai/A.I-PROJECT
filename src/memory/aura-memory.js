import { MemoryStore } from "./memory-store.js";

/**
 * AURA-facing memory entry point.
 *
 * Encryption stays an internal storage concern: callers use the ordinary
 * memory API and do not configure algorithms, keys, nonces, or ciphertext.
 * The store still encrypts automatically when writing and decrypts on read.
 *
 * Keep the low-level MemoryStore constructor for trusted infrastructure and
 * tests that need an explicitly managed key-file location.
 */
export function createAuraMemoryStore(options = {}) {
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("options must be an object");
  }
  const unsupported = Object.keys(options).filter((key) => key !== "filePath");
  if (unsupported.length > 0) {
    throw new TypeError("Unsupported AURA memory option: " + unsupported.join(", "));
  }
  const { filePath = "data/memory/aura-memory.jsonl" } = options;
  return new MemoryStore({ filePath });
}
