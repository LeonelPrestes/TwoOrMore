import { createHash } from 'node:crypto'
import type { Redis } from 'ioredis'

export type AuthAction = 'register' | 'login' | 'refresh'

export interface AuthRateLimiter {
  consume(action: AuthAction, ip: string): Promise<{
    allowed: boolean
    retryAfterSeconds: number
  }>
}

export class AuthRateLimitUnavailableError extends Error {
  constructor() {
    super('Não foi possível verificar o limite de tentativas. Tente novamente mais tarde.')
    this.name = 'AuthRateLimitUnavailableError'
  }
}

const policies: Record<AuthAction, { limit: number; windowMs: number }> = {
  register: { limit: 5, windowMs: 15 * 60 * 1000 },
  login: { limit: 10, windowMs: 15 * 60 * 1000 },
  refresh: { limit: 60, windowMs: 60 * 1000 },
}

// Incremento e expiração pertencem à mesma operação: uma falha do cliente
// não pode deixar uma chave sem TTL e bloquear o IP permanentemente.
const consumeScript = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
return { count, redis.call('PTTL', KEYS[1]) }
`

export function createAuthRateLimiter(redis: Redis): AuthRateLimiter {
  return {
    async consume(action, ip) {
      const policy = policies[action]
      const identifier = createHash('sha256').update(ip).digest('hex')
      const key = `auth:rate:${action}:${identifier}`

      try {
        const result: unknown = await redis.eval(consumeScript, 1, key, String(policy.windowMs))
        if (!Array.isArray(result) || result.length !== 2) {
          throw new Error('Resposta inválida do limite de tentativas')
        }
        const [count, ttl] = result as unknown[]
        if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 1
          || typeof ttl !== 'number' || !Number.isFinite(ttl) || ttl < 0) {
          throw new Error('Resposta inválida do limite de tentativas')
        }

        return {
          allowed: count <= policy.limit,
          retryAfterSeconds: Math.max(1, Math.ceil(ttl / 1000)),
        }
      } catch {
        throw new AuthRateLimitUnavailableError()
      }
    },
  }
}
