import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, BaseWindow, dialog, ipcMain, safeStorage } from 'electron'
import type { RunPlan, RunResult, SuitePlan, SuiteResult, Workflow } from '../contract/types'
import type { Activity, RunRequest, Site, TabInfo, TabState } from '../shared'
import { Backend } from './backend'
import { backendDir } from './config'
import { Control } from './control'
import { TestFiles } from './files'
import { hostKind, Policy, relatedHosts, siteLabel } from './policy'
import { WorkflowRunner, type RunOptions } from './runner'
import { Secrets } from './secrets'
import { SuiteRunner } from './suites'
import type { Tabs } from './tabs'

const VERBS: Record<string, string> = {
  open_page: 'open', click: 'click', type: 'type into', select_option: 'choose in', press_key: 'press a key', wait_for: 'wait for', reload: 'reload the page', check: 'check', save_output: 'save a value', upload_file: 'upload with'
}
const isBusy = (status: RunResult['status']) => status === 'running' || status === 'waiting_for_human'

/** Joins the tabs, safety gate, engine and backend to the screens. */
export function startWorkbench(tabs: Tabs, dataDir: string, send: (channel: string, ...args: unknown[]) => void): { quit(): void } {
  const reports = join(dataDir, 'reports')
  const policy = new Policy(join(dataDir, 'sites.json'))
  const secrets = new Secrets(join(dataDir, 'secrets.json'), safeStorage)
  const files = new TestFiles(join(dataDir, 'files'))
  const control = new Control(tabs, policy, secrets, { files })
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

  answer('files:list', () => files.list())
  answer('files:remove', (name: string) => files.remove(name))
  answer('files:choose', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(BaseWindow.getAllWindows()[0], { message: 'Choose a file for your tests. DHQA keeps its own copy.', properties: ['openFile'] })
    return canceled ? null : files.add(filePaths[0])
  })
  /** Better to say so before a run than halfway through it. */
  const needFiles = (...workflows: Workflow[]) => {
    const have = new Set(files.list().map((f) => f.name))
    for (const w of workflows) for (const [i, s] of w.steps.entries()) {
      if (s.action === 'upload_file' && !s.disabled && s.value && !have.has(s.value)) throw new Error(`${w.name}, step ${i + 1}: choose the file "${s.value}" first, so DHQA has its own copy.`)
    }
  }

  const partial = new Set<string>()
  const totals = new Map<string, number>()
  const save = (run: RunResult) => backend.request('PUT', `/runs/${run.run_id}`, run)
  const finished = new Map<string, (run: RunResult) => void>()
  let inSuite = '' // for example "Lead tests, 3 of 8: create_lead", while a suite runs
  const working = (id: string, done: number) => {
    const at = `step ${Math.min(done + 1, totals.get(id)!)} of ${totals.get(id)}`
    return inSuite ? `${inSuite}, ${at}` : `DHQA is working on ${at}`
  }
  runner.on('changed', (run: RunResult) => {
    const busy = isBusy(run.status)
    running = busy ? working(run.run_id, run.steps.length) : inSuite
    if (!busy) waiting = doing = ''
    refresh()
    const show = () => {
      send('runs:changed', run)
      finished.get(run.run_id)?.(run)
    }
    // Save a finished run first, so the screens see the workflow as tested straight away.
    if (busy) send('runs:changed', run)
    else if (partial.has(run.run_id)) show()
    else save(run).catch((e) => console.error(`Could not save the run: ${e.message}`)).finally(show)
  })
  const begin = (workflow: Workflow, inputs: Record<string, string>, steps: number, options: RunOptions) => {
    const id = randomUUID()
    totals.set(id, steps)
    const values = Object.fromEntries(workflow.inputs.map((i) => [i.name, inputs[i.name] || i.default || '']))
    const run = runner.start(workflow, values, id, options)
    running = working(id, 0)
    refresh()
    return run
  }
  const makeReady = () => {
    if (recording) throw new Error('Stop recording first.')
    if (suites.isActive()) throw new Error('A suite is running. Wait for it to finish, or stop it.')
    if (picking) control.cancelPick()
    control.allow() // the owner pressed Run
  }
  answer('runs:start', async ({ workflowId, inputs, from, to }: RunRequest) => {
    const { workflow, library, problems } = await backend.request<RunPlan>('GET', `/workflows/${workflowId}/plan`)
    const isPartial = !!(from || to)
    if (problems.length && !isPartial) throw new Error(`Fix this first: ${problems.join('. ')}.`)
    needFiles(workflow, ...Object.values(library))
    makeReady()
    const first = from ? workflow.steps.findIndex((s) => s.id === from) : 0
    const last = to ? workflow.steps.findIndex((s) => s.id === to) + 1 : workflow.steps.length
    const run = begin(workflow, inputs, last - first, { library, from, to })
    if (isPartial) partial.add(run.run_id)
    else await save(run)
    return run
  })

  let suiteName = ''
  let suiteTab: string | undefined
  const suites = new SuiteRunner(async (workflow, inputs, library, position) => {
    inSuite = `${suiteName}, ${position}: ${workflow.name}`
    const run = begin(workflow, inputs, workflow.steps.length, { library, tab: suiteTab })
    const done = new Promise<RunResult>((resolve) => finished.set(run.run_id, resolve))
    await save(run)
    return done.finally(() => finished.delete(run.run_id))
  }, reports, (text) => secrets.redact(text))
  suites.on('changed', (result: SuiteResult) => {
    if (result.status !== 'running') { inSuite = running = ''; refresh() }
    void backend.request('PUT', `/suite-results/${result.id}`, result)
      .catch((e) => console.error(`Could not save the suite result: ${e.message}`)).finally(() => send('suites:changed', result))
  })
  answer('suites:start', async (suiteId: string) => {
    const plan = await backend.request<SuitePlan>('GET', `/suites/${suiteId}/plan`)
    if (plan.problems.length) throw new Error(`Fix this first: ${plan.problems.join('. ')}.`)
    needFiles(...plan.items.flatMap((i) => [i.workflow, ...Object.values(i.library)]))
    makeReady()
    if (running) throw new Error('A workflow is already running.')
    suiteName = plan.suite.name
    suiteTab = tabs.activeId() ?? undefined
    return suites.start(plan, randomUUID())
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
    if (running) throw new Error('Wait for the run to finish, or stop it.')
    if (picking) throw new Error('DHQA is already waiting for you to pick something.')
    control.allow()
    picking = true
    refresh()
    try { return await control.pick() } finally { picking = false; refresh() }
  })
  ipcMain.on('pick:cancel', () => control.cancelPick())
  answer('record:start', async () => {
    if (running) throw new Error('Wait for the run to finish, or stop it.')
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
