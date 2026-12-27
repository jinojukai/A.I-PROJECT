const DURATIONS = Object.freeze({ pointer: 60_000, agent: 60_000 });

function createPermissionState({
  onChange = () => {},
  now = Date.now,
  schedule = setTimeout,
  cancel = clearTimeout
} = {}) {
  const permissions = {
    pointer: { expiresAt: 0, timer: undefined },
    agent: { expiresAt: 0, timer: undefined }
  };

  function active(kind) {
    return Object.hasOwn(permissions, kind) && now() < permissions[kind].expiresAt;
  }

  function set(kind, enabled, duration = DURATIONS[kind]) {
    if (!Object.hasOwn(permissions, kind) || typeof enabled !== "boolean") {
      throw new TypeError("Invalid permission update");
    }
    const permission = permissions[kind];
    if (permission.timer !== undefined) cancel(permission.timer);
    permission.timer = undefined;
    permission.expiresAt = enabled ? now() + duration : 0;
    if (enabled) {
      permission.timer = schedule(() => {
        permission.expiresAt = 0;
        permission.timer = undefined;
        onChange(kind, false);
      }, duration);
    }
    onChange(kind, active(kind));
    return active(kind);
  }

  function snapshot() {
    const timestamp = now();
    return {
      pointerPermission: timestamp < permissions.pointer.expiresAt,
      agentPermission: timestamp < permissions.agent.expiresAt,
      pointerExpiresInMs: Math.max(0, permissions.pointer.expiresAt - timestamp),
      agentExpiresInMs: Math.max(0, permissions.agent.expiresAt - timestamp)
    };
  }

  function clear() {
    for (const permission of Object.values(permissions)) {
      if (permission.timer !== undefined) cancel(permission.timer);
      permission.timer = undefined;
      permission.expiresAt = 0;
    }
  }

  return { isActive: active, set, snapshot, clear };
}

module.exports = { createPermissionState };
