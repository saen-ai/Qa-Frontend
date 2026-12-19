import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, expect, test } from 'vitest'
import { TestFiles } from '../../src/main/files'

let dir: string
let files: TestFiles
const make = (name: string, text: string) => { const p = join(mkdtempSync(join(tmpdir(), 'dhqa-')), name); writeFileSync(p, text); return p }
beforeEach(() => { dir = join(mkdtempSync(join(tmpdir(), 'dhqa-')), 'files'); files = new TestFiles(dir) })

test('keeps its own copy, so the original can go away', () => {
  const original = make('contract.pdf', 'one')
  expect(files.add(original)).toBe('contract.pdf')
  rmSync(original)
  expect(readFileSync(files.path('contract.pdf'), 'utf8')).toBe('one')
  expect(new TestFiles(dir).list()).toEqual([{ name: 'contract.pdf', size: 3 }])
})
test('the same file again is not copied twice, a different one gets its own name', () => {
  files.add(make('a.b.pdf', 'one'))
  expect(files.add(make('a.b.pdf', 'one'))).toBe('a.b.pdf')
  expect(files.add(make('a.b.pdf', 'two'))).toBe('a.b (2).pdf')
  expect(files.add(make('a.b.pdf', 'two'))).toBe('a.b (2).pdf')
  expect(files.list()).toHaveLength(2)
})
test.each(['../sites.json', '/etc/passwd', '', '.', '..', 'sub/x'])('"%s" cannot be used to reach another file', (name) =>
  expect(() => files.path(name)).toThrow(/not one of your test files/))
test('a missing file is named', () => expect(() => files.path('gone.pdf')).toThrow(/gone\.pdf/))
test('a folder is refused', () => expect(() => files.add(dir.replace(/files$/, ''))).toThrow(/file/))
test('remove deletes only the copy', () => {
  const original = make('a.txt', 'x')
  files.remove(files.add(original))
  expect([files.list(), existsSync(original)]).toEqual([[], true])
})
