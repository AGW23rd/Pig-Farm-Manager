import assert from 'node:assert/strict'
import test from 'node:test'
import { addDays, daysBetween, periodOf } from '../src/dates.ts'
import { createEmptyFarm, loadFarm, readFarm } from '../src/farm-data.ts'
import type { FeedItem, HealthRecord } from '../src/farm-data.ts'
import {
  activeHolds,
  activeSows,
  cashflow,
  clearFrom,
  countsFeedTwice,
  datesToNote,
  farmReport,
  feedDaysLeft,
  herdNow,
  performance,
  receiveFeed,
  workFor,
} from '../src/rules.ts'
import { cycle, farm, pig } from './helpers.ts'

const TODAY = '2026-12-18'
const mated = (days: number, more = {}) =>
  cycle('A', { matingDate: addDays(TODAY, -days), expectedFarrowDate: addDays(TODAY, 114 - days), ...more })
const titles = (tasks: { title: string }[]) => tasks.map((t) => t.title)

test('dates cross months, leap years and weeks correctly', () => {
  assert.equal(addDays('2024-02-28', 1), '2024-02-29')
  assert.equal(daysBetween('2026-12-31', '2027-01-01'), 1)
  assert.deepEqual(periodOf('2026-12-20', 'week'), { kind: 'week', start: '2026-12-20', end: '2026-12-26' })
  assert.deepEqual(periodOf('2028-02-10', 'month'), { kind: 'month', start: '2028-02-01', end: '2028-02-29' })
})

test('each protocol step appears on its day', () => {
  const on = (days: number) => titles(workFor(farm({ pigs: [pig('A')], breeding: [mated(days)] }), TODAY).today)
  assert.deepEqual(
    [on(21), on(60), on(75), on(100), on(114)],
    [['Check for return to heat'], ['Feed reminder'], ['First vaccination'], ['Second vaccination'], ['Farrowing due']],
  )
})

test('an overdue farrowing stays in sight, then becomes a missing record', () => {
  const at = (days: number) => workFor(farm({ pigs: [pig('A')], breeding: [mated(days)] }), TODAY)
  assert.deepEqual(titles(at(117).late), ['Farrowing due'])
  assert.deepEqual([at(150).late.length, titles(at(150).unanswered)], [0, ['Farrowing due']])
})

test('ticked steps, older cycles and sows that left make no work', () => {
  const r = mated(75),
    f = farm({ pigs: [pig('A')], breeding: [r] })
  assert.equal(workFor({ ...f, doneSteps: [`${r.id}:vacc1`] }, TODAY).today.length, 0)
  assert.equal(workFor({ ...f, breeding: [r, mated(3)] }, TODAY).today.length, 0)
  assert.equal(workFor({ ...f, pigs: [pig('A', { status: 'Sold' })] }, TODAY).today.length, 0)
})

test('a sow moves from mated to pregnant, nursing and open', () => {
  const state = (r: ReturnType<typeof cycle>) => activeSows(farm({ pigs: [pig('A')], breeding: [r] }), TODAY)[0]
  assert.equal(state(mated(10)).state, 'To confirm')
  assert.equal(state(mated(40, { status: 'Confirmed pregnant' })).state, 'Pregnant')
  assert.equal(state(mated(120, { farrowingDate: addDays(TODAY, -6), status: 'Farrowed' })).state, 'Nursing')
  const open = state(mated(150, { farrowingDate: addDays(TODAY, -37), weaningDate: addDays(TODAY, -9), status: 'Weaned' }))
  assert.deepEqual([open.state, open.openDays], ['Open', 9])
})

test('medicine holds: one line per animal, latest end date, gone when the animal is gone', () => {
  const dose = (pigId: string, date: string, withdrawalDays: number, group = ''): HealthRecord => ({
    id: pigId + date,
    pigId,
    group,
    date,
    withdrawalDays,
    type: 'Treatment',
    treatment: 'M',
    dose: '',
    cost: 0,
    notes: '',
  })
  const f = farm({
    pigs: [pig('A'), pig('B', { status: 'Dead' })],
    health: [
      dose('A', '2026-12-10', 14),
      dose('A', '2026-12-15', 2),
      dose('B', '2026-12-17', 30),
      dose('', '2026-12-17', 5, 'Pen 4'),
      dose('A', '2026-11-01', 5),
    ],
  })
  assert.deepEqual(
    activeHolds(f, TODAY).map((h) => [h.name, h.until]),
    [
      ['Pen 4', '2026-12-22'],
      ['A', '2026-12-24'],
    ],
  )
  assert.equal(clearFrom(dose('A', '2026-12-10', 14)), '2026-12-25')
  assert.equal(activeHolds(f, '2026-12-24').length, 1)
  assert.equal(activeHolds(f, '2026-12-25').length, 0)
})

test('feed: a delivery averages the cost, and stock lasts as long as recent use says', () => {
  const item: FeedItem = { id: 'f', name: 'Grower', quantityKg: 100, reorderAtKg: 0, costPerKg: 5, supplier: '' }
  assert.deepEqual([receiveFeed(item, 300, 2100).quantityKg, receiveFeed(item, 300, 2100).costPerKg], [400, 6.5])
  const use = (days: number) => ({
    id: `${days}`,
    date: addDays(TODAY, -days),
    feedId: 'f',
    quantityKg: 20,
    group: '',
    cost: 0,
    notes: '',
  })
  assert.equal(feedDaysLeft(farm({ feedRecords: [4, 3, 2, 1, 0].map(use) }), item, TODAY), 5)
  assert.equal(feedDaysLeft(farm(), item, TODAY), null)
})

test('money adds up in cents and spots feed counted twice', () => {
  const t = (direction: 'Income' | 'Expense', amount: number, category = 'Other') => ({
    id: category + amount,
    date: TODAY,
    direction,
    category,
    amount,
    reference: '',
    pigId: '',
    notes: '',
  })
  const f = farm({
    transactions: [t('Income', 0.1), t('Income', 0.2), t('Expense', 0.3, 'Feed used'), t('Expense', 1, 'Feed purchase')],
  })
  assert.deepEqual([cashflow(f, periodOf(TODAY, 'month')).income, cashflow(f, periodOf(TODAY, 'month')).net], [0.3, -1])
  assert.equal(countsFeedTwice(f), true)
})

test('performance uses only litters that were counted', () => {
  const p = performance([
    cycle('A', {
      matingDate: '2026-01-01',
      farrowingDate: '2026-04-25',
      bornAlive: 12,
      stillborn: 0,
      weanedCount: 10,
      status: 'Weaned',
    }),
    cycle('A', {
      matingDate: '2026-06-01',
      farrowingDate: '2026-09-22',
      bornAlive: 8,
      stillborn: 2,
      weanedCount: 8,
      status: 'Weaned',
    }),
    cycle('A', { matingDate: '2026-05-01', status: 'Not pregnant' }),
    cycle('B', { farrowingDate: '2026-05-01', status: 'Farrowed' }),
    cycle('B', { matingDate: '2026-11-01' }),
  ])
  assert.deepEqual([p.litters, p.bornAlive, p.weaned, p.matingsWithResult, p.daysBetweenLitters], [3, 10, 9, 3, 150])
  assert.ok(
    Math.abs(p.stillbornShare! - 2 / 22) < 1e-9 &&
      Math.abs(p.lostBeforeWeaning! - 0.1) < 1e-9 &&
      Math.abs(p.farrowingRate! - 2 / 3) < 1e-9,
  )
  // One stillbirth noted among many litters says nothing about the rest.
  assert.equal(
    performance([
      cycle('A', { farrowingDate: '2026-01-01', bornAlive: 9, stillborn: 1 }),
      ...[1, 2, 3].map((n) => cycle('A', { farrowingDate: `2026-0${n + 1}-01`, bornAlive: 9 })),
    ]).stillbornShare,
    null,
  )
})

test('the herd is the latest head count, or tagged animals when nobody has counted', () => {
  const f = farm({ pigs: [pig('A'), pig('B', { status: 'Sold' })] }),
    counts = { Sow: 41, Boar: 3, Piglet: 66, Weaner: 81, Grower: 183, Porker: 39 }
  assert.equal(herdNow(f, '2026-12-31').total, 1)
  assert.deepEqual([herdNow({ ...f, headCounts: [{ id: '1', date: '2026-12-01', counts, notes: '' }] }, '2026-12-31').total], [413])
})

test('reports and the calendar cover the right dates', () => {
  const f = farm({ pigs: [pig('A'), pig('B', { status: 'Dead', statusDate: '2026-12-02' })], breeding: [mated(75, { id: 'r' })] })
  assert.equal(farmReport(f, periodOf(TODAY, 'month')).died.length, 1)
  assert.deepEqual(
    datesToNote(f, '2027-01-01', TODAY).map((t) => [t.date, t.title]),
    [
      ['2027-01-12', 'Second vaccination'],
      ['2027-01-26', 'Farrowing due'],
    ],
  )
})

test('a version 1 farm still opens, and keeps the date of a death', () => {
  const old = {
    farmName: 'Old',
    currency: 'SZL',
    pigs: [pig('A', { status: 'Dead', statusNote: '2026-09-03' })],
    breeding: [],
    health: [],
    weights: [],
    feedItems: [],
    feedRecords: [],
    transactions: [],
  }
  const f = readFarm(JSON.parse(JSON.stringify(old)))
  assert.deepEqual([f.farmName, f.pigs[0].statusDate, f.headCounts, f.protocol.gestationDays], ['Old', '2026-09-03', [], 114])
})

test('damaged data is refused, and set aside instead of being overwritten', () => {
  assert.throws(() => readFarm({ hello: 1 }), /not a farm backup/)
  assert.throws(() => readFarm({ ...createEmptyFarm(), health: 'x' }), /"health"/)
  const saved = new Map([['ams-agripro.pig-farm.v1', '{broken']])
  const { problem } = loadFarm({ getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => void saved.set(k, v) })
  assert.ok(problem)
  assert.equal(saved.get('ams-agripro.pig-farm.v1.unreadable'), '{broken')
})
