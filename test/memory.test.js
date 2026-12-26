import test from "node:test";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, open, readFile, rm, unlink, writeFile } from "node:fs/promises";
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

test("MemoryStore retries initialization after a transient filesystem failure", async () => {
  const directory = await mkdtemp(join(tmpdir(), "aura-memory-retry-"));
  const blockedDirectory = join(directory, "blocked");
  const filePath = join(blockedDirectory, "memory.jsonl");
  try {
    // A regular file where the parent directory should be makes mkdir fail.
    await writeFile(blockedDirectory, "temporary obstruction");
    const store = new MemoryStore({ filePath });
    await assert.rejects(store.list(), /EEXIST|ENOTDIR|not a directory|file already exists/i);

    // Repair the filesystem condition and retry using the same store instance.
    await unlink(blockedDirectory);
    await mkdir(blockedDirectory);
    assert.deepEqual(await store.list(), []);
    const saved = await store.remember({
      kind: "fact", content: "retry succeeded", source: "test"
    });
    assert.equal((await store.get(saved.id)).content, "retry succeeded");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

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
    await writeFile(filePath, "\nnot-json\n");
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

test("MemoryStore serializes concurrent revisions without losing updates", async () => {
  await withStore(async (store, filePath) => {
    const saved = await store.remember({ kind: "fact", content: "start", source: "test" });
    const revisions = await Promise.all(Array.from({ length: 12 }, (_, index) =>
      store.revise(saved.id, { content: `revision ${index}` })
    ));
    assert.deepEqual(revisions.map((item) => item.revision).sort((a, b) => a - b),
      Array.from({ length: 12 }, (_, index) => index + 2));
    const reopened = new MemoryStore({ filePath });
    assert.equal((await reopened.get(saved.id)).revision, 13);
  });
});

test("MemoryStore serializes revise and forget operations", async () => {
  await withStore(async (store, filePath) => {
    const saved = await store.remember({ kind: "fact", content: "temporary", source: "test" });
    const [revised, forgotten] = await Promise.all([
      store.revise(saved.id, { content: "updated" }),
      store.forget(saved.id)
    ]);
    assert.equal(revised.revision, 2);
    assert.equal(forgotten, true);
    assert.equal(await store.get(saved.id), null);
    assert.equal(await new MemoryStore({ filePath }).get(saved.id), null);
  });
});

test("MemoryStore rejects invalid revision sequences in the log", async () => {
  await withStore(async (_store, filePath) => {
    const record = {
      id: "memory-1", kind: "fact", content: "x", source: "test",
      confidence: 0.7, tags: [], createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(), revision: 2
    };
    await writeFile(filePath, `${JSON.stringify({ operation: "put", record })}\n`);
    const reopened = new MemoryStore({ filePath });
    await assert.rejects(reopened.list(), /revision must be 1/);
  });
});

test("MemoryStore enforces restrictive file permissions on supported systems", async (t) => {
  if (process.platform === "win32") {
    t.skip("POSIX permission bits are not consistently enforced on Windows");
    return;
  }
  const { stat } = await import("node:fs/promises");
  await withStore(async (store, filePath) => {
    await store.remember({ kind: "fact", content: "private", source: "test" });
    assert.equal((await stat(filePath)).mode & 0o777, 0o600);
  });
});

test("MemoryStore rejects non-canonical timestamps in replayed records", async () => {
  await withStore(async (_store, filePath) => {
    const record = {
      id: "memory-bad-time", kind: "fact", content: "x", source: "test",
      confidence: 0.7, tags: [], createdAt: 0,
      updatedAt: new Date().toISOString(), revision: 1
    };
    await writeFile(filePath, `${JSON.stringify({ operation: "put", record })}\n`);
    const reopened = new MemoryStore({ filePath });
    await assert.rejects(reopened.list(), /invalid record metadata/);
  });
});

test("MemoryStore rejects tombstones for unknown IDs", async () => {
  await withStore(async (_store, filePath) => {
    const event = {
      operation: "forget", id: "never-existed",
      at: new Date().toISOString()
    };
    await writeFile(filePath, `${JSON.stringify(event)}\n`);
    const reopened = new MemoryStore({ filePath });
    await assert.rejects(reopened.list(), /unknown or already forgotten ID/);
  });
});

test("MemoryStore rejects recreating an ID after a tombstone", async () => {
  await withStore(async (_store, filePath) => {
    const timestamp = new Date().toISOString();
    const record = {
      id: "memory-resurrected", kind: "fact", content: "x", source: "test",
      confidence: 0.7, tags: [], createdAt: timestamp,
      updatedAt: timestamp, revision: 1
    };
    const events = [
      { operation: "put", record },
      { operation: "forget", id: record.id, at: timestamp },
      { operation: "put", record }
    ];
    await writeFile(filePath, events.map((event) => JSON.stringify(event)).join("\n") + "\n");
    const reopened = new MemoryStore({ filePath });
    await assert.rejects(reopened.list(), /forgotten memory ID cannot be recreated/);
  });
});

test("MemoryStore matches complete tokens instead of substrings", async () => {
  await withStore(async (store) => {
    await store.remember({ kind: "fact", content: "cartography is useful", source: "test" });
    assert.equal((await store.search("art")).length, 0);
    assert.equal((await store.search("cartography")).length, 1);
  });
});

test("MemoryStore rejects updated timestamps that move backwards", async () => {
  await withStore(async (_store, filePath) => {
    const createdAt = "2026-12-20T00:00:00.000Z";
    const first = { id: "time-check", kind: "fact", content: "x", source: "test",
      confidence: 0.7, tags: [], createdAt, updatedAt: "2026-12-25T00:00:00.000Z", revision: 1 };
    const second = { ...first, updatedAt: "2026-12-24T00:00:00.000Z", revision: 2 };
    await writeFile(filePath, [first, second].map(record => JSON.stringify({ operation: "put", record })).join("\n") + "\n");
    const reopened = new MemoryStore({ filePath });
    await assert.rejects(reopened.list(), /updatedAt cannot move backwards/);
  });
});

test("MemoryStore keeps revision timestamps monotonic if the clock is behind", async () => {
  await withStore(async (_store, filePath) => {
    const createdAt = "2026-12-20T00:00:00.000Z";
    const future = "2099-01-01T00:00:00.000Z";
    const record = { id: "future-clock", kind: "fact", content: "before", source: "test",
      confidence: 0.7, tags: [], createdAt, updatedAt: future, revision: 1 };
    await writeFile(filePath, JSON.stringify({ operation: "put", record }) + "\n");
    const reopened = new MemoryStore({ filePath });
    const revised = await reopened.revise(record.id, { content: "after" });
    assert.equal(revised.updatedAt, future);
    assert.equal(revised.revision, 2);
    assert.equal((await new MemoryStore({ filePath }).get(record.id)).content, "after");
  });
});

test("separate MemoryStore instances coordinate concurrent writes and refresh reads", async () => {
  await withStore(async (first, filePath) => {
    const second = new MemoryStore({ filePath });
    const saved = await Promise.all(Array.from({ length: 20 }, (_, index) =>
      (index % 2 ? first : second).remember({
        kind: "episode", content: `parallel ${index}`, source: "multi-instance"
      })
    ));
    assert.equal(new Set(saved.map((item) => item.id)).size, 20);
    assert.equal((await first.list({ limit: 50 })).length, 20);
    assert.equal((await second.list({ limit: 50 })).length, 20);
    const lines = (await readFile(filePath, "utf8")).trim().split("\n");
    assert.equal(lines.length, 20);
    for (const line of lines) assert.doesNotThrow(() => JSON.parse(line));
  });
});

test("MemoryStore repairs an incomplete final JSONL fragment", async () => {
  await withStore(async (_store, filePath) => {
    const valid = {
      operation: "put",
      record: {
        id: "recoverable", kind: "fact", content: "kept", source: "test",
        confidence: 0.7, tags: [], createdAt: "2026-12-20T00:00:00.000Z",
        updatedAt: "2026-12-20T00:00:00.000Z", revision: 1
      }
    };
    await writeFile(filePath, `${JSON.stringify(valid)}\n{"operation":"put","record":`);
    const store = new MemoryStore({ filePath });
    assert.equal((await store.get("recoverable")).content, "kept");
    assert.equal((await readFile(filePath, "utf8")).endsWith("\n"), true);
    assert.equal((await readFile(filePath, "utf8")).split("\n").length, 2);
  });
});

test("MemoryStore preserves corruption before the final line", async () => {
  await withStore(async (_store, filePath) => {
    await writeFile(filePath, "not-json\nalso-not-json");
    const store = new MemoryStore({ filePath });
    await assert.rejects(store.list(), /corrupt at line 1/);
    assert.equal(await readFile(filePath, "utf8"), "not-json\n");
  });
});

test("independent Node processes coordinate writes to the same memory file", async () => {
  await withStore(async (_store, filePath) => {
    const moduleUrl = new URL("../src/memory/memory-store.js", import.meta.url).href;
    const childCode = [
      "import { MemoryStore } from " + JSON.stringify(moduleUrl) + ";",
      "const store = new MemoryStore({ filePath: process.argv[1] });",
      "await Promise.all(Array.from({ length: 6 }, (_, index) => store.remember({",
      "  kind: 'episode', content: 'child-' + process.pid + '-' + index, source: 'child-process'",
      "})));"
    ].join("\n");

    const children = Array.from({ length: 3 }, () => new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ["--input-type=module", "-e", childCode, filePath], {
        stdio: "ignore"
      });
      child.once("error", reject);
      child.once("exit", (code, signal) => {
        if (code === 0) resolve();
        else reject(new Error("child exited with code " + code + " and signal " + signal));
      });
    }));
    await Promise.all(children);

    const records = await new MemoryStore({ filePath }).list({ limit: 50 });
    assert.equal(records.length, 18);
    assert.equal(new Set(records.map((record) => record.id)).size, 18);
    assert.equal(new Set(records.map((record) => record.content)).size, 18);
    const lines = (await readFile(filePath, "utf8")).trim().split("\n");
    assert.equal(lines.length, 18);
    for (const line of lines) assert.doesNotThrow(() => JSON.parse(line));
  });
});


test("MemoryStore encrypts events at rest and reopens with its local key", async () => {
  await withStore(async (store, filePath) => {
    const secretText = "AURA private memory payload";
    const saved = await store.remember({
      kind: "fact", content: secretText, source: "user", tags: ["private"]
    });
    const raw = await readFile(filePath, "utf8");
    assert.equal(raw.includes(secretText), false);
    const envelope = JSON.parse(raw.trim());
    assert.equal(envelope.format, "AURA-MEMORY");
    assert.equal(envelope.algorithm, "aes-256-gcm");
    assert.equal(envelope.version, 1);
    assert.equal((await readFile(filePath + ".key")).length, 32);

    const reopened = new MemoryStore({ filePath });
    assert.deepEqual(await reopened.get(saved.id), saved);
  });
});

test("MemoryStore refuses to generate a replacement key for encrypted data", async () => {
  await withStore(async (store, filePath) => {
    await store.remember({ kind: "fact", content: "cannot lose this", source: "test" });
    await unlink(filePath + ".key");
    const reopened = new MemoryStore({ filePath });
    await assert.rejects(reopened.list(), /encryption key is missing/);
    await assert.rejects(readFile(filePath + ".key"), { code: "ENOENT" });
  });
});

test("MemoryStore detects ciphertext tampering", async () => {
  await withStore(async (store, filePath) => {
    await store.remember({ kind: "fact", content: "integrity matters", source: "test" });
    const envelope = JSON.parse(await readFile(filePath, "utf8"));
    const bytes = Buffer.from(envelope.ciphertext, "base64");
    bytes[0] ^= 1;
    envelope.ciphertext = bytes.toString("base64");
    await writeFile(filePath, JSON.stringify(envelope) + "\n");
    const reopened = new MemoryStore({ filePath });
    await assert.rejects(reopened.list(), /authentication\/decryption failed/);
  });
});

test("MemoryStore migrates legacy plaintext logs to encrypted events", async () => {
  await withStore(async (_store, filePath) => {
    const timestamp = new Date().toISOString();
    const legacyRecord = {
      id: "legacy-memory", kind: "fact", content: "legacy private content",
      source: "test", confidence: 0.8, tags: [], createdAt: timestamp,
      updatedAt: timestamp, revision: 1
    };
    await writeFile(filePath, JSON.stringify({ operation: "put", record: legacyRecord }) + "\n");
    const migrated = new MemoryStore({ filePath });
    assert.equal((await migrated.get(legacyRecord.id)).content, legacyRecord.content);
    const raw = await readFile(filePath, "utf8");
    assert.equal(raw.includes("legacy private content"), false);
    assert.equal(JSON.parse(raw.trim()).format, "AURA-MEMORY");
    assert.equal((await new MemoryStore({ filePath }).get(legacyRecord.id)).content,
      legacyRecord.content);
  });
});

test("MemoryStore protects the generated key file on supported systems", async (t) => {
  if (process.platform === "win32") {
    t.skip("POSIX permission bits are not consistently enforced on Windows");
    return;
  }
  const { stat } = await import("node:fs/promises");
  await withStore(async (store, filePath) => {
    await store.remember({ kind: "fact", content: "key permissions", source: "test" });
    assert.equal((await stat(filePath + ".key")).mode & 0o777, 0o600);
  });
});


test("MemoryStore supports a separately located custom key file", async () => {
  const directory = await mkdtemp(join(tmpdir(), "aura-custom-key-"));
  const filePath = join(directory, "memory.jsonl");
  const keyFilePath = join(directory, "secrets", "aura-memory.key");
  try {
    const store = new MemoryStore({ filePath, keyFilePath });
    const saved = await store.remember({ kind: "fact", content: "custom key path", source: "test" });
    assert.equal((await readFile(keyFilePath)).length, 32);
    await assert.rejects(readFile(filePath + ".key"), { code: "ENOENT" });
    const reopened = new MemoryStore({ filePath, keyFilePath });
    assert.equal((await reopened.get(saved.id)).content, "custom key path");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});


test("MemoryStore creates a verified encrypted backup and restores with the matching key", async () => {
  const directory = await mkdtemp(join(tmpdir(), "aura-memory-backup-"));
  const filePath = join(directory, "memory.jsonl");
  const backupPath = join(directory, "backups", "memory.backup.json");
  const restoredPath = join(directory, "restored", "memory.jsonl");
  try {
    const store = new MemoryStore({ filePath });
    const saved = await store.remember({
      kind: "fact", content: "backup recovery payload", source: "test"
    });
    const backup = await store.createBackup(backupPath);
    assert.ok(backup.bytes > 0);
    const manifest = JSON.parse(await readFile(backupPath, "utf8"));
    assert.equal(manifest.format, "AURA-MEMORY-BACKUP");
    assert.equal(manifest.data.includes("backup recovery payload"), false);

    const restored = await MemoryStore.restoreBackup({
      backupPath, filePath: restoredPath, keyFilePath: filePath + ".key"
    });
    assert.equal(restored.sha256, backup.sha256);
    assert.equal((await new MemoryStore({
      filePath: restoredPath, keyFilePath: filePath + ".key"
    }).get(saved.id)).content, "backup recovery payload");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("MemoryStore rejects a backup whose contents fail checksum verification", async () => {
  const directory = await mkdtemp(join(tmpdir(), "aura-memory-backup-tamper-"));
  const filePath = join(directory, "memory.jsonl");
  const backupPath = join(directory, "memory.backup.json");
  const restoredPath = join(directory, "restored.jsonl");
  try {
    const store = new MemoryStore({ filePath });
    await store.remember({ kind: "fact", content: "integrity check", source: "test" });
    await store.createBackup(backupPath);
    const manifest = JSON.parse(await readFile(backupPath, "utf8"));
    manifest.data = Buffer.from("tampered").toString("base64");
    await writeFile(backupPath, JSON.stringify(manifest));
    await assert.rejects(MemoryStore.restoreBackup({
      backupPath, filePath: restoredPath, keyFilePath: filePath + ".key"
    }), /checksum verification failed/);
    await assert.rejects(readFile(restoredPath), { code: "ENOENT" });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});


test("MemoryStore rejects a backup with recomputed checksum but invalid AES-GCM ciphertext", async () => {
  const directory = await mkdtemp(join(tmpdir(), "aura-memory-backup-forged-"));
  const filePath = join(directory, "memory.jsonl");
  const backupPath = join(directory, "memory.backup.json");
  const restoredPath = join(directory, "restored.jsonl");
  try {
    const store = new MemoryStore({ filePath });
    await store.remember({ kind: "fact", content: "authenticated restore", source: "test" });
    await store.createBackup(backupPath);
    const manifest = JSON.parse(await readFile(backupPath, "utf8"));
    const encryptedLog = Buffer.from(manifest.data, "base64");
    const envelope = JSON.parse(encryptedLog.toString("utf8"));
    const ciphertext = Buffer.from(envelope.ciphertext, "base64");
    ciphertext[0] ^= 1;
    envelope.ciphertext = ciphertext.toString("base64");
    const forgedLog = Buffer.from(JSON.stringify(envelope) + String.fromCharCode(10), "utf8");
    manifest.data = forgedLog.toString("base64");
    manifest.sha256 = createHash("sha256").update(forgedLog).digest("hex");
    await writeFile(backupPath, JSON.stringify(manifest));
    await assert.rejects(MemoryStore.restoreBackup({
      backupPath, filePath: restoredPath, keyFilePath: filePath + ".key"
    }), /authentication.*decryption failed/);
    await assert.rejects(readFile(restoredPath), { code: "ENOENT" });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("MemoryStore rejects an oversized memory log before replaying it", async () => {
  const directory = await mkdtemp(join(tmpdir(), "aura-memory-log-large-"));
  const filePath = join(directory, "memory.jsonl");
  const backupPath = join(directory, "memory.backup.json");
  try {
    const handle = await open(filePath, "w");
    await handle.truncate(64 * 1024 * 1024 + 1);
    await handle.close();
    const store = new MemoryStore({ filePath });
    await assert.rejects(store.createBackup(backupPath), /exceeds the maximum supported backup size/);
    await assert.rejects(readFile(backupPath), { code: "ENOENT" });
    // The size guard runs before initialization and must not create a key.
    await assert.rejects(readFile(filePath + ".key"), { code: "ENOENT" });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("MemoryStore rejects oversized backup files before parsing", async () => {
  const directory = await mkdtemp(join(tmpdir(), "aura-memory-backup-large-"));
  const backupPath = join(directory, "oversized.backup.json");
  const restoredPath = join(directory, "restored.jsonl");
  try {
    const handle = await open(backupPath, "w");
    await handle.truncate(96 * 1024 * 1024 + 1);
    await handle.close();
    await assert.rejects(MemoryStore.restoreBackup({
      backupPath, filePath: restoredPath, keyFilePath: join(directory, "missing.key")
    }), /exceeds the maximum supported size/);
    await assert.rejects(readFile(restoredPath), { code: "ENOENT" });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("MemoryStore rejects key files that are not exactly 32 bytes", async () => {
  const directory = await mkdtemp(join(tmpdir(), "aura-memory-key-size-"));
  const filePath = join(directory, "memory.jsonl");
  const backupPath = join(directory, "memory.backup.json");
  const restoredPath = join(directory, "restored.jsonl");
  const keyPath = filePath + ".key";
  try {
    const store = new MemoryStore({ filePath });
    await store.remember({ kind: "fact", content: "key size validation", source: "test" });
    await store.createBackup(backupPath);

    await writeFile(keyPath, Buffer.alloc(33));
    await assert.rejects(new MemoryStore({ filePath }).list(),
      /Memory encryption key must be exactly 32 bytes/);
    await assert.rejects(MemoryStore.restoreBackup({
      backupPath, filePath: restoredPath, keyFilePath: keyPath
    }), /Memory encryption key must be exactly 32 bytes/);
    await assert.rejects(readFile(restoredPath), { code: "ENOENT" });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("MemoryStore restore refuses to overwrite an existing destination", async () => {
  const directory = await mkdtemp(join(tmpdir(), "aura-memory-backup-existing-"));
  const filePath = join(directory, "memory.jsonl");
  const backupPath = join(directory, "memory.backup.json");
  const restoredPath = join(directory, "existing.jsonl");
  try {
    const store = new MemoryStore({ filePath });
    await store.remember({ kind: "fact", content: "do not overwrite", source: "test" });
    await store.createBackup(backupPath);
    await writeFile(restoredPath, "existing data");
    await assert.rejects(MemoryStore.restoreBackup({
      backupPath, filePath: restoredPath, keyFilePath: filePath + ".key"
    }), { code: "EEXIST" });
    assert.equal(await readFile(restoredPath, "utf8"), "existing data");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
