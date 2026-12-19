import { EventEmitter } from 'node:events'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { RunResult, RunStatus, SuitePlan, SuiteResult, Workflow } from '../contract/types'
import { suiteReportHtml } from './report'
import { SIGNED_OUT } from './runner'

const LINK = /\{\{([a-z][a-z0-9_]*)\.([a-z][a-z0-9_]*)\}\}/g

/** Starts one workflow and resolves when it has finished. */
export type RunOne = (workflow: Workflow, inputs: Record<string, string>, library: Record<string, Workflow>, position: string) => Promise<RunResult>

/**
 * Runs a suite's workflows in order, without AI. One failure does not stop the others;
 * only workflows that need the failed one's outputs are skipped. Emits 'changed' (SuiteResult).
 */
export class SuiteRunner extends EventEmitter {
  private active: SuiteResult | null = null

  constructor(private runOne: RunOne, private reportsDir: string, private redact: (text: string) => string = (t) => t) { super() }

  isActive(): boolean { return this.active !== null }

  start(plan: SuitePlan, id: string): SuiteResult {
    if (this.active) throw new Error('A suite is already running.')
    const result: SuiteResult = {
      id, suite_id: plan.suite.id, status: 'running', started_at: new Date().toISOString(), seconds: null, report_path: null,
      items: plan.items.map(({ key, workflow }) => ({ key, workflow_name: workflow.name, status: 'waiting', run_id: null, error: null, seconds: null }))
    }
    this.active = result
    void this.run(plan, result)
    return structuredClone(result)
  }

  private async run(plan: SuitePlan, result: SuiteResult): Promise<void> {
    const begun = Date.now()
    const outputs = new Map<string, Record<string, string>>()
    let halted = ''
    for (const [i, { key, inputs, workflow, library }] of plan.items.entries()) {
      const item = result.items[i]
      const needs = [...Object.values(inputs).join(' ').matchAll(LINK)].find(([, from, name]) => outputs.get(from)?.[name] === undefined)
      if (halted || needs) {
        item.status = 'skipped'
        item.error = halted || `It needs ${needs![2]} from ${needs![1]}, which did not pass.`
        this.changed(result)
        continue
      }
      item.status = 'running'
      this.changed(result)
      const started = Date.now()
      try {
        const values = Object.fromEntries(Object.entries(inputs).map(([name, value]) => [name, value.replace(LINK, (_all, from, out) => outputs.get(from)![out])]))
        const run = await this.runOne(workflow, values, library, `${i + 1} of ${plan.items.length}`)
        Object.assign(item, { status: run.status, run_id: run.run_id, error: run.error })
        if (run.status === 'passed') outputs.set(key, run.outputs)
        if (run.status === 'stopped') halted = 'You stopped the suite.'
        if (run.error?.includes(SIGNED_OUT)) halted = 'You were signed out, so nothing after this could run.'
      } catch (e) {
        Object.assign(item, { status: 'stopped', error: (e as Error).message })
        halted = 'The suite was stopped.'
      }
      item.seconds = Math.round((Date.now() - started) / 100) / 10
      this.changed(result)
    }
    const has = (status: string) => result.items.some((i) => i.status === status)
    const status: RunStatus = has('stopped') ? 'stopped' : has('failed') ? 'failed' : has('could_not_run') || has('skipped') ? 'could_not_run' : 'passed'
    result.seconds = Math.round((Date.now() - begun) / 100) / 10
    await this.save(plan, { ...result, status }).then((path) => { result.report_path = path }, (e) => console.error(`Could not save the suite report: ${e.message}`))
    result.status = status
    this.active = null
    this.changed(result)
  }

  private async save(plan: SuitePlan, result: SuiteResult): Promise<string> {
    const dir = join(this.reportsDir, `suite-${result.id}`)
    await mkdir(dir, { recursive: true })
    const file = join(dir, 'report.html')
    await writeFile(file, this.redact(suiteReportHtml(plan.suite.name, result)))
    return file
  }

  private changed(result: SuiteResult): void { this.emit('changed', structuredClone(result)) }
}
