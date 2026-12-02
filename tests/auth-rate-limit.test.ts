import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Redis } from 'ioredis'
import {
  AuthRateLimitUnavailableError,
  createAuthRateLimiter,
  type AuthAction,
} from '../src/modules/auth/auth.rate-limit.js'

function fakeRedis(evalFunction: (...args: unknown[]) => Promise<unknown>): Redis {
  return { eval: evalFunction } as unknown as Redis
}

test('limite usa uma operação atômica, chave sem IP e janela específica de cada fluxo', async () => {
  const calls: unknown[][] = []
  const limiter = createAuthRateLimiter(fakeRedis(async (...args) => {
    calls.push(args)
    return [1, 1_001]
  }))

  for (const action of ['register', 'login', 'refresh'] as const) {
    assert.deepEqual(await limiter.consume(action, '203.0.113.20'), {
      allowed: true, retryAfterSeconds: 2,
    })
  }

  assert.equal(calls.length, 3)
  for (const [index, action] of ['register', 'login', 'refresh'].entries()) {
    const call = calls[index]!
    assert.equal(call[1], 1)
    assert.match(String(call[2]), new RegExp(`^auth:rate:${action}:[a-f0-9]{64}$`))
    assert.doesNotMatch(String(call[2]), /203\.0\.113\.20/)
    assert.equal(call[3], action === 'refresh' ? '60000' : '900000')
  }
  assert.equal(String(calls[0]![2]).split(':').at(-1), String(calls[1]![2]).split(':').at(-1))
})

test('limite permite a última tentativa e bloqueia a seguinte em cada fluxo', async () => {
  for (const [action, limit] of [['register', 5], ['login', 10], ['refresh', 60]] as const) {
    let count = limit
    const limiter = createAuthRateLimiter(fakeRedis(async () => [count++, 900_000]))
    assert.deepEqual(await limiter.consume(action as AuthAction, '127.0.0.1'), {
      allowed: true, retryAfterSeconds: 900,
    })
    assert.deepEqual(await limiter.consume(action as AuthAction, '127.0.0.1'), {
      allowed: false, retryAfterSeconds: 900,
    })
  }
})

test('janela quase expirada retorna pelo menos um segundo de espera', async () => {
  const limiter = createAuthRateLimiter(fakeRedis(async () => [11, 0]))
  assert.deepEqual(await limiter.consume('login', '127.0.0.1'), {
    allowed: false, retryAfterSeconds: 1,
  })
})

test('falha do Redis ou resposta inconsistente falha com mensagem genérica', async () => {
  const replies = [undefined, 'invalid', [], [1], [1, 1, 1], ['1', 1000], [0, 1000], [1, -1], [1, -2], [NaN, 1000], [1, Infinity]]
  const failedRedis = fakeRedis(async () => { throw new Error('redis://password-secret@private.invalid') })

  for (const redis of [failedRedis, ...replies.map((reply) => fakeRedis(async () => reply))]) {
    await assert.rejects(() => createAuthRateLimiter(redis).consume('login', '127.0.0.1'), (error: unknown) => {
      assert.ok(error instanceof AuthRateLimitUnavailableError)
      assert.doesNotMatch(error.message, /password-secret|private\.invalid|redis:\/\//)
      return true
    })
  }
})
