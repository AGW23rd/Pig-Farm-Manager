import { useState } from 'react'
import type { ReactNode } from 'react'
import { addMonths, daysBetween, periodOf, showDate, showMonth, todayIso } from './dates.ts'
import type { Period } from './dates.ts'
import type { Change, Job } from './dialogs.tsx'
import { PIG_STAGES } from './farm-data.ts'
import type { FarmData } from './farm-data.ts'
import { download, fileSafe, kg, money, one, percent, plural, statusLabel, tagOf, treated } from './format.ts'
import {
  FEED_USED,
  activeHolds,
  activeSows,
  cashflow,
  clearFrom,
  countTotal,
  countsFeedTwice,
  datesToNote,
  farmReport,
  feedDaysLeft,
  headCountsNewestFirst,
  herdNow,
  lowFeed,
  moneyByMonth,
  performance,
  workFor,
} from './rules.ts'
import type { SowState, Task } from './rules.ts'
import { Empty, Panel, Stat, Table } from './ui.tsx'
import { buildXlsxWorkbook } from './xlsx-export.ts'

export type ViewProps = { farm: FarmData; go: (job: Job | null) => void; change: Change; show: (section: string) => void }
const newestFirst = <T extends { date: string }>(list: T[]) => [...list].sort((a, b) => b.date.localeCompare(a.date))

function TaskList({ tasks, today, go, change }: { tasks: Task[]; today: string; go: ViewProps['go']; change: Change }) {
  return (
    <ul className="tasks">
      {tasks.map((t) => {
        const late = daysBetween(t.date, today)
        return (
          <li key={t.id} className={late > 0 ? 'late' : late === 0 ? 'now' : ''}>
            <time dateTime={t.date}>
              <b>{late === 0 ? 'Today' : showDate(t.date, today)}</b>
              {late > 0 && <span>{plural(late, 'day')} late</span>}
            </time>
            <div>
              <button className="link" onClick={() => go({ kind: 'sow', id: t.sow.id })}>
                {t.sow.tag}
              </button>
              <span>
                {t.title}
                {t.sow.pen && `, pen ${t.sow.pen}`}
              </span>
            </div>
            {t.kind === 'farrow' || t.kind === 'wean' ? (
              <button onClick={() => go({ kind: t.kind === 'farrow' ? 'farrow' : 'wean', id: t.record.id })}>Record</button>
            ) : t.kind === 'heat' && late >= 0 ? (
              <button onClick={() => go({ kind: 'mating', sowId: t.sow.id })}>Mated</button>
            ) : late >= 0 ? (
              <button
                onClick={() => change((f) => ({ ...f, doneSteps: [...f.doneSteps, t.id] }), `${t.title}: done for ${t.sow.tag}.`)}
              >
                Done
              </button>
            ) : null}
          </li>
        )
      })}
    </ul>
  )
}

export function Today({ farm, go, change, show }: ViewProps) {
  const today = todayIso(),
    work = workFor(farm, today),
    holds = activeHolds(farm, today),
    feed = lowFeed(farm, today),
    herd = herdNow(farm),
    sows = activeSows(farm, today)
  const month = cashflow(farm, periodOf(today, 'month')),
    check = farm.pigs.filter((p) => p.needsReview && p.status === 'Active'),
    urgent = [...work.late, ...work.today]
  const states = (['Pregnant', 'To confirm', 'Nursing', 'Open'] as SowState[]).map(
    (s) => [s, sows.filter((x) => x.state === s).length] as const,
  )
  return (
    <div className="columns">
      <div>
        <Panel title={urgent.length ? `${plural(urgent.length, 'job')} to do` : 'Nothing is due today'} note={showDate(today)}>
          {urgent.length > 0 && <TaskList tasks={urgent} today={today} go={go} change={change} />}
        </Panel>
        <Panel title="Next two weeks">
          {work.soon.length ? (
            <TaskList tasks={work.soon} today={today} go={go} change={change} />
          ) : (
            <Empty>No steps, farrowings or weanings in the next 14 days.</Empty>
          )}
        </Panel>
      </div>
      <div>
        {holds.length > 0 && (
          <Panel title="Do not sell yet" note="Medicine withdrawal">
            <ul className="plain">
              {holds.map((h) => (
                <li key={h.key}>
                  <b>{h.name}</b>
                  <span>
                    until after {showDate(h.until)} ({h.treatment})
                  </span>
                </li>
              ))}
            </ul>
          </Panel>
        )}
        {(feed.length > 0 || work.unanswered.length > 0 || check.length > 0) && (
          <Panel title="Needs attention">
            <ul className="plain scroll tall">
              {feed.map((i) => {
                const days = feedDaysLeft(farm, i, today)
                return (
                  <li key={i.id}>
                    <b>{i.name}</b>
                    <span>
                      {kg(i.quantityKg)} left{days !== null && `, about ${plural(days, 'day')}`}
                    </span>
                    <button onClick={() => go({ kind: 'delivery', id: i.id })}>Bought</button>
                  </li>
                )
              })}
              {work.unanswered.map((t) => (
                <li key={t.id}>
                  <b>{t.sow.tag}</b>
                  <span>
                    {t.kind === 'farrow' ? `was due ${showDate(t.date)}, no result recorded` : 'litter has no weaning recorded'}
                  </span>
                  <button onClick={() => go({ kind: 'cycle', id: t.record.id })}>Fix</button>
                </li>
              ))}
              {check.map((p) => (
                <li key={p.id}>
                  <b>{p.tag}</b>
                  <span>sow card did not add up</span>
                  <button onClick={() => go({ kind: 'sow', id: p.id })}>Check</button>
                </li>
              ))}
            </ul>
          </Panel>
        )}
        <Panel
          title={plural(herd.total, 'pig')}
          note={herd.countedOn ? `Counted ${showDate(herd.countedOn)}` : 'Tagged animals only'}
          action={<button onClick={() => go({ kind: 'count' })}>Count</button>}
        >
          <Bars rows={PIG_STAGES.filter((s) => herd.counts[s]).map((s) => ({ label: `${s}s`, value: herd.counts[s] }))} />
        </Panel>
        <Panel title={plural(sows.length, 'sow')} action={<button onClick={() => show('sows')}>Open</button>}>
          <div className="stats">
            {states.map(([s, n]) => (
              <Stat key={s} value={n} label={s.toLowerCase()} />
            ))}
          </div>
        </Panel>
        <Panel title={`Money in ${showMonth(today).split(' ')[0]}`} action={<button onClick={() => show('money')}>Open</button>}>
          <div className="stats">
            <Stat value={money(month.income, farm.currency)} label="came in" />
            <Stat value={money(month.expenses, farm.currency)} label="went out" />
          </div>
        </Panel>
      </div>
    </div>
  )
}

function Bars({ rows, unit }: { rows: { label: string; value: number; tone?: string }[]; unit?: (n: number) => string }) {
  const top = Math.max(1, ...rows.map((r) => r.value))
  return (
    <div className="bars">
      {rows.map((r, i) => (
        <div key={i}>
          <span>{r.label}</span>
          <i className={r.tone} style={{ width: `${(r.value / top) * 100}%` }} />
          <b>{unit ? unit(r.value) : r.value}</b>
        </div>
      ))}
    </div>
  )
}

export function Sows({ farm, go }: ViewProps) {
  const today = todayIso(),
    lines = activeSows(farm, today),
    [state, setState] = useState<SowState | 'All'>('All'),
    all = performance(farm.breeding)
  const shown = lines.filter((l) => state === 'All' || l.state === state)
  return (
    <>
      <Panel
        title="Sows and breeding"
        note="Open a sow for her full card"
        action={
          <button className="main" onClick={() => go({ kind: 'mating' })}>
            Record a mating
          </button>
        }
      >
        <div className="filter" role="group" aria-label="Show sows that are">
          {(['All', 'Pregnant', 'To confirm', 'Nursing', 'Open'] as const).map((s) => (
            <button key={s} aria-pressed={state === s} onClick={() => setState(s)}>
              {s} {s === 'All' ? lines.length : lines.filter((l) => l.state === s).length}
            </button>
          ))}
        </div>
        <Table
          head={['Sow', 'State', 'What is next', 'Litters', 'Born alive', 'Pen']}
          empty={lines.length ? 'No sows in this group.' : 'No sows yet. Add one, or bring in your sow cards from Settings.'}
          rows={shown.map((l) => {
            const p = performance(l.cycles),
              r = l.latest
            return {
              key: l.sow.id,
              onOpen: () => go({ kind: 'sow', id: l.sow.id }),
              cells: [
                l.sow.tag,
                <span className={`chip ${l.state.replace(' ', '')}`}>{l.state}</span>,
                !r
                  ? 'No matings yet'
                  : l.state === 'Nursing'
                    ? `Farrowed ${showDate(r.farrowingDate)}`
                    : l.state === 'Open'
                      ? `${statusLabel(r.status)}${l.openDays === null ? '' : `, open ${plural(l.openDays, 'day')}`}`
                      : `Due ${showDate(r.expectedFarrowDate)}`,
                p.litters,
                one(p.bornAlive),
                l.sow.pen || '–',
              ],
            }
          })}
        />
      </Panel>
      {all.litters > 0 && (
        <Panel title="How the sows are doing" note={`All records: ${plural(all.litters, 'litter')}`}>
          <div className="stats">
            <Stat value={one(all.bornAlive)} label="born alive per litter" />
            <Stat value={one(all.weaned)} label="weaned per litter" />
            <Stat value={percent(all.stillbornShare)} label="stillborn" />
            <Stat value={percent(all.lostBeforeWeaning)} label="lost before weaning" />
            <Stat value={percent(all.farrowingRate)} label={`of ${all.matingsWithResult} matings farrowed`} />
            <Stat
              value={all.daysBetweenLitters === null ? '–' : Math.round(all.daysBetweenLitters)}
              label="days between litters"
            />
          </div>
          <p className="lead">A dash means too few records hold that number.</p>
        </Panel>
      )}
    </>
  )
}

export function Herd({ farm, go }: ViewProps) {
  const [search, setSearch] = useState(''),
    [left, setLeft] = useState(false),
    counts = headCountsNewestFirst(farm)
  const pigs = farm.pigs
    .filter(
      (p) =>
        (p.status === 'Active') !== left &&
        `${p.tag} ${p.stage} ${p.breed} ${p.pen}`.toLowerCase().includes(search.trim().toLowerCase()),
    )
    .sort(
      (a, b) =>
        PIG_STAGES.indexOf(a.stage) - PIG_STAGES.indexOf(b.stage) || a.tag.localeCompare(b.tag, undefined, { numeric: true }),
    )
  return (
    <>
      <Panel
        title="Head counts"
        note="Every animal, tagged or not"
        action={
          <button className="main" onClick={() => go({ kind: 'count' })}>
            New count
          </button>
        }
      >
        <Table
          head={['Counted', ...PIG_STAGES.map((s) => `${s}s`), 'Total']}
          empty="No head counts yet. Count once a week or month to see your herd grow."
          rows={counts.slice(0, 12).map((c) => ({
            key: c.id,
            onOpen: () => go({ kind: 'count', id: c.id }),
            cells: [showDate(c.date), ...PIG_STAGES.map((s) => c.counts[s] ?? 0), <b>{countTotal(c)}</b>],
          }))}
        />
      </Panel>
      <Panel
        title="Tagged animals"
        note={plural(pigs.length, left ? 'animal that left' : 'animal')}
        action={
          <button className="main" onClick={() => go({ kind: 'pig' })}>
            New animal
          </button>
        }
      >
        <div className="filter">
          <input
            type="search"
            aria-label="Search animals"
            placeholder="Search tag, stage, breed or pen"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <button aria-pressed={left} onClick={() => setLeft(!left)}>
            Sold, dead and culled
          </button>
        </div>
        <Table
          head={['Tag', 'Stage', 'Breed', 'Born', 'Weight', left ? 'Left' : 'Pen']}
          empty={search ? 'Nothing matches.' : left ? 'No animals have left the herd.' : 'No tagged animals yet.'}
          rows={pigs.map((p) => ({
            key: p.id,
            onOpen: () => go({ kind: 'sow', id: p.id }),
            cells: [
              p.tag,
              p.stage,
              p.breed || '–',
              showDate(p.dateOfBirth),
              p.currentWeightKg ? kg(p.currentWeightKg) : '–',
              left ? `${p.status} ${p.statusDate ? showDate(p.statusDate) : ''}` : p.pen || '–',
            ],
          }))}
        />
      </Panel>
    </>
  )
}

export function Health({ farm, go }: ViewProps) {
  const today = todayIso(),
    holds = activeHolds(farm, today)
  return (
    <>
      {holds.length > 0 && (
        <Panel title="Do not sell yet" note="Medicine withdrawal still running">
          <ul className="plain">
            {holds.map((h) => (
              <li key={h.key}>
                <b>{h.name}</b>
                <span>
                  until after {showDate(h.until)} ({h.treatment})
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      <Panel
        title="Treatments and vaccines"
        action={
          <button className="main" onClick={() => go({ kind: 'health' })}>
            Record a treatment
          </button>
        }
      >
        <Table
          head={['Date', 'Animal or group', 'Type', 'Treatment', 'Dose', 'Safe to sell from']}
          empty="No treatments recorded."
          rows={newestFirst(farm.health).map((h) => ({
            key: h.id,
            onOpen: () => go({ kind: 'health', id: h.id }),
            cells: [
              showDate(h.date),
              treated(farm, h),
              h.type,
              h.treatment,
              h.dose || '–',
              h.withdrawalDays ? (
                <span className={clearFrom(h) > today ? 'chip late' : ''}>{showDate(clearFrom(h))}</span>
              ) : (
                'Any time'
              ),
            ],
          }))}
        />
      </Panel>
    </>
  )
}

export function Feed({ farm, go }: ViewProps) {
  const today = todayIso(),
    low = new Set(lowFeed(farm, today).map((i) => i.id))
  return (
    <>
      <Panel
        title="Feed store"
        action={
          <div className="row">
            <button onClick={() => go({ kind: 'feedItem' })}>New feed</button>
            <button onClick={() => go({ kind: 'delivery' })}>Feed bought</button>
            <button className="main" onClick={() => go({ kind: 'feedUse' })}>
              Feed given
            </button>
          </div>
        }
      >
        <Table
          head={['Feed', 'In store', 'Lasts about', 'Cost per kg', 'Supplier']}
          empty="Add the feeds you use to see how long they will last."
          rows={farm.feedItems.map((i) => {
            const days = feedDaysLeft(farm, i, today)
            return {
              key: i.id,
              onOpen: () => go({ kind: 'feedItem', id: i.id }),
              cells: [
                i.name,
                <span className={low.has(i.id) ? 'chip late' : ''}>{kg(i.quantityKg)}</span>,
                days === null ? 'Not enough records' : plural(days, 'day'),
                money(i.costPerKg, farm.currency),
                i.supplier || '–',
              ],
            }
          })}
        />
      </Panel>
      <Panel title="Feed given" note="Last 30 records">
        <Table
          head={['Date', 'Feed', 'Amount', 'Given to', 'Worth']}
          empty="No feed given yet."
          rows={newestFirst(farm.feedRecords)
            .slice(0, 30)
            .map((r) => ({
              key: r.id,
              cells: [
                showDate(r.date),
                farm.feedItems.find((i) => i.id === r.feedId)?.name ?? 'Removed feed',
                kg(r.quantityKg),
                r.group || '–',
                money(r.cost, farm.currency),
              ],
            }))}
        />
      </Panel>
    </>
  )
}

export function Money({ farm, go, change }: ViewProps) {
  const today = todayIso(),
    months = moneyByMonth(farm, today),
    [kind, setKind] = useState('All'),
    rows = newestFirst(farm.transactions).filter((t) => kind === 'All' || t.direction === kind),
    m = (n: number) => money(n, farm.currency)
  const top = Math.max(1, ...months.flatMap((x) => [x.income, x.expenses]))
  return (
    <>
      {countsFeedTwice(farm) && (
        <div className="banner">
          <p>
            <b>Feed is counted twice.</b> The old version added a cost when feed was bought and again when it was given out.
            Removing the “{FEED_USED}” entries leaves the real cost. Feed records are kept.
          </p>
          <button
            onClick={() =>
              change(
                (f) => ({ ...f, transactions: f.transactions.filter((t) => t.category !== FEED_USED) }),
                'Double feed costs removed.',
              )
            }
          >
            Remove them
          </button>
        </div>
      )}
      <Panel
        title="Last six months"
        note={
          <>
            <i className="key in" /> came in <i className="key out" /> went out
          </>
        }
        action={
          <button className="main" onClick={() => go({ kind: 'money' })}>
            Record a sale or cost
          </button>
        }
      >
        <div className="months">
          {months.map((x) => (
            <div key={x.month}>
              <span>{showMonth(x.month).slice(0, 3)}</span>
              <div>
                <i className="in" style={{ width: `${(x.income / top) * 100}%` }} />
                <i className="out" style={{ width: `${(x.expenses / top) * 100}%` }} />
              </div>
              <b className={x.income < x.expenses ? 'minus' : ''}>{m(x.income - x.expenses)}</b>
            </div>
          ))}
        </div>
      </Panel>
      <Panel title="All entries">
        <div className="filter">
          {[
            ['All', 'All'],
            ['Income', 'Came in'],
            ['Expense', 'Went out'],
          ].map(([k, l]) => (
            <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>
              {l}
            </button>
          ))}
        </div>
        <Table
          head={['Date', 'For', 'Who', 'Amount', 'Notes']}
          empty="No entries yet."
          rows={rows.map((t) => ({
            key: t.id,
            onOpen: () => go({ kind: 'money', id: t.id }),
            cells: [
              showDate(t.date),
              t.category,
              [t.reference, t.pigId && tagOf(farm, t.pigId)].filter(Boolean).join(', ') || '–',
              <span className={t.direction === 'Income' ? 'plus' : ''}>
                {t.direction === 'Income' ? '+' : '−'}
                {m(t.amount)}
              </span>,
              t.notes || '–',
            ],
          }))}
        />
      </Panel>
    </>
  )
}

const Line = ({ label, children }: { label: string; children: ReactNode }) => (
  <div>
    <dt>{label}</dt>
    <dd>{children}</dd>
  </div>
)

export function Reports({ farm }: ViewProps) {
  const today = todayIso(),
    [period, setPeriod] = useState<Period>(() => periodOf(today, 'month')),
    [noteMonth, setNoteMonth] = useState(() => addMonths(today, 1))
  const r = farmReport(farm, period),
    m = (n: number) => money(n, farm.currency),
    notes = datesToNote(farm, noteMonth, today),
    title = period.kind === 'month' ? showMonth(period.start) : `${showDate(period.start)} to ${showDate(period.end)}`
  const move = (by: number) =>
    setPeriod(
      periodOf(
        period.kind === 'month'
          ? addMonths(period.start, by)
          : new Date(Date.parse(`${period.start}T12:00:00`) + by * 7 * 864e5).toLocaleDateString('en-CA'),
        period.kind,
      ),
    )
  const litter = performance(r.farrowed),
    leavers = [...r.sold, ...r.died, ...r.culled]
  const exportExcel = () => {
    const sheets = [
      {
        name: 'Summary',
        headers: ['Measure', 'Value'],
        rows: [
          ['Farm', farm.farmName],
          ['From', period.start],
          ['To', period.end],
          ['Matings', r.matings.length],
          ['Farrowings', r.farrowed.length],
          ['Piglets born alive', r.bornAlive],
          ['Stillborn', r.stillborn],
          ['Litters weaned', r.weaned.length],
          ['Piglets weaned', r.weanedPiglets],
          ['Tagged animals sold', r.sold.length],
          ['Tagged animals died', r.died.length],
          ['Tagged animals culled', r.culled.length],
          ['Feed given (kg)', r.feedKg],
          [`Money in (${farm.currency})`, r.money.income],
          [`Money out (${farm.currency})`, r.money.expenses],
          [`Difference (${farm.currency})`, r.money.net],
        ],
      },
      {
        name: 'Herd',
        headers: ['Counted', ...PIG_STAGES.map((s) => `${s}s`), 'Total'],
        rows: r.headCounts.map((c) => [c.date, ...PIG_STAGES.map((s) => c.counts[s] ?? 0), countTotal(c)]),
      },
      {
        name: 'Breeding',
        headers: [
          'Sow',
          'Mated',
          'Boar',
          'Due',
          'Farrowed',
          'Born alive',
          'Stillborn',
          'Weaned',
          'Piglets weaned',
          'Result',
          'Notes',
        ],
        rows: [...new Set([...r.matings, ...r.farrowed, ...r.weaned])].map((b) => [
          tagOf(farm, b.sowId),
          b.matingDate,
          b.boarId,
          b.expectedFarrowDate,
          b.farrowingDate,
          b.bornAlive,
          b.stillborn,
          b.weaningDate,
          b.weanedCount,
          statusLabel(b.status),
          b.remarks,
        ]),
      },
      {
        name: 'Health',
        headers: ['Date', 'Animal or group', 'Type', 'Treatment', 'Dose', 'Withdrawal days', 'Safe to sell from', 'Notes'],
        rows: r.health.map((h) => [
          h.date,
          treated(farm, h),
          h.type,
          h.treatment,
          h.dose,
          h.withdrawalDays,
          h.withdrawalDays ? clearFrom(h) : '',
          h.notes,
        ]),
      },
      {
        name: 'Money',
        headers: ['Date', 'Direction', 'For', 'Amount', 'Who', 'Notes'],
        rows: r.money.rows.map((t) => [t.date, t.direction, t.category, t.amount, t.reference, t.notes]),
      },
      { name: 'Dates to note', headers: ['Date', 'Sow', 'What'], rows: notes.map((t) => [t.date, t.sow.tag, t.title]) },
    ]
    download(
      `${fileSafe(farm.farmName)}-${period.kind}-${period.start}.xlsx`,
      new Uint8Array(buildXlsxWorkbook(sheets)),
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    )
  }
  return (
    <>
      <div className="reportbar">
        <div className="filter">
          <button
            aria-pressed={period.kind === 'week'}
            onClick={() => setPeriod(periodOf(period.start > today ? today : period.end < today ? period.end : today, 'week'))}
          >
            Week
          </button>
          <button aria-pressed={period.kind === 'month'} onClick={() => setPeriod(periodOf(period.start, 'month'))}>
            Month
          </button>
          <button onClick={() => move(-1)} aria-label="Earlier">
            ←
          </button>
          <button onClick={() => move(1)} aria-label="Later" disabled={period.end >= today}>
            →
          </button>
        </div>
        <div className="row">
          <button onClick={exportExcel}>Save as Excel</button>
          <button className="main" onClick={() => window.print()}>
            Print or save as PDF
          </button>
        </div>
      </div>
      <article className="report">
        <header>
          <p>{farm.farmName}</p>
          <h1>
            {period.kind === 'month' ? 'Monthly' : 'Weekly'} report, {title}
          </h1>
        </header>
        <section>
          <h2>At a glance</h2>
          <div className="stats">
            <Stat
              value={r.headCounts.length ? countTotal(r.headCounts[r.headCounts.length - 1]) : '–'}
              label="pigs at last count"
            />
            <Stat value={r.farrowed.length} label="farrowings" />
            <Stat value={r.bornAlive} label="piglets born alive" />
            <Stat value={r.weanedPiglets} label="piglets weaned" />
            <Stat value={m(r.money.net)} label="in minus out" tone={r.money.net < 0 ? 'minus' : ''} />
          </div>
        </section>
        <section>
          <h2>Herd</h2>
          <Table
            head={['Counted', ...PIG_STAGES.map((s) => `${s}s`), 'Total']}
            empty="No head counts up to this date."
            rows={r.headCounts.map((c) => ({
              key: c.id,
              cells: [showDate(c.date), ...PIG_STAGES.map((s) => c.counts[s] ?? 0), <b>{countTotal(c)}</b>],
            }))}
          />
          {leavers.length > 0 && <p>Left the herd: {leavers.map((p) => `${p.tag} (${p.status.toLowerCase()})`).join(', ')}.</p>}
        </section>
        <section>
          <h2>Breeding</h2>
          <dl>
            <Line label="Matings">{r.matings.length}</Line>
            <Line label="Born alive per litter">{one(litter.bornAlive)}</Line>
            <Line label="Stillborn">{r.stillborn}</Line>
            <Line label="Litters weaned">
              {r.weaned.length}
              {r.weanedUncounted > 0 && `, ${r.weanedUncounted} not counted`}
            </Line>
          </dl>
          <Table
            head={['Sow', 'Farrowed', 'Boar', 'Alive', 'Stillborn', 'Notes']}
            empty="No farrowings in this period."
            rows={r.farrowed.map((b) => ({
              key: b.id,
              cells: [
                tagOf(farm, b.sowId),
                showDate(b.farrowingDate),
                b.boarId || '–',
                b.bornAlive ?? '–',
                b.stillborn ?? '–',
                b.remarks || '–',
              ],
            }))}
          />
        </section>
        <section>
          <h2>Health</h2>
          <Table
            head={['Date', 'Animal or group', 'Treatment', 'Safe to sell from']}
            empty="No treatments in this period."
            rows={r.health.map((h) => ({
              key: h.id,
              cells: [showDate(h.date), treated(farm, h), h.treatment, h.withdrawalDays ? showDate(clearFrom(h)) : 'Any time'],
            }))}
          />
        </section>
        <section>
          <h2>Feed and money</h2>
          <dl>
            <Line label="Feed given">{kg(r.feedKg)}</Line>
            <Line label="Feed given, at cost">{m(r.feedCost)}</Line>
            <Line label="Money in">{m(r.money.income)}</Line>
            <Line label="Money out">{m(r.money.expenses)}</Line>
          </dl>
        </section>
        <section>
          <header className="noteshead">
            <h2>Dates to note, {showMonth(noteMonth)}</h2>
            <div className="filter noprint">
              <button onClick={() => setNoteMonth(addMonths(noteMonth, -1))} aria-label="Earlier month">
                ←
              </button>
              <button onClick={() => setNoteMonth(addMonths(noteMonth, 1))} aria-label="Later month">
                →
              </button>
            </div>
          </header>
          <Table
            head={['Date', 'Sow', 'What']}
            empty="Nothing planned for this month yet."
            rows={notes.map((t) => ({ key: t.id, cells: [showDate(t.date), t.sow.tag, t.title] }))}
          />
        </section>
      </article>
    </>
  )
}
