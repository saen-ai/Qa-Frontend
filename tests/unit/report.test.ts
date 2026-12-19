import { expect, test } from 'vitest'
import type { RunResult, Workflow } from '../../src/contract/types'
import { reportHtml } from '../../src/main/report'

const wf: Workflow = {
  id: 'w', version: 3, status: 'draft', name: 'create_lead', description: 'Creates a <b>Lead</b>', inputs: [], outputs: [],
  steps: [{ id: 's1', action: 'click', target: { role: 'button', name: 'Save' } }, { id: 's2', action: 'check', check: { kind: 'text_visible', expected: 'x' } }]
}
const result: RunResult = {
  run_id: 'r', workflow_id: 'w', version: 3, status: 'failed', outputs: { lead_url: 'javascript:alert(1)' }, error: '<script>x</script>', report_path: null,
  steps: [{ step_id: 's1', status: 'passed', message: 'ok', screenshot: null }, { step_id: 's2', status: 'failed', message: '<img src=x onerror=1>', screenshot: 'step-s2.png' }]
}
const html = reportHtml(wf, result, '- button "<script>y</script>"')

test('page text is escaped', () => {
  for (const bad of ['<script>', '<img src=x', '<b>Lead']) expect(html).not.toContain(bad)
  expect(html).not.toContain('href="javascript')
})
test('says what happened', () => {
  for (const part of ['create_lead', 'Failed', 'Click button &#34;Save&#34;', 'step-s2.png', 'lead_url']) expect(html).toContain(part)
})
