const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("auraDesktop", {
  toggleSize: () => ipcRenderer.invoke("aura:toggle-size"),
  quit: () => ipcRenderer.invoke("aura:quit"),
  onSizeChanged: (callback) => {
    if (typeof callback === "function") {
      ipcRenderer.on("aura:size-changed", (_event, expanded) => callback(expanded));
    }
  }
});
