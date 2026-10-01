export const PIG_STAGES = ['Sow', 'Boar', 'Piglet', 'Weaner', 'Grower', 'Porker'] as const
export type PigStage = typeof PIG_STAGES[number]
export type PigStatus = 'Active' | 'Sold' | 'Dead' | 'Culled'

export type Pig = {
  id: string
  tag: string
  stage: PigStage
  sex: 'Female' | 'Male' | 'Unknown'
  breed: string
  dateOfBirth: string
  birthWeightKg?: number | null
  weaningWeightKg?: number | null
  arrivalWeightKg?: number | null
  currentWeightKg: number | null
  teatCount?: number | null
  farrowSureDate?: string
  pen: string
  sireId: string
  damId: string
  origin: string
  status: PigStatus
  statusNote: string
  needsReview: boolean
  sourceSheet?: string
}

export type BreedingRecord = {
  id: string
  sowId: string
  heatDate: string
  matingDate: string
  boarId: string
  expectedFarrowDate: string
  farrowingDate: string
  farrowingOutcome: string
  remarks: string
  weaningDate: string
  bornAlive: number | null
  stillborn: number | null
  weanedCount: number | null
  status: 'Planned' | 'Confirmed pregnant' | 'Farrowed' | 'Weaned' | 'Not pregnant' | 'Miscarried' | 'Review'
}

export type HealthRecord = {
  id: string
  pigId: string
  date: string
  type: string
  treatment: string
  dose: string
  withdrawalDays: number
  cost: number
  notes: string
}

export type WeightRecord = {
  id: string
  pigId: string
  date: string
  weightKg: number
}

export type FeedItem = {
  id: string
  name: string
  quantityKg: number
  reorderAtKg: number
  costPerKg: number
  supplier: string
}

export type FeedRecord = {
  id: string
  date: string
  feedId: string
  quantityKg: number
  group: string
  cost: number
  notes: string
}

export type FarmTransaction = {
  id: string
  date: string
  direction: 'Income' | 'Expense'
  category: string
  amount: number
  reference: string
  pigId: string
  notes: string
}

export type FarmData = {
  farmName: string
  currency: string
  pigs: Pig[]
  breeding: BreedingRecord[]
  health: HealthRecord[]
  weights: WeightRecord[]
  feedItems: FeedItem[]
  feedRecords: FeedRecord[]
  transactions: FarmTransaction[]
  importSnapshot?: Record<string, number>
  importSource?: string
  importDate?: string
}

export type SowCardImport = {
  sourceFile: string
  sowCount: number
  breedingRecordCount: number
  sows: Array<{
    id: string
    earTag: string
    sireId: string
    damId: string
    breed: string
    dateOfBirth: string
    origin: string
    birthWeightKg: number | null
    weaningWeightKg: number | null
    arrivalWeightKg: number | null
    currentWeightKg: number | null
    teatCount: number | null
    farrowSureDate: string
    productionRecords: Array<{
      heatDate: string
      matingDate: string
      boarId: string
      feedReminder: string
      lateGestationReminder: string
      farrowingReminder: string
      farrowingDate: string
      farrowingOutcome: string
      remarks: string
      weaningDate: string
    }>
    recordStatus: string
    sourceSheet: string
  }>
  livestockSnapshot: Record<string, number>
  snapshotStatus: string
}

const FARM_KEY = 'ams-agripro.pig-farm.v1'

export function createEmptyFarm(): FarmData {
  return {
    farmName: 'My Pig Farm',
    currency: 'ZAR',
    pigs: [],
    breeding: [],
    health: [],
    weights: [],
    feedItems: [],
    feedRecords: [],
    transactions: [],
  }
}

export function loadFarm(): FarmData {
  try {
    const data = JSON.parse(localStorage.getItem(FARM_KEY) ?? 'null') as Partial<FarmData> | null
    if (!data || !Array.isArray(data.pigs)) return createEmptyFarm()
    return { ...createEmptyFarm(), ...data }
  } catch {
    return createEmptyFarm()
  }
}

export function storeFarm(data: FarmData) {
  localStorage.setItem(FARM_KEY, JSON.stringify(data))
}

export function migrateSowcard(imported: SowCardImport, previous: FarmData): FarmData {
  const existingTags = new Set(previous.pigs.map((pig) => pig.tag.trim().toLowerCase()))
  const newSows = imported.sows
    .filter((sow) => !existingTags.has(sow.earTag.trim().toLowerCase()))
    .map((sow): Pig => ({
      id: crypto.randomUUID(),
      tag: sow.earTag,
      stage: 'Sow',
      sex: 'Female',
      breed: sow.breed,
      dateOfBirth: sow.dateOfBirth,
      birthWeightKg: sow.birthWeightKg,
      weaningWeightKg: sow.weaningWeightKg,
      arrivalWeightKg: sow.arrivalWeightKg,
      currentWeightKg: sow.currentWeightKg ?? sow.arrivalWeightKg,
      teatCount: sow.teatCount,
      farrowSureDate: sow.farrowSureDate,
      pen: '',
      sireId: sow.sireId,
      damId: sow.damId,
      origin: sow.origin,
      status: 'Active',
      statusNote: `Imported; verify current status${sow.teatCount ? ` · ${sow.teatCount} teats` : ''}${sow.farrowSureDate ? ` · Farrow-Sure ${sow.farrowSureDate}` : ''}`,
      needsReview: true,
      sourceSheet: sow.sourceSheet,
    }))
  const pigByTag = new Map([...previous.pigs, ...newSows].map((pig) => [pig.tag.trim().toLowerCase(), pig.id]))
  const newBreeding: BreedingRecord[] = []
  const existingCycles = new Set(previous.breeding.map((record) => `${record.sowId}|${record.heatDate}|${record.matingDate}|${record.boarId}`))
  for (const sow of imported.sows) {
    const pigId = pigByTag.get(sow.earTag.trim().toLowerCase())
    if (!pigId) continue
    for (const event of sow.productionRecords) {
      const cycleKey = `${pigId}|${event.heatDate}|${event.matingDate}|${event.boarId}`
      if (existingCycles.has(cycleKey)) continue
      existingCycles.add(cycleKey)
      newBreeding.push({
        id: crypto.randomUUID(),
        sowId: pigId,
        heatDate: event.heatDate,
        matingDate: event.matingDate,
        boarId: event.boarId,
        expectedFarrowDate: event.farrowingReminder,
        farrowingDate: event.farrowingDate,
        farrowingOutcome: event.farrowingOutcome,
        remarks: [event.remarks, event.farrowingOutcome].filter(Boolean).join(' · '),
        weaningDate: event.weaningDate,
        bornAlive: parsePigletCount(event.remarks),
        stillborn: parseStillbornCount(event.remarks),
        weanedCount: null,
        status: 'Review',
      })
    }
  }
  return {
    ...previous,
    pigs: [...previous.pigs, ...newSows],
    breeding: [...previous.breeding, ...newBreeding],
    importSnapshot: imported.livestockSnapshot,
    importSource: imported.sourceFile,
    importDate: new Date().toISOString(),
  }
}

export function todayIso() {
  return new Date().toISOString().slice(0, 10)
}

export function parsePigletCount(text: string) {
  const match = text.match(/(\d+)\s*piglets?/i)
  return match ? Number(match[1]) : null
}

export function parseStillbornCount(text: string) {
  const match = text.match(/(\d+)\s*still\s*birth/i)
  return match ? Number(match[1]) : 0
}
