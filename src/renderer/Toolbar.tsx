import { useEffect, useRef, useState } from 'react'
import type { TabInfo } from '../shared'
import { dhqa } from './bridge'
import { Icon } from './icons'

export function Toolbar({ tabs, active }: { tabs: TabInfo[]; active?: TabInfo }) {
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
        <input
          ref={address} className="address" aria-label="Address" spellCheck={false} placeholder="Type an address or search"
          value={text} onChange={(e) => setText(e.target.value)} onFocus={(e) => e.target.select()}
          onKeyDown={(e) => { if (e.key === 'Escape') { setText(url); e.currentTarget.blur() } }}
        />
      </form>
    </header>
  )
}
