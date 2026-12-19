// Runs inside web pages. Names controls the way Playwright does, for "Pick on page" and Record.
import { computeAccessibleName, getRole } from 'dom-accessibility-api'

export interface Found { role: string; name: string; nth?: number; text: string; value: string | null; password: boolean; file: boolean; box: { x: number; y: number } }
export type PageEvent =
  | { kind: 'click' | 'enter'; role: string; name: string; nth?: number }
  | { kind: 'type'; role: string; name: string; nth?: number; value: string; password: boolean }
  | { kind: 'upload'; role: string; name: string; nth?: number; value: string }
  | { kind: 'select'; role: string; name: string; nth?: number; value: string }

const CONTROLS = new Set(['button', 'link', 'textbox', 'searchbox', 'combobox', 'checkbox', 'radio', 'switch', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'spinbutton', 'slider', 'treeitem'])
const isFile = (el: Element) => el instanceof HTMLInputElement && el.type === 'file'
const tidy = (s: string) => s.replace(/\s+/g, ' ').trim()

function roleOf(el: Element): string | null {
  if (isFile(el)) return 'button' // that is what people see, and what Playwright calls it
  const role = getRole(el)
  // Password, date and similar inputs have no official role; Playwright calls them text boxes.
  return role ?? (el instanceof HTMLInputElement && el.type !== 'hidden' ? 'textbox' : null)
}
const nameOf = (el: Element) => tidy(computeAccessibleName(el)).replace(/^\*\s*|\s*\*$/g, '')

function parentOf(el: Element): Element | null {
  return el.parentElement ?? ((el.getRootNode() as ShadowRoot).host ?? null)
}

function visible(el: Element): boolean {
  const { width, height } = el.getBoundingClientRect()
  return width > 0 && height > 0 && getComputedStyle(el).visibility !== 'hidden'
}

/** Every element, each root's own elements before those in its shadow roots, which is Playwright's order. */
function* everything(root: Document | ShadowRoot): Generator<Element> {
  const roots: ShadowRoot[] = []
  for (const el of root.querySelectorAll('*')) {
    yield el
    if (el.shadowRoot) roots.push(el.shadowRoot)
  }
  for (const shadow of roots) yield* everything(shadow)
}

function controlAt(start: Element | null): Element | null {
  for (let el = start; el; el = parentOf(el)) {
    if (el instanceof HTMLLabelElement && el.control) return el.control
    if (CONTROLS.has(roleOf(el) ?? '')) return el
  }
  return null
}

function describe(el: Element): { role: string; name: string; nth?: number } {
  if (isFile(el) && !visible(el)) {
    // The real field is not shown at all, so go by the label people click.
    const label = [...((el as HTMLInputElement).labels ?? [])].find(visible)
    if (label) return { role: 'text', name: tidy(label.innerText) }
  }
  const role = roleOf(el)!
  const name = nameOf(el)
  const same = [...everything(document)].filter((e) => roleOf(e) === role && visible(e) && nameOf(e) === name)
  return { role, name, ...(same.length > 1 && { nth: same.indexOf(el) }) }
}

function valueOf(el: Element): string | null {
  if (el instanceof HTMLInputElement) {
    if (el.type === 'password') return null
    return el.type === 'checkbox' || el.type === 'radio' ? String(el.checked) : el.value
  }
  if (el instanceof HTMLSelectElement) return el.selectedOptions[0]?.label ?? ''
  if (el instanceof HTMLTextAreaElement) return el.value
  return (el as HTMLElement).isContentEditable ? tidy(el.textContent ?? '') : null
}

const place = (el: Element) => { const { x, y } = el.getBoundingClientRect(); return { x, y } }
const isPassword = (el: Element) => el instanceof HTMLInputElement && el.type === 'password'
const at = (e: Event) => { const first = e.composedPath()[0]; return first instanceof Element ? first : null }

/** Lets the owner click a control without the page reacting. Resolves with null if they press Escape or cancel. */
export function pick(cancelEvent: string): Promise<Found | null> {
  const box = document.createElement('div')
  box.setAttribute('aria-hidden', 'true')
  Object.assign(box.style, { position: 'fixed', zIndex: '2147483647', pointerEvents: 'none', border: '3px solid #e0a21b', borderRadius: '4px', background: 'rgb(224 162 27 / .18)', boxSizing: 'border-box' })
  document.documentElement.append(box)
  const target = (e: Event) => { const el = at(e); return controlAt(el) ?? el }

  return new Promise((resolve) => {
    const swallow = (e: Event) => { e.preventDefault(); e.stopImmediatePropagation() }
    const move = (e: Event) => {
      const r = target(e)?.getBoundingClientRect()
      if (r) Object.assign(box.style, { left: `${r.left - 3}px`, top: `${r.top - 3}px`, width: `${r.width + 6}px`, height: `${r.height + 6}px` })
    }
    const click = (e: Event) => {
      swallow(e)
      const el = at(e)
      const control = controlAt(el)
      const text = tidy((el as HTMLElement | null)?.innerText ?? '').slice(0, 200)
      finish(control
        ? { ...describe(control), text, value: isFile(control) ? null : valueOf(control), password: isPassword(control), file: isFile(control), box: place(control) }
        : { role: '', name: '', text, value: null, password: false, file: false, box: { x: 0, y: 0 } })
    }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { swallow(e); finish(null) } }
    const cancel = () => finish(null)
    const blocked = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'dblclick', 'contextmenu']
    function finish(found: Found | null) {
      box.remove()
      for (const name of blocked) window.removeEventListener(name, swallow, true)
      window.removeEventListener('mousemove', move, true)
      window.removeEventListener('click', click, true)
      window.removeEventListener('keydown', key, true)
      window.removeEventListener(cancelEvent, cancel)
      resolve(found)
    }
    for (const name of blocked) window.addEventListener(name, swallow, true)
    window.addEventListener('mousemove', move, true)
    window.addEventListener('click', click, true)
    window.addEventListener('keydown', key, true)
    window.addEventListener(cancelEvent, cancel)
  })
}

/** Reports what the owner does on the page. Password values never leave the page. */
export function record(binding: string, stopEvent: string): void {
  const send = (event: PageEvent) => {
    const report = (window as unknown as Record<string, unknown>)[binding]
    if (typeof report === 'function') void report(event)
  }
  let typing: { el: Element; what: ReturnType<typeof describe> } | null = null
  const flush = () => {
    if (!typing) return
    const { el, what } = typing
    typing = null
    send({ kind: 'type', ...what, value: valueOf(el) ?? '', password: isPassword(el) })
  }
  // Some lists choose on mouse-down or from the keyboard, so no option is ever clicked. Watch what the list shows instead.
  let choosing: { el: Element; what: ReturnType<typeof describe>; shown: string; timer: number } | null = null
  const shownIn = (el: Element) => tidy((el as HTMLElement).innerText ?? '')
  const noticeChoice = () => {
    if (!choosing?.el.isConnected) return
    const { el, what } = choosing
    const now = shownIn(el)
    if (!now || now === choosing.shown) return
    choosing.shown = now
    send({ kind: 'select', ...what, value: now })
  }
  const stopChoosing = () => { noticeChoice(); if (choosing) clearInterval(choosing.timer); choosing = null }
  const input = (e: Event) => {
    const el = at(e)
    if (!e.isTrusted || !el || isFile(el)) return
    if (el instanceof HTMLSelectElement) return send({ kind: 'select', ...describe(el), value: valueOf(el)! })
    if (el instanceof HTMLInputElement && ['checkbox', 'radio'].includes(el.type)) return // the click says it
    const field = controlAt(el)
    if (field && typing?.el !== field) { flush(); typing = { el: field, what: describe(field) } }
  }
  const click = (e: Event) => {
    const el = at(e)
    if (!e.isTrusted || !el) return
    for (let n: Element | null = el; n; n = parentOf(n)) if (n instanceof HTMLLabelElement && n.control) return // the control gets its own click
    const control = controlAt(el)
    if (!control || control instanceof HTMLSelectElement || isFile(control)) return
    const what = describe(control)
    const isField = control instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'submit', 'reset', 'image'].includes(control.type)
    flush()
    if (what.role !== 'option') stopChoosing()
    if (what.role === 'combobox' && !isField) choosing = { el: control, what, shown: shownIn(control), timer: window.setInterval(noticeChoice, 100) }
    if (!isField && !['textbox', 'searchbox'].includes(what.role)) send({ kind: 'click', ...what })
  }
  const key = (e: KeyboardEvent) => {
    const el = at(e)
    if (!e.isTrusted || e.key !== 'Enter' || !(el instanceof HTMLInputElement)) return
    const what = describe(el)
    flush()
    send({ kind: 'enter', ...what })
  }
  // 'change' does not leave shadow roots, but 'input' does, and choosing a file sends both.
  const chosen = (e: Event) => {
    const el = at(e)
    if (el && isFile(el) && (el as HTMLInputElement).files?.length) send({ kind: 'upload', ...describe(el), value: (el as HTMLInputElement).files![0].name })
  }
  const stop = () => {
    window.removeEventListener('input', chosen, true)
    flush()
    stopChoosing()
    window.removeEventListener('input', input, true)
    window.removeEventListener('click', click, true)
    window.removeEventListener('keydown', key, true)
    window.removeEventListener('focusout', flush, true)
    window.removeEventListener('pagehide', flush, true)
    window.removeEventListener(stopEvent, stop)
  }
  window.addEventListener('input', input, true)
  window.addEventListener('input', chosen, true)
  window.addEventListener('click', click, true)
  window.addEventListener('keydown', key, true)
  window.addEventListener('focusout', flush, true)
  window.addEventListener('pagehide', flush, true)
  window.addEventListener(stopEvent, stop)
}
