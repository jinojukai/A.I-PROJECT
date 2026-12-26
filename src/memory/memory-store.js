import { appendFile, chmod, mkdir, open, readFile, unlink } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";

const MEMORY_KINDS = new Set(["fact", "episode", "preference", "feedback"]);
const MAX_CONTENT_LENGTH = 10_000;
const MAX_TAGS = 32;
const LOCK_TIMEOUT_MS = 10_000;
const LOCK_RETRY_MS = 25;

function nonEmptyString(value, field, maxLength = 500) {
  if (typeof value !== "string" || !value.trim() || value.length > maxLength) {
    throw new TypeError(\`\${field} must be a non-empty string of at most \${maxLength} characters\`);
  }
  return value.trim();
}

function isCanonicalTimestamp(value) {
  if (typeof value !== "string") return false;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString() === value;
}

function validateRecord(record) {
  if (!record || typeof record !== "object" || Array.isArray(record)) {
    throw new TypeError("memory must be an object");
  }
  if (!MEMORY_KINDS.has(record.kind)) {
    throw new TypeError(\`kind must be one of: \${[...MEMORY_KINDS].join(", ")}\`);
  }
  nonEmptyString(record.content, "content", MAX_CONTENT_LENGTH);
  nonEmptyString(record.source, "source", 200);
  if (record.confidence !== undefined
    && (typeof record.confidence !== "number" || !Number.isFinite(record.confidence)
      || record.confidence < 0 || record.confidence > 1)) {
    throw new TypeError("confidence must be a number between 0 and 1");
  }
  if (record.tags !== undefined
    && (!Array.isArray(record.tags) || record.tags.length > MAX_TAGS
      || record.tags.some((tag) => typeof tag !== "string" || !tag.trim() || tag.length > 64))) {
    throw new TypeError(\`tags must be an array of at most \${MAX_TAGS} non-empty strings (64 characters max)\`);
  }
}

function copy(record) {
  return structuredClone(record);
}

/**
 * Append-only local JSONL store with an exclusive lock file.
 *
 * Reads and mutations refresh the in-memory view while holding the same
 * cross-process lock. A dead owner's lock is reclaimed after checking its PID.
 * Malformed/live lock files fail closed after a bounded wait. The log is plain
 * text, not encrypted; tombstones do not physically erase prior log entries.
 */
export class MemoryStore {
  #filePath;
  #lockPath;
  #records = new Map();
  #forgotten = new Set();
  #loadPromise;
  #writeQueue = Promise.resolve();

  constructor({ filePath = "data/memory/aura-memory.jsonl" } = {}) {
    if (typeof filePath !== "string" || !filePath.trim()) {
      throw new TypeError("filePath must be a non-empty string");
    }
    this.#filePath = resolve(filePath);
    this.#lockPath = \`\${this.#filePath}.lock\`;
  }

  async remember(input) {
    await this.#load();
    const candidate = copy(input);
    validateRecord(candidate);
    return this.#serialize(async () => {
      const now = new Date().toISOString();
      const record = {
        id: randomUUID(),
        kind: candidate.kind,
        content: candidate.content.trim(),
        source: candidate.source.trim(),
        confidence: candidate.confidence ?? 0.7,
        tags: [...new Set((candidate.tags ?? []).map((tag) => tag.trim()))],
        createdAt: now,
        updatedAt: now,
        revision: 1
      };
      await this.#append({ operation: "put", record });
      return copy(record);
    });
  }

  async revise(id, patch) {
    await this.#load();
    nonEmptyString(id, "id", 100);
    if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
      throw new TypeError("patch must be an object");
    }

    const candidatePatch = copy(patch);
    const allowed = new Set(["kind", "content", "source", "confidence", "tags"]);
    for (const key of Object.keys(candidatePatch)) {
      if (!allowed.has(key)) throw new TypeError(\`Cannot revise field: \${key}\`);
    }

    return this.#serialize(async () => {
      const current = this.#records.get(id);
      if (!current) return null;

      const next = {
        ...current,
        ...candidatePatch,
        content: candidatePatch.content === undefined ? current.content
          : typeof candidatePatch.content === "string" ? candidatePatch.content.trim() : candidatePatch.content,
        source: candidatePatch.source === undefined ? current.source
          : typeof candidatePatch.source === "string" ? candidatePatch.source.trim() : candidatePatch.source,
        tags: candidatePatch.tags === undefined ? [...current.tags]
          : Array.isArray(candidatePatch.tags) ? [...new Set(candidatePatch.tags.map((tag) => typeof tag === "string" ? tag.trim() : tag))]
            : candidatePatch.tags,
        updatedAt: new Date(Math.max(Date.now(), Date.parse(current.updatedAt))).toISOString(),
        revision: current.revision + 1
      };
      validateRecord(next);
      await this.#append({ operation: "put", record: next });
      return copy(next);
    });
  }

  async forget(id) {
    await this.#load();
    nonEmptyString(id, "id", 100);
    return this.#serialize(async () => {
      if (!this.#records.has(id)) return false;
      await this.#append({ operation: "forget", id, at: new Date().toISOString() });
      return true;
    });
  }

  async get(id) {
    await this.#load();
    return this.#withFileLock(async () => {
      await this.#reload();
      const record = this.#records.get(id);
      return record ? copy(record) : null;
    });
  }

  async list({ kind, limit = 100 } = {}) {
    await this.#load();
    this.#validateFilter(kind, limit);
    return this.#withFileLock(async () => {
      await this.#reload();
      return [...this.#records.values()]
        .filter((record) => !kind || record.kind === kind)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, limit)
        .map(copy);
    });
  }

  async search(query, { kind, limit = 20 } = {}) {
    await this.#load();
    nonEmptyString(query, "query", 500);
    this.#validateFilter(kind, limit);
    const terms = [...new Set(query.toLocaleLowerCase().match(/[\p{L}\p{N}_-]+/gu) ?? [])];
    if (terms.length === 0) return [];

    return this.#withFileLock(async () => {
      await this.#reload();
      return [...this.#records.values()]
        .filter((record) => !kind || record.kind === kind)
        .map((record) => {
          const haystackTerms = new Set([record.content, record.source, ...record.tags]
            .join(" ").toLocaleLowerCase().match(/[\p{L}\p{N}_-]+/gu) ?? []);
          const score = terms.reduce((total, term) => total + (haystackTerms.has(term) ? 1 : 0), 0);
          return { record, score };
        })
        .filter((item) => item.score > 0)
        .sort((a, b) => b.score - a.score
          || b.record.updatedAt.localeCompare(a.record.updatedAt))
        .slice(0, limit)
        .map(({ record }) => copy(record));
    });
  }

  async #load() {
    if (!this.#loadPromise) {
      this.#loadPromise = this.#withFileLock(() => this.#reload());
    }
    return this.#loadPromise;
  }

  async #reload() {
    this.#records.clear();
    this.#forgotten.clear();

    let contents;
    try {
      contents = await readFile(this.#filePath);
    } catch (error) {
      if (error.code === "ENOENT") return;
      throw error;
    }

    // A crash can leave only the final JSONL line incomplete. Repair that
    // final fragment; corruption before the final newline remains a hard error.
    if (contents.length > 0 && contents[contents.length - 1] !== 0x0a) {
      const lastNewline = contents.lastIndexOf(0x0a);
      const tail = contents.subarray(lastNewline + 1).toString("utf8");
      let completeTail = false;
      try {
        JSON.parse(tail);
        completeTail = true;
      } catch {
        completeTail = false;
      }
      const handle = await open(this.#filePath, "r+");
      try {
        if (completeTail) {
          await handle.write("\n", contents.length);
        } else {
          await handle.truncate(lastNewline + 1);
        }
        await handle.sync();
      } finally {
        await handle.close();
      }
      if (!completeTail) contents = contents.subarray(0, lastNewline + 1);
      else contents = Buffer.concat([contents, Buffer.from("\n")]);
    }

    const lines = contents.toString("utf8").split("\n");
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index].trim();
      if (!line) continue;
      let event;
      try {
        event = JSON.parse(line);
      } catch {
        throw new Error(\`Memory log is corrupt at line \${index + 1}\`);
      }
      this.#apply(event, index + 1);
    }
  }

  async #withFileLock(task) {
    await mkdir(dirname(this.#filePath), { recursive: true });
    const startedAt = Date.now();

    while (true) {
      let handle;
      try {
        handle = await open(this.#lockPath, "wx", 0o600);
        await handle.writeFile(JSON.stringify({
          pid: process.pid,
          owner: randomUUID(),
          createdAt: new Date().toISOString()
        }));
        await handle.sync();
        break;
      } catch (error) {
        if (handle) {
          await handle.close().catch(() => {});
          await unlink(this.#lockPath).catch(() => {});
        } else if (error.code !== "EEXIST") {
          throw error;
        }

        if (error.code !== "EEXIST") throw error;
        await this.#reclaimDeadLock();
        if (Date.now() - startedAt >= LOCK_TIMEOUT_MS) {
          throw new Error("Timed out waiting for the memory file lock; no write was attempted");
        }
        await new Promise((resolveDelay) => setTimeout(resolveDelay, LOCK_RETRY_MS));
      }
    }

    try {
      return await task();
    } finally {
      await handle.close();
      await unlink(this.#lockPath);
    }
  }

  async #reclaimDeadLock() {
    let lock;
    try {
      lock = JSON.parse(await readFile(this.#lockPath, "utf8"));
    } catch (error) {
      if (error.code === "ENOENT") return;
      // A partially written or malformed lock is ambiguous; never steal it.
      return;
    }
    if (!Number.isSafeInteger(lock.pid) || lock.pid < 1) return;

    try {
      process.kill(lock.pid, 0);
    } catch (error) {
      if (error.code === "ESRCH") await unlink(this.#lockPath).catch(() => {});
    }
  }

  #apply(event, lineNumber) {
    if (!event || typeof event !== "object" || Array.isArray(event)) {
      throw new Error(\`Invalid memory event at line \${lineNumber}\`);
    }
    if (event.operation === "put") {
      try {
        validateRecord(event.record);
        nonEmptyString(event.record.id, "id", 100);
        if (!Number.isInteger(event.record.revision) || event.record.revision < 1
          || !isCanonicalTimestamp(event.record.createdAt)
          || !isCanonicalTimestamp(event.record.updatedAt)
          || Date.parse(event.record.updatedAt) < Date.parse(event.record.createdAt)) {
          throw new TypeError("invalid record metadata or non-canonical timestamp");
        }
        if (this.#forgotten.has(event.record.id)) {
          throw new TypeError("a forgotten memory ID cannot be recreated");
        }
        const previous = this.#records.get(event.record.id);
        const expectedRevision = previous ? previous.revision + 1 : 1;
        if (event.record.revision !== expectedRevision) {
          throw new TypeError(\`revision must be \${expectedRevision}\`);
        }
        if (previous && event.record.createdAt !== previous.createdAt) {
          throw new TypeError("createdAt cannot change between revisions");
        }
        if (previous && Date.parse(event.record.updatedAt) < Date.parse(previous.updatedAt)) {
          throw new TypeError("updatedAt cannot move backwards between revisions");
        }
      } catch (error) {
        throw new Error(\`Invalid memory record at line \${lineNumber}: \${error.message}\`);
      }
      this.#records.set(event.record.id, copy(event.record));
      return;
    }
    if (event.operation === "forget") {
      try {
        nonEmptyString(event.id, "id", 100);
        if (!isCanonicalTimestamp(event.at)) {
          throw new TypeError("invalid forget timestamp");
        }
        if (!this.#records.has(event.id)) {
          throw new TypeError("forget event references an unknown or already forgotten ID");
        }
      } catch (error) {
        throw new Error(\`Invalid forget event at line \${lineNumber}: \${error.message}\`);
      }
      this.#records.delete(event.id);
      this.#forgotten.add(event.id);
      return;
    }
    throw new Error(\`Unknown memory operation at line \${lineNumber}\`);
  }

  #serialize(task) {
    const operation = this.#writeQueue.then(() => this.#withFileLock(async () => {
      await this.#reload();
      return task();
    }));
    this.#writeQueue = operation.catch(() => {});
    return operation;
  }

  async #append(event) {
    await mkdir(dirname(this.#filePath), { recursive: true });
    await appendFile(this.#filePath, \`\${JSON.stringify(event)}\n\`, {
      encoding: "utf8", mode: 0o600
    });
    try {
      await chmod(this.#filePath, 0o600);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    this.#apply(event, "new");
  }

  #validateFilter(kind, limit) {
    if (kind !== undefined && !MEMORY_KINDS.has(kind)) {
      throw new TypeError("kind is not a supported memory kind");
    }
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
      throw new TypeError("limit must be an integer between 1 and 1000");
    }
  }
}

export { MEMORY_KINDS };
