import { useState } from 'react'
import { useAccess } from './access.ts'
import { quoteFor } from './quotes.ts'
import { daysBetween, periodOf, showDate, showMonth, todayIso } from './dates.ts'
import type { Change, Job } from './dialogs.tsx'
import { PIG_STAGES } from './farm-data.ts'
import type { FarmData } from './farm-data.ts'
import { SiteFilter } from './farm-views.tsx'
import { BAG_KG, bags, kg, money, one, percent, plural, statusLabel, tagOf, treated } from './format.ts'
import {
  FEED_USED,
  activeHolds,
  activeSows,
  cashflow,
  clearFrom,
  countTotal,
  countsFeedTwice,
  feedDaysLeft,
  headCountsNewestFirst,
  herdBySite,
  herdNow,
  lowFeed,
  moneyByMonth,
  markDone,
  performance,
  siteName,
  sowScores,
  workFor,
  yearBasis,
} from './rules.ts'
import type { SowState, Task } from './rules.ts'
import { Empty, Panel, Stat, Table } from './ui.tsx'

export type ViewProps = {
  farm: FarmData
  go: (job: Job | null) => void
  change: Change
  show: (section: string) => void
  /** The farm being looked at, or '' for both. */
  site: string
  setSite: (id: string) => void
}
const newestFirst = <T extends { date: string }>(list: T[]) => [...list].sort((a, b) => b.date.localeCompare(a.date))

function TaskList({ tasks, today, go, change }: { tasks: Task[]; today: string; go: ViewProps['go']; change: Change }) {
  const { me } = useAccess()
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
              <button className="link" onClick={() => go(t.sow ? { kind: 'sow', id: t.sow.id } : { kind: 'reminder', id: t.id.split(':')[1] })}>
                {t.name}
              </button>
              <span>
                {t.title}
                {t.sow?.pen && `, pen ${t.sow.pen}`}
              </span>
            </div>
            {t.kind === 'farrow' || t.kind === 'wean' ? (
              <button onClick={() => go({ kind: t.kind === 'farrow' ? 'farrow' : 'wean', id: t.record?.id })}>Record</button>
            ) : t.kind === 'heat' && late >= 0 ? (
              <button onClick={() => go({ kind: 'mating', sowId: t.sow?.id })}>Mated</button>
            ) : late >= 0 ? (
              <button
                onClick={() => change((f) => markDone(f, t, today, me?.staffId ?? ''), `${t.title}: done${t.sow ? ` for ${t.name}` : ''}.`)}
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

export function Today({ farm, go, change, show, site, setSite }: ViewProps) {
  const today = todayIso(),
    { director, leads, me } = useAccess(),
    all = workFor(farm, today),
    here = <T extends Task>(list: T[]) =>
      list.filter((t) => (!site || !t.siteId || t.siteId === site) && (leads || !t.staffId || t.staffId === me?.staffId)),
    work = { late: here(all.late), today: here(all.today), soon: here(all.soon), unanswered: here(all.unanswered) },
    holds = activeHolds(farm, today),
    feed = lowFeed(farm, today),
    herds = herdBySite(farm, today).filter((h) => !site || !h.site || h.site.id === site),
    herd = herdNow(farm, today),
    sows = activeSows(farm, today)
  const month = cashflow(farm, periodOf(today, 'month')),
    check = farm.pigs.filter((p) => p.needsReview && p.status === 'Active'),
    urgent = [...work.late, ...work.today]
  const states = (['Pregnant', 'To confirm', 'Nursing', 'Open'] as SowState[]).map(
    (s) => [s, sows.filter((x) => x.state === s).length] as const,
  )
  return (
    <>
    <p className="quote">{quoteFor(today, farm.quotes)}</p>
    <SiteFilter farm={farm} site={site} setSite={setSite} />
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
                      {bags(i.quantityKg)} left{days !== null && `, about ${plural(days, 'day')}`}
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
        {herds.length ? (
          herds.map((h) => (
            <Panel
              key={h.site?.id ?? ''}
              title={`${h.changed ? 'About ' : ''}${plural(h.total, 'pig')}${h.site ? ` at ${h.site.name}` : ''}`}
              note={`Counted ${showDate(h.countedOn)}${h.changed ? ', updated by what was recorded since' : ''}`}
              action={<button onClick={() => go({ kind: 'count' })}>Count</button>}
            >
              <Bars rows={PIG_STAGES.filter((s) => h.counts[s]).map((s) => ({ label: `${s}s`, value: h.counts[s] }))} />
            </Panel>
          ))
        ) : (
          <Panel title={plural(herd.total, 'pig')} note="Tagged animals only" action={<button onClick={() => go({ kind: 'count' })}>Count</button>}>
            <Bars rows={PIG_STAGES.filter((s) => herd.counts[s]).map((s) => ({ label: `${s}s`, value: herd.counts[s] }))} />
          </Panel>
        )}
        <Panel title={plural(sows.length, 'sow')} action={<button onClick={() => show('sows')}>Open</button>}>
          <div className="stats">
            {states.map(([s, n]) => (
              <Stat key={s} value={n} label={s.toLowerCase()} />
            ))}
          </div>
        </Panel>
        {director && <Panel title={`Money in ${showMonth(today).split(' ')[0]}`} action={<button onClick={() => show('money')}>Open</button>}>
          <div className="stats">
            <Stat value={money(month.income, farm.currency)} label="came in" />
            <Stat value={money(month.expenses, farm.currency)} label="went out" />
          </div>
        </Panel>}
      </div>
    </div>
    </>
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
    lines = sowScores(farm, today),
    [state, setState] = useState<SowState | 'All' | 'Look at her'>('All'),
    basis = yearBasis(farm),
    all = performance(farm.breeding)
  const shown = lines.filter((l) => state === 'All' || l.state === state || l.mark === state)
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
          {(['All', 'Pregnant', 'To confirm', 'Nursing', 'Open', 'Look at her'] as const).map((s) => (
            <button key={s} aria-pressed={state === s} onClick={() => setState(s)}>
              {s} {s === 'All' ? lines.length : lines.filter((l) => l.state === s || l.mark === s).length}
            </button>
          ))}
        </div>
        <Table
          head={['Sow', 'State', 'What is next', 'Litters', 'Born alive', `${basis === 'weaned' ? 'Weaned' : 'Born alive'} a year`, 'Performance']}
          empty={lines.length ? 'No sows in this group.' : 'No sows yet. Add one, or bring in your sow cards from Settings.'}
          rows={shown.map((l) => {
            const p = l.stats,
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
                one(l.perYear),
                <>
                  <span className={`chip ${l.mark.replaceAll(' ', '')}`}>{l.mark}</span>
                  {l.reasons.length > 0 && <small className="why">{l.reasons.join('; ')}</small>}
                </>,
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
          <p className="lead">
            A dash means too few records hold that number. “Look at her” points to a reason on her card: two failed matings in a row, open for
            more than 30 days, two fewer born alive than the herd, or over 20% lost before weaning. “Strong” means more piglets {basis} a year
            than your average sow.{basis === 'born alive' && ' Record how many are weaned, and sows will be compared on that instead.'}
          </p>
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
          <div className="row">
            <button onClick={() => go({ kind: 'move' })}>Move or sell a group</button>
            <button className="main" onClick={() => go({ kind: 'count' })}>
              New count
            </button>
          </div>
        }
      >
        <Table
          head={['Counted', 'Farm', ...PIG_STAGES.map((s) => `${s}s`), 'Total']}
          empty="No head counts yet. Count once a week or month to see your herd grow."
          rows={counts.slice(0, 12).map((c) => ({
            key: c.id,
            onOpen: () => go({ kind: 'count', id: c.id }),
            cells: [showDate(c.date), siteName(farm, c.siteId) || 'Whole farm', ...PIG_STAGES.map((s) => c.counts[s] ?? 0), <b>{countTotal(c)}</b>],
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
  const { director } = useAccess(),
    today = todayIso(),
    low = new Set(lowFeed(farm, today).map((i) => i.id))
  return (
    <>
      <Panel
        title="Feed store"
        action={
          <div className="row">
            {director && <button onClick={() => go({ kind: 'feedItem' })}>New feed</button>}
            <button onClick={() => go({ kind: 'delivery' })}>Feed bought</button>
            <button className="main" onClick={() => go({ kind: 'feedUse' })}>
              Feed given
            </button>
          </div>
        }
      >
        <Table
          head={['Feed', 'In store', 'Lasts about', 'Supplier', ...(director ? ['Price of a bag'] : [])]}
          empty="Add the feeds you use to see how long they will last."
          rows={farm.feedItems.map((i) => {
            const days = feedDaysLeft(farm, i, today)
            return {
              key: i.id,
              onOpen: director ? () => go({ kind: 'feedItem', id: i.id }) : undefined,
              cells: [
                i.name,
                <span className={low.has(i.id) ? 'chip late' : ''}>{bags(i.quantityKg)}</span>,
                days === null ? 'Not enough records' : plural(days, 'day'),
                i.supplier || '–',
                ...(director ? [money(i.costPerKg * BAG_KG, farm.currency)] : []),
              ],
            }
          })}
        />
      </Panel>
      <Panel title="Feed given" note="Last 30 records">
        <Table
          head={['Date', 'Feed', 'Amount', 'Given to', ...(director ? ['Worth'] : [])]}
          empty="No feed given yet."
          rows={newestFirst(farm.feedRecords)
            .slice(0, 30)
            .map((r) => ({
              key: r.id,
              cells: [
                showDate(r.date),
                farm.feedItems.find((i) => i.id === r.feedId)?.name ?? 'Removed feed',
                bags(r.quantityKg),
                r.group || '–',
                ...(director ? [money(r.cost, farm.currency)] : []),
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
