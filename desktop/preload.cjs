const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("auraDesktop", {
  getState: () => ipcRenderer.invoke("aura:get-state"),
  toggleSize: () => ipcRenderer.invoke("aura:toggle-size"),
  quit: () => ipcRenderer.invoke("aura:quit"),
  setMicrophoneConsent: (enabled) => ipcRenderer.invoke("aura:microphone-consent", enabled),
  speak: (text) => ipcRenderer.invoke("aura:speak", text),
  setPointerPermission: (enabled) => ipcRenderer.invoke("aura:pointer-permission", enabled),
  setAgentPermission: (enabled) => ipcRenderer.invoke("aura:agent-permission", enabled),
  movePointer: (x, y) => ipcRenderer.invoke("aura:move-pointer", { x, y }),
  agentMovePointer: (x, y) => ipcRenderer.invoke("aura:agent-move-pointer", { x, y }),
  onSizeChanged: (callback) => {
    if (typeof callback === "function") ipcRenderer.on("aura:size-changed", (_event, expanded) => callback(expanded));
  },
  onAgentPermissionChanged: (callback) => {
    if (typeof callback === "function") ipcRenderer.on("aura:agent-permission-changed", (_event, enabled) => callback(enabled));
  },
  onPointerPermissionChanged: (callback) => {
    if (typeof callback === "function") ipcRenderer.on("aura:pointer-permission-changed", (_event, enabled) => callback(enabled));
  }
});
