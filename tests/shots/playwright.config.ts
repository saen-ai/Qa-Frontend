// Takes pictures of the screens for a visual check: SHOTS=<folder> npm run shots
import { defineConfig } from '@playwright/test'
export default defineConfig({ testDir: '.', timeout: 30_000, reporter: 'line', outputDir: '../../test-results/shots' })
