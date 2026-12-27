import test from "node:test";
import assert from "node:assert/strict";
import pointerModule from "../desktop/pointer-coordinates.cjs";
import aclModule from "../desktop/windows-acl.cjs";

test("pointer coordinates convert Windows DPI from DIP to physical pixels", () => {
  const screen = { dipToScreenPoint: ({ x, y }) => ({ x: x * 1.5, y: y * 1.5 }) };
  assert.deepEqual(pointerModule.validateDipTarget(
    { x: 100, y: 80 }, { left: 0, top: 0, width: 1920, height: 1080 }, screen
  ), { x: 150, y: 120 });
});

test("pointer coordinates reject points outside the primary display", () => {
  const screen = { dipToScreenPoint: (point) => point };
  assert.throws(() => pointerModule.validateDipTarget(
    { x: 1920, y: 20 }, { left: 0, top: 0, width: 1920, height: 1080 }, screen
  ), /ngoài vùng hiển thị/);
});

test("pointer coordinates reject invalid conversion implementations", () => {
  assert.throws(() => pointerModule.validateDipTarget(
    { x: 10, y: 10 }, { left: 0, top: 0, width: 100, height: 100 }, {}
  ), /DPI/);
});

test("full-desktop target validation accepts any connected display and rejects gaps", () => {
  const displays = [{ x: 0, y: 0, width: 1920, height: 1080 }, { x: 1920, y: 0, width: 1280, height: 1024 }];
  const screen = { dipToScreenPoint: (point) => point };
  assert.deepEqual(pointerModule.validateDipTarget({ x: 2500, y: 900 }, displays, screen), { x: 2500, y: 900 });
  assert.throws(() => pointerModule.validateDipTarget({ x: 2500, y: 1100 }, displays, screen), /ngoài vùng hiển thị/);
});

test("long pointer paths are split into diagonal-safe steps", () => {
  const points = pointerModule.planPhysicalPath({ x: 0, y: 0 }, { x: 1920, y: 1080 }, 250);
  assert.ok(points.length > 1);
  let previous = { x: 0, y: 0 };
  for (const point of points) {
    assert.ok(Math.hypot(point.x - previous.x, point.y - previous.y) <= 250);
    previous = point;
  }
  assert.deepEqual(points.at(-1), { x: 1920, y: 1080 });
});

test("rounded physical paths never exceed the maximum step", () => {
  const cases = [
    [{ x: 0, y: 0 }, { x: 5536, y: 3862 }],
    [{ x: -1920, y: 1080 }, { x: 3840, y: -2160 }],
    [{ x: 0, y: 0 }, { x: 1_000_003, y: 700_009 }]
  ];
  for (const [start, target] of cases) {
    const points = pointerModule.planPhysicalPath(start, target, 250);
    let previous = start;
    for (const point of points) {
      assert.ok(Math.hypot(point.x - previous.x, point.y - previous.y) <= 250);
      previous = point;
    }
    assert.deepEqual(points.at(-1), target);
  }
});

test("Windows key ACL grants only the current account and SYSTEM", async () => {
  const calls = [];
  const run = async (command, args, options) => {
    calls.push({ command, args, options });
    if (command === "whoami.exe") return { stdout: "DESKTOP\\User\\r\\n" };
    return { stdout: "" };
  };
  const result = await aclModule.secureWindowsFile("C:\\AURA\\memory.key", {
    platform: "win32", run
  });
  assert.equal(result, true);
  assert.deepEqual(calls.map((call) => call.command), [
    "whoami.exe", "icacls.exe", "icacls.exe", "icacls.exe"
  ]);
  assert.deepEqual(calls[3].args, [
    "C:\\AURA\\memory.key", "/grant:r", "DESKTOP\\User:(F)", "*S-1-5-18:(F)"
  ]);
});

test("Windows key ACL fails closed if account identity cannot be determined", async () => {
  await assert.rejects(aclModule.secureWindowsFile("C:\\AURA\\memory.key", {
    platform: "win32",
    run: async () => ({ stdout: "\\r\\n" })
  }), /determine the current Windows account/);
});

test("pointer movement limit uses Euclidean distance, including diagonal movement", () => {
  assert.throws(() => pointerModule.validatePhysicalStep(
    { x: 200, y: 200 }, { x: 0, y: 0 }, 250
  ), /250 pixel vật lý/);
  assert.doesNotThrow(() => pointerModule.validatePhysicalStep(
    { x: 150, y: 150 }, { x: 0, y: 0 }, 250
  ));
  assert.doesNotThrow(() => pointerModule.validatePhysicalStep(
    { x: 250, y: 0 }, { x: 0, y: 0 }, 250
  ));
  assert.throws(() => pointerModule.validatePhysicalStep(
    { x: 251, y: 0 }, { x: 0, y: 0 }, 250
  ), /250 pixel vật lý/);
});
