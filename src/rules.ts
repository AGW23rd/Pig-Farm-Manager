// What the farm's records mean. No screens here, so every rule can be tested.

import { addDays, addMonths, daysBetween, inPeriod, periodOf } from './dates.ts'
import type { Period } from './dates.ts'
import { PIG_STAGES } from './farm-data.ts'
import type { BreedingRecord, FarmData, FeedItem, HeadCount, HealthRecord, Pig, PigStage, Reminder, Site, Stamped } from './farm-data.ts'

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)
const mean = (values: number[]) => (values.length ? sum(values) / values.length : null)

/* ---------- places ---------- */

export const breedingSite = (farm: FarmData): Site | undefined => farm.sites.find((s) => s.use === 'Breeding') ?? farm.sites[0]
export const siteName = (farm: FarmData, id: string | undefined) => farm.sites.find((s) => s.id === id)?.name ?? ''
/** Where an animal is. Sow cards do not say, so an unmarked animal is at the breeding site. */
export const siteOf = (farm: FarmData, pig: Pig | undefined) => pig?.siteId || breedingSite(farm)?.id || ''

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
  kind: 'step' | 'farrow' | 'wean' | 'heat' | 'note'
  title: string
  /** The sow's tag, or who a reminder is for. */
  name: string
  siteId: string
  staffId: string
  sow?: Pig
  record?: BreedingRecord
}
export type SowTask = Task & { sow: Pig; record: BreedingRecord }

const KEEP_LATE = 14
const nextDate = (r: Reminder, date: string) =>
  r.repeat === 'Every day' ? addDays(date, 1) : r.repeat === 'Every week' ? addDays(date, 7) : sameDayNextMonth(r.date, date)
/** The 31st becomes the last day of a shorter month, then goes back to the 31st. */
function sameDayNextMonth(first: string, date: string) {
  const month = addMonths(date, 1),
    last = periodOf(month, 'month').end,
    wanted = `${month.slice(0, 8)}${first.slice(8)}`
  return wanted > last ? last : wanted
}

/** Dates a reminder falls on up to `until`. Of the missed ones, only the latest still counts. */
export function reminderDates(r: Reminder, today: string, until: string): string[] {
  if (r.repeat === 'Never') return r.date <= until ? [r.date] : []
  let date = r.date
  const dates: string[] = []
  if (r.repeat !== 'Every month' && date < today) {
    const every = r.repeat === 'Every day' ? 1 : 7
    date = addDays(date, Math.floor(daysBetween(date, today) / every) * every)
  }
  for (; date <= until; date = nextDate(r, date)) {
    if (date <= today) dates.length = 0
    dates.push(date)
  }
  return dates
}

/** Everything the breeding records say will happen, in date order, with nothing filtered by date. */
export function plannedWork(farm: FarmData, today: string, until = addDays(today, 100)): Task[] {
  const { steps, gestationDays, weaningDays, heatAfterWeaningDays } = farm.protocol
  const done = new Set(farm.doneSteps),
    tasks: Task[] = []
  for (const { sow, latest: record } of activeSows(farm, today)) {
    if (!record) continue
    const add = (kind: Task['kind'], date: string, title: string, key: string = kind) => {
      if (date && !done.has(`${record.id}:${key}`)) 
        tasks.push({ id: `${record.id}:${key}`, kind, date, title, name: sow.tag, siteId: siteOf(farm, sow), staffId: '', sow, record })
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
  for (const r of farm.reminders) {
    if (!r.date) continue
    const name = farm.staff.find((s) => s.id === r.staffId)?.name ?? (siteName(farm, r.siteId) || 'Farm')
    for (const date of reminderDates(r, today, until)) {
      const id = `note:${r.id}:${date}`
      if (!done.has(id)) tasks.push({ id, kind: 'note', date, title: r.title, name, siteId: r.siteId, staffId: r.staffId })
    }
  }
  return tasks.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name, undefined, { numeric: true }))
}

/** Ticks a job off, and writes down that it was done, so it counts in the log and the reports. */
export function markDone(farm: FarmData, t: Task, today: string, staffId = ''): FarmData {
  const done = { ...farm, doneSteps: [...farm.doneSteps, t.id] },
    id = `done-${t.id}`
  if (t.sow && /:vacc/.test(t.id)) {
    const shot: HealthRecord = { id, pigId: t.sow.id, date: today, type: 'Vaccination', treatment: t.title, dose: '', withdrawalDays: 0, cost: 0, notes: '' }
    return { ...done, health: [shot, ...farm.health] }
  }
  const entry: FarmData['logs'][number] = {
    id,
    date: today,
    siteId: t.siteId,
    category: t.sow ? 'Breeding' : 'Other',
    text: `${t.sow ? `${t.sow.stage} ${t.name}: ` : ''}${t.title}, done`,
    staffIds: staffId || t.staffId ? [staffId || t.staffId] : [],
  }
  return { ...done, logs: [entry, ...farm.logs] }
}

const GRACE = { step: 14, heat: 21, farrow: 21, wean: 21, note: KEEP_LATE }

export type WorkList = { late: Task[]; today: Task[]; soon: Task[]; unanswered: SowTask[] }

/**
 * Sorts the work for a given day. A farrowing or weaning with no result after three weeks is a
 * missing record, not a job for today, so it moves to `unanswered`. Old steps are dropped.
 */
export function workFor(farm: FarmData, today: string, horizon = 14): WorkList {
  const list: WorkList = { late: [], today: [], soon: [], unanswered: [] }
  for (const task of plannedWork(farm, today)) {
    if (task.kind === 'wean' && task.record && isWaiting(task.record)) continue // a forecast, for the calendar only
    const late = daysBetween(task.date, today)
    if (late === 0) list.today.push(task)
    else if (late < 0) {
      if (-late <= horizon) list.soon.push(task)
    } else if (late <= GRACE[task.kind]) list.late.push(task)
    else if (task.kind === 'farrow' || task.kind === 'wean') list.unanswered.push(task as SowTask)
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
/** Pigs that changed since a count, worked out from births, weanings, moves, sales and deaths. */
function changesSince(farm: FarmData, date: string, today: string, siteId: string | null) {
  const change = Object.fromEntries(PIG_STAGES.map((s) => [s, 0])) as Record<PigStage, number>
  const after = (d: string | undefined) => !!d && d > date && d <= today,
    here = (id: string) => siteId === null || id === siteId,
    pigs = new Map(farm.pigs.map((p) => [p.id, p]))
  for (const r of farm.breeding) {
    if (!here(siteOf(farm, pigs.get(r.sowId)))) continue
    if (after(r.farrowingDate)) change.Piglet += r.bornAlive ?? 0
    if (after(r.weaningDate)) {
      change.Piglet -= r.weanedCount ?? 0
      change.Weaner += r.weanedCount ?? 0
    }
  }
  for (const m of farm.moves) {
    if (!after(m.date)) continue
    if (here(m.siteId)) change[m.stage] -= m.count
    if (m.kind === 'Transfer' && here(m.toSiteId)) change[m.stage] += m.count
    if (m.kind === 'Moved up' && m.toStage && here(m.siteId)) change[m.toStage] += m.count
  }
  for (const p of farm.pigs) if (p.status !== 'Active' && after(p.statusDate) && here(siteOf(farm, p))) change[p.stage] -= 1
  return change
}

export type SiteHerd = { site?: Site; counts: Record<PigStage, number>; total: number; countedOn: string; changed: boolean }

/** The best estimate for each place: its last head count, moved on by everything recorded since. */
export function herdBySite(farm: FarmData, today: string): SiteHerd[] {
  const all = headCountsNewestFirst(farm).filter((c) => c.date <= today)
  const estimate = (count: HeadCount, site?: Site): SiteHerd => {
    const change = changesSince(farm, count.date, today, site ? site.id : null)
    const counts = Object.fromEntries(PIG_STAGES.map((s) => [s, Math.max(0, (count.counts[s] ?? 0) + change[s])])) as Record<
      PigStage,
      number
    >
    return { site, counts, total: sum(Object.values(counts)), countedOn: count.date, changed: PIG_STAGES.some((s) => change[s] !== 0) }
  }
  const perSite = farm.sites.flatMap((site) => {
    const count = all.find((c) => c.siteId === site.id)
    return count ? [estimate(count, site)] : []
  })
  const whole = all.find((c) => !c.siteId)
  // A count of the whole farm is used until each place has been counted on its own.
  if (whole && perSite.length < farm.sites.length) return [estimate(whole)]
  return perSite.length ? perSite : whole ? [estimate(whole)] : []
}

export function herdNow(farm: FarmData, today: string): { counts: Record<PigStage, number>; total: number; countedOn?: string } {
  const herds = herdBySite(farm, today)
  if (herds.length)
    return {
      counts: Object.fromEntries(PIG_STAGES.map((s) => [s, sum(herds.map((h) => h.counts[s]))])) as Record<PigStage, number>,
      total: sum(herds.map((h) => h.total)),
      countedOn: herds.map((h) => h.countedOn).sort()[0],
    }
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

/** Lines a person should look at, never a verdict: the reasons are always shown beside the mark. */
export type SowScore = SowLine & {
  stats: Performance
  /** Piglets a year at her own pace: weaned where the farm counts them, otherwise born alive. */
  perYear: number | null
  mark: 'Too early' | 'Look at her' | 'Strong' | 'Steady'
  reasons: string[]
}
export const LOOK_AT = { failedInRow: 2, openDays: 30, fewerThanHerd: 2, lossShare: 0.2 }

/** Sow cards often leave out how many were weaned. Sows are only compared on a number most litters have. */
export function yearBasis(farm: FarmData): 'weaned' | 'born alive' {
  const litters = farm.breeding.filter((r) => r.farrowingDate && !isNursing(r))
  return litters.filter((r) => r.weanedCount !== null).length > litters.length / 2 ? 'weaned' : 'born alive'
}

export function sowScores(farm: FarmData, today: string): SowScore[] {
  const lines = activeSows(farm, today),
    herd = performance(farm.breeding),
    basis = yearBasis(farm)
  const scored = lines.map((line): SowScore => {
    const stats = performance(line.cycles),
      reasons: string[] = []
    const tried = line.cycles.filter((r) => r.matingDate && !isWaiting(r)),
      won = tried.findIndex((r) => !!r.farrowingDate),
      failed = tried.slice(0, won < 0 ? undefined : won).filter((r) => r.status === 'Not pregnant' || r.status === 'Miscarried').length
    if (failed >= LOOK_AT.failedInRow) reasons.push(`${failed} matings in a row without a litter`)
    if ((line.openDays ?? 0) > LOOK_AT.openDays) reasons.push(`open for ${line.openDays} days`)
    if (stats.litters >= 2 && stats.bornAlive !== null && herd.bornAlive !== null && herd.bornAlive - stats.bornAlive >= LOOK_AT.fewerThanHerd)
      reasons.push(`${(herd.bornAlive - stats.bornAlive).toFixed(1)} fewer born alive per litter than the herd`)
    if (stats.litters >= 2 && (stats.lostBeforeWeaning ?? 0) > LOOK_AT.lossShare)
      reasons.push(`${Math.round(stats.lostBeforeWeaning! * 100)}% of piglets lost before weaning`)
    const piglets = basis === 'weaned' ? stats.weaned : stats.bornAlive,
      perYear = piglets !== null && stats.daysBetweenLitters ? (piglets * 365) / stats.daysBetweenLitters : null
    return { ...line, stats, perYear, reasons, mark: reasons.length ? 'Look at her' : perYear === null ? 'Too early' : 'Steady' }
  })
  const average = mean(scored.flatMap((s) => (s.perYear === null ? [] : [s.perYear])))
  for (const s of scored) if (s.mark === 'Steady' && average !== null && s.perYear! > average) s.mark = 'Strong'
  return scored
}

/* ---------- the farm's diary ---------- */

export type DiaryLine = { key: string; id: string; date: string; siteId: string; what: string; text: string; who: string; by: string; from: string }

const count = (n: number | null, word: string) => (n === null ? '' : `${n} ${word}`)

/** Everything that happened, whichever form it was entered through, newest first. */
export function diary(farm: FarmData, p: { start: string; end: string }): DiaryLine[] {
  const lines: DiaryLine[] = [],
    pigs = new Map(farm.pigs.map((x) => [x.id, x])),
    names = new Map(farm.staff.map((s) => [s.id, s.name])),
    feeds = new Map(farm.feedItems.map((f) => [f.id, f]))
  const add = (from: string, r: { id: string } & Stamped, date: string, siteId: string, what: string, text: string, who = '') => {
    if (inPeriod(date, p)) lines.push({ key: `${from}:${r.id}:${what}`, id: r.id, date, siteId, what, text, who, by: r.by ?? '', from })
  }
  for (const l of farm.logs) add('log', l, l.date, l.siteId, l.category, l.text, l.staffIds.flatMap((id) => names.get(id) ?? []).join(', '))
  for (const r of farm.breeding) {
    const sow = pigs.get(r.sowId),
      tag = `Sow ${sow?.tag ?? '(removed)'}`,
      at = siteOf(farm, sow)
    add('cycle', r, r.matingDate, at, 'Mating', `${tag} mated${r.boarId ? ` with ${r.boarId}` : ''}`)
    const litter = [count(r.bornAlive, 'born alive'), r.stillborn ? `${r.stillborn} stillborn` : ''].filter(Boolean).join(', ')
    add('cycle', r, r.farrowingDate, at, 'Farrowing', `${tag} farrowed${litter ? `: ${litter}` : ''}`)
    add('cycle', r, r.weaningDate, at, 'Weaning', `${tag}: litter weaned${r.weanedCount === null ? '' : `, ${r.weanedCount} piglets`}`)
  }
  for (const h of farm.health) {
    const pig = pigs.get(h.pigId)
    add('health', h, h.date, pig ? siteOf(farm, pig) : '', h.type, `${pig?.tag ?? (h.group || 'Unnamed group')}: ${[h.treatment, h.dose].filter(Boolean).join(', ')}`)
  }
  for (const m of farm.moves) add('move', m, m.date, m.siteId, m.kind === 'Transfer' ? 'Moved' : m.kind, moveText(farm, m))
  for (const x of farm.pigs)
    if (x.status !== 'Active')
      add('sow', x, x.statusDate ?? '', siteOf(farm, x), x.status === 'Dead' ? 'Died' : x.status, `${x.stage} ${x.tag}${x.statusNote ? `: ${x.statusNote}` : ''}`)
  for (const f of farm.feedRecords) {
    const feed = feeds.get(f.feedId)
    add('feed', f, f.date, feed?.siteId ?? '', 'Feed given', `${f.quantityKg} kg of ${feed?.name ?? 'feed'}${f.group ? ` to ${f.group.toLowerCase()}` : ''}`)
  }
  for (const c of farm.headCounts) add('count', c, c.date, c.siteId ?? '', 'Head count', `${countTotal(c)} pigs counted`)
  return lines.sort((a, b) => b.date.localeCompare(a.date))
}

export function moveText(farm: FarmData, m: FarmData['moves'][number]) {
  const pigs = `${m.count} ${m.stage.toLowerCase()}${m.count === 1 ? '' : 's'}`,
    weight = m.weightKg ? `, about ${m.weightKg} kg each` : ''
  const what =
    m.kind === 'Transfer'
      ? `${pigs} to ${siteName(farm, m.toSiteId) || 'the other farm'}`
      : m.kind === 'Moved up'
        ? `${pigs} moved up to ${(m.toStage ?? m.stage).toLowerCase()}s`
        : `${pigs} ${m.kind.toLowerCase()}`
  return `${what}${weight}${m.notes ? `. ${m.notes}` : ''}`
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
    moves: farm.moves.filter((m) => inPeriod(m.date, p)),
    soldCount: left('Sold').length + sum(farm.moves.filter((m) => m.kind === 'Sold' && inPeriod(m.date, p)).map((m) => m.count)),
    diedCount: left('Dead').length + sum(farm.moves.filter((m) => m.kind === 'Died' && inPeriod(m.date, p)).map((m) => m.count)),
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
export function datesToNote(farm: FarmData, month: string, today: string) {
  const p = periodOf(month, 'month'),
    daily = new Set(farm.reminders.filter((r) => r.repeat === 'Every day').map((r) => r.id))
  // Something done every day is routine, not a date to note.
  return plannedWork(farm, today, p.end).filter((t) => inPeriod(t.date, p) && !(t.kind === 'note' && daily.has(t.id.split(':')[1])))
}
