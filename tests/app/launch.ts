import { executablePath } from './electron'
import { _electron, expect, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const tempDir = () => mkdtempSync(join(tmpdir(), 'dhqa-'))
export const removeDir = (dir: string) => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })

export async function launch(userData: string, startUrl = '', env: Record<string, string> = {}): Promise<{ app: ElectronApplication; ui: Page }> {
  const app = await _electron.launch({
    executablePath,
    args: ['--use-mock-keychain', '.'],
    env: { ...process.env, DHQA_USER_DATA: userData, DHQA_START_URL: startUrl, ...env } as Record<string, string>
  })
  const findUi = () => app.windows().find((w) => w.url().startsWith('file:'))
  await expect.poll(() => !!findUi(), { timeout: 8_000 }).toBe(true)
  return { app, ui: findUi()! }
}

/** The web page (not the DHQA screens) whose address ends with the given text. */
export async function webPage(app: ElectronApplication, ending: string): Promise<Page> {
  const find = () => app.windows().find((w) => w.url().endsWith(ending))
  await expect.poll(() => !!find(), { timeout: 8_000 }).toBe(true)
  return find()!
}
