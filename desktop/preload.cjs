const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("auraDesktop", {
  toggleSize: () => ipcRenderer.invoke("aura:toggle-size"),
  quit: () => ipcRenderer.invoke("aura:quit"),
  setPointerPermission: (enabled) => ipcRenderer.invoke("aura:pointer-permission", enabled),\n  setAgentPermission: (enabled) => ipcRenderer.invoke("aura:agent-permission", enabled),
  movePointer: (x, y) => ipcRenderer.invoke("aura:move-pointer", { x, y }),\n  agentMovePointer: (x, y) => ipcRenderer.invoke("aura:agent-move-pointer", { x, y }),
  onSizeChanged: (callback) => {
    if (typeof callback === "function") {
      ipcRenderer.on("aura:size-changed", (_event, expanded) => callback(expanded));
    }
  },
  onAgentPermissionChanged: (callback) => {\n    if (typeof callback === "function") {\n      ipcRenderer.on("aura:agent-permission-changed", (_event, enabled) => callback(enabled));\n    }\n  },\n  onPointerPermissionChanged: (callback) => {
    if (typeof callback === "function") {
      ipcRenderer.on("aura:pointer-permission-changed", (_event, enabled) => callback(enabled));
    }
  }
});
