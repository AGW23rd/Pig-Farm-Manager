// An installed app can stay open for weeks. This notices when a newer one is on the server.
import { useEffect, useState } from 'react'
import { FARM_TIME } from './dates.ts'

declare const __BUILT__: string
export const VERSION = new Intl.DateTimeFormat('en-GB', { timeZone: FARM_TIME, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(__BUILT__))

const SCRIPT = /assets\/index-[\w-]+\.js/
export function useUpdate() {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (!import.meta.env.PROD) return
    const mine = SCRIPT.exec(document.querySelector<HTMLScriptElement>('script[type=module][src]')?.src ?? '')?.[0]
    let last = 0
    const look = async () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < 60_000) return
      last = Date.now()
      // The changing address goes past the copy kept on the phone.
      const page = await fetch(`./?new=${last}`, { cache: 'no-store' }).then((r) => (r.ok ? r.text() : ''), () => '')
      const theirs = SCRIPT.exec(page)?.[0]
      if (mine && theirs) setReady(mine !== theirs)
    }
    void look()
    const timer = setInterval(() => void look(), 30 * 60_000),
      wake = () => void look()
    document.addEventListener('visibilitychange', wake)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', wake)
    }
  }, [])
  return ready
}
