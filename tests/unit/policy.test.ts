import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, expect, test } from 'vitest'
import { hostKind, Policy, relatedHosts } from '../../src/main/policy'

test.each([
  ['acme--qa.sandbox.my.salesforce.com', 'salesforce-test'],
  ['acme--qa.sandbox.lightning.force.com', 'salesforce-test'],
  ['ACME--QA.sandbox.lightning.force.com.', 'salesforce-test'],
  ['acme-dev-ed.develop.my.salesforce.com', 'salesforce-test'],
  ['acme-dev-ed.develop.my.salesforce-setup.com', 'salesforce-test'],
  ['x.scratch.lightning.force.com', 'salesforce-test'],
  ['x.trailblaze.my.salesforce.com', 'salesforce-test'],
  ['test.salesforce.com', 'salesforce-test'],
  ['acme.my.salesforce.com', 'salesforce-production'],
  ['acme.lightning.force.com', 'salesforce-production'],
  ['login.salesforce.com', 'salesforce-production'],
  ['sandbox.my.salesforce.com', 'salesforce-production'],
  ['develop.lightning.force.com', 'salesforce-production'],
  ['acme.sandbox.my.salesforce.com.evil.example', 'other'],
  ['notsalesforce.com', 'other'],
  ['example.com', 'other']
])('%s is %s', (host, kind) => expect(hostKind(host)).toBe(kind))

let file: string
let p: Policy
beforeEach(() => { file = join(mkdtempSync(join(tmpdir(), 'dhqa-')), 'sites.json'); p = new Policy(file) })
const read = (url: string) => p.decide({ action: 'read_page', url }).kind
const click = (url: string, targetName: string) => p.decide({ action: 'click', url, targetName }).kind

const SANDBOX = 'https://acme--qa.sandbox.lightning.force.com/lightning/o/Lead/list'

test('nothing is approved to begin with', () => expect(read('https://example.com/')).toBe('refuse'))

test.each(['https://acme.my.salesforce.com', 'https://login.salesforce.com/'])('production %s cannot be approved', (url) => {
  expect(() => p.approve(url)).toThrow(/production/i)
  expect(p.approved()).toEqual([])
})

test.each(['file:///etc/passwd', 'data:text/html,x', 'about:blank', 'nonsense'])('%s cannot be approved', (url) =>
  expect(() => p.approve(url)).toThrow(/http/))

test('production stays blocked even if the saved list is edited', async () => {
  const { writeFileSync } = await import('node:fs')
  writeFileSync(file, JSON.stringify(['acme.my.salesforce.com']))
  p = new Policy(file)
  expect(read('https://acme.my.salesforce.com/')).toBe('refuse')
})

test('a My Domain approval covers Lightning and Setup, and nothing else', () => {
  p.approve('https://acme--qa.sandbox.my.salesforce.com/')
  expect(read(SANDBOX)).toBe('allow')
  expect(read('https://acme--qa.sandbox.my.salesforce-setup.com/')).toBe('allow')
  expect(read('https://acme--uat.sandbox.lightning.force.com/')).toBe('refuse')
})

test('related hosts work from the Lightning side too', () =>
  expect(relatedHosts('a.develop.lightning.force.com')).toContain('a.develop.my.salesforce.com'))

test('a redirect to an unapproved site is refused', () => {
  p.approve(SANDBOX)
  expect(click(SANDBOX, 'Save')).toBe('allow')
  expect(click('https://evil.example/', 'Save')).toBe('refuse')
})

test('a port is part of the site', () => {
  p.approve('http://127.0.0.1:4000/')
  expect(read('http://127.0.0.1:4000/x')).toBe('allow')
  expect(read('http://127.0.0.1:5000/x')).toBe('refuse')
})

test.each(['Delete', 'Delete Lead', 'Mass Delete', 'Mass Update', 'Change Owner', 'DELETE'])('%s asks first', (name) => {
  p.approve(SANDBOX)
  expect(click(SANDBOX, name)).toBe('ask')
  expect(p.decide({ action: 'read_page', url: SANDBOX, targetName: name }).kind).toBe('allow')
})

test('Save and Undeleted are ordinary', () => {
  p.approve(SANDBOX)
  expect([click(SANDBOX, 'Save'), click(SANDBOX, 'Show undeleted')]).toEqual(['allow', 'allow'])
})

test.each([
  'https://acme--qa.sandbox.lightning.force.com/lightning/setup/ManageUsers/home',
  'https://acme--qa.sandbox.my.salesforce-setup.com/lightning/setup/x',
  'https://acme--qa.sandbox.my.salesforce.com/setup/forcecomHomepage.apexp'
])('Setup asks before a change but can be read: %s', (url) => {
  p.approve(SANDBOX)
  expect([read(url), click(url, 'Save')]).toEqual(['allow', 'ask'])
})

test('approvals are remembered and can be removed', () => {
  p.approve('https://example.com/a')
  expect(new Policy(file).approved()).toEqual(['example.com'])
  p.remove('example.com')
  expect(new Policy(file).approved()).toEqual([])
})

test('removing one Salesforce host removes its related hosts', () => {
  p.approve(SANDBOX)
  p.remove('acme--qa.sandbox.my.salesforce.com')
  expect(p.approved()).toEqual([])
})
