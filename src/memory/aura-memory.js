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
export function createAuraMemoryStore({ filePath = "data/memory/aura-memory.jsonl" } = {}) {
  return new MemoryStore({ filePath });
}
