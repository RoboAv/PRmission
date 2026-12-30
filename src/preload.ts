import { contextBridge, ipcRenderer } from 'electron'
import type { Bridge } from './bridge'
const bridge: Bridge = {
  list: () => ipcRenderer.invoke('list'),
  open: (id) => ipcRenderer.invoke('open', id),
  pick: () => ipcRenderer.invoke('pick'),
  create: (...args) => ipcRenderer.invoke('create', ...args),
  info: (id) => ipcRenderer.invoke('info', id),
  read: (...args) => ipcRenderer.invoke('read', ...args),
  act: (...args) => ipcRenderer.invoke('act', ...args),
  stop: () => ipcRenderer.invoke('stop'),
  subscribe(listener) {
    const handler = (_: unknown, event: Parameters<typeof listener>[0]) => listener(event)
    ipcRenderer.on('event', handler)
    return () => {
      ipcRenderer.off('event', handler)
    }
  },
}
contextBridge.exposeInMainWorld('prm', bridge)
