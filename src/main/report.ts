import type { RunResult, Step, SuiteItemStatus, SuiteResult, Workflow } from '../contract/types'

const STATUS: Record<RunResult['status'], string> = {
  running: 'Running', waiting_for_human: 'Waiting for you', passed: 'Passed', failed: 'Failed', could_not_run: 'Could not run', stopped: 'Stopped'
}
const STYLE = `<style>body{font:15px/1.5 'Avenir Next',system-ui,sans-serif;max-width:820px;margin:40px auto;padding:0 24px;color:#14262c}
h1{margin:0;font-size:28px}li{margin:0 0 16px}img{display:block;max-width:100%;margin-top:8px;border:1px solid #c3cfd3}
th{text-align:left;padding-right:16px}td,p,pre{overflow-wrap:anywhere}pre{white-space:pre-wrap;background:#e6ecee;padding:16px}</style>`
const COLOUR: Record<string, string> = { passed: '#23744a', failed: '#b3322e' }
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

export function describeStep({ action, target, value, check, output, workflow_id }: Step, library: Record<string, Workflow> = {}): string {
  const control = target ? `${target.role} "${target.name}"` : ''
  switch (action) {
    case 'open_page': return `Open ${value}`
    case 'click': return `Click ${control}`
    case 'type': return `Type "${value}" into ${control}`
    case 'select_option': return `Choose "${value}" in ${control}`
    case 'press_key': return `Press ${value}`
    case 'wait_for': return `Wait for ${control || `"${value}"`}`
    case 'reload': return 'Reload the page'
    case 'upload_file': return `Upload "${value}" with ${control}`
    case 'run_workflow': return `Run ${library[workflow_id ?? '']?.name ?? 'a workflow'}`
    case 'save_output': return `Save ${value === 'url' ? 'the page address' : control} as ${output}`
    case 'check': {
      const field = check?.target ? `${check.target.role} "${check.target.name}"` : 'the field'
      const words = { text_visible: 'the page shows', error_shown: 'an error says', url_contains: 'the address contains', field_equals: `${field} is` }
      return check ? `Check that ${words[check.kind]} "${check.expected}"` : 'Check'
    }
  }
}

/** A page that stands alone. Everything in it may have come from a website, so all of it is escaped. */
export function reportHtml(wf: Workflow, r: RunResult, page = '', library: Record<string, Workflow> = {}): string {
  const steps = wf.steps.map((step) => {
    const done = r.steps.find((s) => s.step_id === step.id)
    const status = done?.status ?? 'skipped'
    return `<li><strong style="color:${COLOUR[status] ?? '#526870'}">${status}</strong> ${esc(describeStep(step, library))}
      ${done?.status === 'failed' ? `<p>${esc(done.message)}</p>` : ''}
      ${done?.screenshot ? `<img src="${esc(done.screenshot)}" alt="The page at this step">` : ''}</li>`
  })
  const outputs = Object.entries(r.outputs).map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`)
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file:; style-src 'unsafe-inline'">
<title>${esc(wf.name)}: ${STATUS[r.status]}</title>
${STYLE}
<h1>${esc(wf.name)}</h1>
<p><strong style="color:${COLOUR[r.status] ?? '#526870'}">${STATUS[r.status]}</strong>, version ${r.version}. ${esc(wf.description)}</p>
${r.error ? `<p>${esc(r.error)}</p>` : ''}
<h2>Steps</h2><ol>${steps.join('\n')}</ol>
${outputs.length ? `<h2>Outputs</h2><table>${outputs.join('')}</table>` : ''}
${page ? `<h2>What was on the page</h2><pre>${esc(page)}</pre>` : ''}
</html>`
}

const ITEM: Record<SuiteItemStatus, string> = { ...STATUS, skipped: 'Skipped', waiting: 'Not run' }

/** One page for the whole suite, linking to each workflow's own report. */
export function suiteReportHtml(name: string, r: SuiteResult): string {
  const count = (status: SuiteItemStatus) => r.items.filter((i) => i.status === status).length
  const parts = (['passed', 'failed', 'could_not_run', 'stopped', 'skipped'] as const).filter(count).map((s) => `${count(s)} ${ITEM[s].toLowerCase()}`)
  const rows = r.items.map((i) => `<tr><td><strong style="color:${COLOUR[i.status] ?? '#526870'}">${ITEM[i.status]}</strong></td>
    <td>${i.run_id && /^[\w-]+$/.test(i.run_id) ? `<a href="../${i.run_id}/report.html">${esc(i.workflow_name)}</a>` : esc(i.workflow_name)}${i.error ? `<p>${esc(i.error)}</p>` : ''}</td>
    <td>${i.seconds == null ? '' : `${i.seconds} s`}</td></tr>`)
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${esc(name)}: ${STATUS[r.status]}</title>
${STYLE}<style>table{width:100%;border-collapse:collapse}td{padding:10px 12px 10px 0;border-top:1px solid #c3cfd3;vertical-align:top}td:last-child{text-align:right;white-space:nowrap}p{margin:2px 0 0}a{color:#0b6477}</style>
<h1>${esc(name)}</h1>
<p><strong style="color:${COLOUR[r.status] ?? '#526870'}">${STATUS[r.status]}</strong>: ${parts.join(', ')}, in ${r.seconds} seconds. ${r.started_at ? esc(new Date(r.started_at).toLocaleString('en-CA')) : ''}</p>
<table>${rows.join('\n')}</table>
</html>`
}
