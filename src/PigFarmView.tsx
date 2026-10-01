import { useMemo, useState } from 'react'
import {
  Activity,
  Baby,
  Banknote,
  CalendarDays,
  Check,
  ChevronRight,
  CircleAlert,
  FileSpreadsheet,
  HeartPulse,
  Import,
  Package,
  Plus,
  Search,
  Squirrel,
  Syringe,
  Truck,
  Weight,
} from 'lucide-react'
import type { ChangeEvent, FormEvent, ReactNode } from 'react'
import { buildXlsxWorkbook } from './xlsx-export'
import './PigFarm.css'
import type { BreedingRecord, FarmData, FarmTransaction, FeedItem, HealthRecord, Pig, PigStage, SowCardImport, WeightRecord } from './farm-data'
import { PIG_STAGES, migrateSowcard, todayIso } from './farm-data'

type FarmSection = 'overview' | 'herd' | 'breeding' | 'health' | 'feed' | 'finance' | 'reports'
type ReportPeriod = 'week' | 'month'

export function PigFarmView({
  farm,
  onChange,
  onImportSowcard,
}: {
  farm: FarmData
  onChange: (next: FarmData) => void
  onImportSowcard: (file: File) => Promise<SowCardImport>
}) {
  const [section, setSection] = useState<FarmSection>('overview')
  const [notice, setNotice] = useState('')
  const [search, setSearch] = useState('')
  const [reportPeriod, setReportPeriod] = useState<ReportPeriod>('week')
  const [reportAnchor, setReportAnchor] = useState(todayIso())
  const [isImporting, setIsImporting] = useState(false)

  const pigsById = useMemo(() => new Map(farm.pigs.map((pig) => [pig.id, pig])), [farm.pigs])
  const period = useMemo(() => getPeriod(reportAnchor, reportPeriod), [reportAnchor, reportPeriod])
  const periodTransactions = farm.transactions.filter((transaction) => transaction.date >= period.start && transaction.date <= period.end)
  const periodIncome = periodTransactions.filter((transaction) => transaction.direction === 'Income').reduce((sum, transaction) => sum + transaction.amount, 0)
  const periodExpenses = periodTransactions.filter((transaction) => transaction.direction === 'Expense').reduce((sum, transaction) => sum + transaction.amount, 0)
  const activePigs = farm.pigs.filter((pig) => pig.status === 'Active')
  const upcomingFarrowings = farm.breeding.filter((record) => record.expectedFarrowDate >= todayIso() && record.expectedFarrowDate <= addDays(todayIso(), 14) && ['Planned', 'Confirmed pregnant', 'Review'].includes(record.status))
  const withdrawalPigs = farm.health.filter((record) => record.withdrawalDays > 0 && addDays(record.date, record.withdrawalDays) >= todayIso()).length

  const update = (changes: Partial<FarmData>) => onChange({ ...farm, ...changes })

  const addPig = (pig: Pig) => {
    update({ pigs: [pig, ...farm.pigs] })
    setNotice(`Animal ${pig.tag} added to the herd.`)
  }

  const updatePig = (pigId: string, changes: Partial<Pig>) => {
    update({ pigs: farm.pigs.map((pig) => pig.id === pigId ? { ...pig, ...changes } : pig) })
  }

  const addBreeding = (record: BreedingRecord) => {
    update({ breeding: [record, ...farm.breeding] })
    setNotice('Breeding record added.')
  }

  const addHealth = (record: HealthRecord) => {
    const expense: FarmTransaction | null = record.cost > 0 ? {
      id: crypto.randomUUID(), date: record.date, direction: 'Expense', category: 'Animal health',
      amount: record.cost, reference: record.treatment || record.type, pigId: record.pigId, notes: record.notes,
    } : null
    update({ health: [record, ...farm.health], transactions: expense ? [expense, ...farm.transactions] : farm.transactions })
    setNotice(record.withdrawalDays ? `Health record saved. Withdrawal ends ${addDays(record.date, record.withdrawalDays)}.` : 'Health record saved.')
  }

  const addFeedItem = (item: FeedItem) => {
    update({ feedItems: [item, ...farm.feedItems] })
    setNotice(`${item.name} added to feed inventory.`)
  }

  const useFeed = (feedId: string, quantityKg: number, date: string, group: string, notes: string) => {
    const item = farm.feedItems.find((entry) => entry.id === feedId)
    if (!item || quantityKg <= 0 || quantityKg > item.quantityKg) return setNotice('Check feed selection and available stock.')
    const cost = Math.round(quantityKg * item.costPerKg * 100) / 100
    const record = { id: crypto.randomUUID(), date, feedId, quantityKg, group, cost, notes }
    const expense: FarmTransaction = { id: crypto.randomUUID(), date, direction: 'Expense', category: 'Feed used', amount: cost, reference: item.name, pigId: '', notes: `${group}: ${quantityKg} kg. ${notes}` }
    update({
      feedItems: farm.feedItems.map((entry) => entry.id === feedId ? { ...entry, quantityKg: entry.quantityKg - quantityKg } : entry),
      feedRecords: [record, ...farm.feedRecords],
      transactions: [expense, ...farm.transactions],
    })
    setNotice(`Feed use logged: ${quantityKg} kg ${item.name} · ${formatMoney(cost, farm.currency)}.`)
  }

  const addTransaction = (transaction: FarmTransaction) => {
    update({ transactions: [transaction, ...farm.transactions] })
    setNotice(`${transaction.direction} recorded.`)
  }

  const importCard = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file) return
    setIsImporting(true)
    setNotice('Importing sow cards locally...')
    try {
      const result = await onImportSowcard(file)
      const migrated = migrateSowcard(result, farm)
      onChange(migrated)
      setNotice(`Imported ${result.sowCount} sow cards and ${result.breedingRecordCount} breeding rows. Review imported sow status and historical stock totals before using them.`)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Sowcard import failed.')
    } finally {
      setIsImporting(false)
    }
  }

  const exportPeriod = () => {
    const stageCounts = Object.fromEntries(PIG_STAGES.map((stage) => [stage, activePigs.filter((pig) => pig.stage === stage).length]))
    const farrowings = farm.breeding.filter((record) => record.farrowingDate && record.farrowingDate >= period.start && record.farrowingDate <= period.end)
    const births = farrowings.reduce((sum, record) => sum + (record.bornAlive ?? 0), 0)
    const mortalities = farm.pigs.filter((pig) => pig.status === 'Dead' && pig.statusNote >= period.start && pig.statusNote <= period.end).length
    const feedKg = farm.feedRecords.filter((record) => record.date >= period.start && record.date <= period.end).reduce((sum, record) => sum + record.quantityKg, 0)
    const summaryRows: (string | number | null)[][] = [
      ['Farm', farm.farmName], ['Period', reportPeriod === 'week' ? 'Weekly' : 'Monthly'],
      ['Start date', period.start], ['End date', period.end], ['Currency', farm.currency],
      ['Active herd', activePigs.length], ...PIG_STAGES.map((stage) => [`Active ${stage}`, stageCounts[stage]]),
      ['Farrows recorded', farrowings.length], ['Live-born piglets recorded', births], ['Deaths recorded', mortalities],
      ['Feed issued (kg)', Math.round(feedKg * 100) / 100], ['Income', periodIncome], ['Expenses', periodExpenses], ['Net cashflow', periodIncome - periodExpenses],
    ]
    const workbook = buildXlsxWorkbook([
      { name: 'Farm Report', headers: ['Measure', 'Value'], rows: summaryRows },
      { name: 'Transactions', headers: ['Date', 'Direction', 'Category', 'Amount', 'Reference', 'Animal ID', 'Notes'], rows: periodTransactions.map((t) => [t.date, t.direction, t.category, t.amount, t.reference, pigTag(pigsById, t.pigId), t.notes]) },
      { name: 'Breeding', headers: ['Sow ID', 'Heat', 'Mated', 'Boar', 'Expected farrow', 'Farrowed', 'Born alive', 'Stillborn', 'Weaned', 'Status', 'Notes'], rows: farm.breeding.filter((b) => [b.heatDate, b.matingDate, b.farrowingDate, b.expectedFarrowDate].some((date) => date >= period.start && date <= period.end)).map((b) => [pigTag(pigsById, b.sowId), b.heatDate, b.matingDate, b.boarId, b.expectedFarrowDate, b.farrowingDate, b.bornAlive, b.stillborn, b.weanedCount, b.status, b.remarks]) },
      { name: 'Health', headers: ['Date', 'Animal ID', 'Type', 'Treatment', 'Dose', 'Withdrawal days', 'Withdrawal ends', 'Cost', 'Notes'], rows: farm.health.filter((h) => h.date >= period.start && h.date <= period.end).map((h) => [h.date, pigTag(pigsById, h.pigId), h.type, h.treatment, h.dose, h.withdrawalDays, addDays(h.date, h.withdrawalDays), h.cost, h.notes]) },
    ])
    downloadBlob(new Blob([new Uint8Array(workbook)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `${slug(farm.farmName)}-${reportPeriod}-${period.start}.xlsx`)
  }

  return (
    <section className="pig-farm-app">
      <div className="farm-header"><div><div className="eyebrow"><span className="eyebrow-line" /> FARM OPERATIONS</div><h1>{farm.farmName}</h1><p>Herd, breeding, animal health, feed and farm finances in one local record.</p></div><div className="farm-header-actions"><span className="local-badge"><span /> Local data</span><label className={`farm-import-button ${isImporting ? 'busy' : ''}`}><Import size={15} /> {isImporting ? 'Importing...' : 'Import sowcard'}<input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={importCard} disabled={isImporting} /></label></div></div>
      <nav className="farm-nav" aria-label="Farm sections">{FARM_SECTIONS.map((item) => <button key={item.id} className={section === item.id ? 'active' : ''} onClick={() => setSection(item.id)}>{item.icon}{item.label}</button>)}</nav>
      {notice && <div className="farm-notice"><Activity size={14} />{notice}<button onClick={() => setNotice('')} aria-label="Dismiss message">×</button></div>}
      {farm.importSnapshot && <div className="farm-import-banner"><CircleAlert size={16} /><span><strong>Imported stock snapshot needs review.</strong> It is historical sowcard data and has not been used as today's inventory.</span><button onClick={() => { const next = { ...farm }; delete next.importSnapshot; delete next.importDate; delete next.importSource; onChange(next) }}>Dismiss</button></div>}
      {section === 'overview' && <Overview data={farm} stageCounts={countStages(activePigs)} upcoming={upcomingFarrowings} withdrawalCount={withdrawalPigs} income={periodIncome} expenses={periodExpenses} currency={farm.currency} onGo={setSection} />}
      {section === 'herd' && <HerdView pigs={farm.pigs} weights={farm.weights} search={search} setSearch={setSearch} onAdd={addPig} onUpdate={updatePig} onAddWeight={(record) => update({ weights: [record, ...farm.weights], pigs: farm.pigs.map((pig) => pig.id === record.pigId ? { ...pig, currentWeightKg: record.weightKg } : pig) })} />}
      {section === 'breeding' && <BreedingView pigs={farm.pigs} records={farm.breeding} onAdd={addBreeding} />}
      {section === 'health' && <HealthView pigs={farm.pigs} records={farm.health} onAdd={addHealth} currency={farm.currency} />}
      {section === 'feed' && <FeedView items={farm.feedItems} records={farm.feedRecords} onAddItem={addFeedItem} onUse={useFeed} currency={farm.currency} />}
      {section === 'finance' && <FinanceView transactions={farm.transactions} pigs={farm.pigs} currency={farm.currency} onAdd={addTransaction} />}
      {section === 'reports' && <ReportsView data={farm} period={reportPeriod} onPeriod={setReportPeriod} anchor={reportAnchor} onAnchor={setReportAnchor} periodData={period} income={periodIncome} expenses={periodExpenses} stageCounts={countStages(activePigs)} onExport={exportPeriod} />}
      {section === 'overview' && <section className="farm-section import-section"><div><h2>Sowcard migration</h2><p>Import the legacy sow-card workbook. Imported animals and reproduction rows are marked for review; its stock counts remain a historical snapshot until you confirm them.</p></div><label className="farm-secondary-button"><Import size={14} /> Select sowcard<input type="file" accept=".xlsx" onChange={importCard} disabled={isImporting} /></label></section>}
    </section>
  )
}

const FARM_SECTIONS: { id: FarmSection; label: string; icon: ReactNode }[] = [
  { id: 'overview', label: 'Overview', icon: <Activity size={15} /> },
  { id: 'herd', label: 'Herd', icon: <Squirrel size={15} /> },
  { id: 'breeding', label: 'Breeding', icon: <Baby size={15} /> },
  { id: 'health', label: 'Health', icon: <HeartPulse size={15} /> },
  { id: 'feed', label: 'Feed', icon: <Package size={15} /> },
  { id: 'finance', label: 'Finance', icon: <Banknote size={15} /> },
  { id: 'reports', label: 'Reports', icon: <FileSpreadsheet size={15} /> },
]

function Overview({ data, stageCounts, upcoming, withdrawalCount, income, expenses, currency, onGo }: { data: FarmData; stageCounts: Record<PigStage, number>; upcoming: BreedingRecord[]; withdrawalCount: number; income: number; expenses: number; currency: string; onGo: (section: FarmSection) => void }) {
  const reviewCount = data.pigs.filter((pig) => pig.needsReview).length
  const net = income - expenses
  return <>
    <div className="farm-metric-grid"><FarmMetric label="ACTIVE HERD" value={String(data.pigs.filter((pig) => pig.status === 'Active').length)} note="Across all lifecycle stages" icon={<Squirrel size={16} />} /><FarmMetric label="SOWS" value={String(stageCounts.Sow)} note={`${data.breeding.filter((record) => record.status === 'Confirmed pregnant').length} confirmed pregnant`} icon={<Baby size={16} />} /><FarmMetric label="FARROWINGS DUE · 14 DAYS" value={String(upcoming.length)} note="Planned/confirmed records" icon={<CalendarDays size={16} />} /><FarmMetric label="MEDICINE WITHDRAWAL" value={String(withdrawalCount)} note="Animals with active hold records" icon={<Syringe size={16} />} /><FarmMetric label="PERIOD CASHFLOW" value={formatMoney(net, currency)} note="This calendar month" icon={<Banknote size={16} />} /></div>
    <div className="farm-home-grid"><section className="farm-section"><div className="farm-section-heading"><div><h2>Herd by stage</h2><p>Current active records</p></div><button onClick={() => onGo('herd')}>Open herd <ChevronRight size={14} /></button></div><div className="stage-list">{PIG_STAGES.map((stage) => <div key={stage}><span>{stage}</span><strong>{stageCounts[stage]}</strong><i style={{ width: `${Math.min(100, stageCounts[stage] / Math.max(1, data.pigs.length) * 100)}%` }} /></div>)}</div></section>
      <section className="farm-section"><div className="farm-section-heading"><div><h2>Due & review</h2><p>Actionable records</p></div><span className="farm-small-count">{upcoming.length + reviewCount}</span></div>{upcoming.length ? <ul className="farm-alert-list">{upcoming.slice(0, 4).map((record) => <li key={record.id}><span className="farm-alert-dot" /><span><strong>{getPig(data.pigs, record.sowId)?.tag ?? 'Unknown sow'}</strong><small>Expected farrow {record.expectedFarrowDate}</small></span><span className="farm-review-chip">{record.status}</span></li>)}</ul> : <div className="farm-empty-inline">No upcoming farrowings recorded.</div>}{reviewCount > 0 && <div className="farm-review-note"><CircleAlert size={14} /> {reviewCount} imported animals need review <button onClick={() => onGo('herd')}>Review</button></div>}</section></div>
    {data.importSnapshot && <section className="farm-section snapshot-section"><div className="farm-section-heading"><div><h2>Legacy livestock snapshot</h2><p>Imported from {data.importSource} · {data.importDate ? new Date(data.importDate).toLocaleDateString() : 'date unknown'}</p></div><span className="farm-review-chip">Historical · verify</span></div><div className="snapshot-grid">{Object.entries(data.importSnapshot).map(([label, count]) => <span key={label}><small>{label}</small><strong>{count}</strong></span>)}</div></section>}
  </>
}

function HerdView({ pigs, weights, search, setSearch, onAdd, onUpdate, onAddWeight }: { pigs: Pig[]; weights: WeightRecord[]; search: string; setSearch: (value: string) => void; onAdd: (pig: Pig) => void; onUpdate: (id: string, changes: Partial<Pig>) => void; onAddWeight: (record: WeightRecord) => void }) {
  const [showForm, setShowForm] = useState(false)
  const [weightPigId, setWeightPigId] = useState('')
  const [weightKg, setWeightKg] = useState('')
  const [weightDate, setWeightDate] = useState(todayIso())
  const visible = pigs.filter((pig) => `${pig.tag} ${pig.stage} ${pig.breed} ${pig.pen}`.toLowerCase().includes(search.toLowerCase()))
  const saveWeight = (event: FormEvent) => { event.preventDefault(); if (!weightPigId || Number(weightKg) <= 0) return; onAddWeight({ id: crypto.randomUUID(), pigId: weightPigId, date: weightDate, weightKg: Number(weightKg) }); setWeightKg(''); setWeightPigId('') }
  return <section className="farm-section"><div className="farm-section-heading"><div><h2>Herd register</h2><p>Animal identity, lifecycle stage and weight history</p></div><button className="farm-primary-button" onClick={() => setShowForm(!showForm)}><Plus size={14} /> Add animal</button></div>{showForm && <PigForm onCancel={() => setShowForm(false)} onSave={(pig) => { onAdd(pig); setShowForm(false) }} />}{weightPigId && <form className="weight-entry" onSubmit={saveWeight}><strong>Log weight · {pigs.find((pig) => pig.id === weightPigId)?.tag}</strong><label>Date<input type="date" value={weightDate} onChange={(event) => setWeightDate(event.target.value)} /></label><label>Weight (kg)<input required type="number" min="0.1" step="0.1" value={weightKg} onChange={(event) => setWeightKg(event.target.value)} /></label><button type="submit" className="farm-primary-button"><Check size={14} /> Save weight</button><button type="button" className="farm-secondary-button" onClick={() => setWeightPigId('')}>Cancel</button></form>}<div className="farm-table-tools"><label className="farm-search"><Search size={14} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Find ear tag, stage, breed, pen" /></label><span>{visible.length} animals</span></div><div className="farm-table-scroll"><table className="farm-table"><thead><tr><th>TAG</th><th>STAGE</th><th>SEX</th><th>BREED</th><th>DATE OF BIRTH</th><th>WEIGHT</th><th>PEN</th><th>STATUS</th><th>WEIGH</th></tr></thead><tbody>{visible.map((pig) => <tr key={pig.id}><td><strong>{pig.tag}</strong>{pig.needsReview && <small className="review-label">Review imported data</small>}</td><td><select value={pig.stage} onChange={(event) => onUpdate(pig.id, { stage: event.target.value as PigStage })}>{PIG_STAGES.map((stage) => <option key={stage}>{stage}</option>)}</select></td><td>{pig.sex}</td><td>{pig.breed || '—'}</td><td>{pig.dateOfBirth || '—'}</td><td>{pig.currentWeightKg == null ? '—' : `${pig.currentWeightKg} kg`}<small>{weights.filter((record) => record.pigId === pig.id).length} logged weights</small></td><td>{pig.pen || '—'}</td><td><select value={pig.status} onChange={(event) => onUpdate(pig.id, { status: event.target.value as Pig['status'], statusNote: event.target.value === 'Active' ? '' : todayIso() })}>{['Active', 'Sold', 'Dead', 'Culled'].map((status) => <option key={status}>{status}</option>)}</select></td><td><button className="table-action" title={`Log weight for ${pig.tag}`} aria-label={`Log weight for ${pig.tag}`} onClick={() => { setWeightPigId(pig.id); setWeightDate(todayIso()) }}><Weight size={15} /></button></td></tr>)}</tbody></table>{!visible.length && <EmptyInline text="No animals yet. Add an animal or import the sowcard." />}</div></section>
}

function PigForm({ onSave, onCancel }: { onSave: (pig: Pig) => void; onCancel: () => void }) {
  const [fields, setFields] = useState({ tag: '', stage: 'Piglet' as PigStage, sex: 'Unknown' as Pig['sex'], breed: '', dateOfBirth: '', currentWeightKg: '', pen: '', sireId: '', damId: '', origin: '' })
  const submit = (event: FormEvent) => { event.preventDefault(); if (!fields.tag.trim()) return; onSave({ ...fields, id: crypto.randomUUID(), tag: fields.tag.trim(), currentWeightKg: fields.currentWeightKg ? Number(fields.currentWeightKg) : null, status: 'Active', statusNote: '', needsReview: false }) }
  return <form className="farm-form-grid" onSubmit={submit}><Field label="Ear tag / ID"><input required value={fields.tag} onChange={(event) => setFields({ ...fields, tag: event.target.value })} /></Field><Field label="Lifecycle stage"><select value={fields.stage} onChange={(event) => setFields({ ...fields, stage: event.target.value as PigStage })}>{PIG_STAGES.map((stage) => <option key={stage}>{stage}</option>)}</select></Field><Field label="Sex"><select value={fields.sex} onChange={(event) => setFields({ ...fields, sex: event.target.value as Pig['sex'] })}>{['Female', 'Male', 'Unknown'].map((sex) => <option key={sex}>{sex}</option>)}</select></Field><Field label="Breed"><input value={fields.breed} onChange={(event) => setFields({ ...fields, breed: event.target.value })} /></Field><Field label="Date of birth"><input type="date" value={fields.dateOfBirth} onChange={(event) => setFields({ ...fields, dateOfBirth: event.target.value })} /></Field><Field label="Current weight (kg)"><input type="number" min="0" step="0.1" value={fields.currentWeightKg} onChange={(event) => setFields({ ...fields, currentWeightKg: event.target.value })} /></Field><Field label="Pen"><input value={fields.pen} onChange={(event) => setFields({ ...fields, pen: event.target.value })} /></Field><Field label="Sire ID"><input value={fields.sireId} onChange={(event) => setFields({ ...fields, sireId: event.target.value })} /></Field><Field label="Dam ID"><input value={fields.damId} onChange={(event) => setFields({ ...fields, damId: event.target.value })} /></Field><FormActions onCancel={onCancel} /></form>
}

function BreedingView({ pigs, records, onAdd }: { pigs: Pig[]; records: BreedingRecord[]; onAdd: (record: BreedingRecord) => void }) {
  const [showForm, setShowForm] = useState(false)
  const sows = pigs.filter((pig) => pig.stage === 'Sow' && pig.status === 'Active')
  return <section className="farm-section"><div className="farm-section-heading"><div><h2>Breeding & sowcards</h2><p>Heat, mating, gestation reminders, farrowing and weaning history</p></div><button className="farm-primary-button" onClick={() => setShowForm(!showForm)}><Plus size={14} /> Add mating</button></div>{showForm && <BreedingForm sows={sows} onCancel={() => setShowForm(false)} onSave={(record) => { onAdd(record); setShowForm(false) }} />}<div className="farm-table-scroll"><table className="farm-table"><thead><tr><th>SOW</th><th>HEAT</th><th>MATED</th><th>BOAR</th><th>EXPECTED FARROW</th><th>FARROWED</th><th>BORN ALIVE</th><th>WEANED</th><th>STATUS</th></tr></thead><tbody>{records.map((record) => <tr key={record.id}><td><strong>{getPig(pigs, record.sowId)?.tag ?? 'Unknown'}</strong></td><td>{record.heatDate || '—'}</td><td>{record.matingDate || '—'}</td><td>{record.boarId || '—'}</td><td>{record.expectedFarrowDate || '—'}</td><td>{record.farrowingDate || record.farrowingOutcome || '—'}</td><td>{record.bornAlive ?? '—'}</td><td>{record.weanedCount ?? '—'}</td><td><span className={record.status === 'Review' ? 'farm-review-chip' : 'farm-stage-chip'}>{record.status}</span></td></tr>)}</tbody></table>{!records.length && <EmptyInline text="Add a mating record or import the legacy sowcard." />}</div></section>
}

function BreedingForm({ sows, onSave, onCancel }: { sows: Pig[]; onSave: (record: BreedingRecord) => void; onCancel: () => void }) {
  const [fields, setFields] = useState({ sowId: sows[0]?.id ?? '', heatDate: todayIso(), matingDate: todayIso(), boarId: '', expectedFarrowDate: addDays(todayIso(), 114), status: 'Planned' as BreedingRecord['status'] })
  const submit = (event: FormEvent) => { event.preventDefault(); if (!fields.sowId) return; onSave({ ...fields, id: crypto.randomUUID(), farrowingDate: '', farrowingOutcome: '', remarks: '', weaningDate: '', bornAlive: null, stillborn: null, weanedCount: null }) }
  return <form className="farm-form-grid" onSubmit={submit}><Field label="Sow"><select required value={fields.sowId} onChange={(event) => setFields({ ...fields, sowId: event.target.value })}>{sows.map((sow) => <option key={sow.id} value={sow.id}>{sow.tag}</option>)}</select></Field><Field label="Heat date"><input type="date" value={fields.heatDate} onChange={(event) => setFields({ ...fields, heatDate: event.target.value })} /></Field><Field label="Mating date"><input type="date" value={fields.matingDate} onChange={(event) => setFields({ ...fields, matingDate: event.target.value, expectedFarrowDate: addDays(event.target.value, 114) })} /></Field><Field label="Boar ID"><input value={fields.boarId} onChange={(event) => setFields({ ...fields, boarId: event.target.value })} /></Field><Field label="Expected farrowing"><input type="date" value={fields.expectedFarrowDate} onChange={(event) => setFields({ ...fields, expectedFarrowDate: event.target.value })} /></Field><Field label="Status"><select value={fields.status} onChange={(event) => setFields({ ...fields, status: event.target.value as BreedingRecord['status'] })}>{['Planned', 'Confirmed pregnant', 'Not pregnant', 'Review'].map((status) => <option key={status}>{status}</option>)}</select></Field><FormActions onCancel={onCancel} /></form>
}

function HealthView({ pigs, records, onAdd, currency }: { pigs: Pig[]; records: HealthRecord[]; onAdd: (record: HealthRecord) => void; currency: string }) {
  const [showForm, setShowForm] = useState(false)
  return <section className="farm-section"><div className="farm-section-heading"><div><h2>Animal health & withdrawal</h2><p>Treatments, vaccinations, costs and withdrawal hold dates</p></div><button className="farm-primary-button" onClick={() => setShowForm(!showForm)}><Plus size={14} /> Log health event</button></div>{showForm && <HealthForm pigs={pigs.filter((pig) => pig.status === 'Active')} onCancel={() => setShowForm(false)} onSave={(record) => { onAdd(record); setShowForm(false) }} currency={currency} />}<div className="farm-table-scroll"><table className="farm-table"><thead><tr><th>DATE</th><th>ANIMAL</th><th>TYPE</th><th>TREATMENT</th><th>WITHDRAWAL ENDS</th><th>COST</th><th>NOTES</th></tr></thead><tbody>{records.map((record) => { const end = addDays(record.date, record.withdrawalDays); return <tr key={record.id}><td>{record.date}</td><td>{getPig(pigs, record.pigId)?.tag ?? 'Unknown'}</td><td>{record.type}</td><td>{record.treatment}</td><td>{record.withdrawalDays ? <span className={end >= todayIso() ? 'withdrawal-warning' : ''}>{end}</span> : '—'}</td><td>{formatMoney(record.cost, currency)}</td><td>{record.notes}</td></tr> })}</tbody></table>{!records.length && <EmptyInline text="No health events recorded." />}</div></section>
}

function HealthForm({ pigs, onSave, onCancel, currency }: { pigs: Pig[]; onSave: (record: HealthRecord) => void; onCancel: () => void; currency: string }) {
  const [fields, setFields] = useState({ pigId: pigs[0]?.id ?? '', date: todayIso(), type: 'Treatment', treatment: '', dose: '', withdrawalDays: '0', cost: '0', notes: '' })
  const submit = (event: FormEvent) => { event.preventDefault(); if (!fields.pigId || !fields.treatment.trim()) return; onSave({ ...fields, id: crypto.randomUUID(), withdrawalDays: Number(fields.withdrawalDays) || 0, cost: Number(fields.cost) || 0 }) }
  return <form className="farm-form-grid" onSubmit={submit}><Field label="Animal"><select required value={fields.pigId} onChange={(event) => setFields({ ...fields, pigId: event.target.value })}>{pigs.map((pig) => <option key={pig.id} value={pig.id}>{pig.tag} · {pig.stage}</option>)}</select></Field><Field label="Date"><input required type="date" value={fields.date} onChange={(event) => setFields({ ...fields, date: event.target.value })} /></Field><Field label="Type"><select value={fields.type} onChange={(event) => setFields({ ...fields, type: event.target.value })}>{['Treatment', 'Vaccination', 'Illness', 'Injury', 'Checkup', 'Other'].map((type) => <option key={type}>{type}</option>)}</select></Field><Field label="Medicine / treatment"><input required value={fields.treatment} onChange={(event) => setFields({ ...fields, treatment: event.target.value })} /></Field><Field label="Dose"><input value={fields.dose} onChange={(event) => setFields({ ...fields, dose: event.target.value })} /></Field><Field label="Withdrawal days"><input type="number" min="0" value={fields.withdrawalDays} onChange={(event) => setFields({ ...fields, withdrawalDays: event.target.value })} /></Field><Field label={`Cost (${currency})`}><input type="number" min="0" step="0.01" value={fields.cost} onChange={(event) => setFields({ ...fields, cost: event.target.value })} /></Field><Field label="Notes"><input value={fields.notes} onChange={(event) => setFields({ ...fields, notes: event.target.value })} /></Field><FormActions onCancel={onCancel} /></form>
}

function FeedView({ items, records, onAddItem, onUse, currency }: { items: FeedItem[]; records: FarmData['feedRecords']; onAddItem: (item: FeedItem) => void; onUse: (feedId: string, quantityKg: number, date: string, group: string, notes: string) => void; currency: string }) {
  const [showItemForm, setShowItemForm] = useState(false)
  const [useForm, setUseForm] = useState(false)
  const [usage, setUsage] = useState({ feedId: items[0]?.id ?? '', quantityKg: '', date: todayIso(), group: 'Whole herd', notes: '' })
  const lowStock = items.filter((item) => item.quantityKg <= item.reorderAtKg)
  const submitUse = (event: FormEvent) => { event.preventDefault(); const quantity = Number(usage.quantityKg); if (!usage.feedId || !quantity) return; onUse(usage.feedId, quantity, usage.date, usage.group, usage.notes); setUseForm(false); setUsage({ ...usage, quantityKg: '' }) }
  return <section className="farm-section"><div className="farm-section-heading"><div><h2>Feed & inventory</h2><p>Stock on hand, reorder points, feed issue and cost</p></div><div className="farm-actions"><button className="farm-secondary-button" onClick={() => setShowItemForm(!showItemForm)}><Plus size={14} /> New feed item</button><button className="farm-primary-button" onClick={() => setUseForm(!useForm)}><Truck size={14} /> Log feed use</button></div></div>{lowStock.length > 0 && <div className="farm-inline-warning"><CircleAlert size={14} /> Low stock: {lowStock.map((item) => item.name).join(', ')}</div>}{showItemForm && <FeedItemForm onCancel={() => setShowItemForm(false)} onSave={(item) => { onAddItem(item); setShowItemForm(false) }} currency={currency} />}{useForm && <form className="farm-form-grid" onSubmit={submitUse}><Field label="Feed"><select required value={usage.feedId} onChange={(event) => setUsage({ ...usage, feedId: event.target.value })}>{items.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.quantityKg} kg</option>)}</select></Field><Field label="Quantity (kg)"><input required type="number" min="0.1" step="0.1" value={usage.quantityKg} onChange={(event) => setUsage({ ...usage, quantityKg: event.target.value })} /></Field><Field label="Date"><input type="date" value={usage.date} onChange={(event) => setUsage({ ...usage, date: event.target.value })} /></Field><Field label="Group / pen"><input value={usage.group} onChange={(event) => setUsage({ ...usage, group: event.target.value })} /></Field><Field label="Notes"><input value={usage.notes} onChange={(event) => setUsage({ ...usage, notes: event.target.value })} /></Field><FormActions onCancel={() => setUseForm(false)} /></form>}<div className="farm-subheading">Feed stock</div><div className="farm-table-scroll"><table className="farm-table"><thead><tr><th>FEED</th><th>ON HAND</th><th>REORDER AT</th><th>COST / KG</th><th>SUPPLIER</th><th>STATUS</th></tr></thead><tbody>{items.map((item) => <tr key={item.id}><td><strong>{item.name}</strong></td><td>{item.quantityKg.toFixed(1)} kg</td><td>{item.reorderAtKg.toFixed(1)} kg</td><td>{formatMoney(item.costPerKg, currency)}</td><td>{item.supplier || '—'}</td><td>{item.quantityKg <= item.reorderAtKg ? <span className="withdrawal-warning">Reorder</span> : 'In stock'}</td></tr>)}</tbody></table>{!items.length && <EmptyInline text="Add feed types and opening stock to begin inventory tracking." />}</div><div className="farm-subheading">Recent feed issued</div><div className="farm-table-scroll"><table className="farm-table"><thead><tr><th>DATE</th><th>FEED</th><th>GROUP / PEN</th><th>QUANTITY</th><th>COST</th></tr></thead><tbody>{records.slice(0, 30).map((record) => <tr key={record.id}><td>{record.date}</td><td>{items.find((item) => item.id === record.feedId)?.name ?? 'Feed removed'}</td><td>{record.group}</td><td>{record.quantityKg} kg</td><td>{formatMoney(record.cost, currency)}</td></tr>)}</tbody></table>{!records.length && <EmptyInline text="No feed use logged yet." />}</div></section>
}

function FeedItemForm({ onSave, onCancel, currency }: { onSave: (item: FeedItem) => void; onCancel: () => void; currency: string }) {
  const [fields, setFields] = useState({ name: '', quantityKg: '', reorderAtKg: '', costPerKg: '', supplier: '' })
  const submit = (event: FormEvent) => { event.preventDefault(); if (!fields.name.trim()) return; onSave({ ...fields, id: crypto.randomUUID(), quantityKg: Number(fields.quantityKg) || 0, reorderAtKg: Number(fields.reorderAtKg) || 0, costPerKg: Number(fields.costPerKg) || 0 }) }
  return <form className="farm-form-grid" onSubmit={submit}><Field label="Feed name"><input required value={fields.name} onChange={(event) => setFields({ ...fields, name: event.target.value })} /></Field><Field label="Opening stock (kg)"><input type="number" min="0" step="0.1" value={fields.quantityKg} onChange={(event) => setFields({ ...fields, quantityKg: event.target.value })} /></Field><Field label="Reorder at (kg)"><input type="number" min="0" step="0.1" value={fields.reorderAtKg} onChange={(event) => setFields({ ...fields, reorderAtKg: event.target.value })} /></Field><Field label={`Cost/kg (${currency})`}><input type="number" min="0" step="0.01" value={fields.costPerKg} onChange={(event) => setFields({ ...fields, costPerKg: event.target.value })} /></Field><Field label="Supplier"><input value={fields.supplier} onChange={(event) => setFields({ ...fields, supplier: event.target.value })} /></Field><FormActions onCancel={onCancel} /></form>
}

function FinanceView({ transactions, pigs, currency, onAdd }: { transactions: FarmTransaction[]; pigs: Pig[]; currency: string; onAdd: (transaction: FarmTransaction) => void }) {
  const [fields, setFields] = useState({ date: todayIso(), direction: 'Expense' as FarmTransaction['direction'], category: 'Other', amount: '', reference: '', pigId: '', notes: '' })
  const income = transactions.filter((t) => t.direction === 'Income').reduce((sum, t) => sum + t.amount, 0)
  const expenses = transactions.filter((t) => t.direction === 'Expense').reduce((sum, t) => sum + t.amount, 0)
  const submit = (event: FormEvent) => { event.preventDefault(); if (Number(fields.amount) <= 0) return; onAdd({ ...fields, id: crypto.randomUUID(), amount: Number(fields.amount) }); setFields({ ...fields, amount: '', reference: '', notes: '' }) }
  return <section className="farm-section"><div className="farm-section-heading"><div><h2>Farm finances</h2><p>Record income and costs; link transactions to an animal when relevant.</p></div><span className="farm-review-chip">{currency}</span></div><div className="farm-finance-summary"><FarmMetric label="TOTAL INCOME" value={formatMoney(income, currency)} note={`${transactions.filter((t) => t.direction === 'Income').length} entries`} icon={<Banknote size={16} />} /><FarmMetric label="TOTAL EXPENSES" value={formatMoney(expenses, currency)} note={`${transactions.filter((t) => t.direction === 'Expense').length} entries`} icon={<Package size={16} />} /><FarmMetric label="NET CASHFLOW" value={formatMoney(income - expenses, currency)} note="All recorded transactions" icon={<Activity size={16} />} /></div><form className="farm-form-grid" onSubmit={submit}><Field label="Date"><input type="date" value={fields.date} onChange={(event) => setFields({ ...fields, date: event.target.value })} /></Field><Field label="Direction"><select value={fields.direction} onChange={(event) => setFields({ ...fields, direction: event.target.value as FarmTransaction['direction'] })}><option>Expense</option><option>Income</option></select></Field><Field label="Category"><select value={fields.category} onChange={(event) => setFields({ ...fields, category: event.target.value })}>{(fields.direction === 'Income' ? ['Porker sale', 'Piglet sale', 'Breeding stock', 'Manure', 'Other income'] : ['Feed purchase', 'Animal health', 'Breeding', 'Transport', 'Labour', 'Utilities', 'Repairs', 'Other']).map((category) => <option key={category}>{category}</option>)}</select></Field><Field label={`Amount (${currency})`}><input required type="number" min="0.01" step="0.01" value={fields.amount} onChange={(event) => setFields({ ...fields, amount: event.target.value })} /></Field><Field label="Reference"><input value={fields.reference} onChange={(event) => setFields({ ...fields, reference: event.target.value })} placeholder="Invoice, buyer, or note" /></Field><Field label="Related animal"><select value={fields.pigId} onChange={(event) => setFields({ ...fields, pigId: event.target.value })}><option value="">None</option>{pigs.map((pig) => <option key={pig.id} value={pig.id}>{pig.tag}</option>)}</select></Field><Field label="Notes"><input value={fields.notes} onChange={(event) => setFields({ ...fields, notes: event.target.value })} /></Field><div className="form-actions"><button type="submit" className="farm-primary-button"><Plus size={14} /> Add transaction</button></div></form><div className="farm-table-scroll"><table className="farm-table"><thead><tr><th>DATE</th><th>TYPE</th><th>CATEGORY</th><th>REFERENCE</th><th>ANIMAL</th><th>AMOUNT</th><th>NOTES</th></tr></thead><tbody>{[...transactions].sort((a, b) => b.date.localeCompare(a.date)).map((t) => <tr key={t.id}><td>{t.date}</td><td>{t.direction}</td><td>{t.category}</td><td>{t.reference || '—'}</td><td>{getPig(pigs, t.pigId)?.tag ?? '—'}</td><td>{formatMoney(t.amount, currency)}</td><td>{t.notes}</td></tr>)}</tbody></table>{!transactions.length && <EmptyInline text="No financial transactions recorded." />}</div></section>
}

function ReportsView({ data, period, onPeriod, anchor, onAnchor, periodData, income, expenses, stageCounts, onExport }: { data: FarmData; period: ReportPeriod; onPeriod: (value: ReportPeriod) => void; anchor: string; onAnchor: (value: string) => void; periodData: { start: string; end: string }; income: number; expenses: number; stageCounts: Record<PigStage, number>; onExport: () => void }) {
  const farrowings = data.breeding.filter((b) => b.farrowingDate >= periodData.start && b.farrowingDate <= periodData.end)
  const liveborn = farrowings.reduce((sum, b) => sum + (b.bornAlive ?? 0), 0)
  const feedUsed = data.feedRecords.filter((r) => r.date >= periodData.start && r.date <= periodData.end).reduce((sum, r) => sum + r.quantityKg, 0)
  const periodTransactions = data.transactions.filter((t) => t.date >= periodData.start && t.date <= periodData.end)
  return <section className="farm-section"><div className="farm-section-heading"><div><h2>{period === 'week' ? 'Weekly' : 'Monthly'} farm report</h2><p>{periodData.start} through {periodData.end}</p></div><button className="farm-primary-button" onClick={onExport}><FileSpreadsheet size={14} /> Export Excel report</button></div><div className="farm-report-controls"><div className="segmented-control"><button className={period === 'week' ? 'selected' : ''} onClick={() => onPeriod('week')}>Weekly</button><button className={period === 'month' ? 'selected' : ''} onClick={() => onPeriod('month')}>Monthly</button></div><Field label="Choose a date in period"><input type="date" value={anchor} onChange={(event) => onAnchor(event.target.value)} /></Field></div><div className="farm-report-grid"><ReportValue label="Opening/current herd" value={String(Object.values(stageCounts).reduce((sum, n) => sum + n, 0))} note="Current active animals" /><ReportValue label="Farrows recorded" value={String(farrowings.length)} note={`${liveborn} live-born piglets recorded`} /><ReportValue label="Feed issued" value={`${feedUsed.toFixed(1)} kg`} note="From feed issue records" /><ReportValue label="Income" value={formatMoney(income, data.currency)} note={`${periodTransactions.filter((t) => t.direction === 'Income').length} transactions`} /><ReportValue label="Expenses" value={formatMoney(expenses, data.currency)} note={`${periodTransactions.filter((t) => t.direction === 'Expense').length} transactions`} /><ReportValue label="Net cashflow" value={formatMoney(income - expenses, data.currency)} note="Income less recorded expenses" /></div><div className="farm-section-heading subheading"><div><h2>Herd composition</h2><p>Current active stock; not a historical period-start balance.</p></div></div><div className="snapshot-grid">{PIG_STAGES.map((stage) => <span key={stage}><small>{stage}</small><strong>{stageCounts[stage]}</strong></span>)}</div><div className="farm-report-footnote">Report includes data entered in this app during the selected date range. Imported sowcard stock totals are historical and excluded from current-period calculations.</div></section>
}

function FarmMetric({ label, value, note, icon }: { label: string; value: string; note: string; icon: ReactNode }) {
  return <div className="farm-metric"><div><span>{label}</span>{icon}</div><strong>{value}</strong><small>{note}</small></div>
}

function ReportValue({ label, value, note }: { label: string; value: string; note: string }) {
  return <div className="report-value"><small>{label}</small><strong>{value}</strong><span>{note}</span></div>
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="farm-field"><span>{label}</span>{children}</label>
}

function FormActions({ onCancel }: { onCancel: () => void }) {
  return <div className="form-actions"><button type="submit" className="farm-primary-button"><Check size={14} /> Save</button><button type="button" className="farm-secondary-button" onClick={onCancel}>Cancel</button></div>
}

function EmptyInline({ text }: { text: string }) {
  return <div className="farm-empty-inline">{text}</div>
}

function countStages(pigs: Pig[]) {
  return Object.fromEntries(PIG_STAGES.map((stage) => [stage, pigs.filter((pig) => pig.stage === stage).length])) as Record<PigStage, number>
}

function getPig(pigs: Pig[], id: string) {
  return pigs.find((pig) => pig.id === id)
}

function pigTag(pigs: Pig[] | Map<string, Pig>, id: string) {
  return (pigs instanceof Map ? pigs.get(id) : getPig(pigs, id))?.tag ?? ''
}

function getPeriod(anchor: string, period: ReportPeriod) {
  const base = new Date(`${anchor}T12:00:00`)
  if (period === 'month') {
    const start = new Date(base.getFullYear(), base.getMonth(), 1)
    const end = new Date(base.getFullYear(), base.getMonth() + 1, 0)
    return { start: localDate(start), end: localDate(end) }
  }
  const start = new Date(base)
  const mondayOffset = (start.getDay() + 6) % 7
  start.setDate(start.getDate() - mondayOffset)
  const end = new Date(start)
  end.setDate(start.getDate() + 6)
  return { start: localDate(start), end: localDate(end) }
}

function localDate(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function addDays(date: string, days: number) {
  if (!date) return ''
  const value = new Date(`${date}T12:00:00`)
  if (Number.isNaN(value.getTime())) return ''
  value.setDate(value.getDate() + days)
  return localDate(value)
}

function formatMoney(amount: number, currency: string) {
  try { return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(amount) }
  catch { return `${currency} ${amount.toFixed(2)}` }
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function slug(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'pig-farm'
}
