import { useEffect, useState } from 'react'
import type { RunResult, Workflow } from '../contract/types'
import { dhqa } from './bridge'

export const RUN_WORDS: Record<RunResult['status'], string> = { passed: 'Passed', failed: 'Failed', could_not_run: 'Could not run', stopped: 'Stopped', running: 'Running', waiting_for_human: 'Waiting for you' }

export function RunRow({ run, name }: { run: RunResult; name: string }) {
  const [error, setError] = useState('')
  return (
    <li className="line">
      <div><strong>{name}</strong><p>{error || run.error || `${run.steps.filter((s) => s.status === 'passed').length} steps passed`}</p></div>
      <span className="state" data-status={run.status}>{RUN_WORDS[run.status]}</span>
      {run.report_path && <button className="button quiet" onClick={() => dhqa.runs.openReport(run.run_id).catch((e) => setError(e.message))}>View report</button>}
    </li>
  )
}

export function History({ workflow, onRestore }: { workflow: Workflow; onRestore(w: Workflow): void }) {
  const [versions, setVersions] = useState<Workflow[]>([])
  const [runs, setRuns] = useState<RunResult[]>([])
  useEffect(() => {
    void dhqa.backend.request<Workflow[]>('GET', `/workflows/${workflow.id}/versions`).then(setVersions).catch(() => {})
    void dhqa.backend.request<RunResult[]>('GET', `/runs?workflow_id=${workflow.id}&limit=30`).then(setRuns).catch(() => {})
  }, [workflow])
  return (
    <div className="scroll">
      <h2 className="section">Versions</h2>
      <ul className="lines">{versions.map((v) => (
        <li key={v.version} className="line">
          <div><strong>Version {v.version}</strong><p>{v.steps.length} steps</p></div>
          <span className="state" data-status={v.status}>{{ draft: 'Draft', tested: 'Tested', published: 'Published' }[v.status]}</span>
          {v.version !== workflow.version && <button className="button quiet" onClick={() => onRestore(v)}>Go back to this</button>}
        </li>
      ))}</ul>
      <h2 className="section">Runs</h2>
      {runs.length ? <ul className="lines">{runs.map((r) => <RunRow key={r.run_id} run={r} name={`Version ${r.version}`} />)}</ul> : <p className="empty">Not run yet.</p>}
    </div>
  )
}
