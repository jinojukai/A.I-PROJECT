/**
 * Application-level policy check only. This is not an OS sandbox and does
 * not replace explicit user approval or operating-system permissions.
 */
export class ApprovalGate {
  #policy;

  constructor({ policy } = {}) {
    if (policy !== undefined && typeof policy !== "function") {
      throw new TypeError("policy must be a function");
    }
    this.#policy = policy ?? (() => false);
  }

  evaluate(action) {
    if (!action || typeof action !== "object" || Array.isArray(action)) {
      throw new TypeError("action must be an object");
    }

    let allowed = false;
    let reason = "Approval is required";
    try {
      allowed = this.#policy(structuredClone(action)) === true;
      if (allowed) reason = "Allowed by trusted application policy";
    } catch {
      reason = "Policy evaluation failed; approval is required";
    }

    return Object.freeze({ allowed, requiresApproval: !allowed, reason });
  }
}
