// Test-only Electron entry: two tabs behind the real relay.
import { app, BaseWindow, WebContentsView } from 'electron'
import { chromium } from 'playwright-core'
import { startRelay } from '../../src/main/relay'

app.setPath('userData', process.env.DHQA_USER_DATA!)
app.whenReady().then(async () => {
  const relay = await startRelay()
  const win = new BaseWindow({ width: 1000, height: 600, show: false })
  win.showInactive()
  const urls = process.env.DHQA_URLS!.split(' ')
  for (const [i, url] of urls.entries()) {
    const view = new WebContentsView({
      webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, backgroundThrottling: false }
    })
    win.contentView.addChildView(view)
    view.setBounds({ x: i * 500, y: 0, width: 500, height: 600 })
    await view.webContents.loadURL(url)
    relay.attach(view.webContents)
  }
  Object.assign(globalThis, { dhqa: { endpoint: relay.endpoint, chromium } })
})
