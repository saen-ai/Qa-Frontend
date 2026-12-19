// The basic Salesforce workflows. ORG is replaced with the approved org's address.
const box = (name) => ({ role: 'textbox', name, exact: true })
const button = (name) => ({ role: 'button', name, exact: true })
const step = {
  type: (name, value) => ({ action: 'type', target: box(name), value }),
  choose: (name, value) => ({ action: 'select_option', target: { role: 'combobox', name, exact: true }, value }),
  click: (name, role = 'button') => ({ action: 'click', target: { role, name, exact: true }, timeout_ms: 30000 }),
  shows: (expected) => ({ action: 'check', check: { kind: 'text_visible', expected }, timeout_ms: 30000 }),
  error: (expected) => ({ action: 'check', check: { kind: 'error_shown', expected } }),
  address: (expected) => ({ action: 'check', check: { kind: 'url_contains', expected }, timeout_ms: 30000 }),
  reload: () => ({ action: 'reload' }),
  save: (output) => ({ action: 'save_output', output, value: 'url' })
}
const input = (name, value) => ({ name, description: '', default: value, required: true })
const workflow = (name, description, start, inputs, steps) => ({
  name, description, start_url: start && `ORG${start}`, inputs, outputs: steps.filter((s) => s.output).map((s) => ({ name: s.output, description: '' })),
  steps: steps.map((s, i) => ({ id: `s${i + 1}`, ...s }))
})
const NAME = '{{input.last_name}} {{unique}}'

export const workflows = [
  workflow('create_lead', 'Creates a Lead with a new name each time and checks it saved. Needs a signed-in session.', '/lightning/o/Lead/new',
    [input('last_name', 'DHQA Lead'), input('company', 'DHQA Test Co')],
    [step.type('Last Name', NAME), step.type('Company', '{{input.company}}'), step.click('Save'), step.address('/view'), step.save('lead_url'), step.reload(), step.shows(NAME)]),
  workflow('lead_needs_last_name', 'Checks that Salesforce refuses a Lead without a last name.', '/lightning/o/Lead/new',
    [input('company', 'DHQA Test Co')],
    [step.type('Company', '{{input.company}}'), step.click('Save'), step.error('Complete this field.'), step.click('Cancel')])
]
export { box, button, input, NAME, step, workflow }
