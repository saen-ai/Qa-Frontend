import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import type { Suite, SuiteItem, SuiteItemStatus, SuiteResult, Workflow } from '../contract/types'
import { dhqa } from './bridge'
import { Icon } from './icons'
import { Ticks } from './Panels'
import { Speed } from './Speed'

const WORDS: Record<SuiteItemStatus, string> = {
  passed: 'Passed', failed: 'Failed', could_not_run: 'Could not run', stopped: 'Stopped', skipped: 'Skipped', waiting: 'Waiting', running: 'Running', waiting_for_human: 'Waiting for you'
}
const summary = (r: SuiteResult) => {
  const count = (s: SuiteItemStatus) => r.items.filter((i) => i.status === s).length
  const parts = (['passed', 'failed', 'could_not_run', 'stopped', 'skipped'] as const).filter(count).map((s) => `${count(s)} ${WORDS[s].toLowerCase()}`)
  const seconds = Math.max(1, Math.round(r.seconds ?? 0))
  return `${parts.join(', ')} in ${seconds} ${seconds === 1 ? 'second' : 'seconds'}`
}

export function Suites({ workflows, busy }: { workflows: Workflow[]; busy: boolean }) {
  const [suites, setSuites] = useState<Suite[]>([])
  const [results, setResults] = useState<SuiteResult[]>([])
  const [openId, setOpenId] = useState<string | null>(null)
  const [name, setName] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)
  const [error, setError] = useState('')
  const load = useCallback(() => {
    void dhqa.backend.request<Suite[]>('GET', '/suites').then(setSuites).catch((e) => setError(e.message))
    void dhqa.backend.request<SuiteResult[]>('GET', '/suite-results?limit=200').then(setResults).catch(() => {})
  }, [])
  useEffect(() => { load(); return dhqa.suites.onChange((r) => { if (r.status !== 'running') load() }) }, [load])
  const open = suites.find((s) => s.id === openId)

  async function create(e: FormEvent) {
    e.preventDefault()
    const suite: Suite = { id: crypto.randomUUID(), name: name!.trim(), items: [] }
    if (!suite.name) return setError('Give the suite a name.')
    try {
      await dhqa.backend.request('PUT', `/suites/${suite.id}`, suite)
      setSuites((all) => [...all, suite]); setOpenId(suite.id); setName(null); setError('')
    } catch (err) { setError((err as Error).message) }
  }

  if (open) return <SuiteEditor key={open.id} suite={open} last={results.find((r) => r.suite_id === open.id) ?? null} workflows={workflows} busy={busy}
    onSaved={(s) => setSuites((all) => all.map((x) => x.id === s.id ? s : x))} onBack={() => { setOpenId(null); load() }} />
  return (
    <section className="list" aria-label="Suites">
      <header className="panel-head"><div className="head-row"><h1>Suites</h1><span className="grow" />
        <button className="button" onClick={() => setName(name === null ? '' : null)}><Icon name="add" />New suite</button></div>
        {name !== null && <form className="new" onSubmit={create}>
          <input className="field" autoFocus aria-label="Name for the new suite" placeholder="Lead tests" value={name} onChange={(e) => setName(e.target.value)} />
          <button className="button">Create</button>
        </form>}
        {error && <p className="why" role="alert">{error}</p>}
      </header>
      <div className="scroll flush">
        {!suites.length && <p className="empty">A suite runs several workflows in order with one click, and gives you one report for all of them.</p>}
        <ul className="lines">{suites.map((s) => {
          const mine = results.filter((r) => r.suite_id === s.id)
          return (
            <li key={s.id} className="wf">
              <button className="wf-open" onClick={() => setOpenId(s.id)}>
                <strong>{s.name}</strong>
                <span>{mine[0] && mine[0].status !== 'running' ? summary(mine[0]) : `${s.items.length} ${s.items.length === 1 ? 'workflow' : 'workflows'}, not run yet`}</span>
              </button>
              <div className="wf-side"><Ticks runs={mine.map((r) => ({ id: r.id, status: r.status }))} /></div>
              {deleting === s.id
                ? <span className="confirm">
                  <button className="button danger" onClick={() => dhqa.backend.request('DELETE', `/suites/${s.id}`).then(load, (e) => setError(e.message))}>Delete {s.name}</button>
                  <button className="button quiet" onClick={() => setDeleting(null)}>Keep it</button></span>
                : <button className="icon-button" aria-label={`Delete ${s.name}`} onClick={() => setDeleting(s.id)}><Icon name="close" /></button>}
            </li>
          )
        })}</ul>
      </div>
    </section>
  )
}

interface EditorProps { suite: Suite; last: SuiteResult | null; workflows: Workflow[]; busy: boolean; onSaved(s: Suite): void; onBack(): void }

function SuiteEditor({ suite: initial, last, workflows, busy, onSaved, onBack }: EditorProps) {
  const [suite, setSuite] = useState(initial)
  const [result, setResult] = useState<SuiteResult | null>(last)
  const [problems, setProblems] = useState<string[]>([])
  const [open, setOpen] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [dragged, setDragged] = useState<string | null>(null)
  const running = result?.status === 'running'
  const locked = running || busy

  const queue = useRef<Promise<void>>(Promise.resolve())
  const save = useCallback((next: Suite) => {
    queue.current = queue.current.catch(() => {}).then(async () => {
      await dhqa.backend.request('PUT', `/suites/${next.id}`, next)
      onSaved(next)
      setProblems((await dhqa.backend.request<{ problems: string[] }>('GET', `/suites/${next.id}/plan`)).problems)
    })
    return queue.current
  }, [onSaved])
  useEffect(() => {
    const timer = setTimeout(() => save(suite).catch((e) => setError(`Not saved: ${e.message}`)), 250)
    return () => clearTimeout(timer)
  }, [suite, save])
  const latest = useRef(suite)
  latest.current = suite
  useEffect(() => () => { void save(latest.current).catch(() => {}) }, [save])
  useEffect(() => dhqa.suites.onChange((r) => { if (r.suite_id === initial.id) setResult(r) }), [initial.id])

  const setItems = (f: (items: SuiteItem[]) => SuiteItem[]) => setSuite((s) => ({ ...s, items: f(s.items) }))
  const find = (id: string) => workflows.find((w) => w.id === id)
  function add(list: Workflow[]) {
    setItems((items) => {
      const all = [...items]
      for (const w of list) {
        let key = w.name
        for (let n = 2; all.some((i) => i.key === key); n++) key = `${w.name.slice(0, 44)}_${n}`
        all.push({ key, workflow_id: w.id, inputs: {} })
      }
      return all
    })
  }
  const move = (key: string, to: number) => setItems((items) => {
    const item = items.find((i) => i.key === key)!
    const rest = items.filter((i) => i.key !== key)
    return [...rest.slice(0, to), item, ...rest.slice(to)]
  })
  async function start() {
    setError('')
    try { await save(suite); setOpen(null); setResult(await dhqa.suites.start(suite.id)) } catch (e) { setError((e as Error).message) }
  }

  const ready = workflows.filter((w) => w.status === 'published')
  const unused = ready.filter((w) => !suite.items.some((i) => i.workflow_id === w.id))
  const results = new Map(result?.items.map((i) => [i.key, i]))

  return (
    <section className="designer" aria-label={`Suite ${suite.name}`}>
      <header className="panel-head">
        <div className="head-row">
          <button className="icon-button" aria-label="All suites" onClick={onBack}><Icon name="back" /></button>
          <input className="title-input" aria-label="Suite name" value={suite.name} disabled={locked} onChange={(e) => setSuite({ ...suite, name: e.target.value })} />
        </div>
        <p className="sub" role="status">{running ? 'Running…' : result ? `Last run: ${summary(result)}.` : 'Runs these workflows in order. If one fails, the others still run.'}</p>
      </header>

      <div className="scroll">
        <div className="steps-head"><h2>Workflows</h2></div>
        {!suite.items.length && <p className="empty">Add the workflows you want to test. Only published ones can be used, because they have already passed.</p>}
        <ol className="steps">
          {suite.items.map((item, i) => {
            const workflow = find(item.workflow_id)
            const done = results.get(item.key)
            const state = done?.status === 'running' ? 'now' : done?.status
            const isOpen = open === item.key && !locked
            const earlier = suite.items.slice(0, i).flatMap((e) => find(e.workflow_id)?.outputs.map((o) => ({ value: `{{${e.key}.${o.name}}}`, label: `${o.name} from ${e.key}` })) ?? [])
            return (
              <li key={item.key} className="step" data-state={state} aria-current={state === 'now' ? 'step' : undefined}
                onDragOver={(e) => { if (dragged) e.preventDefault() }} onDrop={(e) => { e.preventDefault(); if (dragged) move(dragged, i); setDragged(null) }}>
                <span className="node">{state === 'passed' ? <Icon name="check" /> : state === 'failed' ? <Icon name="close" /> : i + 1}</span>
                <div className="step-body">
                  <div className="step-line">
                    <button className="step-text" aria-expanded={isOpen} disabled={locked} onClick={() => setOpen(isOpen ? null : item.key)}>
                      <strong>{workflow?.name ?? 'A deleted workflow'}</strong>
                      {Object.values(item.inputs).some(Boolean) && <span className="hint"> with its own data</span>}
                    </button>
                    {done && done.status !== 'waiting' && <span className="state" data-status={done.status}>{WORDS[done.status]}{done.seconds != null && `, ${Math.max(1, Math.round(done.seconds))} s`}</span>}
                    <span className="step-tools">
                      <span className="grip" draggable={!locked} title="Drag to reorder" onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; setDragged(item.key) }} onDragEnd={() => setDragged(null)}><Icon name="grip" /></span>
                    </span>
                  </div>
                  {done?.error && <p className="why" data-mild={done.status === 'skipped' || undefined}>{done.error.replace(/^Step \w+: /, '')}</p>}
                  {isOpen && <>
                    <div className="step-editor">
                      {workflow?.inputs.length ? workflow.inputs.map((input) => {
                        const id = `${item.key}-${input.name}`
                        const set = (value: string) => setItems((items) => items.map((x) => x.key === item.key ? { ...x, inputs: { ...x.inputs, [input.name]: value } } : x))
                        return [
                          <label key={`${id}-l`} htmlFor={id}>{input.name}</label>,
                          <div key={id} className="value-field">
                            <input id={id} className="field" placeholder={input.default || 'Needs a value'} value={item.inputs[input.name] ?? ''} onChange={(e) => set(e.target.value)} />
                            {earlier.length > 0 && <select className="insert" aria-label={`Use an earlier result for ${input.name}`} value="" onChange={(e) => set(e.target.value)}>
                              <option value="" disabled>Use</option>{earlier.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                            </select>}
                          </div>
                        ]
                      }) : <p className="full">This workflow has no inputs to change.</p>}
                    </div>
                    <div className="step-actions">
                      <button className="link" disabled={i === 0} onClick={() => move(item.key, i - 1)}>Move up</button>
                      <button className="link" disabled={i === suite.items.length - 1} onClick={() => move(item.key, i + 1)}>Move down</button>
                      <button className="link danger" onClick={() => { setItems((items) => items.filter((x) => x.key !== item.key)); setOpen(null) }}>Remove</button>
                    </div>
                  </>}
                </div>
              </li>
            )
          })}
        </ol>
        {!locked && <div className="add-row">
          <select className="field" aria-label="Add a workflow" value="" onChange={(e) => add([find(e.target.value)!])}>
            <option value="" disabled>{ready.length ? 'Add a workflow' : 'Publish a workflow first'}</option>
            {ready.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
          {unused.length > 1 && <button className="button quiet" onClick={() => add(unused)}>Add all {unused.length}</button>}
        </div>}
      </div>

      <footer className="panel-foot">
        {error && <p className="why" role="alert">{error}</p>}
        {problems.length > 0 && suite.items.length > 0 && <details className="todo"><summary>{problems.length} {problems.length === 1 ? 'thing' : 'things'} to fix before it can run</summary><ul>{problems.map((p) => <li key={p}>{p}</li>)}</ul></details>}
        <div className="foot-row">
          <button className="button" disabled={locked || !suite.items.length || problems.length > 0} onClick={start}><Icon name="play" />Run all</button>
          <Speed />
          {result && !running && result.report_path && <button className="button quiet" onClick={() => dhqa.runs.openReport(`suite-${result.id}`).catch((e) => setError(e.message))}>View report</button>}
        </div>
      </footer>
    </section>
  )
}
