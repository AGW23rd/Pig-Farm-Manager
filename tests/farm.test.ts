import assert from 'node:assert/strict'
import { test } from 'node:test'
import { strFromU8, unzipSync } from 'fflate'
import { periodOf, todayIso, weekNumber } from '../src/dates.ts'
import { buildDocx } from '../src/docx-export.ts'
import { exampleFarm } from '../src/example.ts'
import type { HeadCount, Move, Reminder } from '../src/farm-data.ts'
import { buildReport, reportFor, reportsDue } from '../src/report.ts'
import { datesToNote, diary, herdBySite, herdNow, markDone, reminderDates, sowScores, workFor } from '../src/rules.ts'
import { cycle, farm, pig } from './helpers.ts'

const sites = [
  { id: 'n', name: 'North', use: 'Breeding' as const },
  { id: 's', name: 'South', use: 'Growing' as const },
]
const count = (id: string, date: string, siteId: string, some: Partial<HeadCount['counts']>): HeadCount => ({ id, date, siteId, notes: '', counts: { Sow: 0, Boar: 0, Piglet: 0, Weaner: 0, Grower: 0, Porker: 0, ...some } })
const move = (more: Partial<Move>): Move => ({ id: Math.random().toString(), date: '2026-12-10', kind: 'Transfer', stage: 'Weaner', count: 1, siteId: 'n', toSiteId: '', weightKg: null, notes: '', ...more })
const remind = (more: Partial<Reminder>): Reminder => ({ id: 'r', date: '2026-12-01', title: 'X', siteId: '', staffId: '', repeat: 'Never', ...more })

test('each farm’s herd is its last count moved on by what happened since', () => {
  const f = farm({
    sites,
    pigs: [pig('101'), pig('102', { status: 'Dead', statusDate: '2026-12-09' })],
    headCounts: [count('a', '2026-12-05', 'n', { Sow: 2, Piglet: 20, Weaner: 15 }), count('b', '2026-12-08', 's', { Weaner: 5, Grower: 40 })],
    breeding: [cycle('101', { farrowingDate: '2026-12-06', bornAlive: 11 }), cycle('102', { farrowingDate: '2026-11-01', bornAlive: 9, weaningDate: '2026-12-05', weanedCount: 8 })],
    moves: [
      move({ count: 12, toSiteId: 's' }),
      move({ kind: 'Sold', stage: 'Grower', count: 6, siteId: 's' }),
      move({ kind: 'Moved up', stage: 'Weaner', toStage: 'Grower', count: 5, siteId: 's' }),
      move({ kind: 'Died', stage: 'Weaner', count: 1, date: '2026-12-30' }),
    ],
  })
  const [n, s] = herdBySite(f, '2026-12-22')
  assert.deepEqual([n.counts.Sow, n.counts.Piglet, n.counts.Weaner], [1, 31, 3])
  assert.deepEqual([s.counts.Weaner, s.counts.Grower], [12, 39])
  assert.equal(herdNow(f, '2026-12-22').total, 35 + 51)
})
test('a move between farms does not change the whole herd', () => {
  const f = farm({ sites, headCounts: [count('w', '2026-12-01', '', { Weaner: 30 })], moves: [move({ count: 10, toSiteId: 's' })] })
  const all = herdBySite(f, '2026-12-22')
  assert.equal(all.length, 1)
  assert.equal(all[0].total, 30)
})

test('reminders repeat, and only the latest missed one is still due', () => {
  assert.deepEqual(reminderDates(remind({ repeat: 'Every week' }), '2026-12-22', '2026-12-31'), ['2026-12-22', '2026-12-29'])
  assert.deepEqual(reminderDates(remind({ repeat: 'Every week', date: '2026-12-03' }), '2026-12-22', '2026-12-31'), ['2026-12-17', '2026-12-24', '2026-12-31'])
  assert.deepEqual(reminderDates(remind({ repeat: 'Every month', date: '2026-01-31' }), '2026-03-01', '2026-05-31'), ['2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31'])
  assert.deepEqual(reminderDates(remind({ repeat: 'Every day' }), '2026-12-22', '2026-12-23'), ['2026-12-22', '2026-12-23'])
})
test('a reminder ticked off is gone for that day only', () => {
  const f = farm({ reminders: [remind({ repeat: 'Every day' })], doneSteps: ['note:r:2026-12-22'] })
  assert.equal(workFor(f, '2026-12-22').today.length, 0)
  assert.equal(workFor(f, '2026-12-23').today.length, 1)
  assert.equal(datesToNote(f, '2026-12-01', '2026-12-22').length, 0)
})
test('a reminder far ahead shows in its own month', () => {
  assert.equal(datesToNote(farm({ reminders: [remind({ date: '2027-09-09' })] }), '2027-09-01', '2026-12-22').length, 1)
})

test('sows are marked with reasons, and never on too little', () => {
  const litter = (id: string, mated: string, farrowed: string, alive: number, weaned: number) => cycle(id, { matingDate: mated, farrowingDate: farrowed, weaningDate: farrowed, bornAlive: alive, weanedCount: weaned, status: 'Weaned' })
  const f = farm({
    pigs: ['good', 'poor', 'fails', 'new'].map((t) => pig(t)),
    breeding: [
      litter('good', '2026-01-01', '2026-04-25', 13, 12),
      litter('good', '2026-06-01', '2026-09-23', 13, 12),
      cycle('good', { matingDate: '2026-12-01' }),
      litter('poor', '2026-01-01', '2026-04-25', 8, 5),
      litter('poor', '2026-07-01', '2026-10-23', 8, 5),
      cycle('poor', { matingDate: '2026-12-01' }),
      cycle('fails', { matingDate: '2026-10-01', status: 'Not pregnant' }),
      cycle('fails', { matingDate: '2026-10-22', status: 'Not pregnant' }),
      cycle('fails', { matingDate: '2026-12-12' }),
    ],
  })
  const by = Object.fromEntries(sowScores(f, '2026-12-22').map((s) => [s.sow.tag, s]))
  assert.equal(by.good.mark, 'Strong')
  assert.equal(Math.round(by.good.perYear!), 29)
  assert.equal(by.poor.mark, 'Look at her')
  assert.match(by.poor.reasons.join(), /2\.5 fewer born alive.*38% of piglets lost/)
  assert.deepEqual(by.fails.reasons, ['2 matings in a row without a litter'])
  assert.equal(by.new.mark, 'Too early')
})

test('the diary holds what was entered on any page', () => {
  const lines = diary(exampleFarm('2026-12-22'), { start: '2026-12-08', end: '2026-12-22' }).map((l) => l.what)
  for (const what of ['Cleaning', 'Moved', 'Sold', 'Feed given', 'Treatment', 'Head count', 'Mating']) assert.ok(lines.includes(what), what)
})
test('the monthly report adds up, compares, and lists the next two months', () => {
  const f = farm({
    sites,
    pigs: [pig('101'), pig('102')],
    breeding: [
      cycle('101', { matingDate: '2026-07-20', farrowingDate: '2026-11-11', bornAlive: 12, stillborn: 1, status: 'Farrowed' }),
      cycle('102', { matingDate: '2026-11-05', expectedFarrowDate: '2027-02-27' }),
    ],
    moves: [move({ date: '2026-11-20', count: 9, toSiteId: 's' }), move({ date: '2026-11-21', kind: 'Sold', stage: 'Porker', count: 7, siteId: 's' })],
  })
  const doc = buildReport(f, periodOf('2026-11-01', 'month'), '2026-12-01'),
    part = (t: string) => doc.sections.find((s) => s.title.startsWith(t))!
  assert.match(part('Summary').text!.join(' '), /9 pigs moved to South\. 7 pigs sold and none died/)
  assert.deepEqual(part('Compared').table!.rows.find((r) => r[0] === 'Born alive'), ['Born alive', '12', '0', 'up 12'])
  const weeks = part('Week by week').table!.rows
  assert.equal(weeks.reduce((n, r) => n + Number(r[3]), 0), 12)
  assert.match(String(weeks[0][0]), /^184: Sun 1 Nov to Sat 7 Nov/)
  assert.ok(doc.sections.some((s) => s.title === 'Dates to note, December 2026') && doc.sections.some((s) => s.title === 'Dates to note, January 2027'))
})
test('a month with no records gets no report', () => {
  assert.equal(reportFor(farm({ sites }), periodOf('2026-11-01', 'month'), '2026-12-01'), null)
})
test('the Word report is safe for any text', () => {
  const doc = buildReport(exampleFarm('2026-12-22'), periodOf('2026-12-01', 'month'), '2026-12-22')
  const xml = strFromU8(unzipSync(buildDocx({ ...doc, farm: 'A & B <farm>\u0001' }, 'Line one\nLine two'))['word/document.xml'])
  assert.ok(xml.includes('A &amp; B &lt;farm&gt;') && xml.includes('Line two') && !xml.includes('\u0001'))
})
test('sows are compared on born alive when the cards do not say how many were weaned', () => {
  const litter = (id: string, date: string, alive: number) => cycle(id, { farrowingDate: date, bornAlive: alive, status: 'Weaned' })
  const f = farm({ pigs: [pig('a'), pig('b')], breeding: [litter('a', '2026-01-01', 12), litter('a', '2026-06-01', 12), litter('b', '2026-01-01', 11), litter('b', '2026-06-01', 11)] })
  assert.deepEqual(sowScores(f, '2026-06-10').map((s) => s.mark), ['Strong', 'Steady'])
})
test('a report for a month still running says so', () => {
  const said = (today: string) => buildReport(exampleFarm('2026-12-22'), periodOf('2026-12-01', 'month'), today).sections[0].text![0]
  assert.match(said('2026-12-22'), /not finished/)
  assert.doesNotMatch(said('2027-01-01'), /not finished/)
})
test('today is the farm’s day, wherever the phone is', () => {
  assert.equal(todayIso(new Date('2026-12-22T21:59:00Z')), '2026-12-22')
  assert.equal(todayIso(new Date('2026-12-22T22:01:00Z')), '2026-12-23')
})
test('the farm’s weeks run Sunday to Saturday and carry its own numbers', () => {
  assert.equal(weekNumber(periodOf('2026-11-28', 'week')), 187)
  assert.equal(weekNumber(periodOf('2026-12-13', 'week')), 190)
  assert.equal(weekNumber(periodOf('2026-12-23', 'week')), 191)
  assert.equal(buildReport(farm({}), periodOf('2026-12-23', 'week'), '2026-12-27').title, 'Week 191 report, Sun 20 Dec to Sat 26 Dec')
})
test('reports are due when their week, month or year has ended, from the day the app took over', () => {
  const due = (day: string) => reportsDue(day).map((p) => `${p.kind} ${p.start}`)
  assert.deepEqual(due('2026-12-26'), [])
  assert.deepEqual(due('2026-12-27'), ['week 2026-12-20'])
  assert.deepEqual(due('2027-01-01'), ['week 2026-12-20', 'month 2026-12-01'])
  assert.deepEqual(due('2028-01-01').at(-1), 'year 2027-01-01')
})
test('the yearly report adds up its months and says what it covers', () => {
  const f = farm({
    pigs: [pig('101')],
    breeding: [cycle('101', { farrowingDate: '2026-02-03', bornAlive: 10, weanedCount: 9, weaningDate: '2026-03-03' }), cycle('101', { farrowingDate: '2026-07-03', bornAlive: 12 })],
    moves: [move({ kind: 'Sold', stage: 'Porker', count: 7, date: '2026-12-01' })],
  })
  const doc = buildReport(f, periodOf('2026-05-05', 'year'), '2027-01-01'),
    part = (t: string) => doc.sections.find((s) => s.title === t)!
  assert.equal(doc.title, 'Yearly report, 2026')
  assert.equal(part('Month by month').table!.rows.reduce((n, r) => n + Number(r[3]), 0), 22)
  assert.deepEqual(part('Each sow this year').table!.rows, [['101', 2, 22, 9]])
  assert.match(part('What these figures cover').text!.join(' '), /recorded from Tue 1 Dec.*No money recorded/)
  assert.ok(doc.sections.some((s) => s.title === 'Dates to note, January 2027'))
})
test('a job ticked off is written down where the reports count it', () => {
  const f = farm({ sites, pigs: [pig('101')], breeding: [cycle('101', { id: 'c', matingDate: '2026-10-08' })], reminders: [remind({ date: '2026-12-22', title: 'Wash pens', siteId: 's' })] })
  const work = workFor(f, '2026-12-22').today
  let done = f
  for (const t of work) done = markDone(done, t, '2026-12-22', 'ann')
  assert.equal(workFor(done, '2026-12-22').today.length, 0)
  assert.equal(done.health[0].type, 'Vaccination')
  assert.deepEqual([done.logs[0].text, done.logs[0].staffIds, done.logs[0].siteId], ['Wash pens, done', ['ann'], 's'])
})
