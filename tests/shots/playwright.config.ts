// Takes pictures of the screens for a visual check: SHOTS=<folder> npm run shots
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineConfig } from '@playwright/test'

// Keeps the test windows off the screen. To watch them: DHQA_HIDDEN=0 npm run test:app
process.env.DHQA_HIDDEN ??= '1'
// The copy of Electron made by scripts/test-electron.mjs, which never shows in the Dock.
const { version } = JSON.parse(readFileSync(join(import.meta.dirname, '../..', 'node_modules/electron/package.json'), 'utf8'))
const background = join(import.meta.dirname, '../..', `node_modules/.cache/dhqa-test/${version}`)
if (process.env.DHQA_HIDDEN === '1' && existsSync(join(background, 'ready'))) process.env.ELECTRON_OVERRIDE_DIST_PATH = background

export default defineConfig({ testDir: '.', timeout: 30_000, reporter: 'line', outputDir: '../../test-results/shots' })
