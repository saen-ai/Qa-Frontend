import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'

export async function startFixtures(): Promise<{ url: string; close(): Promise<void> }> {
  const server = createServer(async (req, res) => {
    const name = new URL(req.url!, 'http://x').pathname.slice(1)
    if (name === 'login') {
      res.writeHead(302, { location: '/whoami', 'set-cookie': 'sid=secret-session; HttpOnly; Path=/' }).end()
      return
    }
    if (name === 'whoami') {
      const signedIn = req.headers.cookie?.includes('sid=secret-session')
      res.writeHead(200, { 'content-type': 'text/html' }).end(`<title>${signedIn ? 'Signed in' : 'Signed out'}</title>`)
      return
    }
    try {
      if (!/^[a-z-]+\.html$/.test(name)) throw new Error('not a fixture')
      const body = await readFile(join(import.meta.dirname, name))
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(body)
    } catch {
      res.writeHead(404).end()
    }
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((done) => { server.close(() => done()); server.closeAllConnections() })
  }
}
