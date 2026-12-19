import { test as base, expect, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { existsSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { backendDir } from '../../scripts/backend-dir.mjs'
import { startFixtures } from '../fixtures/server'
import { launch, removeDir, tempDir, webPage } from './launch'

interface Desk { app: ElectronApplication; ui: Page; site: string; dir: string }
const test = base.extend<{ desk: Desk }>({
  desk: async ({}, use) => {
    const site = await startFixtures()
    const dir = tempDir()
    const { app, ui } = await launch(dir, `${site.url}/lightning.html`)
    await webPage(app, '/lightning.html')
    await ui.getByRole('button', { name: 'New workflow' }).waitFor({ timeout: 15_000 })
    await use({ app, ui, site: site.url, dir })
    await app.close()
    await site.close()
    removeDir(dir)
  }
})

test.skip(!existsSync(backendDir(join(import.meta.dirname, '../..'))), 'needs the backend repo beside this one')

async function create(ui: Page, name = 'create lead') {
  await ui.getByRole('button', { name: 'New workflow' }).click()
  await ui.getByRole('textbox', { name: 'Name for the new workflow' }).fill(name)
  await ui.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(ui.getByRole('textbox', { name: 'Workflow name' })).toHaveValue(name.replaceAll(' ', '_'))
}
const approve = (ui: Page) => ui.getByRole('button', { name: /Approve site/ }).click()
const steps = (ui: Page) => ui.locator('.step-text')
const saved = (ui: Page) => expect(ui.getByText(/Saved\./)).toBeVisible()

/** Adds a step and fills in its form by label. */
async function add(ui: Page, action: string, fields: Record<string, string> = {}) {
  await ui.getByRole('button', { name: 'Add step', exact: true }).click()
  const form = ui.locator('.step-editor')
  await form.getByLabel('Do', { exact: true }).selectOption({ label: action })
  for (const [label, value] of Object.entries(fields)) {
    const field = form.getByLabel(label, { exact: true })
    if (await field.evaluate((n) => n instanceof HTMLSelectElement)) await field.selectOption({ label: value })
    else await field.fill(value)
  }
}
/** Clicks something in the web page with a real mouse event. */
async function clickPage({ app, site }: Desk, selector: string) {
  await app.evaluate(async ({ webContents }, [origin, css]) => {
    const wc = webContents.getAllWebContents().find((w) => w.getURL().startsWith(origin))!
    const p = await wc.executeJavaScript(`(() => { const find = (root) => { for (const el of root.querySelectorAll('*')) { if (el.matches(${JSON.stringify(css)})) return el; if (el.shadowRoot) { const hit = find(el.shadowRoot); if (hit) return hit } } }
      const r = find(document).getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) } })()`)
    for (const type of ['mouseMove', 'mouseDown', 'mouseUp'] as const) wc.sendInputEvent({ type, button: 'left', clickCount: 1, ...p })
  }, [site, selector] as const)
}
const result = (ui: Page, text: string) => expect(ui.getByText(`Last run: ${text}`)).toBeVisible({ timeout: 15_000 })

async function buildCreateLead(desk: Desk) {
  const { ui } = desk
  await create(ui)
  await ui.getByRole('button', { name: 'Use this page' }).click()
  await ui.getByRole('button', { name: 'Add an input with dummy data' }).click()
  const name = ui.getByRole('textbox', { name: 'Input name' })
  await name.fill('Last Name'); await name.press('Enter')
  await ui.getByRole('textbox', { name: 'Dummy value for last_name' }).fill('Khan')
  await add(ui, 'Click', { Control: 'New' })
  await add(ui, 'Type into a field', { Control: 'Last Name', Kind: 'textbox', Text: '{{input.last_name}}' })
  await add(ui, 'Click', { Control: 'Save' })
  await add(ui, 'Wait for something', { 'Wait for': 'A control', Control: 'Delete' })
  await add(ui, 'Reload the page')
  await add(ui, 'Check something', { 'Check that': 'A field has the value', Control: 'Last Name', Value: '{{input.last_name}}' })
  await add(ui, 'Save a value for later', { 'Call it': 'lead url' })
  await saved(ui)
}

test('design a workflow by hand, run it, publish it, and find it again after a restart', async ({ desk }) => {
  const { ui } = desk
  await approve(ui)
  await buildCreateLead(desk)
  await expect(steps(ui)).toHaveText(['Click New', 'Type last_name into Last Name', 'Click Save', 'Wait for Delete', 'Reload the page', 'Check that Last Name is last_name', 'Save the page address as lead_url'])
  const publish = ui.getByRole('button', { name: 'Publish', exact: true })
  await expect(publish).toBeDisabled()
  await ui.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(ui.locator('.activity')).toContainText('DHQA is working on step')
  await result(ui, 'Passed.')
  await expect(ui.locator('.step[data-state=passed]')).toHaveCount(7)
  await publish.click()
  await expect(ui.getByText('Version 1, published.')).toBeVisible()
  await ui.getByRole('button', { name: 'View report' }).click()
  await expect(ui.getByRole('tab', { name: 'create_lead: Passed' })).toBeVisible()
  await ui.getByRole('button', { name: 'All workflows' }).click()
  await expect(ui.getByRole('img', { name: '1 of the last 1 runs passed' })).toBeVisible()
  await desk.app.close()
  const again = await launch(desk.dir)
  desk.app = again.app
  await again.ui.getByRole('button', { name: /create_lead/ }).first().click({ timeout: 15_000 })
  await expect(steps(again.ui)).toHaveCount(7)
  await expect(again.ui.getByText('Version 1, published.')).toBeVisible()
})

test('a failed step says why, and editing afterwards makes a new version', async ({ desk }) => {
  const { ui } = desk
  await approve(ui)
  await create(ui)
  await ui.getByRole('button', { name: 'Use this page' }).click()
  await add(ui, 'Click', { Control: 'New' })
  await add(ui, 'Click', { Control: 'Save' })
  await add(ui, 'Check something', { Text: 'Lead was created.', 'Give it': '1' })
  await ui.getByRole('button', { name: 'Run', exact: true }).click()
  await result(ui, 'Failed.')
  await expect(ui.locator('.step').nth(2).getByRole('alert')).toContainText('Complete this field.')
  await ui.locator('.step-editor').getByLabel('Check that').selectOption({ label: 'An error says' })
  await ui.locator('.step-editor').getByLabel('Text', { exact: true }).fill('Complete this field.')
  await expect(ui.getByText('Version 2, draft. Saved.')).toBeVisible()
  await ui.getByRole('button', { name: 'Run', exact: true }).click()
  await result(ui, 'Passed.')
  await ui.getByRole('button', { name: 'History' }).click()
  await expect(ui.getByRole('button', { name: 'Go back to this' })).toHaveCount(1)
})

test('pick on page fills in the step', async ({ desk }) => {
  const { ui } = desk
  await approve(ui)
  await create(ui)
  await ui.getByRole('button', { name: 'Add step', exact: true }).click()
  await ui.getByRole('button', { name: 'Pick on page' }).click()
  await expect(ui.locator('.activity')).toContainText('Click something on the page')
  await ui.waitForTimeout(400)
  await clickPage(desk, '#new')
  await expect(steps(ui)).toHaveText(['Click New'])
  await expect(ui.locator('.activity')).toHaveCount(0)
})

test('pick explains itself on a site that is not approved', async ({ desk }) => {
  await create(desk.ui)
  await desk.ui.getByRole('button', { name: 'Add step', exact: true }).click()
  await desk.ui.getByRole('button', { name: 'Pick on page' }).click()
  await expect(desk.ui.getByRole('alert')).toContainText('not approved')
})

test('record writes steps that then run', async ({ desk }) => {
  const { ui, app } = desk
  await approve(ui)
  await create(ui)
  await ui.getByRole('button', { name: 'Record', exact: true }).click()
  await expect(ui.locator('.activity')).toContainText('Recording')
  await clickPage(desk, '#new')
  await ui.waitForTimeout(400)
  await clickPage(desk, 'input')
  await app.evaluate(({ webContents }, origin) => {
    const wc = webContents.getAllWebContents().find((w) => w.getURL().startsWith(origin))!
    for (const keyCode of 'Khan') wc.sendInputEvent({ type: 'char', keyCode })
  }, desk.site)
  await clickPage(desk, '[role=dialog] > button')
  await expect(steps(ui)).toHaveText(['Click New', 'Type Khan into Last Name', 'Click Save'])
  await ui.locator('.activity').getByRole('button', { name: 'Stop recording' }).click()
  await expect(ui.getByLabel('Start page')).toHaveValue(/lightning\.html/)
  await add(ui, 'Check something', { Text: 'Status:' })
  await ui.getByRole('button', { name: 'Run', exact: true }).click()
  await result(ui, 'Passed.')
})

test('reorder, duplicate, turn off, delete and undo', async ({ desk }) => {
  const { ui } = desk
  await create(ui)
  for (const name of ['One', 'Two', 'Three']) await add(ui, 'Click', { Control: name })
  const order = (...names: string[]) => expect(steps(ui)).toHaveText(names.map((n) => `Click ${n}`))
  await ui.getByRole('button', { name: 'Move up' }).click()
  await order('One', 'Three', 'Two')
  await ui.locator('.step').nth(2).hover()
  await ui.locator('.step').nth(2).locator('.grip').dragTo(ui.locator('.step').nth(0))
  await order('Two', 'One', 'Three')
  await ui.getByRole('button', { name: 'Duplicate' }).click()
  await order('Two', 'One', 'Three', 'Three')
  await ui.getByRole('button', { name: 'Turn off' }).click()
  await expect(ui.locator('.step[data-off]')).toHaveCount(1)
  await ui.getByRole('button', { name: 'Delete', exact: true }).click()
  await order('Two', 'One', 'Three')
  await ui.getByRole('button', { name: 'Undo' }).click()
  await order('Two', 'One', 'Three', 'Three')
})

test('run one step on its own without changing the version to tested', async ({ desk }) => {
  const { ui } = desk
  await approve(ui)
  await create(ui)
  await add(ui, 'Click', { Control: 'New' })
  await ui.getByRole('button', { name: 'Run only step 1' }).click()
  await expect(ui.locator('.step[data-state=passed]')).toHaveCount(1)
  await expect(ui.getByText('Version 1, draft.')).toBeVisible()
})

test('use one workflow inside another', async ({ desk }) => {
  const { ui } = desk
  await approve(ui)
  await create(ui, 'open form')
  await ui.getByRole('button', { name: 'Use this page' }).click()
  await add(ui, 'Click', { Control: 'New' })
  await add(ui, 'Check something', { 'Check that': 'A field has the value', Control: 'Last Name', Value: '' })
  await ui.getByRole('button', { name: 'Run', exact: true }).click()
  await result(ui, 'Passed.')
  await ui.getByRole('button', { name: 'Publish', exact: true }).click()
  await ui.getByRole('button', { name: 'All workflows' }).click()
  await create(ui, 'type name')
  await add(ui, 'Run another workflow', { Workflow: 'open_form' })
  await add(ui, 'Type into a field', { Control: 'Last Name', Kind: 'textbox', Text: 'Khan' })
  await add(ui, 'Check something', { 'Check that': 'A field has the value', Control: 'Last Name', Value: 'Khan' })
  await ui.getByRole('button', { name: 'Run', exact: true }).click()
  await result(ui, 'Passed.')
})

test('unfinished steps are listed and Run stays off', async ({ desk }) => {
  const { ui } = desk
  await create(ui)
  await ui.getByRole('button', { name: 'Add step', exact: true }).click()
  await ui.getByText('2 things to fix before it can run').click()
  await expect(ui.getByText('Step 1: choose a control')).toBeVisible()
  await expect(ui.getByRole('button', { name: 'Run', exact: true })).toBeDisabled()
})

test('a saved password can be used but never seen again', async ({ desk }) => {
  const { ui } = desk
  await approve(ui)
  await ui.getByRole('button', { name: 'Settings' }).click()
  await ui.getByLabel('Name', { exact: true }).fill('SF password')
  await ui.getByLabel('Password', { exact: true }).fill('hunter22-x')
  await ui.getByRole('button', { name: 'Save password' }).click()
  await expect(ui.getByText('sf_password')).toBeVisible()
  expect(await ui.content()).not.toContain('hunter22-x')
  await ui.getByRole('button', { name: 'Workflows' }).click()
  await create(ui, 'log in')
  await add(ui, 'Type into a field', { Control: 'Password', Kind: 'textbox' })
  const insert: Locator = ui.locator('.step-editor').getByLabel('Insert a value')
  await insert.selectOption({ label: 'sf_password' })
  await expect(steps(ui)).toHaveText(['Type sf_password into Password'])
})

test('stop ends a run from the bar', async ({ desk }) => {
  const { ui } = desk
  await approve(ui)
  await create(ui)
  await add(ui, 'Check something', { Text: 'never there', 'Give it': '60' })
  await ui.getByRole('button', { name: 'Run', exact: true }).click()
  await ui.locator('.activity').getByRole('button', { name: 'Stop' }).click()
  await result(ui, 'Stopped.')
  await expect(ui.locator('.activity')).toHaveCount(0)
})

test('running a step while picking cancels the pick instead of getting stuck', async ({ desk }) => {
  const { ui } = desk
  await approve(ui)
  await create(ui)
  await add(ui, 'Click', { Control: 'New' })
  await ui.getByRole('button', { name: 'Pick on page' }).click()
  await expect(ui.locator('.activity')).toContainText('Click something on the page')
  await ui.waitForTimeout(400)
  await ui.getByRole('button', { name: 'Run only step 1' }).click()
  await expect(ui.locator('.step[data-state=passed]')).toHaveCount(1)
  await expect(ui.locator('.activity')).toHaveCount(0)
})

test('the speed can be changed during a run, is remembered, and the bar says what is happening', async ({ desk }) => {
  const { ui } = desk
  await approve(ui)
  await create(ui)
  await ui.getByRole('button', { name: 'Use this page' }).click()
  await add(ui, 'Click', { Control: 'New' })
  await add(ui, 'Check something', { 'Check that': 'A field has the value', Control: 'Last Name', Value: '' })
  const speed = ui.getByRole('combobox', { name: 'Speed' })
  await speed.selectOption('Slowest')
  await ui.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(ui.locator('.activity')).toContainText('step 1 of 2: click "New"')
  await speed.selectOption('Fast')
  await result(ui, 'Passed.')
  await speed.selectOption('Slow')
  await ui.getByRole('button', { name: 'All workflows' }).click()
  await ui.getByRole('button', { name: /create_lead/ }).first().click()
  await expect(ui.getByRole('combobox', { name: 'Speed' }).locator('option:checked')).toHaveText('Slow')
})

test('upload a file from this computer, even after the original is gone', async ({ desk }) => {
  const { ui, app, site, dir } = desk
  const original = join(dir, 'contract.txt')
  writeFileSync(original, 'hello')
  await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }) }, original)
  await approve(ui)
  await create(ui, 'attach file')
  await ui.getByLabel('Start page').fill(`${site}/upload.html`)
  await add(ui, 'Upload a file', { Control: 'Upload Files' })
  await ui.getByRole('button', { name: 'From this computer' }).click()
  await expect(steps(ui)).toHaveText(['Upload contract.txt with Upload Files'])
  rmSync(original)
  await add(ui, 'Check something', { Text: 'contract.txt says hello' })
  await ui.getByRole('button', { name: 'Run', exact: true }).click()
  await result(ui, 'Passed.')
  await ui.getByRole('button', { name: 'Settings' }).click()
  await ui.locator('.line', { hasText: 'contract.txt' }).getByRole('button', { name: 'Remove' }).click()
  await ui.getByRole('button', { name: 'Workflows' }).click()
  await ui.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(ui.getByRole('alert').last()).toContainText('step 1: choose the file "contract.txt" first')
})
