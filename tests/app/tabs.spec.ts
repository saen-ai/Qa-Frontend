import { test as base, expect } from '@playwright/test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { startFixtures } from '../fixtures/server'
import { launch, removeDir, tempDir, webPage } from './launch'

const test = base.extend<{ site: string; userData: string }>({
  site: async ({}, use) => { const s = await startFixtures(); await use(s.url); await s.close() },
  userData: async ({}, use) => { const d = tempDir(); await use(d); removeDir(d) }
})

test('open, switch and close tabs', async ({ site, userData }) => {
  const { app, ui } = await launch(userData, `${site}/basic.html`)
  const tabs = ui.getByRole('tab')
  await expect(tabs).toHaveText(['Basic'])
  await ui.getByRole('button', { name: 'New tab' }).click()
  await expect(tabs).toHaveCount(2)
  const address = ui.getByRole('textbox', { name: 'Address' })
  await expect(address).toBeFocused()
  await address.fill(`${site}/links.html`)
  await address.press('Enter')
  await expect(tabs).toHaveText(['Basic', 'Links'])
  await tabs.first().click()
  await expect(address).toHaveValue(`${site}/basic.html`)
  await expect(tabs.first()).toHaveAttribute('aria-selected', 'true')
  await ui.getByRole('button', { name: 'Close Basic' }).click()
  await expect(tabs).toHaveText(['Links'])
  await ui.getByRole('button', { name: 'Close Links' }).click()
  await expect(tabs).toHaveText(['New tab'])
  await app.close()
})

test('a link for a new window opens a tab, and back works', async ({ site, userData }) => {
  const { app, ui } = await launch(userData, `${site}/links.html`)
  const page = await webPage(app, '/links.html')
  await page.getByRole('link', { name: 'Open in a new tab' }).click()
  await expect(ui.getByRole('tab')).toHaveText(['Links', 'Basic'])
  await ui.getByRole('tab', { name: 'Links' }).click()
  await page.getByRole('link', { name: 'Open here' }).click()
  await expect(ui.getByRole('tab')).toHaveText(['Basic', 'Basic'])
  await ui.getByRole('button', { name: 'Back' }).click()
  await expect(ui.getByRole('tab')).toHaveText(['Links', 'Basic'])
  await expect(ui.getByRole('button', { name: 'Back' })).toBeDisabled()
  await app.close()
})

test('web pages get no access to the app', async ({ site, userData }) => {
  const { app } = await launch(userData, `${site}/basic.html`)
  const page = await webPage(app, '/basic.html')
  expect(await page.evaluate(() => [typeof (window as any).require, typeof (window as any).process, typeof (window as any).dhqa]))
    .toEqual(['undefined', 'undefined', 'undefined'])
  await app.close()
})

test('a page that cannot load says so', async ({ userData }) => {
  const { app, ui } = await launch(userData, 'http://127.0.0.1:1/')
  await expect(ui.getByRole('alert')).toContainText('could not be opened')
  await app.close()
})

test('a login that only lasts for the session survives a restart', async ({ site, userData }) => {
  const first = await launch(userData, `${site}/login`)
  await expect(first.ui.getByRole('tab')).toHaveText(['Signed in'])
  await first.app.close()
  const files = readdirSync(userData, { recursive: true, encoding: 'utf8' }).map((f) => join(userData, f)).filter((f) => statSync(f).isFile())
  for (const f of files) expect(readFileSync(f).includes('secret-session'), f).toBe(false)
  const second = await launch(userData, `${site}/whoami`)
  await expect(second.ui.getByRole('tab')).toHaveText(['Signed in'])
  await second.app.close()
})

test('closing the window quits without an error', async ({ site, userData }) => {
  const { app } = await launch(userData, `${site}/basic.html`)
  await webPage(app, '/basic.html')
  const exit = new Promise<number | null>((done) => app.process().once('exit', done))
  await app.evaluate(({ BaseWindow }) => { setTimeout(() => BaseWindow.getAllWindows()[0].close(), 0) })
  expect(await exit).toBe(0)
})

test('a crash after that does not lose the login', async ({ site, userData }) => {
  const first = await launch(userData, `${site}/login`)
  await expect(first.ui.getByRole('tab')).toHaveText(['Signed in'])
  await first.app.close()
  const second = await launch(userData, `${site}/whoami`)
  await expect(second.ui.getByRole('tab')).toHaveText(['Signed in'])
  const gone = new Promise((done) => second.app.process().once('exit', done))
  second.app.process().kill('SIGKILL')
  await gone
  const third = await launch(userData, `${site}/whoami`)
  await expect(third.ui.getByRole('tab')).toHaveText(['Signed in'])
  await third.app.close()
})

test('leaving an unsaved form asks the owner first', async ({ site, userData }) => {
  const { app, ui } = await launch(userData, `${site}/dirty.html`)
  const page = await webPage(app, '/dirty.html')
  await page.getByLabel('Note').click()
  await page.getByLabel('Note').pressSequentially('x')
  const answer = (button: number) => app.evaluate(({ dialog }, b) => {
    dialog.showMessageBoxSync = () => { (globalThis as any).asked = ((globalThis as any).asked ?? 0) + 1; return b }
  }, button)
  const address = ui.getByRole('textbox', { name: 'Address' })
  const go = async () => { await address.fill(`${site}/basic.html`); await address.press('Enter') }
  await answer(1)
  await go()
  await expect.poll(() => app.evaluate(() => (globalThis as any).asked)).toBe(1)
  await expect(ui.getByRole('tab')).toHaveText(['Unsaved'])
  await answer(0)
  await go()
  await expect(ui.getByRole('tab')).toHaveText(['Basic'])
  await app.close()
})
