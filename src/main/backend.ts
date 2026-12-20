import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'

export type BackendState = { status: 'starting' | 'ready' | 'failed'; message: string }
export const CONTRACT_VERSION = '1'

const freePort = () => new Promise<number>((resolve, reject) => {
  const server = createServer().once('error', reject)
  server.listen(0, '127.0.0.1', () => { const { port } = server.address() as AddressInfo; server.close(() => resolve(port)) })
})

/** Only what programs need to run, so nothing private in the owner's environment is passed on. */
function basicEnv(): Record<string, string> {
  const keep = ['HOME', 'TMPDIR', 'SystemRoot', 'SystemDrive', 'ComSpec', 'PATHEXT', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'ProgramData', 'ProgramFiles', 'TEMP', 'TMP']
  const kept = Object.fromEntries(keep.flatMap((name) => process.env[name] ? [[name, process.env[name]]] : []))
  // Apps opened from the Finder or Start menu can miss the usual places for uv.
  const PATH = [process.env.PATH, join(homedir(), '.local', 'bin'), ...(process.platform === 'win32' ? [] : ['/opt/homebrew/bin', '/usr/local/bin'])].join(delimiter)
  return { ...kept, PATH, LANG: 'en_US.UTF-8', PYTHONUTF8: '1' }
}

/** On Windows, setup has already installed the backend, and a freshly installed uv is often not on the Path yet. */
function startCommand(dir: string): string[] {
  const installed = join(dir, '.venv', 'Scripts', 'dhqa-backend.exe')
  return process.platform === 'win32' && existsSync(installed) ? [installed] : ['uv', 'run', '--frozen', 'dhqa-backend']
}

/** Starts the Python backend and talks to it. Its address and token never leave the main process. */
export class Backend extends EventEmitter {
  private child: ChildProcess | null = null
  private base = ''
  private token = ''
  private quitting = false
  private errors = ''
  private current: BackendState = { status: 'starting', message: 'Starting the workflow library…' }

  constructor(private dir: string, private dataDir: string, private command = startCommand(dir), private waitMs = 60_000) { super() }

  state(): BackendState { return this.current }

  async start(): Promise<void> {
    this.set('starting', 'Starting the workflow library…')
    if (!existsSync(this.dir)) return this.set('failed', `The backend folder was not found: ${this.dir}`)
    const port = await freePort()
    this.token = randomBytes(32).toString('hex')
    this.base = `http://127.0.0.1:${port}`
    this.errors = ''
    const [program, ...args] = this.command
    const child = spawn(program, args, {
      cwd: this.dir, stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true,
      env: { ...basicEnv(), DHQA_API_TOKEN: this.token, DHQA_PORT: String(port), DHQA_DATA_DIR: this.dataDir, DHQA_BROWSER_PID: String(process.pid) }
    })
    this.child = child
    child.stderr!.on('data', (d) => { this.errors = (this.errors + d).slice(-2000) })
    child.once('error', (e) => this.gone(child, (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'uv is not installed. Install it from docs.astral.sh/uv, then restart DHQA.' : e.message))
    child.once('exit', () => this.gone(child, this.errors.trim().split('\n').at(-1) ?? ''))

    const end = Date.now() + this.waitMs
    while (this.child === child && Date.now() < end) {
      const health = await this.request<{ contract_version: string }>('GET', '/health').catch(() => null)
      if (health) {
        if (health.contract_version === CONTRACT_VERSION) return this.set('ready', '')
        this.stop()
        return this.set('failed', `The backend is version ${health.contract_version}, but this browser needs version ${CONTRACT_VERSION}. Update both repos.`)
      }
      await new Promise((r) => setTimeout(r, 100))
    }
    if (this.child === child) { this.stop(); this.set('failed', 'The backend took too long to start.') }
  }

  /** Ends the backend with the app. */
  stop(): void {
    const child = this.child
    this.child = null
    if (!child?.pid) return
    // On Windows, ending uv would leave the Python process it started behind.
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true })
    else child.kill('SIGTERM')
  }
  quit(): void { this.quitting = true; this.stop() }

  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    if (!/^\/[\w/-]*(\?[\w=&.-]*)?$/.test(path)) throw new Error('That address is not part of the backend.')
    const response = await fetch(this.base + path, {
      method, signal: AbortSignal.timeout(15_000),
      headers: { authorization: `Bearer ${this.token}`, ...(body !== undefined && { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body)
    })
    if (response.status === 204) return undefined as T
    const data = await response.json()
    if (response.ok) return data as T
    const detail = (data as { detail?: unknown }).detail
    throw new Error(typeof detail === 'string' ? detail : Array.isArray(detail) ? detail.map((d) => `${d.loc?.slice(1).join(' ')}: ${d.msg}`).join('; ') : `The backend answered ${response.status}.`)
  }

  private gone(child: ChildProcess, why: string): void {
    if (this.child !== child) return
    this.child = null
    if (!this.quitting) this.set('failed', `The backend stopped. ${why}`.trim())
  }

  private set(status: BackendState['status'], message: string): void {
    this.current = { status, message }
    this.emit('state', this.current)
  }
}
