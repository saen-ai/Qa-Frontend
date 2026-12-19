import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, expect, test } from 'vitest'
import { Secrets } from '../../src/main/secrets'

const flip = (b: Buffer) => Buffer.from(b.map((x) => x ^ 0x5a))
const vault = {
  isEncryptionAvailable: () => true,
  encryptString: (s: string) => flip(Buffer.from(s)),
  decryptString: (b: Buffer) => flip(b).toString()
}
let file: string
let s: Secrets
beforeEach(() => { file = join(mkdtempSync(join(tmpdir(), 'dhqa-')), 'secrets.json'); s = new Secrets(file, vault); s.set('pw', 'a.develop.my.salesforce.com', 'hunter22') })

test('file on disk does not contain the value', () => expect(readFileSync(file, 'utf8')).not.toContain('hunter22'))
test('survives a restart', () => expect(new Secrets(file, vault).reveal('pw', 'a.develop.my.salesforce.com')).toBe('hunter22'))
test('works on the same org\'s other hosts', () => expect(s.reveal('pw', 'a.develop.lightning.force.com')).toBe('hunter22'))
test('a secret is refused on another site', () => expect(() => s.reveal('pw', 'evil.example')).toThrow(/belongs to/))
test('an unknown secret is named', () => expect(() => s.reveal('nope', 'x')).toThrow(/nope/))
test('redact replaces every copy, encoded ones too', () => {
  s.set('odd', 'x.example', 'p&ss wörd')
  expect(s.redact('a hunter22 b hunter22')).toBe('a [secret:pw] b [secret:pw]')
  expect(s.redact(`u=${encodeURIComponent('p&ss wörd')} "p&ss wörd"`)).toBe('u=[secret:odd] "[secret:odd]"')
})
test('the longest secret is replaced first', () => {
  s.set('longer', 'x.example', 'hunter22-extra')
  expect(s.redact('hunter22-extra')).toBe('[secret:longer]')
})
test('short values and bad names are refused', () => {
  expect(() => s.set('x', 'h', '12345')).toThrow(/6 characters/)
  expect(() => s.set('Bad Name', 'h', '1234567')).toThrow(/name/i)
})
test('nothing is saved without encryption', () =>
  expect(() => new Secrets(file, { ...vault, isEncryptionAvailable: () => false }).set('a', 'h', '1234567')).toThrow(/cannot encrypt/))
test('list shows names and sites only', () => expect(s.list()).toEqual([{ name: 'pw', host: 'a.develop.my.salesforce.com' }]))
test('remove forgets it', () => { s.remove('pw'); expect(new Secrets(file, vault).list()).toEqual([]) })
