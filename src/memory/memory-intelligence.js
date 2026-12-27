const KINDS = new Set(["fact", "episode", "preference", "feedback"]);
const SIGNALS = new Set(["helpful", "unhelpful", "outdated"]);
const tokenize = (value) => [...new Set(value.toLowerCase().match(/[\p{L}\p{N}_-]+/gu) ?? [])];

function validateLimit(limit) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new TypeError("limit must be an integer between 1 and 100");
  }
}

/**
 * Deterministic memory helpers. Candidate approval must come from trusted
 * application code; the approved flag is not an authorization boundary.
 */
export class MemoryIntelligence {
  #store;
  #threshold;
  #clock;

  constructor({ store, minConfidence = 0.7, now = () => new Date() } = {}) {
    if (!store || !["remember", "get", "search"].every((name) => typeof store[name] === "function")) {
      throw new TypeError("store must provide remember(), get(), and search()");
    }
    if (typeof minConfidence !== "number" || !Number.isFinite(minConfidence)
      || minConfidence < 0 || minConfidence > 1) throw new TypeError("minConfidence must be between 0 and 1");
    if (typeof now !== "function") throw new TypeError("now must be a function");
    this.#store = store;
    this.#threshold = minConfidence;
    this.#clock = now;
  }

  async capture(candidate, { approved = false } = {}) {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
      throw new TypeError("candidate must be an object");
    }
    if (typeof approved !== "boolean") throw new TypeError("approved must be a boolean");
    const item = structuredClone(candidate);
    if (!KINDS.has(item.kind)) throw new TypeError("candidate kind is not supported");
    if (typeof item.content !== "string" || !item.content.trim()) throw new TypeError("candidate content must be non-empty");
    if (typeof item.source !== "string" || !item.source.trim()) throw new TypeError("candidate source must be non-empty");
    const confidence = item.confidence ?? 0.7;
    if (typeof confidence !== "number" || !Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
      throw new TypeError("candidate confidence must be between 0 and 1");
    }
    if (!approved) return { status: "review_required", reason: "not_approved", candidate: item };
    if (confidence < this.#threshold) {
      return { status: "review_required", reason: "confidence_below_threshold", candidate: item };
    }
    const memory = await this.#store.remember({
      kind: item.kind, content: item.content, source: item.source, confidence,
      ...(item.tags === undefined ? {} : { tags: item.tags })
    });
    return { status: "stored", memory };
  }

  async recall(query, { kind, limit = 10 } = {}) {
    if (typeof query !== "string" || !query.trim()) throw new TypeError("query must be non-empty");
    validateLimit(limit);
    if (kind !== undefined && !KINDS.has(kind)) throw new TypeError("kind is not supported");
    const terms = tokenize(query);
    if (!terms.length) return [];
    const matches = await this.#store.search(query, {
      ...(kind === undefined ? {} : { kind }), limit: Math.min(100, limit * 3)
    });
    if (!Array.isArray(matches)) throw new TypeError("store.search() must return an array");
    for (const memory of matches) {
      if (!memory || typeof memory !== "object" || Array.isArray(memory)
        || typeof memory.content !== "string" || typeof memory.source !== "string"
        || !Array.isArray(memory.tags ?? [])
        || (memory.tags ?? []).some((tag) => typeof tag !== "string")
        || (memory.confidence !== undefined && (typeof memory.confidence !== "number"
          || !Number.isFinite(memory.confidence) || memory.confidence < 0 || memory.confidence > 1))) {
        throw new TypeError("store.search() returned an invalid memory record");
      }
    }
    const now = this.#clock();
    const nowMs = now instanceof Date ? now.getTime() : NaN;
    if (!Number.isFinite(nowMs)) throw new TypeError("now() must return a valid Date");

    return matches.map((memory) => {
      const words = new Set([memory.content, memory.source, ...(memory.tags ?? [])].join(" ").toLowerCase()
        .match(/[\p{L}\p{N}_-]+/gu) ?? []);
      const matchedTerms = terms.filter((term) => words.has(term));
      const coverage = matchedTerms.length / terms.length;
      const confidence = memory.confidence ?? 0.7;
      const updated = typeof memory.updatedAt === "string" ? Date.parse(memory.updatedAt) : NaN;
      const ageDays = Number.isFinite(updated) ? Math.max(0, (nowMs - updated) / 86_400_000) : 3650;
      const freshness = 1 / (1 + ageDays / 30);
      const score = Number((coverage * 0.65 + confidence * 0.2 + freshness * 0.15).toFixed(6));
      return { memory, score, signals: { matchedTerms, coverage, confidence, freshness } };
    }).filter((entry) => entry.signals.matchedTerms.length)
      .sort((a, b) => b.score - a.score
        || (Date.parse(b.memory.updatedAt) || 0) - (Date.parse(a.memory.updatedAt) || 0))
      .slice(0, limit);
  }

  async recordFeedback({ memoryId, signal, note = "" } = {}) {
    if (typeof memoryId !== "string" || !memoryId.trim() || memoryId.length > 100) {
      throw new TypeError("memoryId must be a non-empty string of at most 100 characters");
    }
    if (!SIGNALS.has(signal)) throw new TypeError("signal must be helpful, unhelpful, or outdated");
    if (typeof note !== "string" || note.length > 1000) throw new TypeError("note must be at most 1000 characters");
    if (typeof this.#store.rememberIfActive !== "function") {
      throw new TypeError("store must provide rememberIfActive() for atomic feedback recording");
    }
    const feedback = await this.#store.rememberIfActive(memoryId, {
      kind: "feedback",
      content: `Memory ${memoryId} marked ${signal}${note.trim() ? `: ${note.trim()}` : ""}`,
      source: "memory-intelligence", confidence: 1, tags: ["memory-feedback", signal]
    });
    if (!feedback) return { status: "not_found" };
    return { status: "recorded", feedback, targetId: memoryId };
  }
}

export { SIGNALS as FEEDBACK_SIGNALS };
