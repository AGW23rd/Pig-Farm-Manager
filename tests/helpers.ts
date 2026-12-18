import { strToU8, zipSync } from 'fflate'
import { createEmptyFarm, newId } from '../src/farm-data.ts'
import type { BreedingRecord, FarmData, Pig } from '../src/farm-data.ts'

export const pig = (tag: string, more: Partial<Pig> = {}): Pig => ({
  id: tag,
  tag,
  stage: 'Sow',
  sex: 'Female',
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
  ...more,
})
export const cycle = (sowId: string, more: Partial<BreedingRecord> = {}): BreedingRecord => ({
  id: newId(),
  sowId,
  heatDate: '',
  matingDate: '',
  boarId: '',
  expectedFarrowDate: '',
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
export const farm = (more: Partial<FarmData> = {}): FarmData => ({ ...createEmptyFarm(), ...more })

/** A cell is text, a number, a date as `d('2026-01-31')`, or a formula with its saved answer. */
export type TestCell = string | number | { formula: string; value: number } | undefined
export const d = (iso: string) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse('1899-12-30T00:00:00Z')) / 86_400_000)
export const formula = (text: string, iso: string): TestCell => ({ formula: text, value: d(iso) })

/** Builds a workbook the way Excel saves one: shared strings, cached formula answers. */
export function workbook(sheets: Record<string, TestCell[][]>): Uint8Array {
  const strings: string[] = [],
    esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  const column = (n: number) => String.fromCharCode(65 + n),
    files: Record<string, Uint8Array> = {}
  const names = Object.keys(sheets)
  names.forEach((name, i) => {
    const rows = sheets[name]
      .map(
        (row, y) =>
          `<row r="${y + 1}">${row
            .map((c, x) => {
              if (c === undefined || c === '') return ''
              const ref = `${column(x)}${y + 1}`
              if (typeof c === 'number') return `<c r="${ref}"><v>${c}</v></c>`
              if (typeof c === 'object') return `<c r="${ref}"><f>${esc(c.formula)}</f><v>${c.value}</v></c>`
              return `<c r="${ref}" t="s"><v>${strings.push(c) - 1}</v></c>`
            })
            .join('')}</row>`,
      )
      .join('')
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(`<worksheet><sheetData>${rows}</sheetData></worksheet>`)
  })
  files['xl/workbook.xml'] = strToU8(
    `<workbook><sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
  )
  files['xl/_rels/workbook.xml.rels'] = strToU8(
    `<Relationships>${names.map((_, i) => `<Relationship Id="rId${i + 1}" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`,
  )
  files['xl/sharedStrings.xml'] = strToU8(`<sst>${strings.map((s) => `<si><t>${esc(s)}</t></si>`).join('')}</sst>`)
  return zipSync(files)
}
