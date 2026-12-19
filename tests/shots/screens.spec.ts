import { test } from '@playwright/test'
import { join } from 'node:path'
import { launch, removeDir, tempDir, webPage } from '../app/launch'
import { startFixtures } from '../fixtures/server'

const shots = process.env.SHOTS ?? 'test-results'

// The web page is a separate layer, so each picture is the screens plus the page placed where it really sits.
test('designer', async () => {
  const site = await startFixtures()
  const dir = tempDir()
  const { app, ui } = await launch(dir, `${site.url}/lightning.html`)
  await webPage(app, '/lightning.html')
  const shot = async (name: string) => {
    const { view, data } = await app.evaluate(async ({ webContents, BaseWindow }) => {
      const win = BaseWindow.getAllWindows()[0]
      const view = win.contentView.children.at(-1) as Electron.WebContentsView
      const isPage = view.webContents.getURL().startsWith('http') && view.getVisible()
      return { view: isPage ? view.getBounds() : null, data: isPage ? (await webContents.fromId(view.webContents.id)!.capturePage()).toDataURL() : '' }
    })
    await ui.evaluate(([b, src]) => {
      document.getElementById('shot')?.remove()
      if (!b) return
      const img = Object.assign(document.createElement('img'), { id: 'shot', src })
      Object.assign(img.style, { position: 'fixed', left: `${b.x}px`, top: `${b.y}px`, width: `${b.width}px`, height: `${b.height}px` })
      document.body.append(img)
      return img.decode()
    }, [view, data] as const)
    await ui.screenshot({ path: join(shots, `${name}.png`) })
    await ui.evaluate(() => document.getElementById('shot')?.remove())
  }
  await ui.getByRole('button', { name: /Approve site/ }).click()
  const make = async (name: string, about: string) => {
    await ui.getByRole('button', { name: 'New workflow' }).click({ timeout: 15_000 })
    await ui.getByRole('textbox', { name: 'Name for the new workflow' }).fill(name)
    await ui.getByRole('button', { name: 'Create', exact: true }).click()
    await ui.getByRole('textbox', { name: 'What this workflow does' }).fill(about)
  }
  const add = async (action: string, fields: Record<string, string> = {}) => {
    await ui.getByRole('button', { name: 'Add step', exact: true }).click()
    const form = ui.locator('.step-editor')
    await form.getByLabel('Do', { exact: true }).selectOption({ label: action })
    for (const [label, value] of Object.entries(fields)) {
      const f = form.getByLabel(label, { exact: true })
      if (await f.evaluate((n) => n instanceof HTMLSelectElement)) await f.selectOption({ label: value })
      else await f.fill(value)
    }
  }
  const run = async (words: string) => { await ui.getByRole('button', { name: 'Run', exact: true }).click(); await ui.getByText(`Last run: ${words}`).waitFor({ timeout: 15_000 }) }
  await make('create lead', 'Creates a Lead and checks it saved')
  await ui.getByRole('button', { name: 'Use this page' }).click()
  await ui.getByRole('button', { name: 'Add an input with dummy data' }).click()
  const name = ui.getByRole('textbox', { name: 'Input name' })
  await name.fill('last_name'); await name.press('Enter')
  await ui.getByRole('textbox', { name: 'Dummy value for last_name' }).fill('Khan')
  await add('Click', { Control: 'New' })
  await add('Choose from a list', { Control: 'Status', Kind: 'combobox', Option: 'Working' })
  await add('Click', { Control: 'Save' })
  await add('Wait for something', { 'Wait for': 'A control', Control: 'Delete', 'Give it': '1' })
  await add('Check something', { 'Check that': 'A field has the value', Control: 'Last Name', Value: '{{input.last_name}} {{unique}}' })
  await run('Failed.')
  await shot('failed')
  await ui.locator('.step-text').nth(0).click()
  await ui.getByRole('button', { name: 'Add step below' }).click()
  const form = ui.locator('.step-editor')
  await form.getByLabel('Do', { exact: true }).selectOption({ label: 'Type into a field' })
  await form.getByLabel('Control').fill('Last Name')
  await form.getByLabel('Kind').selectOption('textbox')
  await form.getByLabel('Text', { exact: true }).fill('{{input.last_name}} {{unique}}')
  await shot('editing')
  await ui.getByRole('combobox', { name: 'Speed' }).selectOption('Slowest')
  await ui.getByRole('button', { name: 'Run', exact: true }).click()
  await ui.locator('.activity', { hasText: 'type into' }).waitFor({ timeout: 15_000 })
  await ui.waitForTimeout(700)
  await shot('slow')
  await ui.getByRole('combobox', { name: 'Speed' }).selectOption('Fast')
  await ui.getByText('Last run: Passed.').waitFor({ timeout: 15_000 })
  await shot('passed')
  await ui.getByRole('button', { name: 'Publish', exact: true }).click()
  await ui.getByRole('button', { name: 'All workflows' }).click()
  await make('slow one', 'Waits for something that never shows up')
  await add('Click', { Control: 'Delete' })
  await add('Check something', { Text: 'Never' })
  await ui.getByRole('button', { name: 'Run', exact: true }).click()
  await ui.locator('.activity').waitFor()
  await shot('running')
  await ui.locator('.activity').getByRole('button', { name: 'Stop' }).click()
  await ui.locator('.activity').getByRole('button', { name: 'Stop' }).waitFor({ state: 'detached' })
  await ui.getByRole('button', { name: 'All workflows' }).click()
  await ui.getByRole('button', { name: 'New tab' }).click()
  await shot('home')
  await ui.getByRole('button', { name: 'Settings' }).click()
  await shot('settings')
  await app.close()
  await site.close()
  removeDir(dir)
})
