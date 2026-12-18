// What the farm's records mean. No screens here, so every rule can be tested.

import { addDays, addMonths, daysBetween, inPeriod, periodOf } from './dates.ts'
import type { Period } from './dates.ts'
import { PIG_STAGES } from './farm-data.ts'
import type { BreedingRecord, FarmData, FeedItem, HeadCount, HealthRecord, Pig, PigStage } from './farm-data.ts'

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)
const mean = (values: number[]) => (values.length ? sum(values) / values.length : null)

/* ---------- sows ---------- */

export type SowState = 'Nursing' | 'Pregnant' | 'To confirm' | 'Open'

/** The date a cycle began, used to put a sow's cycles in order. */
export const cycleStart = (r: BreedingRecord) => r.matingDate || r.heatDate || r.farrowingDate

export function cyclesOf(farm: FarmData, sowId: string): BreedingRecord[] {
  return farm.breeding.filter((r) => r.sowId === sowId).sort((a, b) => cycleStart(b).localeCompare(cycleStart(a)))
}

export const isWaiting = (r: BreedingRecord) =>
  ['Planned', 'Confirmed pregnant', 'Review'].includes(r.status) && !!r.matingDate && !r.farrowingDate
export const isNursing = (r: BreedingRecord) =>
  !!r.farrowingDate && !r.weaningDate && !['Weaned', 'Miscarried', 'Not pregnant'].includes(r.status)

export function sowState(latest: BreedingRecord | undefined): SowState {
  if (!latest) return 'Open'
  if (isNursing(latest)) return 'Nursing'
  if (isWaiting(latest)) return latest.status === 'Confirmed pregnant' ? 'Pregnant' : 'To confirm'
  return 'Open'
}

export type SowLine = { sow: Pig; state: SowState; latest?: BreedingRecord; cycles: BreedingRecord[]; openDays: number | null }

export function activeSows(farm: FarmData, today: string): SowLine[] {
  return farm.pigs
    .filter((p) => p.stage === 'Sow' && p.status === 'Active')
    .map((sow) => {
      const cycles = cyclesOf(farm, sow.id),
        latest = cycles[0],
        state = sowState(latest)
      const since = latest && (latest.weaningDate || latest.matingDate || latest.heatDate)
      return {
        sow,
        cycles,
        latest,
        state,
        openDays: state === 'Open' && since && since <= today ? daysBetween(since, today) : null,
      }
    })
    .sort((a, b) => a.sow.tag.localeCompare(b.sow.tag, undefined, { numeric: true }))
}

/* ---------- work to do ---------- */

export type Task = {
  id: string
  date: string
  kind: 'step' | 'farrow' | 'wean' | 'heat'
  title: string
  sow: Pig
  record: BreedingRecord
}

/** Everything the breeding records say will happen, in date order, with nothing filtered by date. */
export function plannedWork(farm: FarmData, today: string): Task[] {
  const { steps, gestationDays, weaningDays, heatAfterWeaningDays } = farm.protocol
  const done = new Set(farm.doneSteps),
    tasks: Task[] = []
  for (const { sow, latest: record } of activeSows(farm, today)) {
    if (!record) continue
    const add = (kind: Task['kind'], date: string, title: string, key: string = kind) => {
      if (date && !done.has(`${record.id}:${key}`)) tasks.push({ id: `${record.id}:${key}`, kind, date, title, sow, record })
    }
    if (isWaiting(record)) {
      for (const step of steps) if (step.day > 0) add('step', addDays(record.matingDate, step.day), step.label, step.id)
      const due = record.expectedFarrowDate || addDays(record.matingDate, gestationDays)
      add('farrow', due, 'Farrowing due')
      add('wean', addDays(due, weaningDays), 'Weaning, if she farrows on time')
    } else if (isNursing(record)) {
      add('wean', addDays(record.farrowingDate, weaningDays), 'Wean the litter')
    } else if (record.weaningDate) {
      add('heat', addDays(record.weaningDate, heatAfterWeaningDays), 'Watch for heat')
    }
  }
  return tasks.sort((a, b) => a.date.localeCompare(b.date) || a.sow.tag.localeCompare(b.sow.tag, undefined, { numeric: true }))
}

const GRACE = { step: 14, heat: 21, farrow: 21, wean: 21 }

export type WorkList = { late: Task[]; today: Task[]; soon: Task[]; unanswered: Task[] }

/**
 * Sorts the work for a given day. A farrowing or weaning with no result after three weeks is a
 * missing record, not a job for today, so it moves to `unanswered`. Old steps are dropped.
 */
export function workFor(farm: FarmData, today: string, horizon = 14): WorkList {
  const list: WorkList = { late: [], today: [], soon: [], unanswered: [] }
  for (const task of plannedWork(farm, today)) {
    if (task.kind === 'wean' && isWaiting(task.record)) continue // a forecast, for the calendar only
    const late = daysBetween(task.date, today)
    if (late === 0) list.today.push(task)
    else if (late < 0) {
      if (-late <= horizon) list.soon.push(task)
    } else if (late <= GRACE[task.kind]) list.late.push(task)
    else if (task.kind === 'farrow' || task.kind === 'wean') list.unanswered.push(task)
  }
  return list
}

/* ---------- medicine withdrawal ---------- */

/** First day the animal may be sold or slaughtered. */
export const clearFrom = (h: HealthRecord) => addDays(h.date, h.withdrawalDays + 1)

export type Hold = { key: string; name: string; pigId: string; until: string; treatment: string }

/** Animals and groups that must not be sold yet. Each appears once, with its latest end date. */
export function activeHolds(farm: FarmData, today: string): Hold[] {
  const pigs = new Map(farm.pigs.map((p) => [p.id, p])),
    holds = new Map<string, Hold>()
  for (const h of farm.health) {
    if (!(h.withdrawalDays > 0)) continue
    const pig = pigs.get(h.pigId),
      until = addDays(h.date, h.withdrawalDays)
    if (until < today || (pig && pig.status !== 'Active')) continue
    const key = h.pigId || `group:${(h.group ?? '').trim().toLowerCase()}`,
      old = holds.get(key)
    if (!old || old.until < until)
      holds.set(key, { key, pigId: h.pigId, name: pig?.tag ?? (h.group || 'Unnamed group'), until, treatment: h.treatment })
  }
  return [...holds.values()].sort((a, b) => a.until.localeCompare(b.until))
}

/* ---------- herd ---------- */

export const countTotal = (c: HeadCount) => sum(PIG_STAGES.map((s) => c.counts[s] ?? 0))
export const headCountsNewestFirst = (farm: FarmData) => [...farm.headCounts].sort((a, b) => b.date.localeCompare(a.date))

/** The herd as best known: the latest head count if there is one, otherwise tagged animals. */
export function herdNow(farm: FarmData): { counts: Record<PigStage, number>; total: number; countedOn?: string } {
  const latest = headCountsNewestFirst(farm)[0]
  if (latest) return { counts: latest.counts, total: countTotal(latest), countedOn: latest.date }
  const active = farm.pigs.filter((p) => p.status === 'Active')
  const counts = Object.fromEntries(PIG_STAGES.map((s) => [s, active.filter((p) => p.stage === s).length])) as Record<
    PigStage,
    number
  >
  return { counts, total: active.length }
}

/* ---------- feed ---------- */

/** Adds a delivery. Cost per kg becomes the average of old stock and new. */
export function receiveFeed(item: FeedItem, kg: number, totalCost: number): FeedItem {
  const quantityKg = item.quantityKg + kg
  return {
    ...item,
    quantityKg,
    costPerKg: quantityKg > 0 ? (item.quantityKg * item.costPerKg + totalCost) / quantityKg : item.costPerKg,
  }
}

/** Days of feed left at the pace of the last two weeks; null when there is too little to go on. */
export function feedDaysLeft(farm: FarmData, item: FeedItem, today: string): number | null {
  const from = addDays(today, -13)
  const used = farm.feedRecords.filter((r) => r.feedId === item.id && r.date >= from && r.date <= today)
  if (!used.length) return null
  const first = used.reduce((d, r) => (r.date < d ? r.date : d), today)
  const days = daysBetween(first, today) + 1
  return days < 3 ? null : Math.floor(item.quantityKg / (sum(used.map((r) => r.quantityKg)) / days))
}

export const lowFeed = (farm: FarmData, today: string) =>
  farm.feedItems.filter((i) => i.quantityKg <= i.reorderAtKg || (feedDaysLeft(farm, i, today) ?? 99) <= 5)

/* ---------- money ---------- */

/** Version 1 logged feed as an expense again when it was fed out, on top of buying it. */
export const FEED_USED = 'Feed used'
export const countsFeedTwice = (farm: FarmData) =>
  farm.transactions.some((t) => t.category === FEED_USED) && farm.transactions.some((t) => t.category === 'Feed purchase')

export function cashflow(farm: FarmData, p: { start: string; end: string }) {
  const rows = farm.transactions.filter((t) => inPeriod(t.date, p))
  const total = (d: 'Income' | 'Expense') =>
    Math.round(sum(rows.filter((t) => t.direction === d).map((t) => t.amount)) * 100) / 100
  const income = total('Income'),
    expenses = total('Expense')
  return { rows, income, expenses, net: Math.round((income - expenses) * 100) / 100 }
}

export function moneyByMonth(farm: FarmData, today: string, months = 6) {
  return Array.from({ length: months }, (_, i) => {
    const p = periodOf(addMonths(today, i - months + 1), 'month')
    const { income, expenses } = cashflow(farm, p)
    return { month: p.start, income, expenses }
  })
}

/* ---------- performance ---------- */

export type Performance = {
  litters: number
  bornAlive: number | null
  stillbornShare: number | null
  weaned: number | null
  lostBeforeWeaning: number | null
  farrowingRate: number | null
  matingsWithResult: number
  daysBetweenLitters: number | null
}

/** Averages over breeding records. Each figure uses only records that hold the numbers it needs. */
export function performance(records: BreedingRecord[]): Performance {
  const litters = records.filter((r) => r.farrowingDate),
    counted = litters.filter((r) => r.bornAlive !== null)
  const withStill = counted.filter((r) => r.stillborn !== null)
  const both = counted.filter((r) => r.weanedCount !== null && r.bornAlive! > 0)
  const total = sum(withStill.map((r) => r.bornAlive! + r.stillborn!))
  const failed = records.filter((r) => r.matingDate && (r.status === 'Not pregnant' || r.status === 'Miscarried')).length
  const succeeded = litters.filter((r) => r.matingDate).length
  const gaps: number[] = []
  for (const sowId of new Set(litters.map((r) => r.sowId))) {
    const dates = litters
      .filter((r) => r.sowId === sowId)
      .map((r) => r.farrowingDate)
      .sort()
    for (let i = 1; i < dates.length; i++) gaps.push(daysBetween(dates[i - 1], dates[i]))
  }
  return {
    litters: litters.length,
    bornAlive: mean(counted.map((r) => r.bornAlive!)),
    // Cards often mention stillbirths only when there were some, so a few entries would overstate the share.
    stillbornShare: total && withStill.length >= counted.length / 2 ? sum(withStill.map((r) => r.stillborn!)) / total : null,
    weaned: mean(litters.filter((r) => r.weanedCount !== null).map((r) => r.weanedCount!)),
    // Fostering can make one litter wean more than it bore, so this is worked out over all litters together.
    lostBeforeWeaning: both.length
      ? Math.max(0, 1 - sum(both.map((r) => r.weanedCount!)) / sum(both.map((r) => r.bornAlive!)))
      : null,
    farrowingRate: succeeded + failed ? succeeded / (succeeded + failed) : null,
    matingsWithResult: succeeded + failed,
    daysBetweenLitters: mean(gaps),
  }
}

/* ---------- reports ---------- */

export function farmReport(farm: FarmData, p: Period) {
  const farrowed = farm.breeding.filter((r) => inPeriod(r.farrowingDate, p)),
    weaned = farm.breeding.filter((r) => inPeriod(r.weaningDate, p))
  const left = (status: Pig['status']) => farm.pigs.filter((x) => x.status === status && inPeriod(x.statusDate, p))
  return {
    matings: farm.breeding.filter((r) => inPeriod(r.matingDate, p)),
    farrowed,
    weaned,
    bornAlive: sum(farrowed.map((r) => r.bornAlive ?? 0)),
    stillborn: sum(farrowed.map((r) => r.stillborn ?? 0)),
    weanedPiglets: sum(weaned.map((r) => r.weanedCount ?? 0)),
    weanedUncounted: weaned.filter((r) => r.weanedCount === null).length,
    sold: left('Sold'),
    died: left('Dead'),
    culled: left('Culled'),
    health: farm.health.filter((h) => inPeriod(h.date, p)),
    feedKg: Math.round(sum(farm.feedRecords.filter((r) => inPeriod(r.date, p)).map((r) => r.quantityKg)) * 10) / 10,
    feedCost: Math.round(sum(farm.feedRecords.filter((r) => inPeriod(r.date, p)).map((r) => r.cost)) * 100) / 100,
    money: cashflow(farm, p),
    headCounts: headCountsNewestFirst(farm)
      .filter((c) => c.date <= p.end)
      .slice(0, 6)
      .reverse(),
  }
}

/** The month's calendar of steps, farrowings and weanings, for the wall or the monthly report. */
export const datesToNote = (farm: FarmData, month: string, today: string) =>
  plannedWork(farm, today).filter((t) => inPeriod(t.date, periodOf(month, 'month')))
