import {
  AlarmClock,
  Baby,
  Banknote,
  CalendarCheck,
  ClipboardList,
  Menu,
  NotebookPen,
  PiggyBank,
  Plus,
  Settings as Gear,
  Syringe,
  Users,
  Wheat,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Join } from './Join.tsx'
import { Alerts, Team } from './Team.tsx'
import { AccessContext } from './access.ts'
import { Settings, SowCardButton } from './Settings.tsx'
import { saveBackup } from './backup.ts'
import { JobDialog } from './dialogs.tsx'
import type { Job } from './dialogs.tsx'
import { daysBetween, showDate, todayIso } from './dates.ts'
import { exampleFarm } from './example.ts'
import { createEmptyFarm, isEmptyFarm, loadFarm, storeFarm } from './farm-data.ts'
import type { FarmData } from './farm-data.ts'
import { Dates, Log, Reports } from './farm-views.tsx'
import { bringIn } from './sync.ts'
import { reportFor, reportId, reportsDue } from './report.ts'
import { workFor } from './rules.ts'
import { useUpdate } from './update.ts'
import { canAlert, isApple, isInstalled, useSharedFarm } from './shared.ts'
import { Feed, Health, Herd, Money, Sows, Today } from './views.tsx'

const SECTIONS = [
  { id: 'today', label: 'Today', icon: CalendarCheck },
  { id: 'log', label: 'Log', icon: NotebookPen },
  { id: 'dates', label: 'Dates', icon: AlarmClock },
  { id: 'sows', label: 'Sows', icon: Baby },
  { id: 'herd', label: 'Herd', icon: PiggyBank },
  { id: 'health', label: 'Health', icon: Syringe },
  { id: 'feed', label: 'Feed', icon: Wheat },
  { id: 'money', label: 'Money', icon: Banknote },
  { id: 'reports', label: 'Reports', icon: ClipboardList },
  { id: 'team', label: 'Team', icon: Users },
  { id: 'settings', label: 'Settings', icon: Gear },
] as const

export default function PigFarmApp() {
  const [first] = useState(loadFarm),
    [mine, setMine] = useState(first.farm),
    [site, setSite] = useState<string | null>(null),
    [section, setSection] = useState('today'),
    [job, setJob] = useState<Job | null>(null),
    [more, setMore] = useState(false)
  const [notice, setNotice] = useState<{ text: string; undo?: () => void } | null>(
    first.problem
      ? { text: `${first.problem} It has been set aside in this browser, not deleted. Open your last backup from Settings.` }
      : null,
  )

  const update = useUpdate()
  const tell = useCallback((text: string) => setNotice({ text }), [])
  const cloud = useSharedFarm(!isEmptyFarm(first.farm) && !first.farm.isExample, tell)
  const inStep = cloud.mode === 'shared',
    farm = inStep ? cloud.farm : mine,
    director = !inStep || cloud.me?.role === 'Director',
    leads = director || cloud.me?.role === 'Manager',
    share = cloud.change

  const change = useCallback(
    (update: (farm: FarmData) => FarmData, message: string) => {
      if (inStep) return setNotice({ text: message, undo: share(update) })
      const next = update(mine)
      setMine(next)
      const undo = () => {
        setMine(mine)
        try {
          storeFarm(mine)
        } catch {
          setNotice({ text: 'Could not save. Save a backup from Settings.' })
        }
      }
      try {
        storeFarm(next)
        setNotice({ text: message, undo })
      } catch {
        setNotice({ text: 'This device is out of space, so the last change was NOT saved. Save a backup from Settings now.', undo })
      }
    },
    [inStep, share, mine],
  )
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null), 10_000)
    return () => clearTimeout(timer)
  }, [notice])
  const askAlerts = canAlert() && Notification.permission === 'default' && (!isApple() || isInstalled())
  const show = (id: string) => {
    setSection(id)
    setMore(false)
    window.scrollTo(0, 0)
  }

  const today = todayIso(),
    access = useMemo(() => ({ shared: inStep, director, leads, me: cloud.me }), [inStep, director, leads, cloud.me]),
    empty = isEmptyFarm(farm),
    looking = farm.sites.some((s) => s.id === (site ?? cloud.me?.siteId)) ? (site ?? cloud.me?.siteId ?? '') : '',
    props = { farm, go: setJob, change, show, site: looking, setSite },
    sections = SECTIONS.filter((s) => s.id === 'money' ? director : s.id === 'reports' ? leads : true),
    View = { today: Today, log: Log, dates: Dates, sows: Sows, herd: Herd, health: Health, feed: Feed, money: Money, reports: Reports, team: Team }[
      sections.some((s) => s.id === section) ? section : 'today'
    ]

  // The server writes each report in the night after a week, month or year ends. If it could not, a director's phone does it here.
  const settled = inStep ? cloud.synced && !cloud.offline : cloud.mode === 'local' && !farm.isExample
  useEffect(() => {
    if (!settled || !director) return
    const missing = reportsDue(today).filter((p) => !farm.reports.some((r) => r.id === reportId(p)) && !farm.doneSteps.includes(`report:${reportId(p)}`)),
      report = missing.map((p) => reportFor(farm, p, today)).find((r) => r !== null)
    // The report has to reach the shared farm, which is outside React.
    // oxlint-disable-next-line react/set-state-in-effect
    if (report) change((f) => ({ ...f, reports: [report, ...f.reports] }), `${report.title} is ready under Reports.`)
  }, [settled, director, farm, today, change])

  useEffect(() => {
    const work = workFor(farm, today),
      jobs = work.late.length + work.today.length
    void (navigator as { setAppBadge?: (n: number) => Promise<void> }).setAppBadge?.(jobs).catch(() => undefined)
  }, [farm, today])

  const news = update && (
    <div className="banner">
      <p>
        <b>A new version of the app is ready.</b> Your records stay as they are.
      </p>
      <button onClick={() => location.reload()}>Update now</button>
    </div>
  )
  if (cloud.mode === 'checking') return <p className="opening">Opening the farm…</p>
  if (cloud.mode === 'join')
    return (
      <main>
        {news}
        <Join
          problem={cloud.problem}
          join={cloud.join}
          example={() => {
            setMine(exampleFarm(today))
            cloud.go('local')
          }}
        />
      </main>
    )
  const backupDue =
    !inStep && !empty && !farm.isExample && section === 'today' && (!farm.lastBackup || daysBetween(farm.lastBackup, today) >= 7)
  return (
    <AccessContext value={access}>
      <header className="top">
        <div>
          <img className="mark" src="./mark.svg" alt="" />
          <b>{farm.farmName}</b>
          {inStep && (cloud.waiting > 0 || cloud.offline) && (
            <button className="signal" onClick={() => void cloud.sync()} aria-label={`${cloud.offline ? 'No signal' : 'Sending'}, ${cloud.waiting} waiting. Send now`}>
              {cloud.offline ? 'Offline' : 'Sending'}
              {cloud.waiting > 0 && ` (${cloud.waiting})`}
            </button>
          )}
        </div>
        <button className="record" onClick={() => setJob({ kind: 'menu' })}>
          <Plus size={20} aria-hidden /> Record
        </button>
      </header>
      <nav className={more ? 'more' : ''} aria-label="Sections">
        {sections.map(({ id, label, icon: Icon }, i) => (
          <button
            key={id}
            className={i > 3 ? 'extra' : ''}
            aria-current={section === id ? 'page' : undefined}
            onClick={() => show(id)}
          >
            <Icon size={20} aria-hidden />
            {label}
          </button>
        ))}
        <button className="moretoggle" aria-expanded={more} onClick={() => {
            setMore(!more)
            setNotice(null)
          }}
        >
          <Menu size={20} aria-hidden />
          More
        </button>
      </nav>
      <main>
        {news}
        {farm.isExample && (
          <div className="banner">
            <p>
              <b>Example farm.</b> Try anything. Nothing here is real.
            </p>
            {cloud.available ? (
              <button
                onClick={() => {
                  setMine(createEmptyFarm())
                  cloud.go('join')
                }}
              >
                Back to my code
              </button>
            ) : (
              <button onClick={() => change(() => createEmptyFarm(), 'Ready for your own farm.')}>Start my own farm</button>
            )}
          </div>
        )}
        {backupDue && (
          <div className="banner">
            <p>
              <b>{farm.lastBackup ? `Last backup: ${showDate(farm.lastBackup)}.` : 'No backup yet.'}</b> Your records are only on
              this device.
            </p>
            <button onClick={() => saveBackup(farm, change)}>Save a backup</button>
          </div>
        )}
        {inStep && director && !isEmptyFarm(mine) && !mine.isExample && (
          <div className="banner">
            <p>
              <b>This phone has older records of its own.</b> Add them to the shared farm? Nothing already shared is removed.
            </p>
            <button
              onClick={() => {
                change((f) => bringIn(f, mine), 'Records added to the shared farm.')
                setMine(createEmptyFarm())
                storeFarm(createEmptyFarm())
              }}
            >
              Add them
            </button>
          </div>
        )}
        {!inStep && cloud.available && !farm.isExample && (
          <div className="banner">
            <p>
              <b>These records are only on this phone.</b> Join the shared farm to bring them along.
            </p>
            <button onClick={() => cloud.go('join')}>Enter my code</button>
          </div>
        )}
        {inStep && section === 'today' && askAlerts && (
          <div className="banner">
            <p>
              <b>Be told each morning what has to be done.</b> Notifications are off on this phone.
            </p>
            <button onClick={() => show('settings')}>Turn them on</button>
          </div>
        )}
        {section === 'settings' ? (
          <Settings farm={farm} change={change} leave={cloud.leave} waiting={cloud.waiting}>
            {inStep && <Alerts hour={farm.notifyHour} />}
          </Settings>
        ) : empty && section === 'today' && director ? (
          <section className="welcome">
            <h1>Welcome to your farm book</h1>
            <p>
              Record matings, farrowings, treatments, feed and sales. The app tells you what to do each day and writes your
              reports.
            </p>
            <div className="row">
              <button className="main" onClick={() => setJob({ kind: 'pig' })}>
                Add my first sow
              </button>
              {!inStep && (
                <button onClick={() => change(() => exampleFarm(today), 'This is an example farm. Nothing in it is real.')}>
                  Look around an example farm
                </button>
              )}
            </div>
            <h2>Already keep sow cards in Excel?</h2>
            <p>Bring them all in at once. The file is read on this phone.</p>
            <SowCardButton farm={farm} change={change} />
          </section>
        ) : (
          View && <View {...props} />
        )}
      </main>
      {job && <JobDialog key={JSON.stringify(job)} farm={farm} job={job} go={setJob} change={change} />}
      {notice && (
        <div className="toast" role="status">
          <p>{notice.text}</p>
          {notice.undo && <button
              onClick={() => {
                notice.undo!()
                setNotice({ text: 'Undone.' })
              }}
            >
              Undo
            </button>}
          <button onClick={() => setNotice(null)} aria-label="Dismiss">
            ✕
          </button>
        </div>
      )}
    </AccessContext>
  )
}
