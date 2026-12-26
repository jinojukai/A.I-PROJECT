/**
 * ApprovalGate is a policy boundary, not an operating-system security sandbox.
 * The runtime must still enforce OS permissions and validate action arguments.
 */
export class ApprovalGate {
  #policy;

  constructor({ policy } = {}) {
    this.#policy = policy ?? ((action) => action?.risk === "low");
  }

  evaluate(action) {
    if (!action || typeof action !== "object") {
      throw new TypeError("action must be an object");
    }

    const allowed = Boolean(this.#policy(action));
    return Object.freeze({
      allowed,
      requiresApproval: !allowed,
      reason: allowed
        ? "Allowed by configured policy"
        : "Human approval is required before this action"
    });
  }
}
