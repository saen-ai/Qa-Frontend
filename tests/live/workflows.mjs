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
  run: (uses, inputs) => ({ action: 'run_workflow', uses, inputs }),
  open: (path) => ({ action: 'open_page', value: `ORG${path}` }),
  press: (value) => ({ action: 'press_key', value }),
  field: (role, name, expected) => ({ action: 'check', check: { kind: 'field_equals', expected, target: { role, name, exact: true } }, timeout_ms: 30000 }),
  save: (output) => ({ action: 'save_output', output, value: 'url' })
}
const input = (name, value) => ({ name, description: '', default: value, required: true })
const workflow = (name, description, start, inputs, steps) => ({
  name, description, start_url: start && `ORG${start}`, inputs, outputs: steps.filter((s) => s.output).map((s) => ({ name: s.output, description: '' })),
  steps: steps.map((s, i) => ({ id: `s${i + 1}`, ...s }))
})
const openEdit = [step.click('Show more actions'), step.click('Edit', 'menuitem')]
const ACCOUNT = '{{input.account_name}} {{unique}}'
const DEAL = '{{input.opportunity_name}} {{unique}}'
const NAME = '{{input.last_name}} {{unique}}'

export const workflows = [
  workflow('create_lead', 'Creates a Lead with a new name each time and checks it saved. Needs a signed-in session.', '/lightning/o/Lead/new',
    [input('last_name', 'DHQA Lead'), input('company', 'DHQA Test Co')],
    [step.type('Last Name', NAME), step.type('Company', '{{input.company}}'), step.click('Save'), step.address('/view'), step.save('lead_url'), step.reload(), step.shows(NAME)]),
  workflow('lead_needs_last_name', 'Checks that Salesforce refuses a Lead without a last name.', '/lightning/o/Lead/new',
    [input('company', 'DHQA Test Co')],
    [step.type('Company', '{{input.company}}'), step.click('Save'), step.error('Complete this field.'), step.click('Cancel')]),
  workflow('find_lead', 'Searches the Lead list for a Lead by name and opens it.', null,
    [input('last_name', 'DHQA Find')],
    [step.run('create_lead', { last_name: '{{input.last_name}}' }), step.open('/lightning/o/Lead/list'),
      { action: 'type', target: { role: 'searchbox', name: 'Search this list...', exact: true }, value: NAME }, step.press('Enter'),
      step.click(NAME, 'link'), step.address('/r/Lead/'), step.shows(NAME)]),
  workflow('edit_lead', 'Changes the status of a Lead and checks the change was kept.', null,
    [input('status', 'Working - Contacted')],
    [step.run('create_lead', { last_name: 'DHQA Edit' }), ...openEdit, step.choose('Lead Status', '{{input.status}}'), step.click('Save'), step.shows('was saved'), step.reload(),
      ...openEdit, step.field('combobox', 'Lead Status', '{{input.status}}'), step.click('Cancel')]),
  workflow('create_account', 'Creates an Account with a new name each time and checks it saved.', '/lightning/o/Account/new',
    [input('account_name', 'DHQA Account')],
    [step.type('Account Name', ACCOUNT), step.click('Save'), step.address('/view'), step.save('account_url'), step.reload(), step.shows(ACCOUNT)]),
  workflow('create_contact', 'Creates an Account, then a Contact that belongs to it, and checks both show.', null,
    [input('last_name', 'DHQA Contact'), input('account_name', 'DHQA Account')],
    [step.run('create_account', { account_name: '{{input.account_name}}' }), step.open('/lightning/o/Contact/new'), step.type('Last Name', NAME), step.choose('Account Name', ACCOUNT),
      step.click('Save'), step.address('/view'), step.save('contact_url'), step.reload(), step.shows(NAME), step.shows(ACCOUNT)]),
  workflow('create_opportunity', 'Creates an Account, then an Opportunity with a stage and close date, and checks they were kept.', null,
    [input('opportunity_name', 'DHQA Deal'), input('account_name', 'DHQA Account'), input('stage', 'Prospecting'), input('close_date', '12/31/2027')],
    [step.run('create_account', { account_name: '{{input.account_name}}' }), step.open('/lightning/o/Opportunity/new'), step.type('Opportunity Name', DEAL), step.choose('Account Name', ACCOUNT),
      step.type('Close Date', '{{input.close_date}}'), step.choose('Stage', '{{input.stage}}'), step.click('Save'), step.address('/view'), step.save('opportunity_url'), step.reload(),
      step.shows(DEAL), step.shows(ACCOUNT), ...openEdit, step.field('combobox', 'Stage', '{{input.stage}}'), step.field('textbox', 'Close Date', '{{input.close_date}}'), step.click('Cancel')]),
  // Recorded by the owner, then finished: the Salutation choice, a name that differs every run, and the checks.
  workflow('full_journy_', 'Creates a Lead with a salutation, phone and email, and checks it saved.', '/lightning/o/Lead/list', [],
    [step.click('New'), step.choose('Salutation', 'Mr.'), step.type('First Name', 'test001'), step.type('Last Name', 'khana {{unique}}'), step.type('Company', 'test001pvtltd'),
      step.type('Phone', '50682736572617368'), step.type('Email', 'test`2testing{{unique}}@gmail.com'), step.click('Save'), step.address('/view'), step.reload(),
      step.shows('Mr. test001 khana {{unique}}')])
]
export { box, button, input, NAME, step, workflow }
