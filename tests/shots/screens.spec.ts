import { test } from '@playwright/test'
import { join } from 'node:path'
import { launch, removeDir, tempDir, webPage } from '../app/launch'
import { startFixtures } from '../fixtures/server'

const shots = process.env.SHOTS ?? 'test-results'

test('tabs', async () => {
  const site = await startFixtures()
  const dir = tempDir()
  const { app, ui } = await launch(dir, `${site.url}/links.html`)
  await webPage(app, '/links.html')
  await ui.getByRole('button', { name: 'New tab' }).click()
  await ui.getByRole('tab', { name: 'New tab' }).waitFor()
  await ui.screenshot({ path: join(shots, 'tabs.png') })
  await app.close()
  await site.close()
  removeDir(dir)
})
