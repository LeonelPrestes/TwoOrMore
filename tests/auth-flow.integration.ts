import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { buildApp } from '../src/app.js'
import { loadEnv } from '../src/config/env.js'
import { createInfrastructure } from '../src/lib/infrastructure.js'
import { createAuthTestDatabase } from './helpers/auth-database.js'

const databaseUrl = process.env.AUTH_TEST_DATABASE_URL
const redisUrl = process.env.AUTH_TEST_REDIS_URL

function readRefreshCookie(header: unknown): string {
  const values: unknown[] = Array.isArray(header) ? header : [header]
  const serialized = values.find((value): value is string =>
    typeof value === 'string' && value.startsWith('refresh_token='))
  assert.ok(serialized, 'A resposta deve definir o cookie de refresh.')
  const pair = serialized.split(';')[0]
  assert.ok(pair)
  return pair
}

function refreshToken(cookie: string): string {
  return cookie.slice('refresh_token='.length)
}

test('fluxo HTTP autentica com PostgreSQL e limita tentativas no Redis reais', {
  skip: databaseUrl && redisUrl ? false : 'Defina AUTH_TEST_DATABASE_URL e AUTH_TEST_REDIS_URL para executar o fluxo integrado.',
}, async (t) => {
  assert.ok(databaseUrl)
  assert.ok(redisUrl)
  const config = loadEnv({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    DATABASE_URL: databaseUrl,
    REDIS_URL: redisUrl,
    JWT_SECRET: randomBytes(48).toString('hex'),
    CORS_ORIGINS: 'http://localhost:5173',
  })
  const database = await createAuthTestDatabase(databaseUrl)
  const infrastructure = createInfrastructure(config)
  // Endereço IPv6 reservado para documentação, exclusivo desta execução.
  const remoteAddress = `2001:db8:${randomBytes(12).toString('hex').match(/.{4}/g)!.join(':')}`
  const identifier = createHash('sha256').update(remoteAddress).digest('hex')
  const rateKeys = ['register', 'login', 'refresh'].map((action) => `auth:rate:${action}:${identifier}`)
  let app: Awaited<ReturnType<typeof buildApp>> | undefined

  t.after(async () => {
    try {
      // Remove apenas as três chaves deste IP fictício, sem limpar o Redis compartilhado.
      if (infrastructure.redis.status === 'ready') await infrastructure.redis.del(...rateKeys)
    } finally {
      const results = await Promise.allSettled([
        app?.close(),
        infrastructure.close(),
        database.close(),
      ])
      const failures = results.filter((result) => result.status === 'rejected')
      assert.equal(failures.length, 0, 'Os recursos exclusivos da integração devem ser encerrados.')
    }
  })

  await infrastructure.check()
  app = await buildApp({
    config,
    infrastructure: { ...infrastructure, db: database.db },
  })
  const request = app.inject.bind(app)
  const password = 'Senha-segura-de-teste-123!'

  const registered = await request({
    method: 'POST', url: '/auth/register', remoteAddress,
    payload: { username: ' Integration_User ', email: ' User@Example.Invalid ', password },
  })
  assert.equal(registered.statusCode, 201, registered.body)
  const registeredUser = registered.json().user
  assert.equal(registeredUser.username, 'integration_user')
  assert.equal(registeredUser.email, 'user@example.invalid')
  assert.equal(registeredUser.twoFactorEnabled, false)
  assert.equal('passwordHash' in registeredUser, false)
  assert.equal('password' in registeredUser, false)
  assert.equal('accessToken' in registered.json(), false)

  const storedUser = await database.pool.query<{ password_hash: string }>(
    'SELECT password_hash FROM users WHERE id = $1', [registeredUser.id],
  )
  assert.match(storedUser.rows[0]!.password_hash, /^\$argon2id\$/)
  assert.notEqual(storedUser.rows[0]!.password_hash, password)

  const wrongPassword = await request({
    method: 'POST', url: '/auth/login', remoteAddress,
    payload: { email: registeredUser.email, password: 'senha-incorreta' },
  })
  assert.equal(wrongPassword.statusCode, 401)

  const login = await request({
    method: 'POST', url: '/auth/login', remoteAddress,
    headers: { 'user-agent': 'TwoOrMoreIntegrationTest' },
    payload: { email: 'USER@EXAMPLE.INVALID', password },
  })
  assert.equal(login.statusCode, 200, login.body)
  assert.equal(login.headers['cache-control'], 'no-store')
  const firstAccessToken = login.json().accessToken as string
  const firstCookie = readRefreshCookie(login.headers['set-cookie'])
  assert.match(firstCookie, /^refresh_token=[a-f0-9]{96}$/)
  assert.equal(login.json().tokenType, 'Bearer')
  assert.equal(login.json().expiresIn, 900)
  assert.equal('refreshToken' in login.json(), false)
  assert.equal('passwordHash' in login.json().user, false)

  const firstSession = await database.pool.query<{ id: string; token_hash: string; user_agent: string }>(
    'SELECT id, token_hash, user_agent FROM refresh_tokens WHERE user_id = $1', [registeredUser.id],
  )
  assert.equal(firstSession.rowCount, 1)
  assert.equal(firstSession.rows[0]!.user_agent, 'TwoOrMoreIntegrationTest')
  assert.equal(firstSession.rows[0]!.token_hash,
    createHash('sha256').update(refreshToken(firstCookie)).digest('hex'))
  assert.notEqual(firstSession.rows[0]!.token_hash, refreshToken(firstCookie))

  const me = await request({
    method: 'GET', url: '/auth/me', remoteAddress,
    headers: { authorization: `Bearer ${firstAccessToken}` },
  })
  assert.equal(me.statusCode, 200, me.body)
  assert.equal(me.json().user.id, registeredUser.id)

  const refreshed = await request({
    method: 'POST', url: '/auth/refresh', remoteAddress,
    headers: { cookie: firstCookie },
  })
  assert.equal(refreshed.statusCode, 200, refreshed.body)
  const nextAccessToken = refreshed.json().accessToken as string
  const nextCookie = readRefreshCookie(refreshed.headers['set-cookie'])
  assert.notEqual(nextCookie, firstCookie)
  assert.notEqual(nextAccessToken, firstAccessToken)

  const oldAccess = await request({
    method: 'GET', url: '/auth/me', remoteAddress,
    headers: { authorization: `Bearer ${firstAccessToken}` },
  })
  assert.equal(oldAccess.statusCode, 401)
  const oldRefresh = await request({
    method: 'POST', url: '/auth/refresh', remoteAddress,
    headers: { cookie: firstCookie },
  })
  assert.equal(oldRefresh.statusCode, 401)

  const nextSession = await database.pool.query<{ id: string; token_hash: string }>(
    'SELECT id, token_hash FROM refresh_tokens WHERE user_id = $1', [registeredUser.id],
  )
  assert.equal(nextSession.rowCount, 1)
  assert.notEqual(nextSession.rows[0]!.id, firstSession.rows[0]!.id)
  assert.equal(nextSession.rows[0]!.token_hash,
    createHash('sha256').update(refreshToken(nextCookie)).digest('hex'))

  const nextMe = await request({
    method: 'GET', url: '/auth/me', remoteAddress,
    headers: { authorization: `Bearer ${nextAccessToken}` },
  })
  assert.equal(nextMe.statusCode, 200, nextMe.body)

  const logout = await request({
    method: 'POST', url: '/auth/logout', remoteAddress,
    headers: { cookie: nextCookie },
  })
  assert.equal(logout.statusCode, 204, logout.body)
  assert.equal(logout.body, '')
  assert.equal(readRefreshCookie(logout.headers['set-cookie']), 'refresh_token=')

  const revokedAccess = await request({
    method: 'GET', url: '/auth/me', remoteAddress,
    headers: { authorization: `Bearer ${nextAccessToken}` },
  })
  assert.equal(revokedAccess.statusCode, 401)
  const sessionsAfterLogout = await database.pool.query(
    'SELECT id FROM refresh_tokens WHERE user_id = $1', [registeredUser.id],
  )
  assert.equal(sessionsAfterLogout.rowCount, 0)

  for (const key of rateKeys) {
    assert.equal(await infrastructure.redis.exists(key), 1)
    assert.ok(await infrastructure.redis.pttl(key) > 0, 'A chave de limite real deve ter TTL.')
  }
})
