import { defineConfig } from 'drizzle-kit'
import { loadEnv } from './src/config/env.js'

const env = loadEnv()

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/database/schema.ts',
  out: './drizzle',
  dbCredentials: { url: env.DATABASE_URL },
})
