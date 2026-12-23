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
  siteId?: string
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
export type FeedItem = { id: string; siteId?: string; name: string; quantityKg: number; reorderAtKg: number; costPerKg: number; supplier: string }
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
export type HeadCount = { id: string; date: string; siteId?: string; counts: Record<PigStage, number>; notes: string }

/** One business, more than one place. The first breeding site is where sows live unless a card says otherwise. */
export type Site = { id: string; name: string; use: 'Breeding' | 'Growing' }
export type Staff = { id: string; name: string; siteId: string; job: string; phone: string; active: boolean }

export const LOG_KINDS = ['Cleaning', 'Feeding', 'Health', 'Breeding', 'Repairs', 'Delivery', 'Visitor', 'Other'] as const
export type LogEntry = { id: string; date: string; siteId: string; category: string; text: string; staffIds: string[] }

export const REPEATS = ['Never', 'Every day', 'Every week', 'Every month'] as const
export type Reminder = {
  id: string
  date: string
  title: string
  siteId: string
  staffId: string
  repeat: (typeof REPEATS)[number]
}

/** A group of untagged pigs that moved, was sold, died or grew into the next stage. */
export type Move = {
  id: string
  date: string
  kind: 'Transfer' | 'Sold' | 'Died' | 'Moved up'
  stage: PigStage
  toStage?: PigStage
  count: number
  siteId: string
  toSiteId: string
  /** Average weight of one pig. */
  weightKg: number | null
  notes: string
}

export type ReportSection = {
  title: string
  text?: string[]
  stats?: { label: string; value: string }[]
  table?: { head: string[]; rows: (string | number)[][] }
}
export type ReportDoc = { farm: string; title: string; start: string; end: string; sections: ReportSection[] }
/** Kept as it was written, so later corrections to records do not silently change an old report. */
export type SavedReport = {
  id: string
  kind: 'Weekly' | 'Monthly' | 'Yearly' | 'File'
  title: string
  date: string
  savedOn: string
  notes: string
  doc?: ReportDoc
  file?: { name: string; type: string; size: number; parts: number }
}
/** Added by the shared farm: who last saved the record, and when. */
export type Stamped = { by?: string; at?: string }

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
  sites: Site[]
  staff: Staff[]
  logs: LogEntry[]
  reminders: Reminder[]
  moves: Move[]
  reports: SavedReport[]
  /** Hour of the day, farm time, when phones are told about the day's work. */
  notifyHour: number
  /** The directors' own lines, shown in turn with the app's. */
  quotes: string[]
  /** Set in a file that only adds records, so it leaves names and settings alone. */
  recordsOnly?: boolean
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
export const RECORD_LISTS = [
  'pigs',
  'breeding',
  'health',
  'weights',
  'feedItems',
  'feedRecords',
  'transactions',
  'headCounts',
  'sites',
  'staff',
  'logs',
  'reminders',
  'moves',
  'reports',
] as const
export type RecordList = (typeof RECORD_LISTS)[number]
const LISTS = [...RECORD_LISTS, 'doneSteps'] as const

export function createEmptyFarm(): FarmData {
  return {
    farmName: 'AMS AgriPro Farms',
    currency: 'SZL',
    pigs: [],
    breeding: [],
    health: [],
    weights: [],
    feedItems: [],
    feedRecords: [],
    transactions: [],
    headCounts: [],
    sites: [],
    staff: [],
    logs: [],
    reminders: [],
    moves: [],
    reports: [],
    notifyHour: 6,
    quotes: [],
    protocol: structuredClone(DEFAULT_PROTOCOL),
    doneSteps: [],
  }
}

export const isEmptyFarm = (farm: FarmData) => LISTS.every((key) => key === 'sites' || key === 'staff' || farm[key].length === 0)

/** Turns saved or restored JSON into a farm. Throws, with a reason, rather than dropping records. */
export function readFarm(value: unknown): FarmData {
  // A file that only adds records is wrapped, so versions that cannot match sows refuse it instead of repeating them.
  const inside = (value as { addRecords?: unknown } | null)?.addRecords
  if (inside) return { ...readFarm(inside), recordsOnly: true }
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
  if (!Array.isArray(farm.quotes)) farm.quotes = []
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
