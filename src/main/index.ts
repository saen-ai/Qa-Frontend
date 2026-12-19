import { app, BaseWindow, ipcMain, Menu, session, WebContentsView, type MenuItemConstructorOptions } from 'electron'
import { join } from 'node:path'
import { toUrl } from './address'
import { PARTITION } from './config'
import { restoreLogins, saveLogins } from './logins'
import { hideApp, hideWindow, quiet } from './quiet'
import { Tabs } from './tabs'
import { startWorkbench } from './workbench'

if (process.env.DHQA_USER_DATA) {
  // Set by the tests: use a throwaway folder, and fail loudly instead of showing a dialog.
  app.setPath('userData', process.env.DHQA_USER_DATA)
  process.on('uncaughtException', (e) => { console.error(e); app.exit(70) })
}
app.setName('DHQA')
hideApp()

const isMac = process.platform === 'darwin'
/** The tabs share the title bar. Windows draws its own buttons on the right, so it needs our colours. */
const titleBar = isMac
  ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 14, y: 14 } } as const
  : { titleBarStyle: 'hidden', titleBarOverlay: { color: '#17343d', symbolColor: '#dfe9ec', height: 43 }, autoHideMenuBar: true } as const

const loginsFile = () => join(app.getPath('userData'), 'logins.bin')

let saved = false
let workbench: { quit(): void } | null = null
app.on('before-quit', (event) => {
  workbench?.quit()
  if (saved || !app.isReady()) return
  event.preventDefault()
  saveLogins(session.fromPartition(PARTITION), loginsFile())
    .catch((e) => console.error(`Could not save logins: ${e.message}`))
    .finally(() => { saved = true; app.quit() })
})
app.on('window-all-closed', () => app.quit())

app.whenReady().then(async () => {
  const web = session.fromPartition(PARTITION)
  const allowed = new Set(['clipboard-sanitized-write', 'fullscreen'])
  web.setPermissionRequestHandler((_wc, permission, answer) => answer(allowed.has(permission)))
  web.setPermissionCheckHandler((_wc, permission) => allowed.has(permission))
  await restoreLogins(web, loginsFile())

  const win = new BaseWindow({ width: 1360, height: 900, minWidth: 820, minHeight: 520, title: 'DHQA', show: !quiet, ...titleBar })
  hideWindow(win)
  const ui = new WebContentsView({ webPreferences: { preload: join(import.meta.dirname, '../preload/index.cjs'), sandbox: true, contextIsolation: true } })
  win.contentView.addChildView(ui)
  const fill = () => { const { width, height } = win.getContentBounds(); ui.setBounds({ x: 0, y: 0, width, height }) }
  win.on('resize', fill)
  fill()

  const tabs = new Tabs(win)
  const send = (channel: string, ...args: unknown[]) => { if (!ui.webContents.isDestroyed()) ui.webContents.send(channel, ...args) }

  const focusAddress = () => { ui.webContents.focus(); ui.webContents.send('address:focus') }
  const newTab = () => { tabs.open(); focusAddress() }
  const onActive = (action: (id: string) => void) => () => { const id = tabs.activeId(); if (id) action(id) }

  ipcMain.on('tabs:open', (_e, url?: string) => url ? tabs.open(toUrl(url)) : newTab())
  for (const action of ['close', 'select', 'back', 'forward', 'reload'] as const) {
    ipcMain.on(`tabs:${action}`, (_e, id: string) => tabs[action](id))
  }

  const tabMenu: MenuItemConstructorOptions[] = [
    { label: 'New Tab', accelerator: 'CmdOrCtrl+T', click: newTab },
    { label: 'Close Tab', accelerator: 'CmdOrCtrl+W', click: onActive((id) => tabs.close(id)) },
    { type: 'separator' },
    { label: 'Open Address', accelerator: 'CmdOrCtrl+L', click: focusAddress },
    { label: 'Reload Page', accelerator: 'CmdOrCtrl+R', click: onActive((id) => tabs.reload(id)) },
    { label: 'Back', accelerator: 'CmdOrCtrl+[', click: onActive((id) => tabs.back(id)) },
    { label: 'Forward', accelerator: 'CmdOrCtrl+]', click: onActive((id) => tabs.forward(id)) }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(isMac
    ? [{ role: 'appMenu' }, { label: 'Tab', submenu: tabMenu }, { role: 'editMenu' }, { role: 'windowMenu' }]
    : [{ label: 'Tab', submenu: [...tabMenu, { type: 'separator' }, { role: 'quit' }] }, { role: 'editMenu' }]))

  workbench = startWorkbench(tabs, app.getPath('userData'), send)
  await ui.webContents.loadFile(join(import.meta.dirname, '../renderer/index.html'))
  tabs.open(process.env.DHQA_START_URL || undefined)
})
