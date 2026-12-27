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

test("EventBus gives each listener an independent payload snapshot", async () => {
  const bus = new EventBus();
  const received = [];
  bus.on("mutable", (payload) => { payload.value = "changed"; });
  bus.on("mutable", (payload) => received.push(payload.value));
  const original = { value: "original" };

  await bus.emit("mutable", original);
  assert.equal(original.value, "original");
  assert.deepEqual(received, ["original"]);
});

test("EventBus isolates listener failures", async () => {
  const bus = new EventBus();
  bus.on("task", () => { throw new Error("expected"); });
  bus.on("task", () => "ok");
  const result = await bus.emit("task");
  assert.equal(result.results[0].status, "rejected");
  assert.equal(result.results[1].status, "fulfilled");
});

test("EventBus once runs exactly once for concurrent emits", async () => {
  const bus = new EventBus();
  let calls = 0;
  bus.once("tick", async () => {
    calls += 1;
    await Promise.resolve();
  });

  await Promise.all([bus.emit("tick"), bus.emit("tick"), bus.emit("tick")]);
  assert.equal(calls, 1);
});

test("EventBus validates once listeners", () => {
  const bus = new EventBus();
  assert.throws(() => bus.once("tick", null), /listener must be a function/);
});

test("ApprovalGate fails closed unless trusted policy explicitly allows an action", () => {
  const defaultGate = new ApprovalGate();
  assert.equal(defaultGate.evaluate({ risk: "low" }).allowed, false);
  assert.equal(defaultGate.evaluate({ risk: "low" }).requiresApproval, true);

  const trustedGate = new ApprovalGate({
    policy: (action) => action.type === "display-notification"
  });
  assert.equal(trustedGate.evaluate({ type: "display-notification", risk: "high" }).allowed, true);
  assert.equal(trustedGate.evaluate({ type: "delete-files", risk: "low" }).requiresApproval, true);
});

test("ApprovalGate fails closed for asynchronous policies", () => {
  const gate = new ApprovalGate({ policy: async () => true });
  const result = gate.evaluate({ type: "sensitive-action" });
  assert.equal(result.allowed, false);
  assert.equal(result.requiresApproval, true);
  assert.match(result.reason, /must be synchronous/);
});

test("ApprovalGate rejects invalid action values", () => {
  const gate = new ApprovalGate();
  assert.throws(() => gate.evaluate(null), /action must be an object/);
  assert.throws(() => gate.evaluate([]), /action must be an object/);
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

test("CognitiveScheduler queues concurrent events in submission order", async () => {
  const scheduler = new CognitiveScheduler();
  const order = [];
  scheduler.register("work", async (event) => {
    order.push(`start-${event.id}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
    order.push(`end-${event.id}`);
    return event.id;
  });

  const results = await Promise.all([
    scheduler.process({ type: "work", id: 1 }),
    scheduler.process({ type: "work", id: 2 }),
    scheduler.process({ type: "work", id: 3 })
  ]);

  assert.deepEqual(order, [
    "start-1", "end-1",
    "start-2", "end-2",
    "start-3", "end-3"
  ]);
  assert.deepEqual(results.map((result) => result.output), [1, 2, 3]);
});

test("CognitiveScheduler snapshots event type when queued", async () => {
  const scheduler = new CognitiveScheduler();
  let started;
  const startedPromise = new Promise((resolve) => { started = resolve; });
  let release;
  const blocker = new Promise((resolve) => { release = resolve; });

  scheduler.register("block", async () => {
    started();
    await blocker;
  });
  scheduler.register("original", () => "original-handler");
  scheduler.register("changed", () => "changed-handler");

  const first = scheduler.process({ type: "block" });
  await startedPromise;
  const queuedEvent = { type: "original" };
  const second = scheduler.process(queuedEvent);
  queuedEvent.type = "changed";
  release();

  await first;
  assert.deepEqual(await second, { handled: true, output: "original-handler" });
});

test("CognitiveScheduler enforces a bounded pending queue", async () => {
  const scheduler = new CognitiveScheduler({ maxPending: 1 });
  let release;
  let started;
  const startedPromise = new Promise((resolve) => { started = resolve; });
  const blocker = new Promise((resolve) => { release = resolve; });
  scheduler.register("block", async () => { started(); await blocker; });
  scheduler.register("queued", () => "queued");

  const first = scheduler.process({ type: "block" });
  await startedPromise;
  await assert.rejects(scheduler.process({ type: "queued" }), /queue is full/);
  release();
  await first;
  assert.equal(scheduler.pendingCount, 0);
});

test("CognitiveScheduler validates queue capacity", () => {
  assert.throws(() => new CognitiveScheduler({ maxPending: 0 }), /maxPending/);
  assert.throws(() => new CognitiveScheduler({ maxPending: 1.5 }), /maxPending/);
});

test("CognitiveScheduler rejects invalid event types", async () => {
  const scheduler = new CognitiveScheduler();
  await assert.rejects(scheduler.process({ type: "   " }), /event.type must be a non-empty string/);
  await assert.rejects(scheduler.process([]), /event.type must be a non-empty string/);
});

test("CognitiveScheduler continues processing after a handler failure", async () => {
  const scheduler = new CognitiveScheduler();
  scheduler.register("fail", () => { throw new Error("expected"); });
  scheduler.register("ok", () => "continued");

  await assert.rejects(scheduler.process({ type: "fail" }), /expected/);
  assert.deepEqual(await scheduler.process({ type: "ok" }), {
    handled: true,
    output: "continued"
  });
});


test("CognitiveScheduler stale disposer cannot remove a replacement handler", async () => {
  const scheduler = new CognitiveScheduler();
  const firstHandler = () => "first";
  const disposeFirst = scheduler.register("replaceable", firstHandler);
  assert.equal(disposeFirst(), true);

  const secondHandler = () => "second";
  const disposeSecond = scheduler.register("replaceable", secondHandler);
  assert.equal(disposeFirst(), false);
  assert.deepEqual(await scheduler.process({ type: "replaceable" }), {
    handled: true,
    output: "second"
  });
  assert.equal(disposeSecond(), true);
});

test("CognitiveScheduler stale disposer cannot remove same function re-registered", async () => {
  const scheduler = new CognitiveScheduler();
  const handler = () => "still registered";
  const disposeOld = scheduler.register("same-function", handler);
  disposeOld();
  const disposeNew = scheduler.register("same-function", handler);

  assert.equal(disposeOld(), false);
  assert.deepEqual(await scheduler.process({ type: "same-function" }), {
    handled: true,
    output: "still registered"
  });
  assert.equal(disposeNew(), true);
});


test("ApprovalGate fails closed when trusted policy throws", () => {
  const gate = new ApprovalGate({
    policy: () => { throw new Error("policy unavailable"); }
  });
  assert.deepEqual(gate.evaluate({ type: "sensitive-action" }), {
    allowed: false,
    requiresApproval: true,
    reason: "Approval policy evaluation failed; human approval is required"
  });
});


test("CognitiveScheduler close with rejectPending false drains queued events", async () => {
  const scheduler = new CognitiveScheduler();
  let release;
  let started;
  const startedPromise = new Promise((resolve) => { started = resolve; });
  const blocker = new Promise((resolve) => { release = resolve; });
  scheduler.register("block", async () => { started(); await blocker; return "first"; });
  scheduler.register("queued", () => "second");

  const first = scheduler.process({ type: "block" });
  await startedPromise;
  const second = scheduler.process({ type: "queued" });
  scheduler.close({ rejectPending: false });
  release();

  assert.deepEqual(await first, { handled: true, output: "first" });
  assert.deepEqual(await second, { handled: true, output: "second" });
  await assert.rejects(scheduler.process({ type: "queued" }), /scheduler is closed/);
});

test("CognitiveScheduler close with rejectPending true rejects queued events", async () => {
  const scheduler = new CognitiveScheduler();
  let release;
  let started;
  const startedPromise = new Promise((resolve) => { started = resolve; });
  const blocker = new Promise((resolve) => { release = resolve; });
  scheduler.register("block", async () => { started(); await blocker; });
  scheduler.register("queued", () => "must not run");

  const first = scheduler.process({ type: "block" });
  await startedPromise;
  const second = scheduler.process({ type: "queued" });
  scheduler.close();
  await assert.rejects(second, /scheduler closed before event processing/);
  release();
  await first;
});
