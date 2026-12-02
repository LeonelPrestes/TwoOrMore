import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import type { Env } from '../config/env.js'
import * as schema from './schema.js'

export function createDatabase(config: Pick<Env, 'DATABASE_URL'>) {
  const pool = new Pool({
    connectionString: config.DATABASE_URL,
    max: 10,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
    query_timeout: 5_000,
    statement_timeout: 5_000,
  })

  pool.on('error', () => {
    console.error('A conexão com o PostgreSQL foi interrompida.')
  })

  return { db: drizzle({ client: pool, schema }), pool }
}
