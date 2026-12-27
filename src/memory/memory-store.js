import { chmod, link, mkdir, open, rename, stat, unlink } from "node:fs/promises";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import windowsAclModule from "../../desktop/windows-acl.cjs";

const { secureWindowsFile } = windowsAclModule;

const MEMORY_KINDS = new Set(["fact", "episode", "preference", "feedback"]);
const MAX_CONTENT_LENGTH = 10_000;
const MAX_BACKUP_DATA_BYTES = 64 * 1024 * 1024;
const MAX_MEMORY_LOG_BYTES = 64 * 1024 * 1024;
const MAX_BACKUP_FILE_BYTES = 96 * 1024 * 1024;
const MAX_TAGS = 32;
const LOCK_TIMEOUT_MS = 10_000;
const LOCK_RETRY_MS = 25;
const ENCRYPTION_FORMAT = "AURA-MEMORY";
const ENCRYPTION_VERSION = 1;
const ENCRYPTION_ALGORITHM = "aes-256-gcm";
const ENCRYPTION_AAD = Buffer.from("AURA-MEMORY:1", "utf8");


async function readBoundedMemoryLog(filePath) {
  let handle;
  try {
    handle = await open(filePath, "r");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }

  try {
    const info = await handle.stat();
    if (info.size > MAX_MEMORY_LOG_BYTES) {
      throw new RangeError("Memory log exceeds the maximum supported size");
    }
    // Read from one open handle and allow one extra byte to detect growth
    // after fstat without ever allocating based on an untrusted larger size.
    const buffer = Buffer.alloc(Math.min(info.size, MAX_MEMORY_LOG_BYTES) + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    if (offset > MAX_MEMORY_LOG_BYTES) {
      throw new RangeError("Memory log exceeds the maximum supported size");
    }
    const finalInfo = await handle.stat();
    if (finalInfo.size > MAX_MEMORY_LOG_BYTES) {
      throw new RangeError("Memory log exceeds the maximum supported size");
    }
    if (finalInfo.size !== offset) {
      throw new Error("Memory log changed while it was being read; retry the operation");
    }
    return buffer.subarray(0, offset);
  } finally {
    await handle.close();
  }
}

function nonEmptyString(value, field, maxLength = 500) {
  if (typeof value !== "string" || !value.trim() || value.length > maxLength) {
    throw new TypeError(`${field} must be a non-empty string of at most ${maxLength} characters`);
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
    throw new TypeError(`kind must be one of: ${[...MEMORY_KINDS].join(", ")}`);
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
    throw new TypeError(`tags must be an array of at most ${MAX_TAGS} non-empty strings (64 characters max)`);
  }
}

function copy(record) {
  return structuredClone(record);
}

async function readMemoryKey(keyPath) {
  const handle = await open(keyPath, "r");
  try {
    const initialInfo = await handle.stat();
    if (initialInfo.size !== 32) {
      throw new Error("Memory encryption key must be exactly 32 bytes");
    }

    const key = Buffer.alloc(32);
    let offset = 0;
    while (offset < key.length) {
      const { bytesRead } = await handle.read(key, offset, key.length - offset, offset);
      if (bytesRead === 0) {
        throw new Error("Memory encryption key could not be read completely");
      }
      offset += bytesRead;
    }

    // Recheck the opened file so a concurrent size change is not accepted.
    const finalInfo = await handle.stat();
    if (finalInfo.size !== 32) {
      throw new Error("Memory encryption key must be exactly 32 bytes");
    }
    return key;
  } finally {
    await handle.close();
  }
}

/**
 * Append-only local JSONL store with an exclusive lock file.
 *
 * Reads and mutations refresh the in-memory view while holding the same
 * cross-process lock. Each JSONL event is authenticated and encrypted with
 * AES-256-GCM. The 32-byte key is stored separately with restrictive file
 * permissions. Existing locks are never stolen automatically; tombstones do
 * not physically erase old ciphertext from the append-only log.
 */
export class MemoryStore {
  #filePath;
  #lockPath;
  #keyPath;
  #key;
  #records = new Map();
  #history = new Map();
  #forgotten = new Set();
  #loadPromise;
  #writeQueue = Promise.resolve();

  constructor({ filePath = "data/memory/aura-memory.jsonl", keyFilePath } = {}) {
    if (typeof filePath !== "string" || !filePath.trim()) {
      throw new TypeError("filePath must be a non-empty string");
    }
    this.#filePath = resolve(filePath);
    this.#lockPath = `${this.#filePath}.lock`;
    if (keyFilePath !== undefined && (typeof keyFilePath !== "string" || !keyFilePath.trim())) {
      throw new TypeError("keyFilePath must be a non-empty string when provided");
    }
    this.#keyPath = resolve(keyFilePath ?? `${this.#filePath}.key`);
    if (this.#keyPath === this.#filePath || this.#keyPath === this.#lockPath) {
      throw new TypeError("keyFilePath must be different from the memory and lock file paths");
    }
  }

  /**
   * Create an integrity-checked backup of the encrypted log.
   * The matching .key file is deliberately never included; back it up
   * separately through a trusted secret-storage process.
   */
  async createBackup(backupPath) {
    nonEmptyString(backupPath, "backupPath", 4096);
    const destination = resolve(backupPath);
    if ([this.#filePath, this.#keyPath, this.#lockPath].includes(destination)) {
      throw new TypeError("backupPath must be different from memory, key, and lock paths");
    }

    return this.#withFileLock(async () => {
      // Check before #reload(): replay currently reads the complete log into memory.
      let initialInfo;
      try {
        initialInfo = await stat(this.#filePath);
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
      if (initialInfo && initialInfo.size > MAX_BACKUP_DATA_BYTES) {
        throw new RangeError("Memory log exceeds the maximum supported backup size");
      }
      await this.#ensureKey();
      await this.#reload();

      // Re-check after replay and use a bounded read so a growing file cannot
      // cause an unbounded allocation while the cooperative store lock is held.
      let data = Buffer.alloc(0);
      let sourceHandle;
      try {
        sourceHandle = await open(this.#filePath, "r");
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
      if (sourceHandle) {
        try {
          const sourceInfo = await sourceHandle.stat();
          if (sourceInfo.size > MAX_BACKUP_DATA_BYTES) {
            throw new RangeError("Memory log exceeds the maximum supported backup size");
          }
          const bounded = Buffer.alloc(Math.min(sourceInfo.size, MAX_BACKUP_DATA_BYTES) + 1);
          let offset = 0;
          while (offset < bounded.length) {
            const { bytesRead } = await sourceHandle.read(
              bounded, offset, bounded.length - offset, offset
            );
            if (bytesRead === 0) break;
            offset += bytesRead;
          }
          if (offset > MAX_BACKUP_DATA_BYTES) {
            throw new RangeError("Memory log exceeds the maximum supported backup size");
          }
          const finalInfo = await sourceHandle.stat();
          if (finalInfo.size !== offset) {
            throw new Error("Memory log changed while the backup was being read; retry the operation");
          }
          data = bounded.subarray(0, offset);
        } finally {
          await sourceHandle.close();
        }
      }
      const payload = {
        format: "AURA-MEMORY-BACKUP",
        version: 1,
        createdAt: new Date().toISOString(),
        sha256: createHash("sha256").update(data).digest("hex"),
        data: data.toString("base64")
      };
      await mkdir(dirname(destination), { recursive: true });
      const temporaryPath = destination + "." + randomUUID() + ".tmp";
      let handle;
      try {
        handle = await open(temporaryPath, "wx", 0o600);
        await handle.writeFile(JSON.stringify(payload) + "\n", "utf8");
        await handle.sync();
        await handle.close();
        handle = undefined;
        await rename(temporaryPath, destination);
        if (process.platform !== "win32") await chmod(destination, 0o600);
      } catch (error) {
        await handle?.close().catch(() => {});
        await unlink(temporaryPath).catch(() => {});
        throw error;
      }
      return { backupPath: destination, bytes: data.length, sha256: payload.sha256 };
    });
  }

  /**
   * Restore into a new memory path only. The original matching key must
   * already be available at keyFilePath; backups never contain key material.
   */
  static async restoreBackup({ backupPath, filePath, keyFilePath } = {}) {
    nonEmptyString(backupPath, "backupPath", 4096);
    nonEmptyString(filePath, "filePath", 4096);
    const source = resolve(backupPath);
    const destination = resolve(filePath);
    const keyPath = resolve(keyFilePath ?? destination + ".key");
    if (source === destination || source === keyPath || destination === keyPath
      || destination + ".lock" === keyPath || source === destination + ".lock") {
      throw new TypeError("Backup, memory, and key paths must be different");
    }

    // Read through one open handle: fstat and a bounded read avoid an
    // unbounded readFile allocation if the source changes after a path stat.
    const backupHandle = await open(source, "r");
    let backupBytes;
    try {
      const backupInfo = await backupHandle.stat();
      if (backupInfo.size > MAX_BACKUP_FILE_BYTES) {
        throw new RangeError("AURA memory backup file exceeds the maximum supported size");
      }
      const bounded = Buffer.alloc(Math.min(backupInfo.size, MAX_BACKUP_FILE_BYTES) + 1);
      let offset = 0;
      while (offset < bounded.length) {
        const { bytesRead } = await backupHandle.read(
          bounded, offset, bounded.length - offset, offset
        );
        if (bytesRead === 0) break;
        offset += bytesRead;
      }
      if (offset > MAX_BACKUP_FILE_BYTES) {
        throw new RangeError("AURA memory backup file exceeds the maximum supported size");
      }
      const finalInfo = await backupHandle.stat();
      if (finalInfo.size !== offset) {
        throw new Error("AURA memory backup changed while it was being read; retry the operation");
      }
      backupBytes = bounded.subarray(0, offset);
    } finally {
      await backupHandle.close();
    }
    const backup = JSON.parse(backupBytes.toString("utf8"));
    if (!backup || backup.format !== "AURA-MEMORY-BACKUP" || backup.version !== 1
      || typeof backup.data !== "string" || typeof backup.sha256 !== "string"
      || !isCanonicalTimestamp(backup.createdAt)) {
      throw new Error("Unsupported or malformed AURA memory backup");
    }
    const maxEncodedLength = Math.ceil(MAX_BACKUP_DATA_BYTES / 3) * 4;
    if (backup.data.length > maxEncodedLength) {
      throw new RangeError("AURA memory backup payload exceeds the maximum supported size");
    }
    const data = Buffer.from(backup.data, "base64");
    if (data.length > MAX_BACKUP_DATA_BYTES
      || data.toString("base64") !== backup.data
      || createHash("sha256").update(data).digest("hex") !== backup.sha256) {
      throw new Error("AURA memory backup checksum verification failed");
    }
    let key;
    try {
      key = await readMemoryKey(keyPath);
    } catch (error) {
      if (error.code === "ENOENT") {
        throw new Error("The matching 32-byte memory key is required");
      }
      throw error;
    }

    await mkdir(dirname(destination), { recursive: true });
    const temporaryPath = destination + "." + randomUUID() + ".restore.tmp";
    let handle;
    let published = false;
    try {
      handle = await open(temporaryPath, "wx", 0o600);
      await handle.writeFile(data);
      await handle.sync();
      await handle.close();
      handle = undefined;

      // Validate the complete encrypted log before making the destination visible.
      const verifier = new MemoryStore({ filePath: temporaryPath, keyFilePath: keyPath });
      await verifier.list({ limit: 1 });

      // link() atomically creates the destination without replacing an existing file.
      // The staging file is in the same directory, so both paths share a filesystem.
      await link(temporaryPath, destination);
      published = true;
      // Windows does not perform this directory fsync, so do not report it as synced.
      let directorySynced = false;
      if (process.platform !== "win32") {
        const directoryHandle = await open(dirname(destination), "r");
        try {
          await directoryHandle.sync();
          directorySynced = true;
        } finally {
          await directoryHandle.close();
        }
      }
      // Once link() succeeds the restore is committed. Staging cleanup is
      // best-effort; it must not turn a successful publication into a failure.
      await unlink(temporaryPath).catch(() => {});
      return {
        filePath: destination, bytes: data.length, sha256: backup.sha256,
        directorySynced
      };
    } catch (error) {
      await handle?.close().catch(() => {});
      await unlink(temporaryPath).catch(() => {});
      if (published) {
        // The destination is already visible. Report the committed restore and
        // expose the durability uncertainty instead of falsely reporting failure.
        return {
          filePath: destination, bytes: data.length, sha256: backup.sha256,
          directorySynced: false, durabilityWarning: error.message
        };
      }
      throw error;
    }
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

  /**
   * Append a new record only while its referenced memory is still active.
   * The existence check and append share the same cross-process lock.
   */
  async rememberIfActive(id, input) {
    await this.#load();
    nonEmptyString(id, "id", 100);
    const candidate = copy(input);
    validateRecord(candidate);
    return this.#serialize(async () => {
      if (!this.#records.has(id)) return null;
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
      if (!allowed.has(key)) throw new TypeError(`Cannot revise field: ${key}`);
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

  /**
   * Restore a historical revision as the active memory. The old revision is
   * never edited or removed; restoration appends a new revision to the audit log.
   */
  async restoreRevision(id, revision) {
    await this.#load();
    nonEmptyString(id, "id", 100);
    if (!Number.isInteger(revision) || revision < 1) {
      throw new TypeError("revision must be a positive integer");
    }
    return this.#serialize(async () => {
      const revisions = this.#history.get(id) ?? [];
      const source = revisions.find((item) => item.revision === revision);
      if (!source) return null;
      const current = this.#records.get(id);
      const nextRevision = Math.max(0, ...revisions.map((item) => item.revision)) + 1;
      const now = new Date(Math.max(Date.now(), Date.parse(current?.updatedAt ?? revisions[revisions.length - 1].updatedAt))).toISOString();
      const restored = {
        ...source,
        createdAt: current?.createdAt ?? source.createdAt,
        updatedAt: now,
        revision: nextRevision
      };
      validateRecord(restored);
      await this.#append({ operation: "restore", record: restored, sourceRevision: revision });
      return copy(restored);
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

  /**
   * Return chronological revisions, including memories hidden by a forget
   * tombstone. A tombstone affects active recall only; it never erases history.
   */
  async history(id, { limit = 100 } = {}) {
    await this.#load();
    nonEmptyString(id, "id", 100);
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
      throw new TypeError("limit must be an integer between 1 and 1000");
    }
    return this.#withFileLock(async () => {
      await this.#reload();
      return (this.#history.get(id) ?? []).slice(-limit).map(copy);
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
    const terms = [...new Set(query.toLowerCase().match(/[\p{L}\p{N}_-]+/gu) ?? [])];
    if (terms.length === 0) return [];

    return this.#withFileLock(async () => {
      await this.#reload();
      return [...this.#records.values()]
        .filter((record) => !kind || record.kind === kind)
        .map((record) => {
          const haystackTerms = new Set([record.content, record.source, ...record.tags]
            .join(" ").toLowerCase().match(/[\p{L}\p{N}_-]+/gu) ?? []);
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
      const loading = this.#withFileLock(async () => {
        await this.#ensureKey();
        await this.#reload();
      });
      this.#loadPromise = loading.catch((error) => {
        // A failed initialization must not poison this instance forever.
        // Clear only this attempt so a later call can retry after recovery.
        this.#loadPromise = undefined;
        throw error;
      });
    }
    return this.#loadPromise;
  }

  async #reload() {
    this.#records.clear();
    this.#history.clear();
    this.#forgotten.clear();

    let contents = await readBoundedMemoryLog(this.#filePath);
    if (contents === null) return;

    // A complete final JSON value can safely receive its missing delimiter.
    // An invalid fragment is ambiguous: it may be a torn write or tampering.
    // Fail closed and preserve every byte; never silently discard history.
    if (contents.length > 0 && contents[contents.length - 1] !== 0x0a) {
      const lastNewline = contents.lastIndexOf(0x0a);
      const tail = contents.subarray(lastNewline + 1).toString("utf8");
      try {
        JSON.parse(tail);
      } catch {
        throw new Error(`Memory log is corrupt at line ${lastNewline < 0 ? 1 : contents.subarray(0, lastNewline).toString("utf8").split("\n").length + 1}: incomplete final event; file was preserved for manual recovery`);
      }
      if (contents.length >= MAX_MEMORY_LOG_BYTES) {
        throw new RangeError("Memory log would exceed the maximum supported size during recovery");
      }
      const handle = await open(this.#filePath, "r+");
      try {
        await handle.write("\n", contents.length);
        await handle.sync();
      } finally {
        await handle.close();
      }
      contents = Buffer.concat([contents, Buffer.from("\n")]);
    }

    const lines = contents.toString("utf8").split("\n");
    const events = [];
    let format = null;
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index].trim();
      if (!line) continue;
      let stored;
      try {
        stored = JSON.parse(line);
      } catch {
        throw new Error(`Memory log is corrupt at line ${index + 1}`);
      }

      const encrypted = stored?.format === ENCRYPTION_FORMAT;
      const currentFormat = encrypted ? "encrypted" : "legacy";
      if (format && format !== currentFormat) {
        throw new Error(`Memory log mixes encrypted and plaintext events at line ${index + 1}`);
      }
      format = currentFormat;

      const event = encrypted ? this.#decryptEvent(stored, index + 1) : stored;
      this.#apply(event, index + 1);
      events.push(event);
    }

    // One-time in-place migration: preserve event history, but replace every
    // plaintext JSONL event with an authenticated ciphertext envelope.
    if (format === "legacy" && events.length > 0) {
      await this.#rewriteEncrypted(events);
    }
  }

  async #ensureKey() {
    if (this.#key) return;
    await mkdir(dirname(this.#keyPath), { recursive: true });

    try {
      await stat(this.#keyPath);
      await secureWindowsFile(this.#keyPath);
      const existing = await readMemoryKey(this.#keyPath);
      this.#key = existing;
      if (process.platform !== "win32") await chmod(this.#keyPath, 0o600);
      return;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }

    // Never silently create a replacement key for an already encrypted store.
    try {
      const contents = await readBoundedMemoryLog(this.#filePath);
      const firstLine = contents?.toString("utf8").split("\n").find((line) => line.trim());
      if (firstLine) {
        let firstEvent;
        try {
          firstEvent = JSON.parse(firstLine);
        } catch {
          firstEvent = null;
        }
        if (firstEvent?.format === ENCRYPTION_FORMAT) {
          throw new Error("Memory encryption key is missing; restore the original .key file from a secure backup");
        }
      }
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }

    const generated = randomBytes(32);
    let handle;
    try {
      handle = await open(this.#keyPath, "wx", 0o600);
      await handle.writeFile(generated);
      await handle.sync();
      await handle.close();
      handle = undefined;
      await secureWindowsFile(this.#keyPath);
      this.#key = generated;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      await secureWindowsFile(this.#keyPath);
      const existing = await readMemoryKey(this.#keyPath);
      this.#key = existing;
    } finally {
      await handle?.close();
    }
    if (process.platform !== "win32") await chmod(this.#keyPath, 0o600);
  }

  #encryptEvent(event) {
    const iv = randomBytes(12);
    const cipher = createCipheriv(ENCRYPTION_ALGORITHM, this.#key, iv);
    cipher.setAAD(ENCRYPTION_AAD);
    const ciphertext = Buffer.concat([
      cipher.update(JSON.stringify(event), "utf8"),
      cipher.final()
    ]);
    return {
      format: ENCRYPTION_FORMAT,
      version: ENCRYPTION_VERSION,
      algorithm: ENCRYPTION_ALGORITHM,
      iv: iv.toString("base64"),
      tag: cipher.getAuthTag().toString("base64"),
      ciphertext: ciphertext.toString("base64")
    };
  }

  #decryptEvent(envelope, lineNumber) {
    try {
      if (envelope.version !== ENCRYPTION_VERSION
        || envelope.algorithm !== ENCRYPTION_ALGORITHM
        || typeof envelope.iv !== "string"
        || typeof envelope.tag !== "string"
        || typeof envelope.ciphertext !== "string") {
        throw new Error("unsupported or malformed encrypted event");
      }
      const iv = Buffer.from(envelope.iv, "base64");
      const tag = Buffer.from(envelope.tag, "base64");
      const ciphertext = Buffer.from(envelope.ciphertext, "base64");
      if (iv.length !== 12 || tag.length !== 16 || ciphertext.length === 0) {
        throw new Error("invalid encrypted event lengths");
      }
      const decipher = createDecipheriv(ENCRYPTION_ALGORITHM, this.#key, iv);
      decipher.setAAD(ENCRYPTION_AAD);
      decipher.setAuthTag(tag);
      const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      return JSON.parse(plaintext.toString("utf8"));
    } catch {
      throw new Error(`Memory log authentication/decryption failed at line ${lineNumber}; check the key and file integrity`);
    }
  }

  async #rewriteEncrypted(events) {
    const temporaryPath = `${this.#filePath}.${randomUUID()}.tmp`;
    let handle;
    try {
      handle = await open(temporaryPath, "wx", 0o600);
      let totalBytes = 0;
      for (const event of events) {
        const line = Buffer.from(JSON.stringify(this.#encryptEvent(event)) + "\n", "utf8");
        totalBytes += line.length;
        if (totalBytes > MAX_MEMORY_LOG_BYTES) {
          throw new RangeError("Encrypted memory log would exceed the maximum supported size during migration");
        }
        await handle.write(line);
      }
      await handle.sync();
      await handle.close();
      handle = undefined;
      await rename(temporaryPath, this.#filePath);
      if (process.platform !== "win32") await chmod(this.#filePath, 0o600);
    } catch (error) {
      await handle?.close().catch(() => {});
      await unlink(temporaryPath).catch(() => {});
      throw error;
    }
  }

  async #withFileLock(task) {
    await mkdir(dirname(this.#filePath), { recursive: true });
    const startedAt = Date.now();
    let lockHandle;

    while (true) {
      try {
        lockHandle = await open(this.#lockPath, "wx", 0o600);
        await lockHandle.writeFile(JSON.stringify({
          pid: process.pid,
          owner: randomUUID(),
          createdAt: new Date().toISOString()
        }));
        await lockHandle.sync();
        break;
      } catch (error) {
        if (lockHandle) {
          await lockHandle.close().catch(() => {});
          lockHandle = undefined;
          await unlink(this.#lockPath).catch(() => {});
        } else if (error.code !== "EEXIST") {
          throw error;
        }

        if (error.code !== "EEXIST") throw error;
        if (Date.now() - startedAt >= LOCK_TIMEOUT_MS) {
          throw new Error("Timed out waiting for the memory file lock; no write was attempted");
        }
        await new Promise((resolveDelay) => setTimeout(resolveDelay, LOCK_RETRY_MS));
      }
    }

    try {
      return await task();
    } finally {
      await lockHandle.close();
      await unlink(this.#lockPath);
    }
  }

  #apply(event, lineNumber) {
    if (!event || typeof event !== "object" || Array.isArray(event)) {
      throw new Error(`Invalid memory event at line ${lineNumber}`);
    }
    if (event.operation === "put" || event.operation === "restore") {
      try {
        validateRecord(event.record);
        const id = nonEmptyString(event.record.id, "id", 100);
        if (!Number.isInteger(event.record.revision) || event.record.revision < 1
          || !isCanonicalTimestamp(event.record.createdAt)
          || !isCanonicalTimestamp(event.record.updatedAt)
          || Date.parse(event.record.updatedAt) < Date.parse(event.record.createdAt)) {
          throw new TypeError("invalid record metadata or non-canonical timestamp");
        }
        const previous = this.#records.get(id);
        const revisions = this.#history.get(id) ?? [];
        if (event.operation === "put") {
          if (this.#forgotten.has(id)) {
            throw new TypeError("a forgotten memory ID cannot be recreated");
          }
          const expectedRevision = previous ? previous.revision + 1 : 1;
          if (event.record.revision !== expectedRevision) {
            throw new TypeError(`revision must be ${expectedRevision}`);
          }
          if (previous && event.record.createdAt !== previous.createdAt) {
            throw new TypeError("createdAt cannot change between revisions");
          }
          if (previous && Date.parse(event.record.updatedAt) < Date.parse(previous.updatedAt)) {
            throw new TypeError("updatedAt cannot move backwards between revisions");
          }
        } else {
          if (!Number.isInteger(event.sourceRevision) || event.sourceRevision < 1
            || !revisions.some((item) => item.revision === event.sourceRevision)) {
            throw new TypeError("restore event must reference an existing historical revision");
          }
          const expectedRevision = Math.max(0, ...revisions.map((item) => item.revision)) + 1;
          if (event.record.revision !== expectedRevision) {
            throw new TypeError(`restored revision must be ${expectedRevision}`);
          }
          if (event.record.createdAt !== revisions[0].createdAt) {
            throw new TypeError("createdAt cannot change when restoring a revision");
          }
          const lastRevision = revisions[revisions.length - 1];
          if (Date.parse(event.record.updatedAt) < Date.parse(lastRevision.updatedAt)) {
            throw new TypeError("updatedAt cannot move backwards when restoring a revision");
          }
        }
      } catch (error) {
        throw new Error(`Invalid memory record at line ${lineNumber}: ${error.message}`);
      }
      this.#records.set(event.record.id, copy(event.record));
      const revisions = this.#history.get(event.record.id) ?? [];
      revisions.push(copy(event.record));
      this.#history.set(event.record.id, revisions);
      if (event.operation === "restore") this.#forgotten.delete(event.record.id);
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
        throw new Error(`Invalid forget event at line ${lineNumber}: ${error.message}`);
      }
      this.#records.delete(event.id);
      this.#forgotten.add(event.id);
      return;
    }
    throw new Error(`Unknown memory operation at line ${lineNumber}`);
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
    try {
      await chmod(this.#filePath, 0o600);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }

    // Validate and stage the in-memory transition before touching the log.
    // If persistence fails, restore the prior in-memory state.
    const id = event.operation === "forget" ? event.id : event.record?.id;
    const previousRecord = this.#records.get(id);
    const previousHistory = this.#history.get(id);
    const historySnapshot = previousHistory?.map(copy);
    const wasForgotten = this.#forgotten.has(id);
    this.#apply(event, "new");

    let handle;
    let originalSize = 0;
    let originalSizeKnown = false;
    try {
      handle = await open(this.#filePath, "a", 0o600);
      const current = await handle.stat();
      originalSize = current.size;
      originalSizeKnown = true;
      const encoded = Buffer.from(JSON.stringify(this.#encryptEvent(event)) + "\n", "utf8");
      if (current.size + encoded.length > MAX_MEMORY_LOG_BYTES) {
        throw new RangeError("Memory log would exceed the maximum supported size");
      }
      await handle.writeFile(encoded);
      await handle.sync();
    } catch (error) {
      if (handle && originalSizeKnown) {
        try {
          await handle.truncate(originalSize);
          await handle.sync();
        } catch (rollbackError) {
          error.rollbackError = rollbackError;
        }
      }
      if (id !== undefined) {
        if (previousRecord) this.#records.set(id, previousRecord);
        else this.#records.delete(id);
        if (historySnapshot) this.#history.set(id, historySnapshot);
        else this.#history.delete(id);
        if (wasForgotten) this.#forgotten.add(id);
        else this.#forgotten.delete(id);
      }
      throw error;
    } finally {
      await handle?.close();
    }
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
