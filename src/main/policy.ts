import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export type HostKind = 'salesforce-test' | 'salesforce-production' | 'other'
export type Decision = { kind: 'allow' } | { kind: 'ask' | 'refuse'; reason: string }
export interface ActionInfo { action: string; url: string; targetName?: string }

const SALESFORCE = /(^|\.)(salesforce\.com|force\.com|salesforce-setup\.com|salesforce-sites\.com|visualforce\.com|site\.com)$/
const TEST_ORG = /^[^.]+\.(sandbox|develop|scratch|trailblaze)\./
const MY_DOMAIN = /^(.+?)\.(my\.salesforce\.com|lightning\.force\.com|my\.salesforce-setup\.com)$/
const RISKY = /\b(delete|mass|purge|change owner)\b/i
/** These change nothing on the site, so Setup pages allow them too. */
const READING = new Set([
  'read_page', 'check', 'screenshot', 'wait_for', 'scroll', 'list_tabs', 'open_page', 'reload', 'go_back', 'save_output'
])

const tidy = (host: string) => host.toLowerCase().replace(/\.$/, '')

/** Every Salesforce host that is not clearly a test org counts as production. */
export function hostKind(host: string): HostKind {
  const name = tidy(host)
  if (!SALESFORCE.test(name)) return 'other'
  return name === 'test.salesforce.com' || TEST_ORG.test(name) ? 'salesforce-test' : 'salesforce-production'
}

const ORG_LABELS: Record<string, string> = { sandbox: 'Sandbox', develop: 'Developer Edition', scratch: 'Scratch org', trailblaze: 'Trailhead' }

/** What to call this kind of site on screen. Empty for ordinary websites. */
export function siteLabel(host: string): string {
  const kind = hostKind(host)
  if (kind === 'other') return ''
  return kind === 'salesforce-production' ? 'Production' : ORG_LABELS[TEST_ORG.exec(tidy(host))?.[1] ?? 'sandbox']
}

/** One Salesforce org is spread over several hosts; approving one covers them all. */
export function relatedHosts(host: string): string[] {
  const org = MY_DOMAIN.exec(tidy(host))?.[1]
  return org ? [`${org}.my.salesforce.com`, `${org}.lightning.force.com`, `${org}.my.salesforce-setup.com`] : [tidy(host)]
}

function parse(url: string): URL | null {
  if (!URL.canParse(url)) return null
  const parsed = new URL(url)
  return /^https?:$/.test(parsed.protocol) ? parsed : null
}

const isSetup = (url: URL) => /^\/(lightning\/)?setup\//i.test(url.pathname) || /\.salesforce-setup\.com$/i.test(url.hostname)

export class Policy {
  private hosts: Set<string>

  constructor(private file: string) {
    let saved: unknown = []
    try { saved = JSON.parse(readFileSync(file, 'utf8')) } catch { /* first launch */ }
    this.hosts = new Set(Array.isArray(saved) ? saved.filter((h) => typeof h === 'string') : [])
  }

  approve(url: string): void {
    const parsed = parse(url)
    if (!parsed) throw new Error('Only http and https sites can be approved.')
    if (hostKind(parsed.hostname) === 'salesforce-production') {
      throw new Error(`${parsed.host} is a production Salesforce site. DHQA only works in sandbox, scratch, Trailhead and Developer Edition orgs.`)
    }
    for (const host of relatedHosts(parsed.host)) this.hosts.add(host)
    this.save()
  }

  remove(host: string): void {
    for (const h of relatedHosts(host)) this.hosts.delete(h)
    this.save()
  }

  isApproved(url: string): boolean { return this.decide({ action: 'read_page', url }).kind === 'allow' }

  approved(): string[] { return [...this.hosts].sort() }

  decide({ action, url, targetName = '' }: ActionInfo): Decision {
    const parsed = parse(url)
    if (!parsed) return { kind: 'refuse', reason: 'DHQA can only work on http and https pages.' }
    if (hostKind(parsed.hostname) === 'salesforce-production') {
      return { kind: 'refuse', reason: `${parsed.host} is a production Salesforce site, which DHQA never works on.` }
    }
    if (!this.hosts.has(tidy(parsed.host))) {
      return { kind: 'refuse', reason: `${parsed.host} is not approved. The owner can approve it in DHQA.` }
    }
    if (READING.has(action)) return { kind: 'allow' }
    if (RISKY.test(targetName)) return { kind: 'ask', reason: `Use "${targetName}" on ${parsed.host}` }
    if (isSetup(parsed)) return { kind: 'ask', reason: `Make a change in Setup on ${parsed.host}${targetName ? `: "${targetName}"` : ''}` }
    return { kind: 'allow' }
  }

  private save(): void {
    mkdirSync(dirname(this.file), { recursive: true })
    writeFileSync(this.file, JSON.stringify(this.approved(), null, 2))
  }
}
