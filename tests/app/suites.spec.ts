import { test as base, expect, type Page } from '@playwright/test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { backendDir } from '../../scripts/backend-dir.mjs'
import { startFixtures } from '../fixtures/server'
import { launch, removeDir, tempDir, webPage } from './launch'

const test = base.extend<{ desk: { ui: Page; site: string } }>({
  desk: async ({}, use) => {
    const site = await startFixtures()
    const dir = tempDir()
    const { app, ui } = await launch(dir, `${site.url}/lightning.html`)
    await webPage(app, '/lightning.html')
    await ui.getByRole('button', { name: 'New workflow' }).waitFor({ timeout: 15_000 })
    await ui.getByRole('button', { name: /Approve site/ }).click()
    await use({ ui, site: site.url })
    await app.close()
    await site.close()
    removeDir(dir)
  }
})

test.skip(!existsSync(backendDir(join(import.meta.dirname, '../..'))), 'needs the backend repo beside this one')

const step = (action: string, more: object) => ({ action, ...more })
const click = (name: string) => step('click', { target: { role: 'button', name }, timeout_ms: 1500 })
const shows = (expected: string, timeout_ms = 1500) => step('check', { check: { kind: 'text_visible', expected }, timeout_ms })
const url = (output: string) => step('save_output', { output, value: 'url' })
const NAME = { role: 'textbox', name: 'Last Name' }

/** Puts workflows straight into the library as published, without designing each one by hand. */
async function publish(ui: Page, site: string, list: { name: string; start?: string; inputs?: object[]; steps: object[] }[]) {
  await ui.evaluate(async ([origin, all]) => {
    const { request } = (window as any).dhqa.backend
    for (const { name, start, inputs = [], steps } of all as any[]) {
      const outputs = steps.filter((s: any) => s.output).map((s: any) => ({ name: s.output, description: '' }))
      const w = await request('POST', '/workflows', { name, description: '', start_url: start === undefined ? null : origin + start, inputs, outputs, steps: steps.map((s: any, i: number) => ({ id: `s${i + 1}`, ...s })) })
      await request('PUT', `/runs/seed-${name}`, { run_id: `seed-${name}`, workflow_id: w.id, version: 1, status: 'passed' })
      await request('POST', `/workflows/${w.id}/publish`, { version: 1 })
    }
  }, [site, list] as const)
}
const CREATE = { name: 'create_lead', start: '/lightning.html', inputs: [{ name: 'last_name', description: '', default: 'Khan' }], steps: [click('New'), step('type', { target: NAME, value: '{{input.last_name}}' }), click('Save'), shows('Status:'), url('lead_url')] }
const OPEN = { name: 'open_lead', inputs: [{ name: 'lead_url', description: '' }, { name: 'expected', description: '', default: 'Khan' }], steps: [step('open_page', { value: '{{input.lead_url}}' }), step('check', { check: { kind: 'field_equals', target: NAME, expected: '{{input.expected}}' }, timeout_ms: 1500 })] }
const BROKEN = { name: 'broken_one', start: '/lightning.html', steps: [shows('never here', 300), url('nothing')] }

async function newSuite(ui: Page, add: string[]) {
  await ui.getByRole('button', { name: 'Suites', exact: true }).click()
  await ui.getByRole('button', { name: 'New suite' }).click()
  await ui.getByRole('textbox', { name: 'Name for the new suite' }).fill('Lead tests')
  await ui.getByRole('button', { name: 'Create', exact: true }).click()
  for (const name of add) await ui.getByRole('combobox', { name: 'Add a workflow' }).selectOption({ label: name })
}
const items = (ui: Page) => ui.locator('.step .state')
const runAll = (ui: Page) => ui.getByRole('button', { name: 'Run all' })

test('run a suite, hand a result to the next workflow, and read one report', async ({ desk }) => {
  const { ui, site } = desk
  await publish(ui, site, [CREATE, OPEN])
  await newSuite(ui, ['create_lead', 'open_lead'])
  await expect(ui.getByText('1 thing to fix before it can run')).toBeVisible()
  await expect(runAll(ui)).toBeDisabled()
  await ui.getByRole('button', { name: 'create_lead' }).click()
  await ui.getByLabel('last_name', { exact: true }).fill('Suite Person')
  await ui.getByRole('button', { name: 'open_lead' }).click()
  await ui.getByRole('combobox', { name: 'Use an earlier result for lead_url' }).selectOption({ label: 'lead_url from create_lead' })
  await ui.getByLabel('expected', { exact: true }).fill('Suite Person')
  await runAll(ui).click()
  await expect(ui.locator('.activity')).toContainText('Lead tests, 1 of 2: create_lead, step')
  await expect(ui.getByText(/Last run: 2 passed in \d+ seconds?/)).toBeVisible({ timeout: 20_000 })
  await expect(items(ui)).toHaveText([/Passed, \d+ s/, /Passed, \d+ s/])
  await expect(ui.locator('.activity')).toHaveCount(0)
  await ui.getByRole('button', { name: 'View report' }).click()
  await expect(ui.getByRole('tab', { name: 'Lead tests: Passed' })).toBeVisible()
  await ui.getByRole('button', { name: 'All suites' }).click()
  await expect(ui.getByRole('img', { name: '1 of the last 1 runs passed' })).toBeVisible()
})

test('a failure does not stop the rest, and only what depends on it is skipped', async ({ desk }) => {
  const { ui, site } = desk
  await publish(ui, site, [CREATE, OPEN, BROKEN])
  await newSuite(ui, ['broken_one', 'open_lead', 'create_lead'])
  await ui.getByRole('button', { name: 'open_lead' }).click()
  await ui.getByRole('combobox', { name: 'Use an earlier result for lead_url' }).selectOption({ label: 'nothing from broken_one' })
  await runAll(ui).click()
  await expect(ui.getByText(/Last run: 1 passed, 1 failed, 1 skipped/)).toBeVisible({ timeout: 20_000 })
  await expect(items(ui)).toHaveText([/Failed/, /Skipped/, /Passed/])
  await expect(ui.getByText('It needs nothing from broken_one, which did not pass.')).toBeVisible()
})

test('stop ends the whole suite', async ({ desk }) => {
  const { ui, site } = desk
  await publish(ui, site, [{ ...BROKEN, name: 'slow_one', steps: [shows('never', 60_000)] }, CREATE])
  await newSuite(ui, [])
  await ui.getByRole('button', { name: 'Add all 2' }).click()
  await runAll(ui).click()
  await ui.locator('.activity').getByRole('button', { name: 'Stop' }).click()
  await expect(ui.getByText(/Last run: 1 stopped, 1 skipped/)).toBeVisible({ timeout: 10_000 })
  await expect(ui.locator('.activity')).toHaveCount(0)
})

test('the same workflow can be used twice, reordered and removed', async ({ desk }) => {
  const { ui, site } = desk
  await publish(ui, site, [CREATE, BROKEN])
  await newSuite(ui, ['create_lead', 'create_lead', 'broken_one'])
  const names = ui.locator('.step-text strong')
  await ui.locator('.step-text').nth(2).click()
  await ui.getByRole('button', { name: 'Move up' }).click()
  await expect(names).toHaveText(['create_lead', 'broken_one', 'create_lead'])
  await ui.getByRole('button', { name: 'Remove' }).click()
  await expect(names).toHaveText(['create_lead', 'create_lead'])
  await ui.getByRole('button', { name: 'All suites' }).click()
  await expect(ui.getByText('2 workflows, not run yet')).toBeVisible()
})
