import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'

// The harness is a test-only entry point. Normal builds leave it out.
const input: Record<string, string> = { index: 'src/main/index.ts' }
if (process.env.DHQA_HARNESS) Object.assign(input, { harness: 'tests/app/harness.ts', control: 'tests/app/control-harness.ts' })

export default defineConfig({
  main: { build: { rollupOptions: { input } } },
  preload: { build: { rollupOptions: { input: 'src/preload/index.ts', output: { format: 'cjs', entryFileNames: 'index.cjs' } } } },
  renderer: { root: 'src/renderer', plugins: [react()], build: { rollupOptions: { input: 'src/renderer/index.html' } } }
})
