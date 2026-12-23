// Turns changes to the farm into small steps that several phones can share. No network and no screens here.
import { RECORD_LISTS } from './farm-data.ts'
import type { FarmData, FeedItem, RecordList } from './farm-data.ts'
import { newId } from './farm-data.ts'

const SETTINGS = ['farmName', 'currency', 'protocol', 'notifyHour'] as const
type Setting = (typeof SETTINGS)[number]
export const KINDS = [...RECORD_LISTS, 'doneSteps', 'settings'] as const
export type Kind = (typeof KINDS)[number]

/**
 * One saved change. `value` is the whole record, or null when it was deleted. Feed in store travels as `qty`,
 * an amount to add or take away, so two people feeding pigs at the same time are both counted.
 */
export type Op = { id: string; kind: Kind; rid: string; value: unknown; gone?: boolean; qty?: number }
/** A record as the shared farm holds it now. */
export type Row = { kind: Kind; rid: string; json: string | null; qty: number; gone: number; rev: number; by: string; at: string }

type Rec = { id: string }
const round = (n: number) => Math.round(n * 1000) / 1000

export function diffFarm(before: FarmData, after: FarmData): Op[] {
  const ops: Op[] = []
  const add = (kind: Kind, rid: string, value: unknown, more: Partial<Op> = {}) => ops.push({ id: newId(), kind, rid, value, ...more })
  for (const kind of RECORD_LISTS) {
    if (before[kind] === after[kind]) continue
    const old = new Map((before[kind] as Rec[]).map((r) => [r.id, r])),
      now = new Set<string>()
    for (const r of after[kind] as Rec[]) {
      now.add(r.id)
      const was = old.get(r.id)
      if (was === r) continue
      if (kind === 'feedItems') {
        const { quantityKg: a, ...value } = r as FeedItem,
          { quantityKg: b = 0, ...past } = (was ?? {}) as Partial<FeedItem>
        const qty = round(a - b),
          same = JSON.stringify(value) === JSON.stringify(past)
        if (!same || qty) add(kind, r.id, same ? null : value, { qty })
      } else if (JSON.stringify(was) !== JSON.stringify(r)) add(kind, r.id, r)
    }
    for (const id of old.keys()) if (!now.has(id)) add(kind, id, null, { gone: true })
  }
  const was = new Set(before.doneSteps),
    is = new Set(after.doneSteps)
  for (const id of is) if (!was.has(id)) add('doneSteps', id, true)
  for (const id of was) if (!is.has(id)) add('doneSteps', id, null, { gone: true })
  for (const key of SETTINGS)
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) add('settings', key, after[key])
  return ops
}

type Step = { kind: Kind; rid: string; value: unknown; gone: boolean; qty: number; setQty: boolean }

function apply(farm: FarmData, steps: Step[]): FarmData {
  if (!steps.length) return farm
  const next = { ...farm }
  const byKind = group(steps)
  for (const [kind, list] of byKind) {
    if (kind === 'settings') {
      for (const s of list) if (SETTINGS.includes(s.rid as Setting) && s.value !== null) Object.assign(next, { [s.rid]: s.value })
    } else if (kind === 'doneSteps') {
      const done = new Set(farm.doneSteps)
      for (const s of list) if (s.gone) done.delete(s.rid)
        else done.add(s.rid)
      next.doneSteps = [...done]
    } else {
      const records = new Map((farm[kind as RecordList] as Rec[]).map((r) => [r.id, r]))
      for (const s of list) {
        const old = records.get(s.rid)
        if (s.gone || (!old && s.value === null)) records.delete(s.rid)
        else if (kind === 'feedItems') {
          const feed = { ...old, ...(s.value as object | null) } as FeedItem
          records.set(s.rid, { ...feed, quantityKg: round(s.setQty ? s.qty : ((old as FeedItem | undefined)?.quantityKg ?? 0) + s.qty) } as Rec)
        } else records.set(s.rid, s.value as Rec)
      }
      Object.assign(next, { [kind]: [...records.values()] })
    }
  }
  return next
}
function group(steps: Step[]) {
  const m = new Map<Kind, Step[]>()
  for (const s of steps) {
    const list = m.get(s.kind)
    if (list) list.push(s)
    else m.set(s.kind, [s])
  }
  return m
}

/** Changes waiting to be sent, shown on top of what the shared farm last said. */
export const applyOps = (farm: FarmData, ops: Op[]) =>
  apply(farm, ops.map((o) => ({ kind: o.kind, rid: o.rid, value: o.value, gone: !!o.gone, qty: o.qty ?? 0, setQty: false })))

export const applyRows = (farm: FarmData, rows: Row[]) =>
  apply(
    farm,
    rows.map((r) => {
      let value: unknown = r.json === null ? null : JSON.parse(r.json)
      if (value && typeof value === 'object' && !Array.isArray(value) && r.kind !== 'settings') value = { ...value, by: r.by, at: r.at }
      return { kind: r.kind, rid: r.rid, value, gone: !!r.gone, qty: r.qty, setQty: true }
    }),
  )

/** Adds what a backup holds to the farm, and removes nothing. */
export const bringIn = (farm: FarmData, from: FarmData) => applyOps(farm, diffFarm(farm, from).filter((o) => !o.gone))

/** Animals already on the farm under the same tag but from another import. Adding them would show each one twice. */
export function alreadyHere(farm: FarmData, from: FarmData) {
  const ids = new Set(farm.pigs.map((p) => p.id)),
    tags = new Set(farm.pigs.map((p) => `${p.stage}:${p.tag}`))
  return from.pigs.filter((p) => !ids.has(p.id) && tags.has(`${p.stage}:${p.tag}`)).length
}
