// Lets Playwright control our tabs without Electron's remote debugging port,
// which has no password. Playwright connects here with a per-launch secret.
// Browser-level messages are answered locally; page messages go to webContents.debugger.
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { WebContents } from 'electron'
import { WebSocketServer, type WebSocket } from 'ws'

export interface Relay {
  endpoint: string
  attach(wc: WebContents): string
  detach(id: string): void
  close(): Promise<void>
}

interface Command { id: number; method: string; params?: Record<string, unknown>; sessionId?: string }
interface Tab { id: string; wc: WebContents; targetId?: string; children: Set<string>; dispose(): void }

const PROTOCOL = '1.3'

function sameSecret(given: string, expected: string): boolean {
  const a = Buffer.from(given)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

export async function startRelay(): Promise<Relay> {
  const path = `/${randomBytes(32).toString('hex')}`
  const tabs = new Map<string, Tab>()
  let client: WebSocket | null = null
  let announcing = false
  let nextTab = 1

  const server = createServer((_req, res) => res.writeHead(404).end())
  const sockets = new WebSocketServer({ noServer: true })
  const send = (message: object) => {
    if (client?.readyState === client?.OPEN) client?.send(JSON.stringify(message))
  }

  async function announce(tab: Tab): Promise<void> {
    const { targetInfo } = await tab.wc.debugger.sendCommand('Target.getTargetInfo')
    if (!tabs.has(tab.id) || !announcing) return
    tab.targetId = targetInfo.targetId
    send({
      method: 'Target.attachedToTarget',
      // Electron reports its own target types; to Playwright every tab is a page.
      params: { sessionId: tab.id, targetInfo: { ...targetInfo, type: 'page', attached: true }, waitingForDebugger: false }
    })
  }

  function hideFromClient(tab: Tab): void {
    if (tab.targetId) send({ method: 'Target.detachedFromTarget', params: { sessionId: tab.id, targetId: tab.targetId } })
    tab.targetId = undefined
    tab.children.clear()
  }

  async function browserCommand({ method }: Command): Promise<object> {
    switch (method) {
      case 'Browser.getVersion':
        return {
          protocolVersion: PROTOCOL,
          product: `Chrome/${process.versions.chrome}`,
          revision: '',
          userAgent: '',
          jsVersion: process.versions.v8
        }
      case 'Target.setAutoAttach':
        announcing = true
        await Promise.all([...tabs.values()].map(announce))
        return {}
      case 'Target.getTargetInfo':
        return { targetInfo: { targetId: 'dhqa', type: 'browser', title: '', url: '', attached: true, canAccessOpener: false } }
      case 'Browser.setDownloadBehavior':
        return {}
      default:
        console.warn(`relay: browser command not supported: ${method}`)
        throw new Error(`${method} is not supported`)
    }
  }

  function pageCommand({ method, params, sessionId }: Command): Promise<object> {
    const tab = tabs.get(sessionId!)
    if (tab) return tab.wc.debugger.sendCommand(method, params)
    const parent = [...tabs.values()].find((t) => t.children.has(sessionId!))
    if (parent) return parent.wc.debugger.sendCommand(method, params, sessionId)
    throw new Error('This tab is no longer attached')
  }

  async function onMessage(raw: string): Promise<void> {
    const command = JSON.parse(raw) as Command
    const { id, sessionId } = command
    try {
      const result = await (sessionId ? pageCommand(command) : browserCommand(command))
      send({ id, sessionId, result: result ?? {} })
    } catch (error) {
      send({ id, sessionId, error: { code: -32000, message: error instanceof Error ? error.message : String(error) } })
    }
  }

  /** Clears everything the last client switched on, so the next one starts fresh. */
  function resetTabs(): void {
    announcing = false
    for (const tab of tabs.values()) {
      tab.targetId = undefined
      tab.children.clear()
      if (tab.wc.isDestroyed()) continue
      tab.wc.debugger.detach()
      tab.wc.debugger.attach(PROTOCOL)
    }
  }

  function refusal(req: IncomingMessage): string | null {
    if (req.headers.origin) return '403 Forbidden'
    if (!sameSecret(req.url ?? '', path)) return '401 Unauthorized'
    if (client) return '409 Conflict'
    return null
  }

  server.on('upgrade', (req, socket, head) => {
    const refused = refusal(req)
    if (refused) {
      socket.end(`HTTP/1.1 ${refused}\r\nConnection: close\r\n\r\n`)
      return
    }
    sockets.handleUpgrade(req, socket, head, (ws) => {
      client = ws
      ws.on('message', (data) => void onMessage(String(data)))
      ws.on('close', () => { client = null; resetTabs() })
    })
  })

  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const { port } = server.address() as AddressInfo

  function detach(id: string): void {
    const tab = tabs.get(id)
    if (!tab) return
    hideFromClient(tab)
    tabs.delete(id)
    tab.dispose()
  }

  return {
    endpoint: `ws://127.0.0.1:${port}${path}`,

    attach(wc) {
      const id = `tab-${nextTab++}`
      const onEvent = (_e: unknown, method: string, params: any, sessionId?: string) => {
        if (method === 'Target.attachedToTarget') tab.children.add(params.sessionId)
        if (method === 'Target.detachedFromTarget') tab.children.delete(params.sessionId)
        if (tab.targetId) send({ method, params, sessionId: sessionId || id })
      }
      const onDestroyed = () => detach(id)
      const tab: Tab = {
        id, wc, children: new Set(),
        dispose() {
          if (wc.isDestroyed()) return
          wc.off('destroyed', onDestroyed)
          wc.debugger.off('message', onEvent)
          if (wc.debugger.isAttached()) wc.debugger.detach()
        }
      }
      wc.debugger.attach(PROTOCOL)
      wc.debugger.on('message', onEvent)
      wc.once('destroyed', onDestroyed)
      tabs.set(id, tab)
      if (announcing) void announce(tab)
      return id
    },

    detach,

    async close() {
      for (const id of [...tabs.keys()]) detach(id)
      client?.terminate()
      await new Promise<void>((done) => { server.close(() => done()); server.closeAllConnections() })
    }
  }
}
