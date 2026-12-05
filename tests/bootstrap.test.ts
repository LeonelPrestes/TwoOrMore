import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { z } from 'zod'
import { buildApp } from '../src/app.js'
import { loadEnv, type Env } from '../src/config/env.js'
import { createInfrastructure } from '../src/lib/infrastructure.js'
import { bootstrapPrincipal, createBootstrapAuthRepository } from './helpers/auth-memory.js'

const config = loadEnv({
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  DATABASE_URL: 'postgresql://test:test@127.0.0.1:5433/test',
  REDIS_URL: 'redis://127.0.0.1:6379',
  JWT_SECRET: 'test-secret-used-only-in-tests-0123456789',
  CORS_ORIGINS: 'http://localhost:5173',
})

async function createApp(t: TestContext, check: () => Promise<void> = async () => {}, appConfig: Env = config) {
  const app = await buildApp({
    config: appConfig,
    infrastructure: { ...createInfrastructure(appConfig), check },
    authRepository: createBootstrapAuthRepository(),
  })
  t.after(() => app.close())
  return app
}

async function createProxyApp(t: TestContext, proxies: string[] = []) {
  const app = await createApp(t, async () => {}, { ...config, TRUSTED_PROXIES: proxies })
  app.get('/test/proxy', async (request) => ({
    ip: request.ip,
    ips: request.ips,
    protocol: request.protocol,
    host: request.host,
  }))
  return app
}

function signClaims(claims: Record<string, unknown>, secret = config.JWT_SECRET) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url')
  const content = `${header}.${payload}`
  const signature = createHmac('sha256', secret).update(content).digest('base64url')
  return `${content}.${signature}`
}

test('liveness funciona sem acessar PostgreSQL ou Redis', async (t) => {
  let checks = 0
  const app = await createApp(t, async () => { checks += 1 })
  const response = await app.inject({ method: 'GET', url: '/health' })

  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json(), { status: 'ok' })
  assert.equal(checks, 0)
})

test('sem proxy confiável, headers encaminhados não alteram IP, host ou protocolo', async (t) => {
  const app = await createProxyApp(t)
  const response = await app.inject({
    method: 'GET', url: '/test/proxy', remoteAddress: '203.0.113.44',
    headers: {
      host: 'api.internal:3333',
      'x-forwarded-for': '198.51.100.23, 172.29.240.2',
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'forged.example',
    },
  })
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json(), { ip: '203.0.113.44', protocol: 'http', host: 'api.internal:3333' })
})

test('cadeia web e gateway confiáveis preserva IP público e HTTPS do cliente', async (t) => {
  const app = await createProxyApp(t, ['172.29.240.3', '172.29.240.2'])
  const response = await app.inject({
    method: 'GET', url: '/test/proxy', remoteAddress: '172.29.240.3',
    headers: {
      host: 'web.internal',
      'x-forwarded-for': '198.51.100.23, 172.29.240.2',
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'app.example.com',
    },
  })
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json(), {
    ip: '198.51.100.23', ips: ['172.29.240.3', '172.29.240.2', '198.51.100.23'],
    protocol: 'https', host: 'app.example.com',
  })
})

test('peer fora da lista não pode forjar headers mesmo com proxies confiáveis na cadeia', async (t) => {
  const app = await createProxyApp(t, ['172.29.240.3', '172.29.240.2'])
  const response = await app.inject({
    method: 'GET', url: '/test/proxy', remoteAddress: '203.0.113.44',
    headers: {
      host: 'api.internal:3333',
      'x-forwarded-for': '198.51.100.23, 172.29.240.2',
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'forged.example',
    },
  })
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json(), {
    ip: '203.0.113.44', ips: ['203.0.113.44'], protocol: 'http', host: 'api.internal:3333',
  })
})

test('requisição direta ao web para no primeiro IP não confiável e ignora XFF anterior forjado', async (t) => {
  const app = await createProxyApp(t, ['172.29.240.3', '172.29.240.2'])
  const response = await app.inject({
    method: 'GET', url: '/test/proxy', remoteAddress: '172.29.240.3',
    headers: { 'x-forwarded-for': '198.51.100.99, 203.0.113.70' },
  })
  assert.equal(response.statusCode, 200)
  assert.equal(response.json().ip, '203.0.113.70')
  assert.deepEqual(response.json().ips, ['172.29.240.3', '203.0.113.70'])
})

test('CIDRs IPv4/IPv6 e peers IPv4 mapeados são reconhecidos como proxies explícitos', async (t) => {
  const app = await createProxyApp(t, ['10.20.30.0/24', '2001:db8:1::/64'])
  for (const remoteAddress of ['10.20.30.5', '::ffff:10.20.30.5', '2001:db8:1::3']) {
    const response = await app.inject({
      method: 'GET', url: '/test/proxy', remoteAddress,
      headers: { 'x-forwarded-for': '198.51.100.23', 'x-forwarded-proto': 'https' },
    })
    assert.equal(response.statusCode, 200)
    assert.equal(response.json().ip, '198.51.100.23')
    assert.equal(response.json().protocol, 'https')
  }
})

test('readiness consulta as dependências e desabilita cache', async (t) => {
  let checks = 0
  const app = await createApp(t, async () => { checks += 1 })
  const response = await app.inject({ method: 'GET', url: '/health/ready' })

  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json(), { status: 'ready' })
  assert.equal(response.headers['cache-control'], 'no-store')
  assert.equal(checks, 1)
})

test('readiness retorna 503 sem expor erros de conexão', async (t) => {
  const app = await createApp(t, async () => {
    throw new Error('postgresql://admin:database-secret@example.invalid/private')
  })
  const response = await app.inject({ method: 'GET', url: '/health/ready' })

  assert.equal(response.statusCode, 503)
  assert.deepEqual(response.json(), { status: 'unavailable' })
  assert.equal(response.headers['cache-control'], 'no-store')
  assert.doesNotMatch(response.body, /database-secret|postgresql/)
})

test('CORS permite credenciais apenas para a origem configurada', async (t) => {
  const app = await createApp(t)
  const allowed = await app.inject({
    method: 'OPTIONS',
    url: '/health',
    headers: {
      origin: 'http://localhost:5173',
      'access-control-request-method': 'GET',
    },
  })
  assert.equal(allowed.statusCode, 204)
  assert.equal(allowed.headers['access-control-allow-origin'], 'http://localhost:5173')
  assert.equal(allowed.headers['access-control-allow-credentials'], 'true')

  const denied = await app.inject({
    method: 'GET',
    url: '/health',
    headers: { origin: 'https://untrusted.example' },
  })
  assert.equal(denied.headers['access-control-allow-origin'], undefined)
})

test('OpenAPI documenta health e o esquema Bearer JWT', async (t) => {
  const app = await createApp(t)
  const response = await app.inject({ method: 'GET', url: '/docs/json' })
  const document = response.json()

  assert.equal(response.statusCode, 200)
  assert.ok(document.paths['/health'])
  assert.ok(document.paths['/health/ready'])
  assert.deepEqual(document.components.securitySchemes.bearerAuth, {
    type: 'http', scheme: 'bearer', bearerFormat: 'JWT',
  })
})

test('Swagger fica indisponível em produção', async (t) => {
  const productionConfig = loadEnv({
    NODE_ENV: 'production',
    LOG_LEVEL: 'silent',
    DATABASE_URL: config.DATABASE_URL,
    REDIS_URL: config.REDIS_URL,
    JWT_SECRET: config.JWT_SECRET,
    CORS_ORIGINS: 'https://app.example.com',
  })
  const app = await buildApp({
    config: productionConfig,
    infrastructure: { ...createInfrastructure(productionConfig), check: async () => {} },
  })
  t.after(() => app.close())
  const response = await app.inject({ method: 'GET', url: '/docs/json' })
  assert.equal(response.statusCode, 404)
})

test('Zod valida entrada e serializa apenas campos públicos da resposta', async (t) => {
  const app = await createApp(t)
  app.post('/test/echo', {
    schema: {
      body: z.object({ count: z.coerce.number().int().positive() }),
      response: { 200: z.object({ count: z.number() }) },
    },
  }, async (request) => ({ count: request.body.count, internalSecret: 'private-value' }))

  const valid = await app.inject({ method: 'POST', url: '/test/echo', payload: { count: '2' } })
  assert.equal(valid.statusCode, 200)
  assert.deepEqual(valid.json(), { count: 2 })

  const invalid = await app.inject({ method: 'POST', url: '/test/echo', payload: { count: -1 } })
  assert.equal(invalid.statusCode, 400)
  assert.deepEqual(invalid.json(), { message: 'Dados inválidos na requisição' })
})

test('erros internos retornam mensagem genérica', async (t) => {
  const app = await createApp(t)
  app.get('/test/failure', async () => {
    throw new Error('driver-password-and-query-details')
  })

  const response = await app.inject({ method: 'GET', url: '/test/failure' })
  assert.equal(response.statusCode, 500)
  assert.deepEqual(response.json(), { message: 'Erro interno do servidor' })
  assert.doesNotMatch(response.body, /driver-password|query-details/)
})

test('authenticate valida assinatura, expiração e identidade antes de executar a rota', async (t) => {
  const app = await createApp(t)
  let handlerCalls = 0
  app.get('/private', { preHandler: [app.authenticate] }, async (request) => {
    handlerCalls += 1
    return { id: request.user.sub, role: request.user.role }
  })
  await app.ready()

  const payload = bootstrapPrincipal
  const expiredPayload = {
    ...payload,
    iat: Math.floor(Date.now() / 1000) - config.JWT_ACCESS_TOKEN_TTL_SECONDS - 60,
  }
  const now = Math.floor(Date.now() / 1000)
  const completeClaims = {
    ...payload, iss: 'twoormore-api', aud: 'twoormore', iat: now, exp: now + 900,
  }
  const missingClaimTokens = [['iss'], ['aud'], ['iss', 'aud'], ['exp'], ['iat'], ['sid']].map((missingClaims) => {
    const claims: Record<string, unknown> = { ...completeClaims }
    for (const claim of missingClaims) delete claims[claim]
    return signClaims(claims)
  })
  const tokens = [
    undefined,
    'invalid-token',
    app.jwt.sign(expiredPayload),
    // Assinaturas válidas com claims inválidos também devem ser rejeitadas em runtime.
    app.jwt.sign({ ...payload, role: 'INVALID' } as never),
    app.jwt.sign({ ...payload, sub: 'not-a-user-uuid' }),
    app.jwt.sign({ ...payload, sid: 'not-a-session-uuid' }),
    app.jwt.sign({ ...payload, sid: '33333333-3333-4333-8333-333333333333' }),
    app.jwt.sign(payload, { iss: 'another-issuer' }),
    app.jwt.sign(payload, { aud: 'another-audience' }),
    signClaims(completeClaims, 'different-secret-that-cannot-sign-access-tokens'),
    ...missingClaimTokens,
  ]
  for (const token of tokens) {
    const response = await app.inject({
      method: 'GET', url: '/private',
      headers: token ? { authorization: `Bearer ${token}` } : {},
    })
    assert.equal(response.statusCode, 401)
    assert.deepEqual(response.json(), { message: 'Não autorizado' })
  }
  assert.equal(handlerCalls, 0)

  for (const token of [app.jwt.sign(payload), signClaims(completeClaims)]) {
    const response = await app.inject({
      method: 'GET', url: '/private',
      headers: { authorization: `Bearer ${token}` },
    })
    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.json(), { id: payload.sub, role: payload.role })
  }
  assert.equal(handlerCalls, 2)
})
