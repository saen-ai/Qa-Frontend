import { test, expect, _electron } from '@playwright/test'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startFixtures } from '../fixtures/server'

let site: Awaited<ReturnType<typeof startFixtures>>
let userData: string
test.beforeEach(async () => { site = await startFixtures(); userData = mkdtempSync(join(tmpdir(), 'dhqa-')) })
test.afterEach(async () => { await site.close(); rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) })

const launch = (path: string) => _electron.launch({
  args: ['--use-mock-keychain', '.'],
  env: { ...process.env, DHQA_USER_DATA: userData, DHQA_START_URL: site.url + path } as Record<string, string>
})
type App = Awaited<ReturnType<typeof launch>>
const pageTitle = (app: App) => app.evaluate(({ webContents }) =>
  webContents.getAllWebContents().find((w) => w.getURL().startsWith('http'))?.getTitle())

test('a login that only lasts for the session survives a restart', async () => {
  let app = await launch('/login')
  await expect.poll(() => pageTitle(app)).toBe('Signed in')
  await app.close()

  const files = readdirSync(userData, { recursive: true, encoding: 'utf8' }).map((f) => join(userData, f)).filter((f) => statSync(f).isFile())
  for (const f of files) expect(readFileSync(f).includes('secret-session'), f).toBe(false)

  app = await launch('/whoami')
  await expect.poll(() => pageTitle(app)).toBe('Signed in')
  await app.close()
})

test('List fields shows labels', async () => {
  const app = await launch('/basic.html')
  await expect.poll(() => pageTitle(app)).toBe('Basic')
  const toolbar = (js: string) => app.evaluate(({ webContents }, code) =>
    webContents.getAllWebContents().find((w) => w.getURL().startsWith('file:'))!.executeJavaScript(code), js)
  await toolbar(`document.getElementById('fields').click()`)
  await expect.poll(() => toolbar(`document.getElementById('result').textContent`)).toBe('2 fields: Last Name (textbox), Company (textbox)')
  await app.close()
})
