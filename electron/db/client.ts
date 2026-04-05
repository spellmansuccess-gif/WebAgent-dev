import { drizzle } from 'drizzle-orm/better-sqlite3'
import type Database from 'better-sqlite3'
import * as schema from './schema'

export type DrizzleDb = ReturnType<typeof getDrizzleDb>

export function getDrizzleDb(sqliteDb: Database.Database) {
  return drizzle(sqliteDb, { schema })
}
