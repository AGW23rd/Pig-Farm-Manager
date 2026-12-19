// Reads the sow-card workbook in the browser. Nothing is uploaded anywhere.
//
// Cards are typed by hand and drift: rows move down, tables start one column to the left, an ear
// tag is left over from the card that was copied. So fields are found by their labels, never by
// fixed cells, and anything doubtful is kept and reported instead of being dropped.

import { strFromU8, unzipSync } from 'fflate'
import { addDays, daysBetween, isIsoDate } from './dates.ts'
import { newId, normalTag } from './farm-data.ts'
import type { BreedingRecord, BreedingStatus, FarmData, Pig } from './farm-data.ts'

type Cell = { value: string | number; formula: boolean }
type Row = Map<number, Cell>
export type Sheet = { name: string; rows: Row[] }

const MAX_ROWS = 400,
  MAX_COLUMNS = 30

const unescapeXml = (s: string) =>
  s.replace(/&(#x?[\da-f]+|\w+);/gi, (all, code: string) => {
    if (code[0] === '#')
      return String.fromCodePoint(code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1)))
    return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as Record<string, string>)[code] ?? all
  })
const texts = (xml: string) =>
  [...xml.matchAll(/<t\b[^>]*?(?:\/>|>([\s\S]*?)<\/t>)/g)].map((m) => unescapeXml(m[1] ?? '')).join('')
const attribute = (tag: string, name: string) => unescapeXml(tag.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`))?.[1] ?? '')
const columnIndex = (ref: string) => [...ref.replace(/\d+/g, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0)

export function readWorkbook(bytes: Uint8Array): Sheet[] {
  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(bytes, {
      filter: (f) => /^xl\/(workbook\.xml|sharedStrings\.xml|_rels\/workbook\.xml\.rels|worksheets\/[^/]+\.xml)$/.test(f.name),
    })
  } catch {
    throw new Error('This file is not an Excel workbook (.xlsx).')
  }
  const part = (name: string) => (files[name] ? strFromU8(files[name]) : '')
  if (!part('xl/workbook.xml')) throw new Error('This file is not an Excel workbook (.xlsx).')
  const shared = [...part('xl/sharedStrings.xml').matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)].map((m) =>
    texts((m[1] ?? '').replace(/<rPh\b[\s\S]*?<\/rPh>/g, '')),
  )
  const targets = new Map(
    [...part('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\b([^>]*)>/g)].map((m) => [
      attribute(m[1], 'Id'),
      attribute(m[1], 'Target'),
    ]),
  )
  return [...part('xl/workbook.xml').matchAll(/<sheet\b([^>]*)>/g)].map((m) => {
    const target = (targets.get(attribute(m[1], 'r:id')) ?? '').replace(/^\/?(xl\/)?/, 'xl/')
    return { name: attribute(m[1], 'name').trim(), rows: readRows(part(target), shared) }
  })
}

function readRows(xml: string, shared: string[]): Row[] {
  const rows: Row[] = []
  let next = 1
  for (const m of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const number = Number(attribute(m[1], 'r')) || next
    next = number + 1
    if (number > MAX_ROWS) break
    const row: Row = new Map()
    for (const c of (m[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const column = columnIndex(attribute(c[1], 'r')),
        body = c[2] ?? '',
        type = attribute(c[1], 't')
      if (column > MAX_COLUMNS) break
      const raw = body.match(/<v\b[^>]*>([\s\S]*?)<\/v>/)?.[1]
      const value =
        type === 'inlineStr'
          ? texts(body)
          : raw === undefined
            ? ''
            : type === 's'
              ? (shared[Number(raw)] ?? '')
              : type === 'str'
                ? unescapeXml(raw)
                : type === 'e'
                  ? ''
                  : Number(raw)
      if (value !== '' && String(value).trim() !== '') row.set(column, { value, formula: /<f\b/.test(body) })
    }
    rows[number] = row
  }
  return Array.from(rows, (r) => r ?? new Map())
}

/* ---------- reading one card ---------- */

const text = (cell?: Cell) => {
  const s = String(cell?.value ?? '').trim()
  return /^(x|none|n\/a|-)$/i.test(s) ? '' : s
}
const number = (cell?: Cell) => {
  const n = Number(text(cell).replace(/kg/i, '').replace(',', '.').trim() || NaN)
  return Number.isFinite(n) && n > 0 ? n : null
}
function date(cell?: Cell): string {
  if (!cell) return ''
  // Excel counts days from 30 December 1899. Years before 2000 come from formulas on empty cells.
  if (typeof cell.value === 'number')
    return cell.value >= 36526 && cell.value < 73051 ? addDays('1899-12-30', Math.floor(cell.value)) : ''
  const s = cell.value.trim(),
    dmy = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/)
  const iso = dmy ? `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}` : s.slice(0, 10)
  return isIsoDate(iso) ? iso : ''
}

type Cycle = Omit<BreedingRecord, 'id' | 'sowId'>
export type SowCard = Omit<Pig, 'id' | 'status' | 'statusNote' | 'needsReview' | 'pen' | 'stage' | 'sex' | 'currentWeightKg'> & {
  currentWeightKg: number | null
  cycles: Cycle[]
  sourceSheet: string
}
export type SowCardImport = {
  sourceFile: string
  cards: SowCard[]
  stock: Record<string, number>
  warnings: { sheet: string; text: string }[]
}

const COLUMNS: [keyof typeof blank, RegExp][] = [
  ['heat', /^DATE O[NF] HEAT|^HEAT/],
  ['mated', /MATED|MATING/],
  ['boar', /BOAR/],
  ['expected', /EXPECTED/],
  ['farrowed', /DATE FARROWED|^FARROWED/],
  ['remarks', /REMARK/],
  ['weaned', /WEAN/],
]
const blank = { heat: 0, mated: 0, boar: 0, expected: 0, farrowed: 0, remarks: 0, weaned: 0 }

export function parseSowCards(bytes: Uint8Array, fileName: string): SowCardImport {
  const result: SowCardImport = { sourceFile: fileName, cards: [], stock: {}, warnings: [] }
  for (const sheet of readWorkbook(bytes)) {
    if (/^livestock$/i.test(sheet.name)) result.stock = readStock(sheet)
    else readCard(sheet, (t) => result.warnings.push({ sheet: sheet.name, text: t }), result.cards)
  }
  if (!result.cards.length)
    throw new Error(
      'No sow cards were found in this workbook. A card needs an EARTAG label and a table with a DATE MATED heading.',
    )
  return result
}

function readStock(sheet: Sheet): Record<string, number> {
  const heading = sheet.rows.findIndex((r) => [...r.values()].some((c) => /^porkers?$/i.test(text(c))))
  const stock: Record<string, number> = {}
  if (heading > 0)
    for (const [column, cell] of sheet.rows[heading]) {
      const n = sheet.rows[heading + 1]?.get(column)?.value
      if (typeof n === 'number' && Number.isInteger(n) && n >= 0) stock[text(cell)] = n
    }
  return stock
}

function readCard(sheet: Sheet, warn: (text: string) => void, cards: SowCard[]) {
  const { rows } = sheet
  const headingRow = rows.findIndex((r) => [...r.values()].some((c) => /DATE MATED/i.test(text(c))))
  const labels: { label: string; cell?: Cell }[] = []
  for (const row of rows.slice(0, headingRow < 0 ? 20 : headingRow))
    for (const [column, cell] of row) {
      if (typeof cell.value === 'string') labels.push({ label: cell.value.trim().toUpperCase(), cell: row.get(column + 1) })
    }
  const find = (pattern: RegExp, nth = 0) => labels.filter((l) => pattern.test(l.label))[nth]?.cell
  if (!labels.some((l) => /^EAR ?TAG/.test(l.label))) {
    if (rows.some((r) => r.size)) warn('Not read: there is no EARTAG label on this sheet.')
    return
  }

  // The tab name is the sow's identity. The EARTAG cell is often left over from a copied card.
  const tag = sheet.name.replace(/\s+/g, ''),
    written = text(find(/^EAR ?TAG/))
  if (written && normalTag(written) !== normalTag(tag))
    warn(`The card says ear tag ${written}, but the sheet is named ${tag}. Saved as ${tag}.`)

  // On some cards every label slipped one row: SIRE, SIRE, DAM, DOB over sire, dam, date of birth.
  const slipped = labels.filter((l) => /^SIRE/.test(l.label)).length > 1
  const damCell = slipped ? find(/^SIRE/, 1) : find(/^DAM/)
  const dateOfBirth = date(find(/^DOB|^DATE OF BIRTH/)) || (slipped ? date(find(/^DAM/)) : '')
  const card: SowCard = {
    tag,
    sourceSheet: sheet.name,
    dateOfBirth,
    breed: text(find(/^BREED/)),
    origin: text(find(/^ORIGIN/)),
    sireId: text(find(/^SIRE/)),
    damId: text(damCell),
    birthWeightKg: number(find(/^BW$/)),
    weaningWeightKg: number(find(/^WW$/)),
    arrivalWeightKg: number(find(/^ARRIVAL/)),
    currentWeightKg: number(find(/^WEIGHT$/)),
    teatCount: number(find(/TEATS/)),
    farrowSureDate: date(find(/FARROW-?SURE/)),
    cycles: [],
  }
  cards.push(card)
  if (headingRow < 0) return warn('No breeding table was found on this card.')

  const at = { ...blank }
  for (const [column, cell] of rows[headingRow])
    for (const [field, pattern] of COLUMNS) if (!at[field] && pattern.test(text(cell).toUpperCase())) at[field] = column
  const found = rows
    .slice(headingRow + 1)
    .map((r) => readCycle((field) => r.get(at[field]), warn))
    .filter((c) => c !== null)
  card.cycles = settle(found, dateOfBirth, warn)
}

const MISCARRIED = /\b(mis\w*carr\w*|abort\w*|arbot\w*)/i,
  FAILED = /return\w* to heat|not pregnant|empty/i,
  SKIPPED = /skip/i

function readCycle(
  get: (field: keyof typeof blank) => Cell | undefined,
  warn: (text: string) => void,
): (Cycle & { weaningIsFormula: boolean }) | null {
  const heatDate = date(get('heat')),
    matingDate = date(get('mated')),
    farrowingDate = date(get('farrowed')),
    weaningDate = date(get('weaned'))
  if (!heatDate && !matingDate && !farrowingDate) return null
  // Words can turn up in any column, for example "Miscarried" under DATE FARROWED.
  const words = (['mated', 'expected', 'farrowed', 'remarks'] as const)
    .filter((f) => typeof get(f)?.value === 'string' && !date(get(f)))
    .map((f) => text(get(f)))
    .filter(Boolean)
  const note = words.join(', ')
  const alive = note.match(/(\d+)\s*piglets?/i),
    still = note.match(/(\d+)\s*still/i)
  if (get('remarks') && date(get('remarks')) && !note)
    warn(`Cycle of ${matingDate || heatDate}: the remarks hold a date (${date(get('remarks'))}), which was not used.`)
  const status: BreedingStatus = farrowingDate
    ? 'Farrowed'
    : MISCARRIED.test(note)
      ? 'Miscarried'
      : FAILED.test(note)
        ? 'Not pregnant'
        : !matingDate || SKIPPED.test(note)
          ? 'Not served'
          : 'Planned'
  return {
    heatDate,
    matingDate,
    boarId: text(get('boar')),
    farrowingDate,
    remarks: note,
    status,
    expectedFarrowDate: date(get('expected')) || addDays(matingDate, 114),
    farrowingOutcome: farrowingDate ? '' : (words.find((w) => MISCARRIED.test(w) || FAILED.test(w)) ?? ''),
    weaningDate: farrowingDate ? weaningDate : '',
    weaningIsFormula: !!get('weaned')?.formula,
    bornAlive: alive ? Number(alive[1]) : null,
    stillborn: still ? Number(still[1]) : null,
    weanedCount: null,
  }
}

/** Uses the order of a sow's cycles to settle what the card leaves open, and flags what cannot be right. */
function settle(found: (Cycle & { weaningIsFormula: boolean })[], dateOfBirth: string, warn: (text: string) => void): Cycle[] {
  const start = (c: Cycle) => c.matingDate || c.heatDate || c.farrowingDate
  const sorted = [...found].sort((a, b) => start(a).localeCompare(start(b)))
  return sorted
    .map(({ weaningIsFormula, ...cycle }, i) => {
      const next = sorted[i + 1]
      if (cycle.status === 'Farrowed') {
        // "=farrowed+28" is a plan. It counts as done only once she has been served again.
        if (next) cycle.status = 'Weaned'
        else if (weaningIsFormula) cycle.weaningDate = ''
        else if (cycle.weaningDate) cycle.status = 'Weaned'
      } else if (cycle.status === 'Planned' && next) {
        cycle.status = 'Not pregnant'
        cycle.remarks = [cycle.remarks, 'No result on the card; she came on heat again'].filter(Boolean).join(', ')
      }
      if (cycle.matingDate && cycle.farrowingDate) {
        const days = daysBetween(cycle.matingDate, cycle.farrowingDate)
        if (days < 105 || days > 125)
          warn(
            `Mated ${cycle.matingDate}, farrowed ${cycle.farrowingDate}: ${days} days is not a normal pregnancy. Check both dates.`,
          )
      }
      if (dateOfBirth && start(cycle) && daysBetween(dateOfBirth, start(cycle)) < 120)
        warn(`Born ${dateOfBirth} but on heat or mated ${start(cycle)}. Check the date of birth.`)
      return cycle
    })
    .filter((c, i, all) => all.findIndex((o) => start(o) === start(c) && o.status === c.status) === i)
}

/* ---------- adding cards to the farm ---------- */

export type MergeSummary = { newSows: number; updatedSows: number; newCycles: number; updatedCycles: number }

/** Adds new sows and cycles, and fills blanks in ones already here. Never overwrites what was typed in the app. */
export function mergeSowCards(farm: FarmData, imported: SowCardImport, now: string): { farm: FarmData; summary: MergeSummary } {
  const summary: MergeSummary = { newSows: 0, updatedSows: 0, newCycles: 0, updatedCycles: 0 }
  const pigs = [...farm.pigs],
    breeding = [...farm.breeding],
    flagged = new Set(imported.warnings.map((w) => w.sheet))
  for (const { cycles, ...card } of imported.cards) {
    let index = pigs.findIndex((p) => normalTag(p.tag) === normalTag(card.tag)),
      touched = false
    if (index < 0) {
      index =
        pigs.push({
          ...card,
          id: newId(),
          stage: 'Sow',
          sex: 'Female',
          pen: '',
          status: 'Active',
          statusNote: imported.warnings
            .filter((w) => w.sheet === card.sourceSheet)
            .map((w) => w.text)
            .join(' '),
          currentWeightKg: card.currentWeightKg ?? card.arrivalWeightKg ?? null,
          needsReview: flagged.has(card.sourceSheet),
        }) - 1
      summary.newSows++
    } else {
      const filled = fillBlanks(pigs[index], card)
      if (filled !== pigs[index]) {
        pigs[index] = filled
        touched = true
      }
    }
    const sowId = pigs[index].id,
      isNew = index >= farm.pigs.length
    for (const cycle of cycles) {
      const same = breeding.findIndex(
        (r) =>
          r.sowId === sowId &&
          (cycle.matingDate
            ? r.matingDate === cycle.matingDate
            : !r.matingDate && r.heatDate === cycle.heatDate && r.farrowingDate === cycle.farrowingDate),
      )
      if (same < 0) {
        breeding.push({ ...cycle, id: newId(), sowId })
        summary.newCycles++
        touched = true
        continue
      }
      const old = breeding[same],
        open = ['Planned', 'Confirmed pregnant', 'Review', 'Farrowed'].includes(old.status)
      let merged = fillBlanks(old, cycle)
      if (open && cycle.status !== 'Planned' && cycle.status !== old.status) merged = { ...merged, status: cycle.status }
      else if (old.status === 'Review') merged = { ...merged, status: cycle.status }
      if (merged !== old) {
        breeding[same] = merged
        summary.updatedCycles++
        touched = true
      }
    }
    if (touched && !isNew) summary.updatedSows++
  }
  const next: FarmData = { ...farm, pigs, breeding, importSource: imported.sourceFile, importDate: now }
  if (Object.keys(imported.stock).length) next.importSnapshot = imported.stock
  return { farm: next, summary }
}

function fillBlanks<T extends object>(old: T, incoming: Partial<T>): T {
  const changes: Partial<T> = {}
  for (const key of Object.keys(incoming) as (keyof T)[]) {
    if (key === 'status' || key === 'tag' || key === 'sourceSheet') continue
    const was = old[key],
      now = incoming[key]
    if ((was === '' || was === null || was === undefined) && now !== '' && now !== null && now !== undefined) changes[key] = now
  }
  return Object.keys(changes).length ? { ...old, ...changes } : old
}

/** Sow-card stock headings, as head-count stages. Nursing, pregnant, to-confirm and dry are all sows. */
export function stockAsCounts(stock: Record<string, number>) {
  const counts = { Sow: 0, Boar: 0, Piglet: 0, Weaner: 0, Grower: 0, Porker: 0 }
  for (const [label, n] of Object.entries(stock)) {
    const stage = /pork/i.test(label)
      ? 'Porker'
      : /grow/i.test(label)
        ? 'Grower'
        : /wean/i.test(label)
          ? 'Weaner'
          : /piglet/i.test(label)
            ? 'Piglet'
            : /bo[ae]r/i.test(label)
              ? 'Boar'
              : /lactat|pregnan|confirm|dry|sow/i.test(label)
                ? 'Sow'
                : null
    if (stage) counts[stage] += n
  }
  return counts
}
