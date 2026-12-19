import { test as base, expect, chromium, _electron, type ElectronApplication } from '@playwright/test'
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WebSocket } from 'ws'
import { createRequire } from 'node:module'
import { startFixtures } from '../fixtures/server'

type Fixtures = { userData: string; electronApp: ElectronApplication; endpoint: string }
const test = base.extend<Fixtures>({
  userData: async ({}, use) => {
    const dir = mkdtempSync(join(tmpdir(), 'dhqa-'))
    await use(dir)
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  },
  electronApp: async ({ userData }, use) => {
    const site = await startFixtures()
    const app = await _electron.launch({
      args: ['--use-mock-keychain', 'out/main/harness.js'],
      env: { ...process.env, DHQA_USER_DATA: userData, DHQA_URLS: `${site.url}/basic.html?a ${site.url}/basic.html?b` } as Record<string, string>
    })
    await use(app)
    await app.close()
    await site.close()
  },
  endpoint: async ({ electronApp }, use) => {
    await expect.poll(() => electronApp.evaluate(() => (globalThis as any).dhqa?.endpoint), { timeout: 8_000 }).toBeTruthy()
    await use(await electronApp.evaluate(() => (globalThis as any).dhqa.endpoint))
  }
})

/** How the server closes a connection; 'open' if it lets us in. */
const knock = (url: string, headers = {}) => new Promise<string>((done) => {
  const ws = new WebSocket(url, { headers })
  ws.on('open', () => { ws.close(); done('open') })
  ws.on('error', (e) => done(e.message))
})

test('Playwright clicks and types in a tab through the relay', async ({ endpoint }) => {
  const browser = await chromium.connectOverCDP(endpoint)
  const page = browser.contexts()[0].pages()[0]
  await page.getByRole('textbox', { name: 'Last Name' }).fill('Khan')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Saved: Khan')).toBeVisible()
  await browser.close()
})

test('it also works from inside the app, and after reconnecting', async ({ electronApp, endpoint }) => {
  const run = () => electronApp.evaluate(async ({}, url) => {
    const browser = await (globalThis as any).dhqa.chromium.connectOverCDP(url)
    const page = browser.contexts()[0].pages()[0]
    await page.reload()
    await page.getByRole('textbox', { name: 'Last Name' }).fill('Inside')
    await page.getByRole('button', { name: 'Save' }).click()
    const text = await page.locator('#out').textContent()
    await browser.close()
    return text
  }, endpoint)
  expect(await run()).toBe('Saved: Inside')
  expect(await run()).toBe('Saved: Inside')
})

test('controls inside open shadow roots are found by label', async ({ endpoint }) => {
  const browser = await chromium.connectOverCDP(endpoint)
  const page = browser.contexts()[0].pages()[0]
  await page.getByRole('textbox', { name: 'Company' }).fill('Acme')
  await page.getByRole('button', { name: 'Check' }).click()
  await expect(page.getByText('Company is Acme')).toBeVisible()
  await browser.close()
})

test('a wrong secret, a web page origin and a second client are refused', async ({ endpoint }) => {
  const wrong = endpoint.replace(/.$/, (c) => (c === '0' ? '1' : '0'))
  expect(await knock(wrong)).toContain('401')
  expect(await knock(endpoint, { origin: 'https://evil.example' })).toContain('403')
  const browser = await chromium.connectOverCDP(endpoint)
  expect(await knock(endpoint)).toContain('409')
  await browser.close()
})

test('two tabs are controlled separately', async ({ endpoint }) => {
  const browser = await chromium.connectOverCDP(endpoint)
  const pages = browser.contexts()[0].pages()
  expect(pages).toHaveLength(2)
  const a = pages.find((p) => p.url().endsWith('?a'))!
  const b = pages.find((p) => p.url().endsWith('?b'))!
  await Promise.all([
    a.getByRole('textbox', { name: 'Last Name' }).fill('One'),
    b.getByRole('textbox', { name: 'Last Name' }).fill('Two')
  ])
  await a.getByRole('button', { name: 'Save' }).click()
  await expect(a.locator('#out')).toHaveText('Saved: One')
  await expect(b.locator('#out')).toHaveText('')
  await browser.close()
})

for (const entry of ['.', 'out/main/harness.js']) {
  test(`no debugging port is open: ${entry === '.' ? 'the app' : 'while tabs are controlled'}`, async ({ userData }) => {
    test.skip(process.platform === 'win32', 'uses lsof and pgrep')
    const site = await startFixtures()
    const electron = createRequire(import.meta.url)('electron') as unknown as string
    const child = spawn(electron, ['--use-mock-keychain', entry], {
      env: { ...process.env, DHQA_USER_DATA: userData, DHQA_URLS: `${site.url}/basic.html`, DHQA_START_URL: `${site.url}/basic.html` }, stdio: 'ignore'
    })
    const lines = (command: string, args: string[]) => {
      try { return execFileSync(command, args, { encoding: 'utf8' }).split('\n').filter(Boolean) } catch { return [] }
    }
    const children = () => lines('pgrep', ['-P', String(child.pid)])
    try {
      await expect.poll(() => children().length, { timeout: 8_000 }).toBeGreaterThanOrEqual(3) // its pages are running
      const ports = () => lines('lsof', ['-nP', '-a', '-iTCP', '-sTCP:LISTEN', '-Fn', '-p', [child.pid, ...children()].join(',')])
        .filter((l) => l.startsWith('n')).map((l) => l.slice(1))
      if (entry !== '.') await expect.poll(ports, { timeout: 8_000 }).not.toHaveLength(0) // the relay, so the check below is not empty
      for (const address of ports()) {
        expect(address).toMatch(/^127\.0\.0\.1:/)
        for (const path of ['/json/version', '/json/list']) expect((await fetch(`http://${address}${path}`)).ok).toBe(false)
      }
    } finally {
      const gone = new Promise((done) => child.once('exit', done))
      child.kill()
      await gone
      await site.close()
    }
  })
}
