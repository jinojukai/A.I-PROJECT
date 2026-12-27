import { app, BrowserWindow, ipcMain, screen } from "electron";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const execFileAsync = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const MINI = { width: 188, height: 58 };
const FULL = { width: 360, height: 148 };
const POINTER_PERMISSION_MS = 60_000;
const AGENT_PERMISSION_MS = 60_000;
const POINTER_MAX_STEP = 250;
const POINTER_MIN_INTERVAL_MS = 120;
let mainWindow;
let expanded = false;
let pointerPermissionExpiresAt = 0;
let agentPermissionExpiresAt = 0;
let agentPermissionTimer;
let pointerPermissionTimer;
let lastPointerMoveAt = 0;

function resizeWidget() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const { width, height } = expanded ? FULL : MINI;
  const { x, y } = mainWindow.getBounds();
  mainWindow.setBounds({ x, y, width, height }, true);
  mainWindow.webContents.send("aura:size-changed", expanded);
}

function assertTrustedSender(event) {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender.id !== mainWindow.webContents.id) {
    throw new Error("Nguồn yêu cầu không hợp lệ.");
  }
}

function pointerPermissionActive() {
  return Date.now() < pointerPermissionExpiresAt;
}

function agentPermissionActive() {
  return Date.now() < agentPermissionExpiresAt;
}

function sendPointerPermissionState() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("aura:pointer-permission-changed", pointerPermissionActive());
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    ...MINI, x: 16, y: 16, title: "AURA", frame: false,
    resizable: false, maximizable: false, minimizable: false,
    fullscreenable: false, skipTaskbar: true, alwaysOnTop: true,
    show: false, backgroundColor: "#101522",
    webPreferences: {
      preload: path.join(here, "preload.cjs"),
      contextIsolation: true, nodeIntegration: false, sandbox: true
    }
  });
  mainWindow.setAlwaysOnTop(true, "floating");
  mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  mainWindow.loadFile(path.join(here, "index.html"));
  mainWindow.once("ready-to-show", () => mainWindow?.show());
  mainWindow.on("closed", () => {
    mainWindow = undefined;
    pointerPermissionExpiresAt = 0;
    agentPermissionExpiresAt = 0;
    clearTimeout(agentPermissionTimer);
    agentPermissionTimer = undefined;
    clearTimeout(pointerPermissionTimer);
    pointerPermissionTimer = undefined;
  });
}

ipcMain.handle("aura:toggle-size", () => {
  expanded = !expanded;
  resizeWidget();
  return expanded;
});
ipcMain.handle("aura:quit", () => app.quit());

ipcMain.handle("aura:agent-permission", (event, enabled) => {
  assertTrustedSender(event);
  if (typeof enabled !== "boolean") throw new Error("Trạng thái quyền Agent không hợp lệ.");
  clearTimeout(agentPermissionTimer);
  agentPermissionTimer = undefined;
  agentPermissionExpiresAt = enabled ? Date.now() + AGENT_PERMISSION_MS : 0;
  if (enabled) {
    agentPermissionTimer = setTimeout(() => {
      agentPermissionExpiresAt = 0;
      agentPermissionTimer = undefined;
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("aura:agent-permission-changed", false);
    }, AGENT_PERMISSION_MS);
  }
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("aura:agent-permission-changed", agentPermissionActive());
  return { granted: agentPermissionActive(), expiresInMs: agentPermissionActive() ? AGENT_PERMISSION_MS : 0 };
});

ipcMain.handle("aura:agent-permission", (event, enabled) => {
  assertTrustedSender(event);
  if (typeof enabled !== "boolean") throw new Error("Trạng thái quyền Agent không hợp lệ.");
  clearTimeout(agentPermissionTimer);
  agentPermissionTimer = undefined;
  agentPermissionExpiresAt = enabled ? Date.now() + AGENT_PERMISSION_MS : 0;
  if (enabled) {
    agentPermissionTimer = setTimeout(() => {
      agentPermissionExpiresAt = 0;
      agentPermissionTimer = undefined;
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("aura:agent-permission-changed", false);
    }, AGENT_PERMISSION_MS);
  }
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("aura:agent-permission-changed", agentPermissionActive());
  return { granted: agentPermissionActive(), expiresInMs: agentPermissionActive() ? AGENT_PERMISSION_MS : 0 };
});

ipcMain.handle("aura:pointer-permission", (event, enabled) => {
  assertTrustedSender(event);
  if (typeof enabled !== "boolean") throw new Error("Trạng thái quyền không hợp lệ.");

  clearTimeout(pointerPermissionTimer);
  pointerPermissionTimer = undefined;
  if (enabled) {
    pointerPermissionExpiresAt = Date.now() + POINTER_PERMISSION_MS;
    pointerPermissionTimer = setTimeout(() => {
      pointerPermissionExpiresAt = 0;
      pointerPermissionTimer = undefined;
      sendPointerPermissionState();
    }, POINTER_PERMISSION_MS);
  } else {
    pointerPermissionExpiresAt = 0;
  }
  sendPointerPermissionState();
  return { granted: pointerPermissionActive(), expiresInMs: pointerPermissionActive() ? POINTER_PERMISSION_MS : 0 };
});

async function movePointer(event, target, fromAgent = false) {
  assertTrustedSender(event);
  if (fromAgent && !agentPermissionActive()) throw new Error("AI Agent chưa được cấp quyền.");
  if (!pointerPermissionActive()) throw new Error("Chưa được cấp quyền điều khiển con trỏ.");
  if (process.platform !== "win32") throw new Error("Điều khiển con trỏ hiện chỉ hỗ trợ Windows.");
  const x = target?.x;
  const y = target?.y;
  if (!Number.isInteger(x) || !Number.isInteger(y)) throw new Error("Tọa độ phải là số nguyên.");

  const display = screen.getPrimaryDisplay();
  const { x: left, y: top, width, height } = display.bounds;
  if (x < left || y < top || x >= left + width || y >= top + height) {
    throw new Error("Tọa độ nằm ngoài màn hình chính.");
  }

  const now = Date.now();
  if (now - lastPointerMoveAt < POINTER_MIN_INTERVAL_MS) {
    throw new Error("Lệnh di chuyển quá nhanh. Hãy thử lại sau.");
  }
  const current = screen.getCursorScreenPoint();
  if (Math.abs(x - current.x) > POINTER_MAX_STEP || Math.abs(y - current.y) > POINTER_MAX_STEP) {
    throw new Error("Mỗi lệnh chỉ được di chuyển tối đa 250 pixel.");
  }

  // Coordinates are validated integers; no user-provided text enters this PowerShell script.
  const script = [
    "Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class AuraCursor { [DllImport(\"user32.dll\")] public static extern bool SetCursorPos(int X, int Y); }'",
    `[AuraCursor]::SetCursorPos(${x}, ${y}) | Out-Null`
  ].join("; ");
  lastPointerMoveAt = now;
  await execFileAsync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
    windowsHide: true,
    timeout: 3000,
    maxBuffer: 1024 * 1024
  });
  return { moved: true, x, y };
}

ipcMain.handle("aura:move-pointer", (event, target) => movePointer(event, target));
ipcMain.handle("aura:agent-move-pointer", (event, target) => {
  if (!pointerPermissionActive()) throw new Error("Chưa cấp quyền điều khiển chuột.");
  return movePointer(event, target, true);
});

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      createWindow();
      return;
    }
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });
  app.whenReady().then(createWindow);
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
