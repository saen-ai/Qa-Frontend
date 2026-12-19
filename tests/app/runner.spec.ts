import { expect } from '@playwright/test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { box, button, test, type Rig } from './rig'

const click = (name: string) => ({ action: 'click', target: button(name) })
const check = (kind: string, expected: string, extra = {}) => ({ action: 'check', check: { kind, expected, ...extra }, timeout_ms: 1500 })
const type = (name: string, value: string) => ({ action: 'type', target: box(name), value })
const CREATE = [
  click('New'), type('Last Name', '{{input.last_name}} {{unique}}'), click('Save'),
  check('text_visible', 'Lead was created.'), { action: 'reload' },
  check('field_equals', '{{input.last_name}} {{unique}}', { target: box('Last Name') }),
  { action: 'save_output', output: 'lead_url', value: 'url' }, { action: 'save_output', output: 'last_name', target: box('Last Name') }
]
const workflow = (rig: Rig, steps: object[], start = '/lightning.html') => ({
  id: 'w1', version: 2, status: 'draft', name: 'create_lead', description: 'Creates a Lead', start_url: rig.site + start,
  inputs: [{ name: 'last_name', description: '' }], outputs: [], steps: steps.map((s, i) => ({ id: `s${i + 1}`, ...s }))
})
const start = (rig: Rig, wf: object, id = 'r1', options = {}) => rig.app.evaluate((_e, [w, i, o]) =>
  (globalThis as any).dhqa.runner.start(w, { last_name: 'Khan' }, i, o), [wf, id, options] as const)
const get = (rig: Rig, id = 'r1') => rig.app.evaluate((_e, i) => (globalThis as any).dhqa.runner.get(i), id)
async function finish(rig: Rig, id = 'r1') {
  await expect.poll(async () => (await get(rig, id)).status, { timeout: 15_000 }).not.toMatch(/running|waiting/)
  return get(rig, id)
}
const statuses = (r: any) => r.steps.map((s: any) => s.status)

test('create lead passes, returns outputs and writes a report', async ({ rig }) => {
  expect((await start(rig, workflow(rig, CREATE))).status).toBe('running')
  const r = await finish(rig)
  expect(r).toMatchObject({ status: 'passed', error: null, workflow_id: 'w1', version: 2 })
  expect(r.outputs.lead_url).toMatch(/record=L\d+/)
  expect(r.outputs.last_name).toMatch(/^Khan \w+$/)
  for (const f of ['report.html', 'result.json', 'step-s6.png']) expect(existsSync(join(rig.dir, 'reports', 'r1', f)), f).toBe(true)
  expect(r.report_path).toBe(join(rig.dir, 'reports', 'r1', 'report.html'))
})

test('{{unique}} is the same within a run and different between runs', async ({ rig }) => {
  await start(rig, workflow(rig, CREATE)); const a = await finish(rig)
  await start(rig, workflow(rig, CREATE), 'r2'); const b = await finish(rig, 'r2')
  expect([a.status, b.status]).toEqual(['passed', 'passed'])
  expect(a.outputs.last_name).not.toBe(b.outputs.last_name)
})

test('a false success message fails', async ({ rig }) => {
  await start(rig, workflow(rig, CREATE, '/lightning.html?lie'))
  const r = await finish(rig)
  expect(r.status).toBe('failed')
  expect(statuses(r)).toEqual(['passed', 'passed', 'passed', 'passed', 'passed', 'failed', 'skipped', 'skipped'])
})

test('a missing Last Name fails with the page\'s own message', async ({ rig }) => {
  await start(rig, workflow(rig, [click('New'), click('Save'), check('text_visible', 'Lead was created.')]))
  const r = await finish(rig)
  expect(r.status).toBe('failed')
  expect(r.error).toContain('Complete this field.')
})

test('the same steps pass when that error is expected', async ({ rig }) => {
  await start(rig, workflow(rig, [click('New'), click('Save'), check('error_shown', 'Complete this field.')]))
  expect((await finish(rig)).status).toBe('passed')
})

test('a login page in the middle means signed out, not failed', async ({ rig }) => {
  await start(rig, workflow(rig, [{ ...click('New'), timeout_ms: 400 }], '/login.html'))
  const r = await finish(rig)
  expect(r).toMatchObject({ status: 'could_not_run' })
  expect(r.error).toContain('signed out')
})

test('a login workflow pauses for a code, then passes', async ({ rig }) => {
  await start(rig, workflow(rig, [type('Username', 'qa'), type('Password', '{{secret.pw}}'), click('Log In'), { action: 'wait_for', target: button('New'), timeout_ms: 1000 }, check('url_contains', 'lightning')], '/login.html?mfa'))
  await expect.poll(async () => (await get(rig)).status, { timeout: 10_000 }).toBe('waiting_for_human')
  await rig.app.evaluate(() => { const { tabs } = (globalThis as any).dhqa; return tabs.webContents(tabs.activeId()).executeJavaScript(`document.querySelector('button').click()`) })
  expect((await finish(rig)).status).toBe('passed')
  expect(readFileSync(join(rig.dir, 'reports', 'r1', 'result.json'), 'utf8')).not.toContain('hunter22')
})

test('an unapproved start page could not run', async ({ rig }) => {
  await start(rig, { ...workflow(rig, CREATE), start_url: 'https://example.com/' })
  const r = await finish(rig)
  expect(r.status).toBe('could_not_run')
  expect(r.error).toContain('not approved')
  expect(new Set(statuses(r))).toEqual(new Set(['skipped']))
})

const FOREVER = [{ action: 'wait_for', value: 'never appears', timeout_ms: 20_000 }, check('text_visible', 'x')]
const begun = (rig: Rig) => expect.poll(() => rig.app.evaluate(() => (globalThis as any).dhqa.tabs.list()[0].title)).toBe('Leads')

test('closing the tab ends the run as could_not_run', async ({ rig }) => {
  await start(rig, workflow(rig, FOREVER)); await begun(rig)
  await rig.app.evaluate(() => { const { tabs } = (globalThis as any).dhqa; tabs.close(tabs.activeId()) })
  expect(await finish(rig)).toMatchObject({ status: 'could_not_run' })
})

test('stop ends as stopped, and nothing starts until the owner allows it', async ({ rig }) => {
  await start(rig, workflow(rig, FOREVER)); await begun(rig)
  await rig.app.evaluate(() => (globalThis as any).dhqa.control.stop())
  expect((await finish(rig)).status).toBe('stopped')
  await expect(start(rig, workflow(rig, CREATE), 'r2')).rejects.toThrow(/Stopped/)
  await rig.app.evaluate(() => (globalThis as any).dhqa.control.allow())
  await start(rig, workflow(rig, CREATE), 'r3')
  expect((await finish(rig, 'r3')).status).toBe('passed')
})

test('a second run while one is active is refused, and so are odd run IDs', async ({ rig }) => {
  await start(rig, workflow(rig, FOREVER))
  await expect(start(rig, workflow(rig, CREATE), 'r2')).rejects.toThrow(/already running/)
  await expect(start(rig, workflow(rig, CREATE), '../x')).rejects.toThrow(/run ID/)
})

const LOGIN = [type('Username', '{{input.user}}'), type('Password', '{{secret.pw}}'), click('Log In'), check('url_contains', 'lightning'), { action: 'save_output', output: 'home', value: 'url' }]
const inner = (rig: Rig, steps: object[] = LOGIN) => ({ ...workflow(rig, steps, '/login.html'), id: 'in', name: 'log_in', inputs: [{ name: 'user', description: '', default: 'qa' }] })

test('a workflow can run another one and use its outputs', async ({ rig }) => {
  const wf = { ...workflow(rig, [{ action: 'run_workflow', workflow_id: 'in', inputs: { user: 'qa-{{input.last_name}}' } }, { action: 'open_page', value: '{{output.home}}' }, ...CREATE]), start_url: null }
  await start(rig, wf, 'r1', { library: { in: inner(rig) } })
  const r = await finish(rig)
  expect(r.status).toBe('passed')
  expect(r.steps).toHaveLength(10)
  expect(r.outputs.home).toContain('lightning.html')
})

test('a failure inside a reused workflow says where', async ({ rig }) => {
  const wf = workflow(rig, [{ action: 'run_workflow', workflow_id: 'in' }, check('text_visible', 'x')])
  await start(rig, wf, 'r1', { library: { in: inner(rig, [type('Password', '{{secret.pw}}'), { ...click('Nope'), timeout_ms: 300 }]) } })
  const r = await finish(rig)
  expect(r.error).toMatch(/In log_in, Click button "Nope": Could not find/)
  expect(statuses(r)).toEqual(['failed', 'skipped'])
})

test('steps that are turned off are skipped, and a range runs only its own steps', async ({ rig }) => {
  await start(rig, workflow(rig, [{ ...click('Nope'), disabled: true }, click('New'), type('Last Name', 'A'), click('Save')]), 'r1', { to: 's3' })
  const first = await finish(rig)
  expect([first.status, statuses(first)]).toEqual(['passed', ['skipped', 'passed', 'passed']])
  await start(rig, workflow(rig, [click('New'), type('Last Name', 'B'), click('Nope')]), 'r2', { from: 's2', to: 's2' })
  const second = await finish(rig, 'r2') // the form is still open: a range does not go back to the start page
  expect([second.status, second.steps.map((s: any) => s.step_id)]).toEqual(['passed', ['s2']])
})
