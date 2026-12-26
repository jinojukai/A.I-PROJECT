import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryStore } from "../src/memory/memory-store.js";

async function withStore(run) {
  const directory = await mkdtemp(join(tmpdir(), "aura-memory-"));
  const filePath = join(directory, "memory.jsonl");
  try {
    await run(new MemoryStore({ filePath }), filePath);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("MemoryStore persists memories across instances", async () => {
  await withStore(async (store, filePath) => {
    const saved = await store.remember({
      kind: "fact", content: "AURA uses local-first storage",
      source: "user", confidence: 0.95, tags: ["architecture"]
    });
    const reopened = new MemoryStore({ filePath });
    assert.deepEqual(await reopened.get(saved.id), saved);
  });
});

test("MemoryStore validates and normalizes records", async () => {
  await withStore(async (store) => {
    await assert.rejects(store.remember({ kind: "unknown", content: "x", source: "user" }), /kind must be/);
    await assert.rejects(store.remember({ kind: "fact", content: "x", source: "user", confidence: 2 }), /confidence/);
    await assert.rejects(store.remember({ kind: "fact", content: "x", source: "user", tags: "bad" }), /tags/);
    const saved = await store.remember({
      kind: "fact", content: "  Keep this  ", source: " user ", tags: ["core", "core"]
    });
    assert.equal(saved.content, "Keep this");
    assert.deepEqual(saved.tags, ["core"]);
    assert.equal(saved.confidence, 0.7);
  });
});

test("MemoryStore revises records with a revision counter", async () => {
  await withStore(async (store) => {
    const saved = await store.remember({ kind: "fact", content: "old", source: "user" });
    const revised = await store.revise(saved.id, { content: "new", confidence: 0.9 });
    assert.equal(revised.content, "new");
    assert.equal(revised.revision, 2);
    assert.equal((await store.get(saved.id)).content, "new");
    assert.equal(await store.revise("missing", { content: "x" }), null);
    await assert.rejects(store.revise(saved.id, { id: "other" }), /Cannot revise field/);
  });
});

test("MemoryStore forgets records and replays the tombstone", async () => {
  await withStore(async (store, filePath) => {
    const saved = await store.remember({ kind: "episode", content: "meeting notes", source: "user" });
    assert.equal(await store.forget(saved.id), true);
    assert.equal(await store.forget(saved.id), false);
    assert.equal(await store.get(saved.id), null);
    assert.equal(await new MemoryStore({ filePath }).get(saved.id), null);
  });
});

test("MemoryStore searches terms and filters by kind", async () => {
  await withStore(async (store) => {
    await store.remember({ kind: "fact", content: "AURA stores long term memories locally", source: "user" });
    await store.remember({ kind: "feedback", content: "Prefer concise answers", source: "user" });
    assert.equal((await store.search("long term")).length, 1);
    assert.equal((await store.search("user", { kind: "feedback" })).length, 1);
    assert.equal((await store.search("missing")).length, 0);
  });
});

test("MemoryStore returns defensive copies", async () => {
  await withStore(async (store) => {
    const saved = await store.remember({ kind: "preference", content: "Use dark mode", source: "user" });
    saved.tags.push("mutated");
    assert.deepEqual((await store.get(saved.id)).tags, []);
  });
});

test("MemoryStore reports corrupt logs instead of silently skipping data", async () => {
  await withStore(async (_store, filePath) => {
    await writeFile(filePath, '{"operation":"broken"}\nnot-json\n');
    const reopened = new MemoryStore({ filePath });
    await assert.rejects(reopened.list(), /corrupt at line 2/);
  });
});

test("MemoryStore serializes concurrent writes from one instance", async () => {
  await withStore(async (store, filePath) => {
    const saved = await Promise.all(Array.from({ length: 12 }, (_, index) => store.remember({
      kind: "episode", content: `event ${index}`, source: "test"
    })));
    assert.equal((await new MemoryStore({ filePath }).list({ limit: 20 })).length, 12);
    assert.equal(new Set(saved.map((item) => item.id)).size, 12);
    const log = await readFile(filePath, "utf8");
    assert.equal(log.trim().split("\n").length, 12);
  });
});
