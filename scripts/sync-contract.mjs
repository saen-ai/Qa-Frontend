// Turns the backend's openapi.json into TypeScript types.
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { backendDir } from './backend-dir.mjs'
const backend = backendDir(join(import.meta.dirname, '..'))
const npx = `npx -y -p typescript@5 -p openapi-typescript@7 openapi-typescript "${join(backend, 'openapi.json')}" -o src/contract/api.ts --default-non-nullable false`
execFileSync(npx, { stdio: 'inherit', shell: true })
