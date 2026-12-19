import { randomBytes } from 'node:crypto'
import type { WebContents } from 'electron'
import { chromium, type Browser, type ElementHandle, type Locator, type Page } from 'playwright-core'
import type { Check, Target } from '../contract/types'
import type { Found, PageEvent } from '../page/inspector'
import inspector from '../page/inspector.gen.js?raw'
import { startRelay, type Relay } from './relay'

export interface Picked { target: Target | null; text: string; value: string | null; file?: boolean }
/** Runs one of the inspector's functions in the page. */
const inPage = (call: string) => `(() => { ${inspector}\n return DhqaPage.${call} })()`

export type ActionCode = 'stopped' | 'tab_closed' | 'refused' | 'not_found' | 'failed'
export class ActionError extends Error {
  constructor(readonly code: ActionCode, message: string) { super(message) }
}

const DEFAULT_MS = 15_000
const MAX_TEXT = 30_000
const ERRORS = '[role=alert], [role=alertdialog], .slds-has-error, .slds-form-element__help, .slds-theme_error, .slds-notify_alert, [aria-live=assertive]'
const CODE_FIELD = /verification code|security code|one-time|passcode|authenticat\w+ code/i
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const seconds = (ms: number) => { const s = Math.round(ms / 100) / 10; return s === 1 ? '1 second' : `${s} seconds` }
const describe = (t: Target) => `${t.role} "${t.name}"`

/** Finds and uses controls in one tab. Only Control may call it, after the safety checks. */
export class PageDriver {
  /** Throws if the page now showing is not allowed. Control sets it before every action. */
  mark: string | null = null
  /** How long to show a control before using it. Read while waiting, so a change takes effect at once. */
  pace: () => number = () => 0
  private stopEvent = `dhqa-${randomBytes(8).toString('hex')}`
  confirm: () => void = () => { throw new ActionError('refused', 'This action was not checked.') }

  private constructor(private wc: WebContents, private relay: Relay, private browser: Browser, private page: Page) {}

  static async connect(wc: WebContents): Promise<PageDriver> {
    // A new tab has no page for Playwright to find until something loads in it.
    if (!wc.getURL()) await wc.loadURL('about:blank')
    const relay = await startRelay()
    try {
      relay.attach(wc)
      const browser = await chromium.connectOverCDP(relay.endpoint, { isLocal: true })
      const [context] = browser.contexts()
      return new PageDriver(wc, relay, browser, context.pages()[0] ?? (await context.waitForEvent('page', { timeout: 10_000 })))
    } catch (e) {
      await relay.close()
      throw e
    }
  }

  async close(): Promise<void> {
    if (!this.wc.isDestroyed()) await Promise.race([this.clearMark().catch(() => {}), new Promise((r) => setTimeout(r, 300))])
    await this.browser.close().catch(() => {})
    await this.relay.close()
  }

  url(): string { return this.wc.isDestroyed() ? '' : this.wc.getURL() }

  async open(url: string, ms = 30_000): Promise<void> {
    const before = this.url()
    try {
      await this.page.goto(url, { waitUntil: 'domcontentloaded', timeout: ms })
    } catch (e) {
      const reason = String((e as Error).message).split('\n')[0]
      if (!/interrupted by another navigation|ERR_ABORTED/.test(reason)) throw new ActionError('failed', `Could not open ${url}: ${/net::\w+/.exec(reason)?.[0] ?? (/Timeout/.test(reason) ? 'it took too long' : 'the tab did not respond')}`)
      await this.page.waitForLoadState('domcontentloaded')
      if (this.url() === before && before !== url) throw new ActionError('failed', `Could not open ${url}: the page showing now would not let go.`)
    }
  }

  async reload(): Promise<void> { await this.page.reload({ waitUntil: 'domcontentloaded' }) }
  async back(): Promise<void> { await this.page.goBack({ waitUntil: 'domcontentloaded' }) }
  async press(key: string): Promise<void> { await this.page.keyboard.press(key) }
  async scroll(down: boolean): Promise<void> { await this.page.mouse.wheel(0, down ? 600 : -600) }

  async click(t: Target, ms = DEFAULT_MS): Promise<void> {
    await this.using(t, ms, async (el, left) => {
      // Styled checkboxes put a decoration over the real one, which blocks a mouse click.
      if (['checkbox', 'radio', 'switch'].includes(t.role)) await el.evaluate((node) => (node as HTMLElement).click())
      else await el.click({ timeout: left })
    }, `${describe(t)} could not be clicked. Something may be covering it, or it may be turned off.`)
  }

  /** The value is asked for at the last moment, so a secret is only revealed for the site it is typed into. */
  async type(t: Target, value: () => string, isSecret: boolean, ms = DEFAULT_MS): Promise<void> {
    await this.using(t, ms, async (el, left) => {
      const password = await el.evaluate((node) => node instanceof HTMLInputElement && node.type === 'password')
      if (isSecret && !password) throw new ActionError('refused', 'A saved password can go only into a password field.')
      if (password && !isSecret) throw new ActionError('refused', 'Use {{secret.NAME}} for password fields.')
      await el.fill(value(), { timeout: left })
    }, `Could not type into ${describe(t)}. It may be read-only.`)
  }

  async select(t: Target, value: string, ms = DEFAULT_MS): Promise<void> {
    const missing = `"${value}" is not an option in ${describe(t)}.`
    const end = Date.now() + ms
    let kind = ''
    const open = () => this.using(t, Math.max(500, end - Date.now()), async (el, left) => {
      kind = await el.evaluate((node) => node instanceof HTMLSelectElement ? 'native' : node instanceof HTMLInputElement && !node.readOnly ? 'lookup' : 'list')
      if (kind === 'native') await el.selectOption({ label: value }, { timeout: left })
      else await el.click({ timeout: left })
      if (kind !== 'lookup') return
      // Lookups search only when someone really types.
      await el.fill('', { timeout: left })
      await this.page.keyboard.type(value, { delay: 10 })
    }, `Could not choose "${value}" in ${describe(t)}.`)

    await open()
    if (kind === 'native') return
    const options = this.page.getByRole('option').filter({ visible: true })
    const starts = new RegExp(`^\\s*${escape(value)}(?![\\w-])`)
    // The exact name first, then a name followed by details. "Show more results for …" never counts.
    const exact = this.page.getByRole('option', { name: value, exact: true }).filter({ visible: true })
    const detailed = this.page.getByRole('option', { name: starts }).filter({ visible: true })
    for (;;) {
      const left = end - Date.now()
      const patience = kind === 'lookup' ? Math.min(left, 4000) : left
      const found = await exact.or(detailed).first().waitFor({ timeout: Math.max(1, patience) }).then(() => true, () => false)
      if (found) break
      if (end - Date.now() < 300) {
        const offered = (await options.allInnerTexts()).map((o) => o.replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 8)
        throw new ActionError('failed', offered.length ? `${missing} It offers: ${offered.join(', ')}.` : missing)
      }
      await open() // a record that was only just created takes a moment to be found
    }
    const choice = (await exact.count()) ? exact : detailed
    if ((await choice.count()) > 1) throw new ActionError('failed', `Several options match "${value}" in ${describe(t)}. Use the full name.`)
    this.confirm()
    await this.attempt(choice.click({ timeout: 5000 }), missing)
  }

  /** Gives a file to an upload field, or to whatever asks for one when this control is clicked. */
  async upload(t: Target, path: string, ms = DEFAULT_MS): Promise<void> {
    await this.using(t, ms, async (el, left) => {
      if (await el.evaluate((node) => node instanceof HTMLInputElement && node.type === 'file')) return el.setInputFiles(path, { timeout: left })
      // The page opens the system's file window from its own code. Playwright steps in before it appears.
      const asked = this.page.waitForEvent('filechooser', { timeout: Math.min(left, 5000) }).catch(() => null)
      await el.click({ timeout: left })
      const chooser = await asked
      if (!chooser) throw new ActionError('failed', `${describe(t)} did not ask for a file.`)
      await chooser.setFiles(path)
    }, `Could not upload through ${describe(t)}.`)
  }

  async waitFor(what: { text?: string; target?: Target }, ms = DEFAULT_MS): Promise<void> {
    if (what.target) return this.point(await this.find(what.target, ms))
    const found = this.text(what.text!)
    await this.attempt(found.waitFor({ timeout: ms }), `"${what.text}" did not appear within ${seconds(ms)}.`, 'not_found')
    await this.point(found)
  }

  async check(c: Check, ms = DEFAULT_MS): Promise<void> {
    switch (c.kind) {
      case 'text_visible':
        return this.waitFor({ text: c.expected }, ms)
      case 'error_shown': {
        const found = this.page.locator(ERRORS).filter({ hasText: c.expected }).filter({ visible: true }).first()
        await this.attempt(found.waitFor({ timeout: ms }), `No error saying "${c.expected}" appeared within ${seconds(ms)}.`, 'not_found')
        return this.point(found)
      }
      case 'url_contains':
        return this.until(async () => this.url(), (url) => url.includes(c.expected), ms, (url) => `The address is ${url}, which does not contain "${c.expected}".`)
      case 'field_equals':
        await this.point(await this.find(c.target!, ms))
        return this.until(() => this.fieldValue(c.target!), (v) => v === c.expected, ms, (v) => `${describe(c.target!)} is "${v}", not "${c.expected}".`)
    }
  }

  async fieldValue(t: Target): Promise<string> {
    const el = await this.find(t, DEFAULT_MS)
    return el.evaluate((node) => {
      if (node instanceof HTMLInputElement) {
        if (node.type === 'password') return '(password)'
        return ['checkbox', 'radio'].includes(node.type) ? String(node.checked) : node.value
      }
      if (node instanceof HTMLSelectElement) return node.selectedOptions[0]?.label ?? ''
      if (node instanceof HTMLTextAreaElement) return node.value
      return (node.textContent ?? '').trim()
    })
  }

  /** The page as a list of labelled controls and text, without any password values. */
  async read(): Promise<string> {
    let text = await this.page.locator('body').ariaSnapshot()
    const typed = await this.page.locator('input[type=password]').evaluateAll((nodes) => nodes.map((n) => (n as HTMLInputElement).value))
    for (const value of typed) if (value) text = text.replaceAll(value, '(password)')
    return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}\n(The rest of this long page was left out.)` : text
  }

  async hasPasswordField(): Promise<boolean> {
    return (await this.page.locator('input[type=password]').filter({ visible: true }).count()) > 0
  }

  async asksForCode(): Promise<boolean> {
    if (/\/identity\/verification\//.test(this.url())) return true
    const field = this.page.locator('input[autocomplete="one-time-code"]').or(this.page.getByRole('textbox', { name: CODE_FIELD }))
    return (await field.filter({ visible: true }).count()) > 0
  }

  /** Waits for the chosen pace, and says how long that took. */
  async pause(): Promise<number> {
    const start = Date.now()
    while (Date.now() - start < this.pace()) await new Promise((r) => setTimeout(r, Math.min(50, this.pace())))
    return Date.now() - start
  }

  /** In a slow run, shows what a check or a wait has found. */
  private async point(found: Locator): Promise<void> {
    if (!this.mark || !this.pace()) return
    const el = await found.elementHandle({ timeout: 500 }).catch(() => null)
    if (el) await this.drawMark(el, this.mark).catch(() => {})
    await this.pause()
  }

  async clearMark(): Promise<void> {
    await this.page.evaluate(() => document.querySelectorAll('[data-dhqa-mark]').forEach((m) => m.remove()))
  }

  /** Frames the control DHQA is using. The number sits in a closed shadow root, so it never counts as page text. */
  private async drawMark(el: ElementHandle, label: string): Promise<void> {
    await this.clearMark()
    await el.evaluate((node, text) => {
      const r = (node as Element).getBoundingClientRect()
      const host = document.createElement('div')
      host.dataset.dhqaMark = ''
      host.setAttribute('aria-hidden', 'true')
      Object.assign(host.style, { position: 'fixed', zIndex: '2147483647', pointerEvents: 'none', left: `${r.left - 4}px`, top: `${r.top - 4}px`, width: `${r.width + 8}px`, height: `${r.height + 8}px`, border: '3px solid #e0a21b', borderRadius: '6px', boxSizing: 'border-box' })
      const badge = document.createElement('div')
      badge.textContent = text
      Object.assign(badge.style, { position: 'absolute', right: '-14px', top: '-14px', minWidth: '26px', height: '26px', borderRadius: '13px', background: '#e0a21b', color: '#2d1f00', font: "700 13px/26px 'Avenir Next', sans-serif", textAlign: 'center' })
      host.attachShadow({ mode: 'closed' }).append(badge)
      document.documentElement.append(host)
    }, label)
  }

  /** Waits for the owner to click something. Null means they cancelled. */
  async pick(): Promise<Picked | null> {
    let found: (Found & { box: { x: number; y: number } }) | null
    try { found = await this.page.evaluate(inPage(`pick(${JSON.stringify(this.stopEvent)})`)) } catch {
      throw new ActionError('failed', 'The page changed before you picked something. Try again.')
    }
    if (!found) return null
    if (!found.role) return { target: null, text: found.text, value: null }
    if (!found.name) throw new ActionError('failed', `That ${found.role} has no name, so DHQA could not find it again. Pick something with a label.`)
    const target = { role: found.role, name: found.name, exact: true }
    if (found.role === 'text') return { target, text: found.text, value: null, file: found.file }
    const all = this.matching(target)
    const boxes = await Promise.all((await all.all()).map((l) => l.boundingBox()))
    const index = boxes.findIndex((b) => b && Math.abs(b.x - found.box.x) < 2 && Math.abs(b.y - found.box.y) < 2)
    if (index < 0) throw new ActionError('failed', `DHQA could not find ${describe(target)} again after you picked it. Try its label, or something close to it.`)
    return { target: boxes.length > 1 ? { ...target, nth: index } : target, text: found.text, value: found.value, file: found.file }
  }

  async cancelPick(): Promise<void> { await this.signalStop() }

  async record(report: (e: PageEvent) => void): Promise<void> {
    const binding = `dhqa${randomBytes(8).toString('hex')}`
    await this.page.exposeBinding(binding, (_source, e: PageEvent) => report(e))
    const script = inPage(`record(${JSON.stringify(binding)}, ${JSON.stringify(this.stopEvent)})`)
    await this.page.addInitScript({ content: script })
    await this.page.evaluate(script)
  }

  async stopRecording(): Promise<void> {
    await this.signalStop()
    await new Promise((r) => setTimeout(r, 150)) // lets the last typed value arrive
  }

  private async signalStop(): Promise<void> {
    await this.page.evaluate((name) => { window.dispatchEvent(new Event(name)) }, this.stopEvent).catch(() => {})
  }

  async screenshot(): Promise<Buffer> { return this.page.screenshot({ timeout: 10_000 }) }

  private text(text: string): Locator { return this.page.getByText(text).filter({ visible: true }).first() }

  /**
   * Finds a control, holds on to that exact element, checks the page is still allowed, then uses it.
   * If the page replaces the element (Lightning often does), it starts again, checks included.
   */
  private async using(t: Target, ms: number, use: (el: ElementHandle, left: number) => Promise<void>, message: string): Promise<void> {
    let end = Date.now() + ms
    for (;;) {
      const left = Math.max(100, end - Date.now())
      const el = await (await this.find(t, left)).elementHandle({ timeout: left }).catch((e) => { if (e instanceof ActionError) throw e; return null })
      if (el) {
        this.confirm()
        if (this.mark) await this.drawMark(el, this.mark).catch(() => {})
        end += await this.pause()
        this.confirm() // the page may have changed during the pause
        try { return await use(el, left) } catch (e) {
          if (e instanceof ActionError) throw e
          if (!/not attached|context was destroyed|detached/i.test((e as Error).message)) throw new ActionError('failed', message)
        }
      }
      if (Date.now() >= end) throw new ActionError('failed', message)
    }
  }

  private matching(t: Target): Locator {
    // Required fields often have a star in their label.
    const name = t.exact === false ? t.name : new RegExp(`^\\s*\\*?\\s*${escape(t.name.trim())}\\s*\\*?\\s*$`)
    if (t.role === 'text') return this.page.getByText(name).filter({ visible: true }).last() // the innermost element with this text
    return this.page.getByRole(t.role as Parameters<Page['getByRole']>[0], { name }).filter({ visible: true })
  }

  private async find(t: Target, ms: number): Promise<Locator> {
    const all = this.matching(t)
    const wanted = t.nth ?? 0
    await this.attempt(all.nth(wanted).waitFor({ timeout: ms }), `Could not find ${describe(t)} within ${seconds(ms)}.`, 'not_found')
    const count = await all.count()
    if (count > 1 && t.nth == null) {
      const places = await all.evaluateAll((nodes) => nodes.map((node) => {
        for (let n: Node | null = node; n; n = n.parentNode ?? (n as ShadowRoot).host ?? null) {
          if (n instanceof Element && n.matches('dialog, [role=dialog]')) return `in the dialog "${n.getAttribute('aria-label') ?? 'without a name'}"`
        }
        return 'on the page'
      }))
      throw new ActionError('failed', `${count} controls match "${t.name}" (${t.role}): ${places.map((p, i) => `${i + 1} ${p}`).join(', ')}. Choose which one to use.`)
    }
    return all.nth(wanted)
  }

  private async until<T>(get: () => Promise<T>, ok: (v: T) => boolean, ms: number, message: (v: T) => string): Promise<void> {
    const end = Date.now() + ms
    for (;;) {
      const value = await get()
      if (ok(value)) return
      if (Date.now() > end) throw new ActionError('failed', message(value))
      await new Promise((r) => setTimeout(r, 100))
    }
  }

  /** Replaces Playwright's long technical errors with one plain sentence. */
  private async attempt(work: Promise<void>, message: string, code: ActionCode = 'failed'): Promise<void> {
    try { await work } catch { throw new ActionError(code, message) }
  }
}
