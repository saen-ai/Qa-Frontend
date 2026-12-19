import { test as base, expect, _electron, type ElectronApplication } from '@playwright/test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { startFixtures } from '../fixtures/server'
import { removeDir, tempDir } from './launch'

type Action = Record<string, unknown> & { action: string }
interface Rig {
  app: ElectronApplication; site: string; dir: string
  act(a: Action): Promise<string>
  open(path: string): Promise<string>
  events(): Promise<[string, any][]>
}
const test = base.extend<{ approvalMs: string; rig: Rig }>({
  approvalMs: ['5000', { option: true }],
  rig: async ({ approvalMs }, use) => {
    const site = await startFixtures()
    const dir = tempDir()
    const app = await _electron.launch({
      args: ['--use-mock-keychain', 'out/main/control.js'],
      env: { ...process.env, DHQA_USER_DATA: dir, APPROVAL_MS: approvalMs } as Record<string, string>
    })
    await expect.poll(() => app.evaluate(() => !!(globalThis as any).dhqa)).toBe(true)
    await app.evaluate((_e, url) => {
      const { policy, secrets } = (globalThis as any).dhqa
      policy.approve(url)
      secrets.set('pw', new URL(url).host, 'hunter22')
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
const button = (name: string, extra = {}) => ({ role: 'button', name, ...extra })
const box = (name: string) => ({ role: 'textbox', name })
const see = (expected: string, timeoutMs = 5000) => ({ action: 'check', check: { kind: 'text_visible', expected }, timeoutMs })

test('fills every kind of field and the record keeps them', async ({ rig }) => {
  await rig.open('/lightning.html')
  await rig.act({ action: 'click', target: button('New') })
  await rig.act({ action: 'type', target: box('Last Name'), value: '{{input.last}}', context: { inputs: { last: 'Khan' }, unique: 'u1' } })
  await rig.act({ action: 'select_option', target: { role: 'combobox', name: 'Status' }, value: 'Working' })
  await rig.act({ action: 'select_option', target: { role: 'combobox', name: 'Rating' }, value: 'Hot' })
  await rig.act({ action: 'select_option', target: { role: 'combobox', name: 'Account' }, value: 'Acme' })
  await rig.act({ action: 'type', target: box('Close Date'), value: '12/31/2026' })
  await rig.act({ action: 'click', target: { role: 'checkbox', name: 'Do Not Call' } })
  await rig.act({ action: 'click', target: button('Save') })
  await rig.act(see('Lead was created.'))
  await rig.act({ action: 'reload' })
  await rig.act(see('Status: Working, Hot, Acme, 12/31/2026, true'))
  await rig.act({ action: 'check', check: { kind: 'field_equals', expected: 'Khan', target: box('Last Name') } })
})

test('two matching controls fail and are both described', async ({ rig }) => {
  await rig.open('/lightning.html?dupe')
  await rig.act({ action: 'click', target: button('New') })
  await rig.act({ action: 'wait_for', target: box('Last Name') })
  await expect(rig.act({ action: 'click', target: button('Save') })).rejects.toThrow(/2 controls match "Save".*page.*dialog "New Lead"/)
  await rig.act({ action: 'click', target: button('Save', { nth: 1 }) })
  await rig.act({ action: 'check', check: { kind: 'error_shown', expected: 'Complete this field.' } })
})

test('a missing control is named in plain words', async ({ rig }) => {
  await rig.open('/lightning.html')
  const error = await rig.act({ action: 'click', target: button('Launch'), timeoutMs: 400 }).catch((e) => e.message)
  expect(error).toContain('Could not find button "Launch"')
  expect(error).not.toContain('Call log')
})

test('error_shown does not match ordinary page text', async ({ rig }) => {
  await rig.open('/lightning.html')
  await expect(rig.act({ action: 'check', check: { kind: 'error_shown', expected: 'Leads' }, timeoutMs: 400 })).rejects.toThrow(/No error/)
})

test('an unapproved page cannot even be read', async ({ rig }) => {
  await rig.open('/lightning.html')
  expect(await rig.act({ action: 'read_page' })).toMatch(/^Untrusted page content from 127\.0\.0\.1:\d+:\n[\s\S]*button "New"/)
  await rig.app.evaluate((_e, url) => (globalThis as any).dhqa.policy.remove(new URL(url).host), rig.site)
  await expect(rig.act({ action: 'read_page' })).rejects.toThrow(/not approved/)
  await expect(rig.open('/basic.html')).rejects.toThrow(/not approved/)
})

test('a redirect between two actions refuses the second', async ({ rig }) => {
  await rig.open('/basic.html')
  await rig.app.evaluate(async (_e, url) => {
    const { tabs } = (globalThis as any).dhqa
    await tabs.webContents(tabs.activeId()).loadURL(url.replace('127.0.0.1', 'localhost'))
  }, rig.site + '/basic.html')
  await expect(rig.act({ action: 'click', target: button('Save') })).rejects.toThrow(/localhost.*not approved/)
})

test('a secret goes into a password field only', async ({ rig }) => {
  await rig.open('/login.html?echo')
  await expect(rig.act({ action: 'type', target: box('Username'), value: '{{secret.pw}}' })).rejects.toThrow(/only.*password field/i)
  await expect(rig.act({ action: 'type', target: box('Password'), value: 'plain' })).rejects.toThrow('Use {{secret.NAME}} for password fields')
  await expect(rig.act({ action: 'press_key', value: '{{secret.pw}}' })).rejects.toThrow(/only.*password field/i)
  await rig.act({ action: 'type', target: box('Password'), value: '{{secret.pw}}' })
  expect(await rig.act({ action: 'read_page' })).not.toContain('hunter22')
  await expect(rig.app.evaluate(() => (globalThis as any).dhqa.control.screenshot())).rejects.toThrow(/password field/)
  await rig.act({ action: 'click', target: button('Log In') })
  expect(await rig.act({ action: 'read_page' })).toContain('You typed [secret:pw]')
  const files = readdirSync(rig.dir, { recursive: true, encoding: 'utf8' }).map((f) => join(rig.dir, f)).filter((f) => statSync(f).isFile())
  for (const f of files) expect(readFileSync(f).includes('hunter22'), f).toBe(false)
})

test('a password the owner typed is not read either', async ({ rig }) => {
  await rig.open('/login.html')
  await rig.app.evaluate(() => {
    const { tabs } = (globalThis as any).dhqa
    return tabs.webContents(tabs.activeId()).executeJavaScript(`p.value = 'typed-by-owner'`)
  })
  expect(await rig.act({ action: 'read_page' })).not.toContain('typed-by-owner')
})

test('a code page pauses, then continues when it is gone', async ({ rig }) => {
  await rig.open('/login.html?mfa')
  await rig.act({ action: 'click', target: button('Log In') })
  const next = rig.act({ action: 'click', target: button('New'), timeoutMs: 1500 })
  await expect.poll(async () => (await rig.events()).map(([n]) => n)).toContain('waiting')
  await rig.app.evaluate(() => {
    const { tabs } = (globalThis as any).dhqa
    return tabs.webContents(tabs.activeId()).executeJavaScript(`document.querySelector('button').click()`)
  })
  await next
  expect((await rig.events()).map(([n]) => n)).toEqual(['waiting', 'resumed'])
})

async function openRecord(rig: Rig) {
  await rig.open('/lightning.html')
  await rig.act({ action: 'click', target: button('New') })
  await rig.act({ action: 'type', target: box('Last Name'), value: 'Khan' })
  await rig.act({ action: 'click', target: button('Save') })
  await rig.act({ action: 'wait_for', target: button('Delete') })
}
const answer = (rig: Rig, ok: boolean) => rig.app.evaluate((_e, yes) => {
  const { control, events } = (globalThis as any).dhqa
  control.answer(events.find(([n]: [string]) => n === 'ask')[1].id, yes)
}, ok)

test('Delete waits for an answer, and no means refused', async ({ rig }) => {
  await openRecord(rig)
  const result = rig.act({ action: 'click', target: button('Delete') }).catch((e) => e.message)
  await expect.poll(async () => (await rig.events()).length).toBe(1)
  await answer(rig, false)
  expect(await result).toContain('The owner said no')
  await rig.act({ action: 'wait_for', target: button('Delete') })
})

test('yes lets Delete go ahead', async ({ rig }) => {
  await openRecord(rig)
  const result = rig.act({ action: 'click', target: button('Delete') })
  await expect.poll(async () => (await rig.events()).length).toBe(1)
  await answer(rig, true)
  await result
  await rig.act(see('Record deleted'))
})

test.describe(() => {
  test.use({ approvalMs: '300' })
  test('no answer in time means refused', async ({ rig }) => {
    await openRecord(rig)
    await expect(rig.act({ action: 'click', target: button('Delete') })).rejects.toThrow(/No answer/)
  })
})

test('stop ends a waiting action within a second and blocks new ones', async ({ rig }) => {
  await rig.open('/lightning.html')
  const waiting = rig.act({ action: 'wait_for', value: 'never appears', timeoutMs: 20000 }).catch((e) => e.message)
  await new Promise((r) => setTimeout(r, 300))
  const started = Date.now()
  await rig.app.evaluate(() => (globalThis as any).dhqa.control.stop())
  expect(await waiting).toContain('Stopped')
  expect(Date.now() - started).toBeLessThan(1000)
  await expect(rig.act({ action: 'read_page' })).rejects.toThrow(/Stopped/)
  await rig.app.evaluate(() => (globalThis as any).dhqa.control.allow())
  await rig.act({ action: 'read_page' })
})

test('only successful actions are recorded, with placeholders kept', async ({ rig }) => {
  await rig.app.evaluate(() => (globalThis as any).dhqa.control.startRecording({ last: 'Khan' }))
  await rig.open('/lightning.html')
  await rig.act({ action: 'click', target: button('Nope'), timeoutMs: 300 }).catch(() => {})
  await rig.act({ action: 'click', target: button('New') })
  await rig.act({ action: 'read_page' })
  await rig.act({ action: 'type', target: box('Last Name'), value: '{{input.last}}' })
  const steps = await rig.app.evaluate(() => (globalThis as any).dhqa.control.finishRecording())
  expect(steps).toMatchObject([
    { id: 's1', action: 'open_page' }, { id: 's2', action: 'click' }, { id: 's3', action: 'type', value: '{{input.last}}' }
  ])
})

test('keeps working in its own tab when the owner switches away', async ({ rig }) => {
  await rig.open('/lightning.html')
  await rig.app.evaluate((_e, url) => (globalThis as any).dhqa.tabs.open(url), rig.site + '/basic.html')
  await rig.act({ action: 'click', target: button('New') })
  await rig.act({ action: 'type', target: box('Last Name'), value: 'Behind' })
  await rig.act({ action: 'check', check: { kind: 'field_equals', expected: 'Behind', target: box('Last Name') } })
})

test('closing the working tab is reported', async ({ rig }) => {
  await rig.open('/lightning.html')
  const waiting = rig.act({ action: 'wait_for', value: 'never', timeoutMs: 20000 }).catch((e) => e.message)
  await new Promise((r) => setTimeout(r, 300))
  await rig.app.evaluate(() => { const { tabs } = (globalThis as any).dhqa; tabs.close(tabs.activeId()) })
  expect(await waiting).toContain('tab was closed')
})
