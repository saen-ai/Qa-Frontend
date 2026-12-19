import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const root = join(import.meta.dirname, '../..')
const { version } = JSON.parse(readFileSync(join(root, 'node_modules/electron/package.json'), 'utf8'))
const background = join(root, `node_modules/.cache/dhqa-test/${version}/Electron.app/Contents/MacOS/Electron`)

/** The background copy of Electron made by scripts/test-electron.mjs, unless someone wants to watch. */
export const executablePath = process.env.DHQA_HIDDEN === '1' && existsSync(background)
  ? background
  : createRequire(import.meta.url)('electron') as unknown as string
