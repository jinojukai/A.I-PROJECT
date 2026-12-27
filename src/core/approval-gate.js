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
      const decision = this.#policy(structuredClone(action));
      if (decision && typeof decision.then === "function") {
        // Consume a possible rejection: asynchronous policies are not supported
        // by this synchronous gate and must never accidentally authorize work.
        Promise.resolve(decision).catch(() => {});
        reason = "Approval policy must be synchronous; human approval is required";
      } else {
        allowed = decision === true;
        if (allowed) reason = "Allowed by trusted application policy";
      }
    } catch {
      reason = "Approval policy evaluation failed; human approval is required";
    }
    return Object.freeze({ allowed, requiresApproval: !allowed, reason });
  }
}
