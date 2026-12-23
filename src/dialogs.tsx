import { useState } from 'react'
import { useAccess } from './access.ts'
import { LogForm, MoveForm, ReminderForm, SitePick, StaffForm } from './farm-dialogs.tsx'
import { addDays, daysBetween, showDate, todayIso } from './dates.ts'
import { BREEDING_STATUSES, PIG_STAGES, newId, normalTag } from './farm-data.ts'
import type { BreedingRecord, BreedingStatus, FarmData, FarmTransaction, HealthRecord, Pig, PigStage } from './farm-data.ts'
import { BAG_KG, bags, kg, money, numberOrNull, one, percent, plural, statusLabel } from './format.ts'
import type { Values } from './format.ts'
import { activeHolds, activeSows, breedingSite, cyclesOf, herdBySite, isNursing, isWaiting, performance, receiveFeed, siteOf, sowScores, yearBasis } from './rules.ts'
import { Day, Dialog, Empty, Form, Num, Pick, Stat, Table, Text } from './ui.tsx'

export type Job =
  | { kind: 'menu' }
  | { kind: 'mating'; sowId?: string }
  | { kind: 'farrow' | 'wean' | 'cycle'; id?: string }
  | {
      kind: 'sow' | 'leave' | 'weight' | 'pig' | 'health' | 'money' | 'count' | 'feedItem' | 'delivery' | 'feedUse' | 'log' | 'move' | 'reminder' | 'staff'
      id?: string
      pigId?: string
    }

export type Change = (change: (farm: FarmData) => FarmData, message: string) => void
type Props = { farm: FarmData; job: Job; go: (job: Job | null) => void; change: Change }

const replace = <T extends { id: string }>(list: T[], item: T) =>
  list.some((x) => x.id === item.id) ? list.map((x) => (x.id === item.id ? item : x)) : [item, ...list]
const without = <T extends { id: string }>(list: T[], id?: string) => list.filter((x) => x.id !== id)
const byTag = (a: Pig, b: Pig) => a.tag.localeCompare(b.tag, undefined, { numeric: true })

export function JobDialog({ farm, job, go, change }: Props) {
  const { director, me } = useAccess(),
    today = todayIso(),
    close = () => go(null)
  const save = (f: (farm: FarmData) => FarmData, message: string) => {
    change(f, message)
    close()
  }
  const active = farm.pigs.filter((p) => p.status === 'Active').sort(byTag)
  const boars = active.filter((p) => p.stage === 'Boar').map((p) => p.tag)
  const boarNames = [...new Set([...boars, ...farm.breeding.map((r) => r.boarId)])].filter(Boolean).sort()

  if (job.kind === 'menu') {
    const jobs: [string, Job][] = [
      ['Activity', { kind: 'log' }],
      ['Mating', { kind: 'mating' }],
      ['Farrowing', { kind: 'farrow' }],
      ['Weaning', { kind: 'wean' }],
      ['Treatment or vaccine', { kind: 'health' }],
      ['Feed given', { kind: 'feedUse' }],
      ['Feed bought', { kind: 'delivery' }],
      ['Pigs moved, sold or died', { kind: 'move' }],
      ...(director ? [['Sale or cost', { kind: 'money' }] as [string, Job]] : []),
      ['Weight', { kind: 'weight' }],
      ['Head count', { kind: 'count' }],
      ['New animal', { kind: 'pig' }],
      ['Date to remember', { kind: 'reminder' }],
    ]
    return (
      <Dialog title="What happened?" onClose={close}>
        <div className="menu">
          {jobs.map(([label, j]) => (
            <button key={label} onClick={() => go(j)}>
              {label}
            </button>
          ))}
        </div>
      </Dialog>
    )
  }

  const farmForm = { log: LogForm, move: MoveForm, reminder: ReminderForm, staff: StaffForm }[job.kind as string]
  if (farmForm) {
    const Show = farmForm
    return <Show farm={farm} id={'id' in job ? job.id : undefined} close={close} save={save} go={go} />
  }

  if (job.kind === 'mating') {
    const sows = activeSows(farm, today)
    if (!sows.length)
      return (
        <Dialog title="Record a mating" onClose={close}>
          <Empty>Add a sow first.</Empty>
          <footer>
            <button className="main" onClick={() => go({ kind: 'pig' })}>
              Add a sow
            </button>
          </footer>
        </Dialog>
      )
    const first = job.sowId ?? sows.find((s) => s.state === 'Open')?.sow.id
    return (
      <Dialog title="Record a mating" onClose={close}>
        <Form
          onSave={(v) => {
            const sowId = v.sowId,
              record: BreedingRecord = {
                id: newId(),
                sowId,
                heatDate: v.heatDate || v.matingDate,
                matingDate: v.matingDate,
                boarId: v.boarId,
                expectedFarrowDate: addDays(v.matingDate, farm.protocol.gestationDays),
                farrowingDate: '',
                farrowingOutcome: '',
                remarks: v.remarks,
                weaningDate: '',
                bornAlive: null,
                stillborn: null,
                weanedCount: null,
                status: 'Planned',
              }
            // A new mating answers the last one: she was not pregnant, or her litter has been weaned.
            const last = cyclesOf(farm, sowId)[0]
            const closed =
              last && last.matingDate < v.matingDate
                ? isWaiting(last)
                  ? { ...last, status: 'Not pregnant' as const }
                  : isNursing(last)
                    ? { ...last, status: 'Weaned' as const }
                    : last
                : last
            save(
              (f) => ({ ...f, breeding: [record, ...(closed ? replace(f.breeding, closed) : f.breeding)] }),
              `Mating saved. Farrowing is due ${showDate(record.expectedFarrowDate)}.`,
            )
          }}
        >
          <Pick
            label="Sow"
            name="sowId"
            value={first}
            options={sows.map(({ sow, state }) => ({ value: sow.id, label: `${sow.tag} (${state.toLowerCase()})` }))}
          />
          <Text label="Boar" name="boarId" list={boarNames} />
          <Day label="Mated on" name="matingDate" value={today} max={today} required />
          <Day label="Heat seen on" name="heatDate" hint="Leave empty if the same day" max={today} />
          <Text label="Notes" name="remarks" wide />
        </Form>
      </Dialog>
    )
  }

  if (job.kind === 'farrow' || job.kind === 'wean') {
    const farrow = job.kind === 'farrow',
      title = farrow ? 'Record a farrowing' : 'Record a weaning'
    const choices = activeSows(farm, today)
      .flatMap((s) => (s.latest && (farrow ? isWaiting(s.latest) : isNursing(s.latest)) ? [{ ...s, record: s.latest }] : []))
      .sort((a, b) => a.record.matingDate.localeCompare(b.record.matingDate))
    if (!choices.length)
      return (
        <Dialog title={title} onClose={close}>
          <Empty>{farrow ? 'No sow is waiting to farrow. Record her mating first.' : 'No sow is nursing a litter.'}</Empty>
        </Dialog>
      )
    const pick = (
      <Pick
        label="Sow"
        name="id"
        value={job.id ?? choices[0].record.id}
        wide
        options={choices.map(({ sow, record }) => ({
          value: record.id,
          label: farrow
            ? `${sow.tag}, due ${showDate(record.expectedFarrowDate)}`
            : `${sow.tag}, farrowed ${showDate(record.farrowingDate)}${record.bornAlive === null ? '' : `, ${record.bornAlive} alive`}`,
        }))}
      />
    )
    return (
      <Dialog title={title} onClose={close}>
        <Form
          onSave={(v) => {
            const record = farm.breeding.find((r) => r.id === v.id)!
            const next: BreedingRecord = farrow
              ? {
                  ...record,
                  farrowingDate: v.date,
                  bornAlive: numberOrNull(v, 'bornAlive'),
                  stillborn: numberOrNull(v, 'stillborn'),
                  remarks: [record.remarks, v.remarks].filter(Boolean).join(', '),
                  status: 'Farrowed',
                }
              : {
                  ...record,
                  weaningDate: v.date,
                  weanedCount: numberOrNull(v, 'weanedCount'),
                  remarks: [record.remarks, v.remarks].filter(Boolean).join(', '),
                  status: 'Weaned',
                }
            const days = farrow && record.matingDate ? daysBetween(record.matingDate, v.date) : 114
            save(
              (f) => ({ ...f, breeding: replace(f.breeding, next) }),
              farrow
                ? `Farrowing saved.${days < 105 || days > 125 ? ` That is ${days} days after mating, so please check the dates.` : ` Wean around ${showDate(addDays(v.date, farm.protocol.weaningDays))}.`}`
                : `Weaning saved. Watch for heat from ${showDate(addDays(v.date, farm.protocol.heatAfterWeaningDays))}.`,
            )
          }}
        >
          {pick}
          <Day label="Date" name="date" value={today} max={today} required />
          {farrow ? (
            <>
              <Num label="Born alive" name="bornAlive" max={30} required />
              <Num label="Stillborn" name="stillborn" value={0} max={30} required />
            </>
          ) : (
            <Num label="Piglets weaned" name="weanedCount" max={40} required />
          )}
          <Text label="Notes" name="remarks" wide />
        </Form>
      </Dialog>
    )
  }

  if (job.kind === 'cycle') {
    const r = farm.breeding.find((x) => x.id === job.id)
    if (!r) return null
    return (
      <Dialog title={`Sow ${farm.pigs.find((p) => p.id === r.sowId)?.tag ?? ''}: breeding record`} onClose={close}>
        <Form
          onDelete={() => save((f) => ({ ...f, breeding: without(f.breeding, r.id) }), 'Breeding record deleted.')}
          onSave={(v) => {
            const next: BreedingRecord = {
              ...r,
              status: v.status as BreedingStatus,
              boarId: v.boarId,
              heatDate: v.heatDate,
              matingDate: v.matingDate,
              expectedFarrowDate: v.expectedFarrowDate || addDays(v.matingDate, farm.protocol.gestationDays),
              farrowingDate: v.farrowingDate,
              weaningDate: v.weaningDate,
              bornAlive: numberOrNull(v, 'bornAlive'),
              stillborn: numberOrNull(v, 'stillborn'),
              weanedCount: numberOrNull(v, 'weanedCount'),
              remarks: v.remarks,
            }
            if (['Planned', 'Confirmed pregnant', 'Review'].includes(next.status)) {
              if (next.weaningDate) next.status = 'Weaned'
              else if (next.farrowingDate) next.status = 'Farrowed'
            } else if (next.status === 'Farrowed' && next.weaningDate) next.status = 'Weaned'
            save((f) => ({ ...f, breeding: replace(f.breeding, next) }), 'Breeding record saved.')
          }}
        >
          <Pick
            label="Result"
            name="status"
            value={r.status}
            options={BREEDING_STATUSES.filter((s) => s !== 'Review' || r.status === 'Review').map((s) => ({
              value: s,
              label: statusLabel(s),
            }))}
          />
          <Text label="Boar" name="boarId" value={r.boarId} list={boarNames} />
          <Day label="Heat" name="heatDate" value={r.heatDate} />
          <Day label="Mated" name="matingDate" value={r.matingDate} />
          <Day label="Farrowing due" name="expectedFarrowDate" value={r.expectedFarrowDate} />
          <Day label="Farrowed" name="farrowingDate" value={r.farrowingDate} />
          <Num label="Born alive" name="bornAlive" value={r.bornAlive} />
          <Num label="Stillborn" name="stillborn" value={r.stillborn} />
          <Day label="Weaned" name="weaningDate" value={r.weaningDate} />
          <Num label="Piglets weaned" name="weanedCount" value={r.weanedCount} />
          <Text label="Notes" name="remarks" value={r.remarks} wide />
        </Form>
      </Dialog>
    )
  }

  if (job.kind === 'sow') return <AnimalCard farm={farm} id={job.id ?? ''} go={go} change={change} />
  if (job.kind === 'pig') return <PigForm farm={farm} id={job.id} close={close} save={save} />
  if (job.kind === 'leave') return <LeaveForm farm={farm} id={job.id ?? ''} close={close} save={save} />
  if (job.kind === 'money') return <MoneyForm farm={farm} id={job.id} close={close} save={save} />

  if (job.kind === 'weight')
    return (
      <Dialog title="Record a weight" onClose={close}>
        {active.length ? (
          <Form
            onSave={(v) =>
              save((f) => {
                const newest = !f.weights.some((w) => w.pigId === v.pigId && w.date > v.date)
                return {
                  ...f,
                  weights: [{ id: newId(), pigId: v.pigId, date: v.date, weightKg: Number(v.weightKg) }, ...f.weights],
                  pigs: newest
                    ? f.pigs.map((p) => (p.id === v.pigId ? { ...p, currentWeightKg: Number(v.weightKg) } : p))
                    : f.pigs,
                }
              }, 'Weight saved.')
            }
          >
            <Pick
              label="Animal"
              name="pigId"
              value={job.id}
              options={active.map((p) => ({ value: p.id, label: `${p.tag} (${p.stage.toLowerCase()})` }))}
            />
            <Day label="Date" name="date" value={today} max={today} required />
            <Num label="Weight (kg)" name="weightKg" step={0.1} min={0.1} max={600} required />
          </Form>
        ) : (
          <Empty>Add an animal first.</Empty>
        )}
      </Dialog>
    )

  if (job.kind === 'health') {
    const h = farm.health.find((x) => x.id === job.id)
    return (
      <Dialog title={h ? 'Treatment record' : 'Record a treatment or vaccine'} onClose={close}>
        <Form
          onDelete={h && (() => save((f) => ({ ...f, health: without(f.health, h.id) }), 'Health record deleted.'))}
          onSave={(v) => {
            const match =
              active.find((p) => normalTag(p.tag) === normalTag(v.who)) ??
              farm.pigs.find((p) => p.id === h?.pigId && normalTag(p.tag) === normalTag(v.who))
            const next: HealthRecord = {
              id: h?.id ?? newId(),
              pigId: match?.id ?? '',
              group: match ? '' : v.who,
              date: v.date,
              type: v.type,
              treatment: v.treatment,
              dose: v.dose,
              withdrawalDays: Number(v.withdrawalDays) || 0,
              cost: h?.cost ?? (Number(v.cost) || 0),
              notes: v.notes,
            }
            const expense: FarmTransaction[] =
              !h && next.cost > 0
                ? [
                    {
                      id: newId(),
                      date: next.date,
                      direction: 'Expense',
                      category: 'Animal health',
                      amount: next.cost,
                      reference: next.treatment,
                      pigId: next.pigId,
                      notes: next.group ?? '',
                    },
                  ]
                : []
            save(
              (f) => ({ ...f, health: replace(f.health, next), transactions: [...expense, ...f.transactions] }),
              next.withdrawalDays
                ? `Saved. Do not sell ${v.who} until after ${showDate(addDays(next.date, next.withdrawalDays))}.`
                : 'Health record saved.',
            )
          }}
        >
          <Text
            label="Animal or group"
            name="who"
            value={
              h
                ? h.pigId
                  ? farm.pigs.find((p) => p.id === h.pigId)?.tag
                  : h.group
                : farm.pigs.find((p) => p.id === job.pigId)?.tag
            }
            list={active.map((p) => p.tag)}
            hint="An ear tag, or a group such as “Pen 4 weaners”"
            required
            wide
          />
          <Day label="Date" name="date" value={h?.date ?? today} max={today} required />
          <Pick
            label="Type"
            name="type"
            value={h?.type}
            options={['Treatment', 'Vaccination', 'Illness', 'Injury', 'Checkup', 'Other']}
          />
          <Text
            label="Medicine or treatment"
            name="treatment"
            value={h?.treatment}
            list={[...new Set(farm.health.map((x) => x.treatment))]}
            required
          />
          <Text label="Dose given" name="dose" value={h?.dose} />
          <Num
            label="Withdrawal days"
            name="withdrawalDays"
            value={h?.withdrawalDays ?? ''}
            hint="From the label or your vet. Enter 0 if none."
            required
          />
          {!h && director && <Num label={`Cost (${farm.currency})`} name="cost" step={0.01} hint="Also added to Money" />}
          <Text label="Notes" name="notes" value={h?.notes} wide />
        </Form>
      </Dialog>
    )
  }

  if (job.kind === 'count') {
    const c = farm.headCounts.find((x) => x.id === job.id),
      at = c?.siteId ?? me?.siteId ?? breedingSite(farm)?.id,
      now = (herdBySite(farm, today).find((x) => x.site?.id === at) ?? herdBySite(farm, today).find((x) => !x.site))?.counts
    return (
      <Dialog title="Head count" onClose={close}>
        <p className="lead">
          Walk the pens and count every animal, tagged or not. This gives you the herd trend in your reports.
        </p>
        <Form
          onDelete={c && (() => save((f) => ({ ...f, headCounts: without(f.headCounts, c.id) }), 'Head count deleted.'))}
          onSave={(v) =>
            save(
              (f) => ({
                ...f,
                headCounts: replace(f.headCounts, {
                  id: c?.id ?? newId(),
                  date: v.date,
                  siteId: v.siteId,
                  notes: v.notes,
                  counts: Object.fromEntries(PIG_STAGES.map((s) => [s, Number(v[s]) || 0])) as Record<PigStage, number>,
                }),
              }),
              'Head count saved.',
            )
          }
        >
          <Day label="Counted on" name="date" value={c?.date ?? today} max={today} required />
          <SitePick farm={farm} value={c ? (c.siteId ?? '') : at} any={c && !c.siteId ? 'Whole farm' : undefined} />
          {PIG_STAGES.map((s) => (
            <Num key={s} label={`${s}s`} name={s} value={c?.counts[s] ?? now?.[s] ?? 0} required />
          ))}
          <Text label="Notes" name="notes" value={c?.notes} wide />
        </Form>
      </Dialog>
    )
  }

  if (job.kind === 'feedItem') {
    const i = farm.feedItems.find((x) => x.id === job.id)
    return (
      <Dialog title={i ? i.name : 'New feed'} onClose={close}>
        <Form
          onDelete={i && (() => save((f) => ({ ...f, feedItems: without(f.feedItems, i.id) }), `${i.name} deleted.`))}
          onSave={(v) =>
            save(
              (f) => ({
                ...f,
                feedItems: replace(f.feedItems, {
                  id: i?.id ?? newId(),
                  name: v.name,
                  quantityKg: (Number(v.inStore) || 0) * BAG_KG,
                  reorderAtKg: (Number(v.warnAt) || 0) * BAG_KG,
                  costPerKg: (Number(v.bagCost) || 0) / BAG_KG,
                  supplier: v.supplier,
                  siteId: v.siteId,
                }),
              }),
              'Feed saved.',
            )
          }
        >
          <Text label="Name" name="name" value={i?.name} required wide />
          <Num label={`In store now (bags of ${BAG_KG} kg)`} name="inStore" value={i && Math.round((i.quantityKg / BAG_KG) * 100) / 100} step="any" />
          <Num label="Warn me at (bags)" name="warnAt" value={i && Math.round((i.reorderAtKg / BAG_KG) * 100) / 100} step="any" />
          <Num
            label={`Price of a bag (${farm.currency})`}
            name="bagCost"
            value={i && Math.round(i.costPerKg * BAG_KG * 100) / 100}
            step="any"
          />
          <Text label="Supplier" name="supplier" value={i?.supplier} />
          <SitePick farm={farm} value={i?.siteId} any="Both farms" label="Kept at" />
        </Form>
      </Dialog>
    )
  }

  // Feed bought, or feed given to the animals
  const bought = job.kind === 'delivery',
    title = bought ? 'Record feed bought' : 'Record feed given'
  if (!farm.feedItems.length)
    return (
      <Dialog title={title} onClose={close}>
        <Empty>Add the feeds you use first.</Empty>
        <footer>
          <button className="main" onClick={() => go({ kind: 'feedItem' })}>
            Add a feed
          </button>
        </footer>
      </Dialog>
    )
  return (
    <Dialog title={title} onClose={close}>
      <FeedForm farm={farm} bought={bought} id={job.id} save={save} />
    </Dialog>
  )
}

type Save = (f: (farm: FarmData) => FarmData, message: string) => void

function FeedForm({ farm, bought, id, save }: { farm: FarmData; bought: boolean; id?: string; save: Save }) {
  const { director } = useAccess(),
    [problem, setProblem] = useState(''),
    today = todayIso()
  return (
    <Form
      onSave={(v) => {
        const item = farm.feedItems.find((i) => i.id === v.feedId)!,
          amount = Math.round(((Number(v.bags) || 0) * BAG_KG + (Number(v.kg) || 0)) * 100) / 100,
          cost = Number(v.cost) || 0
        if (!(amount > 0)) return setProblem('Type how many bags, or how many kilograms.')
        if (bought)
          return save(
            (f) => ({
              ...f,
              feedItems: replace(f.feedItems, director && cost ? receiveFeed(item, amount, cost) : { ...item, quantityKg: item.quantityKg + amount }),
              transactions: cost
                ? [
                    {
                      id: newId(),
                      date: v.date,
                      direction: 'Expense',
                      category: 'Feed purchase',
                      amount: cost,
                      reference: item.name,
                      pigId: '',
                      notes: bags(amount),
                    },
                    ...f.transactions,
                  ]
                : f.transactions,
            }),
            `${bags(amount)} of ${item.name} added.`,
          )
        if (amount > item.quantityKg + 0.001)
          return setProblem(
            `Only ${bags(item.quantityKg)} of ${item.name} is in store. If more was delivered, record the feed bought first.`,
          )
        save(
          (f) => ({
            ...f,
            feedItems: replace(f.feedItems, { ...item, quantityKg: Math.max(0, item.quantityKg - amount) }),
            feedRecords: [
              {
                id: newId(),
                date: v.date,
                feedId: item.id,
                quantityKg: amount,
                group: v.group,
                cost: Math.round(amount * item.costPerKg * 100) / 100,
                notes: '',
              },
              ...f.feedRecords,
            ],
          }),
          `${bags(amount)} of ${item.name} taken from store.`,
        )
      }}
    >
      {problem && (
        <p className="problem wide" role="alert">
          {problem}
        </p>
      )}
      <Pick
        label="Feed"
        name="feedId"
        value={id}
        wide
        options={farm.feedItems.map((i) => ({ value: i.id, label: `${i.name} (${bags(i.quantityKg)} in store)` }))}
      />
      <Num label={`Bags of ${BAG_KG} kg`} name="bags" step="any" />
      <Num label="And loose kg" name="kg" step="any" hint="Leave empty for full bags" />
      <Day label="Date" name="date" value={today} max={today} required />
      {bought && !director ? null : bought ? (
        <Num label={`Total paid (${farm.currency})`} name="cost" step={0.01} hint="Also added to Money" />
      ) : (
        <Text label="Given to" name="group" list={['Whole herd', ...PIG_STAGES.map((s) => `${s}s`)]} value="Whole herd" />
      )}
    </Form>
  )
}

function PigForm({ farm, id, close, save }: { farm: FarmData; id?: string; close: () => void; save: Save }) {
  const [problem, setProblem] = useState(''),
    p = farm.pigs.find((x) => x.id === id)
  return (
    <Dialog title={p ? `Edit ${p.tag}` : 'New animal'} onClose={close}>
      <Form
        onDelete={
          p &&
          (() =>
            save(
              (f) => ({
                ...f,
                pigs: without(f.pigs, p.id),
                breeding: f.breeding.filter((r) => r.sowId !== p.id),
                health: f.health.filter((r) => r.pigId !== p.id),
                weights: f.weights.filter((r) => r.pigId !== p.id),
              }),
              `${p.tag} and its records deleted.`,
            ))
        }
        onSave={(v) => {
          const clash = farm.pigs.find((x) => x.id !== p?.id && x.status === 'Active' && normalTag(x.tag) === normalTag(v.tag))
          if (clash)
            return setProblem(
              `${clash.tag} is already in the herd as a ${clash.stage.toLowerCase()}. Two animals cannot share a tag.`,
            )
          const stage = v.stage as PigStage,
            base: Pig = p ?? {
              id: newId(),
              tag: '',
              stage,
              sex: 'Unknown',
              breed: '',
              dateOfBirth: '',
              currentWeightKg: null,
              pen: '',
              sireId: '',
              damId: '',
              origin: '',
              status: 'Active',
              statusNote: '',
              needsReview: false,
            }
          const next: Pig = {
            ...base,
            tag: v.tag,
            stage,
            sex: stage === 'Sow' ? 'Female' : stage === 'Boar' ? 'Male' : (v.sex as Pig['sex']),
            breed: v.breed,
            dateOfBirth: v.dateOfBirth,
            pen: v.pen,
            siteId: v.siteId,
            sireId: v.sireId,
            damId: v.damId,
            origin: v.origin,
            currentWeightKg: numberOrNull(v, 'weight'),
            teatCount: numberOrNull(v, 'teats'),
            needsReview: false,
          }
          save((f) => ({ ...f, pigs: replace(f.pigs, next) }), `${next.tag} saved.`)
        }}
      >
        {problem && (
          <p className="problem wide" role="alert">
            {problem}
          </p>
        )}
        <Text label="Ear tag" name="tag" value={p?.tag} required />
        <Pick label="Stage" name="stage" value={p?.stage ?? 'Sow'} options={PIG_STAGES} />
        <Pick label="Sex" name="sex" value={p?.sex ?? 'Unknown'} options={['Unknown', 'Female', 'Male']} />
        <Text label="Breed" name="breed" value={p?.breed} list={[...new Set(farm.pigs.map((x) => x.breed))].filter(Boolean)} />
        <Day label="Born" name="dateOfBirth" value={p?.dateOfBirth} max={todayIso()} />
        <SitePick farm={farm} value={p ? siteOf(farm, p) : undefined} />
        <Text label="Pen" name="pen" value={p?.pen} />
        <Num label="Weight (kg)" name="weight" step="any" value={p?.currentWeightKg} />
        <Num label="Teats" name="teats" value={p?.teatCount} max={24} />
        <Text label="Sire" name="sireId" value={p?.sireId} />
        <Text label="Dam" name="damId" value={p?.damId} />
        <Text label="Origin" name="origin" value={p?.origin} wide />
      </Form>
    </Dialog>
  )
}

function HoldCheck({ names, until }: { names: string; until: string }) {
  return (
    <div className="hold wide">
      <b>Medicine withdrawal: do not sell {names} yet</b>
      <p>The meat is not safe to sell until after {showDate(until)}.</p>
      <label className="tick">
        <input type="checkbox" name="sure" required />
        <span>The animals in this sale are not affected, or the withdrawal date is wrong</span>
      </label>
    </div>
  )
}

function LeaveForm({ farm, id, close, save }: { farm: FarmData; id: string; close: () => void; save: Save }) {
  const { director } = useAccess(),
    [how, setHow] = useState('Sold'),
    today = todayIso(),
    p = farm.pigs.find((x) => x.id === id),
    hold = activeHolds(farm, today).find((h) => h.pigId === id)
  if (!p) return null
  return (
    <Dialog title={`${p.tag} left the herd`} onClose={close}>
      <Form
        onSave={(v) =>
          save(
            (f) => ({
              ...f,
              pigs: f.pigs.map((x) =>
                x.id === id ? { ...x, status: v.status as Pig['status'], statusDate: v.date, statusNote: v.note } : x,
              ),
              transactions:
                Number(v.amount) > 0
                  ? [
                      {
                        id: newId(),
                        date: v.date,
                        direction: 'Income',
                        category: p.stage === 'Porker' ? 'Porker sale' : p.stage === 'Piglet' ? 'Piglet sale' : 'Breeding stock',
                        amount: Number(v.amount),
                        reference: v.note,
                        pigId: id,
                        notes: '',
                      },
                      ...f.transactions,
                    ]
                  : f.transactions,
            }),
            `${p.tag} marked as ${v.status.toLowerCase()}.`,
          )
        }
      >
        <Pick label="What happened" name="status" options={['Sold', 'Dead', 'Culled']} onChange={setHow} />
        <Day label="Date" name="date" value={today} max={today} required />
        {how !== 'Dead' && director && <Num label={`Money received (${farm.currency})`} name="amount" step={0.01} />}
        <Text label={how === 'Sold' ? 'Buyer or note' : 'Cause or note'} name="note" />
        {hold && how !== 'Dead' && <HoldCheck names={p.tag} until={hold.until} />}
      </Form>
    </Dialog>
  )
}

const INCOME = ['Porker sale', 'Weaner sale', 'Piglet sale', 'Breeding stock', 'Manure', 'Other income'],
  COSTS = ['Feed purchase', 'Animal health', 'Breeding', 'Transport', 'Labour', 'Utilities', 'Repairs', 'Other']

function MoneyForm({ farm, id, close, save }: { farm: FarmData; id?: string; close: () => void; save: Save }) {
  const t = farm.transactions.find((x) => x.id === id),
    today = todayIso(),
    [direction, setDirection] = useState<string>(t?.direction ?? 'Income'),
    [category, setCategory] = useState(t?.category ?? INCOME[0])
  const groups = activeHolds(farm, today),
    selling = !t && direction === 'Income' && /sale|stock/i.test(category)
  const options = direction === 'Income' ? INCOME : COSTS
  return (
    <Dialog title={t ? 'Edit entry' : 'Record a sale or cost'} onClose={close}>
      <Form
        onDelete={t && (() => save((f) => ({ ...f, transactions: without(f.transactions, t.id) }), 'Entry deleted.'))}
        onSave={(v: Values) =>
          save(
            (f) => ({
              ...f,
              transactions: replace(f.transactions, {
                id: t?.id ?? newId(),
                date: v.date,
                direction: v.direction as FarmTransaction['direction'],
                category: v.category,
                amount: Number(v.amount),
                reference: v.reference,
                pigId: t?.pigId ?? '',
                notes: v.notes,
              }),
            }),
            `${v.direction} of ${money(Number(v.amount), farm.currency)} saved.`,
          )
        }
      >
        <Pick
          label="Money"
          name="direction"
          value={direction}
          options={[
            { value: 'Income', label: 'Came in' },
            { value: 'Expense', label: 'Went out' },
          ]}
          onChange={(d) => {
            setDirection(d)
            setCategory((d === 'Income' ? INCOME : COSTS)[0])
          }}
        />
        <Pick
          key={direction}
          label="For"
          name="category"
          value={category}
          options={options.includes(category) ? options : [category, ...options]}
          onChange={setCategory}
        />
        <Num label={`Amount (${farm.currency})`} name="amount" step={0.01} min={0.01} value={t?.amount} required />
        <Day label="Date" name="date" value={t?.date ?? today} max={today} required />
        <Text label="Buyer, seller or invoice" name="reference" value={t?.reference} wide />
        <Text label="Notes" name="notes" value={t?.notes} wide />
        {selling && groups.length > 0 && (
          <HoldCheck names={groups.map((g) => g.name).join(', ')} until={groups[groups.length - 1].until} />
        )}
      </Form>
    </Dialog>
  )
}

function AnimalCard({ farm, id, go, change }: { farm: FarmData; id: string; go: (job: Job | null) => void; change: Change }) {
  const today = todayIso(),
    p = farm.pigs.find((x) => x.id === id)
  if (!p) return null
  const cycles = cyclesOf(farm, id),
    stats = performance(cycles),
    hold = activeHolds(farm, today).find((h) => h.pigId === id),
    score = p.stage === 'Sow' ? sowScores(farm, today).find((s) => s.sow.id === id) : undefined
  const health = farm.health.filter((h) => h.pigId === id),
    weights = farm.weights.filter((w) => w.pigId === id).sort((a, b) => b.date.localeCompare(a.date)),
    latest = cycles[0]
  const facts = [
    p.breed,
    p.dateOfBirth && `born ${showDate(p.dateOfBirth)}`,
    p.pen && `pen ${p.pen}`,
    p.currentWeightKg && kg(p.currentWeightKg),
    p.teatCount && `${p.teatCount} teats`,
    p.sireId && `sire ${p.sireId}`,
    p.damId && `dam ${p.damId}`,
    p.origin && `from ${p.origin}`,
  ].filter(Boolean)
  return (
    <Dialog title={`${p.stage} ${p.tag}`} onClose={() => go(null)}>
      <p className="lead">{facts.join(', ') || 'No details yet.'}</p>
      {p.status !== 'Active' && (
        <p className="problem">
          {p.status}
          {p.statusDate && ` on ${showDate(p.statusDate)}`}
          {p.statusNote && `: ${p.statusNote}`}{' '}
          <button
            className="link"
            onClick={() =>
              change(
                (f) => ({
                  ...f,
                  pigs: f.pigs.map((x) => (x.id === id ? { ...x, status: 'Active', statusDate: '', statusNote: '' } : x)),
                }),
                `${p.tag} is back in the herd.`,
              )
            }
          >
            Put back in the herd
          </button>
        </p>
      )}
      {p.needsReview && (
        <p className="problem">
          {p.statusNote || 'Something on this sow card did not add up.'}{' '}
          <button
            className="link"
            onClick={() =>
              change(
                (f) => ({ ...f, pigs: f.pigs.map((x) => (x.id === id ? { ...x, needsReview: false, statusNote: '' } : x)) }),
                `${p.tag} marked as checked.`,
              )
            }
          >
            I have checked it
          </button>
        </p>
      )}
      {hold && (
        <p className="problem">
          Medicine withdrawal ({hold.treatment}): do not sell until after {showDate(hold.until)}.
        </p>
      )}
      <div className="row">
        {p.status === 'Active' && p.stage === 'Sow' && (
          <>
            {latest && isWaiting(latest) && latest.status !== 'Confirmed pregnant' && (
              <button
                onClick={() =>
                  change(
                    (f) => ({ ...f, breeding: replace(f.breeding, { ...latest, status: 'Confirmed pregnant' }) }),
                    `${p.tag} confirmed pregnant.`,
                  )
                }
              >
                Confirm pregnant
              </button>
            )}
            {latest && isWaiting(latest) && <button onClick={() => go({ kind: 'farrow', id: latest.id })}>Farrowed</button>}
            {latest && isNursing(latest) && <button onClick={() => go({ kind: 'wean', id: latest.id })}>Weaned</button>}
            <button onClick={() => go({ kind: 'mating', sowId: id })}>Mated</button>
          </>
        )}
        <button onClick={() => go({ kind: 'health', pigId: id })}>Treated</button>
        <button onClick={() => go({ kind: 'weight', id })}>Weighed</button>
        <button onClick={() => go({ kind: 'pig', id })}>Edit details</button>
        {p.status === 'Active' && <button onClick={() => go({ kind: 'leave', id })}>Left the herd</button>}
      </div>
      {p.stage === 'Sow' && (
        <>
          {stats.litters > 0 && (
            <div className="stats">
              <Stat value={stats.litters} label={stats.litters === 1 ? 'litter' : 'litters'} />
              <Stat value={one(stats.bornAlive)} label="born alive per litter" />
              <Stat value={one(stats.weaned)} label="weaned per litter" />
              <Stat
                value={stats.daysBetweenLitters === null ? '–' : Math.round(stats.daysBetweenLitters)}
                label="days between litters"
              />
            </div>
          )}
          {score && score.mark !== 'Too early' && (
            <p className="lead">
              <span className={`chip ${score.mark.replaceAll(' ', '')}`}>{score.mark}</span>{' '}
              {[score.perYear !== null && `${one(score.perYear)} piglets ${yearBasis(farm)} a year`, ...score.reasons].filter(Boolean).join('; ')}
            </p>
          )}
          <h3>Breeding</h3>
          <Table
            head={['Mated', 'Boar', 'Farrowed', 'Alive', 'Weaned', 'Result']}
            empty="No matings recorded."
            rows={cycles.map((r) => ({
              key: r.id,
              onOpen: () => go({ kind: 'cycle', id: r.id }),
              cells: [
                showDate(r.matingDate || r.heatDate),
                r.boarId || '–',
                r.farrowingDate ? showDate(r.farrowingDate) : isWaiting(r) ? `due ${showDate(r.expectedFarrowDate)}` : '–',
                r.bornAlive ?? '–',
                r.weanedCount ?? '–',
                statusLabel(r.status),
              ],
            }))}
          />
        </>
      )}
      {weights.length > 0 && (
        <>
          <h3>Weights</h3>
          <p>
            {weights
              .slice(0, 8)
              .map((w) => `${showDate(w.date)}: ${kg(w.weightKg)}`)
              .join(' · ')}
          </p>
        </>
      )}
      {health.length > 0 && (
        <>
          <h3>Health</h3>
          <Table
            head={['Date', 'Treatment', 'Dose', 'Withdrawal']}
            empty=""
            rows={health.map((h) => ({
              key: h.id,
              onOpen: () => go({ kind: 'health', id: h.id }),
              cells: [showDate(h.date), h.treatment, h.dose || '–', h.withdrawalDays ? plural(h.withdrawalDays, 'day') : 'None'],
            }))}
          />
        </>
      )}
      {stats.lostBeforeWeaning !== null && (
        <p className="lead">{percent(stats.lostBeforeWeaning)} of her live-born piglets were lost before weaning.</p>
      )}
    </Dialog>
  )
}
