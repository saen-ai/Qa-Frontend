import { expect } from '@playwright/test'
import { box, button, test, type Rig } from './rig'

// Real input events, as if the owner used the mouse and keyboard in the active tab.
const mouse = (rig: Rig, selector: string) => rig.app.evaluate(async (_e, css) => {
  const { tabs } = (globalThis as any).dhqa
  const wc = tabs.webContents(tabs.activeId())
  const p = await wc.executeJavaScript(`(() => {
    const find = (root) => { for (const el of root.querySelectorAll('*')) { if (el.matches(${JSON.stringify(css)})) return el; if (el.shadowRoot) { const hit = find(el.shadowRoot); if (hit) return hit } } }
    const r = find(document).getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) } })()`)
  wc.sendInputEvent({ type: 'mouseMove', ...p })
  wc.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...p })
  wc.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...p })
}, selector)
const keys = (rig: Rig, text: string) => rig.app.evaluate((_e, t) => {
  const { tabs } = (globalThis as any).dhqa
  const wc = tabs.webContents(tabs.activeId())
  for (const keyCode of t) wc.sendInputEvent({ type: 'char', keyCode })
}, text)
const pick = (rig: Rig) => rig.app.evaluate(() => (globalThis as any).dhqa.control.pick().catch((e: Error) => ({ error: e.message })))
const settle = () => new Promise((r) => setTimeout(r, 400))
const recorded = (rig: Rig) => rig.app.evaluate(() => ((globalThis as any).recorded ?? []).map((s: any) => [s.action, s.target?.name ?? null, s.value ?? null]))

test('picking names a control without pressing it', async ({ rig }) => {
  await rig.open('/lightning.html')
  const found = pick(rig)
  await settle()
  await mouse(rig, '#new')
  expect(await found).toMatchObject({ target: { role: 'button', name: 'New' } })
  await expect(rig.act({ action: 'wait_for', target: box('Last Name'), timeoutMs: 600 })).rejects.toThrow()
})

test('picking works inside shadow roots, drops the required star and reads the value', async ({ rig }) => {
  await rig.open('/lightning.html')
  await rig.act({ action: 'click', target: button('New') })
  await rig.act({ action: 'type', target: box('Last Name'), value: 'Khan' })
  const found = pick(rig)
  await settle()
  await mouse(rig, 'input')
  expect(await found).toMatchObject({ target: { role: 'textbox', name: 'Last Name' }, value: 'Khan' })
})

test('picking one of two equal controls says which', async ({ rig }) => {
  await rig.open('/lightning.html?dupe')
  await rig.act({ action: 'click', target: button('New') })
  await rig.act({ action: 'wait_for', target: box('Last Name') })
  const found = pick(rig)
  await settle()
  await mouse(rig, '[role=dialog] > button')
  expect(await found).toMatchObject({ target: { role: 'button', name: 'Save', nth: 1 } })
})

test('picking plain text gives the text, and a password field gives no value', async ({ rig }) => {
  await rig.open('/lightning.html')
  let found = pick(rig); await settle(); await mouse(rig, 'h1')
  expect(await found).toEqual({ target: null, text: 'Leads', value: null })
  await rig.open('/login.html')
  await rig.act({ action: 'type', target: box('Password'), value: '{{secret.pw}}' })
  found = pick(rig); await settle(); await mouse(rig, '#p')
  expect(await found).toMatchObject({ target: { name: 'Password' }, value: null })
})

test('picking can be cancelled, and is refused on an unapproved site', async ({ rig }) => {
  await rig.open('/lightning.html')
  const found = pick(rig)
  await settle()
  await rig.app.evaluate(() => (globalThis as any).dhqa.control.cancelPick())
  expect(await found).toBeNull()
  await rig.app.evaluate((_e, url) => (globalThis as any).dhqa.policy.remove(new URL(url).host), rig.site)
  expect(await pick(rig)).toMatchObject({ error: expect.stringContaining('not approved') })
})

test('recording writes the steps, across pages, without the password', async ({ rig }) => {
  await rig.open('/login.html')
  await rig.app.evaluate(() => (globalThis as any).dhqa.control.startWatching())
  await mouse(rig, '#u'); await keys(rig, 'qa'); await mouse(rig, '#p'); await keys(rig, 'letmein99'); await mouse(rig, 'button')
  await rig.act({ action: 'wait_for', target: button('New') })
  await mouse(rig, '#new')
  await rig.act({ action: 'wait_for', target: box('Last Name') })
  await mouse(rig, 'input'); await keys(rig, 'Khan')
  await mouse(rig, 'button[role=combobox]'); await settle(); await mouse(rig, '[role=option]')
  await mouse(rig, 'input[type=checkbox]')
  await expect.poll(() => recorded(rig)).toEqual([
    ['type', 'Username', 'qa'], ['type', 'Password', '{{secret.pw}}'], ['click', 'Log In', null],
    ['click', 'New', null], ['type', 'Last Name', 'Khan'], ['select_option', 'Status', 'Open'], ['click', 'Do Not Call', null]
  ])
  expect(JSON.stringify(await rig.app.evaluate(() => (globalThis as any).recorded))).not.toContain('letmein99')
  await rig.app.evaluate(() => (globalThis as any).dhqa.control.stopWatching())
  await mouse(rig, '[role=dialog] > button')
  await settle()
  expect(await recorded(rig)).toHaveLength(7)
})

test('what DHQA does itself is marked on the page but never read back as page text', async ({ rig }) => {
  await rig.open('/lightning.html')
  await rig.act({ action: 'click', target: button('New'), mark: '77' })
  const marks = () => rig.app.evaluate(() => { const { tabs } = (globalThis as any).dhqa; return tabs.webContents(tabs.activeId()).executeJavaScript(`document.querySelectorAll('[data-dhqa-mark]').length`) })
  expect(await marks()).toBe(1)
  expect(await rig.act({ action: 'read_page' })).not.toContain('77')
  await rig.app.evaluate(() => (globalThis as any).dhqa.control.clearMark())
  expect(await marks()).toBe(0)
})

test('recording notices a choice even when the option never gets a click', async ({ rig }) => {
  await rig.open('/lightning.html')
  await rig.act({ action: 'click', target: button('New') })
  await rig.act({ action: 'wait_for', target: box('Last Name') })
  await rig.app.evaluate(() => (globalThis as any).dhqa.control.startWatching())
  await rig.app.evaluate(async () => {
    const { tabs } = (globalThis as any).dhqa
    const wc = tabs.webContents(tabs.activeId())
    const p = await wc.executeJavaScript(`(() => { const r = document.querySelector('[data-label=Salutation]').shadowRoot.querySelector('button').getBoundingClientRect(); return { x: Math.round(r.x + 8), y: Math.round(r.y + 5) } })()`)
    for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) wc.sendInputEvent({ type, button: 'left', clickCount: 1, ...p })
  })
  await settle()
  await rig.app.evaluate(async () => {
    const { tabs } = (globalThis as any).dhqa
    const wc = tabs.webContents(tabs.activeId())
    const p = await wc.executeJavaScript(`(() => { const r = document.querySelector('[data-label=Salutation]').shadowRoot.querySelector('[role=option]').getBoundingClientRect(); return { x: Math.round(r.x + 8), y: Math.round(r.y + 5) } })()`)
    for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) wc.sendInputEvent({ type, button: 'left', clickCount: 1, ...p })
  })
  await expect.poll(() => recorded(rig)).toEqual([['select_option', 'Salutation', 'Open']])
})
