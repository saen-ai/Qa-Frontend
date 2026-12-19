import { randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'
import type { Check, Step, StepAction, Target } from '../contract/types'
import { ActionError, PageDriver, type Picked } from './driver'
import type { TestFiles } from './files'
import { relatedHosts, type Policy } from './policy'
import { addEvent } from './recorder'
import type { Secrets } from './secrets'
import type { Tabs } from './tabs'

export interface Values { inputs: Record<string, string>; unique: string; outputs?: Record<string, string> }
export interface AgentAction {
  action: Exclude<StepAction, 'run_workflow'> | 'read_page' | 'go_back' | 'scroll'
  target?: Target | null
  value?: string | null
  check?: Check | null
  output?: string | null
  timeoutMs?: number
  context?: Values
  /** A number to show beside the control while it is used. */
  mark?: string
}

export const APPROVAL_MS = 4 * 60_000
const CODE_WAIT_MS = 10 * 60_000
const IDLE_MS = 20_000
const RECORDED = new Set<string>(['open_page', 'click', 'type', 'select_option', 'press_key', 'wait_for', 'reload', 'check', 'save_output', 'upload_file'])
const ONE_SECRET = /^\{\{secret\.([a-z][a-z0-9_]*)\}\}$/

export const newUnique = () => `${Date.now().toString(36)}${randomBytes(2).toString('hex')}`

export function fill(text: string, { inputs, unique, outputs = {} }: Values): string {
  return text.replace(/\{\{(.*?)\}\}/g, (_all, key: string) => {
    if (key === 'unique') return unique
    const [kind, name] = key.split('.')
    if (kind === 'secret') throw new ActionError('refused', 'A saved password can go only into a password field.')
    const from = kind === 'input' ? inputs : kind === 'output' ? outputs : {}
    if (!Object.hasOwn(from, name)) throw new ActionError('failed', `There is no value for {{${key}}}.`)
    return from[name]
  })
}

/** A promise that only ever rejects, used to interrupt whatever is running. */
class Interrupt {
  private reject!: (e: Error) => void
  readonly promise = new Promise<never>((_, reject) => { this.reject = reject })
  constructor() { this.promise.catch(() => {}) }
  raise(e: Error): void { this.reject(e) }
}

/**
 * The only way anything automatic reaches a page. Every action is checked against the safety policy here.
 * Emits 'ask' {id, reason}, 'answered' {id}, 'waiting' {reason}, 'resumed' and 'action' {action, label}.
 */
export class Control extends EventEmitter {
  private queue: Promise<unknown> = Promise.resolve()
  private interrupt = new Interrupt()
  private stopped = false
  /** Milliseconds to show each thing before acting on it. 0 is full speed. */
  pace = 0
  private workTab: string | null = null
  private connection: { tabId: string; driver: PageDriver } | null = null
  private closing: Promise<void> = Promise.resolve()
  private idle?: NodeJS.Timeout
  private questions = new Map<string, (ok: boolean) => void>()
  private watching: { driver: PageDriver; steps: Step[] } | null = null
  private recording: { values: Values; steps: Step[] } | null = null

  constructor(private tabs: Tabs, private policy: Policy, private secrets: Secrets, private options: { approvalMs?: number; files?: TestFiles } = {}) {
    super()
    tabs.on('closed', (id: string) => {
      if (id !== this.workTab) return
      this.workTab = null
      this.interrupt.raise(new ActionError('tab_closed', 'The tab was closed.'))
      this.interrupt = new Interrupt()
      void this.disconnect()
    })
  }

  perform(a: AgentAction): Promise<string> { return this.inTurn(() => this.run(a)) }

  screenshot(): Promise<Buffer> {
    return this.inTurn(async () => {
      const driver = await this.driver()
      this.guard({ action: 'screenshot' }, driver)
      if (await driver.hasPasswordField()) throw new ActionError('refused', 'No picture is taken while a password field is on screen.')
      const picture = await driver.screenshot()
      this.guard({ action: 'screenshot' }, driver)
      return picture
    })
  }

  /** For explaining a failure: is this a login page, and what is on it? Empty if the page may not be read. */
  async explain(): Promise<{ login: boolean; page: string }> {
    try {
      return await this.inTurn(async () => {
        const driver = await this.driver()
        driver.confirm = () => { this.guard({ action: 'read_page' }, driver) }
        driver.confirm()
        const found = { login: await driver.hasPasswordField(), page: this.secrets.redact(await driver.read()) }
        driver.confirm()
        return found
      })
    } catch { return { login: false, page: '' } }
  }

  /** Waits for the owner to click a control in the active tab, and names it. */
  pick(): Promise<Picked | null> {
    return this.inTurn(async () => {
      this.workTab = null
      try {
        const driver = await this.driver()
        driver.confirm = () => { this.guard({ action: 'read_page' }, driver) }
        driver.confirm()
        const picked = await driver.pick()
        driver.confirm()
        return picked && { ...picked, text: this.secrets.redact(picked.text), value: picked.value && this.secrets.redact(picked.value) }
      } finally { if (!this.watching) this.workTab = null }
    })
  }
  cancelPick(): void { void this.connection?.driver.cancelPick() }

  /** Records what the owner does in the active tab. Emits 'recorded' with all the steps so far. */
  startWatching(): Promise<void> {
    return this.inTurn(async () => {
      this.workTab = null
      const driver = await this.driver()
      this.guard({ action: 'read_page' }, driver)
      this.watching = { driver, steps: [] }
      await driver.record((event) => {
        if (this.watching?.driver !== driver || this.policy.decide({ action: 'read_page', url: driver.url() }).kind === 'refuse') return
        if ('value' in event) event.value = this.secrets.redact(event.value)
        const host = new URL(driver.url()).host
        const secret = this.secrets.list().find((s) => relatedHosts(s.host).includes(host))?.name ?? 'password'
        this.watching.steps = addEvent(this.watching.steps, event, secret)
        this.emit('recorded', this.watching.steps)
      })
    })
  }

  /** The owner went somewhere with the address bar while recording. */
  noteOpened(tabId: string, url: string): void {
    if (!this.watching || tabId !== this.workTab) return
    this.watching.steps = [...this.watching.steps, { id: `r${this.watching.steps.length + 1}`, action: 'open_page', value: url }]
    this.emit('recorded', this.watching.steps)
  }

  async stopWatching(): Promise<void> {
    const watching = this.watching
    if (!watching) return
    await watching.driver.stopRecording()
    this.watching = null
    this.workTab = null
    await this.disconnect()
  }

  clearMark(): Promise<void> { return this.inTurn(async () => { await this.connection?.driver.clearMark() }).catch(() => {}) }

  redact(text: string): string { return this.secrets.redact(text) }
  isStopped(): boolean { return this.stopped }

  /** Works in this tab from now on; null means whichever tab is active at the next action. */
  workOn(tabId: string | null): void { this.workTab = tabId }
  workingTab(): string | null { return this.workTab }

  answer(id: string, ok: boolean): void { this.questions.get(id)?.(ok) }

  stop(): void {
    this.stopped = true
    this.interrupt.raise(new ActionError('stopped', 'Stopped by the owner.'))
    void this.disconnect()
  }

  /** Lets work begin again. Call it only for something the owner started. */
  allow(): void {
    if (!this.stopped) return
    this.stopped = false
    this.interrupt = new Interrupt()
  }

  startRecording(inputs: Record<string, string>): void { this.recording = { values: { inputs, unique: newUnique() }, steps: [] } }

  finishRecording(): Step[] {
    const steps = this.recording?.steps ?? []
    this.recording = null
    return steps
  }

  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(async () => {
      if (this.stopped) throw new ActionError('stopped', 'Stopped by the owner.')
      clearTimeout(this.idle)
      const { promise } = this.interrupt
      try {
        return await Promise.race([work(), promise])
      } catch (e) {
        const error = e as Error
        // Never pass on raw Playwright text: it can quote what was typed.
        if (!(error instanceof ActionError)) throw new ActionError('failed', this.secrets.redact(error.message.split('\n')[0]))
        throw new ActionError(error.code, this.secrets.redact(error.message))
      } finally {
        // Playwright answers pop-up dialogs while connected, so let go when DHQA is not working.
        this.idle = setTimeout(() => { if (!this.watching) void this.disconnect() }, IDLE_MS)
        this.idle.unref()
      }
    })
    this.queue = result.catch(() => {})
    return result
  }

  private async run(a: AgentAction): Promise<string> {
    const values = a.context ?? this.recording?.values ?? { inputs: {}, unique: newUnique() }
    const driver = await this.driver()
    if (a.action !== 'open_page' && (await driver.asksForCode())) await this.waitForCode(driver)
    let result: string
    try {
      result = await this.act(a, values, driver)
    } catch (e) {
      // The code page may have appeared while we were looking for something on the next one.
      if (!(e instanceof ActionError) || e.code !== 'not_found' || !(await driver.asksForCode())) throw e
      await this.waitForCode(driver)
      result = await this.act(a, values, driver)
    }
    if (this.recording && RECORDED.has(a.action)) {
      const { target, value, check, output, timeoutMs } = a
      this.recording.steps.push({
        id: `s${this.recording.steps.length + 1}`, action: a.action as StepAction,
        ...(target && { target }), ...(value != null && { value }), ...(check && { check }), ...(output && { output }), ...(timeoutMs && { timeout_ms: timeoutMs })
      })
    }
    return this.secrets.redact(result)
  }

  private async act(a: AgentAction, values: Values, driver: PageDriver): Promise<string> {
    const target = a.target && { ...a.target, name: fill(a.target.name, values) }
    const secret = a.action === 'type' ? ONE_SECRET.exec(a.value ?? '')?.[1] : undefined
    const value = secret ? '' : fill(a.value ?? '', values)
    const check = a.check && {
      ...a.check, expected: fill(a.check.expected, values),
      target: a.check.target && { ...a.check.target, name: fill(a.check.target.name, values) }
    }
    const label = target?.name ?? check?.expected ?? (a.action === 'open_page' ? value : '')
    const info = { action: a.action, targetName: target?.name, destination: a.action === 'open_page' ? value : undefined }
    const decision = this.guard(info, driver)
    if (decision.kind === 'ask') {
      await this.askOwner(decision.reason)
      this.guard(info, driver) // the page may have changed while waiting
    }
    driver.confirm = () => { this.guard({ action: a.action, targetName: target?.name }, driver) }
    driver.mark = a.mark ?? null
    driver.pace = () => this.stopped ? 0 : this.pace
    this.emit('action', { action: a.action, label: this.secrets.redact(label) })

    const ms = a.timeoutMs
    const need = () => { if (!target) throw new ActionError('failed', `Say which control to use for ${a.action}.`); return target }
    switch (a.action) {
      case 'open_page': await this.leave(() => driver.open(value)); await driver.pause(); return `Opened ${driver.url()}`
      case 'reload': await this.leave(() => driver.reload()); await driver.pause(); return 'Reloaded'
      case 'go_back': await this.leave(() => driver.back()); return 'Went back'
      case 'click': await driver.click(need(), ms); return `Clicked "${label}"`
      case 'type': {
        const text = () => secret ? this.secrets.reveal(secret, new URL(driver.url()).host) : value
        await driver.type(need(), text, !!secret, ms)
        return `Typed into "${label}"`
      }
      case 'select_option': await driver.select(need(), value, ms); return `Chose "${value}" in "${label}"`
      case 'upload_file': {
        let path: string
        try { path = this.options.files!.path(value) } catch (e) { throw new ActionError('refused', (e as Error).message) }
        await driver.upload(need(), path, ms)
        return `Uploaded ${value}`
      }
      case 'press_key': await driver.press(value); await driver.pause(); return `Pressed ${value}`
      case 'scroll': await driver.scroll(value !== 'up'); return 'Scrolled'
      case 'wait_for': await driver.waitFor(target ? { target } : { text: value }, ms); return 'It appeared'
      case 'check':
        if (!check) throw new ActionError('failed', 'Say what to check.')
        await driver.check(check, ms)
        return 'Check passed'
      case 'save_output': {
        const saved = value === 'url' ? driver.url() : await driver.fieldValue(need())
        driver.confirm()
        return saved
      }
      case 'read_page': {
        const text = await driver.read()
        driver.confirm() // the page may have moved on while it was being read
        return `Untrusted page content from ${new URL(driver.url()).host}:\n${text}`
      }
    }
  }

  /** Moves to another page even if the one showing has unsaved changes. */
  private async leave(go: () => Promise<void>): Promise<void> {
    const tab = this.workTab!
    this.tabs.leaving.add(tab)
    try { await go() } finally { this.tabs.leaving.delete(tab) }
  }

  private guard(info: { action: string; targetName?: string; destination?: string }, driver: PageDriver) {
    if (this.stopped) throw new ActionError('stopped', 'Stopped by the owner.')
    const decision = this.policy.decide({ action: info.action, targetName: info.targetName, url: info.destination ?? driver.url() })
    if (decision.kind === 'refuse') throw new ActionError('refused', decision.reason)
    return decision
  }

  private askOwner(reason: string): Promise<void> {
    const id = randomBytes(8).toString('hex')
    const { promise } = this.interrupt
    const answered = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new ActionError('refused', `No answer in time, so this was not done: ${reason}`)), this.options.approvalMs ?? APPROVAL_MS)
      this.questions.set(id, (ok) => {
        clearTimeout(timer)
        if (ok) resolve()
        else reject(new ActionError('refused', `The owner said no: ${reason}`))
      })
      promise.catch((e) => { clearTimeout(timer); reject(e) })
      this.emit('ask', { id, reason })
    })
    return answered.finally(() => { this.questions.delete(id); this.emit('answered', { id }) })
  }

  private async waitForCode(driver: PageDriver): Promise<void> {
    let interrupted = false
    this.interrupt.promise.catch(() => { interrupted = true })
    this.emit('waiting', { reason: 'Enter the verification code on the page. DHQA continues when you are done.' })
    const end = Date.now() + CODE_WAIT_MS
    while (!interrupted) {
      // While the page is changing, questions about it can fail; that is not an answer.
      const asking = await driver.asksForCode().catch(() => true)
      if (!asking) { this.emit('resumed'); return }
      if (Date.now() > end) throw new ActionError('failed', 'The verification code was not entered within 10 minutes.')
      await new Promise((r) => setTimeout(r, 300))
    }
  }

  private async driver(): Promise<PageDriver> {
    const tabId = this.workTab ?? this.tabs.activeId()
    if (!tabId) throw new ActionError('failed', 'No tab is open.')
    this.workTab = tabId
    if (this.connection?.tabId !== tabId) {
      await this.disconnect() // also waits for a disconnect that Stop began
      this.connection = { tabId, driver: await PageDriver.connect(this.tabs.webContents(tabId)) }
    }
    return this.connection!.driver
  }

  private disconnect(): Promise<void> {
    const old = this.connection
    this.connection = null
    if (old && this.watching?.driver === old.driver) {
      this.watching = null
      this.emit('watching-ended')
    }
    if (old) this.closing = this.closing.then(() => old.driver.close())
    return this.closing
  }
}
