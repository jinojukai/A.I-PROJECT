/**
 * ApprovalGate is an application policy boundary, not an operating-system
 * security sandbox. Its policy must be supplied by trusted application code;
 * never infer trust from a risk label supplied by an untrusted action request.
 */
export class ApprovalGate {
  #policy;

  constructor({ policy } = {}) {
    // Fail closed: without a trusted classifier, every action requires review.
    this.#policy = typeof policy === "function" ? policy : () => false;
  }

  evaluate(action) {
    if (!action || typeof action !== "object" || Array.isArray(action)) {
      throw new TypeError("action must be an object");
    }

    let allowed = false;
    let reason = "Human approval is required before this action";
    try {
      allowed = this.#policy(action) === true;
      if (allowed) reason = "Allowed by trusted application policy";
    } catch {
      // A policy failure must never turn into permission to perform an action.
      reason = "Approval policy evaluation failed; human approval is required";
    }
    return Object.freeze({
      allowed,
      requiresApproval: !allowed,
      reason
    });
  }
}
