// Turns the backend's openapi.json into TypeScript types.
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
const backend = process.env.DHQA_BACKEND_DIR ?? join(import.meta.dirname, '../../DH Qa Backend ')
execFileSync('npx', ['-y', '-p', 'typescript@5', '-p', 'openapi-typescript@7', 'openapi-typescript', join(backend, 'openapi.json'), '-o', 'src/contract/api.ts', '--default-non-nullable', 'false'], { stdio: 'inherit' })
