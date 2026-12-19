import { useEffect, useRef, useState } from 'react'
import type { TabState } from '../shared'
import { dhqa } from './bridge'
import { Icon } from './icons'

export function Toolbar({ tabs, active }: { tabs: TabState[]; active?: TabState }) {
  const address = useRef<HTMLInputElement>(null)
  const [text, setText] = useState('')
  const url = active?.url ?? ''
  useEffect(() => setText(url), [url, active?.id])
  useEffect(() => dhqa.tabs.onFocusAddress(() => { address.current?.focus(); address.current?.select() }), [])

  return (
    <header className="chrome">
      <div className="tabstrip">
        <div className="tabs" role="tablist" aria-label="Tabs">
          {tabs.map((tab) => (
            <div key={tab.id} className="tab" data-active={tab.active || undefined}>
              {tab.working && <i className="dot" title="DHQA is working here" />}
              <button role="tab" aria-selected={tab.active} className="tab-name" title={tab.title} onClick={() => dhqa.tabs.select(tab.id)}>
                {tab.title}
              </button>
              <button className="tab-close" aria-label={`Close ${tab.title}`} onClick={() => dhqa.tabs.close(tab.id)}><Icon name="close" /></button>
            </div>
          ))}
        </div>
        <button className="icon-button" aria-label="New tab" onClick={() => dhqa.tabs.open()}><Icon name="add" /></button>
      </div>
      <form className="addressbar" onSubmit={(e) => { e.preventDefault(); if (active) dhqa.tabs.navigate(active.id, text); address.current?.blur() }}>
        <button type="button" className="icon-button" aria-label="Back" disabled={!active?.canGoBack} onClick={() => dhqa.tabs.back(active!.id)}><Icon name="back" /></button>
        <button type="button" className="icon-button" aria-label="Forward" disabled={!active?.canGoForward} onClick={() => dhqa.tabs.forward(active!.id)}><Icon name="forward" /></button>
        <button type="button" className="icon-button" aria-label="Reload" disabled={!url} data-loading={active?.loading || undefined} onClick={() => dhqa.tabs.reload(active!.id)}><Icon name="reload" /></button>
        <SiteChip tab={active} />
        <input
          ref={address} className="address" aria-label="Address" spellCheck={false} placeholder="Type an address or search"
          value={text} onChange={(e) => setText(e.target.value)} onFocus={(e) => e.target.select()}
          onKeyDown={(e) => { if (e.key === 'Escape') { setText(url); e.currentTarget.blur() } }}
        />
      </form>
    </header>
  )
}

function SiteChip({ tab }: { tab?: TabState }) {
  const [error, setError] = useState('')
  useEffect(() => setError(''), [tab?.url])
  if (!tab?.site) return null
  const { label, approved, production } = tab.site
  if (production) return <span className="org" data-kind="production" title="DHQA never works on production Salesforce">Production, DHQA is off</span>
  if (approved) return label ? <span className="org">{label}</span> : null
  return <button type="button" className="approve" title={error || 'Lets DHQA read this site and act on it'} onClick={() => dhqa.sites.approve(tab.url).catch((e) => setError(e.message))}>{error ? 'Could not approve' : `Approve site${label ? ` (${label})` : ''}`}</button>
}
