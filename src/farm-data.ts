import { isIsoDate } from './dates.ts'

export const PIG_STAGES = ['Sow', 'Boar', 'Piglet', 'Weaner', 'Grower', 'Porker'] as const
export type PigStage = (typeof PIG_STAGES)[number]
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
  statusDate?: string
  statusNote: string
  needsReview: boolean
  sourceSheet?: string
}

/** 'Planned' means mated and waiting. It keeps its old name so saved farms still open. */
export const BREEDING_STATUSES = [
  'Planned',
  'Confirmed pregnant',
  'Farrowed',
  'Weaned',
  'Not pregnant',
  'Miscarried',
  'Not served',
  'Review',
] as const
export type BreedingStatus = (typeof BREEDING_STATUSES)[number]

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
  status: BreedingStatus
}

export type HealthRecord = {
  id: string
  pigId: string
  /** Used when a pen or group is treated instead of one tagged animal. */
  group?: string
  date: string
  type: string
  treatment: string
  dose: string
  withdrawalDays: number
  cost: number
  notes: string
}

export type WeightRecord = { id: string; pigId: string; date: string; weightKg: number }
export type FeedItem = { id: string; name: string; quantityKg: number; reorderAtKg: number; costPerKg: number; supplier: string }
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

/** A walk through the pens with a notebook: how many of each, tagged or not. */
export type HeadCount = { id: string; date: string; counts: Record<PigStage, number>; notes: string }

export type ProtocolStep = { id: string; label: string; day: number }
export type Protocol = { steps: ProtocolStep[]; gestationDays: number; weaningDays: number; heatAfterWeaningDays: number }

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
  headCounts: HeadCount[]
  protocol: Protocol
  /** Protocol steps ticked off, as `${breedingRecordId}:${stepId}`. */
  doneSteps: string[]
  lastBackup?: string
  isExample?: boolean
  importSnapshot?: Record<string, number>
  importSource?: string
  importDate?: string
}

export const DEFAULT_PROTOCOL: Protocol = {
  steps: [
    { id: 'return', label: 'Check for return to heat', day: 21 },
    { id: 'feed', label: 'Feed reminder', day: 60 },
    { id: 'vacc1', label: 'First vaccination', day: 75 },
    { id: 'vacc2', label: 'Second vaccination', day: 100 },
  ],
  gestationDays: 114,
  weaningDays: 28,
  heatAfterWeaningDays: 5,
}

const FARM_KEY = 'ams-agripro.pig-farm.v1'
const LISTS = [
  'pigs',
  'breeding',
  'health',
  'weights',
  'feedItems',
  'feedRecords',
  'transactions',
  'headCounts',
  'doneSteps',
] as const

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
    headCounts: [],
    protocol: structuredClone(DEFAULT_PROTOCOL),
    doneSteps: [],
  }
}

export const isEmptyFarm = (farm: FarmData) => LISTS.every((key) => farm[key].length === 0)

/** Turns saved or restored JSON into a farm. Throws, with a reason, rather than dropping records. */
export function readFarm(value: unknown): FarmData {
  if (!value || typeof value !== 'object' || !Array.isArray((value as FarmData).pigs))
    throw new Error('This is not a farm backup.')
  const saved = value as Partial<FarmData>
  for (const key of LISTS)
    if (saved[key] !== undefined && !Array.isArray(saved[key])) throw new Error(`The backup is damaged: "${key}" is not a list.`)
  for (const key of LISTS) {
    if (key === 'doneSteps') continue
    if ((saved[key] ?? []).some((row: unknown) => !row || typeof (row as { id?: unknown }).id !== 'string'))
      throw new Error(`The backup is damaged: a record in "${key}" has no id.`)
  }
  const farm = { ...createEmptyFarm(), ...saved }
  // Version 1 kept the date of a sale or death in the note.
  farm.pigs = farm.pigs.map((pig) =>
    pig.status !== 'Active' && !pig.statusDate && isIsoDate(pig.statusNote)
      ? { ...pig, statusDate: pig.statusNote, statusNote: '' }
      : pig,
  )
  return farm
}

export type Loaded = { farm: FarmData; problem?: string }

export function loadFarm(storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage): Loaded {
  const text = storage.getItem(FARM_KEY)
  if (text === null) return { farm: createEmptyFarm() }
  try {
    return { farm: readFarm(JSON.parse(text)) }
  } catch (error) {
    // Never overwrite records we could not read: set them aside first.
    try {
      storage.setItem(`${FARM_KEY}.unreadable`, text)
    } catch {
      /* storage is full; the original is still under FARM_KEY */
    }
    return { farm: createEmptyFarm(), problem: error instanceof Error ? error.message : 'The saved farm could not be read.' }
  }
}

export function storeFarm(farm: FarmData, storage: Pick<Storage, 'setItem'> = localStorage) {
  storage.setItem(FARM_KEY, JSON.stringify(farm))
}

export const normalTag = (tag: string) => tag.replace(/\s+/g, '').toUpperCase()
export const newId = () => crypto.randomUUID()
