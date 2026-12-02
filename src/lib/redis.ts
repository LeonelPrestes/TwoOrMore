import { Redis } from 'ioredis'
import type { Env } from '../config/env.js'

export function createRedis(config: Pick<Env, 'REDIS_URL'>) {
  const redis = new Redis(config.REDIS_URL, {
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 5_000,
    commandTimeout: 5_000,
    retryStrategy: () => null,
    reconnectOnError: () => false,
  })

  redis.on('error', () => {
    console.error('Não foi possível manter a conexão com o Redis.')
  })

  return redis
}
