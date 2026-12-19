// Makes a copy of Electron for the tests that macOS treats as a background app, so it never shows in the Dock.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const root = join(import.meta.dirname, '..')
const { version } = JSON.parse(readFileSync(join(root, 'node_modules/electron/package.json'), 'utf8'))
const copy = join(root, `node_modules/.cache/dhqa-test/${version}/Electron.app`)
if (process.platform === 'darwin' && !existsSync(join(copy, '../ready'))) {
  mkdirSync(dirname(copy), { recursive: true })
  execFileSync('cp', ['-Rc', join(root, 'node_modules/electron/dist/Electron.app'), dirname(copy)]) // -c: shares the disk space
  const plist = join(copy, 'Contents/Info.plist')
  execFileSync('plutil', ['-replace', 'LSUIElement', '-bool', 'true', plist])
  execFileSync('plutil', ['-replace', 'CFBundleIdentifier', '-string', 'dev.dhqa.tests', plist])
  execFileSync('codesign', ['--force', '--sign', '-', copy], { stdio: 'ignore' }) // the change above breaks the old signature
  execFileSync('touch', [join(copy, '../ready')])
}
