import { useState } from 'react'
import { useAccess } from './access.ts'
import { addDays, addMonths, besidePeriod, periodOf, showDate, showMonth, todayIso } from './dates.ts'
import type { Period } from './dates.ts'
import type { Job } from './dialogs.tsx'
import { buildDocx } from './docx-export.ts'
import type { FarmData, ReportDoc, SavedReport, Stamped } from './farm-data.ts'
import { newId } from './farm-data.ts'
import { download, fileSafe, plural } from './format.ts'
import { KINDS_SAVED, buildReport, reportId, withoutMoney } from './report.ts'
import { datesToNote, diary, siteName } from './rules.ts'
import type { DiaryLine } from './rules.ts'
import { getFile, sendFile } from './shared.ts'
import { Empty, Panel, Stat, Table } from './ui.tsx'
import type { ViewProps } from './views.tsx'
import { buildXlsxWorkbook } from './xlsx-export.ts'

export function SiteFilter({ farm, site, setSite }: { farm: FarmData; site: string; setSite: (id: string) => void }) {
  if (farm.sites.length < 2) return null
  return (
    <div className="filter sites" role="group" aria-label="Show">
      {[{ id: '', name: 'Both farms' }, ...farm.sites].map((s) => (
        <button key={s.id} aria-pressed={site === s.id} onClick={() => setSite(s.id)}>
          {s.name}
        </button>
      ))}
    </div>
  )
}

const OPENS: Record<string, Job['kind']> = { log: 'log', cycle: 'cycle', health: 'health', move: 'move', sow: 'sow', count: 'count' }

export function Log({ farm, go, site, setSite }: ViewProps) {
  const today = todayIso(),
    [back, setBack] = useState(14),
    [find, setFind] = useState('')
  const seek = find.trim().toLowerCase()
  const lines = diary(farm, { start: seek ? '0000-01-01' : addDays(today, 1 - back), end: today }).filter(
    (l) => (!site || !l.siteId || l.siteId === site) && (!seek || `${l.what} ${l.text} ${l.who} ${l.by}`.toLowerCase().includes(seek)),
  )
  const days = new Map<string, DiaryLine[]>()
  for (const l of lines.slice(0, 400)) days.set(l.date, [...(days.get(l.date) ?? []), l])
  return (
    <>
      <SiteFilter farm={farm} site={site} setSite={setSite} />
      <Panel
        title="Activity log"
        note="Everything recorded, from any page"
        action={
          <button className="main" onClick={() => go({ kind: 'log' })}>
            Log an activity
          </button>
        }
      >
        <div className="filter">
          <input type="search" aria-label="Search the log" placeholder="Search a sow, person or job" value={find} onChange={(e) => setFind(e.target.value)} />
        </div>
        {!lines.length && <Empty>{seek ? 'Nothing matches.' : `Nothing recorded in the last ${back} days.`}</Empty>}
        {[...days].map(([date, list]) => (
          <section className="day" key={date}>
            <h3>{date === today ? 'Today' : showDate(date, today)}</h3>
            <ul className="plain">
              {list.map((l) => (
                <li key={l.key}>
                  <b>{l.what}</b>
                  <span>
                    {l.text}
                    <small>{[siteName(farm, l.siteId), l.who, l.by && !l.who.includes(l.by) && `recorded by ${l.by}`].filter(Boolean).join(', ')}</small>
                  </span>
                  {OPENS[l.from] && (
                    <button aria-label={`Open: ${l.text}`} onClick={() => go({ kind: OPENS[l.from], id: l.id } as Job)}>
                      Open
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        ))}
        {!seek && (
          <div className="row">
            <button onClick={() => setBack(back + 30)}>Show older</button>
          </div>
        )}
      </Panel>
    </>
  )
}

export function Dates({ farm, go, site, setSite }: ViewProps) {
  const today = todayIso(),
    [month, setMonth] = useState(() => addMonths(today, 0)),
    p = periodOf(month, 'month')
  const list = datesToNote(farm, month, today).filter((t) => !site || !t.siteId || t.siteId === site),
    marks = new Map<string, number>()
  for (const t of list) marks.set(t.date, (marks.get(t.date) ?? 0) + 1)
  const blanks = (new Date(`${p.start}T12:00:00`).getDay() + 6) % 7,
    days = Array.from({ length: Number(p.end.slice(8)) }, (_, i) => addDays(p.start, i))
  const routine = farm.reminders.filter((r) => r.repeat !== 'Never' && (!site || !r.siteId || r.siteId === site))
  return (
    <>
      <SiteFilter farm={farm} site={site} setSite={setSite} />
      <Panel
        title={`Dates to note, ${showMonth(month)}`}
        note={plural(list.length, 'date')}
        action={
          <div className="row noprint">
            <button onClick={() => setMonth(addMonths(month, -1))} aria-label="Earlier month">
              ←
            </button>
            <button onClick={() => setMonth(addMonths(month, 1))} aria-label="Later month">
              →
            </button>
            <button className="main" onClick={() => go({ kind: 'reminder' })}>
              Add a date
            </button>
          </div>
        }
      >
        <div className="month" aria-hidden>
          {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => (
            <b key={i}>{d}</b>
          ))}
          {Array.from({ length: blanks }, (_, i) => (
            <i key={`b${i}`} />
          ))}
          {days.map((d) => (
            <span key={d} className={`${marks.has(d) ? 'has' : ''} ${d === today ? 'is' : ''}`}>
              {Number(d.slice(8))}
              {marks.has(d) && <em>{marks.get(d)}</em>}
            </span>
          ))}
        </div>
        <Table
          head={['Date', 'Who', 'What']}
          empty="Nothing planned for this month yet."
          rows={list.map((t) => ({
            key: t.id,
            onOpen: () => go(t.sow ? { kind: 'sow', id: t.sow.id } : { kind: 'reminder', id: t.id.split(':')[1] }),
            cells: [showDate(t.date, today), t.name, t.title],
          }))}
        />
      </Panel>
      {routine.length > 0 && (
        <Panel title="Regular jobs">
          <Table
            head={['Job', 'Repeats', 'For']}
            empty=""
            rows={routine.map((r) => ({
              key: r.id,
              onOpen: () => go({ kind: 'reminder', id: r.id }),
              cells: [r.title, r.repeat, farm.staff.find((s) => s.id === r.staffId)?.name ?? (siteName(farm, r.siteId) || 'Both farms')],
            }))}
          />
        </Panel>
      )}
    </>
  )
}

/* ---------- reports ---------- */

function Report({ doc, notes }: { doc: ReportDoc; notes: string }) {
  return (
    <article className="report">
      <header>
        <img className="logo" src="./logo.svg" alt="" />
        <p>{doc.farm}</p>
        <h1>{doc.title}</h1>
      </header>
      {notes && (
        <section>
          <h2>Directors’ notes</h2>
          {notes.split('\n').map((l, i) => (
            <p key={i}>{l}</p>
          ))}
        </section>
      )}
      {doc.sections.map((s, i) => (
        <section key={i}>
          <h2>{s.title}</h2>
          {s.text?.map((t, k) => <p key={k}>{t}</p>)}
          {s.stats && (
            <div className="stats">
              {s.stats.map((x) => (
                <Stat key={x.label} value={x.value} label={x.label} />
              ))}
            </div>
          )}
          {s.table && <Table head={s.table.head} empty="" rows={s.table.rows.map((r, k) => ({ key: String(k), cells: r }))} />}
        </section>
      ))}
    </article>
  )
}

const wordLogo = () =>
  fetch('./logo.png').then(
    async (r) => (r.ok ? new Uint8Array(await r.arrayBuffer()) : undefined),
    () => undefined,
  )

async function hand(name: string, data: Uint8Array, type: string) {
  const file = new File([data as BlobPart], name, { type })
  // On a phone the share sheet offers WhatsApp, email and Files. On a computer it is a plain download.
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try {
      return await navigator.share({ files: [file], title: name })
    } catch (e) {
      if ((e as Error).name === 'AbortError') return
    }
  }
  download(name, data as BlobPart, type)
}
const sheetsOf = (doc: ReportDoc) => {
  const used = new Set<string>()
  return doc.sections.flatMap((s) => {
    const list = s.table ? [{ headers: s.table.head, rows: s.table.rows }] : s.stats ? [{ headers: ['Measure', 'Value'], rows: s.stats.map((x) => [x.label, x.value]) }] : []
    return list.map((x) => {
      const base = s.title.replace(/[\\/?*[\]:]/g, ' ').slice(0, 28)
      let name = base
      for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base} ${i}`
      used.add(name.toLowerCase())
      return { name, ...x }
    })
  })
}

export function Reports({ farm, change }: ViewProps) {
  const today = todayIso(),
    { shared, director, me } = useAccess(),
    [period, setPeriod] = useState<Period>(() => periodOf(today, 'month')),
    [openId, setOpenId] = useState(''),
    [busy, setBusy] = useState(''),
    [problem, setProblem] = useState('')
  const open = farm.reports.find((r) => r.id === openId),
    fresh = (p: Period) => (director ? buildReport(farm, p, today) : withoutMoney(buildReport(farm, p, today))),
    doc = open?.doc ?? fresh(period),
    mayRemove = (r: SavedReport & Stamped) => director || r.by === me?.name,
    notes = open?.notes ?? '',
    name = `${fileSafe(doc.farm)}-${fileSafe(doc.title)}`
  const saved = [...farm.reports].sort((a, b) => b.date.localeCompare(a.date) || b.savedOn.localeCompare(a.savedOn))
  const move = (by: 1 | -1) => {
    setOpenId('')
    setPeriod(besidePeriod(period, by))
  }
  const store = (made: ReportDoc, p: Period) => {
    const id = reportId(p),
      was = farm.reports.find((r) => r.id === id)
    const next: SavedReport = { id, kind: KINDS_SAVED[p.kind], title: made.title, date: p.end, savedOn: today, notes: was?.notes ?? '', doc: made }
    change((f) => ({ ...f, reports: [next, ...f.reports.filter((r) => r.id !== id)] }), `${made.title}: saved with today’s figures.`)
    setOpenId(id)
  }
  const addFile = async (file?: File) => {
    if (!file) return
    setProblem('')
    setBusy('Sending the file…')
    try {
      const id = newId(),
        parts = await sendFile(id, file)
      const next: SavedReport = { id, kind: 'File', title: file.name.replace(/\.[^.]+$/, ''), date: today, savedOn: today, notes: '', file: { name: file.name, type: file.type, size: file.size, parts } }
      change((f) => ({ ...f, reports: [next, ...f.reports] }), `${file.name} is stored.`)
    } catch (e) {
      setProblem((e as Error).message)
    }
    setBusy('')
  }
  const openFile = async (r: SavedReport) => {
    setProblem('')
    setBusy(`Opening ${r.title}…`)
    try {
      await hand(r.file!.name, await getFile(r.id, r.file!.parts), r.file!.type || 'application/octet-stream')
    } catch (e) {
      setProblem((e as Error).message)
    }
    setBusy('')
  }
  const remove = (r: SavedReport) => {
    change((f) => ({ ...f, reports: f.reports.filter((x) => x.id !== r.id), doneSteps: [...f.doneSteps, `report:${r.id}`] }), `${r.title} removed.`)
    setOpenId('')
  }
  return (
    <>
      <div className="noprint">
        <Panel
          title="Saved reports"
          note="Weekly, monthly and yearly reports are written and saved here by themselves"
          action={
            shared && (
              <label className="file">
                Add a file
                <input
                  type="file"
                  accept=".pdf,.doc,.docx,.xls,.xlsx,image/*"
                  onChange={(e) => {
                    void addFile(e.target.files?.[0])
                    e.target.value = ''
                  }}
                />
              </label>
            )
          }
        >
          {busy && <p className="lead">{busy}</p>}
          {problem && (
            <p className="problem" role="alert">
              {problem}
            </p>
          )}
          {saved.length ? (
            <ul className="plain scroll">
              {saved.map((r) => (
                <li key={r.id}>
                  <b>{r.title}</b>
                  <span>
                    {r.kind === 'File' ? 'File, added' : 'Saved'} {showDate(r.savedOn, today)}
                  </span>
                  <button aria-pressed={r.id === openId} onClick={() => (r.file ? void openFile(r) : setOpenId(r.id === openId ? '' : r.id))}>
                    {r.id === openId ? 'Close' : 'Open'}
                  </button>
                  {r.file && mayRemove(r) && (
                    <button className="danger" onClick={() => remove(r)}>
                      Remove
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <Empty>No reports saved yet.</Empty>
          )}
        </Panel>
      </div>
      <div className="reportbar">
        {open ? (
          <div className="row">
            <button onClick={() => setOpenId('')}>← Live report</button>
            <button onClick={() => {
                const p: Period = { kind: open.kind === 'Weekly' ? 'week' : open.kind === 'Yearly' ? 'year' : 'month', start: doc.start, end: doc.end }
                store(fresh(p), p)
              }}>
              Update the figures
            </button>
            {mayRemove(open) && (
              <button className="danger" onClick={() => remove(open)}>
                Remove
              </button>
            )}
          </div>
        ) : (
          <div className="filter">
            <button aria-pressed={period.kind === 'week'} onClick={() => setPeriod(periodOf(period.end < today ? period.end : today, 'week'))}>
              Week
            </button>
            <button aria-pressed={period.kind === 'month'} onClick={() => setPeriod(periodOf(period.kind === 'year' ? (period.end < today ? period.end : today) : period.start, 'month'))}>
              Month
            </button>
            <button aria-pressed={period.kind === 'year'} onClick={() => setPeriod(periodOf(period.start, 'year'))}>
              Year
            </button>
            <button onClick={() => move(-1)} aria-label="Earlier">
              ←
            </button>
            <button onClick={() => move(1)} aria-label="Later" disabled={period.end >= today}>
              →
            </button>
            <button onClick={() => store(doc, period)}>Save this report</button>
          </div>
        )}
        <div className="row">
          <button onClick={() => void wordLogo().then((logo) => hand(`${name}.docx`, buildDocx(doc, notes, logo), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'))}>Word</button>
          <button onClick={() => void hand(`${name}.xlsx`, new Uint8Array(buildXlsxWorkbook(sheetsOf(doc))), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')}>
            Excel
          </button>
          <button className="main" onClick={() => window.print()}>
            Print or PDF
          </button>
        </div>
      </div>
      {open && (
        <form
          className="panel noprint"
          key={open.id + open.notes}
          onSubmit={(e) => {
            e.preventDefault()
            const text = String(new FormData(e.currentTarget).get('notes')).trim()
            change((f) => ({ ...f, reports: f.reports.map((r) => (r.id === open.id ? { ...r, notes: text } : r)) }), 'Notes saved in the report.')
          }}
        >
          <label className="notes">
            <span>Notes, shown at the top of the report. The directors and the farm manager see them.</span>
            <textarea name="notes" rows={3} maxLength={5000} defaultValue={open.notes} />
          </label>
          <button>Save notes</button>
        </form>
      )}
      <Report doc={doc} notes={notes} />
    </>
  )
}
