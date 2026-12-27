/**
 * Application policy check only; not an operating-system sandbox.
 */
export class ApprovalGate {
  #policy;

  constructor({ policy } = {}) {
    if (policy !== undefined && typeof policy !== "function") throw new TypeError("policy must be a function");
    this.#policy = policy ?? (() => false);
  }

  evaluate(action) {
    if (!action || typeof action !== "object" || Array.isArray(action)) {
      throw new TypeError("action must be an object");
    }
    let allowed = false;
    let reason = "Human approval is required before this action";
    try {
      allowed = this.#policy(structuredClone(action)) === true;
      if (allowed) reason = "Allowed by trusted application policy";
    } catch {
      reason = "Approval policy evaluation failed; human approval is required";
    }
    return Object.freeze({ allowed, requiresApproval: !allowed, reason });
  }
}
