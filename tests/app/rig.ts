// A running app with the control gate and runner, pointed at the fixture pages.
import { executablePath } from './electron'
import { test as base, expect, _electron, type ElectronApplication } from '@playwright/test'
import { startFixtures } from '../fixtures/server'
import { removeDir, tempDir } from './launch'

export type Action = Record<string, unknown> & { action: string }
export interface Rig {
  app: ElectronApplication; site: string; dir: string
  act(a: Action): Promise<string>
  open(path: string): Promise<string>
  events(): Promise<[string, any][]>
}
export const test = base.extend<{ approvalMs: string; rig: Rig }>({
  approvalMs: ['5000', { option: true }],
  rig: async ({ approvalMs }, use) => {
    const site = await startFixtures()
    const dir = tempDir()
    const app = await _electron.launch({
      executablePath,
      args: ['--use-mock-keychain', 'out/main/control.js'],
      env: { ...process.env, DHQA_USER_DATA: dir, APPROVAL_MS: approvalMs } as Record<string, string>
    })
    await expect.poll(() => app.evaluate(() => !!(globalThis as any).dhqa)).toBe(true)
    await app.evaluate((_e, url) => {
      const { policy, secrets, control } = (globalThis as any).dhqa
      policy.approve(url)
      secrets.set('pw', new URL(url).host, 'hunter22')
      control.on('recorded', (steps: unknown) => { (globalThis as any).recorded = steps })
    }, site.url)
    const act = (a: Action) => app.evaluate((_e, action) => (globalThis as any).dhqa.control.perform(action), a) as Promise<string>
    await use({
      app, site: site.url, dir, act,
      open: (path) => act({ action: 'open_page', value: site.url + path }),
      events: () => app.evaluate(() => (globalThis as any).dhqa.events)
    })
    await app.close()
    await site.close()
    removeDir(dir)
  }
})
export const button = (name: string, extra = {}) => ({ role: 'button', name, ...extra })
export const box = (name: string) => ({ role: 'textbox', name })
export const see = (expected: string, timeoutMs = 5000) => ({ action: 'check', check: { kind: 'text_visible', expected }, timeoutMs })
