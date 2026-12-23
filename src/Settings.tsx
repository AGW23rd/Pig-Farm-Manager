import { useState } from 'react'
import type { ReactNode } from 'react'
import { InstallHelp } from './Join.tsx'
import { useAccess } from './access.ts'
import { VERSION } from './update.ts'
import { bringIn } from './sync.ts'
import { showDate, todayIso } from './dates.ts'
import { createEmptyFarm, isEmptyFarm, newId, readFarm } from './farm-data.ts'
import type { FarmData, Site } from './farm-data.ts'
import { isInstalled } from './shared.ts'
import { exampleFarm } from './example.ts'
import { saveBackup } from './backup.ts'
import { plural } from './format.ts'
import { countTotal } from './rules.ts'
import { mergeSowCards, parseSowCards, stockAsCounts } from './sowcard-import.ts'
import type { SowCardImport } from './sowcard-import.ts'
import { Day, Dialog, Form, Num, Panel, Pick, Text } from './ui.tsx'
import type { Change } from './dialogs.tsx'

/** Choose a sow-card workbook, see what was found, and only then add it. */
export function SowCardButton({ farm, change }: { farm: FarmData; change: Change }) {
  const [found, setFound] = useState<SowCardImport | null>(null),
    [problem, setProblem] = useState(''),
    today = todayIso()
  const read = async (file?: File) => {
    if (!file) return
    setProblem('')
    try {
      setFound(parseSowCards(new Uint8Array(await file.arrayBuffer()), file.name))
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'The file could not be read.')
    }
  }
  const counts = found && stockAsCounts(found.stock),
    total = counts ? countTotal({ id: '', date: '', notes: '', counts }) : 0,
    cycles = found?.cards.reduce((n, c) => n + c.cycles.length, 0) ?? 0
  return (
    <>
      <label className="file main">
        Choose sow-card file
        <input
          type="file"
          accept=".xlsx"
          onChange={(e) => {
            void read(e.target.files?.[0])
            e.target.value = ''
          }}
        />
      </label>
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
      {found && counts && (
        <Dialog title={`Found ${plural(found.cards.length, 'sow')}`} onClose={() => setFound(null)}>
          <p className="lead">
            {plural(cycles, 'breeding record')} in {found.sourceFile}. Anything you typed in the app is kept; only blanks are
            filled.
          </p>
          {found.warnings.length > 0 && (
            <>
              <h3>{plural(found.warnings.length, 'thing')} to check in the file</h3>
              <ul className="plain scroll">
                {found.warnings.map((w, i) => (
                  <li key={i}>
                    <b>{w.sheet}</b>
                    <span>{w.text}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          <Form
            save="Add to my farm"
            onSave={(v) => {
              const base = farm.isExample ? createEmptyFarm() : farm,
                { farm: next, summary: s } = mergeSowCards(base, found, new Date().toISOString())
              if (v.stockDate)
                next.headCounts = [
                  { id: newId(), date: v.stockDate, counts, notes: `From ${found.sourceFile}` },
                  ...next.headCounts,
                ]
              delete next.importSnapshot
              change(
                () => next,
                `Added ${plural(s.newSows, 'new sow')} and ${plural(s.newCycles, 'breeding record')}; updated ${plural(s.updatedSows, 'sow')}.`,
              )
              setFound(null)
            }}
          >
            {total > 0 && (
              <Day
                label={`The stock sheet counts ${total} pigs. Counted on`}
                name="stockDate"
                max={today}
                hint="Leave empty to skip the head count"
                wide
              />
            )}
          </Form>
        </Dialog>
      )}
    </>
  )
}

export function Settings({
  farm,
  change,
  leave,
  waiting,
  children,
}: {
  farm: FarmData
  change: Change
  leave: () => Promise<void>
  waiting: number
  children?: ReactNode
}) {
  const { shared, director, me } = useAccess(),
    [leaving, setLeaving] = useState(false),
    [erase, setErase] = useState(false),
    [restore, setRestore] = useState<FarmData | null>(null),
    [problem, setProblem] = useState('')
  const open = async (file?: File) => {
    if (!file) return
    setProblem('')
    try {
      setRestore(readFarm(JSON.parse(await file.text())))
    } catch (e) {
      setProblem(e instanceof SyntaxError ? 'This is not a farm backup.' : (e as Error).message)
    }
  }
  const adds = shared || restore?.recordsOnly
  return (
    <div className="columns">
      <div>
        {children}
        {!isInstalled() && (
          <Panel title="Install">
            <InstallHelp />
          </Panel>
        )}
        {shared && (
          <Panel title={me?.name ?? 'This phone'} note={me?.role}>
            <p className="lead">
              {waiting ? `${plural(waiting, 'change')} on this phone still ${waiting === 1 ? 'has' : 'have'} to be sent.` : 'Everything on this phone has been sent.'}
            </p>
            <button className="danger" onClick={() => setLeaving(true)}>
              Sign out this phone
            </button>
          </Panel>
        )}
        {director && <Panel title="Backup" note={farm.lastBackup ? `Last saved ${showDate(farm.lastBackup)}` : 'Never saved here'}>
          <p className="lead">
            {shared
              ? 'The records are kept on the shared farm, so a lost phone loses nothing. Save a copy of your own once a month as well.'
              : 'Your records live only in this browser on this device. Clearing the browser or losing the phone loses them, so save a backup every week. To move to another device, save here and open it there.'}
          </p>
          <div className="row">
            <button className="main" onClick={() => saveBackup(farm, change)}>
              Save a backup
            </button>
            <label className="file">
              Open a backup
              <input
                type="file"
                accept=".json,application/json"
                onChange={(e) => {
                  void open(e.target.files?.[0])
                  e.target.value = ''
                }}
              />
            </label>
          </div>
          {problem && (
            <p className="problem" role="alert">
              {problem}
            </p>
          )}
        </Panel>}
        {director && <Panel title="Sow cards" note="Read your Excel sow cards into the app">
          <p className="lead">
            The file is read on this device and is not sent anywhere. You can bring in an updated file again later.
          </p>
          <SowCardButton farm={farm} change={change} />
        </Panel>}
        {!shared && <Panel title="Start again">
          <div className="row">
            {isEmptyFarm(farm) && (
              <button onClick={() => change(() => exampleFarm(todayIso()), 'This is an example farm. Nothing in it is real.')}>
                Open the example farm
              </button>
            )}
            <button className="danger" onClick={() => setErase(true)}>
              Erase everything
            </button>
          </div>
        </Panel>}
      </div>
      {director && <div>
        <Panel title="Farm">
          <Form
            key={farm.farmName + farm.currency + farm.notifyHour}
            onSave={(v) => change((f) => ({ ...f, farmName: v.farmName, currency: v.currency, notifyHour: Number(v.notifyHour) }), 'Farm details saved.')}
          >
            <Text label="Farm name" name="farmName" value={farm.farmName} required wide />
            <Pick
              label="Currency"
              name="currency"
              value={farm.currency}
              options={[...new Set(['SZL', 'ZAR', 'BWP', 'MZN', 'NAD', 'LSL', 'ZMW', 'KES', 'USD', farm.currency])]}
            />
            <Pick
              label="Morning notification"
              name="notifyHour"
              value={String(farm.notifyHour)}
              options={[4, 5, 6, 7, 8, 9].map((h) => ({ value: String(h), label: `${h}:00` }))}
            />
          </Form>
        </Panel>
        <Panel title="Quote of the day" note="Shown on Today, and with the morning notification">
          <form
            key={farm.quotes.join()}
            onSubmit={(e) => {
              e.preventDefault()
              const lines = String(new FormData(e.currentTarget).get('quotes')).split('\n')
              change((f) => ({ ...f, quotes: lines.map((l) => l.trim().slice(0, 200)).filter(Boolean).slice(0, 100) }), 'Quotes saved.')
            }}
          >
            <label className="notes">
              <span>Your own, one on each line. They take turns with the app’s.</span>
              <textarea name="quotes" rows={4} defaultValue={farm.quotes.join('\n')} />
            </label>
            <button>Save quotes</button>
          </form>
        </Panel>
        <Panel title="Places" note="One business, more than one farm">
          <Form
            key={JSON.stringify(farm.sites)}
            onSave={(v) =>
              change(
                (f) => ({
                  ...f,
                  sites: [
                    ...f.sites.map((s) => ({ ...s, name: v[`name-${s.id}`], use: v[`use-${s.id}`] as Site['use'] })),
                    ...(v.newName ? [{ id: newId(), name: v.newName, use: v.newUse as Site['use'] }] : []),
                  ],
                }),
                'Places saved.',
              )
            }
          >
            {farm.sites.map((s) => (
              <div className="place wide" key={s.id}>
                <Text label="Farm" name={`name-${s.id}`} value={s.name} required />
                <Pick label="Used for" name={`use-${s.id}`} value={s.use} options={['Breeding', 'Growing']} />
              </div>
            ))}
            <div className="place wide">
              <Text label={farm.sites.length ? 'Add another farm' : 'Name of the first farm'} name="newName" />
              <Pick label="Used for" name="newUse" value={farm.sites.length ? 'Growing' : 'Breeding'} options={['Breeding', 'Growing']} />
            </div>
          </Form>
        </Panel>
        <Panel title="Sow routine" note="Days after mating. These make your job list.">
          <Form
            key={JSON.stringify(farm.protocol)}
            onSave={(v) =>
              change(
                (f) => ({
                  ...f,
                  protocol: {
                    gestationDays: Number(v.gestationDays),
                    weaningDays: Number(v.weaningDays),
                    heatAfterWeaningDays: Number(v.heatAfterWeaningDays),
                    steps: f.protocol.steps.map((s) => ({ ...s, label: v[`label-${s.id}`], day: Number(v[`day-${s.id}`]) })),
                  },
                }),
                'Sow routine saved.',
              )
            }
          >
            {farm.protocol.steps.map((s) => (
              <div className="step wide" key={s.id}>
                <Text label="Step" name={`label-${s.id}`} value={s.label} required />
                <Num label="Day" name={`day-${s.id}`} value={s.day} max={113} required />
              </div>
            ))}
            <Num
              label="Farrowing, days after mating"
              name="gestationDays"
              value={farm.protocol.gestationDays}
              min={110}
              max={120}
              required
            />
            <Num
              label="Weaning, days after farrowing"
              name="weaningDays"
              value={farm.protocol.weaningDays}
              min={14}
              max={70}
              required
            />
            <Num
              label="Watch for heat, days after weaning"
              name="heatAfterWeaningDays"
              value={farm.protocol.heatAfterWeaningDays}
              max={30}
              required
            />
          </Form>
          <p className="lead">Set a step to day 0 to hide it. Follow your vet’s advice for vaccine days.</p>
        </Panel>
      </div>}
      {restore && (
        <Dialog title="Open this backup?" onClose={() => setRestore(null)}>
          <p className="lead">
            {restore.farmName}: {plural(restore.pigs.length, 'animal')}, {plural(restore.breeding.length, 'breeding record')},{' '}
            {plural(restore.transactions.length, 'money entry', 'money entries')}
            {restore.lastBackup && `, saved ${showDate(restore.lastBackup)}`}. {adds ? 'Its records are added to the farm. Nothing already there is removed, and sows already there are not repeated.' : 'It replaces what is in the app now.'}
          </p>
          <footer>
            <button
              className="main"
              onClick={() => {
                change((f) => (adds ? bringIn(f, restore) : restore), adds ? 'Records added.' : 'Backup opened.')
                setRestore(null)
              }}
            >
              {adds ? `Add to the ${shared ? 'shared ' : ''}farm` : 'Replace my records'}
            </button>
          </footer>
        </Dialog>
      )}
      <p className="lead">App version: {VERSION}</p>
      {leaving && (
        <Dialog title="Sign out this phone?" onClose={() => setLeaving(false)}>
          <p className="lead">
            {waiting > 0 && <b>{plural(waiting, 'change')} not sent yet will be lost. </b>}
            The records are removed from this phone. You need a new code from a director to come back.
          </p>
          <footer>
            <button onClick={() => setLeaving(false)}>Stay</button>
            <button className="danger" onClick={() => void leave()}>
              Sign out
            </button>
          </footer>
        </Dialog>
      )}
      {erase && (
        <Dialog title="Erase everything?" onClose={() => setErase(false)}>
          <p className="lead">
            This removes every record for {farm.farmName} from this device. Save a backup first if you may need them.
          </p>
          <footer>
            <button onClick={() => saveBackup(farm, change)}>Save a backup first</button>
            <button
              className="danger"
              onClick={() => {
                change(() => createEmptyFarm(), 'All records erased.')
                setErase(false)
              }}
            >
              Erase
            </button>
          </footer>
        </Dialog>
      )}
    </div>
  )
}
