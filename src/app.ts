import cookie from '@fastify/cookie'
import cors from '@fastify/cors'
import Fastify, { type FastifyError } from 'fastify'
import {
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod'
import { z } from 'zod'
import { loadEnv, type Env } from './config/env.js'
import { createInfrastructure, type Infrastructure } from './lib/infrastructure.js'
import { registerJwt } from './plugins/jwt.js'
import { registerSwagger } from './plugins/swagger.js'
import { AuthError } from './modules/auth/auth.errors.js'
import { createAuthRepository, type AuthRepository } from './modules/auth/auth.repository.js'
import { createAuthRateLimiter, type AuthRateLimiter } from './modules/auth/auth.rate-limit.js'
import { registerAuthRoutes } from './modules/auth/auth.routes.js'
import { createAuthService } from './modules/auth/auth.service.js'

declare module 'fastify' {
  interface FastifyInstance {
    db: Infrastructure['db']
    redis: Infrastructure['redis']
  }
}

interface AppOptions {
  config?: Env
  infrastructure?: Infrastructure
  authRepository?: AuthRepository
  authRateLimiter?: AuthRateLimiter
}

export async function buildApp(options: AppOptions = {}) {
  const config = options.config ?? loadEnv()
  const infrastructure = options.infrastructure ?? createInfrastructure(config)
  const app = Fastify({
    logger: config.LOG_LEVEL === 'silent' ? false : {
      level: config.LOG_LEVEL,
      redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
    },
    bodyLimit: 1024 * 1024,
    trustProxy: config.TRUSTED_PROXIES.length > 0 ? config.TRUSTED_PROXIES : false,
  }).withTypeProvider<ZodTypeProvider>()

  app.setValidatorCompiler(validatorCompiler)
  app.setSerializerCompiler(serializerCompiler)
  app.decorate('db', infrastructure.db)
  app.decorate('redis', infrastructure.redis)
  app.addHook('onClose', () => infrastructure.close())

  app.setErrorHandler<FastifyError>((error, request, reply) => {
    if (error instanceof AuthError) return reply.code(error.statusCode).send({ message: error.message })
    if (error.validation) {
      return reply.code(400).send({ message: 'Dados inválidos na requisição' })
    }
    const statusCode = error.statusCode && error.statusCode >= 400 && error.statusCode < 500
      ? error.statusCode : 500
    if (statusCode === 500) {
      // Mensagens de drivers podem conter dados de conexão; registre só o identificador.
      request.log.error({ requestId: request.id }, 'Erro interno na requisição')
    }
    return reply.code(statusCode).send({
      message: statusCode === 500 ? 'Erro interno do servidor' : 'Requisição inválida',
    })
  })

  try {
    await app.register(cors, { origin: config.CORS_ORIGINS, credentials: true })
    await app.register(cookie)
    const authService = createAuthService(options.authRepository ?? createAuthRepository(infrastructure.db), config)
    await registerJwt(app, config, authService.isAccessAllowed)
    if (config.NODE_ENV !== 'production') await registerSwagger(app)
    await registerAuthRoutes(app, config, authService, options.authRateLimiter ?? createAuthRateLimiter(infrastructure.redis))

    app.get('/health', {
      schema: {
        tags: ['Sistema'],
        summary: 'Verifica se a API está ativa',
        response: { 200: z.object({ status: z.literal('ok') }) },
      },
    }, async () => ({ status: 'ok' as const }))

    app.get('/health/ready', {
      schema: {
        tags: ['Sistema'],
        summary: 'Verifica a conexão com PostgreSQL e Redis',
        response: {
          200: z.object({ status: z.literal('ready') }),
          503: z.object({ status: z.literal('unavailable') }),
        },
      },
    }, async (_request, reply) => {
      reply.header('Cache-Control', 'no-store')
      try {
        await infrastructure.check()
        return reply.send({ status: 'ready' as const })
      } catch {
        return reply.code(503).send({ status: 'unavailable' as const })
      }
    })

    return app
  } catch (error) {
    await app.close()
    throw error
  }
}
