import { useCallback, useEffect, useState } from 'react'
import { useAccess } from './access.ts'
import { showDate } from './dates.ts'
import { SitePick } from './farm-dialogs.tsx'
import type { FarmData } from './farm-data.ts'
import { siteName } from './rules.ts'
import { alertsAreOn, alertsOff, alertsOn, api, canAlert, isApple, isInstalled } from './shared.ts'
import type { Me } from './shared.ts'
import { Dialog, Empty, Form, Panel, Pick, Table, Text } from './ui.tsx'
import type { ViewProps } from './views.tsx'

type Person = Me & { phones: number; alerts: number; seen: string | null }
const TITLES = { Director: 'Director', Manager: 'Farm manager', Worker: 'Farm assistant' }
type Invite = { name: string; code: string }

function InviteCode({ invite, onClose }: { invite: Invite; onClose: () => void }) {
  const [copied, setCopied] = useState(false),
    link = `${location.origin}${location.pathname}#code=${invite.code}`
  const text = `AMS AgriPro farm app. Open ${link} on your phone and put it on your Home Screen. Your code is ${invite.code}. It works once, for 7 days, and is only for ${invite.name}.`
  return (
    <Dialog title={`Code for ${invite.name}`} onClose={onClose}>
      <p className="code">{invite.code}</p>
      <p className="lead">It works once and lasts 7 days. Send it only to {invite.name}, because it opens the farm’s records. You will not see it again.</p>
      <div className="row">
        <a className="button main" href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">
          Send by WhatsApp
        </a>
        <button
          onClick={() =>
            void navigator.clipboard.writeText(text).then(
              () => setCopied(true),
              () => undefined,
            )
          }
        >
          {copied ? 'Copied' : 'Copy the message'}
        </button>
      </div>
    </Dialog>
  )
}

function Phones({ farm }: { farm: FarmData }) {
  const { me } = useAccess(),
    [people, setPeople] = useState<Person[] | null>(null),
    [problem, setProblem] = useState(''),
    [adding, setAdding] = useState(false),
    [invite, setInvite] = useState<Invite | null>(null),
    [changing, setChanging] = useState<Person | null>(null),
    [removing, setRemoving] = useState<Person | null>(null)
  const load = useCallback(
    () =>
      api<{ people: Person[] }>('GET', 'people').then(
        (r) => {
          setPeople(r.people)
          setProblem('')
        },
        (e: Error) => setProblem(e.message),
      ),
    [],
  )
  useEffect(() => void load(), [load])
  const attempt = async (work: () => Promise<void>) => {
    setProblem('')
    try {
      await work()
      await load()
    } catch (e) {
      setProblem((e as Error).message)
    }
  }
  return (
    <Panel
      title="Who has the app"
      note="Directors see everything. The farm manager sees everything except money. Farm assistants see jobs and records, but not money or reports."
      action={
        <button className="main" onClick={() => setAdding(true)}>
          Invite someone
        </button>
      }
    >
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
      {!people && !problem && <Empty>Looking…</Empty>}
      <ul className="plain">
        {people?.map((p) => (
          <li key={p.id}>
            <b>{p.name}</b>
            <span>
              {TITLES[p.role]}
              {p.siteId && `, ${siteName(farm, p.siteId)}`}
              <small>
                {p.phones ? `Last used ${showDate((p.seen ?? '').slice(0, 10))}. Notifications ${p.alerts ? 'on' : 'off'}.` : 'Has not joined yet.'}
              </small>
            </span>
            <button onClick={() => void attempt(async () => setInvite({ name: p.name, code: (await api<{ code: string }>('POST', `people/${p.id}/code`)).code }))}>New code</button>
            {p.id !== me?.id && <button onClick={() => setChanging(p)}>Change role</button>}
            {p.id !== me?.id && (
              <button className="danger" onClick={() => setRemoving(p)}>
                Remove
              </button>
            )}
          </li>
        ))}
      </ul>
      {adding && (
        <Dialog title="Invite someone" onClose={() => setAdding(false)}>
          <Form
            save="Make a code"
            onSave={(v) =>
              void attempt(async () => {
                setAdding(false)
                const worker = farm.staff.find((s) => s.id === v.staffId)
                const { code } = await api<{ code: string }>('POST', 'people', { name: v.name, role: v.role, staffId: v.staffId, siteId: v.siteId || (v.role === 'Worker' ? worker?.siteId : '') })
                setInvite({ name: v.name, code })
              })
            }
          >
            <Text label="Name" name="name" required list={farm.staff.map((s) => s.name)} />
            <Pick
              label="They are a"
              name="role"
              options={[
                { value: 'Director', label: 'Director' },
                { value: 'Manager', label: 'Farm manager' },
                { value: 'Worker', label: 'Farm assistant' },
              ]}
            />
            <Pick label="Same person as" name="staffId" options={[{ value: '', label: 'Not on the staff list' }, ...farm.staff.map((s) => ({ value: s.id, label: s.name }))]} hint="For farm staff, so their own reminders reach them" />
            <SitePick farm={farm} value="" any="Both farms" label="Gets jobs for" />
          </Form>
        </Dialog>
      )}
      {invite && <InviteCode invite={invite} onClose={() => setInvite(null)} />}
      {changing && (
        <Dialog title={`What is ${changing.name}?`} onClose={() => setChanging(null)}>
          <Form
            save="Save"
            onSave={(v) =>
              void attempt(async () => {
                const id = changing.id
                setChanging(null)
                await api('POST', `people/${id}/role`, { role: v.role })
              })
            }
          >
            <Pick
              label="They are a"
              name="role"
              value={changing.role}
              options={[
                { value: 'Director', label: 'Director: sees everything' },
                { value: 'Manager', label: 'Farm manager: everything except money' },
                { value: 'Worker', label: 'Farm assistant: no money or reports' },
              ]}
              hint="Their phone follows the next time it is online. They do not need a new code."
              wide
            />
          </Form>
        </Dialog>
      )}
      {removing && (
        <Dialog title={`Remove ${removing.name}?`} onClose={() => setRemoving(null)}>
          <p className="lead">Their phone loses access and its copy of the records the next time it is online. What they recorded stays.</p>
          <footer>
            <button onClick={() => setRemoving(null)}>Keep</button>
            <button
              className="danger"
              onClick={() =>
                void attempt(async () => {
                  const id = removing.id
                  setRemoving(null)
                  await api('DELETE', `people/${id}`)
                })
              }
            >
              Remove
            </button>
          </footer>
        </Dialog>
      )}
    </Panel>
  )
}

export function Alerts({ hour }: { hour: number }) {
  const [on, setOn] = useState<boolean | null>(null),
    [busy, setBusy] = useState(false),
    [said, setSaid] = useState('')
  useEffect(() => void alertsAreOn().then(setOn, () => setOn(false)), [])
  const press = async () => {
    setBusy(true)
    setSaid('')
    try {
      if (on) await alertsOff()
      else await alertsOn()
      setOn(!on)
      setSaid(on ? '' : 'A test notification is on its way.')
    } catch (e) {
      setSaid((e as Error).message)
      setOn(await alertsAreOn().catch(() => false))
    }
    setBusy(false)
  }
  return (
    <Panel title="Morning notifications" note={on ? 'On for this phone' : 'Off for this phone'}>
      <p className="lead">
        At {hour}:00 farm time, this phone is told what has to be done that day. {isApple() && !isInstalled() && 'On an iPhone this only works once the app is on your Home Screen.'}
      </p>
      {canAlert() ? (
        <button className={on ? '' : 'main'} disabled={busy || on === null} onClick={() => void press()}>
          {busy ? 'One moment…' : on ? 'Turn off' : 'Turn on'}
        </button>
      ) : (
        <p className="problem">{isApple() ? 'Open the app from its Home Screen icon to turn these on. Your iPhone needs iOS 16.4 or newer.' : 'This browser cannot show notifications. Open the app in Chrome.'}</p>
      )}
      {said && (
        <p className="lead said" role="status">
          {said}
        </p>
      )}
    </Panel>
  )
}

export function Team({ farm, go }: ViewProps) {
  const { shared, director } = useAccess()
  return (
    <>
      <Panel
        title="Farm staff"
        action={
          director && (
            <button className="main" onClick={() => go({ kind: 'staff' })}>
              New staff member
            </button>
          )
        }
      >
        <Table
          head={['Name', 'Works at', 'Job', 'Phone']}
          empty="Add the people who work on the farm, so activities and reminders can carry their names."
          rows={[...farm.staff]
            .sort((a, b) => Number(b.active) - Number(a.active) || a.siteId.localeCompare(b.siteId) || a.name.localeCompare(b.name))
            .map((s) => ({
              key: s.id,
              onOpen: director ? () => go({ kind: 'staff', id: s.id }) : undefined,
              cells: [s.name, s.active ? siteName(farm, s.siteId) || '–' : 'No longer works here', s.job || '–', s.phone || '–'],
            }))}
        />
      </Panel>
      {shared && director && <Phones farm={farm} />}
    </>
  )
}
