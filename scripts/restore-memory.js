import { createAuraMemoryStore } from "../src/memory/aura-memory.js";

const [memoryId, revisionText] = process.argv.slice(2);
const revision = Number(revisionText);
if (!memoryId || !Number.isInteger(revision) || revision < 1) {
  console.error("Usage: node scripts/restore-memory.js <memory-id> <revision-number>");
  process.exitCode = 2;
} else {
  const filePath = process.env.AURA_MEMORY_FILE ?? "data/memory/aura-memory.jsonl";
  const memory = createAuraMemoryStore({ filePath });
  try {
    const restored = await memory.restoreRevision(memoryId, revision);
    if (!restored) {
      console.error("Memory ID or revision was not found; nothing was changed.");
      process.exitCode = 1;
    } else {
      console.log(`Restored memory ${restored.id} as revision ${restored.revision}.`);
    }
  } catch (error) {
    console.error(`Memory restore failed: ${error.message}`);
    process.exitCode = 1;
  }
}
