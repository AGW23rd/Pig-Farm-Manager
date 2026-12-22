// Writes a report as plain data. The same data is shown on screen, printed, and saved as Word or Excel.
import { addDays, addMonths, showDate, showMonth } from './dates.ts'
import type { Period } from './dates.ts'
import { PIG_STAGES } from './farm-data.ts'
import type { FarmData, ReportDoc, ReportSection, SavedReport } from './farm-data.ts'
import { kg, money, one, plural, tagOf, treated } from './format.ts'
import { clearFrom, countTotal, datesToNote, diary, farmReport, herdBySite, lowFeed, performance, siteName, siteOf, sowScores, workFor } from './rules.ts'

export const reportId = (p: Period) => `${p.kind}-${p.start}`
const signed = (now: number, before: number) => (now === before ? 'same' : now > before ? `up ${Math.round((now - before) * 100) / 100}` : `down ${Math.round((before - now) * 100) / 100}`)

export function buildReport(farm: FarmData, p: Period, today: string): ReportDoc {
  const r = farmReport(farm, p),
    back = p.kind === 'month' ? addMonths(p.start, -1) : addDays(p.start, -7),
    before = farmReport(farm, { kind: p.kind, start: back, end: addDays(p.start, -1) }),
    m = (n: number) => money(n, farm.currency),
    d = (iso: string) => showDate(iso, p.end),
    asOf = p.end < today ? p.end : today,
    litter = performance(r.farrowed),
    word = p.kind,
    herds = herdBySite(farm, asOf),
    title = `${word === 'month' ? 'Monthly' : 'Weekly'} report, ${word === 'month' ? showMonth(p.start) : `${d(p.start)} to ${d(p.end)}`}`
  const sections: ReportSection[] = []
  const total = herds.reduce((n, h) => n + h.total, 0)

  const summary: string[] = [],
    unfinished = p.end >= today
  if (unfinished) summary.push(`This ${word} is not finished. The figures run up to ${d(today)}.`)
  summary.push(
    r.farrowed.length
      ? `${plural(r.farrowed.length, 'sow')} farrowed, with ${plural(r.bornAlive, 'piglet')} born alive and ${r.stillborn} stillborn.`
      : 'No farrowings were recorded.',
  )
  if (r.weaned.length)
    summary.push(`${plural(r.weaned.length, 'litter')} ${r.weaned.length === 1 ? 'was' : 'were'} weaned, ${plural(r.weanedPiglets, 'piglet')} in all${r.weanedUncounted ? ` (${r.weanedUncounted} not counted)` : ''}.`)
  const moved = r.moves.filter((x) => x.kind === 'Transfer')
  if (moved.length)
    summary.push(
      `${[...new Set(moved.map((x) => x.toSiteId))].map((to) => `${plural(moved.filter((x) => x.toSiteId === to).reduce((n, x) => n + x.count, 0), 'pig')} moved to ${siteName(farm, to) || 'the other farm'}`).join(', and ')}.`,
    )
  summary.push(`${r.soldCount ? plural(r.soldCount, 'pig') : 'No pigs'} sold and ${r.diedCount || 'none'} died, as far as recorded.`)
  if (herds.length) summary.push(`The herd stood at about ${plural(total, 'pig')} ${unfinished ? `on ${d(asOf)}` : `at the end of the ${word}`}.`)
  sections.push({
    title: 'Summary',
    text: summary,
    stats: [
      { label: 'pigs, best estimate', value: herds.length ? String(total) : '–' },
      { label: 'farrowings', value: String(r.farrowed.length) },
      { label: 'piglets born alive', value: String(r.bornAlive) },
      { label: 'piglets weaned', value: String(r.weanedPiglets) },
      { label: 'in minus out', value: m(r.money.net) },
    ],
  })

  const compare = (label: string, now: number, then: number, show: (n: number) => string = String) => [label, show(now), show(then), signed(now, then)]
  sections.push({
    title: `Compared with the ${word} before`,
    table: {
      head: ['Measure', `This ${word}`, 'Before', 'Change'],
      rows: [
        compare('Matings', r.matings.length, before.matings.length),
        compare('Farrowings', r.farrowed.length, before.farrowed.length),
        compare('Born alive', r.bornAlive, before.bornAlive),
        compare('Stillborn', r.stillborn, before.stillborn),
        compare('Piglets weaned', r.weanedPiglets, before.weanedPiglets),
        compare('Pigs sold', r.soldCount, before.soldCount),
        compare('Pigs died', r.diedCount, before.diedCount),
        compare('Feed given (kg)', r.feedKg, before.feedKg),
        compare('Money in', r.money.income, before.money.income, m),
        compare('Money out', r.money.expenses, before.money.expenses, m),
      ],
    },
  })

  if (herds.length)
    sections.push({
      title: 'Herd by farm',
      table: {
        head: ['Farm', ...PIG_STAGES.map((s) => `${s}s`), 'Total', 'Last counted'],
        rows: [
          ...herds.map((h) => [h.site?.name ?? 'Whole farm', ...PIG_STAGES.map((s) => h.counts[s]), h.total, d(h.countedOn)]),
          ...(herds.length > 1 ? [['Both', ...PIG_STAGES.map((s) => herds.reduce((n, h) => n + h.counts[s], 0)), total, '']] : []),
        ],
      },
      text: herds.some((h) => h.changed) ? ['The last head count, moved on by the births, weanings, moves, sales and deaths recorded since.'] : [],
    })
  if (r.headCounts.length > 1)
    sections.push({
      title: 'Head counts',
      table: {
        head: ['Counted', 'Farm', ...PIG_STAGES.map((s) => `${s}s`), 'Total'],
        rows: r.headCounts.map((c) => [d(c.date), siteName(farm, c.siteId) || 'Whole farm', ...PIG_STAGES.map((s) => c.counts[s] ?? 0), countTotal(c)]),
      },
    })

  if (word === 'month') {
    const weeks: { start: string; end: string }[] = []
    for (let start = p.start; start <= p.end; ) {
      const sunday = addDays(start, (7 - new Date(`${start}T12:00:00`).getDay()) % 7),
        end = sunday < p.end ? sunday : p.end
      weeks.push({ start, end })
      start = addDays(end, 1)
    }
    sections.push({
      title: 'Week by week',
      table: {
        head: ['Week', 'Matings', 'Farrowings', 'Born alive', 'Weaned', 'Sold', 'Died', 'Treatments'],
        rows: weeks.map((w) => {
          const x = farmReport(farm, { kind: 'week', ...w })
          return [`${d(w.start)} to ${d(w.end)}`, x.matings.length, x.farrowed.length, x.bornAlive, x.weanedPiglets, x.soldCount, x.diedCount, x.health.length]
        }),
      },
    })
  }

  sections.push({
    title: 'Farrowings',
    text: r.farrowed.length ? [`Born alive per litter: ${one(litter.bornAlive)}.`] : ['None recorded.'],
    ...(r.farrowed.length && {
      table: {
        head: ['Sow', 'Farrowed', 'Boar', 'Alive', 'Stillborn', 'Notes'],
        rows: r.farrowed.map((b) => [tagOf(farm, b.sowId), d(b.farrowingDate), b.boarId || '–', b.bornAlive ?? '–', b.stillborn ?? '–', b.remarks || '–']),
      },
    }),
  })
  if (r.matings.length)
    sections.push({
      title: 'Matings',
      table: { head: ['Sow', 'Mated', 'Boar', 'Farrowing due'], rows: r.matings.map((b) => [tagOf(farm, b.sowId), d(b.matingDate), b.boarId || '–', d(b.expectedFarrowDate)]) },
    })

  const scores = sowScores(farm, asOf),
    look = scores.filter((s) => s.mark === 'Look at her')
  if (scores.length)
    sections.push({
      title: 'Sows to look at',
      text: look.length ? [`${look.length} of ${plural(scores.length, 'sow')}. These are reasons to check her card, not a decision to cull.`] : ['No sow stands out on the records so far.'],
      ...(look.length && {
        table: { head: ['Sow', 'Litters', 'Born alive', 'Weaned', 'Why'], rows: look.map((s) => [s.sow.tag, s.stats.litters, one(s.stats.bornAlive), one(s.stats.weaned), s.reasons.join('; ')]) },
      }),
    })

  sections.push({
    title: 'Vet and health',
    text: r.health.length ? [] : ['No treatments or vaccinations recorded.'],
    ...(r.health.length && {
      table: { head: ['Date', 'Animal or group', 'Treatment', 'Dose', 'Safe to sell from'], rows: r.health.map((h) => [d(h.date), treated(farm, h), h.treatment, h.dose || '–', h.withdrawalDays ? d(clearFrom(h)) : 'Any time']) },
    }),
  })

  const other = diary(farm, p).filter((l) => ['log', 'move', 'sow'].includes(l.from)).reverse()
  if (other.length)
    sections.push({
      title: 'Activity log',
      table: { head: ['Date', 'Farm', 'What', 'Details', 'Who'], rows: other.map((l) => [d(l.date), siteName(farm, l.siteId) || '–', l.what, l.text, l.who || l.by || '–']) },
    })

  const low = p.end >= addDays(today, -7) ? lowFeed(farm, asOf) : []
  sections.push({
    title: 'Feed and money',
    stats: [
      { label: 'feed given', value: kg(r.feedKg) },
      { label: 'feed given, at cost', value: m(r.feedCost) },
      { label: 'money in', value: m(r.money.income) },
      { label: 'money out', value: m(r.money.expenses) },
    ],
    text: low.length ? [`Running low: ${low.map((f) => `${f.name} (${kg(f.quantityKg)})`).join(', ')}.`] : [],
  })

  const open = workFor(farm, asOf).unanswered
  if (open.length)
    sections.push({
      title: 'Records with no result',
      table: { head: ['Sow', 'Farm', 'Missing'], rows: open.map((t) => [t.name, siteName(farm, siteOf(farm, t.sow)) || '–', t.kind === 'farrow' ? `Farrowing was due ${d(t.date)}` : `Weaning was due ${d(t.date)}`]) },
    })

  // The report for a month goes out with the dates for the next two, so there is time to buy vaccines.
  for (const month of word === 'month' ? [addMonths(p.start, 1), addMonths(p.start, 2)] : [addMonths(p.end, 0)]) {
    const notes = datesToNote(farm, month, asOf).filter((t) => t.date > p.end)
    sections.push({
      title: `Dates to note, ${showMonth(month)}`,
      text: notes.length ? [] : ['Nothing planned yet.'],
      ...(notes.length && { table: { head: ['Date', 'Who', 'What'], rows: notes.map((t) => [d(t.date), t.name, t.title]) } }),
    })
  }
  return { farm: farm.farmName, title, start: p.start, end: p.end, sections }
}

const hasRecords = (farm: FarmData, p: Period) => diary(farm, p).length > 0 || farmReport(farm, p).money.rows.length > 0

/** Last month's report, ready to keep, or null when nothing was recorded in it. */
export function monthlyReport(farm: FarmData, p: Period, today: string): Omit<SavedReport, 'id'> & { id: string } | null {
  if (!hasRecords(farm, p)) return null
  const doc = buildReport(farm, p, today)
  return { id: reportId(p), kind: p.kind === 'month' ? 'Monthly' : 'Weekly', title: doc.title, date: p.end, savedOn: today, notes: '', doc }
}
