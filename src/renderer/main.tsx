import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { TabInfo } from '../shared'
import { dhqa } from './bridge'
import { Toolbar } from './Toolbar'
import './styles.css'

function App() {
  const [tabs, setTabs] = useState<TabInfo[]>([])
  useEffect(() => {
    const stop = dhqa.tabs.onChange(setTabs)
    void dhqa.tabs.list().then(setTabs)
    return stop
  }, [])
  const active = tabs.find((t) => t.active)

  return (
    <>
      <Toolbar tabs={tabs} active={active} />
      <main className="stage">
        {active?.error ? (
          <div className="notice" role="alert">
            <h1>This page did not load</h1>
            <p>{active.error}</p>
            <p>Check the address and your connection.</p>
            <button className="button" onClick={() => dhqa.tabs.reload(active.id)}>Try again</button>
          </div>
        ) : active && !active.url && !active.loading ? (
          <div className="notice">
            <h1>Open the app you want to test</h1>
            <p>Type its address above. For Salesforce, use your sandbox or Developer Edition address.</p>
          </div>
        ) : null}
      </main>
    </>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
