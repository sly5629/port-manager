const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('portManager', {
  listPorts: () => ipcRenderer.invoke('ports:list'),
  stopProcess: (payload) => ipcRenderer.invoke('ports:stop', payload),
  openUrl: (payload) => ipcRenderer.invoke('ports:open-url', payload),
  listProjects: () => ipcRenderer.invoke('projects:list'),
  saveProject: (payload) => ipcRenderer.invoke('projects:save', payload),
  removeProject: (payload) => ipcRenderer.invoke('projects:remove', payload),
  startProject: (payload) => ipcRenderer.invoke('projects:start', payload),
  stopProject: (payload) => ipcRenderer.invoke('projects:stop', payload),
  selectProjectDirectory: () => ipcRenderer.invoke('projects:select-directory'),
  onVisible: (callback) => {
    const listener = () => callback()
    ipcRenderer.on('ports:visible', listener)
    return () => ipcRenderer.removeListener('ports:visible', listener)
  },
  hide: () => ipcRenderer.invoke('window:hide'),
  quit: () => ipcRenderer.invoke('app:quit'),
})
