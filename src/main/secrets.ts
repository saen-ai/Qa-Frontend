import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { relatedHosts } from './policy'

/** The part of Electron's safeStorage we use; its key lives in the macOS Keychain. */
export interface Vault { isEncryptionAvailable(): boolean; encryptString(text: string): Buffer; decryptString(data: Buffer): string }
interface Entry { host: string; data: string }

export class Secrets {
  private entries: Record<string, Entry> = {}
  private values = new Map<string, string>()

  constructor(private file: string, private vault: Vault) {
    try { this.entries = JSON.parse(readFileSync(file, 'utf8')) } catch { /* first launch */ }
    for (const [name, { data }] of Object.entries(this.entries)) {
      try { this.values.set(name, vault.decryptString(Buffer.from(data, 'base64'))) } catch { /* Keychain key changed: set it again */ }
    }
  }

  set(name: string, host: string, value: string): void {
    if (!/^[a-z][a-z0-9_]{0,47}$/.test(name)) throw new Error('Use lowercase letters, numbers and underscores for the name.')
    if (value.length < 6) throw new Error('A password needs at least 6 characters here.')
    if (!this.vault.isEncryptionAvailable()) throw new Error('The macOS Keychain is not available, so the password was not saved.')
    this.entries[name] = { host, data: this.vault.encryptString(value).toString('base64') }
    this.values.set(name, value)
    this.save()
  }

  remove(name: string): void {
    delete this.entries[name]
    this.values.delete(name)
    this.save()
  }

  list(): { name: string; host: string }[] {
    return Object.entries(this.entries).map(([name, { host }]) => ({ name, host }))
  }

  reveal(name: string, host: string): string {
    const entry = this.entries[name]
    const value = this.values.get(name)
    if (!entry || value === undefined) throw new Error(`There is no saved password called ${name}.`)
    if (!relatedHosts(entry.host).includes(host.toLowerCase())) throw new Error(`The password ${name} belongs to ${entry.host}, not ${host}.`)
    return value
  }

  redact(text: string): string {
    const longestFirst = [...this.values].sort((a, b) => b[1].length - a[1].length)
    for (const [name, value] of longestFirst) {
      const html = value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;')
      const json = JSON.stringify(value).slice(1, -1)
      for (const form of new Set([value, encodeURIComponent(value), html, json])) text = text.replaceAll(form, `[secret:${name}]`)
    }
    return text
  }

  private save(): void {
    mkdirSync(dirname(this.file), { recursive: true })
    writeFileSync(this.file, JSON.stringify(this.entries, null, 2), { mode: 0o600 })
  }
}
