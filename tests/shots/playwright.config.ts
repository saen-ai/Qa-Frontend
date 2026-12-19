// Takes pictures of the screens for a visual check: SHOTS=<folder> npm run shots
import { defineConfig } from '@playwright/test'

// Keeps the test windows off the screen. To watch them: DHQA_HIDDEN=0 npm run test:app
process.env.DHQA_HIDDEN ??= '1'

export default defineConfig({ testDir: '.', timeout: 30_000, reporter: 'line', outputDir: '../../test-results/shots' })
