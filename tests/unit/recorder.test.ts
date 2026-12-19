import { expect, test } from 'vitest'
import type { Step } from '../../src/contract/types'
import { addEvent } from '../../src/main/recorder'
import type { PageEvent } from '../../src/page/inspector'

const record = (...events: PageEvent[]) => events.reduce<Step[]>((s, e) => addEvent(s, e, 'sf_password'), [])
const short = (steps: Step[]) => steps.map((s) => [s.action, s.target?.name ?? null, s.value ?? null])
const box = { role: 'textbox', name: 'Last Name' }
const list = { role: 'combobox', name: 'Account' }

test('typing twice in one field keeps the last value', () =>
  expect(short(record({ kind: 'type', ...box, value: 'K', password: false }, { kind: 'type', ...box, value: 'Khan', password: false }))).toEqual([['type', 'Last Name', 'Khan']]))
test('a password becomes a saved password', () =>
  expect(record({ kind: 'type', role: 'textbox', name: 'Password', value: '', password: true })[0].value).toBe('{{secret.sf_password}}'))
test('filter and choose becomes one step', () =>
  expect(short(record({ kind: 'click', ...list }, { kind: 'type', ...list, value: 'Ac', password: false }, { kind: 'click', role: 'option', name: 'Acme' }))).toEqual([['select_option', 'Account', 'Acme']]))
test('an option on its own is a click', () =>
  expect(short(record({ kind: 'click', role: 'option', name: 'Acme' }))).toEqual([['click', 'Acme', null]]))
test('Enter, clicks and numbered controls', () => {
  const steps = record({ kind: 'enter', ...box }, { kind: 'click', role: 'button', name: 'Save', nth: 1 })
  expect(short(steps)).toEqual([['press_key', null, 'Enter'], ['click', 'Save', null]])
  expect(steps[1]).toMatchObject({ id: 'r2', target: { nth: 1 } })
})
test('a noticed choice replaces the click that opened the list, and is not added twice', () => {
  const chosen = { kind: 'select' as const, ...list, value: 'Acme' }
  expect(short(record({ kind: 'click', ...list }, chosen))).toEqual([['select_option', 'Account', 'Acme']])
  expect(short(record({ kind: 'click', ...list }, { kind: 'click', role: 'option', name: 'Acme' }, chosen))).toEqual([['select_option', 'Account', 'Acme']])
})
test('an upload uses the button that opened the file window when the field has no name', () => {
  const attach = { role: 'button', name: 'Attach' }
  expect(short(record({ kind: 'click', ...attach }, { kind: 'upload', role: 'button', name: '', value: 'a.pdf' }))).toEqual([['upload_file', 'Attach', 'a.pdf']])
  expect(short(record({ kind: 'click', ...attach }, { kind: 'upload', role: 'button', name: 'Upload Files', value: 'a.pdf' }))).toEqual([['click', 'Attach', null], ['upload_file', 'Upload Files', 'a.pdf']])
})
