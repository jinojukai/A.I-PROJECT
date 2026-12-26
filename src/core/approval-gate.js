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

    const allowed = this.#policy(action) === true;
    return Object.freeze({
      allowed,
      requiresApproval: !allowed,
      reason: allowed
        ? "Allowed by trusted application policy"
        : "Human approval is required before this action"
    });
  }
}
