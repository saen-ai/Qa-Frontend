import { expect } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { button, see, test, type Rig } from './rig'

const addFile = (rig: Rig, name: string, text: string) => {
  const path = join(rig.dir, name)
  writeFileSync(path, text)
  return rig.app.evaluate((_e, p) => (globalThis as any).dhqa.files.add(p), path)
}
const upload = (target: object, value: string, more = {}) => ({ action: 'upload_file', target, value, ...more })
/** A real mouse click on something in the page, which may be inside a shadow root. */
const mouse = (rig: Rig, css: string) => rig.app.evaluate(async (_e, selector) => {
  const { tabs } = (globalThis as any).dhqa
  const wc = tabs.webContents(tabs.activeId())
  const p = await wc.executeJavaScript(`(() => { const find = (root) => { for (const el of root.querySelectorAll('*')) { if (el.matches(${JSON.stringify(selector)})) return el; if (el.shadowRoot) { const hit = find(el.shadowRoot); if (hit) return hit } } }
    const r = find(document).getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) } })()`)
  for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) wc.sendInputEvent({ type, button: 'left', clickCount: 1, ...p })
}, css)
const pick = async (rig: Rig, css: string) => {
  const found = rig.app.evaluate(() => (globalThis as any).dhqa.control.pick().catch((e: Error) => ({ error: e.message })))
  await new Promise((r) => setTimeout(r, 400))
  await mouse(rig, css)
  return found
}

test('uploads through a Salesforce-style field, a button and a label', async ({ rig }) => {
  await addFile(rig, 'contract.txt', 'hello')
  await rig.open('/upload.html')
  await rig.act(upload(button('Upload Files'), 'contract.txt'))
  await rig.act(see('salesforce: contract.txt says hello'))
  await rig.act(upload(button('Attach'), 'contract.txt'))
  await rig.act(see('button: contract.txt says hello'))
  await rig.act(upload({ role: 'text', name: 'Choose contract' }, 'contract.txt'))
  await rig.act(see('label: contract.txt says hello'))
})

test('only files the owner chose can be uploaded', async ({ rig }) => {
  await rig.open('/upload.html')
  for (const name of ['/etc/passwd', '../sites.json', 'other.txt']) {
    await expect(rig.act(upload(button('Upload Files'), name))).rejects.toThrow(/not one of your test files/)
  }
})

test('a control that does not take files says so', async ({ rig }) => {
  await addFile(rig, 'a.txt', 'x')
  await rig.open('/basic.html')
  await expect(rig.act(upload(button('Save'), 'a.txt', { timeoutMs: 800 }))).rejects.toThrow('button "Save" did not ask for a file.')
})

test('picking an upload field says it takes a file, however the page hides it', async ({ rig }) => {
  await addFile(rig, 'a.txt', 'x')
  await rig.open('/upload.html')
  for (const css of ['x-files label, label[for=f]', 'label:has(#contract)']) {
    const found: any = await pick(rig, css)
    expect(found).toMatchObject({ file: true })
    await rig.act(upload(found.target, 'a.txt'))
  }
  await rig.act(see('salesforce: a.txt says x'))
  await rig.act(see('label: a.txt says x'))
})

test('recording an upload writes one step with the file name', async ({ rig }) => {
  await addFile(rig, 'a.txt', 'x')
  await rig.open('/upload.html')
  await rig.app.evaluate(() => (globalThis as any).dhqa.control.startWatching())
  // Choosing in the Mac's own file window cannot be automated, so give the page the file the way that window does.
  await rig.app.evaluate(async (_e, path) => {
    const { tabs } = (globalThis as any).dhqa
    const { debugger: cdp } = tabs.webContents(tabs.activeId())
    const { result } = await cdp.sendCommand('Runtime.evaluate', { expression: `document.querySelector('x-files').shadowRoot.querySelector('input')` })
    await cdp.sendCommand('DOM.setFileInputFiles', { objectId: result.objectId, files: [path] })
  }, join(rig.dir, 'a.txt'))
  await expect.poll(() => rig.app.evaluate(() => ((globalThis as any).recorded ?? []).map((s: any) => [s.action, s.target?.name, s.value]))).toEqual([['upload_file', 'Upload Files', 'a.txt']])
})
