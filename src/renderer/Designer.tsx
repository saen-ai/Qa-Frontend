import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import type { RunResult, Step, Workflow, WorkflowDraft } from '../contract/types'
import type { TabState } from '../shared'
import { dhqa } from './bridge'
import { History } from './History'
import { Icon } from './icons'
import { Sentence } from './Sentence'
import { StepEditor, type Insertables } from './StepEditor'
import { nextId, renameInput, toName, withIds, withOutputs } from './steps'

const toDraft = ({ name, description, start_url, inputs, steps, outputs }: Workflow): WorkflowDraft => ({ name, description, start_url, inputs, steps, outputs })
const isBusy = (run: RunResult | null) => run?.status === 'running' || run?.status === 'waiting_for_human'
const STATE = { draft: 'draft', tested: 'passed, ready to publish', published: 'published' }
const RESULT: Record<string, string> = { passed: 'Passed.', failed: 'Failed.', could_not_run: 'Could not run.', stopped: 'Stopped.' }

interface Props { workflow: Workflow; workflows: Workflow[]; activeTab?: TabState; recording: boolean; onSaved(w: Workflow): void; onBack(): void }

export function Designer({ workflow, workflows, activeTab, recording, onSaved, onBack }: Props) {
  const [draft, setDraft] = useState(() => toDraft(workflow))
  const [saved, setSaved] = useState(workflow)
  const [undo, setUndo] = useState<WorkflowDraft[]>([])
  const [open, setOpen] = useState<string | null>(null)
  const [problems, setProblems] = useState<string[]>([])
  const [run, setRun] = useState<RunResult | null>(null)
  const [error, setError] = useState('')
  const [secrets, setSecrets] = useState<string[]>([])
  const [showHistory, setShowHistory] = useState(false)
  const [dragged, setDragged] = useState<string | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const busy = isBusy(run)

  // Saving: a moment after the last change, and always before a run.
  const latest = useRef(draft)
  const stored = useRef(JSON.stringify(draft))
  const saving = useRef<Promise<void>>(Promise.resolve())
  const save = useCallback(() => {
    saving.current = saving.current.catch(() => {}).then(async () => {
      const body = JSON.stringify(latest.current)
      if (body !== stored.current) {
        const result = await dhqa.backend.request<Workflow>('PUT', `/workflows/${workflow.id}`, latest.current)
        stored.current = body
        setSaved(result)
        onSaved(result)
      }
      const plan = await dhqa.backend.request<{ problems: string[] }>('GET', `/workflows/${workflow.id}/plan`)
      setProblems(plan.problems)
      setError('')
    })
    return saving.current
  }, [workflow.id, onSaved])
  useEffect(() => {
    latest.current = draft
    const timer = setTimeout(() => save().catch((e) => setError(`Not saved: ${e.message}`)), 400)
    return () => clearTimeout(timer)
  }, [draft, save])
  useEffect(() => () => { void save().catch(() => {}) }, [save])
  useEffect(() => { void dhqa.secrets.list().then((all) => setSecrets(all.map((s) => s.name))) }, [open])

  useEffect(() => dhqa.runs.onChange((r) => {
    if (r.workflow_id !== workflow.id) return
    setRun(r)
    if (!isBusy(r)) void dhqa.backend.request<Workflow>('GET', `/workflows/${workflow.id}`).then((w) => { setSaved(w); onSaved(w) }).catch(() => {})
  }), [workflow.id, onSaved])

  const change = useCallback((next: WorkflowDraft | ((d: WorkflowDraft) => WorkflowDraft), remember = true) => {
    setDraft((now) => {
      const result = withOutputs(typeof next === 'function' ? next(now) : next)
      if (remember) setUndo((u) => [...u.slice(-49), now])
      return result
    })
  }, [])
  const setSteps = (f: (steps: Step[]) => Step[]) => change((d) => ({ ...d, steps: f(d.steps) }))

  // Recording: what the owner does is added after the steps that were already there.
  const before = useRef<Step[]>([])
  useEffect(() => dhqa.record.onSteps((steps) => change((d) => ({ ...d, steps: withIds(before.current, steps) }), false)), [change])
  async function toggleRecording() {
    setError('')
    try {
      if (recording) return await dhqa.record.stop()
      before.current = draft.steps
      const url = await dhqa.record.start()
      setUndo((u) => [...u, draft])
      setOpen(null)
      if (!draft.start_url && !draft.steps.length) change((d) => ({ ...d, start_url: url }), false)
    } catch (e) { setError((e as Error).message) }
  }

  async function start(from?: string, to?: string) {
    setError('')
    try {
      await save()
      setRun(await dhqa.runs.start({ workflowId: workflow.id, inputs: {}, from, to }))
    } catch (e) { setError((e as Error).message) }
  }
  async function publish() {
    try {
      const w = await dhqa.backend.request<Workflow>('POST', `/workflows/${workflow.id}/publish`, { version: saved.version })
      setSaved(w)
      onSaved(w)
    } catch (e) { setError((e as Error).message) }
  }

  function addStep(after?: string) {
    const id = nextId(draft.steps)
    setSteps((steps) => {
      const at = after ? steps.findIndex((s) => s.id === after) + 1 : steps.length
      return [...steps.slice(0, at), { id, action: 'click' }, ...steps.slice(at)]
    })
    setOpen(id)
  }
  function move(id: string, before: string | null) {
    if (id === before) return
    setSteps((steps) => {
      const step = steps.find((s) => s.id === id)!
      const rest = steps.filter((s) => s.id !== id)
      const at = before ? rest.findIndex((s) => s.id === before) : rest.length
      return [...rest.slice(0, at), step, ...rest.slice(at)]
    })
  }
  const shift = (index: number, by: number) => {
    const to = index + by
    if (to < 0 || to >= draft.steps.length) return
    move(draft.steps[index].id, draft.steps[by > 0 ? to + 1 : to]?.id ?? null)
  }

  const results = useMemo(() => new Map(run?.steps.map((s) => [s.step_id, s])), [run])
  const current = busy ? draft.steps.find((s) => !results.has(s.id) && (!run!.steps.length || draft.steps.indexOf(s) > draft.steps.findIndex((x) => x.id === run!.steps.at(-1)!.step_id)))?.id : null
  const published = workflows.filter((w) => w.id !== workflow.id)
  const locked = busy || recording
  const unsaved = JSON.stringify(draft) !== stored.current

  const insertFor = (index: number): Insertables => ({
    inputs: draft.inputs.map((i) => i.name), secrets,
    outputs: draft.steps.slice(0, index).flatMap((s) => s.action === 'save_output' && s.output ? [s.output] : workflows.find((w) => w.id === s.workflow_id)?.outputs.map((o) => o.name) ?? [])
  })

  return (
    <section className="designer" aria-label={`Workflow ${draft.name}`}>
      <header className="panel-head">
        <div className="head-row">
          <button className="icon-button" aria-label="All workflows" onClick={onBack}><Icon name="back" /></button>
          <input className="title-input" aria-label="Workflow name" value={draft.name} disabled={locked} spellCheck={false} onChange={(e) => change({ ...draft, name: toName(e.target.value) })} />
          <button className="button quiet" aria-expanded={showHistory} onClick={() => setShowHistory(!showHistory)}>History</button>
        </div>
        <input className="plain-input" aria-label="What this workflow does" placeholder="Say what it does, so the agent knows when to use it" value={draft.description} disabled={locked} onChange={(e) => change({ ...draft, description: e.target.value })} />
        <p className="sub">Version {saved.version}, {STATE[saved.status]}. {unsaved ? 'Saving…' : 'Saved.'}{run && !busy ? ` Last run: ${RESULT[run.status]}` : ''}</p>
      </header>

      {showHistory ? <History workflow={saved} onRestore={(w) => { change(toDraft({ ...w, name: draft.name })); setShowHistory(false) }} /> : (
        <div className="scroll">
          <fieldset className="setup" disabled={locked}>
            <legend className="sr-only">Setup</legend>
            <label htmlFor="start">Start page</label>
            <div className="row-field">
              <input id="start" className="field" placeholder="Wherever the tab is" value={draft.start_url ?? ''} spellCheck={false} onChange={(e) => change({ ...draft, start_url: e.target.value || null })} />
              {activeTab?.url && activeTab.url !== draft.start_url && <button type="button" className="button quiet" onClick={() => change({ ...draft, start_url: activeTab.url })}>Use this page</button>}
            </div>
            {draft.inputs.map((input, i) => (
              <InputRow key={i} name={input.name} value={input.default ?? ''} taken={draft.inputs.map((x) => x.name)}
                onRename={(to) => change(renameInput(draft, input.name, to))}
                onValue={(v) => change({ ...draft, inputs: draft.inputs.map((x) => x === input ? { ...x, default: v } : x) })}
                onRemove={() => change({ ...draft, inputs: draft.inputs.filter((x) => x !== input) })} />
            ))}
            <span />
            <button type="button" className="link" onClick={() => {
              let n = draft.inputs.length + 1
              while (draft.inputs.some((i) => i.name === `input_${n}`)) n++
              change({ ...draft, inputs: [...draft.inputs, { name: `input_${n}`, description: '', default: '', required: true }] })
            }}><Icon name="add" />Add an input with dummy data</button>
          </fieldset>

          <div className="steps-head">
            <h2>Steps</h2>
            <button className="button quiet" disabled={!undo.length || locked} onClick={() => { setDraft(undo.at(-1)!); setUndo(undo.slice(0, -1)) }}><Icon name="undo" />Undo</button>
            <button className="button quiet record" data-on={recording || undefined} disabled={busy} onClick={toggleRecording}><i />{recording ? 'Stop recording' : 'Record'}</button>
          </div>

          {!draft.steps.length && <p className="empty">Press Record and do the task on the page, or add steps one at a time.</p>}
          <ol className="steps">
            {draft.steps.map((step, i) => {
              const result = results.get(step.id)
              const state = step.id === current ? 'now' : result?.status
              const isOpen = open === step.id && !locked
              return (
                <li key={step.id} className="step" data-state={state} data-off={step.disabled || undefined} data-over={over === step.id || undefined} aria-current={step.id === current ? 'step' : undefined}
                  onDragOver={(e: DragEvent) => { if (dragged) { e.preventDefault(); setOver(step.id) } }}
                  onDrop={(e) => { e.preventDefault(); if (dragged) move(dragged, step.id); setDragged(null); setOver(null) }}>
                  <span className="node">{state === 'passed' ? <Icon name="check" /> : state === 'failed' ? <Icon name="close" /> : i + 1}</span>
                  <div className="step-body">
                    <div className="step-line">
                      <button className="step-text" aria-expanded={isOpen} disabled={locked} onClick={() => setOpen(isOpen ? null : step.id)}><Sentence step={step} workflows={workflows} /></button>
                      <span className="step-tools">
                        <button className="icon-button" aria-label={`Run only step ${i + 1}`} title="Run only this step" disabled={locked} onClick={() => start(step.id, step.id)}><Icon name="play" /></button>
                        <span className="grip" draggable={!locked} title="Drag to reorder" onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; setDragged(step.id) }} onDragEnd={() => { setDragged(null); setOver(null) }}><Icon name="grip" /></span>
                      </span>
                    </div>
                    {result?.status === 'failed' && <p className="why" role="alert">{result.message.replace(/^Step \w+: /, '')}</p>}
                    {isOpen && <>
                      <StepEditor step={step} workflows={published} insert={insertFor(i)} onChange={(s) => setSteps((steps) => steps.map((x) => x.id === s.id ? s : x))} />
                      <div className="step-actions">
                        <button className="link" onClick={() => addStep(step.id)}>Add step below</button>
                        <button className="link" onClick={() => start(step.id)}>Run from here</button>
                        <button className="link" disabled={i === 0} onClick={() => shift(i, -1)}>Move up</button>
                        <button className="link" disabled={i === draft.steps.length - 1} onClick={() => shift(i, 1)}>Move down</button>
                        <button className="link" onClick={() => { const id = nextId(draft.steps); setSteps((s) => [...s.slice(0, i + 1), { ...step, id }, ...s.slice(i + 1)]); setOpen(id) }}>Duplicate</button>
                        <button className="link" onClick={() => setSteps((s) => s.map((x) => x.id === step.id ? { ...x, disabled: !x.disabled } : x))}>{step.disabled ? 'Turn on' : 'Turn off'}</button>
                        <button className="link danger" onClick={() => { setSteps((s) => s.filter((x) => x.id !== step.id)); setOpen(null) }}>Delete</button>
                      </div>
                    </>}
                  </div>
                </li>
              )
            })}
          </ol>
          <button className="add-step" disabled={locked} onClick={() => addStep()}
            onDragOver={(e) => { if (dragged) e.preventDefault() }} onDrop={() => { if (dragged) move(dragged, null); setDragged(null) }}><Icon name="add" />Add step</button>
        </div>
      )}

      <footer className="panel-foot">
        {(error || (run && !busy && run.error && !run.steps.some((s) => s.status === 'failed'))) && <p className="why" role="alert">{error || run!.error}</p>}
        {problems.length > 0 && <details className="todo"><summary>{problems.length} {problems.length === 1 ? 'thing' : 'things'} to fix before it can run</summary><ul>{problems.map((p) => <li key={p}>{friendly(p, draft.steps)}</li>)}</ul></details>}
        <div className="foot-row">
          <button className="button" disabled={locked || problems.length > 0} onClick={() => start()}><Icon name="play" />Run</button>
          <Speed />
          {run && !busy && run.report_path && <button className="button quiet" onClick={() => dhqa.runs.openReport(run.run_id).catch((e) => setError(e.message))}>View report</button>}
          <span className="grow" />
          {saved.status === 'draft' && <span className="hint">Publish after it passes</span>}
          <button className="button quiet" disabled={locked || unsaved || saved.status !== 'tested'} onClick={publish}>{saved.status === 'published' ? 'Published' : 'Publish'}</button>
        </div>
      </footer>
    </section>
  )
}

const SPEEDS: [string, number][] = [['Fast', 0], ['Slow', 1000], ['Slowest', 2500]]

/** Works during a run too, so the owner can slow down for the interesting part. */
function Speed() {
  const [pace, setPace] = useState(() => Number(localStorage.getItem('pace')) || 0)
  useEffect(() => { dhqa.runs.setPace(pace); localStorage.setItem('pace', String(pace)) }, [pace])
  return <select className="speed" aria-label="Speed" title="How fast DHQA works" value={pace} onChange={(e) => setPace(Number(e.target.value))}>
    {SPEEDS.map(([label, ms]) => <option key={label} value={ms}>{label}</option>)}
  </select>
}

/** Problems name steps by their hidden ID; people see step numbers. */
const friendly = (problem: string, steps: Step[]) => problem.replace(/^Step (\w+)/, (all, id) => { const i = steps.findIndex((s) => s.id === id); return i < 0 ? all : `Step ${i + 1}` })

function InputRow({ name, value, taken, onRename, onValue, onRemove }: { name: string; value: string; taken: string[]; onRename(n: string): void; onValue(v: string): void; onRemove(): void }) {
  const [text, setText] = useState(name)
  useEffect(() => setText(name), [name])
  const finish = () => {
    const next = toName(text)
    if (next && next !== name && !taken.includes(next)) onRename(next)
    else setText(name)
  }
  return <>
    <input className="field name" aria-label="Input name" value={text} spellCheck={false} onChange={(e) => setText(e.target.value)} onBlur={finish} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
    <div className="row-field">
      <input className="field" aria-label={`Dummy value for ${name}`} placeholder="Dummy value" value={value} onChange={(e) => onValue(e.target.value)} />
      <button type="button" className="icon-button" aria-label={`Remove input ${name}`} onClick={onRemove}><Icon name="close" /></button>
    </div>
  </>
}
