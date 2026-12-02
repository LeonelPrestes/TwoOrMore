import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getRefreshCookieOptions, refreshCookieName } from '../src/config/cookies.js'
import { loadEnv } from '../src/config/env.js'

const fixture = {
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  DATABASE_URL: 'postgresql://test:test@127.0.0.1:5433/test',
  REDIS_URL: 'redis://127.0.0.1:6379',
  JWT_SECRET: 'test-secret-used-only-in-tests-0123456789',
}

test('ambiente aplica padrões e converte números usados pelo servidor', () => {
  const config = loadEnv({ ...fixture, PORT: '4444', JWT_ACCESS_TOKEN_TTL_SECONDS: '1200' })
  assert.equal(config.PORT, 4444)
  assert.equal(config.JWT_ACCESS_TOKEN_TTL_SECONDS, 1200)
  assert.equal(config.REFRESH_TOKEN_TTL_DAYS, 7)
  assert.equal(config.HOST, '127.0.0.1')
  assert.ok(config.CORS_ORIGINS.includes('http://localhost:5173'))
})

test('variáveis obrigatórias e protocolos inválidos falham sem expor segredos', () => {
  for (const overrides of [
    { JWT_SECRET: undefined },
    { JWT_SECRET: 'short-secret' },
    { DATABASE_URL: undefined },
    { REDIS_URL: undefined },
    { DATABASE_URL: 'not-a-url' },
    { REDIS_URL: 'not-a-url' },
    { CORS_ORIGINS: 'not-a-url' },
    { DATABASE_URL: 'https://user:database-secret@example.com/db' },
    { REDIS_URL: 'https://user:redis-secret@example.com' },
    { PORT: '0' },
    { PORT: '65536' },
    { PORT: 'not-a-port' },
  ]) {
    assert.throws(() => loadEnv({ ...fixture, ...overrides }), (error: unknown) => {
      assert.ok(error instanceof Error)
      assert.match(error.message, /\.env\.example/)
      assert.doesNotMatch(error.message, /short-secret|database-secret|redis-secret|https:\/\//)
      return true
    })
  }
  const tls = loadEnv({ ...fixture, REDIS_URL: 'rediss://redis.example.com:6380' })
  assert.equal(tls.REDIS_URL, 'rediss://redis.example.com:6380')
})

test('CORS exige origens exatas e HTTPS em produção', () => {
  for (const origins of ['*', 'http://localhost:5173/path', 'https://app.example.com/', 'https://app.example.com?query=1']) {
    assert.throws(() => loadEnv({ ...fixture, CORS_ORIGINS: origins }), /CORS_ORIGINS/)
  }
  assert.throws(() => loadEnv({
    ...fixture, NODE_ENV: 'production', CORS_ORIGINS: 'http://app.example.com',
  }), /CORS_ORIGINS/)

  const config = loadEnv({
    ...fixture,
    NODE_ENV: 'production',
    CORS_ORIGINS: 'https://app.example.com, https://admin.example.com',
  })
  assert.deepEqual(config.CORS_ORIGINS, ['https://app.example.com', 'https://admin.example.com'])
})

test('e-mail transacional é opcional e exige chave e remetente juntos', () => {
  assert.equal(loadEnv({ ...fixture, RESEND_API_KEY: '', EMAIL_FROM: '' }).EMAIL_FROM, undefined)
  assert.throws(() => loadEnv({ ...fixture, RESEND_API_KEY: 'test-key' }), /EMAIL_FROM/)
  assert.throws(() => loadEnv({ ...fixture, EMAIL_FROM: 'auth@example.com' }), /EMAIL_FROM/)
  assert.throws(() => loadEnv({ ...fixture, RESEND_API_KEY: 'test-key', EMAIL_FROM: 'invalid' }), /EMAIL_FROM/)
  const config = loadEnv({ ...fixture, RESEND_API_KEY: 'test-key', EMAIL_FROM: 'auth@example.com' })
  assert.equal(config.EMAIL_FROM, 'auth@example.com')
})

test('refresh cookie tem escopo de auth, duração em segundos e Secure em produção', () => {
  assert.equal(refreshCookieName, 'refresh_token')
  assert.deepEqual(getRefreshCookieOptions(loadEnv(fixture)), {
    httpOnly: true, secure: false, sameSite: 'lax', path: '/auth', maxAge: 7 * 24 * 60 * 60,
  })
  const production = loadEnv({
    ...fixture, NODE_ENV: 'production', CORS_ORIGINS: 'https://app.example.com', REFRESH_TOKEN_TTL_DAYS: '14',
  })
  assert.equal(getRefreshCookieOptions(production).secure, true)
  assert.equal(getRefreshCookieOptions(production).maxAge, 14 * 24 * 60 * 60)
})
