import { app, BrowserWindow, ipcMain, screen, session } from "electron";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";
import permissionStateModule from "./permission-state.cjs";
import pointerCoordinatesModule from "./pointer-coordinates.cjs";
import voiceSynthesisModule from "./voice-synthesis.cjs";

const { createPermissionState } = permissionStateModule;
const { validateDipTarget, planPhysicalPath } = pointerCoordinatesModule;
const { getAzureSpeechConfig, buildAzureSsml, buildVoxCPMText, validateSpeechText } = voiceSynthesisModule;
const execFileAsync = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const indexUrl = pathToFileURL(path.join(here, "index.html")).href;
const MINI = { width: 188, height: 58 };
const FULL = { width: 380, height: 370 };
const POINTER_MAX_STEP = 250;
const POINTER_MIN_INTERVAL_MS = 120;
let mainWindow;
let expanded = false;
let microphoneConsent = false;
let lastPointerMoveAt = 0;
let pointerMovementQueue = Promise.resolve();

const permissions = createPermissionState({
  onChange(kind, granted) {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send(`aura:${kind}-permission-changed`, granted);
    }
  }
});

function resizeWidget() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const { width, height } = expanded ? FULL : MINI;
  const { x, y } = mainWindow.getBounds();
  mainWindow.setBounds({ x, y, width, height }, true);
  mainWindow.webContents.send("aura:size-changed", expanded);
}

function assertTrustedSender(event) {
  const senderFrame = event.senderFrame;
  const mainFrame = event.sender.mainFrame;
  if (!mainWindow || mainWindow.isDestroyed()
    || event.sender.id !== mainWindow.webContents.id
    || !senderFrame || !mainFrame
    || senderFrame.processId !== mainFrame.processId
    || senderFrame.routingId !== mainFrame.routingId
    || senderFrame.url !== indexUrl
    || mainFrame.url !== indexUrl) {
    throw new Error("Nguồn yêu cầu không hợp lệ.");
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
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.webContents.on("will-navigate", (event, navigationUrl) => {
    if (navigationUrl !== indexUrl) event.preventDefault();
  });
  mainWindow.loadFile(path.join(here, "index.html"));
  mainWindow.once("ready-to-show", () => mainWindow?.show());
  mainWindow.on("closed", () => {
    mainWindow = undefined;
    expanded = false;
    microphoneConsent = false;
    permissions.clear();
  });
}

ipcMain.handle("aura:get-state", (event) => {
  assertTrustedSender(event);
  return { expanded, microphoneConsent, ...permissions.snapshot() };
});

ipcMain.handle("aura:toggle-size", (event) => {
  assertTrustedSender(event);
  expanded = !expanded;
  resizeWidget();
  return expanded;
});

ipcMain.handle("aura:quit", (event) => {
  assertTrustedSender(event);
  microphoneConsent = false;
  app.quit();
});

ipcMain.handle("aura:microphone-consent", (event, enabled) => {
  assertTrustedSender(event);
  if (typeof enabled !== "boolean") throw new Error("Trạng thái micro không hợp lệ.");
  microphoneConsent = enabled;
  return microphoneConsent;
});

ipcMain.handle("aura:agent-permission", (event, enabled) => {
  assertTrustedSender(event);
  if (typeof enabled !== "boolean") throw new Error("Trạng thái quyền Agent không hợp lệ.");
  permissions.set("agent", enabled);
  return permissions.snapshot();
});

ipcMain.handle("aura:pointer-permission", (event, enabled) => {
  assertTrustedSender(event);
  if (typeof enabled !== "boolean") throw new Error("Trạng thái quyền không hợp lệ.");
  permissions.set("pointer", enabled);
  return permissions.snapshot();
});

const MAX_SPEECH_AUDIO_BYTES = 24 * 1024 * 1024;

async function readLimitedAudio(response) {
  const declaredLength = Number(response.headers.get("content-length") || 0);
  if (declaredLength > MAX_SPEECH_AUDIO_BYTES) throw new Error("Tệp âm thanh vượt giới hạn cho phép.");
  if (!response.body) throw new Error("Dịch vụ giọng nói không trả về dữ liệu âm thanh.");
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_SPEECH_AUDIO_BYTES) {
      await reader.cancel();
      throw new Error("Tệp âm thanh vượt giới hạn cho phép.");
    }
    chunks.push(Buffer.from(value));
  }
  if (!total) throw new Error("Dịch vụ giọng nói trả về âm thanh rỗng.");
  return Buffer.concat(chunks, total);
}

async function synthesizeWithVoxCPM(text) {
  const response = await fetch("http://127.0.0.1:8765/synthesize", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Accept": "audio/wav" },
    body: JSON.stringify({ text: buildVoxCPMText(text) }),
    signal: AbortSignal.timeout(180000)
  });
  if (!response.ok) throw new Error(`VoxCPM2 trả về lỗi HTTP ${response.status}.`);
  const contentType = response.headers.get("content-type") || "";
  if (!contentType.toLowerCase().startsWith("audio/wav")) {
    throw new Error("VoxCPM2 trả về định dạng âm thanh không được hỗ trợ.");
  }
  const audio = await readLimitedAudio(response);
  return { available: true, provider: "voxcpm2", audioBase64: audio.toString("base64"), contentType: "audio/wav" };
}

async function synthesizeWithAzure(text) {
  const config = getAzureSpeechConfig(process.env);
  if (!config) return null;
  const response = await fetch(`https://${config.region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
    method: "POST",
    headers: {
      "Ocp-Apim-Subscription-Key": config.key,
      "Content-Type": "application/ssml+xml",
      "X-Microsoft-OutputFormat": "audio-24khz-48kbitrate-mono-mp3"
    },
    body: buildAzureSsml(text, config.voice),
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error(`Azure Speech trả về lỗi HTTP ${response.status}.`);
  const audio = await readLimitedAudio(response);
  return { available: true, provider: "azure", audioBase64: audio.toString("base64"), contentType: "audio/mpeg" };
}

ipcMain.handle("aura:speak", async (event, text) => {
  assertTrustedSender(event);
  const cleanText = validateSpeechText(text);
  try {
    return await synthesizeWithVoxCPM(cleanText);
  } catch (error) {
    console.warn("VoxCPM2 local service unavailable; trying configured fallback.", error.message);
  }
  try {
    return await synthesizeWithAzure(cleanText) || { available: false, provider: "system" };
  } catch (error) {
    console.warn("Azure Speech fallback unavailable.", error.message);
    return { available: false, provider: "system" };
  }
});

async function movePointer(event, target, fromAgent = false) {
  assertTrustedSender(event);
  const assertMovementPermissions = () => {
    if (fromAgent && !permissions.isActive("agent")) throw new Error("Quyền AI Agent đã hết hạn hoặc bị thu hồi.");
    if (!permissions.isActive("pointer")) throw new Error("Quyền điều khiển con trỏ đã hết hạn hoặc bị thu hồi.");
  };
  assertMovementPermissions();
  if (process.platform !== "win32") throw new Error("Điều khiển con trỏ hiện chỉ hỗ trợ Windows.");
  const displays = screen.getAllDisplays();
  const physicalPoint = validateDipTarget(target, displays.map((display) => display.bounds), screen);
  const x = target.x;
  const y = target.y;
  const currentPhysical = screen.dipToScreenPoint(screen.getCursorScreenPoint());
  const pathPoints = planPhysicalPath(currentPhysical, physicalPoint, POINTER_MAX_STEP);

  for (const point of pathPoints) {
    assertMovementPermissions();
    const waitMs = POINTER_MIN_INTERVAL_MS - (Date.now() - lastPointerMoveAt);
    if (lastPointerMoveAt && waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
    assertMovementPermissions();
    const script = [
      "Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class AuraCursor { [DllImport(\"user32.dll\")] public static extern bool SetCursorPos(int X, int Y); }'",
      `if (-not [AuraCursor]::SetCursorPos(${point.x}, ${point.y})) { throw 'SetCursorPos failed' }`
    ].join("; ");
    await execFileAsync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
      windowsHide: true, timeout: 3000, maxBuffer: 1024 * 1024
    });
    lastPointerMoveAt = Date.now();
  }
  return { moved: true, x, y, steps: pathPoints.length };
}

function enqueuePointerMovement(event, target, fromAgent = false) {
  const movement = pointerMovementQueue.then(() => movePointer(event, target, fromAgent));
  pointerMovementQueue = movement.catch(() => {});
  return movement;
}

ipcMain.handle("aura:move-pointer", (event, target) => enqueuePointerMovement(event, target));
ipcMain.handle("aura:agent-move-pointer", (event, target) => enqueuePointerMovement(event, target, true));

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
  app.whenReady().then(() => {
    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
      const trusted = mainWindow && !mainWindow.isDestroyed()
        && webContents.id === mainWindow.webContents.id
        && webContents.getURL() === indexUrl;
      const audioOnly = permission === "media"
        && Array.isArray(details?.mediaTypes)
        && details.mediaTypes.includes("audio")
        && !details.mediaTypes.includes("video");
      callback(Boolean(trusted && microphoneConsent && audioOnly));
    });
    session.defaultSession.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => {
      const trusted = Boolean(webContents && mainWindow && !mainWindow.isDestroyed()
        && webContents.id === mainWindow.webContents.id
        && webContents.getURL() === indexUrl
        && requestingOrigin === "file://"
        && details?.requestingUrl === indexUrl
        && details?.isMainFrame === true);
      return Boolean(trusted && microphoneConsent
        && permission === "media" && details?.mediaType === "audio");
    });
    createWindow();
  });
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
