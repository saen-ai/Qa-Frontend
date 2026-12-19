import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, ipcMain, safeStorage } from 'electron'
import type { RunPlan, RunResult } from '../contract/types'
import type { Activity, RunRequest, Site, TabInfo, TabState } from '../shared'
import { Backend } from './backend'
import { backendDir } from './config'
import { Control } from './control'
import { hostKind, Policy, relatedHosts, siteLabel } from './policy'
import { WorkflowRunner } from './runner'
import { Secrets } from './secrets'
import type { Tabs } from './tabs'

const VERBS: Record<string, string> = {
  open_page: 'open', click: 'click', type: 'type into', select_option: 'choose in', press_key: 'press a key', wait_for: 'wait for', reload: 'reload the page', check: 'check', save_output: 'save a value'
}
const isBusy = (status: RunResult['status']) => status === 'running' || status === 'waiting_for_human'

/** Joins the tabs, safety gate, engine and backend to the screens. */
export function startWorkbench(tabs: Tabs, dataDir: string, send: (channel: string, ...args: unknown[]) => void): { quit(): void } {
  const reports = join(dataDir, 'reports')
  const policy = new Policy(join(dataDir, 'sites.json'))
  const secrets = new Secrets(join(dataDir, 'secrets.json'), safeStorage)
  const control = new Control(tabs, policy, secrets)
  const runner = new WorkflowRunner(control, reports)
  const backend = new Backend(backendDir(app.getAppPath()), join(dataDir, 'backend'))

  // What DHQA is doing now. The most urgent thing wins.
  let question: { id: string; reason: string } | null = null
  let waiting = ''
  let running = ''
  let doing = ''
  let picking = false
  let recording = false
  const activity = (): Activity =>
    question ? { kind: 'ask', id: question.id, text: question.reason }
      : waiting ? { kind: 'waiting', text: waiting }
        : running ? { kind: 'running', text: doing ? `${running}: ${doing}` : running }
          : picking ? { kind: 'picking', text: 'Click something on the page, or press Esc to cancel' }
            : recording ? { kind: 'recording', text: 'Recording. Do the task on the page as you normally would.' }
              : { kind: 'idle' }

  const describeTab = (tab: TabInfo, busy: boolean): TabState => {
    const host = /^https?:/.test(tab.url) ? new URL(tab.url).host : ''
    return {
      ...tab, working: busy && control.workingTab() === tab.id,
      site: host ? { label: siteLabel(host), approved: policy.isApproved(tab.url), production: hostKind(host) === 'salesforce-production' } : null
    }
  }
  const tabStates = () => tabs.list().map((t) => describeTab(t, activity().kind !== 'idle'))
  const refresh = () => {
    const now = activity()
    tabs.setInset({ busy: now.kind !== 'idle' })
    send('activity', now)
    send('tabs:changed', tabStates())
  }
  tabs.on('changed', () => send('tabs:changed', tabStates()))
  control.on('action', ({ action, label }) => {
    if (!running) return
    doing = `${VERBS[action] ?? action}${label ? ` "${label}"` : ''}`
    refresh()
  })
  control.on('ask', (q) => { question = q; refresh() })
  control.on('answered', () => { question = null; refresh() })
  control.on('waiting', ({ reason }) => { waiting = reason; refresh() })
  control.on('resumed', () => { waiting = ''; refresh() })
  control.on('recorded', (steps) => send('record:steps', steps))
  control.on('watching-ended', () => { recording = false; send('record:ended'); refresh() })

  /** Passes the result or a plain error message back to the screens. */
  const answer = <A extends unknown[]>(channel: string, work: (...args: A) => unknown) =>
    ipcMain.handle(channel, async (_e, ...args) => {
      try { return { value: await work(...(args as A)) } } catch (e) { return { error: secrets.redact((e as Error).message) } }
    })

  answer('tabs:list', tabStates)
  ipcMain.on('panel:width', (_e, px: number) => tabs.setInset({ left: Math.max(0, Math.round(px)) }))
  ipcMain.on('tabs:navigate', (_e, id: string, input: string) => { tabs.navigate(id, input); control.noteOpened(id, tabs.lastAddress(id)) })

  backend.on('state', (state) => send('backend:state', state))
  answer('backend:state', () => backend.state())
  answer('backend:restart', () => { backend.stop(); return backend.start() })
  answer('backend:request', (method: string, path: string, body?: unknown) => backend.request(method, path, body))

  const sitesChanged = () => { send('sites:changed'); send('tabs:changed', tabStates()) }
  answer('sites:list', (): Site[] => {
    // An org covers several hosts; show it once, by the address people log in at.
    const shown = policy.approved().filter((h) => relatedHosts(h)[0] === h)
    return shown.map((host) => ({ host, label: siteLabel(host), url: `${/^(localhost|127\.)/.test(host) ? 'http' : 'https'}://${host}/` }))
  })
  answer('sites:approve', (url: string) => { policy.approve(url); sitesChanged() })
  answer('sites:remove', (host: string) => { policy.remove(host); sitesChanged() })
  answer('secrets:list', () => secrets.list())
  answer('secrets:set', (name: string, host: string, value: string) => secrets.set(name, host, value))
  answer('secrets:remove', (name: string) => secrets.remove(name))

  const partial = new Set<string>()
  const totals = new Map<string, number>()
  const save = (run: RunResult) => backend.request('PUT', `/runs/${run.run_id}`, run)
  runner.on('changed', (run: RunResult) => {
    const busy = isBusy(run.status)
    running = busy ? `DHQA is working on step ${Math.min(run.steps.length + 1, totals.get(run.run_id)!)} of ${totals.get(run.run_id)}` : ''
    if (!busy) waiting = doing = ''
    refresh()
    const show = () => send('runs:changed', run)
    // Save a finished run first, so the screens see the workflow as tested straight away.
    if (busy || partial.has(run.run_id)) show()
    else save(run).catch((e) => console.error(`Could not save the run: ${e.message}`)).finally(show)
  })
  answer('runs:start', async ({ workflowId, inputs, from, to }: RunRequest) => {
    if (recording) throw new Error('Stop recording first.')
    if (picking) control.cancelPick()
    const { workflow, library, problems } = await backend.request<RunPlan>('GET', `/workflows/${workflowId}/plan`)
    const isPartial = !!(from || to)
    if (problems.length && !isPartial) throw new Error(`Fix this first: ${problems.join('. ')}.`)
    const values = Object.fromEntries(workflow.inputs.map((i) => [i.name, inputs[i.name] ?? i.default ?? '']))
    const id = randomUUID()
    const first = from ? workflow.steps.findIndex((s) => s.id === from) : 0
    const last = to ? workflow.steps.findIndex((s) => s.id === to) + 1 : workflow.steps.length
    totals.set(id, last - first)
    if (isPartial) partial.add(id)
    control.allow() // the owner pressed Run
    const run = runner.start(workflow, values, id, { library, from, to })
    if (!running) running = `DHQA is working on step 1 of ${totals.get(id)}`
    refresh()
    if (!isPartial) await save(run)
    return run
  })
  answer('runs:report', (runId: string) => {
    const file = join(reports, runId, 'report.html')
    if (!/^[\w-]+$/.test(runId) || !existsSync(file)) throw new Error('The report for that run is no longer here.')
    tabs.open(pathToFileURL(file).href)
  })

  ipcMain.on('runs:pace', (_e, ms: number) => { control.pace = Math.min(10_000, Math.max(0, Number(ms) || 0)) })
  ipcMain.on('activity:answer', (_e, id: string, ok: boolean) => control.answer(id, ok))
  ipcMain.on('activity:stop', () => control.stop())

  answer('pick', async () => {
    if (picking) throw new Error('DHQA is already waiting for you to pick something.')
    control.allow()
    picking = true
    refresh()
    try { return await control.pick() } finally { picking = false; refresh() }
  })
  ipcMain.on('pick:cancel', () => control.cancelPick())
  answer('record:start', async () => {
    if (picking) control.cancelPick()
    control.allow()
    await control.startWatching()
    recording = true
    refresh()
    return tabs.list().find((t) => t.active)?.url ?? ''
  })
  answer('record:stop', async () => { await control.stopWatching(); recording = false; refresh() })

  void backend.start()
  return { quit: () => backend.quit() }
}
