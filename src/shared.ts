// Keeps this phone and the shared farm in step. Everything works without a signal: changes wait here and go when they can.
import { useCallback, useEffect, useRef, useState } from 'react'
import { createEmptyFarm } from './farm-data.ts'
import type { FarmData } from './farm-data.ts'
import { applyOps, applyRows, diffFarm } from './sync.ts'
import type { Op, Row } from './sync.ts'

export type Me = { id: string; name: string; role: 'Director' | 'Manager' | 'Worker'; siteId: string; staffId: string }
type Saved = { token: string; me: Me; base: FarmData; rev: number; ops: Op[]; as?: Me['role'] }
const readAs = (s: Saved) => s.as ?? (s.me.role === 'Manager' ? 'Worker' : s.me.role)

/* ---------- storage on the phone ---------- */

const box = () =>
  new Promise<IDBDatabase>((yes, no) => {
    const r = indexedDB.open('ams-farm', 1)
    r.onupgradeneeded = () => r.result.createObjectStore('keep')
    r.onsuccess = () => yes(r.result)
    r.onerror = () => no(r.error)
  })
async function stored<T>(mode: IDBTransactionMode, use: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await box()
  try {
    return await new Promise<T>((yes, no) => {
      const t = db.transaction('keep', mode),
        r = use(t.objectStore('keep'))
      t.oncomplete = () => yes(r.result as T)
      t.onerror = t.onabort = () => no(t.error)
    })
  } finally {
    db.close()
  }
}

/* ---------- talking to the server ---------- */

export class Refused extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}
let token = ''
export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const answer = await fetch(new URL(`api/${path}`, document.baseURI), {
    method,
    headers: { ...(token && { Authorization: `Bearer ${token}` }), ...(body !== undefined && typeof body !== 'string' && { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  })
  const said = (await answer.json().catch(() => null)) as (T & { error?: string }) | null
  if (!answer.ok || !said) throw new Refused(answer.status, said?.error ?? 'The shared farm did not answer.')
  return said
}

/* ---------- the farm itself ---------- */

export type Shared = {
  mode: 'checking' | 'local' | 'join' | 'shared'
  farm: FarmData
  me: Me | null
  waiting: number
  offline: boolean
  synced: boolean
  problem: string
  available: boolean
}

export function useSharedFarm(hasLocalFarm: boolean, tell: (text: string) => void) {
  const live = useRef<Saved | null>(null),
    busy = useRef(false),
    again = useRef(false),
    [state, setState] = useState<Shared>({ mode: 'checking', farm: createEmptyFarm(), me: null, waiting: 0, offline: false, synced: false, problem: '', available: false })
  const told = useRef(tell)
  useEffect(() => {
    told.current = tell
  }, [tell])

  const show = useCallback((more: Partial<Shared> = {}) => {
    const s = live.current
    setState((old) => ({ ...old, ...(s && { mode: 'shared' as const, farm: applyOps(s.base, s.ops), me: s.me, waiting: s.ops.length, available: true }), ...more }))
  }, [])
  const keep = useCallback(async () => {
    try {
      const s = live.current
      await stored('readwrite', (b) => (s ? b.put(s, 'farm') : b.delete('farm')))
    } catch {
      told.current('This phone could not store the last change. Keep the app open until it says everything is sent.')
    }
  }, [])

  const forget = useCallback(
    async (problem: string) => {
      live.current = null
      token = ''
      await keep()
      setState({ mode: 'join', farm: createEmptyFarm(), me: null, waiting: 0, offline: false, synced: false, problem, available: true })
    },
    [keep],
  )

  const sync = useCallback(async () => {
    if (busy.current) {
      again.current = true
      return
    }
    busy.current = true
    try {
      do {
        again.current = false
        const s = live.current
        if (!s) return
        const sending = s.ops.slice(0, 200),
          sent = new Set(sending.map((o) => o.id))
        const said = await api<{ me: Me; rows: Row[]; rev: number; more: boolean; refused: { id: string; why: string }[] }>('POST', 'sync', { since: s.rev, ops: sending })
        // Changes made while waiting for the answer are still in the list, so start from what is there now.
        const now = live.current
        if (!now) return
        // What a person may see depends on their role, so a new role means reading the farm again from the start.
        if (said.me.role !== readAs(now)) {
          live.current = { ...now, me: said.me, as: said.me.role, base: createEmptyFarm(), rev: 0, ops: now.ops.filter((o) => !sent.has(o.id)) }
          await keep()
          again.current = true
          continue
        }
        live.current = { ...now, me: said.me, as: said.me.role, base: applyRows(now.base, said.rows), rev: said.rev, ops: now.ops.filter((o) => !sent.has(o.id)) }
        await keep()
        show({ offline: false, synced: !said.more })
        if (said.refused.length) told.current(`Not saved: ${[...new Set(said.refused.map((r) => r.why))].join(' ')}`)
        if (said.more || live.current.ops.length) again.current = true
      } while (again.current)
    } catch (e) {
      if (e instanceof Refused && e.status === 401) await forget(e.message)
      else show({ offline: true })
    } finally {
      busy.current = false
    }
  }, [forget, keep, show])

  useEffect(() => {
    let stop = false
    void (async () => {
      const s = await stored<Saved | undefined>('readonly', (b) => b.get('farm')).catch(() => undefined)
      if (stop) return
      if (s) {
        live.current = { ...s, base: { ...createEmptyFarm(), ...s.base } }
        token = s.token
        show()
        void sync()
        return
      }
      const said = await api<{ farm: string }>('GET', 'status').catch(() => null)
      if (stop) return
      const available = said?.farm === 'shared'
      setState((old) => ({ ...old, mode: available && !hasLocalFarm ? 'join' : 'local', available }))
    })()
    return () => {
      stop = true
    }
    // Only when the app opens.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const wake = () => {
      if (document.visibilityState === 'visible' && live.current) void sync()
    }
    const timer = setInterval(wake, 45_000)
    document.addEventListener('visibilitychange', wake)
    window.addEventListener('online', wake)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', wake)
      window.removeEventListener('online', wake)
    }
  }, [sync])

  const add = useCallback(
    (ops: Op[]) => {
      const s = live.current
      if (!s || !ops.length) return
      live.current = { ...s, ops: [...s.ops, ...ops] }
      show()
      void keep().then(sync)
    },
    [keep, show, sync],
  )
  /** Makes the change and returns the way back, which undoes only this change and nothing anyone else did since. */
  const change = useCallback(
    (update: (farm: FarmData) => FarmData) => {
      const s = live.current!
      const before = applyOps(s.base, s.ops),
        after = update(before)
      add(diffFarm(before, after))
      return () => add(diffFarm(after, before))
    },
    [add],
  )
  const join = useCallback(
    async (code: string, name: string) => {
      const said = await api<{ token: string; me: Me }>('POST', 'join', { code, name })
      token = said.token
      live.current = { token, me: said.me, as: said.me.role, base: createEmptyFarm(), rev: 0, ops: [] }
      await keep()
      show()
      await sync()
    },
    [keep, show, sync],
  )
  const leave = useCallback(async () => {
    await alertsOff().catch(() => undefined)
    await api('POST', 'leave').catch(() => undefined)
    await forget('')
  }, [forget])
  const go = useCallback((mode: 'local' | 'join') => setState((old) => ({ ...old, mode })), [])
  return { ...state, change, join, leave, sync, go }
}

/* ---------- morning notifications ---------- */

export const isApple = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
export const isInstalled = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
export const canAlert = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

const bytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
const service = async () => {
  const reg = await navigator.serviceWorker.getRegistration()
  if (!reg) throw new Error('Close the app, open it again, then try once more.')
  return navigator.serviceWorker.ready
}
export async function alertsOn() {
  if ((await Notification.requestPermission()) !== 'granted')
    throw new Error('This phone is blocking notifications from the app. Allow them in the phone’s settings, under Notifications.')
  const reg = await service(),
    { key } = await api<{ key: string }>('GET', 'push')
  const old = await reg.pushManager.getSubscription()
  await old?.unsubscribe()
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) })
  await api('POST', 'push', { sub: sub.toJSON() })
  await api('POST', 'push/test')
}
export async function alertsOff() {
  if (!canAlert()) return
  const reg = await navigator.serviceWorker.getRegistration()
  await (await reg?.pushManager.getSubscription())?.unsubscribe()
  await api('DELETE', 'push')
}
/** True when this phone is set to be told. Also reminds the server, in case the phone changed its address. */
export async function alertsAreOn() {
  if (!canAlert() || Notification.permission !== 'granted') return false
  const reg = await navigator.serviceWorker.getRegistration(),
    sub = await reg?.pushManager.getSubscription()
  if (sub) void api('POST', 'push', { sub: sub.toJSON() }).catch(() => undefined)
  return !!sub
}

/* ---------- report files ---------- */

const PART = 600_000
export const BIGGEST_FILE = 5_000_000
export async function sendFile(id: string, file: File) {
  if (file.size > BIGGEST_FILE) throw new Error('That file is bigger than 5 MB. Save a smaller PDF and try again.')
  const all = await new Promise<string>((yes, no) => {
    const r = new FileReader()
    r.onload = () => yes(String(r.result).split(',')[1] ?? '')
    r.onerror = () => no(new Error('The file could not be read.'))
    r.readAsDataURL(file)
  })
  const parts = Math.max(1, Math.ceil(all.length / PART))
  for (let i = 0; i < parts; i++) await api('PUT', `files/${id}/${i}`, all.slice(i * PART, (i + 1) * PART))
  return parts
}
export async function getFile(id: string, parts: number) {
  let all = ''
  for (let i = 0; i < parts; i++) all += (await api<{ data: string }>('GET', `files/${id}/${i}`)).data
  return Uint8Array.from(atob(all), (c) => c.charCodeAt(0))
}
