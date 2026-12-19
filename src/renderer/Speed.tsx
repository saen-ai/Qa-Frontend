import { useEffect, useState } from 'react'
import { dhqa } from './bridge'

const SPEEDS: [string, number][] = [['Fast', 0], ['Slow', 1000], ['Slowest', 2500]]

/** Works during a run too, so the owner can slow down for the interesting part. */
export function Speed() {
  const [pace, setPace] = useState(() => Number(localStorage.getItem('pace')) || 0)
  useEffect(() => { dhqa.runs.setPace(pace); localStorage.setItem('pace', String(pace)) }, [pace])
  return <select className="speed" aria-label="Speed" title="How fast DHQA works" value={pace} onChange={(e) => setPace(Number(e.target.value))}>
    {SPEEDS.map(([label, ms]) => <option key={label} value={ms}>{label}</option>)}
  </select>
}
