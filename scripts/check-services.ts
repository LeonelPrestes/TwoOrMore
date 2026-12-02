import { loadEnv } from '../src/config/env.js'
import { createInfrastructure } from '../src/lib/infrastructure.js'
import { users, refreshTokens } from '../src/database/schema.js'

const infrastructure = createInfrastructure(loadEnv())
try {
  await infrastructure.check()
  await infrastructure.db.select({ id: users.id }).from(users).limit(0)
  await infrastructure.db.select({ id: refreshTokens.id }).from(refreshTokens).limit(0)
  console.log('PostgreSQL, Redis e tabelas de autenticação disponíveis.')
} catch {
  console.error('Verificação falhou. Confira .env, execute npm run services:up e npm run db:migrate.')
  process.exitCode = 1
} finally {
  await infrastructure.close()
}
