import { test } from '@playwright/test'
import { join } from 'node:path'
import { launch, removeDir, tempDir, webPage } from '../app/launch'
import { startFixtures } from '../fixtures/server'

test('suites', async () => {
  const site = await startFixtures()
  const dir = tempDir()
  const { app, ui } = await launch(dir, `${site.url}/lightning.html`)
  await webPage(app, '/lightning.html')
  await ui.getByRole('button', { name: 'New workflow' }).waitFor({ timeout: 15_000 })
  await ui.getByRole('button', { name: /Approve site/ }).click()
  await ui.evaluate(async (origin) => {
    const { request } = (window as any).dhqa.backend
    const names = ['create_lead', 'lead_needs_last_name', 'find_lead', 'edit_lead', 'create_account', 'create_contact']
    for (const name of names) {
      const text = name === 'edit_lead' ? 'Working - Contacted' : 'Leads'
      const w = await request('POST', '/workflows', { name, description: '', start_url: `${origin}/lightning.html`, steps: [{ id: 's1', action: 'check', check: { kind: 'text_visible', expected: text }, timeout_ms: 500 }] })
      await request('PUT', `/runs/seed-${name}`, { run_id: `seed-${name}`, workflow_id: w.id, version: 1, status: 'passed' })
      await request('POST', `/workflows/${w.id}/publish`, { version: 1 })
    }
  }, site.url)
  await ui.getByRole('button', { name: 'Suites', exact: true }).click()
  await ui.getByRole('button', { name: 'New suite' }).click()
  await ui.getByRole('textbox', { name: 'Name for the new suite' }).fill('Salesforce basics')
  await ui.getByRole('button', { name: 'Create', exact: true }).click()
  await ui.getByRole('button', { name: 'Add all 6' }).click()
  await ui.getByRole('button', { name: 'Run all' }).click()
  await ui.getByText('Last run: 5 passed').waitFor({ timeout: 20_000 })
  await ui.getByRole('button', { name: 'New tab' }).click()
  await ui.screenshot({ path: join(process.env.SHOTS ?? 'test-results', 'suite.png') })
  await app.close()
  await site.close()
  removeDir(dir)
})
