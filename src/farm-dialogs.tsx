import { useState } from 'react'
import { useAccess } from './access.ts'
import type { Change, Job } from './dialogs.tsx'
import { showDate, todayIso } from './dates.ts'
import { LOG_KINDS, PIG_STAGES, REPEATS, newId } from './farm-data.ts'
import type { FarmData, FarmTransaction, LogEntry, Move, PigStage, Reminder, Staff } from './farm-data.ts'
import { numberOrNull, plural } from './format.ts'
import { activeHolds, herdBySite, moveText } from './rules.ts'
import { Day, Dialog, Form, Num, Pick, Text } from './ui.tsx'

type Props = { farm: FarmData; id?: string; close: () => void; save: Change; go: (job: Job | null) => void }
const replace = <T extends { id: string }>(list: T[], item: T) =>
  list.some((x) => x.id === item.id) ? list.map((x) => (x.id === item.id ? item : x)) : [item, ...list]

const siteOptions = (farm: FarmData, any?: string) => [
  ...(any ? [{ value: '', label: any }] : []),
  ...farm.sites.map((s) => ({ value: s.id, label: s.name })),
]
export function SitePick({ farm, value, any, label = 'Farm', onChange }: { farm: FarmData; value?: string; any?: string; label?: string; onChange?: (v: string) => void }) {
  const { me } = useAccess()
  if (!farm.sites.length) return <input type="hidden" name="siteId" value="" />
  return <Pick label={label} name="siteId" value={value ?? (me?.siteId || undefined)} options={siteOptions(farm, any)} onChange={onChange} />
}

export function LogForm({ farm, id, close, save }: Props) {
  const l = farm.logs.find((x) => x.id === id),
    { me } = useAccess(),
    today = todayIso()
  const staff = farm.staff.filter((s) => s.active || l?.staffIds.includes(s.id))
  return (
    <Dialog title={l ? 'Activity' : 'Log an activity'} onClose={close}>
      <Form
        onDelete={l && (() => save((f) => ({ ...f, logs: f.logs.filter((x) => x.id !== l.id) }), 'Activity deleted.'))}
        onSave={(v) => {
          const next: LogEntry = {
            id: l?.id ?? newId(),
            date: v.date,
            siteId: v.siteId,
            category: v.category,
            text: v.text,
            staffIds: staff.filter((s) => v[`staff-${s.id}`]).map((s) => s.id),
          }
          save((f) => ({ ...f, logs: replace(f.logs, next) }), 'Activity saved.')
        }}
      >
        <label className="wide">
          <span>What was done?</span>
          <textarea name="text" rows={3} required maxLength={2000} defaultValue={l?.text} />
        </label>
        <Day label="Date" name="date" value={l?.date ?? today} max={today} required />
        <Pick label="Kind of work" name="category" value={l?.category ?? 'Cleaning'} options={LOG_KINDS} />
        <SitePick farm={farm} value={l?.siteId} any="Both farms" />
        {staff.length > 0 && (
          <fieldset className="wide ticks">
            <legend>Who did it?</legend>
            {staff.map((s) => (
              <label key={s.id}>
                <input type="checkbox" name={`staff-${s.id}`} defaultChecked={l ? l.staffIds.includes(s.id) : s.id === me?.staffId} />
                {s.name}
              </label>
            ))}
          </fieldset>
        )}
      </Form>
    </Dialog>
  )
}

export function ReminderForm({ farm, id, close, save }: Props) {
  const r = farm.reminders.find((x) => x.id === id)
  return (
    <Dialog title={r ? 'Reminder' : 'New reminder'} onClose={close}>
      <Form
        onDelete={r && (() => save((f) => ({ ...f, reminders: f.reminders.filter((x) => x.id !== r.id) }), 'Reminder deleted.'))}
        onSave={(v) => {
          const next: Reminder = { id: r?.id ?? newId(), title: v.title, date: v.date, siteId: v.siteId, staffId: v.staffId, repeat: v.repeat as Reminder['repeat'] }
          save((f) => ({ ...f, reminders: replace(f.reminders, next) }), `Reminder saved for ${showDate(next.date)}.`)
        }}
      >
        <Text label="What must be done?" name="title" value={r?.title} required wide />
        <Day label="On" name="date" value={r?.date ?? todayIso()} required />
        <Pick label="Repeat" name="repeat" value={r?.repeat} options={REPEATS} />
        <SitePick farm={farm} value={r?.siteId} any="Both farms" />
        <Pick
          label="For"
          name="staffId"
          value={r?.staffId}
          options={[{ value: '', label: 'Everyone there' }, ...farm.staff.filter((s) => s.active).map((s) => ({ value: s.id, label: s.name }))]}
        />
      </Form>
    </Dialog>
  )
}

export function MoveForm({ farm, id, close, save }: Props) {
  const { director } = useAccess(),
    m = farm.moves.find((x) => x.id === id),
    today = todayIso(),
    two = farm.sites.length > 1
  const from0 = m?.siteId ?? farm.sites.find((s) => s.use === 'Breeding')?.id ?? farm.sites[0]?.id ?? ''
  const [kind, setKind] = useState<Move['kind']>(m?.kind ?? (two ? 'Transfer' : 'Sold')),
    [from, setFrom] = useState(from0),
    [stage, setStage] = useState<PigStage>(m?.stage ?? 'Weaner'),
    [problem, setProblem] = useState('')
  const others = farm.sites.filter((s) => s.id !== from),
    holds = activeHolds(farm, today).filter((h) => !h.pigId),
    there = herdBySite(farm, today).find((h) => h.site?.id === from)
  const kinds: { value: Move['kind']; label: string }[] = [
    ...(two ? [{ value: 'Transfer' as const, label: 'Moved to the other farm' }] : []),
    { value: 'Sold', label: 'Sold' },
    { value: 'Died', label: 'Died' },
    { value: 'Moved up', label: 'Grew into the next stage' },
  ]
  return (
    <Dialog title={m ? 'Group of pigs' : 'Move, sell or lose a group'} onClose={close}>
      <p className="lead">For pigs without their own ear tag. For a tagged animal, open her card instead.</p>
      <Form
        onDelete={m && (() => save((f) => ({ ...f, moves: f.moves.filter((x) => x.id !== m.id) }), 'Entry deleted.'))}
        onSave={(v) => {
          if (kind === 'Moved up' && v.toStage === stage) return setProblem('Choose the stage they grew into.')
          const next: Move = {
            id: m?.id ?? newId(),
            date: v.date,
            kind,
            stage,
            ...(kind === 'Moved up' && { toStage: v.toStage as PigStage }),
            count: Number(v.count),
            siteId: from,
            toSiteId: kind === 'Transfer' ? v.toSiteId : '',
            weightKg: numberOrNull(v, 'weightKg'),
            notes: v.notes,
          }
          const reminder: Reminder[] = v.readyOn
            ? [{ id: newId(), title: `Check if the ${plural(next.count, stage.toLowerCase())} moved on ${showDate(next.date)} are ready to sell`, date: v.readyOn, siteId: next.toSiteId, staffId: '', repeat: 'Never' }]
            : []
          const paid: FarmTransaction[] =
            Number(v.amount) > 0
              ? [
                  {
                    id: newId(),
                    date: next.date,
                    direction: 'Income',
                    category: stage === 'Weaner' ? 'Weaner sale' : stage === 'Piglet' ? 'Piglet sale' : stage === 'Sow' || stage === 'Boar' ? 'Breeding stock' : 'Porker sale',
                    amount: Number(v.amount),
                    reference: next.notes,
                    pigId: '',
                    notes: plural(next.count, stage.toLowerCase()),
                  },
                ]
              : []
          save((f) => ({ ...f, moves: replace(f.moves, next), reminders: [...reminder, ...f.reminders], transactions: [...paid, ...f.transactions] }), `${moveText(farm, next)}. Saved.`)
        }}
      >
        {problem && (
          <p className="problem wide" role="alert">
            {problem}
          </p>
        )}
        <Pick label="What happened" name="kind" value={kind} options={kinds} onChange={(k) => setKind(k as Move['kind'])} wide />
        {farm.sites.length > 0 && <Pick label={kind === 'Transfer' ? 'From' : 'Farm'} name="from" value={from} options={siteOptions(farm)} onChange={setFrom} />}
        {kind === 'Transfer' && <Pick key={from} label="To" name="toSiteId" value={m?.toSiteId} options={others.map((s) => ({ value: s.id, label: s.name }))} />}
        <Pick label="Which pigs" name="stage" value={stage} options={PIG_STAGES.map((s) => ({ value: s, label: `${s}s` }))} onChange={(s) => setStage(s as PigStage)} />
        {kind === 'Moved up' && <Pick label="Grew into" name="toStage" value={m?.toStage ?? 'Grower'} options={PIG_STAGES.map((s) => ({ value: s, label: `${s}s` }))} />}
        <Num label="How many" name="count" value={m?.count} min={1} max={2000} required hint={there && !m ? `About ${there.counts[stage]} there now` : undefined} />
        <Day label="Date" name="date" value={m?.date ?? today} max={today} required />
        {kind !== 'Moved up' && <Num label="Average weight (kg)" name="weightKg" value={m?.weightKg} step={0.1} />}
        {kind === 'Sold' && !m && director && <Num label={`Total received (${farm.currency})`} name="amount" step={0.01} hint="Also added to Money" />}
        {kind === 'Transfer' && !m && <Day label="Remind me when ready to sell" name="readyOn" hint="Leave empty for no reminder" />}
        <Text label={kind === 'Sold' ? 'Buyer or note' : kind === 'Died' ? 'Cause or note' : 'Notes'} name="notes" value={m?.notes} wide />
        {kind === 'Sold' && !m && holds.length > 0 && (
          <div className="hold wide">
            <b>Medicine withdrawal: do not sell {holds.map((h) => h.name).join(', ')} yet</b>
            <p>The meat is not safe to sell until after {showDate(holds.map((h) => h.until).sort().at(-1)!)}.</p>
            <label className="tick">
              <input type="checkbox" name="sure" required />
              <span>The pigs in this sale are not from those groups</span>
            </label>
          </div>
        )}
      </Form>
    </Dialog>
  )
}

export function StaffForm({ farm, id, close, save }: Props) {
  const s = farm.staff.find((x) => x.id === id)
  return (
    <Dialog title={s ? s.name : 'New staff member'} onClose={close}>
      <Form
        onSave={(v) => {
          const next: Staff = { id: s?.id ?? newId(), name: v.name, siteId: v.siteId, job: v.job, phone: v.phone, active: v.active !== 'No longer works here' }
          save((f) => ({ ...f, staff: s ? f.staff.map((x) => (x.id === s.id ? next : x)) : [...f.staff, next] }), `${next.name} saved.`)
        }}
      >
        <Text label="Full name" name="name" value={s?.name} required wide />
        <SitePick farm={farm} value={s?.siteId} label="Works at" />
        <Text label="Job" name="job" value={s?.job} />
        <Text label="Phone" name="phone" value={s?.phone} />
        <Pick label="Status" name="active" value={s && !s.active ? 'No longer works here' : 'Works here'} options={['Works here', 'No longer works here']} />
      </Form>
      {s && <p className="lead">Changing the name also changes it in old activities. Nothing they recorded is lost.</p>}
    </Dialog>
  )
}
