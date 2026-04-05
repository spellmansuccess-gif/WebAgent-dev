import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import * as schema from './schema'

let _sqlite: Database.Database | null = null
let _orm: ReturnType<typeof drizzle<typeof schema>> | null = null

export function initDb(dbPath: string): void {
  _sqlite = new Database(dbPath)
  _sqlite.pragma('journal_mode = WAL')
  _sqlite.pragma('foreign_keys = ON')
  _orm = drizzle(_sqlite, { schema })
}

export function getOrm(): ReturnType<typeof drizzle<typeof schema>> {
  if (!_orm) throw new Error('[db] Not initialized — call initDb() first')
  return _orm
}

export function getSqlite(): Database.Database {
  if (!_sqlite) throw new Error('[db] Not initialized — call initDb() first')
  return _sqlite
}
