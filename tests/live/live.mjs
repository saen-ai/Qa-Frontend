// Builds and runs workflows in the real DHQA app, with the owner's own profile. Close DHQA first.
//   node tests/live/live.mjs serve                         opens DHQA and waits for the commands below
//   node tests/live/live.mjs read /lightning/o/Lead/new    what DHQA sees on a page ("now" reads without moving)
//   node tests/live/live.mjs run create_lead [...]         save, run and, if it passes, publish
//   node tests/live/live.mjs cookies                       names of the login cookies, never their values
//   node tests/live/live.mjs quit                          closes DHQA normally
import { _electron } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const [command, ...names] = process.argv.slice(2)
const box = join(import.meta.dirname, '../../.superpowers/live')
mkdirSync(box, { recursive: true })
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
if (command !== 'serve') {
  const id = String(Date.now())
  writeFileSync(join(box, `${id}.tmp`), JSON.stringify([command, ...names]))
  renameSync(join(box, `${id}.tmp`), join(box, `${id}.in`))
  for (let i = 0; i < 1100; i++) {
    if (existsSync(join(box, `${id}.out`))) { console.log(readFileSync(join(box, `${id}.out`), 'utf8')); process.exit(0) }
    await wait(100)
  }
  console.error('No answer. Is "live.mjs serve" running?'); process.exit(2)
}
const profile = process.env.DHQA_USER_DATA ?? join(homedir(), 'Library/Application Support/DHQA')
const running = (() => { try { return execFileSync('pgrep', ['-f', 'DH Qa Frontend /node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'], { encoding: 'utf8' }) } catch { return '' } })()
if (running && !process.env.DHQA_USER_DATA) { console.error('DHQA is open. Quit it with Cmd+Q first.'); process.exit(2) }
const sites = JSON.parse(readFileSync(join(profile, 'sites.json'), 'utf8'))
const host = process.env.DHQA_LIVE_HOST ?? sites.find((h) => /\.(develop|sandbox|scratch)\.lightning\.force\.com$/.test(h))
if (!sites.includes(host)) { console.error('No approved test org was found.'); process.exit(2) }
const org = `${host.startsWith('127.') ? 'http' : 'https'}://${host}`

const app = await _electron.launch({ args: [...(process.env.DHQA_USER_DATA ? ['--use-mock-keychain'] : []), '.'], env: { ...process.env, DHQA_START_URL: '' } })
let closed = false
app.on('close', () => { closed = true })
let ui
for (let i = 0; i < 100 && !ui; i++) { ui = app.windows().find((w) => w.url().startsWith('file:')); await wait(100) }
await ui.getByRole('button', { name: 'New workflow' }).waitFor({ timeout: 30_000 })
for (const f of readdirSync(box)) unlinkSync(join(box, f))

const look = async () => {
  const p = app.windows().find((w) => w.url().startsWith('http'))
  if (!p || new URL(p.url()).host !== host) return `The tab is at ${p ? new URL(p.url()).host : 'nothing'}, not on the approved org.`
  return `${p.url()}\n${(await p.locator('body').ariaSnapshot()).slice(0, 16_000)}`
}
const commands = {
  async read(path, ms = '8000') {
    if (path !== 'now') {
      await ui.evaluate(async (url) => { const t = (await window.dhqa.tabs.list()).find((x) => x.active); window.dhqa.tabs.navigate(t.id, url) }, org + path)
      await wait(Number(ms))
    }
    return look()
  },
  async cookies() {
    return JSON.stringify(await app.evaluate(async ({ session }) => (await session.fromPartition('persist:dhqa').cookies.get({}))
      .filter((c) => /^(sid|sid_Client|clientSrc|inst|oid)$|sid/i.test(c.name)).map((c) => `${c.name} @ ${c.domain} path=${c.path} hostOnly=${c.hostOnly} secure=${c.secure} httpOnly=${c.httpOnly} same=${c.sameSite} session=${c.session} len=${c.value.length}`)), null, 1)
  },
  async run(...list) {
    const { workflows } = await import(`./workflows.mjs?${Date.now()}`)
    const report = []
    for (const name of list) {
      const body = JSON.parse(JSON.stringify(workflows.find((w) => w.name === name)).replaceAll('ORG', org))
      const run = await ui.evaluate(async ([draft]) => {
        const { backend, runs } = window.dhqa
        const all = await backend.request('GET', '/workflows')
        for (const s of draft.steps) if (s.uses) { s.workflow_id = all.find((w) => w.name === s.uses)?.id; delete s.uses }
        const old = all.find((w) => w.name === draft.name)
        const w = await backend.request(old ? 'PUT' : 'POST', old ? `/workflows/${old.id}` : '/workflows', draft)
        const done = new Promise((resolve) => { const off = runs.onChange((r) => { if (r.workflow_id === w.id && !['running', 'waiting_for_human'].includes(r.status)) { off(); resolve(r) } }) })
        await runs.start({ workflowId: w.id, inputs: {} })
        const result = await done
        if (result.status === 'passed') await backend.request('POST', `/workflows/${w.id}/publish`, { version: result.version })
        return result
      }, [body])
      report.push(`${name}: ${run.status}${run.error ? `\n  ${run.error}` : ''}\n  steps: ${run.steps.map((s) => s.status).join(', ')}\n  outputs: ${JSON.stringify(run.outputs)}`)
      if (run.status !== 'passed') { report.push(await look()); break }
    }
    return report.join('\n')
  },
  async quit() { setTimeout(() => void app.close(), 100); return 'Closing' }
}
console.log('ready')
while (!closed) {
  for (const f of readdirSync(box).filter((n) => n.endsWith('.in')).sort()) {
    const [name, ...args] = JSON.parse(readFileSync(join(box, f), 'utf8'))
    unlinkSync(join(box, f))
    const answer = await (commands[name]?.(...args) ?? Promise.resolve(`Unknown command ${name}`)).catch((e) => `Error: ${e.message}`)
    writeFileSync(join(box, f.replace('.in', '.tmp')), answer)
    renameSync(join(box, f.replace('.in', '.tmp')), join(box, f.replace('.in', '.out')))
  }
  await wait(200)
}
