import type { Check, Step, StepAction, Target, WorkflowDraft } from '../contract/types'
import type { Picked } from '../shared'

export const ACTIONS: [StepAction, string][] = [
  ['click', 'Click'], ['type', 'Type into a field'], ['select_option', 'Choose from a list'], ['upload_file', 'Upload a file'], ['check', 'Check something'],
  ['wait_for', 'Wait for something'], ['open_page', 'Open a page'], ['press_key', 'Press a key'], ['reload', 'Reload the page'],
  ['save_output', 'Save a value for later'], ['run_workflow', 'Run another workflow']
]
export const CHECKS: [Check['kind'], string][] = [
  ['text_visible', 'The page shows'], ['field_equals', 'A field has the value'], ['url_contains', 'The address contains'], ['error_shown', 'An error says']
]
export const ROLES = ['button', 'textbox', 'combobox', 'link', 'checkbox', 'radio', 'tab', 'menuitem', 'option', 'text', 'heading', 'searchbox', 'spinbutton', 'switch']

/** "Last Name" becomes last_name, which is the form names need. */
export const toName = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^[^a-z]+/, '').slice(0, 48)

export function nextId(steps: Step[]): string {
  return `s${Math.max(0, ...steps.map((s) => Number(/^s(\d+)$/.exec(s.id)?.[1] ?? 0))) + 1}`
}
export function withIds(steps: Step[], added: Step[]): Step[] {
  const all = [...steps]
  for (const step of added) all.push({ ...step, id: nextId(all) })
  return all
}

/** Outputs are simply whatever the steps save. */
export function withOutputs(draft: WorkflowDraft): WorkflowDraft {
  const names = new Set(draft.steps.filter((s) => s.action === 'save_output' && s.output && !s.disabled).map((s) => s.output!))
  return { ...draft, outputs: [...names].map((name) => ({ name, description: draft.outputs.find((o) => o.name === name)?.description ?? '' })) }
}

const mapTarget = <T extends Target | null | undefined>(t: T, f: (s: string) => string): T => t ? { ...t, name: f(t.name) } : t

/** Renames an input everywhere it is used. */
export function renameInput(draft: WorkflowDraft, from: string, to: string): WorkflowDraft {
  const swap = (s: string) => s.replaceAll(`{{input.${from}}}`, `{{input.${to}}}`)
  return {
    ...draft,
    start_url: draft.start_url && swap(draft.start_url),
    inputs: draft.inputs.map((i) => i.name === from ? { ...i, name: to } : i),
    steps: draft.steps.map((s) => ({
      ...s, value: s.value && swap(s.value), target: mapTarget(s.target, swap),
      check: s.check && { ...s.check, expected: swap(s.check.expected), target: mapTarget(s.check.target, swap) },
      inputs: Object.fromEntries(Object.entries(s.inputs ?? {}).map(([k, v]) => [k, swap(v)]))
    }))
  }
}

/** Fills in a step from what the owner clicked on the page. */
export function applyPick(step: Step, { target, text, value, file }: Picked): Step {
  if (file && target && step.action === 'click' && !step.target) return { ...step, action: 'upload_file', target, value: null }
  if (step.action === 'check') {
    const check = step.check ?? { kind: 'text_visible', expected: '' }
    if (check.kind === 'field_equals' || (target && value !== null && check.kind === 'text_visible' && !check.expected)) {
      if (!target) throw new Error('That is not a field. Pick a field, or check for text instead.')
      return { ...step, check: { kind: 'field_equals', target, expected: value ?? '' } }
    }
    return { ...step, check: { ...check, expected: text } }
  }
  if (step.action === 'wait_for' && !target) return { ...step, target: null, value: text }
  if (!target) throw new Error('That is not a control DHQA can use. Pick a button, link or field.')
  const picked = { ...step, target, ...(step.action === 'wait_for' && { value: null }) }
  if (step.action !== 'click' || step.target) return picked
  // A new step starts as a click; picking a field says what the owner really wants.
  if (['textbox', 'searchbox', 'spinbutton'].includes(target.role)) return { ...picked, action: 'type', value: step.value ?? '' }
  return target.role === 'combobox' ? { ...picked, action: 'select_option', value: step.value ?? '' } : picked
}
