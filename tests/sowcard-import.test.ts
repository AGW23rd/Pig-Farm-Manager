import assert from 'node:assert/strict'
import test from 'node:test'
import { mergeSowCards, parseSowCards, stockAsCounts } from '../src/sowcard-import.ts'
import { cycle, d, farm, formula, pig, workbook } from './helpers.ts'
import type { TestCell } from './helpers.ts'

const _ = undefined
const heading = [
  'DATE OF HEAT',
  'DATE MATED',
  'BOAR ID',
  'FEED (60 DAYS)',
  'VACC LG(75 DAYS)',
  'VACC LG(100 DAYS)',
  'EXPECTED FARROWING',
  'DATE FARROWED',
  'REMARKS',
  'WEANING',
]
const top = (tag: string): TestCell[][] => [
  ['SIRE ID NO', 'S1', 'EARTAG', tag, _, _, 'BW', '1.4 KG'],
  ['DAM ID NO', 'D1', 'BREED', 'LY', _, _, 'WW', '7,9 KG'],
  ['DOB', d('2020-08-09'), 'ORIGIN', 'North farm', _, _, 'Arrival weight', '118 KG'],
  ['WEIGHT', 'X'],
  ['NO OF TEATS', '14'],
]
const litter: TestCell[] = [
  d('2021-03-14'),
  d('2021-03-15'),
  77,
  _,
  _,
  _,
  formula('D7+114', '2021-07-07'),
  d('2021-07-08'),
  '9 Piglets, 1 Still Birth',
  formula('J7+28', '2021-08-05'),
]
const indent = (row: TestCell[]): TestCell[] => [_, _, ...row]
const read = (sheets: Record<string, TestCell[][]>) => parseSowCards(workbook(sheets), 'cards.xlsx')

test('reads a tidy card', () => {
  const {
    cards: [card],
    warnings,
  } = read({ 9001: [...top('9001'), indent(heading), indent(litter)] })
  assert.deepEqual(
    [card.tag, card.sireId, card.damId, card.dateOfBirth, card.origin],
    ['9001', 'S1', 'D1', '2020-08-09', 'North farm'],
  )
  assert.deepEqual(
    [card.birthWeightKg, card.weaningWeightKg, card.arrivalWeightKg, card.currentWeightKg, card.teatCount],
    [1.4, 7.9, 118, null, 14],
  )
  const c = card.cycles[0]
  assert.deepEqual(
    [c.matingDate, c.boarId, c.farrowingDate, c.bornAlive, c.stillborn],
    ['2021-03-15', '77', '2021-07-08', 9, 1],
  )
  assert.deepEqual(warnings, [])
})

test('reads a card whose rows and labels slipped down by one', () => {
  const {
    cards: [card],
  } = read({
    9003: [
      ['SIRE ID NO', 'S1'],
      ['SIRE ID NO', 'D1', 'EARTAG', '9003'],
      ['DAM ID NO', d('2021-02-02'), 'BREED', 'LY'],
      ['DOB', _, 'ORIGIN', 'North farm'],
      [],
      ['WEIGHT', '121kg'],
      [],
      [],
      ['PRODUCTION RCORDS'],
      [],
      indent(heading),
      indent(litter),
    ],
  })
  assert.deepEqual(
    [card.sireId, card.damId, card.dateOfBirth, card.breed, card.currentWeightKg, card.cycles.length],
    ['S1', 'D1', '2021-02-02', 'LY', 121, 1],
  )
})

test('reads a breeding table that starts one column to the left', () => {
  const {
    cards: [card],
  } = read({ 10: [...top('10'), [_, ...heading], [_, ...litter]] })
  assert.deepEqual(
    [card.cycles[0].heatDate, card.cycles[0].matingDate, card.cycles[0].boarId],
    ['2021-03-14', '2021-03-15', '77'],
  )
})

test('trusts the sheet name over a copied ear tag, so two sows never become one', () => {
  const { cards, warnings } = read({
    9001: [...top('9001'), indent(heading)],
    9002: [...top('9001'), indent(heading)],
    'T 91': [...top('T91'), indent(heading)],
  })
  assert.deepEqual(cards.map((c) => c.tag).sort(), ['9001', '9002', 'T91'])
  assert.equal(warnings.length, 1)
  assert.match(warnings[0].text, /9001.*9002/)
})

test('understands results typed as words in any column', () => {
  const on = (iso: string, ...rest: TestCell[]) => indent([d(iso), d(iso), '1', _, _, _, ...rest])
  const {
    cards: [card],
  } = read({
    1: [
      ...top('1'),
      indent(heading),
      on('2021-02-19', _, 'Misacarried'),
      on('2021-04-10', 'Not pregnant'),
      on('2021-05-05', _, _, 'Returned to heat'),
      on('2021-05-27', _, _, 'Arboted'),
      indent([d('2021-07-20'), 'Skipped']),
      on('2021-08-10'),
      on('2021-09-02'),
    ],
  })
  assert.deepEqual(
    card.cycles.map((c) => c.status),
    ['Miscarried', 'Not pregnant', 'Not pregnant', 'Miscarried', 'Not served', 'Not pregnant', 'Planned'],
  )
})

test('a weaning date worked out by a formula is a plan, not a fact', () => {
  const one = read({ 1: [...top('1'), indent(heading), indent(litter)] }).cards[0].cycles[0]
  assert.deepEqual([one.status, one.weaningDate], ['Farrowed', ''])
  const served = read({ 1: [...top('1'), indent(heading), indent(litter), indent([d('2021-08-10'), d('2021-08-10'), '2'])] })
    .cards[0].cycles[0]
  assert.deepEqual([served.status, served.weaningDate], ['Weaned', '2021-08-05'])
  const typed = read({ 1: [...top('1'), indent(heading), indent([...litter.slice(0, 9), d('2021-07-31')])] }).cards[0].cycles[0]
  assert.deepEqual([typed.status, typed.weaningDate], ['Weaned', '2021-07-31'])
})

test('flags dates that cannot be right and ignores 1900 dates from empty formulas', () => {
  const {
    cards: [card],
    warnings,
  } = read({
    1: [
      ...top('1'),
      indent(heading),
      indent([
        d('2021-02-19'),
        d('2021-02-19'),
        '1',
        { formula: 'D7+60', value: 60 },
        _,
        _,
        { formula: 'D7+114', value: 114 },
        d('2022-07-29'),
        '11 Piglets',
      ]),
    ],
  })
  assert.equal(card.cycles[0].expectedFarrowDate, '2021-06-13')
  assert.match(warnings[0].text, /525 days is not a normal pregnancy/)
})

test('reads the stock sheet and turns it into a head count', () => {
  const { stock } = read({
    1: [...top('1'), indent(heading)],
    LIVESTOCK: [
      ['STOCK'],
      ['MARKET'],
      ['Porkers', 'Growers', 'Piglets', 'Weaners', 'LACTATING', 'PREGNANT', 'TO CONFIRM', 'DRY', 'BOER'],
      [12, 50, 20, 30, 4, 6, 2, 1, 2],
    ],
  })
  assert.deepEqual(stockAsCounts(stock), { Sow: 13, Boar: 2, Piglet: 20, Weaner: 30, Grower: 50, Porker: 12 })
})

test('importing twice changes nothing; an updated card fills in the result', () => {
  const before = workbook({ 1: [...top('1'), indent(heading), indent([d('2021-03-14'), d('2021-03-15'), 77])] })
  const after = workbook({ 1: [...top('1'), indent(heading), indent(litter)] })
  const first = mergeSowCards(farm(), parseSowCards(before, 'a'), 'now')
  assert.deepEqual(first.summary, { newSows: 1, updatedSows: 0, newCycles: 1, updatedCycles: 0 })
  assert.deepEqual(mergeSowCards(first.farm, parseSowCards(before, 'a'), 'now').summary, {
    newSows: 0,
    updatedSows: 0,
    newCycles: 0,
    updatedCycles: 0,
  })
  const second = mergeSowCards(first.farm, parseSowCards(after, 'b'), 'now')
  assert.deepEqual(second.summary, { newSows: 0, updatedSows: 1, newCycles: 0, updatedCycles: 1 })
  assert.deepEqual([second.farm.breeding[0].status, second.farm.breeding[0].bornAlive], ['Farrowed', 9])
})

test('a doubtful card is marked for checking, with the reason', () => {
  const { farm: f } = mergeSowCards(farm(), read({ 9002: [...top('9001'), indent(heading)] }), 'now')
  assert.equal(f.pigs[0].needsReview, true)
  assert.match(f.pigs[0].statusNote, /ear tag 9001/)
})

test('an import never overwrites what was typed in the app', () => {
  const mine = farm({
    pigs: [pig('1', { breed: 'Duroc' })],
    breeding: [
      cycle('1', {
        heatDate: '2021-03-14',
        matingDate: '2021-03-15',
        boarId: 'MY BOAR',
        farrowingDate: '2021-07-09',
        bornAlive: 12,
        weaningDate: '2021-08-06',
        weanedCount: 11,
        status: 'Weaned',
      }),
    ],
  })
  const { farm: merged } = mergeSowCards(mine, read({ 1: [...top('1'), indent(heading), indent(litter)] }), 'now')
  assert.equal(merged.pigs[0].breed, 'Duroc')
  const r = merged.breeding[0]
  assert.deepEqual([r.boarId, r.farrowingDate, r.bornAlive, r.weanedCount, r.status], ['MY BOAR', '2021-07-09', 12, 11, 'Weaned'])
})

test('wrong files are refused with a reason', () => {
  assert.throws(() => parseSowCards(new TextEncoder().encode('not a workbook'), 'x'), /not an Excel workbook/)
  assert.throws(() => read({ Sheet1: [['Shopping', 'list']] }), /No sow cards/)
})
