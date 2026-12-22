// An invented farm for trying the app. No real animals, people or prices.
import { addDays, addMonths } from './dates.ts'
import { createEmptyFarm } from './farm-data.ts'
import type { BreedingRecord, FarmData, FarmTransaction, Pig } from './farm-data.ts'

export function exampleFarm(today: string): FarmData {
  let n = 0
  const id = () => `example-${++n}`,
    ago = (days: number) => addDays(today, -days)
  const pig = (tag: string, stage: Pig['stage'], more: Partial<Pig> = {}): Pig => ({
    id: id(),
    tag,
    stage,
    sex: stage === 'Sow' ? 'Female' : stage === 'Boar' ? 'Male' : 'Unknown',
    breed: 'Large White',
    dateOfBirth: ago(700),
    currentWeightKg: 180,
    teatCount: 14,
    pen: 'A1',
    sireId: '',
    damId: '',
    origin: 'Example',
    status: 'Active',
    statusNote: '',
    needsReview: false,
    ...more,
  })
  const names = ['Acacia', 'Bella', 'Clover', 'Daisy', 'Ember', 'Fern', 'Ginger', 'Hazel', 'Iris', 'Juniper', 'Kiwi', 'Lily']
  const sows = names.map((name, i) => pig(`${101 + i} ${name}`, 'Sow', { pen: `${'ABC'[i % 3]}${1 + Math.floor(i / 3)}` }))
  const boars = [pig('B1 Duke', 'Boar', { breed: 'Duroc' }), pig('B2 Rex', 'Boar', { breed: 'Landrace' })]
  const cycle = (sow: Pig, mated: number, more: Partial<BreedingRecord> = {}): BreedingRecord => ({
    id: id(),
    sowId: sow.id,
    heatDate: ago(mated),
    matingDate: ago(mated),
    boarId: boars[mated % 2].tag,
    expectedFarrowDate: ago(mated - 114),
    farrowingDate: '',
    farrowingOutcome: '',
    remarks: '',
    weaningDate: '',
    bornAlive: null,
    stillborn: null,
    weanedCount: null,
    status: 'Planned',
    ...more,
  })
  const litter = (sow: Pig, mated: number, alive: number, still: number, weaned: number | null) =>
    cycle(sow, mated, {
      farrowingDate: ago(mated - 115),
      bornAlive: alive,
      stillborn: still,
      ...(weaned === null ? { status: 'Farrowed' } : { weaningDate: ago(mated - 143), weanedCount: weaned, status: 'Weaned' }),
    })
  // Days since the latest mating, spread so that every kind of job shows up.
  const now = [115, 111, 100, 75, 73, 60, 40, 21, 4],
    breeding: BreedingRecord[] = []
  sows.forEach((sow, i) => {
    const latest = now[i]
    if (latest !== undefined) breeding.push(cycle(sow, latest, latest > 30 ? { status: 'Confirmed pregnant' } : {}))
    else
      breeding.push(
        i === 9 ? litter(sow, 143, 12, 1, null) : i === 10 ? litter(sow, 127, 11, 0, null) : litter(sow, 149, 13, 0, 12),
      )
    const base = latest ?? 150
    breeding.push(litter(sow, base + 152, 10 + ((i * 7) % 5), i % 3 === 0 ? 1 : 0, 9 + ((i * 5) % 4)))
    if (i % 4 === 1) breeding.push(cycle(sow, base + 21, { status: 'Not pregnant', remarks: 'Returned to heat' }))
  })
  const months = [5, 4, 3, 2, 1, 0].map((m) => (m ? addMonths(today, -m) : ago(3)))
  const transactions = months.flatMap((date, i): FarmTransaction[] => {
    const entry = (
      direction: FarmTransaction['direction'],
      category: string,
      amount: number,
      reference: string,
    ): FarmTransaction => ({ id: id(), date, direction, category, amount, reference, pigId: '', notes: '' })
    return [
      entry('Income', 'Porker sale', 31000 + [0, 4200, -2600, 6100, 8800, 5400][i], 'Example butcher'),
      entry('Expense', 'Feed purchase', 17500 + [0, 900, 1600, 800, 2300, 1900][i], 'Example mill'),
      entry('Expense', 'Labour', 6500, 'Wages'),
    ]
  })
  const feed = { id: id(), name: 'Grower meal', quantityKg: 640, reorderAtKg: 400, costPerKg: 6.4, supplier: 'Example mill' },
    sowFeed = { id: id(), name: 'Sow meal', quantityKg: 210, reorderAtKg: 250, costPerKg: 5.9, supplier: 'Example mill' }
  return {
    ...createEmptyFarm(),
    farmName: 'Example farm',
    currency: 'SZL',
    sites: [
      { id: 'north', name: 'North farm', use: 'Breeding' },
      { id: 'south', name: 'South farm', use: 'Growing' },
    ],
    staff: [
      { id: 'ann', name: 'Ann', siteId: 'north', job: 'Farrowing house', phone: '', active: true },
      { id: 'ben', name: 'Ben', siteId: 'north', job: 'Feeding', phone: '', active: true },
      { id: 'cleo', name: 'Cleo', siteId: 'south', job: 'Growers', phone: '', active: true },
    ],
    logs: [
      { id: id(), date: ago(0), siteId: 'north', category: 'Cleaning', text: 'Washed and limed the farrowing pens', staffIds: ['ann', 'ben'] },
      { id: id(), date: ago(1), siteId: 'south', category: 'Repairs', text: 'Fixed the water nipple in pen 3', staffIds: ['cleo'] },
    ],
    reminders: [
      { id: id(), date: today, title: 'Order sow meal', siteId: 'north', staffId: 'ben', repeat: 'Never' },
      { id: id(), date: ago(30), title: 'Weigh the growers', siteId: 'south', staffId: 'cleo', repeat: 'Every week' },
    ],
    moves: [
      { id: id(), date: ago(2), kind: 'Transfer', stage: 'Weaner', count: 12, siteId: 'north', toSiteId: 'south', weightKg: 8.5, notes: '' },
      { id: id(), date: ago(1), kind: 'Sold', stage: 'Porker', count: 4, siteId: 'south', toSiteId: '', weightKg: 88, notes: 'Example butcher' },
    ],
    isExample: true,
    pigs: [...sows, ...boars, pig('P14', 'Porker', { dateOfBirth: ago(160), currentWeightKg: 92, pen: 'D2' })],
    breeding,
    transactions,
    health: [
      {
        id: id(),
        pigId: sows[6].id,
        date: ago(4),
        type: 'Treatment',
        treatment: 'Antibiotic (example)',
        dose: 'As prescribed',
        withdrawalDays: 14,
        cost: 0,
        notes: '',
      },
      {
        id: id(),
        pigId: '',
        group: 'Pen D2 porkers',
        date: ago(9),
        type: 'Treatment',
        treatment: 'Dewormer (example)',
        dose: 'As on label',
        withdrawalDays: 12,
        cost: 0,
        notes: '',
      },
    ],
    feedItems: [feed, sowFeed],
    feedRecords: Array.from({ length: 12 }, (_, i) => [
      { id: id(), date: ago(i), feedId: feed.id, quantityKg: 62, group: 'Growers', cost: 396.8, notes: '' },
      { id: id(), date: ago(i), feedId: sowFeed.id, quantityKg: 30, group: 'Sows', cost: 177, notes: '' },
    ]).flat(),
    headCounts: months.flatMap((date, i) => [
      {
        id: id(),
        date,
        siteId: 'north',
        notes: '',
        counts: { Sow: 12, Boar: 2, Piglet: [22, 31, 18, 27, 34, 23][i], Weaner: [28, 20, 30, 19, 26, 33][i], Grower: 0, Porker: 0 },
      },
      {
        id: id(),
        date,
        siteId: 'south',
        notes: '',
        counts: { Sow: 0, Boar: 0, Piglet: 0, Weaner: 8, Grower: [41, 46, 44, 52, 48, 55][i], Porker: [15, 18, 22, 17, 24, 21][i] },
      },
    ]),
    doneSteps: breeding
      .filter((r) => r.status === 'Confirmed pregnant')
      .flatMap((r) => [
        `${r.id}:return`,
        ...(r.matingDate < ago(62) ? [`${r.id}:feed`] : []),
        ...(r.matingDate < ago(76) ? [`${r.id}:vacc1`] : []),
        ...(r.matingDate < ago(101) ? [`${r.id}:vacc2`] : []),
      ]),
  }
}
