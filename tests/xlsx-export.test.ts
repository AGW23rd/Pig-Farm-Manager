import assert from 'node:assert/strict'
import test from 'node:test'
import { readWorkbook } from '../src/sowcard-import.ts'
import { buildXlsxWorkbook } from '../src/xlsx-export.ts'

test('an exported workbook reads back exactly', () => {
  const [sheet] = readWorkbook(
    buildXlsxWorkbook([
      {
        name: 'Sows & boars',
        headers: ['Tag', 'Born'],
        rows: [
          ['<9001>', 12],
          ['"A" & \'B\'', null],
        ],
      },
    ]),
  )
  assert.equal(sheet.name, 'Sows & boars')
  assert.deepEqual(
    sheet.rows.slice(1).map((r) => [...r.values()].map((c) => c.value)),
    [['Tag', 'Born'], ['<9001>', 12], ['"A" & \'B\'']],
  )
})
