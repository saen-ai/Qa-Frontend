// Task 1 proof app: one tab, an address bar and a "List fields" button. Task 2 replaces this window.
import { app, BaseWindow, ipcMain, session, WebContentsView } from 'electron'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { PARTITION, TOOLBAR_HEIGHT } from './config'
import { restoreLogins, saveLogins } from './logins'
import { startRelay } from './relay'

if (process.env.DHQA_USER_DATA) app.setPath('userData', process.env.DHQA_USER_DATA)

const isWeb = (url: string) => /^https?:\/\//i.test(url)

const loginsFile = () => join(app.getPath('userData'), 'logins.bin')

let saved = false
app.on('before-quit', (event) => {
  if (saved || !app.isReady()) return
  event.preventDefault()
  saveLogins(session.fromPartition(PARTITION), loginsFile())
    .catch((e) => console.error(`Could not save logins: ${e.message}`))
    .finally(() => { saved = true; app.quit() })
})

app.whenReady().then(async () => {
  await restoreLogins(session.fromPartition(PARTITION), loginsFile())
  const relay = await startRelay()
  const win = new BaseWindow({ width: 1280, height: 860, title: 'DHQA' })
  const toolbar = new WebContentsView({ webPreferences: { preload: join(import.meta.dirname, '../preload/index.cjs'), sandbox: true } })
  const page = new WebContentsView({
    webPreferences: { partition: PARTITION, nodeIntegration: false, contextIsolation: true, sandbox: true, backgroundThrottling: false }
  })
  win.contentView.addChildView(toolbar)
  win.contentView.addChildView(page)
  const layout = () => {
    const { width, height } = win.getContentBounds()
    toolbar.setBounds({ x: 0, y: 0, width, height: TOOLBAR_HEIGHT })
    page.setBounds({ x: 0, y: TOOLBAR_HEIGHT, width, height: height - TOOLBAR_HEIGHT })
  }
  win.on('resize', layout)
  layout()

  page.webContents.setWindowOpenHandler(({ url }) => {
    if (isWeb(url)) void page.webContents.loadURL(url)
    return { action: 'deny' }
  })
  const showUrl = () => toolbar.webContents.send('url', page.webContents.getURL())
  page.webContents.on('did-navigate', showUrl)
  page.webContents.on('did-navigate-in-page', showUrl)

  ipcMain.handle('go', async (_e, input: string) => {
    const url = isWeb(input) ? input : `https://${input}`
    await page.webContents.loadURL(url).catch(() => { /* the page shows its own error */ })
  })
  ipcMain.handle('back', () => page.webContents.navigationHistory.goBack())
  // Labels only: field values are never read.
  ipcMain.handle('fields', async () => {
    const browser = await chromium.connectOverCDP(relay.endpoint)
    try {
      const tab = browser.contexts()[0].pages()[0]
      const snapshot = await tab.locator('body').ariaSnapshot()
      return [...snapshot.matchAll(/- (textbox|combobox|checkbox|searchbox) "([^"]+)"/g)].map((m) => `${m[2]} (${m[1]})`)
    } finally {
      await browser.close()
    }
  })

  relay.attach(page.webContents)
  await toolbar.webContents.loadFile(join(import.meta.dirname, '../renderer/index.html'))
  await page.webContents.loadURL(process.env.DHQA_START_URL ?? 'https://developer.salesforce.com/signup').catch(() => {})
})

app.on('window-all-closed', () => app.quit())
