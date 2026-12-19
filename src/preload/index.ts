import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('dhqa', {
  go: (input: string) => ipcRenderer.invoke('go', input),
  back: () => ipcRenderer.invoke('back'),
  fields: (): Promise<string[]> => ipcRenderer.invoke('fields'),
  onUrl: (show: (url: string) => void) => ipcRenderer.on('url', (_e, url: string) => show(url))
})
