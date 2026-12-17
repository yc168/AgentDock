import { useEffect, useState } from 'react'
import { BatteryFull, Signal, Wifi } from 'lucide-react'
import { formatClock } from '../data'

export function FakeStatusBar() {
  const [clock, setClock] = useState(() => formatClock(new Date()))

  useEffect(() => {
    const timer = window.setInterval(() => setClock(formatClock(new Date())), 30_000)
    return () => window.clearInterval(timer)
  }, [])

  return (
    <div className="fake-status" aria-hidden="true">
      <span className="fake-status__time">{clock}</span>
      <span className="fake-status__island" />
      <span className="fake-status__icons">
        <Signal size={13} strokeWidth={2.4} />
        <Wifi size={14} strokeWidth={2.3} />
        <BatteryFull size={18} strokeWidth={1.9} />
      </span>
    </div>
  )
}
