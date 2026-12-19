import { EventEmitter } from 'node:events'
import { dialog, WebContentsView, type BaseWindow, type WebContents } from 'electron'
import type { TabInfo } from '../shared'
import { toUrl } from './address'
import { ACTIVITY_HEIGHT, CHROME_HEIGHT, FRAME, PARTITION } from './config'

interface Tab { id: string; view: WebContentsView; error: string | null; address: string }

const BLANK = 'about:blank'
const isWeb = (url: string) => /^https?:\/\//i.test(url)

/** Emits 'changed' (TabInfo[]), 'opened' (id, WebContents) and 'closed' (id). */
export class Tabs extends EventEmitter {
  private tabs: Tab[] = []
  private active: string | null = null
  private inset = { left: 0, busy: false }
  private nextId = 1
  /** Tabs where DHQA itself is moving on, so an unsaved form should not stop it. */
  readonly leaving = new Set<string>()

  constructor(private win: BaseWindow) {
    super()
    win.on('resize', () => this.layout())
  }

  open(url = BLANK): string {
    const id = `t${this.nextId++}`
    const view = new WebContentsView({
      webPreferences: {
        partition: PARTITION, nodeIntegration: false, contextIsolation: true, sandbox: true,
        // DHQA may be working in a tab the owner is not looking at.
        backgroundThrottling: false
      }
    })
    view.setBackgroundColor('#ffffff')
    const tab: Tab = { id, view, error: null, address: url }
    this.tabs.push(tab)
    this.watch(tab)
    this.emit('opened', id, view.webContents)
    this.select(id)
    if (url !== BLANK) this.load(tab, url)
    return id
  }

  close(id: string): void {
    const index = this.tabs.findIndex((t) => t.id === id)
    if (index < 0 || this.win.isDestroyed()) return // the window is closing and takes its tabs with it
    const [tab] = this.tabs.splice(index, 1)
    this.win.contentView.removeChildView(tab.view)
    if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close()
    this.emit('closed', id)
    if (!this.tabs.length) this.open()
    else if (this.active === id) this.select(this.tabs[Math.min(index, this.tabs.length - 1)].id)
    else this.changed()
  }

  select(id: string): void {
    this.get(id)
    this.active = id
    this.layout()
    this.changed()
  }

  navigate(id: string, input: string): void { this.load(this.get(id), toUrl(input)) }
  /** The address this tab was last sent to, which may still be loading. */
  lastAddress(id: string): string { return this.get(id).address }
  back(id: string): void { this.webContents(id).navigationHistory.goBack() }
  forward(id: string): void { this.webContents(id).navigationHistory.goForward() }

  reload(id: string): void {
    const tab = this.get(id)
    tab.error = null
    tab.view.webContents.reload()
  }

  activeId(): string | null { return this.active }
  webContents(id: string): WebContents { return this.get(id).view.webContents }
  /** Leaves room for the side panel, and for the frame and bar shown while DHQA is busy. */
  setInset(inset: Partial<{ left: number; busy: boolean }>): void { this.inset = { ...this.inset, ...inset }; this.layout() }

  list(): TabInfo[] {
    return this.tabs.map(({ id, view: { webContents: wc }, error }) => {
      const url = wc.getURL() === BLANK ? '' : wc.getURL()
      return {
        id, url, error,
        title: (url && wc.getTitle()) || url || 'New tab',
        loading: wc.isLoading(),
        active: id === this.active,
        canGoBack: wc.navigationHistory.canGoBack(),
        canGoForward: wc.navigationHistory.canGoForward()
      }
    })
  }

  private get(id: string): Tab {
    const tab = this.tabs.find((t) => t.id === id)
    if (!tab) throw new Error('That tab is closed')
    return tab
  }

  private load(tab: Tab, url: string): void {
    tab.error = null
    tab.address = url
    tab.view.webContents.loadURL(url).catch(() => { /* did-fail-load reports it */ })
  }

  private watch(tab: Tab): void {
    const wc = tab.view.webContents
    const changed = () => this.changed()
    wc.setWindowOpenHandler(({ url }) => {
      if (isWeb(url)) this.open(url)
      return { action: 'deny' }
    })
    wc.on('will-prevent-unload', (event) => {
      const leave = this.leaving.has(tab.id) || dialog.showMessageBoxSync(this.win, {
        type: 'question', message: 'Leave this page?', detail: 'Changes you made may not be saved.', buttons: ['Leave', 'Stay'], defaultId: 0, cancelId: 1
      }) === 0
      if (leave) event.preventDefault() // here, this means: let the page go
    })
    wc.on('did-start-loading', changed)
    wc.on('did-stop-loading', changed)
    wc.on('page-title-updated', changed)
    wc.on('did-navigate-in-page', changed)
    wc.on('did-navigate', () => { tab.error = null; this.layout(); changed() })
    wc.on('did-fail-load', (_e, code, description, url, isMainFrame) => {
      if (!isMainFrame || code === -3) return // -3: replaced by another navigation
      tab.error = `${url} could not be opened (${description || code}).`
      this.layout()
      changed()
    })
    wc.once('destroyed', () => this.close(tab.id))
  }

  /** Every page stays laid out behind the active one, so DHQA can keep working in it. */
  private layout(): void {
    if (this.win.isDestroyed()) return
    const { width, height } = this.win.getContentBounds()
    const { left, busy } = this.inset
    const frame = busy ? FRAME : 0
    const bounds = {
      x: left + frame, y: CHROME_HEIGHT + frame,
      width: Math.max(0, width - left - 2 * frame), height: Math.max(0, height - CHROME_HEIGHT - frame - (busy ? ACTIVITY_HEIGHT : 0))
    }
    const ordered = [...this.tabs].sort((a, b) => Number(a.id === this.active) - Number(b.id === this.active))
    const front = ordered.at(-1)
    const showScreens = !front || front.error !== null || [BLANK, ''].includes(front.view.webContents.getURL())
    for (const tab of ordered) {
      tab.view.setBounds(bounds)
      this.win.contentView.addChildView(tab.view)
      tab.view.setVisible(!showScreens)
    }
  }

  private changed(): void {
    if (!this.win.isDestroyed()) this.emit('changed', this.list())
  }
}
