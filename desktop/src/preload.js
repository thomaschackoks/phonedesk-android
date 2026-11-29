const { contextBridge, ipcRenderer, webUtils } = require('electron');

const call = async (ch, ...args) => {
  const r = await ipcRenderer.invoke(ch, ...args);
  if (!r.ok) throw new Error(r.error);
  return r.data;
};

contextBridge.exposeInMainWorld('pd', {
  platform: process.platform,
  call,
  on: (ch, fn) => {
    const wrapped = (e, data) => fn(data);
    ipcRenderer.on(ch, wrapped);
    return () => ipcRenderer.removeListener(ch, wrapped);
  },
  send: (ch, ...args) => ipcRenderer.send(ch, ...args),
  pathFor: (file) => webUtils.getPathForFile(file)
});
