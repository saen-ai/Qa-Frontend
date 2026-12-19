import { expect, test } from 'vitest'
import type { Step, WorkflowDraft } from '../../src/contract/types'
import { applyPick, nextId, renameInput, toName, withIds, withOutputs } from '../../src/renderer/steps'

const field = { role: 'textbox', name: 'Last Name', exact: true }
const step = (s: Partial<Step>): Step => ({ id: 's1', action: 'click', ...s })
const draft = (steps: Step[]): WorkflowDraft => ({ name: 'w', description: '', inputs: [{ name: 'last', description: '', required: true }], steps, outputs: [] })

test.each([['Last Name', 'last_name'], ['  2nd Email! ', 'nd_email_'], ['create lead', 'create_lead']])('%s becomes %s', (a, b) => expect(toName(a)).toBe(b))
test('step IDs are never reused by mistake', () => {
  expect(nextId([step({ id: 's4' }), step({ id: 's2' })])).toBe('s5')
  expect(withIds([step({ id: 's1' })], [step({ id: 'r1' }), step({ id: 'r2' })]).map((s) => s.id)).toEqual(['s1', 's2', 's3'])
})
test('renaming an input updates every step', () => {
  const d = renameInput(draft([step({ value: 'x{{input.last}}', check: { kind: 'field_equals', expected: '{{input.last}}', target: { ...field, name: '{{input.last}}' } }, inputs: { a: '{{input.last}}' } })]), 'last', 'surname')
  expect(JSON.stringify(d)).not.toContain('input.last')
  expect(JSON.stringify(d).match(/input\.surname/g)).toHaveLength(4)
})
test('outputs follow the steps', () => {
  expect(withOutputs(draft([step({ action: 'save_output', output: 'url' }), step({ action: 'save_output', output: 'off', disabled: true })])).outputs.map((o) => o.name)).toEqual(['url'])
})
test('picking a field turns a new click into typing', () => expect(applyPick(step({}), { target: field, text: '', value: '' })).toMatchObject({ action: 'type', target: field }))
test('picking a button keeps the click', () => expect(applyPick(step({}), { target: { role: 'button', name: 'Save' }, text: 'Save', value: null }).action).toBe('click'))
test('picking a filled field for a check compares its value', () =>
  expect(applyPick(step({ action: 'check' }), { target: field, text: '', value: 'Khan' }).check).toEqual({ kind: 'field_equals', target: field, expected: 'Khan' }))
test('picking text for a check looks for that text', () =>
  expect(applyPick(step({ action: 'check' }), { target: null, text: 'Lead was created.', value: null }).check).toMatchObject({ kind: 'text_visible', expected: 'Lead was created.' }))
test('plain text cannot be clicked', () => expect(() => applyPick(step({}), { target: null, text: 'Leads', value: null })).toThrow(/not a control/))
test('picking an upload field turns a new click into an upload', () =>
  expect(applyPick(step({}), { target: { role: 'button', name: 'Upload Files' }, text: '', value: null, file: true })).toMatchObject({ action: 'upload_file', target: { name: 'Upload Files' } }))
