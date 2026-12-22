// A stand-in for the server's database, running real SQLite, so the server can be tested without an account.
import { DatabaseSync } from 'node:sqlite'
import type { SQLInputValue } from 'node:sqlite'
import type { Db } from '../server/api.ts'

export function testDb(): Db {
  const db = new DatabaseSync(':memory:')
  const make = (sql: string, values: SQLInputValue[] = []) => {
    const all = () => db.prepare(sql).all(...values)
    return {
      sql,
      now: all,
      bind: (...v: unknown[]) => make(sql, v as SQLInputValue[]),
      all: async <T>() => ({ results: all() as T[] }),
      first: async <T>() => (all()[0] ?? null) as T | null,
      run: async () => all(),
    }
  }
  return {
    prepare: make,
    async batch(list) {
      db.exec('BEGIN')
      try {
        const out = (list as unknown as { now: () => unknown }[]).map((s) => s.now())
        db.exec('COMMIT')
        return out
      } catch (e) {
        db.exec('ROLLBACK')
        throw e
      }
    },
  }
}
