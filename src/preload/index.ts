import { contextBridge, ipcRenderer } from 'electron'
import type { DhqaBridge, TabInfo } from '../shared'

function listen<T extends unknown[]>(channel: string, handler: (...args: T) => void): () => void {
  const wrapped = (_e: unknown, ...args: unknown[]) => handler(...(args as T))
  ipcRenderer.on(channel, wrapped)
  return () => ipcRenderer.off(channel, wrapped)
}

const bridge: DhqaBridge = {
  tabs: {
    list: () => ipcRenderer.invoke('tabs:list'),
    onChange: (show) => listen<[TabInfo[]]>('tabs:changed', show),
    onFocusAddress: (focus) => listen('address:focus', focus),
    open: () => ipcRenderer.send('tabs:open'),
    close: (id) => ipcRenderer.send('tabs:close', id),
    select: (id) => ipcRenderer.send('tabs:select', id),
    navigate: (id, input) => ipcRenderer.send('tabs:navigate', id, input),
    back: (id) => ipcRenderer.send('tabs:back', id),
    forward: (id) => ipcRenderer.send('tabs:forward', id),
    reload: (id) => ipcRenderer.send('tabs:reload', id)
  }
}
contextBridge.exposeInMainWorld('dhqa', bridge)
