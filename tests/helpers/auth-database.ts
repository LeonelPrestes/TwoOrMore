import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import * as schema from '../../src/database/schema.js'

// Cada execução usa um schema novo. O search_path não inclui public.
export async function createAuthTestDatabase(connectionString: string) {
  const schemaName = `auth_test_${randomUUID().replaceAll('-', '')}`
  if (!/^auth_test_[a-f0-9]{32}$/.test(schemaName)) throw new Error('Schema de teste inválido.')

  const adminPool = new Pool({ connectionString, connectionTimeoutMillis: 5_000 })
  const pool = new Pool({
    connectionString,
    options: `-c search_path=${schemaName}`,
    max: 4,
    connectionTimeoutMillis: 5_000,
    query_timeout: 5_000,
    statement_timeout: 5_000,
  })
  let created = false
  let closePromise: Promise<void> | undefined

  function close(): Promise<void> {
    closePromise ??= (async () => {
      try {
        await pool.end()
      } finally {
        try {
          // created só fica true após criar exatamente este schema aleatório.
          if (created) await adminPool.query(`DROP SCHEMA "${schemaName}" CASCADE`)
        } finally {
          await adminPool.end()
        }
      }
    })()
    return closePromise
  }

  try {
    await adminPool.query(`CREATE SCHEMA "${schemaName}"`)
    created = true
    const migrations = readMigrationFiles({
      migrationsFolder: fileURLToPath(new URL('../../drizzle', import.meta.url)),
    })
    for (const migration of migrations) {
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        for (const statement of migration.sql) {
          await client.query(statement.replaceAll('"public".', `"${schemaName}".`))
        }
        await client.query('COMMIT')
      } catch (error) {
        await client.query('ROLLBACK')
        throw error
      } finally {
        client.release()
      }
    }

    return { db: drizzle({ client: pool, schema }), pool, schemaName, close }
  } catch (error) {
    await close()
    throw error
  }
}
