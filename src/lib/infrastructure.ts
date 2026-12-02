import type { Env } from '../config/env.js'
import { createDatabase } from '../database/index.js'
import { createRedis } from './redis.js'

export function createInfrastructure(config: Env) {
  const { db, pool } = createDatabase(config)
  const redis = createRedis(config)
  let checkPromise: Promise<void> | undefined
  let closePromise: Promise<void> | undefined
  let closed = false

  async function checkRedis() {
    if (redis.status === 'wait' || redis.status === 'end') {
      await redis.connect()
    }

    if (await redis.ping() !== 'PONG') {
      throw new Error('O Redis não respondeu ao teste de conexão.')
    }
  }

  async function checkDependencies() {
    const results = await Promise.allSettled([
      pool.query('SELECT 1'),
      checkRedis(),
    ])

    if (results.some((result) => result.status === 'rejected')) {
      throw new Error('PostgreSQL ou Redis indisponível.')
    }
  }

  async function check(): Promise<void> {
    if (closed) {
      throw new Error('As conexões da aplicação já foram encerradas.')
    }

    checkPromise ??= checkDependencies().finally(() => {
      checkPromise = undefined
    })
    await checkPromise
  }

  async function closeRedis() {
    try {
      if (redis.status === 'ready') {
        await redis.quit()
      }
    } finally {
      redis.disconnect()
    }
  }

  function close(): Promise<void> {
    if (!closePromise) {
      closed = true
      closePromise = (async () => {
        const results = await Promise.allSettled([closeRedis(), pool.end()])
        if (results.some((result) => result.status === 'rejected')) {
          throw new Error('Não foi possível encerrar todas as conexões.')
        }
      })()
    }
    return closePromise
  }

  return { db, pool, redis, check, close }
}

export type Infrastructure = ReturnType<typeof createInfrastructure>
