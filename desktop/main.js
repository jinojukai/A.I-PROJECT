import { app, BrowserWindow, ipcMain } from "electron";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const MINI = { width: 188, height: 58 };
const FULL = { width: 300, height: 112 };
let mainWindow;
let expanded = false;

function resizeWidget() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const { width, height } = expanded ? FULL : MINI;
  const { x, y } = mainWindow.getBounds();
  // Keep the user's chosen location when switching between compact and full size.
  mainWindow.setBounds({ x, y, width, height }, true);
  mainWindow.webContents.send("aura:size-changed", expanded);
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
  mainWindow.on("closed", () => { mainWindow = undefined; });
}
ipcMain.handle("aura:toggle-size", () => {
  expanded = !expanded; resizeWidget(); return expanded;
});
ipcMain.handle("aura:quit", () => app.quit());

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
