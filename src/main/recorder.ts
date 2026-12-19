import type { Step } from '../contract/types'
import type { PageEvent } from '../page/inspector'

const sameField = (step: Step | undefined, e: PageEvent) =>
  !!step?.target && step.target.role === e.role && step.target.name === e.name && (step.target.nth ?? undefined) === e.nth

/** Adds what the owner just did to the recorded steps, as a person would describe it. */
export function addEvent(steps: Step[], e: PageEvent, secretName: string): Step[] {
  const list = [...steps]
  const last = () => list.at(-1)
  const add = (step: Omit<Step, 'id'>) => { list.push({ id: '', ...step }) }
  const target = { role: e.role, name: e.name, exact: true, ...(e.nth !== undefined && { nth: e.nth }) }

  if (e.kind === 'type') {
    while (last()?.action === 'type' && sameField(last(), e)) list.pop() // still typing in the same field
    add({ action: 'type', target, value: e.password ? `{{secret.${secretName}}}` : e.value })
  } else if (e.kind === 'select') {
    // The click that opened the list, or the same choice noticed twice, is part of this one step.
    while (sameField(last(), e) && ['click', 'select_option'].includes(last()!.action)) list.pop()
    add({ action: 'select_option', target, value: e.value })
  } else if (e.kind === 'upload') {
    // A button that opened the file window is the thing to use again: the field behind it is often hidden and nameless.
    const opener = !e.name && last()?.action === 'click' ? list.pop()!.target : null
    add({ action: 'upload_file', target: opener ?? target, value: e.value })
  } else if (e.kind === 'enter') {
    add({ action: 'press_key', value: 'Enter' })
  } else if (e.role === 'option') {
    // Opening a list, perhaps typing to filter it, then clicking an option is one step: choose.
    let list_: Step['target'] = null
    while (last()?.target?.role === 'combobox' && ['click', 'type'].includes(last()!.action)) list_ = list.pop()!.target
    if (list_) add({ action: 'select_option', target: list_, value: e.name })
    else add({ action: 'click', target })
  } else {
    add({ action: 'click', target })
  }
  return list.map((s, i) => ({ ...s, id: `r${i + 1}` }))
}
