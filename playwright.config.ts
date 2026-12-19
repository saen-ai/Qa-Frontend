import { defineConfig } from '@playwright/test'

// Keeps the test windows off the screen. To watch them: DHQA_HIDDEN=0 npm run test:app
process.env.DHQA_HIDDEN ??= '1'

export default defineConfig({ testDir: 'tests/app', timeout: 30_000, workers: 6, fullyParallel: true, reporter: 'list' })
