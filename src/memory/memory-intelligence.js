const MEMORY_KINDS = new Set(["fact", "episode", "preference", "feedback"]);
const FEEDBACK_SIGNALS = new Set(["helpful", "unhelpful", "outdated"]);

function validateLimit(limit) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new TypeError("limit must be an integer between 1 and 100");
  }
}

function tokenize(value) {
  return [...new Set(value.toLocaleLowerCase().match(/[\p{L}\p{N}_-]+/gu) ?? [])];
}

/**
 * Deterministic intelligence services built on top of MemoryStore.
 * Never extracts from raw conversations, silently approves candidates,
 * rewrites existing memories, or automatically forgets. The caller must
 * obtain approval through a trusted application workflow before passing
 * approved: true; this flag is not an authorization token or security boundary.
 */
export class MemoryIntelligence {
  #store;
  #minConfidence;
  #now;

  constructor({ store, minConfidence = 0.7, now = () => new Date() } = {}) {
    if (!store || typeof store.remember !== "function"
      || typeof store.get !== "function" || typeof store.search !== "function") {
      throw new TypeError("store must provide remember(), get(), and search()");
    }
    if (typeof minConfidence !== "number" || !Number.isFinite(minConfidence)
      || minConfidence < 0 || minConfidence > 1) {
      throw new TypeError("minConfidence must be a number between 0 and 1");
    }
    if (typeof now !== "function") throw new TypeError("now must be a function");
    this.#store = store;
    this.#minConfidence = minConfidence;
    this.#now = now;
  }

  async capture(candidate, { approved = false } = {}) {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
      throw new TypeError("candidate must be an object");
    }
    if (typeof approved !== "boolean") throw new TypeError("approved must be a boolean");
    const snapshot = structuredClone(candidate);
    if (!MEMORY_KINDS.has(snapshot.kind)) throw new TypeError("candidate kind is not supported");
    if (typeof snapshot.content !== "string" || !snapshot.content.trim()) {
      throw new TypeError("candidate content must be a non-empty string");
    }
    if (typeof snapshot.source !== "string" || !snapshot.source.trim()) {
      throw new TypeError("candidate source must be a non-empty string");
    }
    const confidence = snapshot.confidence ?? 0.7;
    if (typeof confidence !== "number" || !Number.isFinite(confidence)
      || confidence < 0 || confidence > 1) {
      throw new TypeError("candidate confidence must be a number between 0 and 1");
    }
    if (!approved) {
      return { status: "review_required", reason: "not_approved", candidate: snapshot };
    }
    if (confidence < this.#minConfidence) {
      return { status: "review_required", reason: "confidence_below_threshold", candidate: snapshot };
    }
    // Forward only the documented memory fields; caller metadata is not persisted.
    const memory = await this.#store.remember({
      kind: snapshot.kind,
      content: snapshot.content,
      source: snapshot.source,
      confidence,
      ...(snapshot.tags === undefined ? {} : { tags: snapshot.tags })
    });
    return { status: "stored", memory };
  }

  async recall(query, { kind, limit = 10 } = {}) {
    if (typeof query !== "string" || !query.trim()) {
      throw new TypeError("query must be a non-empty string");
    }
    validateLimit(limit);
    if (kind !== undefined && !MEMORY_KINDS.has(kind)) {
      throw new TypeError("kind is not a supported memory kind");
    }
    const terms = tokenize(query);
    if (terms.length === 0) return [];
    const candidates = await this.#store.search(query, {
      ...(kind === undefined ? {} : { kind }),
      limit: Math.min(limit * 3, 100)
    });
    const now = this.#now();
    const nowMs = now instanceof Date ? now.getTime() : NaN;
    if (!Number.isFinite(nowMs)) throw new TypeError("now() must return a valid Date");

    return candidates.map((memory) => {
      const haystackTerms = new Set([memory.content, memory.source, ...(memory.tags ?? [])]
        .join(" ").toLocaleLowerCase().match(/[\p{L}\p{N}_-]+/gu) ?? []);
      const matchedTerms = terms.filter((term) => haystackTerms.has(term));
      const coverage = matchedTerms.length / terms.length;
      const confidence = memory.confidence ?? 0.7;
      const updatedMs = Date.parse(memory.updatedAt);
      const ageDays = Number.isFinite(updatedMs)
        ? Math.max(0, (nowMs - updatedMs) / 86_400_000) : 3650;
      const freshness = 1 / (1 + ageDays / 30);
      const score = Number((coverage * 0.65 + confidence * 0.2 + freshness * 0.15).toFixed(6));
      return {
        memory, score,
        signals: {
          matchedTerms, coverage: Number(coverage.toFixed(4)),
          confidence, freshness: Number(freshness.toFixed(4))
        }
      };
    }).filter((result) => result.signals.matchedTerms.length > 0)
      .sort((a, b) => b.score - a.score
      || b.memory.updatedAt.localeCompare(a.memory.updatedAt)).slice(0, limit);
  }

  async recordFeedback({ memoryId, signal, note = "" } = {}) {
    if (typeof memoryId !== "string" || !memoryId.trim() || memoryId.length > 100) {
      throw new TypeError("memoryId must be a non-empty string of at most 100 characters");
    }
    if (!FEEDBACK_SIGNALS.has(signal)) {
      throw new TypeError("signal must be helpful, unhelpful, or outdated");
    }
    if (typeof note !== "string" || note.length > 1000) {
      throw new TypeError("note must be a string of at most 1000 characters");
    }
    const target = await this.#store.get(memoryId);
    if (!target) return { status: "not_found" };
    const content = "Memory " + memoryId + " marked " + signal
      + (note.trim() ? ": " + note.trim() : "");
    const feedback = await this.#store.remember({
      kind: "feedback", content, source: "memory-intelligence",
      confidence: 1, tags: ["memory-feedback", signal]
    });
    return { status: "recorded", feedback, targetId: memoryId };
  }
}

export { FEEDBACK_SIGNALS };
