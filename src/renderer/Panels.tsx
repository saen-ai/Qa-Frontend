import { useCallback, useEffect, useState, type FormEvent } from 'react'
import type { RunResult, Workflow } from '../contract/types'
import type { Site, TestFile } from '../shared'
import { dhqa } from './bridge'
import { RunRow } from './History'
import { Icon } from './icons'
import { toName } from './steps'

/** The last ten results, oldest first. */
export function Ticks({ runs }: { runs: { id: string; status: string }[] }) {
  const last = runs.slice(0, 10).reverse()
  const passed = last.filter((r) => r.status === 'passed').length
  return <span className="ticks" role="img" aria-label={last.length ? `${passed} of the last ${last.length} runs passed` : 'Not run yet'}>
    {Array.from({ length: 10 - last.length }, (_, i) => <i key={`n${i}`} data-status="none" />)}
    {last.map((r) => <i key={r.id} data-status={r.status} />)}
  </span>
}

export function WorkflowList({ workflows, onOpen, onChanged }: { workflows: Workflow[]; onOpen(id: string): void; onChanged(): void }) {
  const [runs, setRuns] = useState<RunResult[]>([])
  const [naming, setNaming] = useState(false)
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [deleting, setDeleting] = useState<string | null>(null)
  useEffect(() => { void dhqa.backend.request<RunResult[]>('GET', '/runs?limit=500').then(setRuns).catch(() => {}) }, [workflows])

  async function create(e: FormEvent) {
    e.preventDefault()
    try {
      const w = await dhqa.backend.request<Workflow>('POST', '/workflows', { name: toName(name), description: '' })
      onChanged()
      onOpen(w.id)
    } catch (err) { setError(toName(name).length < 3 ? 'Use a name with at least 3 letters.' : (err as Error).message) }
  }
  async function remove(id: string) {
    try { await dhqa.backend.request('DELETE', `/workflows/${id}`); setDeleting(null); onChanged() } catch (err) { setError((err as Error).message) }
  }

  return (
    <section className="list" aria-label="Workflows">
      <header className="panel-head"><div className="head-row"><h1>Workflows</h1><span className="grow" />
        <button className="button" onClick={() => setNaming(!naming)}><Icon name="add" />New workflow</button></div>
        {naming && <form className="new" onSubmit={create}>
          <input className="field" autoFocus aria-label="Name for the new workflow" placeholder="create lead" value={name} onChange={(e) => setName(e.target.value)} />
          <button className="button">Create</button>
        </form>}
        {error && <p className="why" role="alert">{error}</p>}
      </header>
      <div className="scroll flush">
        {!workflows.length && <p className="empty">A workflow is a task DHQA can repeat, like logging in or creating a Lead. Make your first one to get started.</p>}
        <ul className="lines">{workflows.map((w) => (
          <li key={w.id} className="wf">
            <button className="wf-open" onClick={() => onOpen(w.id)}>
              <strong>{w.name}</strong>
              <span>{w.description || `${w.steps.length} ${w.steps.length === 1 ? 'step' : 'steps'}`}</span>
            </button>
            <div className="wf-side"><Ticks runs={runs.filter((r) => r.workflow_id === w.id).map((r) => ({ id: r.run_id, status: r.status }))} />
              <span className="state" data-status={w.status}>{{ draft: 'Draft', tested: 'Tested', published: 'Published' }[w.status]}</span></div>
            {deleting === w.id
              ? <span className="confirm"><button className="button danger" onClick={() => remove(w.id)}>Delete {w.name}</button><button className="button quiet" onClick={() => setDeleting(null)}>Keep it</button></span>
              : <button className="icon-button" aria-label={`Delete ${w.name}`} onClick={() => setDeleting(w.id)}><Icon name="close" /></button>}
          </li>
        ))}</ul>
      </div>
    </section>
  )
}

export function Runs({ workflows }: { workflows: Workflow[] }) {
  const [runs, setRuns] = useState<RunResult[] | null>(null)
  const load = useCallback(() => { void dhqa.backend.request<RunResult[]>('GET', '/runs?limit=100').then(setRuns).catch(() => setRuns([])) }, [])
  useEffect(() => { load(); return dhqa.runs.onChange(load) }, [load])
  return (
    <section className="list" aria-label="Runs">
      <header className="panel-head"><h1>Runs</h1></header>
      <div className="scroll">
        {runs && !runs.length && <p className="empty">Every full run of a workflow shows up here with its report.</p>}
        <ul className="lines">{runs?.map((r) => <RunRow key={r.run_id} run={r} name={workflows.find((w) => w.id === r.workflow_id)?.name ?? 'Deleted workflow'} />)}</ul>
      </div>
    </section>
  )
}

export function useSites(): Site[] {
  const [sites, setSites] = useState<Site[]>([])
  useEffect(() => {
    const load = () => void dhqa.sites.list().then(setSites)
    load()
    return dhqa.sites.onChange(load)
  }, [])
  return sites
}

export function Settings() {
  const sites = useSites()
  const [secrets, setSecrets] = useState<{ name: string; host: string }[]>([])
  const [name, setName] = useState('')
  const [host, setHost] = useState('')
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  const [files, setFiles] = useState<TestFile[]>([])
  const load = () => { void dhqa.secrets.list().then(setSecrets); void dhqa.files.list().then(setFiles) }
  useEffect(load, [])
  async function add(e: FormEvent) {
    e.preventDefault()
    try {
      await dhqa.secrets.set(toName(name), host || sites[0]?.host, value)
      setName(''); setValue(''); setError(''); load()
    } catch (err) { setError((err as Error).message) }
  }
  return (
    <section className="list" aria-label="Settings">
      <header className="panel-head"><h1>Settings</h1></header>
      <div className="scroll">
        <h2 className="section">Approved sites</h2>
        {sites.length ? <ul className="lines">{sites.map((s) => (
          <li key={s.host} className="line"><div><strong>{s.host}</strong>{s.label && <p>{s.label}</p>}</div>
            <button className="button quiet" onClick={() => dhqa.sites.remove(s.host)}>Remove</button></li>
        ))}</ul> : <p className="empty">Open a site, then press Approve site in the address bar.</p>}
        <h2 className="section">Test files</h2>
        <p className="empty">Copies DHQA keeps for Upload steps. It can never upload anything else from your computer.</p>
        <ul className="lines">{files.map((f) => (
          <li key={f.name} className="line"><div><strong>{f.name}</strong><p>{f.size < 1024 ? `${f.size} bytes` : f.size < 1048576 ? `${Math.round(f.size / 1024)} KB` : `${(f.size / 1048576).toFixed(1)} MB`}</p></div>
            <button className="button quiet" onClick={() => dhqa.files.remove(f.name).then(load)}>Remove</button></li>
        ))}</ul>
        <button className="button quiet" onClick={() => dhqa.files.choose().then(load, (e) => setError(e.message))}>Add a file from this computer</button>
        <h2 className="section">Saved passwords</h2>
        <p className="empty">Kept encrypted on this computer. Each one is typed only into a password field on its own site, and never shown again.</p>
        <ul className="lines">{secrets.map((s) => (
          <li key={s.name} className="line"><div><strong>{s.name}</strong><p>{s.host}</p></div>
            <button className="button quiet" onClick={() => dhqa.secrets.remove(s.name).then(load)}>Remove</button></li>
        ))}</ul>
        {sites.length > 0 && <form className="step-editor" onSubmit={add}>
          <label htmlFor="secret-name">Name</label><input id="secret-name" className="field" required placeholder="sf_password" value={name} onChange={(e) => setName(e.target.value)} />
          <label htmlFor="secret-site">Site</label><select id="secret-site" className="field" value={host || sites[0].host} onChange={(e) => setHost(e.target.value)}>{sites.map((s) => <option key={s.host}>{s.host}</option>)}</select>
          <label htmlFor="secret-value">Password</label><input id="secret-value" className="field" type="password" required autoComplete="off" value={value} onChange={(e) => setValue(e.target.value)} />
          {error && <p className="why full" role="alert">{error}</p>}
          <div className="full end"><button className="button">Save password</button></div>
        </form>}
      </div>
    </section>
  )
}
