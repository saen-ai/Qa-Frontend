import { useState } from 'react'
import type { Activity, TabState } from '../shared'
import { dhqa } from './bridge'
import { useSites } from './Panels'

export function ActivityBar({ activity }: { activity: Activity }) {
  if (activity.kind === 'idle') return null
  return (
    <div className="activity" role="status">
      <span>{activity.kind === 'ask' ? `Allow this? ${activity.text}` : activity.text}</span>
      {activity.kind === 'ask' && <>
        <button className="button" onClick={() => dhqa.activity.answer(activity.id, true)}>Allow</button>
        <button className="button quiet" onClick={() => dhqa.activity.answer(activity.id, false)}>Don't allow</button>
      </>}
      {activity.kind === 'picking' && <button className="button quiet" onClick={() => dhqa.cancelPick()}>Cancel</button>}
      {activity.kind === 'recording' && <button className="button stop" onClick={() => dhqa.record.stop()}>Stop recording</button>}
      {['ask', 'running', 'waiting'].includes(activity.kind) && <button className="button stop" onClick={() => dhqa.activity.stop()}>Stop</button>}
    </div>
  )
}

export function Stage({ tab }: { tab?: TabState }) {
  const sites = useSites()
  const [text, setText] = useState('')
  if (!tab) return null
  if (tab.error) return (
    <div className="home" role="alert">
      <h1>This page did not load</h1>
      <p>{tab.error}</p><p>Check the address and your connection.</p>
      <button className="button" onClick={() => dhqa.tabs.reload(tab.id)}>Try again</button>
    </div>
  )
  if (tab.url || tab.loading) return null
  return (
    <div className="home">
      <h1>Open the app you want to test</h1>
      <form onSubmit={(e) => { e.preventDefault(); if (text.trim()) dhqa.tabs.navigate(tab.id, text); setText('') }}>
        <input className="big" aria-label="Open an app" placeholder="Type an address or search" spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} />
      </form>
      <h2>Approved sites</h2>
      {sites.length ? <ul className="lines">{sites.map((s) => (
        <li key={s.host} className="line"><strong>{s.host}</strong>{s.label && <span className="org">{s.label}</span>}<span className="grow" />
          <button className="button quiet" onClick={() => dhqa.tabs.navigate(tab.id, s.url)}>Open</button></li>
      ))}</ul> : <p>DHQA only works on sites you approve. Open one, then press Approve site in the address bar. For Salesforce, use a sandbox or Developer Edition org.</p>}
    </div>
  )
}
