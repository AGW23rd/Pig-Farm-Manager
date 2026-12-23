import type { BreedingStatus, FarmData, HealthRecord } from './farm-data.ts'

/** What a form hands over: every field as text. */
export type Values = Record<string, string>

export function money(amount: number, currency: string) {
  try {
    return new Intl.NumberFormat('en-ZA', {
      style: 'currency',
      currency,
      currencyDisplay: 'code',
      maximumFractionDigits: Math.abs(amount) >= 1000 ? 0 : 2,
    }).format(amount)
  } catch {
    return `${currency} ${amount.toFixed(2)}`
  }
}
export const kg = (n: number) => `${n.toLocaleString('en-ZA', { maximumFractionDigits: 1 })} kg`
/** Feed comes in bags of 50 kg. */
export const BAG_KG = 50
export const bags = (n: number) => `${(Math.round((n / BAG_KG) * 100) / 100).toLocaleString('en-ZA')} ${n === BAG_KG ? 'bag' : 'bags'} (${kg(n)})`
export const one = (n: number | null) => (n === null ? '–' : n.toFixed(1))
export const percent = (n: number | null) => (n === null ? '–' : `${Math.round(n * 100)}%`)
export const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`
export const numberOrNull = (v: Values, name: string) => (v[name] === '' || v[name] === undefined ? null : Number(v[name]))
export const tagOf = (farm: FarmData, id: string) => farm.pigs.find((p) => p.id === id)?.tag ?? 'Removed animal'
export const treated = (farm: FarmData, h: HealthRecord) => (h.pigId ? tagOf(farm, h.pigId) : h.group || 'Unnamed group')

export function download(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type })),
    a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
export const fileSafe = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'farm'

export const statusLabel = (s: BreedingStatus) => (s === 'Planned' ? 'Mated, waiting' : s === 'Review' ? 'Needs checking' : s)
