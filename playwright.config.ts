import { defineConfig } from '@playwright/test'
export default defineConfig({ testDir: 'tests/app', timeout: 30_000, workers: 6, fullyParallel: true, reporter: 'list' })
