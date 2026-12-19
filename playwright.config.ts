import { defineConfig } from '@playwright/test'
export default defineConfig({ testDir: 'tests/app', timeout: 30_000, workers: 4, fullyParallel: true, reporter: 'list' })
