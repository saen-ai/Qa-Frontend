import { contextBridge, ipcRenderer } from 'electron'
import type { DhqaBridge } from '../shared'

function listen<T extends unknown[]>(channel: string, handler: (...args: T) => void): () => void {
  const wrapped = (_e: unknown, ...args: unknown[]) => handler(...(args as T))
  ipcRenderer.on(channel, wrapped)
  return () => { ipcRenderer.off(channel, wrapped) }
}
/** Errors come back as plain sentences, without Electron's wrapping. */
async function ask<T>(channel: string, ...args: unknown[]): Promise<T> {
  const answer = await ipcRenderer.invoke(channel, ...args) as { value: T } | { error: string }
  if ('error' in answer) throw new Error(answer.error)
  return answer.value
}
const tell = (channel: string) => (...args: unknown[]) => ipcRenderer.send(channel, ...args)

const bridge: DhqaBridge = {
  platform: process.platform,
  tabs: {
    list: () => ask('tabs:list'),
    onChange: (show) => listen('tabs:changed', show),
    onFocusAddress: (focus) => listen('address:focus', focus),
    open: tell('tabs:open'), close: tell('tabs:close'), select: tell('tabs:select'), navigate: tell('tabs:navigate'),
    back: tell('tabs:back'), forward: tell('tabs:forward'), reload: tell('tabs:reload')
  },
  setPanelWidth: tell('panel:width'),
  backend: {
    state: () => ask('backend:state'),
    onState: (show) => listen('backend:state', show),
    request: (method, path, body) => ask('backend:request', method, path, body),
    restart: () => ask('backend:restart')
  },
  sites: {
    list: () => ask('sites:list'), approve: (url) => ask('sites:approve', url), remove: (host) => ask('sites:remove', host),
    onChange: (show) => listen('sites:changed', show)
  },
  secrets: { list: () => ask('secrets:list'), set: (name, host, value) => ask('secrets:set', name, host, value), remove: (name) => ask('secrets:remove', name) },
  files: { list: () => ask('files:list'), choose: () => ask('files:choose'), remove: (name) => ask('files:remove', name) },
  runs: { start: (request) => ask('runs:start', request), onChange: (show) => listen('runs:changed', show), openReport: (id) => ask('runs:report', id), setPace: tell('runs:pace') },
  suites: { start: (id) => ask('suites:start', id), onChange: (show) => listen('suites:changed', show) },
  activity: { onChange: (show) => listen('activity', show), answer: tell('activity:answer'), stop: tell('activity:stop') },
  pick: () => ask('pick'),
  cancelPick: tell('pick:cancel'),
  record: { start: () => ask('record:start'), stop: () => ask('record:stop'), onSteps: (show) => listen('record:steps', show), onEnded: (show) => listen('record:ended', show) }
}
contextBridge.exposeInMainWorld('dhqa', bridge)
