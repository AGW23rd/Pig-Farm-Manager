import assert from 'node:assert/strict'
import { test } from 'node:test'
import { handleApi } from '../server/api.ts'
import type { Env, Me } from '../server/api.ts'
import { daily, farmClock } from '../server/daily.ts'
import { b64, encrypt, unb64 } from '../server/push.ts'
import { createEmptyFarm, readFarm } from '../src/farm-data.ts'
import type { FarmData, FeedItem } from '../src/farm-data.ts'
import { periodOf } from '../src/dates.ts'
import { reportFor } from '../src/report.ts'
import { applyOps, applyRows, bringIn, diffFarm } from '../src/sync.ts'
import type { Op, Row } from '../src/sync.ts'
import { QUOTES, quoteFor } from '../src/quotes.ts'
import { testDb } from './d1.ts'
import { cycle, farm, pig } from './helpers.ts'

const SETUP = 'FIRST-DAY-CODE'
const newEnv = (more: Partial<Env> = {}): Env => ({ DB: testDb(), SETUP_CODE: SETUP, ...more })
async function call<T>(env: Env, method: string, path: string, token = '', body?: unknown, now?: string) {
  const r = await handleApi(
    new Request(`https://farm.test/api/${path}`, { method, headers: { Authorization: `Bearer ${token}` }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) }),
    env,
    now,
  )
  return { status: r.status, body: (await r.json()) as T & { error?: string } }
}
/** A phone: its own copy of the farm, and changes that wait until it syncs. */
class Phone {
  base = createEmptyFarm()
  ops: Op[] = []
  rev = 0
  refused: { why: string }[] = []
  env: Env
  token: string
  constructor(env: Env, token: string) {
    this.env = env
    this.token = token
  }
  get farm() {
    return applyOps(this.base, this.ops)
  }
  change(f: (farm: FarmData) => FarmData) {
    const before = this.farm,
      after = f(before)
    this.ops.push(...diffFarm(before, after))
    return () => this.ops.push(...diffFarm(after, before))
  }
  async sync() {
    const r = await call<{ rows: Row[]; rev: number; refused: { why: string }[] }>(this.env, 'POST', 'sync', this.token, { since: this.rev, ops: this.ops })
    assert.equal(r.status, 200, r.body.error)
    this.base = applyRows(this.base, r.body.rows)
    this.rev = r.body.rev
    this.refused = r.body.refused
    this.ops = []
  }
}
const director = async (env: Env) => new Phone(env, (await call<{ token: string }>(env, 'POST', 'join', '', { code: SETUP, name: 'Dee' })).body.token)
async function invited(env: Env, boss: Phone, who: Partial<Me>) {
  const { code } = (await call<{ code: string }>(env, 'POST', 'people', boss.token, who)).body
  return new Phone(env, (await call<{ token: string }>(env, 'POST', 'join', '', { code })).body.token)
}
const feed = (more: Partial<FeedItem> = {}): FeedItem => ({ id: 'meal', name: 'Meal', quantityKg: 500, reorderAtKg: 0, costPerKg: 6, supplier: '', ...more })

test('the setup code works once, and an invite code works once', async () => {
  const env = newEnv(),
    boss = await director(env)
  assert.equal((await call(env, 'POST', 'join', '', { code: SETUP, name: 'Eve' })).status, 403)
  const { code } = (await call<{ code: string }>(env, 'POST', 'people', boss.token, { name: 'Bo', role: 'Worker' })).body
  assert.match(code, /^[A-Z2-9]{5}-[A-Z2-9]{5}$/)
  assert.equal((await call(env, 'POST', 'join', '', { code: code.toLowerCase() })).status, 200)
  assert.equal((await call(env, 'POST', 'join', '', { code })).status, 403)
})
test('an invite code stops working after a week', async () => {
  const env = newEnv(),
    boss = await director(env)
  const { code } = (await call<{ code: string }>(env, 'POST', 'people', boss.token, { name: 'Bo' }, '2026-01-01T00:00:00.000Z')).body
  assert.equal((await call(env, 'POST', 'join', '', { code }, '2026-01-08T00:00:01.000Z')).status, 403)
})
test('without a setup code on the server nobody can claim the farm', async () => {
  for (const code of [undefined, '', 'short']) assert.equal((await call(newEnv({ SETUP_CODE: code }), 'POST', 'join', '', { code: code ?? '', name: 'Eve' })).status, 403)
})
test('guessing codes is stopped', async () => {
  const env = newEnv()
  let last = 0
  for (let i = 0; i < 22; i++) last = (await call(env, 'POST', 'join', '', { code: `AAAAA-AAA${i}` })).status
  assert.equal(last, 429)
})
test('strangers get nothing', async () => {
  const env = newEnv()
  for (const [m, p] of [['POST', 'sync'], ['GET', 'people'], ['GET', 'files/x/0'], ['POST', 'push']]) assert.equal((await call(env, m, p, 'nonsense', m === 'GET' ? undefined : {})).status, 401)
})

test('two phones end with the same farm', async () => {
  const env = newEnv(),
    a = await director(env),
    b = await invited(env, a, { name: 'Bo', role: 'Director' })
  a.change((f) => ({ ...f, pigs: [pig('101'), pig('102')], breeding: [cycle('101', { id: 'c1', matingDate: '2026-12-01' })] }))
  b.change((f) => ({ ...f, logs: [{ id: 'l1', date: '2026-12-02', siteId: '', category: 'Other', text: 'Fence', staffIds: [] }] }))
  await a.sync()
  await b.sync()
  await a.sync()
  assert.deepEqual(a.farm.pigs.map((p) => p.tag), ['101', '102'])
  assert.deepEqual(b.farm, a.farm)
  assert.equal((a.farm.logs[0] as { by?: string }).by, 'Bo')
})
test('feed given on two phones without a signal is all taken from the store', async () => {
  const env = newEnv(),
    a = await director(env),
    b = await invited(env, a, { name: 'Bo', role: 'Worker' })
  a.change((f) => ({ ...f, feedItems: [feed()] }))
  await a.sync()
  await b.sync()
  const use = (kg: number) => (f: FarmData) => ({ ...f, feedItems: f.feedItems.map((i) => ({ ...i, quantityKg: i.quantityKg - kg })) })
  a.change(use(40))
  b.change(use(25))
  assert.equal(b.farm.feedItems[0].quantityKg, 475)
  await a.sync()
  await b.sync()
  await a.sync()
  assert.equal(a.farm.feedItems[0].quantityKg, 435)
  assert.equal(b.farm.feedItems[0].quantityKg, 435)
  assert.equal(a.farm.feedItems[0].costPerKg, 6)
})
test('a change sent twice because the signal dropped counts once', async () => {
  const env = newEnv(),
    a = await director(env)
  a.change((f) => ({ ...f, feedItems: [feed()] }))
  const again = structuredClone(a.ops)
  await a.sync()
  a.ops = again
  await a.sync()
  assert.equal(a.farm.feedItems[0].quantityKg, 500)
})
test('undo takes back one change and keeps what others did since', async () => {
  const env = newEnv(),
    a = await director(env),
    b = await invited(env, a, { name: 'Bo', role: 'Director' })
  const undo = a.change((f) => ({ ...f, pigs: [pig('101')], feedItems: [feed()] }))
  await a.sync()
  await b.sync()
  b.change((f) => ({ ...f, pigs: [...f.pigs, pig('102')] }))
  await b.sync()
  undo()
  await a.sync()
  await b.sync()
  assert.deepEqual(b.farm.pigs.map((p) => p.tag), ['102'])
  assert.equal(b.farm.feedItems.length, 0)
  b.change((f) => ({ ...f, feedItems: [feed({ quantityKg: 10 })] }))
  await b.sync()
  assert.equal(b.farm.feedItems[0].quantityKg, 10)
})
test('a backup is added to the farm without removing anything', () => {
  const now = farm({ pigs: [pig('101')], farmName: 'A' }),
    out = bringIn(now, farm({ pigs: [pig('102')], farmName: 'B' }))
  assert.deepEqual(out.pigs.map((p) => p.tag), ['101', '102'])
  assert.equal(out.farmName, 'B')
})

test('a worker cannot see money, reports or prices, or change them', async () => {
  const env = newEnv(),
    a = await director(env),
    w = await invited(env, a, { name: 'Wo', role: 'Worker' })
  a.change((f) => ({
    ...f,
    transactions: [{ id: 't', date: '2026-12-01', direction: 'Income', category: 'Porker sale', amount: 9000, reference: '', pigId: '', notes: '' }],
    reports: [{ id: 'r', kind: 'File', title: 'x', date: '2026-12-01', savedOn: '2026-12-01', notes: '' }],
    feedItems: [feed()],
    health: [{ id: 'h', pigId: '', group: 'Pen 1', date: '2026-12-01', type: 'Treatment', treatment: 'X', dose: '', withdrawalDays: 0, cost: 120, notes: '' }],
  }))
  await a.sync()
  await w.sync()
  assert.equal(w.farm.transactions.length + w.farm.reports.length, 0)
  assert.ok(!JSON.stringify(w.base).includes('"cost"') && !JSON.stringify(w.base.feedItems).includes('costPerKg'))
  w.change((f) => ({
    ...f,
    farmName: 'Mine now',
    transactions: [{ id: 't2', date: '2026-12-01', direction: 'Expense', category: 'Other', amount: 1, reference: '', pigId: '', notes: '' }],
    health: f.health.map((h) => ({ ...h, dose: '5 ml' })),
    feedRecords: [{ id: 'u', date: '2026-12-02', feedId: 'meal', quantityKg: 10, group: '', cost: 0, notes: '' }],
    feedItems: f.feedItems.map((i) => ({ ...i, quantityKg: i.quantityKg - 10, name: 'Hacked' })),
  }))
  await w.sync()
  assert.equal(w.refused.length, 2)
  await a.sync()
  assert.equal(a.farm.farmName, 'AMS AgriPro Farms')
  assert.equal(a.farm.transactions.length, 1)
  assert.deepEqual([a.farm.health[0].dose, a.farm.health[0].cost], ['5 ml', 120])
  assert.equal(a.farm.feedRecords[0].cost, 60)
  assert.deepEqual([a.farm.feedItems[0].name, a.farm.feedItems[0].quantityKg], ['Meal', 490])
  for (const [m, p] of [['GET', 'people'], ['PUT', 'files/x/0'], ['GET', 'files/x/0']]) assert.equal((await call(env, m, p, w.token, m === 'GET' ? undefined : 'x')).status, 403)
})
test('the farm manager runs the reports and never receives money', async () => {
  const env = newEnv(),
    a = await director(env),
    m = await invited(env, a, { name: 'Max', role: 'Manager' }),
    id = 'month-2026-11-01'
  a.change((f) => ({
    ...f,
    pigs: [pig('101')],
    breeding: [cycle('101', { matingDate: '2026-07-20', farrowingDate: '2026-11-12', bornAlive: 11, status: 'Farrowed' })],
    transactions: [{ id: 't', date: '2026-11-05', direction: 'Income', category: 'Porker sale', amount: 98765, reference: '', pigId: '', notes: '' }],
    feedItems: [feed({ costPerKg: 7.31 })],
    reports: [{ id: 'old', kind: 'File', title: 'October 98765', date: '2026-10-31', savedOn: '2026-11-01', notes: '', file: { name: 'o.pdf', type: '', size: 3, parts: 1 } }],
  }))
  await a.sync()
  await m.sync()
  const save = (f: FarmData): FarmData => ({ ...f, reports: [{ ...reportFor(f, periodOf('2026-11-01', 'month'), '2026-12-22')!, notes: 'Good month' }, ...f.reports.filter((r) => r.id !== id)] })
  m.change(save)
  await m.sync()
  await a.sync()
  const full = () => JSON.stringify(a.farm.reports.find((r) => r.id === id)),
    clean = () => {
      const all = JSON.stringify(m.base).replace(/\u00a0/g, ' ')
      assert.ok(!/98.?765|7\.31|"money in"|Money in|Money out|in minus out|at cost/i.test(all))
    }
  // The manager's phone has no money, yet the directors' copy is complete.
  assert.match(full(), /98.?765/)
  assert.match(full(), /Good month/)
  clean()
  assert.match(JSON.stringify(m.farm.reports), /11 piglets born alive/)
  // Notes alone leave the figures as they were.
  a.change((f) => ({ ...f, transactions: [] }))
  await a.sync()
  m.change((f) => ({ ...f, reports: f.reports.map((r) => ({ ...r, notes: 'Second note' })) }))
  await m.sync()
  await a.sync()
  assert.match(full(), /98.?765/)
  assert.match(full(), /Second note/)
  clean()
  // Not their files, not the money, not the staff list, not a director's report.
  m.change((f) => ({ ...f, reports: [], farmName: 'Mine', transactions: [{ id: 'x', date: '2026-12-01', direction: 'Income', category: 'Other', amount: 1, reference: '', pigId: '', notes: '' }] }))
  await m.sync()
  assert.equal(m.refused.length, 2)
  await a.sync()
  assert.equal(a.farm.transactions.length, 0)
  assert.ok(a.farm.reports.some((r) => r.id === 'old'))
  await call(env, 'PUT', 'files/old/0', a.token, 'QUJD')
  assert.equal((await call(env, 'GET', 'files/old/0', m.token)).status, 403)
  assert.equal((await call(env, 'PUT', 'files/old/0', m.token, 'x')).status, 403)
  assert.equal((await call(env, 'GET', 'people', m.token)).status, 403)
})
test('a director can make a worker the farm manager without a new code', async () => {
  const env = newEnv(),
    a = await director(env),
    w = await invited(env, a, { name: 'Max', role: 'Worker' }),
    { people } = (await call<{ people: { id: string; name: string }[] }>(env, 'GET', 'people', a.token)).body,
    idOf = (n: string) => people.find((p) => p.name === n)!.id
  assert.equal((await call(env, 'POST', `people/${idOf('Max')}/role`, a.token, { role: 'Boss' })).status, 400)
  assert.equal((await call(env, 'POST', `people/${idOf('Max')}/role`, w.token, { role: 'Director' })).status, 403)
  assert.equal((await call(env, 'POST', `people/${idOf('Dee')}/role`, a.token, { role: 'Worker' })).status, 400)
  assert.equal((await call(env, 'POST', `people/${idOf('Max')}/role`, a.token, { role: 'Manager' })).status, 200)
  assert.equal((await call<{ me: Me }>(env, 'POST', 'sync', w.token, { since: 0, ops: [] })).body.me.role, 'Manager')
})
test('a worker can delete their own entry but not someone else’s', async () => {
  const env = newEnv(),
    a = await director(env),
    w = await invited(env, a, { name: 'Wo', role: 'Worker' })
  a.change((f) => ({ ...f, pigs: [pig('101')] }))
  await a.sync()
  await w.sync()
  w.change((f) => ({ ...f, pigs: [...f.pigs, pig('102')] }))
  await w.sync()
  w.change((f) => ({ ...f, pigs: [] }))
  await w.sync()
  await a.sync()
  assert.deepEqual(a.farm.pigs.map((p) => p.tag), ['101'])
  assert.match(w.refused[0].why, /director/)
})
test('a removed person loses access at once', async () => {
  const env = newEnv(),
    a = await director(env),
    w = await invited(env, a, { name: 'Wo', role: 'Worker' })
  const { people } = (await call<{ people: Me[] }>(env, 'GET', 'people', a.token)).body
  assert.equal((await call(env, 'DELETE', `people/${people.find((p) => p.name === 'Wo')!.id}`, a.token)).status, 200)
  assert.equal((await call(env, 'POST', 'sync', w.token, {})).status, 401)
  assert.equal((await call(env, 'DELETE', `people/${people.find((p) => p.name === 'Dee')!.id}`, a.token)).status, 400)
})
test('odd changes are refused without breaking the good ones', async () => {
  const env = newEnv(),
    a = await director(env)
  a.ops = [{ id: 'x', kind: 'nonsense', rid: 'a', value: 1 } as unknown as Op, { id: 'y', kind: 'logs', rid: 'big', value: 'x'.repeat(40_000) }, ...diffFarm(createEmptyFarm(), farm({ pigs: [pig("10'1")] }))]
  await a.sync()
  assert.equal(a.refused.length, 2)
  assert.equal(a.farm.pigs[0].tag, "10'1")
})
test('report files come back as they were sent', async () => {
  const env = newEnv(),
    a = await director(env)
  await call(env, 'PUT', 'files/f1/0', a.token, 'QUJD')
  assert.equal((await call<{ data: string }>(env, 'GET', 'files/f1/0', a.token)).body.data, 'QUJD')
})

/* ---------- notifications ---------- */

test('notification encryption matches the worked example in RFC 8291', async () => {
  const pub = unb64('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8')
  const jwk = { kty: 'EC', crv: 'P-256', x: b64(pub.slice(1, 33)), y: b64(pub.slice(33)), d: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', ext: true }
  const ec = { name: 'ECDH', namedCurve: 'P-256' }
  const pair = { privateKey: await crypto.subtle.importKey('jwk', jwk, ec, true, ['deriveBits']), publicKey: await crypto.subtle.importKey('raw', pub, ec, true, []) }
  const out = await encrypt(
    'When I grow up, I want to be a watermelon',
    { endpoint: '', keys: { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' } },
    { pair, salt: unb64('DGv6ra1nlYgDCS1FRnbzlw') },
  )
  assert.equal(b64(out), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN')
})

const SUB = { keys: { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' } }
const UA = { kty: 'EC', crv: 'P-256', x: b64(unb64(SUB.keys.p256dh).slice(1, 33)), y: b64(unb64(SUB.keys.p256dh).slice(33)), d: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94', ext: true }
/** Opens a notification the way a phone does. */
async function read(body: Uint8Array) {
  const ec = { name: 'ECDH', namedCurve: 'P-256' },
    te = new TextEncoder()
  const salt = body.slice(0, 16),
    from = body.slice(21, 86),
    key = await crypto.subtle.importKey('jwk', UA, ec, false, ['deriveBits'])
  const secret = await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', from, ec, false, []) }, key, 256)
  const hkdf = async (s: Uint8Array, k: ArrayBuffer, info: Uint8Array, n: number) =>
    crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: s as BufferSource, info: info as BufferSource }, await crypto.subtle.importKey('raw', k, 'HKDF', false, ['deriveBits']), n * 8)
  const ikm = await hkdf(unb64(SUB.keys.auth), secret, new Uint8Array([...te.encode('WebPush: info\0'), ...unb64(SUB.keys.p256dh), ...from]), 32)
  const aes = await crypto.subtle.importKey('raw', await hkdf(salt, ikm, te.encode('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['decrypt'])
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: await hkdf(salt, ikm, te.encode('Content-Encoding: nonce\0'), 12) }, aes, body.slice(86)))
  return JSON.parse(new TextDecoder().decode(plain.slice(0, -1))) as { title: string; body: string }
}

test('the farm’s own clock decides the day and hour', () => {
  assert.deepEqual(farmClock(new Date('2026-12-21T22:30:00Z'), 'Africa/Mbabane'), { today: '2026-12-22', hour: 0 })
})

test('each phone is told once each morning, about its own farm', async () => {
  const sent: { to: string; body: Uint8Array }[] = []
  let answer = 201
  const env = newEnv({
    fetch: (async (to: string, init: { body: Uint8Array }) => {
      sent.push({ to, body: init.body })
      return new Response(null, { status: answer })
    }) as unknown as typeof fetch,
  })
  const a = await director(env)
  a.change((f) => ({
    ...f,
    sites: [
      { id: 'n', name: 'North', use: 'Breeding' },
      { id: 's', name: 'South', use: 'Growing' },
    ],
    pigs: [pig('101')],
    breeding: [cycle('101', { id: 'c', matingDate: '2026-08-30', expectedFarrowDate: '2026-12-22' })],
    reminders: [{ id: 'r1', date: '2026-12-22', title: 'Weigh growers', siteId: 's', staffId: '', repeat: 'Never' }],
    doneSteps: ['c:vacc2'],
  }))
  await a.sync()
  const south = await invited(env, a, { name: 'So', role: 'Worker', siteId: 's' })
  for (const [who, host] of [[a, 'a'], [south, 's']] as const)
    assert.equal((await call(env, 'POST', 'push', who.token, { sub: { endpoint: `https://${host}.push.apple.com/x`, ...SUB } })).status, 200)
  assert.equal((await call(env, 'POST', 'push', a.token, { sub: { endpoint: 'https://evil.example/x', ...SUB } })).status, 400)

  await daily(env, new Date('2026-12-22T02:05:00Z')) // 04:05 on the farm
  assert.equal(sent.length, 0)
  await daily(env, new Date('2026-12-22T04:05:00Z')) // 06:05
  await daily(env, new Date('2026-12-22T05:05:00Z'))
  assert.equal(sent.length, 2)
  const of = async (h: string) => read(sent.find((s) => s.to.includes(`${h}.push`))!.body)
  assert.deepEqual(await of('a'), { title: '2 farm jobs today', body: `Sow 101: Farrowing due\nSouth: Weigh growers\n\n${quoteFor('2026-12-22')}` })
  assert.deepEqual(await of('s'), { title: '1 farm job today', body: `South: Weigh growers\n\n${quoteFor('2026-12-22')}` })

  answer = 410 // the app was removed from the phones
  await daily(env, new Date('2026-12-23T04:05:00Z'))
  await daily(env, new Date('2026-12-23T05:05:00Z'))
  assert.equal(sent.length, 4)
})
test('a phone that could not be reached is tried again the next hour', async () => {
  let tries = 0
  const env = newEnv({ fetch: (async () => new Response(null, { status: ++tries === 1 ? 500 : 201 })) as unknown as typeof fetch }),
    a = await director(env)
  a.change((f) => ({ ...f, reminders: [{ id: 'r', date: '2026-12-22', title: 'X', siteId: '', staffId: '', repeat: 'Never' }] }))
  await a.sync()
  await call(env, 'POST', 'push', a.token, { sub: { endpoint: 'https://web.push.apple.com/x', ...SUB } })
  for (const h of ['04', '05', '06']) await daily(env, new Date(`2026-12-22T${h}:05:00Z`))
  assert.equal(tries, 2)
})
test('finished reports are written once each, announced to directors, and stay deleted', async () => {
  const sent: Uint8Array[] = [],
    env = newEnv({ fetch: (async (_: string, init: { body: Uint8Array }) => (sent.push(init.body), new Response(null, { status: 201 }))) as unknown as typeof fetch }),
    a = await director(env)
  a.change((f) => ({ ...f, pigs: [pig('101', { status: 'Sold', statusDate: '2026-12-30' })], breeding: [cycle('101', { matingDate: '2026-08-28', farrowingDate: '2026-12-20', bornAlive: 11, stillborn: 1, weaningDate: '2026-12-29', status: 'Weaned' })] }))
  await a.sync()
  await call(env, 'POST', 'push', a.token, { sub: { endpoint: 'https://web.push.apple.com/x', ...SUB } })
  for (const h of ['00', '01', '02', '03', '04', '05']) await daily(env, new Date(`2027-01-03T${h}:05:00Z`))
  await a.sync()
  const titles = a.farm.reports.map((r) => r.title).sort()
  assert.deepEqual(titles, ['Monthly report, December 2026', 'Week 192 report, Sun 27 Dec 2026 to Sat 2 Jan'])
  assert.match(a.farm.reports.find((r) => r.kind === 'Monthly')!.doc!.sections[0].text![0], /1 sow farrowed, with 11 piglets born alive and 1 stillborn/)
  assert.equal(sent.length, 1)
  const said = await read(sent[0])
  assert.equal(said.title, 'New farm report')
  assert.equal(said.body.match(/Ready to read/g)!.length, 2)
  a.change((f) => ({ ...f, reports: [] }))
  await a.sync()
  await daily(env, new Date('2027-01-03T06:05:00Z'))
  await a.sync()
  assert.equal(a.farm.reports.length, 0)
})
test('a file from another import adds to the same sows instead of repeating them', () => {
  const now = farm({ farmName: 'Ours', pigs: [pig('101', { pen: 'B2' })], breeding: [cycle('101', { id: 'mine', matingDate: '2026-08-12' })] })
  const file = farm({
    farmName: 'Other',
    recordsOnly: true,
    pigs: [pig('101', { id: 'x' }), pig('102')],
    breeding: [cycle('x', { id: 'theirs', matingDate: '2026-08-12', farrowingDate: '2026-12-05', bornAlive: 14 }), cycle('x', { id: 'new', matingDate: '2027-01-10' })],
    health: [{ id: 'h', pigId: 'x', group: '', date: '2026-12-01', type: 'Vaccination', treatment: 'LG', dose: '', withdrawalDays: 0, cost: 0, notes: '' }],
    doneSteps: ['theirs:vacc2', 'report:month-2026-11-01'],
  })
  const out = bringIn(now, file),
    sow = now.pigs[0].id
  assert.deepEqual(out.pigs.map((p) => p.tag), ['101', '102'])
  assert.equal(out.pigs[0].pen, 'B2')
  assert.deepEqual(out.breeding.map((b) => [b.id, b.sowId, b.bornAlive]), [['mine', sow, 14], ['new', sow, null]])
  assert.equal(out.health[0].pigId, sow)
  assert.deepEqual(out.doneSteps, ['mine:vacc2', 'report:month-2026-11-01'])
  assert.equal(out.farmName, 'Ours')
  assert.deepEqual(bringIn(out, file), out)
})
test('there is a new quote each day, and the directors’ own take their turn', () => {
  assert.equal(new Set(QUOTES).size, QUOTES.length)
  assert.notEqual(quoteFor('2026-12-23'), quoteFor('2026-12-24'))
  const seen = new Set(Array.from({ length: QUOTES.length + 1 }, (_, i) => quoteFor(new Date(Date.UTC(2026, 11, 1 + i)).toISOString().slice(0, 10), ['Our own'])))
  assert.equal(seen.size, QUOTES.length + 1)
})
test('a file that only adds records is known by its wrapping', () => {
  const file = readFarm({ addRecords: { pigs: [], logs: [] } })
  assert.equal(file.recordsOnly, true)
  assert.throws(() => readFarm({ addRecords: { logs: [] } }), /not a farm backup/)
})
