import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { verify } from 'argon2'
import { buildApp } from '../src/app.js'
import { loadEnv, type Env } from '../src/config/env.js'
import { createInfrastructure } from '../src/lib/infrastructure.js'
import { AuthRateLimitUnavailableError, type AuthRateLimiter } from '../src/modules/auth/auth.rate-limit.js'
import { hashRefreshToken } from '../src/modules/auth/auth.service.js'
import { createMemoryAuthRepository } from './helpers/auth-memory.js'

const config = loadEnv({
  NODE_ENV: 'test', LOG_LEVEL: 'silent',
  DATABASE_URL: 'postgresql://test:test@127.0.0.1:5433/test',
  REDIS_URL: 'redis://127.0.0.1:6379',
  JWT_SECRET: 'test-secret-used-only-in-tests-0123456789',
  CORS_ORIGINS: 'http://localhost:5173',
})
const credentials = { username: 'test_user', email: 'test@example.com', password: 'Secure Password 123!' }
const allowAll: AuthRateLimiter = { consume: async () => ({ allowed: true, retryAfterSeconds: 1 }) }

async function createApp(t: TestContext, options: { limiter?: AuthRateLimiter; config?: Env } = {}) {
  const memory = createMemoryAuthRepository()
  const appConfig = options.config ?? config
  const app = await buildApp({
    config: appConfig,
    infrastructure: { ...createInfrastructure(appConfig), check: async () => {} },
    authRepository: memory.repository,
    authRateLimiter: options.limiter ?? allowAll,
  })
  t.after(() => app.close())
  return { app, memory }
}

type App = Awaited<ReturnType<typeof createApp>>['app']

async function register(app: App, values = credentials) {
  const response = await app.inject({ method: 'POST', url: '/auth/register', payload: values })
  assert.equal(response.statusCode, 201, response.body)
  return response.json().user as { id: string; email: string; username: string }
}

async function login(app: App) {
  const response = await app.inject({
    method: 'POST', url: '/auth/login',
    payload: { email: credentials.email, password: credentials.password },
    headers: { 'user-agent': 'Auth test client' },
  })
  assert.equal(response.statusCode, 200, response.body)
  return { response, token: response.json().accessToken as string, cookie: cookiePair(response.headers['set-cookie']) }
}

function cookiePair(header: string | string[] | undefined): string {
  const cookie = Array.isArray(header) ? header[0] : header
  assert.ok(cookie)
  return cookie.split(';')[0]!
}

function rawCookie(cookie: string): string {
  return cookie.slice(cookie.indexOf('=') + 1)
}

test('cadastro normaliza identidade, armazena Argon2id e retorna somente dados públicos', async (t) => {
  const { app, memory } = await createApp(t)
  const response = await app.inject({
    method: 'POST', url: '/auth/register',
    payload: { ...credentials, username: '  TEST_User  ', email: '  TEST@Example.COM  ' },
  })
  assert.equal(response.statusCode, 201, response.body)
  assert.equal(response.headers['cache-control'], 'no-store')
  const user = response.json().user
  assert.equal(user.username, credentials.username)
  assert.equal(user.email, credentials.email)
  assert.equal(user.role, 'USER')
  assert.equal(user.plan, 'FREE')
  assert.equal(user.twoFactorEnabled, false)
  assert.equal(user.isAgeVerified, false)
  assert.equal(user.isEmailVerified, false)
  assert.equal(response.headers['set-cookie'], undefined)
  assert.doesNotMatch(response.body, /password|tokenHash|scheduledDeletion|Secure Password/)
  const stored = memory.users.get(user.id)
  assert.ok(stored)
  assert.match(stored.passwordHash, /^\$argon2id\$/)
  assert.equal(await verify(stored.passwordHash, credentials.password), true)
  assert.equal(memory.sessions.size, 0)
})

test('cadastro rejeita duplicados inclusive após normalizar e-mail e username', async (t) => {
  const { app, memory } = await createApp(t)
  await register(app)
  for (const payload of [
    { ...credentials, username: 'another_user', email: ' TEST@EXAMPLE.COM ' },
    { ...credentials, username: ' TEST_USER ', email: 'another@example.com' },
  ]) {
    const response = await app.inject({ method: 'POST', url: '/auth/register', payload })
    assert.equal(response.statusCode, 409)
    assert.deepEqual(response.json(), { message: 'Nome de usuário ou e-mail indisponível' })
    assert.doesNotMatch(response.body, /constraint|23505|password/)
  }
  assert.equal(memory.users.size, 1)
})

test('schemas de cadastro impedem privilégios, flags e senhas inválidas', async (t) => {
  const { app, memory } = await createApp(t)
  const invalid = [
    { ...credentials, role: 'ADMIN' },
    { ...credentials, plan: 'PREMIUM' },
    { ...credentials, isEmailVerified: true },
    { ...credentials, twoFactorEnabled: false },
    { ...credentials, password: 'short' },
    { ...credentials, password: 'a'.repeat(129) },
    { ...credentials, username: 'a' },
    { ...credentials, username: 'with space' },
    { ...credentials, email: 'invalid-email' },
  ]
  for (const payload of invalid) {
    const response = await app.inject({ method: 'POST', url: '/auth/register', payload })
    assert.equal(response.statusCode, 400, JSON.stringify(payload))
    assert.deepEqual(response.json(), { message: 'Dados inválidos na requisição' })
  }
  assert.equal(memory.users.size, 0)
})

test('login usa a mesma resposta para senha incorreta e conta inexistente', async (t) => {
  const { app, memory } = await createApp(t)
  await register(app)
  const responses = []
  for (const payload of [
    { email: credentials.email, password: 'incorrect-password' },
    { email: 'unknown@example.com', password: credentials.password },
  ]) {
    const response = await app.inject({ method: 'POST', url: '/auth/login', payload })
    assert.equal(response.statusCode, 401)
    assert.equal(response.headers['set-cookie'], undefined)
    responses.push(response.json())
  }
  assert.deepEqual(responses, [{ message: 'E-mail ou senha inválidos' }, { message: 'E-mail ou senha inválidos' }])
  assert.equal(memory.sessions.size, 0)
})

test('senha mantém maiúsculas e espaços; apenas a identidade é normalizada', async (t) => {
  const { app } = await createApp(t)
  const password = '  Mixed Case Password 123!  '
  await register(app, { ...credentials, password })
  for (const suppliedPassword of [password.trim(), password.toLowerCase()]) {
    const response = await app.inject({ method: 'POST', url: '/auth/login', payload: { email: credentials.email, password: suppliedPassword } })
    assert.equal(response.statusCode, 401)
  }
  const response = await app.inject({ method: 'POST', url: '/auth/login', payload: { email: ' TEST@EXAMPLE.COM ', password } })
  assert.equal(response.statusCode, 200, response.body)
})

test('login emite JWT de 15 minutos e cookie; somente hash de refresh fica armazenado', async (t) => {
  const { app, memory } = await createApp(t)
  const user = await register(app)
  const response = await app.inject({
    method: 'POST', url: '/auth/login',
    payload: { email: ' TEST@EXAMPLE.COM ', password: credentials.password },
    headers: { 'user-agent': 'Auth test client' },
  })
  assert.equal(response.statusCode, 200, response.body)
  const body = response.json()
  assert.equal(body.tokenType, 'Bearer')
  assert.equal(body.expiresIn, 900)
  assert.equal(body.user.id, user.id)
  assert.equal(body.refreshToken, undefined)
  const claims = app.jwt.verify<{ sub: string; role: string; sid: string; iat: number; exp: number; iss: string; aud: string }>(body.accessToken)
  assert.equal(claims.sub, user.id)
  assert.equal(claims.role, 'USER')
  assert.equal(claims.exp - claims.iat, 900)
  assert.equal(claims.iss, 'twoormore-api')
  assert.equal(claims.aud, 'twoormore')
  const setCookie = String(response.headers['set-cookie'])
  assert.match(setCookie, /HttpOnly/)
  assert.match(setCookie, /SameSite=Lax/)
  assert.match(setCookie, /Path=\/auth/)
  assert.match(setCookie, /Max-Age=604800/)
  assert.doesNotMatch(setCookie, /; Secure/)
  const token = rawCookie(cookiePair(response.headers['set-cookie']))
  assert.match(token, /^[a-f0-9]{96}$/)
  const stored = memory.sessions.get(claims.sid)
  assert.ok(stored)
  assert.equal(stored.tokenHash, hashRefreshToken(token))
  assert.notEqual(stored.tokenHash, token)
  assert.equal(stored.userAgent, 'Auth test client')
  assert.doesNotMatch(response.body, /passwordHash|tokenHash|Secure Password/)
})

test('perfil exige Bearer válido associado a uma sessão e não expõe segredos', async (t) => {
  const { app } = await createApp(t)
  const user = await register(app)
  const session = await login(app)
  for (const headers of [{}, { authorization: 'Bearer invalid' }, { cookie: session.cookie }]) {
    const response = await app.inject({ method: 'GET', url: '/auth/me', headers })
    assert.equal(response.statusCode, 401)
  }
  const response = await app.inject({ method: 'GET', url: '/auth/me', headers: { authorization: `Bearer ${session.token}` } })
  assert.equal(response.statusCode, 200)
  assert.equal(response.json().user.id, user.id)
  assert.equal(response.headers['cache-control'], 'no-store')
  assert.doesNotMatch(response.body, /passwordHash|tokenHash|scheduledDeletion/)
})

test('logout é idempotente e revoga access token e refresh da sessão atual', async (t) => {
  const { app, memory } = await createApp(t)
  await register(app)
  const session = await login(app)
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const response = await app.inject({ method: 'POST', url: '/auth/logout', headers: { cookie: session.cookie } })
    assert.equal(response.statusCode, 204, response.body)
    assert.equal(response.body, '')
    assert.match(String(response.headers['set-cookie']), /Max-Age=0/)
    assert.match(String(response.headers['set-cookie']), /Path=\/auth/)
  }
  assert.equal(memory.sessions.size, 0)
  assert.equal((await app.inject({ method: 'GET', url: '/auth/me', headers: { authorization: `Bearer ${session.token}` } })).statusCode, 401)
  assert.equal((await app.inject({ method: 'POST', url: '/auth/refresh', headers: { cookie: session.cookie } })).statusCode, 401)
})

test('logout de um dispositivo preserva as outras sessões do mesmo usuário', async (t) => {
  const { app, memory } = await createApp(t)
  await register(app)
  const first = await login(app)
  const second = await login(app)
  assert.equal(memory.sessions.size, 2)
  assert.equal((await app.inject({ method: 'POST', url: '/auth/logout', headers: { cookie: first.cookie } })).statusCode, 204)
  assert.equal(memory.sessions.size, 1)
  assert.equal((await app.inject({ method: 'GET', url: '/auth/me', headers: { authorization: `Bearer ${second.token}` } })).statusCode, 200)
  assert.equal((await app.inject({ method: 'POST', url: '/auth/refresh', headers: { cookie: second.cookie } })).statusCode, 200)
})

test('refresh rotaciona cookie e JWT uma única vez e revoga o access token anterior', async (t) => {
  const { app, memory } = await createApp(t)
  await register(app)
  const before = await login(app)
  const response = await app.inject({ method: 'POST', url: '/auth/refresh', headers: { cookie: before.cookie } })
  assert.equal(response.statusCode, 200, response.body)
  const nextToken = response.json().accessToken as string
  const nextCookie = cookiePair(response.headers['set-cookie'])
  assert.notEqual(nextToken, before.token)
  assert.notEqual(nextCookie, before.cookie)
  assert.equal(memory.sessions.size, 1)
  assert.equal((await app.inject({ method: 'GET', url: '/auth/me', headers: { authorization: `Bearer ${before.token}` } })).statusCode, 401)
  assert.equal((await app.inject({ method: 'GET', url: '/auth/me', headers: { authorization: `Bearer ${nextToken}` } })).statusCode, 200)
  const replay = await app.inject({ method: 'POST', url: '/auth/refresh', headers: { cookie: before.cookie } })
  assert.equal(replay.statusCode, 401)
  assert.match(String(replay.headers['set-cookie']), /Max-Age=0/)
})

test('refresh continua disponível quando o access token expirou', async (t) => {
  const { app } = await createApp(t)
  const user = await register(app)
  const session = await login(app)
  const claims = app.jwt.decode<{ sid: string }>(session.token)
  assert.ok(claims)
  const expiredPayload = { sub: user.id, role: 'USER' as const, sid: claims.sid, iat: Math.floor(Date.now() / 1000) - 3600 }
  const expired = app.jwt.sign(expiredPayload)
  assert.equal((await app.inject({ method: 'GET', url: '/auth/me', headers: { authorization: `Bearer ${expired}` } })).statusCode, 401)
  const response = await app.inject({ method: 'POST', url: '/auth/refresh', headers: { cookie: session.cookie, authorization: `Bearer ${expired}` } })
  assert.equal(response.statusCode, 200, response.body)
  assert.equal((await app.inject({ method: 'GET', url: '/auth/me', headers: { authorization: `Bearer ${response.json().accessToken}` } })).statusCode, 200)
})

test('duas tentativas de refresh com o mesmo cookie têm somente um vencedor', async (t) => {
  const { app, memory } = await createApp(t)
  await register(app)
  const session = await login(app)
  const responses = await Promise.all([1, 2].map(() => app.inject({ method: 'POST', url: '/auth/refresh', headers: { cookie: session.cookie } })))
  assert.deepEqual(responses.map((response) => response.statusCode).sort(), [200, 401])
  assert.equal(memory.sessions.size, 1)
})

test('refresh ausente, inválido ou expirado retorna 401 e limpa o cookie', async (t) => {
  const { app, memory } = await createApp(t)
  await register(app)
  const session = await login(app)
  const stored = [...memory.sessions.values()][0]!
  stored.expiresAt = new Date(Date.now() - 1000)
  for (const headers of [{}, { cookie: 'refresh_token=invalid' }, { cookie: session.cookie }]) {
    const response = await app.inject({ method: 'POST', url: '/auth/refresh', headers })
    assert.equal(response.statusCode, 401)
    assert.deepEqual(response.json(), { message: 'Sessão inválida ou expirada' })
    assert.match(String(response.headers['set-cookie']), /Max-Age=0/)
  }
})

test('contas indisponíveis e contas com 2FA não recebem tokens por este fluxo', async (t) => {
  const { app, memory } = await createApp(t)
  const user = await register(app)
  const stored = memory.users.get(user.id)!
  stored.scheduledDeletionAt = new Date(Date.now() + 86_400_000)
  const deleted = await app.inject({ method: 'POST', url: '/auth/login', payload: { email: credentials.email, password: credentials.password } })
  assert.equal(deleted.statusCode, 401)
  assert.equal(deleted.headers['set-cookie'], undefined)
  stored.scheduledDeletionAt = null
  stored.twoFactorEnabled = true
  const twoFactor = await app.inject({ method: 'POST', url: '/auth/login', payload: { email: credentials.email, password: credentials.password } })
  assert.equal(twoFactor.statusCode, 403)
  assert.equal(twoFactor.headers['set-cookie'], undefined)
  assert.equal(memory.sessions.size, 0)
})

test('guard invalida sessão inventada, mudanças de role e desativação de usuário', async (t) => {
  const { app, memory } = await createApp(t)
  const user = await register(app)
  const session = await login(app)
  const invalidSession = app.jwt.sign({ sub: user.id, role: 'USER', sid: randomUUID() })
  assert.equal((await app.inject({ method: 'GET', url: '/auth/me', headers: { authorization: `Bearer ${invalidSession}` } })).statusCode, 401)
  const stored = memory.users.get(user.id)!
  stored.role = 'ADMIN'
  assert.equal((await app.inject({ method: 'GET', url: '/auth/me', headers: { authorization: `Bearer ${session.token}` } })).statusCode, 401)
  stored.role = 'USER'
  stored.twoFactorEnabled = true
  assert.equal((await app.inject({ method: 'GET', url: '/auth/me', headers: { authorization: `Bearer ${session.token}` } })).statusCode, 401)
  stored.twoFactorEnabled = false
  stored.scheduledDeletionAt = new Date()
  assert.equal((await app.inject({ method: 'GET', url: '/auth/me', headers: { authorization: `Bearer ${session.token}` } })).statusCode, 401)
})

test('origem não permitida e requisições cross-site não criam nem encerram sessões', async (t) => {
  const { app, memory } = await createApp(t)
  const deniedRegister = await app.inject({ method: 'POST', url: '/auth/register', payload: credentials, headers: { origin: 'https://attacker.example' } })
  assert.equal(deniedRegister.statusCode, 403)
  assert.equal(memory.users.size, 0)
  await register(app)
  const session = await login(app)
  for (const headers of [
    { origin: 'https://attacker.example', cookie: session.cookie },
    { origin: 'http://localhost:5173', 'sec-fetch-site': 'cross-site', cookie: session.cookie },
  ]) {
    for (const url of ['/auth/refresh', '/auth/logout']) {
      const denied = await app.inject({ method: 'POST', url, headers })
      assert.equal(denied.statusCode, 403)
      assert.equal(denied.headers['set-cookie'], undefined)
    }
  }
  assert.equal(memory.sessions.size, 1)
  assert.equal((await app.inject({ method: 'GET', url: '/auth/me', headers: { authorization: `Bearer ${session.token}` } })).statusCode, 200)
})

test('Swagger na própria origem da API pode executar cadastro, login, refresh e logout', async (t) => {
  const { app } = await createApp(t)
  const headers = { host: 'localhost:3333', origin: 'http://localhost:3333', 'sec-fetch-site': 'same-origin' }
  const documentation = await app.inject({ method: 'GET', url: '/docs/', headers: { host: headers.host } })
  assert.equal(documentation.statusCode, 200)
  const registered = await app.inject({ method: 'POST', url: '/auth/register', payload: credentials, headers })
  assert.equal(registered.statusCode, 201, registered.body)
  const loggedIn = await app.inject({ method: 'POST', url: '/auth/login', payload: { email: credentials.email, password: credentials.password }, headers })
  assert.equal(loggedIn.statusCode, 200, loggedIn.body)
  const refreshed = await app.inject({ method: 'POST', url: '/auth/refresh', headers: { ...headers, cookie: cookiePair(loggedIn.headers['set-cookie']) } })
  assert.equal(refreshed.statusCode, 200, refreshed.body)
  const loggedOut = await app.inject({ method: 'POST', url: '/auth/logout', headers: { ...headers, cookie: cookiePair(refreshed.headers['set-cookie']) } })
  assert.equal(loggedOut.statusCode, 204, loggedOut.body)
})

test('limite de tentativas retorna 429 com Retry-After antes de executar o serviço', async (t) => {
  const calls: string[] = []
  const { app, memory } = await createApp(t, { limiter: {
    async consume(action, ip) { calls.push(`${action}:${ip}`); return { allowed: false, retryAfterSeconds: 42 } },
  } })
  for (const [url, payload] of [
    ['/auth/register', credentials],
    ['/auth/login', { email: credentials.email, password: credentials.password }],
    ['/auth/refresh', undefined],
  ] as const) {
    const response = await app.inject({ method: 'POST', url, payload })
    assert.equal(response.statusCode, 429)
    assert.equal(response.headers['retry-after'], '42')
  }
  assert.deepEqual(calls, ['register:127.0.0.1', 'login:127.0.0.1', 'refresh:127.0.0.1'])
  assert.equal(memory.users.size, 0)
  assert.equal(memory.sessions.size, 0)
})

test('indisponibilidade do limitador falha com 503 sem emitir tokens', async (t) => {
  const { app, memory } = await createApp(t, { limiter: { consume: async () => { throw new AuthRateLimitUnavailableError() } } })
  const response = await app.inject({ method: 'POST', url: '/auth/login', payload: { email: credentials.email, password: credentials.password } })
  assert.equal(response.statusCode, 503)
  assert.deepEqual(response.json(), { message: 'Autenticação temporariamente indisponível' })
  assert.equal(response.headers['set-cookie'], undefined)
  assert.equal(memory.sessions.size, 0)
})

test('produção emite cookie de refresh Secure', async (t) => {
  const productionConfig = { ...config, NODE_ENV: 'production' as const, CORS_ORIGINS: ['https://app.example.com'] }
  const { app } = await createApp(t, { config: productionConfig })
  await register(app)
  const session = await login(app)
  assert.match(String(session.response.headers['set-cookie']), /; Secure/)
})

test('Swagger descreve as rotas de autenticação e proteção Bearer de /me', async (t) => {
  const { app } = await createApp(t)
  const response = await app.inject({ method: 'GET', url: '/docs/json' })
  assert.equal(response.statusCode, 200, response.body)
  const paths = response.json().paths
  for (const path of ['/auth/register', '/auth/login', '/auth/refresh', '/auth/logout', '/auth/me']) assert.ok(paths[path], path)
  assert.deepEqual(paths['/auth/me'].get.security, [{ bearerAuth: [] }])
})
