import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import type { RunResult, RunStatus, SuitePlan, SuiteResult, Workflow } from '../../src/contract/types'
import { SIGNED_OUT } from '../../src/main/runner'
import { SuiteRunner } from '../../src/main/suites'

type Outcome = { status: RunStatus; outputs?: Record<string, string>; error?: string }
const wf = (name: string): Workflow => ({ id: name, name, version: 1, status: 'published', description: '', inputs: [], steps: [], outputs: [] })
const plan = (...items: [string, Record<string, string>?][]): SuitePlan => ({
  suite: { id: 's', name: 'Lead <tests>', items: [] }, problems: [], items: items.map(([key, inputs = {}]) => ({ key, inputs, workflow: wf(key), library: {} }))
})
async function go(p: SuitePlan, outcomes: Record<string, Outcome>) {
  const calls: [string, Record<string, string>][] = []
  const dir = mkdtempSync(join(tmpdir(), 'dhqa-'))
  const runner = new SuiteRunner(async (w, inputs) => {
    calls.push([w.name, inputs])
    const o = outcomes[w.name] ?? { status: 'passed' }
    return { run_id: `run-${w.name}`, workflow_id: w.id, version: 1, steps: [], report_path: null, status: o.status, outputs: o.outputs ?? {}, error: o.error ?? null } as RunResult
  }, dir)
  const result = await new Promise<SuiteResult>((done) => {
    runner.on('changed', (r: SuiteResult) => { if (r.status !== 'running') done(r) })
    runner.start(p, 'x')
  })
  return { calls, result, statuses: result.items.map((i) => i.status), html: readFileSync(result.report_path!, 'utf8') }
}

test('outputs are handed to later workflows', async () => {
  const { calls, result } = await go(plan(['create'], ['check', { url: 'x {{create.lead_url}}' }]), { create: { status: 'passed', outputs: { lead_url: 'https://a/1' } } })
  expect(calls[1]).toEqual(['check', { url: 'x https://a/1' }])
  expect(result.status).toBe('passed')
})
test('one failure does not stop the others', async () => {
  const { statuses, result } = await go(plan(['a'], ['b'], ['c']), { b: { status: 'failed', error: 'nope' } })
  expect(statuses).toEqual(['passed', 'failed', 'passed'])
  expect(result.status).toBe('failed')
})
test('a workflow that needs a failed one is skipped, with the reason', async () => {
  const { statuses, result, calls } = await go(plan(['a'], ['b', { url: '{{a.url}}' }], ['c']), { a: { status: 'failed' } })
  expect(statuses).toEqual(['failed', 'skipped', 'passed'])
  expect(result.items[1].error).toBe('It needs url from a, which did not pass.')
  expect(calls.map(([n]) => n)).toEqual(['a', 'c'])
})
test.each([[{ status: 'stopped' as const }, 'stopped'], [{ status: 'could_not_run' as const, error: `Step s1: ${SIGNED_OUT}` }, 'could_not_run']])('%o skips everything after it', async (outcome, status) => {
  const { statuses, result } = await go(plan(['a'], ['b'], ['c']), { a: outcome })
  expect(statuses).toEqual([status, 'skipped', 'skipped'])
  expect(result.status).toBe(status)
})
test('a workflow that could not run does not make the suite pass', async () => {
  expect((await go(plan(['a'], ['b']), { a: { status: 'could_not_run', error: 'x' } })).result.status).toBe('could_not_run')
})
test('the report counts, links and escapes', async () => {
  const { html } = await go(plan(['a'], ['b']), { b: { status: 'failed', error: '<img src=x>' } })
  for (const part of ['1 passed, 1 failed', '../run-a/report.html', 'Lead &#60;tests&#62;']) expect(html).toContain(part)
  expect(html).not.toContain('<img')
})
