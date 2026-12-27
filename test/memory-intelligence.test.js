import test from "node:test";
import assert from "node:assert/strict";
import { MemoryIntelligence } from "../src/memory/memory-intelligence.js";

function createStore(records = []) {
  const items = new Map(records.map((record) => [record.id, structuredClone(record)]));
  let nextId = 1;
  return {
    async remember(input) {
      const now = "2026-12-26T00:00:00.000Z";
      const record = { id: "memory-" + nextId++, ...structuredClone(input),
        createdAt: now, updatedAt: now, revision: 1 };
      items.set(record.id, record);
      return structuredClone(record);
    },
    async get(id) {
      const item = items.get(id);
      return item ? structuredClone(item) : null;
    },
    async rememberIfActive(id, input) {
      if (!items.has(id)) return null;
      return this.remember(input);
    },
    async search(query, { kind, limit = 20 } = {}) {
      const terms = query.toLocaleLowerCase().split(/\s+/u);
      return [...items.values()].filter((item) => (!kind || item.kind === kind)
        && terms.some((term) => item.content.toLocaleLowerCase().includes(term)))
        .slice(0, limit).map((item) => structuredClone(item));
    }
  };
}

const candidate = {
  kind: "preference", content: "AURA should use local-first storage",
  source: "user", confidence: 0.9, tags: ["architecture"]
};

test("capture requires explicit approval", async () => {
  const result = await new MemoryIntelligence({ store: createStore() }).capture(candidate);
  assert.equal(result.status, "review_required");
  assert.equal(result.reason, "not_approved");
});

test("low-confidence candidates are returned for review", async () => {
  const intelligence = new MemoryIntelligence({ store: createStore(), minConfidence: 0.8 });
  const result = await intelligence.capture({ ...candidate, confidence: 0.5 }, { approved: true });
  assert.equal(result.reason, "confidence_below_threshold");
});

test("approved candidates are stored", async () => {
  const result = await new MemoryIntelligence({ store: createStore() })
    .capture(candidate, { approved: true });
  assert.equal(result.status, "stored");
  assert.equal(result.memory.content, candidate.content);
});

test("capture snapshots candidate data before storage", async () => {
  const store = createStore();
  let received;
  const remember = store.remember;
  store.remember = async (input) => { received = structuredClone(input); return remember(input); };
  const input = { ...candidate, tags: ["first"] };
  const pending = new MemoryIntelligence({ store }).capture(input, { approved: true });
  input.tags[0] = "changed";
  await pending;
  assert.deepEqual(received.tags, ["first"]);
});

test("recall ranks matching memories using deterministic signals", async () => {
  const store = createStore([
    { id: "older", kind: "fact", content: "AURA local-first storage", source: "user",
      confidence: 0.8, tags: [], updatedAt: "2026-10-01T00:00:00.000Z" },
    { id: "newer", kind: "fact", content: "AURA local-first storage", source: "user",
      confidence: 0.9, tags: [], updatedAt: "2026-12-25T00:00:00.000Z" }
  ]);
  const intelligence = new MemoryIntelligence({
    store, now: () => new Date("2026-12-26T00:00:00.000Z")
  });
  const results = await intelligence.recall("AURA local-first", { limit: 2 });
  assert.equal(results[0].memory.id, "newer");
  assert.ok(results[0].score > results[1].score);
});

test("recall supports kind filters", async () => {
  const store = createStore([
    { id: "fact", kind: "fact", content: "AURA local-first", source: "user",
      confidence: 0.8, tags: [], updatedAt: "2026-12-25T00:00:00.000Z" },
    { id: "episode", kind: "episode", content: "AURA local-first", source: "user",
      confidence: 0.8, tags: [], updatedAt: "2026-12-25T00:00:00.000Z" }
  ]);
  const results = await new MemoryIntelligence({ store }).recall("AURA", { kind: "episode" });
  assert.deepEqual(results.map((item) => item.memory.id), ["episode"]);
});

test("feedback is appended without changing its target", async () => {
  const store = createStore([{ ...candidate, id: "target",
    createdAt: "2026-12-25T00:00:00.000Z", updatedAt: "2026-12-25T00:00:00.000Z",
    revision: 1 }]);
  const result = await new MemoryIntelligence({ store }).recordFeedback({
    memoryId: "target", signal: "helpful", note: "Useful context"
  });
  assert.equal(result.status, "recorded");
  assert.equal((await store.get("target")).revision, 1);
  assert.equal((await store.get(result.feedback.id)).kind, "feedback");
});

test("feedback for a missing memory returns not_found", async () => {
  const result = await new MemoryIntelligence({ store: createStore() }).recordFeedback({
    memoryId: "missing", signal: "helpful"
  });
  assert.deepEqual(result, { status: "not_found" });
});

test("feedback uses the store's atomic active-memory operation", async () => {
  const store = createStore([{ ...candidate, id: "target",
    createdAt: "2026-12-25T00:00:00.000Z", updatedAt: "2026-12-25T00:00:00.000Z",
    revision: 1 }]);
  let atomicCalls = 0;
  const original = store.rememberIfActive.bind(store);
  store.rememberIfActive = async (...args) => { atomicCalls += 1; return original(...args); };
  const result = await new MemoryIntelligence({ store }).recordFeedback({
    memoryId: "target", signal: "helpful"
  });
  assert.equal(result.status, "recorded");
  assert.equal(atomicCalls, 1);
});

test("constructor and public methods validate input", async () => {
  assert.throws(() => new MemoryIntelligence({ store: {} }), /store must provide/);
  assert.throws(() => new MemoryIntelligence({ store: createStore(), minConfidence: 2 }), /minConfidence/);
  const intelligence = new MemoryIntelligence({ store: createStore() });
  await assert.rejects(intelligence.capture({ ...candidate, kind: "unknown" }), /kind/);
  await assert.rejects(intelligence.capture(candidate, { approved: "yes" }), /approved/);
  await assert.rejects(intelligence.recall("   "), /query/);
  await assert.rejects(intelligence.recall("AURA", { limit: 0 }), /limit/);
  await assert.rejects(intelligence.recall("AURA", { kind: "unknown" }), /kind/);
});

test("punctuation-only recall queries return no results", async () => {
  const result = await new MemoryIntelligence({ store: createStore() }).recall("?!...");
  assert.deepEqual(result, []);
});


test("recall matches complete tokens instead of substrings", async () => {
  const store = createStore([{ id: "cartography", kind: "fact", content: "cartography is useful",
    source: "user", confidence: 0.9, tags: [], updatedAt: "2026-12-25T00:00:00.000Z" }]);
  const results = await new MemoryIntelligence({ store }).recall("art");
  assert.deepEqual(results, []);
});


test("feedback supports valid long IDs without putting them in bounded tags", async () => {
  const id = "m".repeat(80);
  const store = createStore([{ ...candidate, id, createdAt: "2026-12-25T00:00:00.000Z",
    updatedAt: "2026-12-25T00:00:00.000Z", revision: 1 }]);
  const result = await new MemoryIntelligence({ store }).recordFeedback({
    memoryId: id, signal: "helpful"
  });
  assert.equal(result.status, "recorded");
  assert.ok(result.feedback.content.includes(id));
  assert.deepEqual(result.feedback.tags, ["memory-feedback", "helpful"]);
  await assert.rejects(new MemoryIntelligence({ store }).recordFeedback({
    memoryId: "m".repeat(101), signal: "helpful"
  }), /at most 100 characters/);
});

test("recall rejects malformed storage adapter results with a clear error", async () => {
  const store = {
    async remember() { throw new Error("not used"); },
    async get() { return null; },
    async search() { return [{ content: "AURA", source: "test", tags: "not-an-array" }]; }
  };
  await assert.rejects(
    new MemoryIntelligence({ store }).recall("AURA"),
    /store.search\(\) returned an invalid memory record/
  );
  store.search = async () => ({ content: "not-an-array" });
  await assert.rejects(
    new MemoryIntelligence({ store }).recall("AURA"),
    /store.search\(\) must return an array/
  );
});
