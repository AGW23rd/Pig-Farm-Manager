// Dates are plain 'YYYY-MM-DD' strings in the farm's own time zone. They sort as text.

const pad = (n: number) => String(n).padStart(2, '0')
const toIso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const noon = (iso: string) => new Date(`${iso}T12:00:00`)

/** Where the pigs are. A director abroad must see and record the farm's day, not their own. */
export const FARM_TIME = 'Africa/Mbabane'
export const todayIso = (now = new Date(), timeZone = FARM_TIME) => {
  const part = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now).map((p) => [p.type, p.value]),
  )
  return `${part.year}-${part.month}-${part.day}`
}

export function isIsoDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && toIso(noon(value)) === value
}

export function addDays(iso: string, days: number): string {
  if (!isIsoDate(iso)) return ''
  const d = noon(iso)
  d.setDate(d.getDate() + days)
  return toIso(d)
}

/** Whole days from `from` to `to`; negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  return Math.round((noon(to).getTime() - noon(from).getTime()) / 86_400_000)
}

export type Period = { kind: 'week' | 'month'; start: string; end: string }

export function periodOf(anchor: string, kind: Period['kind']): Period {
  const d = noon(isIsoDate(anchor) ? anchor : todayIso())
  if (kind === 'month') {
    return {
      kind,
      start: toIso(new Date(d.getFullYear(), d.getMonth(), 1, 12)),
      end: toIso(new Date(d.getFullYear(), d.getMonth() + 1, 0, 12)),
    }
  }
  const monday = addDays(toIso(d), -((d.getDay() + 6) % 7))
  return { kind, start: monday, end: addDays(monday, 6) }
}

export function addMonths(iso: string, months: number): string {
  const d = noon(iso)
  return toIso(new Date(d.getFullYear(), d.getMonth() + months, 1, 12))
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export function showDate(iso: string, today = todayIso()): string {
  if (!isIsoDate(iso)) return iso || '–'
  const d = noon(iso)
  const year = iso.slice(0, 4) === today.slice(0, 4) ? '' : ` ${d.getFullYear()}`
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)}${year}`
}

export const showMonth = (iso: string) => `${MONTHS[noon(iso).getMonth()]} ${iso.slice(0, 4)}`
export const inPeriod = (iso: string | undefined, p: { start: string; end: string }) => !!iso && iso >= p.start && iso <= p.end
