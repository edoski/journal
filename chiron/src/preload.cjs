// The window's only way out: api.ts's Chiron, and nothing else.
const { contextBridge, ipcRenderer, webUtils } = require("electron");

const ask =
  (name) =>
  (...args) =>
    ipcRenderer.invoke(name, ...args);
const on = (name) => (then) => {
  const hear = (_, value) => then(value);
  ipcRenderer.on(name, hear);
  return () => ipcRenderer.off(name, hear);
};
const calls = "today page course find open say hint stop retry photo discard heed".split(" ");
contextBridge.exposeInMainWorld("chiron", {
  ...Object.fromEntries(calls.map((name) => [name, ask(name)])),
  folder: (...all) => ipcRenderer.invoke("folder", ...all.map((f) => webUtils.getPathForFile(f))),
  draft: (...args) => void ipcRenderer.invoke("draft", ...args),
  onChanged: on("changed"),
  onWords: on("words"),
  onMenu: on("menu"),
});
