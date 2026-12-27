import test from "node:test";
import assert from "node:assert/strict";
import permissionStateModule from "../desktop/permission-state.cjs";

const { createPermissionState } = permissionStateModule;

function createFakeClock() {
  let timestamp = 1_000;
  let nextId = 0;
  const timers = new Map();
  return {
    now: () => timestamp,
    schedule(callback, delay) {
      const id = ++nextId;
      timers.set(id, { callback, at: timestamp + delay });
      return id;
    },
    cancel(id) {
      timers.delete(id);
    },
    advance(ms) {
      timestamp += ms;
      for (const [id, timer] of [...timers]) {
        if (timer.at <= timestamp) {
          timers.delete(id);
          timer.callback();
        }
      }
    }
  };
}

test("desktop permissions are independent and expire automatically", () => {
  const clock = createFakeClock();
  const changes = [];
  const permissions = createPermissionState({
    now: clock.now,
    schedule: clock.schedule,
    cancel: clock.cancel,
    onChange: (kind, granted) => changes.push([kind, granted])
  });

  permissions.set("pointer", true, 100);
  permissions.set("agent", true, 200);
  assert.equal(permissions.isActive("pointer"), true);
  assert.equal(permissions.isActive("agent"), true);

  clock.advance(100);
  assert.equal(permissions.isActive("pointer"), false);
  assert.equal(permissions.isActive("agent"), true);
  assert.deepEqual(permissions.snapshot(), {
    pointerPermission: false,
    agentPermission: true,
    pointerExpiresInMs: 0,
    agentExpiresInMs: 100
  });

  clock.advance(100);
  assert.equal(permissions.isActive("agent"), false);
  assert.deepEqual(changes, [
    ["pointer", true], ["agent", true],
    ["pointer", false], ["agent", false]
  ]);
});

test("revoking a permission cancels its expiry timer", () => {
  const clock = createFakeClock();
  const changes = [];
  const permissions = createPermissionState({
    now: clock.now,
    schedule: clock.schedule,
    cancel: clock.cancel,
    onChange: (kind, granted) => changes.push([kind, granted])
  });

  permissions.set("agent", true, 100);
  permissions.set("agent", false);
  clock.advance(200);

  assert.equal(permissions.isActive("agent"), false);
  assert.deepEqual(changes, [["agent", true], ["agent", false]]);
});

test("clearing desktop permissions revokes both grants", () => {
  const clock = createFakeClock();
  const permissions = createPermissionState({
    now: clock.now,
    schedule: clock.schedule,
    cancel: clock.cancel
  });

  permissions.set("pointer", true, 100);
  permissions.set("agent", true, 100);
  permissions.clear();

  assert.deepEqual(permissions.snapshot(), {
    pointerPermission: false,
    agentPermission: false,
    pointerExpiresInMs: 0,
    agentExpiresInMs: 0
  });
});

test("desktop permission state rejects invalid updates", () => {
  const permissions = createPermissionState();
  assert.throws(() => permissions.set("unknown", true), /Invalid permission update/);
  assert.throws(() => permissions.set("pointer", "yes"), /Invalid permission update/);
});
