import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAuraMemoryStore } from "../src/memory/aura-memory.js";

test("AURA-facing memory API hides encryption configuration while encrypting automatically", async () => {
  const directory = await mkdtemp(join(tmpdir(), "aura-facing-memory-"));
  const filePath = join(directory, "memory.jsonl");
  try {
    const store = createAuraMemoryStore({ filePath });
    const saved = await store.remember({
      kind: "fact", content: "private AURA memory", source: "test"
    });

    const raw = await readFile(filePath, "utf8");
    assert.equal(raw.includes("private AURA memory"), false);
    assert.equal(JSON.parse(raw.trim()).format, "AURA-MEMORY");
    assert.equal((await store.get(saved.id)).content, "private AURA memory");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("AURA-facing memory API rejects low-level encryption configuration", () => {
  assert.throws(
    () => createAuraMemoryStore({ keyFilePath: "/tmp/should-not-be-configurable.key" }),
    /Unsupported AURA memory option: keyFilePath/
  );
  assert.throws(() => createAuraMemoryStore(null), /options must be an object/);
});
