import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import type { Check, InputField, Step, StepAction, Target, Workflow } from '../contract/types'
import type { TestFile } from '../shared'
import { dhqa } from './bridge'
import { Icon } from './icons'
import { ACTIONS, applyPick, CHECKS, ROLES, toName } from './steps'

export interface Insertables { inputs: string[]; outputs: string[]; secrets: string[] }

function Row({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId()
  return <><label htmlFor={id}>{label}</label><div className="row-field">{children(id)}</div></>
}

/** A text box with a menu that inserts inputs, saved values and passwords. */
export function ValueField({ id, value, onChange, insert, placeholder }: { id?: string; value: string; onChange(v: string): void; insert: Insertables; placeholder?: string }) {
  const box = useRef<HTMLInputElement>(null)
  const add = (text: string) => {
    const at = box.current?.selectionStart ?? value.length
    onChange(value.slice(0, at) + text + value.slice(box.current?.selectionEnd ?? at))
  }
  const group = (label: string, kind: string, names: string[]) => names.length > 0 && (
    <optgroup label={label}>{names.map((n) => <option key={n} value={`{{${kind}.${n}}}`}>{n}</option>)}</optgroup>
  )
  return (
    <div className="value-field">
      <input ref={box} id={id} className="field" value={value} placeholder={placeholder} spellCheck={false} onChange={(e) => onChange(e.target.value)} />
      <select className="insert" aria-label="Insert a value" value="" onChange={(e) => add(e.target.value)}>
        <option value="" disabled>Insert</option>
        {group('Inputs', 'input', insert.inputs)}
        {group('Saved by earlier steps', 'output', insert.outputs)}
        {group('Passwords', 'secret', insert.secrets)}
        <option value="{{unique}}">Something different every run</option>
      </select>
    </div>
  )
}

function TargetField({ target, onChange, onPick, picking }: { target?: Target | null; onChange(t: Target): void; onPick(): void; picking: boolean }) {
  const now = target ?? { role: 'button', name: '', exact: true }
  return (
    <>
      <Row label="Control">{(id) => <>
        <input id={id} className="field" value={now.name} placeholder="Its label on the page" onChange={(e) => onChange({ ...now, name: e.target.value })} />
        <button type="button" className="button quiet" disabled={picking} onClick={onPick}><Icon name="aim" />Pick on page</button>
      </>}</Row>
      <Row label="Kind">{(id) => <>
        <select id={id} className="field" value={now.role} onChange={(e) => onChange({ ...now, role: e.target.value })}>
          {[...new Set([...ROLES, now.role])].map((r) => <option key={r}>{r}</option>)}
        </select>
        {now.nth != null && <label className="inline">Number
          <input className="field tiny" type="number" min={1} value={now.nth + 1} onChange={(e) => onChange({ ...now, nth: Math.max(0, Number(e.target.value) - 1) })} /> on the page
        </label>}
      </>}</Row>
    </>
  )
}

interface Props {
  step: Step
  workflows: Workflow[]
  insert: Insertables
  onChange(step: Step): void
}

export function StepEditor({ step, workflows, insert, onChange }: Props) {
  const [picking, setPicking] = useState(false)
  const [error, setError] = useState('')
  const set = (changes: Partial<Step>) => onChange({ ...step, ...changes })

  async function pick() {
    setError('')
    setPicking(true)
    try {
      const picked = await dhqa.pick()
      if (picked) onChange(applyPick(step, picked))
    } catch (e) { setError((e as Error).message) } finally { setPicking(false) }
  }
  function changeAction(action: StepAction) {
    const keepsTarget = ['click', 'type', 'select_option', 'wait_for', 'save_output', 'upload_file']
    const keepsValue = ['type', 'select_option']
    onChange({
      id: step.id, action, disabled: step.disabled, timeout_ms: step.timeout_ms,
      target: keepsTarget.includes(action) ? step.target : null,
      value: action === 'save_output' && !step.target ? 'url' : keepsValue.includes(action) && keepsValue.includes(step.action) ? step.value : null,
      ...(action === 'check' && { check: { kind: 'text_visible', expected: '' } })
    })
  }

  const target = <TargetField target={step.target} picking={picking} onPick={pick} onChange={(t) => set({ target: t })} />
  const value = (label: string, placeholder?: string) => (
    <Row label={label}>{(id) => <ValueField id={id} value={step.value ?? ''} placeholder={placeholder} insert={insert} onChange={(v) => set({ value: v })} />}</Row>
  )

  function details(): ReactNode {
    switch (step.action) {
      case 'click': return target
      case 'type': return <>{target}{value('Text')}</>
      case 'select_option': return <>{target}{value('Option')}</>
      case 'upload_file': return <>{target}<FileField value={step.value ?? ''} onChange={(v) => set({ value: v })} /></>
      case 'open_page': return value('Address', 'https://')
      case 'press_key': return value('Key', 'Enter, Tab, Escape')
      case 'reload': return null
      case 'wait_for': {
        const forText = !step.target
        return <>
          <Row label="Wait for">{(id) => <select id={id} className="field" value={forText ? 'text' : 'control'} onChange={(e) => set(e.target.value === 'text' ? { target: null, value: '' } : { target: { role: 'button', name: '', exact: true }, value: null })}>
            <option value="text">Text on the page</option><option value="control">A control</option>
          </select>}</Row>
          {forText ? <>{value('Text')}<PickText onPick={pick} picking={picking} /></> : target}
        </>
      }
      case 'save_output': {
        const address = step.value === 'url'
        return <>
          <Row label="Save">{(id) => <select id={id} className="field" value={address ? 'url' : 'field'} onChange={(e) => set(e.target.value === 'url' ? { value: 'url', target: null } : { value: null, target: step.target ?? { role: 'textbox', name: '', exact: true } })}>
            <option value="url">The page address</option><option value="field">A field's value</option>
          </select>}</Row>
          {!address && target}
          <Row label="Call it">{(id) => <input id={id} className="field" value={step.output ?? ''} placeholder="lead_url" onChange={(e) => set({ output: toName(e.target.value) || null })} />}</Row>
        </>
      }
      case 'check': {
        const check: Check = step.check ?? { kind: 'text_visible', expected: '' }
        const setCheck = (changes: Partial<Check>) => set({ check: { ...check, ...changes } })
        return <>
          <Row label="Check that">{(id) => <select id={id} className="field" value={check.kind} onChange={(e) => setCheck({ kind: e.target.value as Check['kind'], target: null })}>
            {CHECKS.map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}
          </select>}</Row>
          {check.kind === 'field_equals' && <TargetField target={check.target ?? { role: 'textbox', name: '', exact: true }} picking={picking} onPick={pick} onChange={(t) => setCheck({ target: t })} />}
          <Row label={check.kind === 'field_equals' ? 'Value' : 'Text'}>{(id) => <ValueField id={id} value={check.expected} insert={insert} onChange={(expected) => setCheck({ expected })} />}</Row>
          {(check.kind === 'text_visible' || check.kind === 'error_shown') && <PickText onPick={pick} picking={picking} />}
        </>
      }
      case 'run_workflow': {
        const inner = workflows.find((w) => w.id === step.workflow_id)
        return <>
          <Row label="Workflow">{(id) => <select id={id} className="field" value={step.workflow_id ?? ''} onChange={(e) => set({ workflow_id: e.target.value, inputs: {} })}>
            <option value="" disabled>Choose one</option>
            {workflows.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>}</Row>
          {inner?.inputs.map((i: InputField) => <Row key={i.name} label={i.name}>{(id) =>
            <ValueField id={id} value={step.inputs?.[i.name] ?? ''} placeholder={i.default ?? ''} insert={insert} onChange={(v) => set({ inputs: { ...step.inputs, [i.name]: v } })} />}</Row>)}
        </>
      }
    }
  }

  return (
    <div className="step-editor">
      <Row label="Do">{(id) => <select id={id} className="field" value={step.action} onChange={(e) => changeAction(e.target.value as StepAction)}>
        {ACTIONS.map(([action, label]) => <option key={action} value={action}>{label}</option>)}
      </select>}</Row>
      {details()}
      {!['reload', 'press_key', 'run_workflow', 'open_page'].includes(step.action) && (
        <Row label="Give it">{(id) => <><input id={id} className="field tiny" type="number" min={1} max={120} value={Math.round((step.timeout_ms ?? 15000) / 1000)}
          onChange={(e) => set({ timeout_ms: Math.min(120, Math.max(1, Number(e.target.value))) * 1000 })} /> seconds to appear</>}</Row>
      )}
      {error && <p className="why full" role="alert">{error}</p>}
    </div>
  )
}

function PickText({ onPick, picking }: { onPick(): void; picking: boolean }) {
  return <><span /><div className="row-field"><button type="button" className="button quiet" disabled={picking} onClick={onPick}><Icon name="aim" />Pick on page</button></div></>
}

function FileField({ value, onChange }: { value: string; onChange(name: string): void }) {
  const [files, setFiles] = useState<TestFile[] | null>(null)
  const [error, setError] = useState('')
  const load = () => dhqa.files.list().then(setFiles)
  useEffect(() => { void load() }, [])
  async function choose() {
    setError('')
    try {
      const name = await dhqa.files.choose()
      if (name) { await load(); onChange(name) }
    } catch (e) { setError((e as Error).message) }
  }
  const missing = files && value && !files.some((f) => f.name === value)
  return <>
    <Row label="File">{(id) => <>
      <select id={id} className="field" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="" disabled>{files?.length ? 'Choose a test file' : 'No test files yet'}</option>
        {missing && <option value={value}>{value}</option>}
        {files?.map((f) => <option key={f.name}>{f.name}</option>)}
      </select>
      <button type="button" className="button quiet" onClick={choose}>From this computer</button>
    </>}</Row>
    {missing && <p className="why full" role="alert">DHQA does not have a copy of {value} yet. Press From this computer and choose it once.</p>}
    {error && <p className="why full" role="alert">{error}</p>}
  </>
}
