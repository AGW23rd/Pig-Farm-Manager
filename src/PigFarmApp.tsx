import {
  Baby,
  Banknote,
  CalendarCheck,
  ClipboardList,
  Menu,
  PiggyBank,
  Plus,
  Settings as Gear,
  Syringe,
  Wheat,
} from 'lucide-react'
import { useCallback, useState } from 'react'
import { Settings, SowCardButton } from './Settings.tsx'
import { saveBackup } from './backup.ts'
import { JobDialog } from './dialogs.tsx'
import type { Job } from './dialogs.tsx'
import { daysBetween, showDate, todayIso } from './dates.ts'
import { exampleFarm } from './example.ts'
import { createEmptyFarm, isEmptyFarm, loadFarm, storeFarm } from './farm-data.ts'
import type { FarmData } from './farm-data.ts'
import { Feed, Health, Herd, Money, Reports, Sows, Today } from './views.tsx'

const SECTIONS = [
  { id: 'today', label: 'Today', icon: CalendarCheck },
  { id: 'sows', label: 'Sows', icon: Baby },
  { id: 'herd', label: 'Herd', icon: PiggyBank },
  { id: 'health', label: 'Health', icon: Syringe },
  { id: 'feed', label: 'Feed', icon: Wheat },
  { id: 'money', label: 'Money', icon: Banknote },
  { id: 'reports', label: 'Reports', icon: ClipboardList },
  { id: 'settings', label: 'Settings', icon: Gear },
] as const

export default function PigFarmApp() {
  const [first] = useState(loadFarm),
    [farm, setFarm] = useState(first.farm),
    [section, setSection] = useState('today'),
    [job, setJob] = useState<Job | null>(null),
    [more, setMore] = useState(false)
  const [notice, setNotice] = useState<{ text: string; undo?: FarmData } | null>(
    first.problem
      ? { text: `${first.problem} It has been set aside in this browser, not deleted. Open your last backup from Settings.` }
      : null,
  )

  const change = useCallback(
    (update: (farm: FarmData) => FarmData, message: string) => {
      const next = update(farm)
      setFarm(next)
      try {
        storeFarm(next)
        setNotice({ text: message, undo: farm })
      } catch {
        setNotice({
          text: 'This device is out of space, so the last change was NOT saved. Save a backup from Settings now.',
          undo: farm,
        })
      }
    },
    [farm],
  )
  const undo = (before: FarmData) => {
    setFarm(before)
    try {
      storeFarm(before)
      setNotice({ text: 'Undone.' })
    } catch {
      setNotice({ text: 'Could not save. Save a backup from Settings.' })
    }
  }
  const show = (id: string) => {
    setSection(id)
    setMore(false)
    window.scrollTo(0, 0)
  }

  const today = todayIso(),
    empty = isEmptyFarm(farm),
    props = { farm, go: setJob, change, show },
    View = { today: Today, sows: Sows, herd: Herd, health: Health, feed: Feed, money: Money, reports: Reports }[section]
  const backupDue =
    !empty && !farm.isExample && section === 'today' && (!farm.lastBackup || daysBetween(farm.lastBackup, today) >= 7)
  return (
    <>
      <header className="top">
        <div>
          <PiggyBank size={26} aria-hidden />
          <b>{farm.farmName}</b>
        </div>
        <button className="record" onClick={() => setJob({ kind: 'menu' })}>
          <Plus size={20} aria-hidden /> Record
        </button>
      </header>
      <nav className={more ? 'more' : ''} aria-label="Sections">
        {SECTIONS.map(({ id, label, icon: Icon }, i) => (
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
        <button className="moretoggle" aria-expanded={more} onClick={() => setMore(!more)}>
          <Menu size={20} aria-hidden />
          More
        </button>
      </nav>
      <main>
        {farm.isExample && (
          <div className="banner">
            <p>
              <b>Example farm.</b> Try anything. Nothing here is real.
            </p>
            <button onClick={() => change(() => createEmptyFarm(), 'Ready for your own farm.')}>Start my own farm</button>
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
        {section === 'settings' ? (
          <Settings farm={farm} change={change} />
        ) : empty && section === 'today' ? (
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
              <button onClick={() => change(() => exampleFarm(today), 'This is an example farm. Nothing in it is real.')}>
                Look around an example farm
              </button>
            </div>
            <h2>Already keep sow cards in Excel?</h2>
            <p>Bring them all in at once. The file stays on this device.</p>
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
          {notice.undo && <button onClick={() => undo(notice.undo!)}>Undo</button>}
          <button onClick={() => setNotice(null)} aria-label="Dismiss">
            ✕
          </button>
        </div>
      )}
    </>
  )
}
