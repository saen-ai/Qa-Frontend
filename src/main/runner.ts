import { EventEmitter } from 'node:events'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { RunResult, RunStatus, Step, Workflow } from '../contract/types'
import { fill, newUnique, type Control, type Values } from './control'
import { ActionError } from './driver'
import { describeStep, reportHtml } from './report'

export interface RunOptions {
  /** The published workflows that steps may run. */
  library?: Record<string, Workflow>
  /** Runs only these steps, carrying on from whatever is on the page. */
  from?: string
  to?: string
  /** Works in this tab, instead of the one the owner is looking at. */
  tab?: string
}

export const SIGNED_OUT = 'the site is showing its login page, so you may have been signed out. Log in and run this again.'

const FINISHED = new Set<RunStatus>(['passed', 'failed', 'could_not_run', 'stopped'])

/** Replays a workflow's saved steps. No AI is involved. Emits 'changed' (RunResult). */
export class WorkflowRunner extends EventEmitter {
  private runs = new Map<string, RunResult>()
  private active: RunResult | null = null

  constructor(private control: Control, private reportsDir: string) {
    super()
    const waiting = (on: boolean) => () => {
      if (!this.active) return
      this.active.status = on ? 'waiting_for_human' : 'running'
      this.changed(this.active)
    }
    control.on('waiting', waiting(true))
    control.on('ask', waiting(true))
    control.on('resumed', waiting(false))
    control.on('answered', waiting(false))
  }

  start(wf: Workflow, inputs: Record<string, string>, runId: string, options: RunOptions = {}): RunResult {
    if (!/^[\w-]{1,64}$/.test(runId) || this.runs.has(runId)) throw new Error('That run ID cannot be used.')
    if (this.active) throw new Error('A workflow is already running.')
    if (this.control.isStopped()) throw new Error('Stopped by the owner.')
    const run: RunResult = {
      run_id: runId, workflow_id: wf.id, version: wf.version, status: 'running', outputs: {}, error: null, report_path: null, steps: []
    }
    this.runs.set(runId, run)
    this.active = run
    void this.run(wf, inputs, run, options)
    return structuredClone(run)
  }

  get(runId: string): RunResult {
    const run = this.runs.get(runId)
    if (!run) throw new Error('There is no run with that ID.')
    return structuredClone(run)
  }

  private async run(wf: Workflow, inputs: Record<string, string>, run: RunResult, { library = {}, from, to, tab }: RunOptions): Promise<void> {
    const dir = join(this.reportsDir, run.run_id)
    const values: Values = { inputs, unique: newUnique(), outputs: run.outputs }
    const first = from ? wf.steps.findIndex((s) => s.id === from) : 0
    const end = to ? wf.steps.findIndex((s) => s.id === to) + 1 : wf.steps.length
    let status: RunStatus = 'passed'
    let page = ''
    // A workflow that logs in is expected to meet the login page.
    const logsIn = [wf, ...Object.values(library)].some((w) => w.steps.some((s) => s.value?.includes('{{secret.')))
    try {
      await mkdir(dir, { recursive: true })
      this.control.workOn(tab ?? null) // without one: the tab the owner is looking at now, kept for the whole run
      if (wf.start_url && !from) {
        try {
          await this.control.perform({ action: 'open_page', value: wf.start_url, context: values })
        } catch (e) {
          status = this.statusFor(e, 'open_page')
          run.error = `Start page: ${(e as Error).message}`
        }
      }
      for (const step of wf.steps.slice(Math.max(0, first), end)) {
        if (status !== 'passed' || step.disabled) {
          run.steps.push({ step_id: step.id, status: 'skipped', message: step.disabled ? 'Turned off' : '', screenshot: null })
          continue
        }
        try {
          const result = await this.step(step, values, library, String(wf.steps.indexOf(step) + 1))
          const screenshot = step.action === 'check' ? await this.picture(dir, step) : null
          run.steps.push({ step_id: step.id, status: 'passed', message: result, screenshot })
        } catch (e) {
          status = this.statusFor(e, step.action)
          run.error = `Step ${step.id}: ${(e as Error).message}`
          const screenshot = status === 'stopped' ? null : await this.picture(dir, step)
          if (status === 'failed') {
            const seen = await this.control.explain()
            page = seen.page
            const errors = [...page.matchAll(/^\s*- alert: (.+)$/gm)].map((m) => m[1].trim())
            if (seen.login && !logsIn) {
              status = 'could_not_run'
              run.error = `Step ${step.id}: ${SIGNED_OUT}`
            } else if (errors.length) run.error += ` The page says: ${[...new Set(errors)].join(' ')}`
          }
          run.steps.push({ step_id: step.id, status: 'failed', message: run.error, screenshot })
        }
        this.changed(run)
      }
    } catch (e) {
      status = 'could_not_run'
      run.error = `The run could not continue: ${this.control.redact((e as Error).message)}`
    }
    await this.control.clearMark()
    await this.save(dir, wf, run, status, page, library)
    this.control.workOn(null)
    run.status = status
    this.active = null
    this.changed(run)
  }

  private async step(step: Step, values: Values, library: Record<string, Workflow>, mark: string, depth = 0): Promise<string> {
    if (step.action !== 'run_workflow') {
      const { action, target, value, check, output, timeout_ms } = step
      const result = await this.control.perform({ action, target, value, check, output, timeoutMs: timeout_ms, context: values, mark })
      if (action === 'save_output') values.outputs![output!] = result
      return result
    }
    const inner = library[step.workflow_id ?? '']
    if (!inner || depth > 5) throw new ActionError('refused', 'The workflow this step runs is not published.')
    const given = step.inputs ?? {}
    const inputs = Object.fromEntries(inner.inputs.map((i) => [i.name, given[i.name] ? fill(given[i.name], values) : i.default ?? '']))
    const own: Values = { inputs, unique: values.unique, outputs: {} }
    const all: Step[] = inner.start_url ? [{ id: 'start', action: 'open_page', value: inner.start_url }, ...inner.steps] : inner.steps
    for (const s of all.filter((x) => !x.disabled)) {
      try { await this.step(s, own, library, mark, depth + 1) } catch (e) {
        throw new ActionError(e instanceof ActionError ? e.code : 'failed', `In ${inner.name}, ${describeStep(s, library)}: ${(e as Error).message}`)
      }
    }
    Object.assign(values.outputs!, own.outputs)
    return `Ran ${inner.name}`
  }

  private statusFor(e: unknown, action: Step['action']): RunStatus {
    if (!(e instanceof ActionError)) return 'could_not_run'
    if (e.code === 'stopped') return 'stopped'
    return e.code === 'tab_closed' || e.code === 'refused' || action === 'open_page' ? 'could_not_run' : 'failed'
  }

  private async picture(dir: string, step: Step): Promise<string | null> {
    const name = `step-${step.id.replace(/[^\w-]/g, '_')}.png`
    try {
      await writeFile(join(dir, name), await this.control.screenshot())
      return name
    } catch { return null } // for example, a password field is on screen
  }

  private async save(dir: string, wf: Workflow, run: RunResult, status: RunStatus, page: string, library: Record<string, Workflow>): Promise<void> {
    const finished = { ...run, status, report_path: join(dir, 'report.html') }
    try {
      await writeFile(join(dir, 'result.json'), this.control.redact(JSON.stringify(finished, null, 2)))
      await writeFile(finished.report_path, this.control.redact(reportHtml(wf, finished, page, library)))
      run.report_path = finished.report_path
    } catch (e) {
      run.error = [run.error, `The report could not be saved: ${(e as Error).message}`].filter(Boolean).join(' ')
    }
  }

  private changed(run: RunResult): void {
    if (FINISHED.has(run.status) && this.runs.size > 200) this.runs.delete(this.runs.keys().next().value!)
    this.emit('changed', structuredClone(run))
  }
}
