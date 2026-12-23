// The shared farm: who may come in, what they may see and change, and one list of records for every phone.
import { FARM_TIME, periodOf, todayIso } from '../src/dates.ts'
import type { Period } from '../src/dates.ts'
import { createEmptyFarm } from '../src/farm-data.ts'
import type { SavedReport } from '../src/farm-data.ts'
import { reportFor, withoutMoney } from '../src/report.ts'
import { KINDS, applyRows } from '../src/sync.ts'
import type { Op, Row } from '../src/sync.ts'
import { newVapid, sendPush } from './push.ts'
import type { Subscription, Vapid } from './push.ts'

type Bound = { all<T>(): Promise<{ results: T[] }>; first<T>(): Promise<T | null>; run(): Promise<unknown> }
type Statement = Bound & { bind(...values: unknown[]): Statement }
export type Db = { prepare(sql: string): Statement; batch(list: Statement[]): Promise<unknown[]> }
export type Env = { DB: Db; SETUP_CODE?: string; CONTACT?: string; fetch?: typeof fetch }

export type Role = 'Director' | 'Manager' | 'Worker'
const ROLES: Role[] = ['Director', 'Manager', 'Worker']
export type Me = { id: string; name: string; role: Role; siteId: string; staffId: string }

const TABLES = `
CREATE TABLE IF NOT EXISTS records (kind TEXT, rid TEXT, json TEXT, qty REAL NOT NULL DEFAULT 0, gone INTEGER NOT NULL DEFAULT 0, rev INTEGER NOT NULL, creator TEXT, by TEXT, at TEXT, PRIMARY KEY (kind, rid)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS records_rev ON records (rev);
CREATE TABLE IF NOT EXISTS ops (n INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, batch TEXT NOT NULL, kind TEXT, rid TEXT, json TEXT, qty REAL, gone INTEGER, person TEXT, by TEXT, at TEXT);
CREATE INDEX IF NOT EXISTS ops_batch ON ops (batch);
CREATE TABLE IF NOT EXISTS people (id TEXT PRIMARY KEY, name TEXT, role TEXT, site_id TEXT, staff_id TEXT, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS invites (code TEXT PRIMARY KEY, person TEXT, expires TEXT);
CREATE TABLE IF NOT EXISTS devices (token TEXT PRIMARY KEY, person TEXT, seen TEXT, sub TEXT, notified TEXT);
CREATE TABLE IF NOT EXISTS keep (name TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS files (id TEXT, part INTEGER, data TEXT, PRIMARY KEY (id, part));
CREATE TABLE IF NOT EXISTS tries (who TEXT, hour TEXT, n INTEGER, PRIMARY KEY (who, hour))`

const ready = new WeakSet<Db>()
export async function prepareDb(db: Db) {
  if (ready.has(db)) return
  await db.batch(TABLES.split(';').map((sql) => db.prepare(sql.trim())))
  ready.add(db)
}

class Refusal extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}
const hash = async (s: string) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('')
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const randomCode = () => [...crypto.getRandomValues(new Uint8Array(10))].map((b) => LETTERS[b % 32]).join('')
const cleanCode = (s: unknown) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
const str = (v: unknown, max = 80) => String(v ?? '').trim().slice(0, max)

const DIRECTORS_ONLY = ['transactions', 'staff', 'sites', 'settings'],
  LONGEST = 30_000,
  LONGEST_REPORT = 900_000,
  MOST_PARTS = 12,
  PART = 900_000

export const load = async (db: Db, where: string) =>
  applyRows(createEmptyFarm(), (await db.prepare(`SELECT kind, rid, json, qty, gone, rev, by, at FROM records WHERE gone = 0 AND json IS NOT NULL AND (${where})`).all<Row>()).results)

async function whoIs(db: Db, request: Request): Promise<{ me: Me; token: string }> {
  const token = await hash((request.headers.get('Authorization') ?? '').replace(/^Bearer /, ''))
  const me = await db
    .prepare('SELECT p.id, p.name, p.role, p.site_id AS siteId, p.staff_id AS staffId FROM devices d JOIN people p ON p.id = d.person WHERE d.token = ? AND p.active = 1')
    .bind(token)
    .first<Me>()
  if (!me) throw new Refusal(401, 'This phone is not connected to the farm any more. Ask a director for a new code.')
  return { me, token }
}

async function joinFarm(db: Db, env: Env, body: { code?: string; name?: string }, ip: string, now: string) {
  const hour = now.slice(0, 13)
  const tried = await db
    .prepare('INSERT INTO tries (who, hour, n) VALUES (?1, ?2, 1), (?3, ?2, 1) ON CONFLICT (who, hour) DO UPDATE SET n = n + 1 RETURNING who, n')
    .bind(await hash(ip), hour, 'everyone')
    .all<{ who: string; n: number }>()
  if (tried.results.some((t) => t.n > (t.who === 'everyone' ? 300 : 20)))
    throw new Refusal(429, 'Too many tries. Wait an hour, then try again.')
  const code = cleanCode(body.code),
    setup = cleanCode(env.SETUP_CODE)
  let person: string | undefined
  if (setup.length >= 8 && code === setup) {
    const name = str(body.name)
    if (!name) throw new Refusal(400, 'Type your name as well.')
    person = crypto.randomUUID()
    // Each setup code opens the door once. A new code set on the server lets a director back in if every phone is lost.
    try {
      await db.batch([
        db.prepare('INSERT INTO keep (name, value) VALUES (?, ?)').bind(`setup:${await hash(setup)}`, now),
        db.prepare("INSERT INTO people (id, name, role, site_id, staff_id) VALUES (?, ?, 'Director', '', '')").bind(person, name),
      ])
    } catch {
      throw new Refusal(403, 'The setup code has been used already. Ask a director for your own code.')
    }
  } else if (code.length === 10) {
    const found = await db.prepare('DELETE FROM invites WHERE code = ? AND expires > ? RETURNING person').bind(await hash(code), now).first<{ person: string }>()
    person = found?.person
  }
  if (!person) throw new Refusal(403, 'That code is not right, or it is more than 7 days old. Ask a director for a new one.')
  const token = b64url(crypto.getRandomValues(new Uint8Array(32)))
  await db.prepare('INSERT INTO devices (token, person, seen) VALUES (?, ?, ?)').bind(await hash(token), person, now).run()
  return { token, me: await db.prepare('SELECT id, name, role, site_id AS siteId, staff_id AS staffId FROM people WHERE id = ?').bind(person).first<Me>() }
}
const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

type Ready = { id: string; kind: string; rid: string; json: string | null; qty: number; gone: number }

/** Workers record what happens on the farm. They cannot see or set prices, or delete what someone else recorded. */
async function limitWorker(db: Db, me: Me, ops: Ready[], refused: { id: string; why: string }[]) {
  const wanted = JSON.stringify(ops.map((o) => [o.kind, o.rid]))
  const known = new Map(
    (
      await db
        .prepare(
          "SELECT r.kind, r.rid, r.creator, r.gone, r.json ->> '$.cost' AS cost FROM json_each(?) j JOIN records r ON r.kind = j.value ->> 0 AND r.rid = j.value ->> 1",
        )
        .bind(wanted)
        .all<{ kind: string; rid: string; creator: string; gone: number; cost: number | null }>()
    ).results.map((r) => [`${r.kind}:${r.rid}`, r]),
  )
  const prices = ops.some((o) => o.kind === 'feedRecords')
    ? new Map((await db.prepare("SELECT rid, json ->> '$.costPerKg' AS price FROM records WHERE kind = 'feedItems'").all<{ rid: string; price: number }>()).results.map((r) => [r.rid, r.price]))
    : new Map<string, number>()
  return ops.filter((o) => {
    const old = known.get(`${o.kind}:${o.rid}`),
      no = (why: string) => {
        refused.push({ id: o.id, why })
        return false
      }
    if (DIRECTORS_ONLY.includes(o.kind) || (o.kind === 'reports' && me.role !== 'Manager')) return no('Only a director can change that.')
    if (o.gone && old && old.creator !== me.id && o.kind !== 'doneSteps') return no('Only a director can delete what someone else recorded.')
    if (o.kind === 'feedItems') {
      if (!old || old.gone || o.gone) return no('Only a director can add or remove a feed.')
      o.json = null
    }
    if (o.json && (o.kind === 'health' || o.kind === 'feedRecords')) {
      const value = JSON.parse(o.json) as { cost: number; feedId?: string; quantityKg?: number }
      value.cost = old ? (old.cost ?? 0) : o.kind === 'feedRecords' ? Math.round((value.quantityKg ?? 0) * (prices.get(value.feedId ?? '') ?? 0) * 100) / 100 : 0
      o.json = JSON.stringify(value)
    }
    return true
  })
}

/** The farm manager's phone has no money on it, so the report they save is written again here from all the records. */
async function managerReports(db: Db, me: Me, ops: Ready[], refused: { id: string; why: string }[], now: string) {
  const ready: Ready[] = []
  for (const o of ops) {
    const old = await db.prepare("SELECT json, creator, gone FROM records WHERE kind = 'reports' AND rid = ?").bind(o.rid).first<{ json: string; creator: string; gone: number }>(),
      sent = o.json ? (JSON.parse(o.json) as SavedReport) : null
    if (o.gone || !sent) {
      ready.push({ ...o, json: null })
      continue
    }
    if (sent.kind === 'File') {
      if (old && old.creator !== me.id) refused.push({ id: o.id, why: 'Only a director can change that file.' })
      else ready.push({ ...o, json: JSON.stringify({ ...sent, doc: undefined }) })
      continue
    }
    const was = old && !old.gone ? (JSON.parse(old.json) as SavedReport) : null,
      notes = str(sent.notes, 5000)
    if (was && (was.kind === 'File' || was.file)) {
      refused.push({ id: o.id, why: 'Only a director can change that file.' })
      continue
    }
    if (was?.doc && JSON.stringify(withoutMoney(was.doc)) === JSON.stringify(sent.doc)) {
      ready.push({ ...o, json: JSON.stringify({ ...was, notes }) })
      continue
    }
    const [, kind, start] = /^(week|month|year)-(\d{4}-\d\d-\d\d)$/.exec(o.rid) ?? [],
      period = start && !Number.isNaN(Date.parse(start)) ? periodOf(start, kind as Period['kind']) : null,
      report = period?.start === start && period ? reportFor(await load(db, "kind <> 'reports'"), period, todayIso(new Date(now), FARM_TIME)) : null
    if (report) ready.push({ ...o, json: JSON.stringify({ ...report, notes }) })
    else refused.push({ id: o.id, why: 'Nothing was recorded in that time, so there is no report to save.' })
  }
  return ready
}

export async function writeOps(db: Db, ops: Ready[], person: string, by: string, now: string) {
  if (!ops.length) return
  const batch = crypto.randomUUID()
  await db.batch([
    // A step that was sent twice because the signal dropped is ignored the second time.
    db
      .prepare(
        `INSERT OR IGNORE INTO ops (id, batch, kind, rid, json, qty, gone, person, by, at)
         SELECT value ->> '$.id', ?2, value ->> '$.kind', value ->> '$.rid', value ->> '$.json', value ->> '$.qty', value ->> '$.gone', ?3, ?4, ?5 FROM json_each(?1)`,
      )
      .bind(JSON.stringify(ops), batch, person, by, now),
    db
      .prepare(
        `INSERT INTO records (kind, rid, json, qty, gone, rev, creator, by, at)
         SELECT kind, rid, json, qty, gone, n, person, by, at FROM ops WHERE batch = ? ORDER BY n
         ON CONFLICT (kind, rid) DO UPDATE SET
           json = COALESCE(excluded.json, json),
           qty = CASE WHEN excluded.gone THEN 0 ELSE qty + excluded.qty END,
           gone = CASE WHEN excluded.json IS NULL AND NOT excluded.gone THEN gone ELSE excluded.gone END,
           rev = excluded.rev, by = excluded.by, at = excluded.at`,
      )
      .bind(batch),
  ])
}

async function sync(db: Db, me: Me, token: string, body: { since?: number; ops?: Op[] }, now: string) {
  const refused: { id: string; why: string }[] = []
  let ops: Ready[] = []
  for (const o of (Array.isArray(body.ops) ? body.ops : []).slice(0, 300)) {
    const json = o.gone || o.value === null || o.value === undefined ? null : JSON.stringify(o.value)
    const fine = o && KINDS.includes(o.kind) && typeof o.id === 'string' && o.id.length <= 80 && typeof o.rid === 'string' && o.rid.length > 0 && o.rid.length <= 200
    if (!fine || !Number.isFinite(o.qty ?? 0) || (json?.length ?? 0) > (o.kind === 'reports' ? LONGEST_REPORT : LONGEST)) {
      refused.push({ id: String(o?.id), why: 'One change was not in a form the farm could keep.' })
      continue
    }
    ops.push({ id: o.id, kind: o.kind, rid: o.rid, json, qty: o.qty ?? 0, gone: o.gone ? 1 : 0 })
  }
  const worker = me.role !== 'Director'
  if (worker && ops.length) ops = await limitWorker(db, me, ops, refused)
  const reports = me.role === 'Manager' ? ops.filter((o) => o.kind === 'reports') : []
  await writeOps(db, reports.length ? ops.filter((o) => o.kind !== 'reports') : ops, me.id, me.name, now)
  if (reports.length) await writeOps(db, await managerReports(db, me, reports, refused, now), me.id, me.name, now)
  const LIMIT = 800,
    hidden = me.role === 'Director' ? '' : me.role === 'Manager' ? "AND kind <> 'transactions'" : "AND kind NOT IN ('transactions', 'reports')"
  const all = (
    await db
      .prepare(
        `SELECT kind, rid, ${worker ? "json_remove(json, '$.cost', '$.costPerKg') AS json" : 'json'}, qty, gone, rev, by, at, creator FROM records
         WHERE rev > ? ${hidden} ORDER BY rev LIMIT ${LIMIT}`,
      )
      .bind(Number(body.since) || 0)
      .all<Row & { creator: string }>()
  ).results
  const rows = all.flatMap(({ creator, ...row }): Row[] => {
    if (me.role !== 'Manager' || row.kind !== 'reports' || !row.json) return [row]
    const report = JSON.parse(row.json) as SavedReport
    // An uploaded file can have money in it, and nobody has checked. Only the person who added it and the directors see it.
    if (report.kind === 'File' || report.file) return creator === me.id ? [row] : []
    return [{ ...row, json: JSON.stringify(report.doc ? { ...report, doc: withoutMoney(report.doc) } : report) }]
  })
  await db.prepare('UPDATE devices SET seen = ? WHERE token = ?').bind(now, token).run()
  return { me, rows, refused, more: all.length === LIMIT, rev: all.at(-1)?.rev ?? (Number(body.since) || 0) }
}

async function invite(db: Db, person: string, now: string) {
  const code = randomCode()
  await db.batch([
    db.prepare('DELETE FROM invites WHERE person = ?').bind(person),
    db.prepare('INSERT INTO invites (code, person, expires) VALUES (?, ?, ?)').bind(await hash(code), person, new Date(Date.parse(now) + 7 * 864e5).toISOString()),
  ])
  return `${code.slice(0, 5)}-${code.slice(5)}`
}

export async function vapidKeys(db: Db): Promise<Vapid> {
  const read = () => db.prepare("SELECT value FROM keep WHERE name = 'vapid'").first<{ value: string }>()
  const saved = await read()
  if (saved) return JSON.parse(saved.value) as Vapid
  await db.prepare("INSERT OR IGNORE INTO keep (name, value) VALUES ('vapid', ?)").bind(JSON.stringify(await newVapid())).run()
  return JSON.parse((await read())!.value) as Vapid
}

/** Only the companies that run phone notifications. Anything else could be used to make this server call other machines. */
const PUSH_HOSTS = /(^|\.)(googleapis\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/
const goodSub = (s: Subscription | undefined): s is Subscription => {
  try {
    const url = new URL(s!.endpoint)
    return url.protocol === 'https:' && PUSH_HOSTS.test(url.hostname) && s!.endpoint.length < 1000 && s!.keys.p256dh.length < 200 && s!.keys.auth.length < 60
  } catch {
    return false
  }
}

/** Sends to one phone. A phone that has removed the app is forgotten. */
export async function notify(db: Db, env: Env, device: { token: string; sub: string }, message: { title: string; body: string }, keys: Vapid) {
  const status = await sendPush(JSON.parse(device.sub) as Subscription, JSON.stringify(message), keys, env.CONTACT || 'mailto:farm@example.com', env.fetch ?? fetch).catch(() => 0)
  if (status === 404 || status === 410) await db.prepare('UPDATE devices SET sub = NULL WHERE token = ?').bind(device.token).run()
  return status >= 200 && status < 300
}

async function route(request: Request, env: Env, path: string[], now: string): Promise<unknown> {
  const db = env.DB,
    [head, id, last] = path,
    method = request.method
  if (method === 'GET' && head === 'status') return { farm: 'shared', ready: cleanCode(env.SETUP_CODE).length >= 8 }
  const body = async <T>() => (await request.json().catch(() => ({}))) as T
  if (method === 'POST' && head === 'join') return joinFarm(db, env, await body(), request.headers.get('CF-Connecting-IP') ?? 'local', now)

  const { me, token } = await whoIs(db, request)
  if (method === 'POST' && head === 'sync') return sync(db, me, token, await body(), now)
  if (method === 'POST' && head === 'leave') {
    await db.prepare('DELETE FROM devices WHERE token = ?').bind(token).run()
    return {}
  }
  if (head === 'push') {
    if (method === 'GET') return { key: (await vapidKeys(db)).publicKey }
    if (method === 'DELETE') {
      await db.prepare('UPDATE devices SET sub = NULL WHERE token = ?').bind(token).run()
      return {}
    }
    if (id === 'test') {
      const device = await db.prepare('SELECT token, sub FROM devices WHERE token = ? AND sub IS NOT NULL').bind(token).first<{ token: string; sub: string }>()
      const sent = device && (await notify(db, env, device, { title: 'Notifications work', body: 'You will be told each morning when there is farm work to do.' }, await vapidKeys(db)))
      if (!sent) throw new Refusal(502, 'The test did not go through. Turn notifications off and on again.')
      return {}
    }
    const { sub } = await body<{ sub?: Subscription }>()
    if (!goodSub(sub)) throw new Refusal(400, 'This browser’s notification service is not supported.')
    await db.prepare('UPDATE devices SET sub = ? WHERE token = ?').bind(JSON.stringify({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } }), token).run()
    return {}
  }

  if (me.role === 'Manager' && head === 'files' && id) {
    const record = await db.prepare("SELECT creator FROM records WHERE kind = 'reports' AND rid = ?").bind(id).first<{ creator: string }>()
    if (record ? record.creator !== me.id : method !== 'PUT') throw new Refusal(403, 'Only a director can open that file.')
  } else if (me.role !== 'Director') throw new Refusal(403, 'Only a director can do that.')
  if (head === 'people') {
    if (method === 'GET')
      return {
        people: (
          await db
            .prepare(
              `SELECT p.id, p.name, p.role, p.site_id AS siteId, p.staff_id AS staffId, COUNT(d.token) AS phones, COUNT(d.sub) AS alerts, MAX(d.seen) AS seen
               FROM people p LEFT JOIN devices d ON d.person = p.id WHERE p.active = 1 GROUP BY p.id ORDER BY p.role, p.name`,
            )
            .all()
        ).results,
      }
    if (method === 'POST' && !id) {
      const p = await body<Partial<Me>>(),
        name = str(p.name),
        person = crypto.randomUUID()
      if (!name) throw new Refusal(400, 'Type a name.')
      await db
        .prepare('INSERT INTO people (id, name, role, site_id, staff_id) VALUES (?, ?, ?, ?, ?)')
        .bind(person, name, ROLES.find((r) => r === p.role) ?? 'Worker', str(p.siteId), str(p.staffId))
        .run()
      return { code: await invite(db, person, now) }
    }
    const person = await db.prepare('SELECT id FROM people WHERE id = ? AND active = 1').bind(id).first<{ id: string }>()
    if (!person) throw new Refusal(404, 'That person is no longer on the list.')
    if (method === 'POST' && last === 'code') return { code: await invite(db, person.id, now) }
    if (method === 'POST' && last === 'role') {
      if (person.id === me.id) throw new Refusal(400, 'You cannot change your own role. Ask another director.')
      const { role: wanted } = await body<{ role?: string }>(),
        role = ROLES.find((r) => r === wanted)
      if (!role) throw new Refusal(400, 'Choose what they are.')
      await db.prepare('UPDATE people SET role = ? WHERE id = ?').bind(role, person.id).run()
      return {}
    }
    if (method === 'DELETE') {
      if (person.id === me.id) throw new Refusal(400, 'You cannot remove yourself. Ask another director.')
      await db.batch([
        db.prepare('UPDATE people SET active = 0 WHERE id = ?').bind(person.id),
        db.prepare('DELETE FROM devices WHERE person = ?').bind(person.id),
        db.prepare('DELETE FROM invites WHERE person = ?').bind(person.id),
      ])
      return {}
    }
  }
  if (head === 'files' && id) {
    const part = Number(last)
    if (!Number.isInteger(part) || part < 0 || part >= MOST_PARTS || id.length > 80) throw new Refusal(400, 'That file is too big.')
    if (method === 'PUT') {
      const data = await request.text()
      if (data.length > PART) throw new Refusal(413, 'That file is too big.')
      await db.prepare('INSERT OR REPLACE INTO files (id, part, data) VALUES (?, ?, ?)').bind(id, part, data).run()
      return {}
    }
    const found = await db.prepare('SELECT data FROM files WHERE id = ? AND part = ?').bind(id, part).first<{ data: string }>()
    if (!found) throw new Refusal(404, 'That file is not on the farm any more.')
    return found
  }
  throw new Refusal(404, 'Not found.')
}

export async function handleApi(request: Request, env: Env, now = new Date().toISOString()): Promise<Response> {
  const answer = (value: unknown, status = 200) =>
    new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
  try {
    await prepareDb(env.DB)
    return answer(await route(request, env, new URL(request.url).pathname.split('/').slice(2).map(decodeURIComponent), now))
  } catch (e) {
    if (e instanceof Refusal) return answer({ error: e.message }, e.status)
    console.error(e)
    return answer({ error: 'The shared farm had a problem. Your change is still on this phone and will be sent again.' }, 500)
  }
}
