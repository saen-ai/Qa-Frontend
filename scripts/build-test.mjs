// Builds the app together with the test-only entry points. Works the same in every shell.
import { execFileSync } from 'node:child_process'
const run = (command) => execFileSync(command, { stdio: 'inherit', shell: true, env: { ...process.env, DHQA_HARNESS: '1' } })
run('node scripts/test-electron.mjs')
run('node scripts/build-page.mjs')
run('npx electron-vite build')
