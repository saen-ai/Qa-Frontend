import { _electron, expect, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const tempDir = () => mkdtempSync(join(tmpdir(), 'dhqa-'))
export function removeDir(dir: string): void {
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) } catch (e) {
    if (process.platform !== 'win32') throw e // Windows keeps files locked for a while after a crash; it is only a temp folder
  }
}

/** Every file under a folder that can be read. Windows locks a few while the app is open. */
export function* readable(dir: string): Generator<[string, Buffer]> {
  for (const name of readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
    const file = join(dir, name)
    try { if (statSync(file).isFile()) yield [file, readFileSync(file)] } catch (e) {
      if (process.platform !== 'win32') throw e
    }
  }
}

export async function launch(userData: string, startUrl = '', env: Record<string, string> = {}): Promise<{ app: ElectronApplication; ui: Page }> {
  const app = await _electron.launch({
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
