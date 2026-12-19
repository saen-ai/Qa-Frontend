import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { Backend } from '../../src/main/backend'

let running: Backend[] = []
const make = (...args: ConstructorParameters<typeof Backend>) => { const b = new Backend(...args); running.push(b); return b }
afterEach(() => { running.forEach((b) => b.quit()); running = [] })
const temp = () => mkdtempSync(join(tmpdir(), 'dhqa-'))
const real = join(import.meta.dirname, '../../../DH Qa Backend ')

/** A stand-in backend that reports the given contract version. */
function fake(version: string) {
  const dir = temp()
  writeFileSync(join(dir, 'fake.mjs'), `import { createServer } from 'node:http'
    createServer((q, s) => { s.statusCode = q.headers.authorization === 'Bearer ' + process.env.DHQA_API_TOKEN ? 200 : 401; s.end(JSON.stringify({ contract_version: '${version}' })) }).listen(process.env.DHQA_PORT, '127.0.0.1')`)
  return make(dir, dir, [process.execPath, 'fake.mjs'])
}

test('starts the real backend, saves a workflow, and stops it again', async () => {
  const b = make(real, temp())
  await b.start()
  expect(b.state()).toEqual({ status: 'ready', message: '' })
  const w = await b.request<{ id: string }>('POST', '/workflows', { name: 'create_lead', description: '' })
  expect(await b.request<unknown[]>('GET', '/workflows')).toHaveLength(1)
  await expect(b.request('POST', '/workflows', { name: 'create_lead', description: '' })).rejects.toThrow('already a workflow')
  await expect(b.request('POST', '/workflows', { name: 'x', description: '' })).rejects.toThrow(/name/)
  expect(await b.request('DELETE', `/workflows/${w.id}`)).toBeUndefined()
  const pid = (b as unknown as { child: { pid: number } }).child.pid
  b.quit()
  await expect.poll(() => { try { return execFileSync('pgrep', ['-g', String(pid)]).toString() } catch { return '' } }).toBe('')
}, 30_000)

test('another contract version is refused', async () => {
  const b = fake('2')
  await b.start()
  expect(b.state()).toMatchObject({ status: 'failed', message: expect.stringContaining('version 2') })
})
test('a missing folder is named', async () => {
  const b = make('/nowhere/at all', temp())
  await b.start()
  expect(b.state().message).toContain('/nowhere/at all')
})
test('a missing uv is explained', async () => {
  const b = make(temp(), temp(), ['definitely-not-uv'])
  await b.start()
  await expect.poll(() => b.state().message).toContain('uv is not installed')
})
test('a crash is reported', async () => {
  const b = make(temp(), temp(), [process.execPath, '-e', 'console.error("boom"); process.exit(3)'])
  await b.start()
  await expect.poll(() => b.state()).toMatchObject({ status: 'failed', message: expect.stringContaining('boom') })
})
test('only backend paths can be asked for', async () => {
  const b = fake('1')
  await b.start()
  for (const bad of ['http://evil.example', '//evil.example', '/../x y', '@evil.example/']) await expect(b.request('GET', bad)).rejects.toThrow(/not part/)
})
