const { contextBridge, ipcRenderer } = require('electron');

if (process.isMainFrame) {
  const preference = (action, key, value) => {
    const result = ipcRenderer.sendSync('pospdv:preference', action, key, value);
    if (!result.ok) throw Error(result.error);
    return result.value;
  };
  contextBridge.exposeInMainWorld('pospdvDesktop', {
    copyText: (value) => ipcRenderer.invoke('pospdv:copy-text', value),
    restart: () => ipcRenderer.invoke('pospdv:restart'),
    openExternal: (url) => ipcRenderer.invoke('pospdv:open-external', url),
    preferences: {
      getItem: (key) => preference('get', key),
      setItem: (key, value) => preference('set', key, value),
    },
  });
}
