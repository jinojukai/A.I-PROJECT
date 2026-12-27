const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("auraDesktop", {
  toggleSize: () => ipcRenderer.invoke("aura:toggle-size"),
  quit: () => ipcRenderer.invoke("aura:quit"),
  setPointerPermission: (enabled) => ipcRenderer.invoke("aura:pointer-permission", enabled),
  movePointer: (x, y) => ipcRenderer.invoke("aura:move-pointer", { x, y }),
  onSizeChanged: (callback) => {
    if (typeof callback === "function") {
      ipcRenderer.on("aura:size-changed", (_event, expanded) => callback(expanded));
    }
  },
  onPointerPermissionChanged: (callback) => {
    if (typeof callback === "function") {
      ipcRenderer.on("aura:pointer-permission-changed", (_event, enabled) => callback(enabled));
    }
  }
});
