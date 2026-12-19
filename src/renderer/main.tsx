import { useCallback, useEffect, useState, type PointerEvent } from 'react'
import { createRoot } from 'react-dom/client'
import type { Workflow } from '../contract/types'
import type { Activity, BackendState, TabState } from '../shared'
import { dhqa } from './bridge'
import { Designer } from './Designer'
import { Icon, type IconName } from './icons'
import { Runs, Settings, WorkflowList } from './Panels'
import { ActivityBar, Stage } from './Stage'
import { Suites } from './Suites'
import { Toolbar } from './Toolbar'
import './styles.css'

type Section = 'workflows' | 'suites' | 'runs' | 'settings'
const RAIL: [Section, string, IconName][] = [['workflows', 'Workflows', 'workflow'], ['suites', 'Suites', 'suite'], ['runs', 'Runs', 'runs'], ['settings', 'Settings', 'settings']]
const RAIL_WIDTH = 76
const clampWidth = (px: number) => Math.round(Math.min(Math.max(px, 380), Math.max(380, window.innerWidth - RAIL_WIDTH - 360)))

function App() {
  const [tabs, setTabs] = useState<TabState[]>([])
  const [activity, setActivity] = useState<Activity>({ kind: 'idle' })
  const [backend, setBackend] = useState<BackendState>({ status: 'starting', message: '' })
  const [workflows, setWorkflows] = useState<Workflow[]>([])
  const [section, setSection] = useState<Section | null>('workflows')
  const [openId, setOpenId] = useState<string | null>(null)
  const [width, setWidth] = useState(() => clampWidth(Number(localStorage.getItem('panel')) || 440))
  const active = tabs.find((t) => t.active)

  useEffect(() => {
    const off = [dhqa.tabs.onChange(setTabs), dhqa.activity.onChange(setActivity), dhqa.backend.onState(setBackend)]
    void dhqa.tabs.list().then(setTabs)
    void dhqa.backend.state().then(setBackend)
    return () => off.forEach((f) => f())
  }, [])
  useEffect(() => { dhqa.setPanelWidth(RAIL_WIDTH + (section ? width : 0)) }, [section, width])
  useEffect(() => { localStorage.setItem('panel', String(width)) }, [width])

  const load = useCallback(() => { void dhqa.backend.request<Workflow[]>('GET', '/workflows').then(setWorkflows).catch(() => {}) }, [])
  useEffect(() => { if (backend.status === 'ready') load() }, [backend.status, section, load])
  const onSaved = useCallback((w: Workflow) => setWorkflows((all) => all.map((x) => x.id === w.id ? w : x)), [])
  const open = workflows.find((w) => w.id === openId)

  const resize = (e: PointerEvent<HTMLDivElement>) => {
    const handle = e.currentTarget
    handle.setPointerCapture(e.pointerId)
    const move = (m: globalThis.PointerEvent) => setWidth(clampWidth(m.clientX - RAIL_WIDTH))
    handle.addEventListener('pointermove', move)
    handle.addEventListener('lostpointercapture', () => handle.removeEventListener('pointermove', move), { once: true })
  }

  return (
    <div className="app" style={{ '--panel': section ? `${width}px` : '0px' } as React.CSSProperties}>
      <Toolbar tabs={tabs} active={active} />
      <nav className="rail" aria-label="DHQA">
        {RAIL.map(([id, label, icon]) => (
          <button key={id} aria-pressed={section === id} onClick={() => setSection(section === id && !(id === 'workflows' && openId) ? null : id)}><Icon name={icon} />{label}</button>
        ))}
      </nav>
      {section && (
        <aside className="panel">
          {section === 'settings' ? <Settings /> : backend.status !== 'ready' ? (
            <div className="panel-head"><h1>{backend.status === 'failed' ? 'The workflow library is not running' : 'Starting up'}</h1>
              <p className="sub" role={backend.status === 'failed' ? 'alert' : 'status'}>{backend.message}</p>
              {backend.status === 'failed' && <button className="button" onClick={() => dhqa.backend.restart()}>Try again</button>}</div>
          ) : section === 'runs' ? <Runs workflows={workflows} />
            : section === 'suites' ? <Suites workflows={workflows} busy={activity.kind !== 'idle'} />
            : open ? <Designer key={open.id} workflow={open} workflows={workflows} activeTab={active} recording={activity.kind === 'recording'} onSaved={onSaved} onBack={() => { setOpenId(null); load() }} />
              : <WorkflowList workflows={workflows} onOpen={setOpenId} onChanged={load} />}
          <div className="resizer" role="separator" aria-orientation="vertical" aria-label="Panel width" tabIndex={0} onPointerDown={resize}
            onKeyDown={(e) => { const by = { ArrowLeft: -20, ArrowRight: 20 }[e.key]; if (by) setWidth((w) => clampWidth(w + by)) }} />
        </aside>
      )}
      <main className="stage" data-busy={activity.kind !== 'idle' || undefined}>
        <Stage tab={active} />
        <ActivityBar activity={activity} />
      </main>
    </div>
  )
}

document.documentElement.dataset.platform = dhqa.platform
createRoot(document.getElementById('root')!).render(<App />)
