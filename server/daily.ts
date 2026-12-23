// Runs every hour. Tells each phone about the day's work once, and writes last month's report when a month ends.
import { FARM_TIME, todayIso } from '../src/dates.ts'
import { createEmptyFarm } from '../src/farm-data.ts'
import type { FarmData } from '../src/farm-data.ts'
import { reportFor, reportId, reportsDue } from '../src/report.ts'
import { workFor } from '../src/rules.ts'
import type { Task } from '../src/rules.ts'
import { applyRows } from '../src/sync.ts'
import type { Row } from '../src/sync.ts'
import { quoteFor } from '../src/quotes.ts'
import { notify, prepareDb, vapidKeys, writeOps } from './api.ts'
import type { Db, Env } from './api.ts'

const load = async (db: Db, where: string) =>
  applyRows(createEmptyFarm(), (await db.prepare(`SELECT kind, rid, json, qty, gone, rev, by, at FROM records WHERE gone = 0 AND json IS NOT NULL AND (${where})`).all<Row>()).results)

export function farmClock(now: Date, timeZone: string) {
  const hour = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hourCycle: 'h23' }).format(now)
  return { today: todayIso(now, timeZone), hour: Number(hour) }
}

/** What one person needs to hear: a worker gets their own farm and their own reminders, a director gets everything. */
export function messageFor(farm: FarmData, today: string, who: { role: string; siteId: string; staffId: string }, newReports: string[] = []) {
  const { late, today: due } = workFor(farm, today)
  const mine = (t: Task) => who.role === 'Director' || (t.staffId ? t.staffId === who.staffId : !who.siteId || !t.siteId || t.siteId === who.siteId)
  const jobs = [...due.filter(mine), ...late.filter(mine)],
    dueCount = due.filter(mine).length
  const news = who.role === 'Director' ? newReports.map((t) => `Ready to read: ${t}`) : []
  if (!jobs.length && news.length) return { title: 'New farm report', body: [...news, '', quoteFor(today, farm.quotes)].join('\n') }
  if (!jobs.length) return null
  const lines = jobs.slice(0, 5).map((t, i) => `${t.sow ? `${t.sow.stage} ${t.name}` : t.name}: ${t.title}${i >= dueCount ? ' (late)' : ''}`)
  if (jobs.length > 5) lines.push(`and ${jobs.length - 5} more`)
  lines.push(...news, '', quoteFor(today, farm.quotes))
  return { title: `${jobs.length} farm ${jobs.length === 1 ? 'job' : 'jobs'} today`, body: lines.join('\n') }
}

export async function daily(env: Env, now = new Date()) {
  const db = env.DB
  await prepareDb(db)
  const { today, hour } = farmClock(now, FARM_TIME)

  // One report in each run, to stay within the free plan's short time limit.
  const settled = "SELECT 1 AS x FROM records WHERE (kind = 'reports' AND rid = ?1) OR (kind = 'doneSteps' AND rid = ?2 AND gone = 0) UNION SELECT 1 FROM keep WHERE name = ?2"
  for (const period of hour >= 1 ? reportsDue(today) : []) {
    const id = reportId(period)
    if (await db.prepare(settled).bind(id, `report:${id}`).first()) continue
    const farm = await load(db, "kind <> 'reports'")
    const report = reportFor(farm, period, today)
    if (!report) await db.prepare('INSERT OR IGNORE INTO keep (name, value) VALUES (?, ?)').bind(`report:${id}`, 'nothing recorded').run()
    if (report) {
      await writeOps(db, [{ id: `auto-${id}`, kind: 'reports', rid: id, json: JSON.stringify(report), qty: 0, gone: 0 }], 'app', 'the app', now.toISOString())
      return `report ${id}`
    }
  }

  const setting = await db.prepare("SELECT json FROM records WHERE kind = 'settings' AND rid = 'notifyHour'").first<{ json: string }>(),
    start = setting ? Number(setting.json) : 6
  // Tries again for a few hours if something was down, but never wakes anyone in the evening.
  if (hour < start || hour > start + 3) return 'not now'
  const devices = (
    await db
      .prepare('SELECT d.token, d.sub, p.role, p.site_id AS siteId, p.staff_id AS staffId FROM devices d JOIN people p ON p.id = d.person WHERE d.sub IS NOT NULL AND p.active = 1 AND COALESCE(d.notified, ?1) <> ?2 LIMIT 15')
      .bind('', today)
      .all<{ token: string; sub: string; role: string; siteId: string; staffId: string }>()
  ).results
  if (!devices.length) return 'everyone told'
  const farm = await load(
    db,
    "(kind = 'pigs' AND json ->> '$.status' = 'Active') OR kind IN ('breeding', 'reminders', 'staff', 'sites', 'settings', 'doneSteps')",
  )
  const keys = await vapidKeys(db),
    fresh = await db.prepare("SELECT json ->> '$.title' AS title FROM records WHERE kind = 'reports' AND gone = 0 AND by = 'the app' AND json ->> '$.savedOn' = ?").bind(today).all<{ title: string }>()
  const told: string[] = []
  await Promise.all(
    devices.map(async (d) => {
      const message = messageFor(farm, today, d, fresh.results.map((r) => r.title))
      if (!message || (await notify(db, env, d, message, keys))) told.push(d.token)
    }),
  )
  if (told.length) await db.prepare('UPDATE devices SET notified = ? WHERE token IN (SELECT value FROM json_each(?))').bind(today, JSON.stringify(told)).run()
  return `told ${told.length}`
}
