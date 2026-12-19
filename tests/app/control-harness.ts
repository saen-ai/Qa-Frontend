// Test-only Electron entry: the real tabs, policy, secrets and control gate, without the screens.
import { app, BaseWindow, safeStorage } from 'electron'
import { join } from 'node:path'
import { Control } from '../../src/main/control'
import { TestFiles } from '../../src/main/files'
import { Policy } from '../../src/main/policy'
import { WorkflowRunner } from '../../src/main/runner'
import { Secrets } from '../../src/main/secrets'
import { hideApp, hideWindow } from '../../src/main/quiet'
import { Tabs } from '../../src/main/tabs'

const dir = process.env.DHQA_USER_DATA!
hideApp()
app.setPath('userData', dir)
process.on('uncaughtException', (e) => { console.error(e); app.exit(70) })
app.whenReady().then(() => {
  const win = new BaseWindow({ width: 900, height: 700, show: false })
  hideWindow(win)
  const tabs = new Tabs(win)
  const policy = new Policy(join(dir, 'sites.json'))
  const secrets = new Secrets(join(dir, 'secrets.json'), safeStorage)
  const files = new TestFiles(join(dir, 'files'))
  const control = new Control(tabs, policy, secrets, { approvalMs: Number(process.env.APPROVAL_MS ?? 5000), files })
  const runner = new WorkflowRunner(control, join(dir, 'reports'))
  const events: [string, unknown][] = []
  for (const name of ['ask', 'waiting', 'resumed'] as const) control.on(name, (data) => events.push([name, data]))
  tabs.open()
  Object.assign(globalThis, { dhqa: { tabs, policy, secrets, files, control, runner, events } })
})
