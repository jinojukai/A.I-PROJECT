import test from "node:test";
import assert from "node:assert/strict";
import { EventBus } from "../src/core/event-bus.js";
import { ApprovalGate } from "../src/core/approval-gate.js";
import { CognitiveScheduler } from "../src/core/cognitive-scheduler.js";

test("EventBus notifies listeners and supports unsubscribe", async () => {
  const bus = new EventBus();
  const received = [];
  const unsubscribe = bus.on("message", (payload) => received.push(payload.text));

  const result = await bus.emit("message", { text: "hello" });
  assert.equal(result.listenerCount, 1);
  assert.deepEqual(received, ["hello"]);
  assert.equal(unsubscribe(), true);
  await bus.emit("message", { text: "ignored" });
  assert.deepEqual(received, ["hello"]);
});

test("EventBus isolates listener failures", async () => {
  const bus = new EventBus();
  bus.on("task", () => { throw new Error("expected"); });
  bus.on("task", () => "ok");
  const result = await bus.emit("task");
  assert.equal(result.results[0].status, "rejected");
  assert.equal(result.results[1].status, "fulfilled");
});

test("ApprovalGate allows low-risk actions and gates others", () => {
  const gate = new ApprovalGate();
  assert.equal(gate.evaluate({ risk: "low" }).allowed, true);
  assert.equal(gate.evaluate({ risk: "high" }).requiresApproval, true);
});

test("CognitiveScheduler handles registered events only", async () => {
  const scheduler = new CognitiveScheduler();
  scheduler.register("user.message", async (event) => event.text.toUpperCase());
  assert.deepEqual(await scheduler.process({ type: "unknown" }), {
    handled: false,
    reason: "No handler registered"
  });
  assert.deepEqual(await scheduler.process({ type: "user.message", text: "hello" }), {
    handled: true,
    output: "HELLO"
  });
});

test("CognitiveScheduler resets after handler failure", async () => {
  const scheduler = new CognitiveScheduler();
  scheduler.register("fail", () => { throw new Error("expected"); });
  await assert.rejects(scheduler.process({ type: "fail" }), /expected/);
});
