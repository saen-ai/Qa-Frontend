// Builds and runs workflows in the real DHQA app, with the owner's own profile. Close DHQA first.
//   node tests/live/live.mjs read /lightning/o/Lead/new    what DHQA sees on a page
//   node tests/live/live.mjs run create_lead [...]         save, run and, if it passes, publish
import { _electron } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { workflows } from './workflows.mjs'

const [command, ...names] = process.argv.slice(2)
const profile = process.env.DHQA_USER_DATA ?? join(homedir(), 'Library/Application Support/DHQA')
const running = (() => { try { return execFileSync('pgrep', ['-f', 'DH Qa Frontend /node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'], { encoding: 'utf8' }) } catch { return '' } })()
if (running && !process.env.DHQA_USER_DATA) { console.error('DHQA is open. Quit it with Cmd+Q first.'); process.exit(2) }
const sites = JSON.parse(readFileSync(join(profile, 'sites.json'), 'utf8'))
const host = process.env.DHQA_LIVE_HOST ?? sites.find((h) => /\.(develop|sandbox|scratch)\.lightning\.force\.com$/.test(h))
if (!sites.includes(host)) { console.error('No approved test org was found.'); process.exit(2) }
const org = `${host.startsWith('127.') ? 'http' : 'https'}://${host}`

const app = await _electron.launch({ args: [...(process.env.DHQA_USER_DATA ? ['--use-mock-keychain'] : []), '.'], env: { ...process.env, DHQA_START_URL: org + (command === 'read' ? names[0] : '/') } })
try {
  let ui
  for (let i = 0; i < 100 && !ui; i++) { ui = app.windows().find((w) => w.url().startsWith('file:')); await new Promise((r) => setTimeout(r, 100)) }
  await ui.getByRole('button', { name: 'New workflow' }).waitFor({ timeout: 30_000 })
  const page = () => app.windows().find((w) => w.url().startsWith('http'))
  const look = async () => {
    const p = page()
    if (!p || new URL(p.url()).host !== host) return `The tab is at ${p?.url() ?? 'nothing'}, not on the approved org.`
    return `${p.url()}\n${(await p.locator('body').ariaSnapshot()).slice(0, 14_000)}`
  }
  if (command === 'read') {
    await new Promise((r) => setTimeout(r, Number(process.env.WAIT ?? 9000)))
    console.log(await look())
  } else {
    for (const name of names) {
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
      console.log(`${name}: ${run.status}${run.error ? `\n  ${run.error}` : ''}\n  steps: ${run.steps.map((s) => s.status).join(', ')}\n  outputs: ${JSON.stringify(run.outputs)}`)
      if (run.status !== 'passed') { if (!process.env.QUIET) console.log(await look()); process.exitCode = 1; break }
    }
  }
} finally { await app.close() }
