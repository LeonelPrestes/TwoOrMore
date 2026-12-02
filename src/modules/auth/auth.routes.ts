import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { ZodTypeProvider } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { getRefreshCookieOptions, refreshCookieName } from '../../config/cookies.js'
import type { Env } from '../../config/env.js'
import { AuthError } from './auth.errors.js'
import { AuthRateLimitUnavailableError, type AuthAction, type AuthRateLimiter } from './auth.rate-limit.js'
import {
  authErrorSchema,
  loginBodySchema,
  registerBodySchema,
  sessionResponseSchema,
  userResponseSchema,
} from './auth.schema.js'
import type { AuthenticatedSession, AuthService } from './auth.service.js'

export async function registerAuthRoutes(
  app: FastifyInstance,
  config: Env,
  service: AuthService,
  rateLimiter: AuthRateLimiter,
) {
  const cookieOptions = getRefreshCookieOptions(config)
  const { maxAge: _maxAge, ...clearCookieOptions } = cookieOptions

  function clearSessionCookie(reply: FastifyReply) {
    reply.clearCookie(refreshCookieName, clearCookieOptions)
  }

  function sendSession(reply: FastifyReply, session: AuthenticatedSession) {
    const accessToken = app.jwt.sign({ sub: session.user.id, role: session.user.role, sid: session.sessionId })
    reply.setCookie(refreshCookieName, session.refreshToken, cookieOptions)
    return reply.send({
      user: session.user,
      accessToken,
      tokenType: 'Bearer',
      expiresIn: config.JWT_ACCESS_TOKEN_TTL_SECONDS,
    })
  }

  function limit(action: AuthAction) {
    return async (request: FastifyRequest, reply: FastifyReply) => {
      try {
        const result = await rateLimiter.consume(action, request.ip)
        if (!result.allowed) {
          return reply.header('Retry-After', result.retryAfterSeconds)
            .code(429).send({ message: 'Muitas tentativas. Tente novamente mais tarde' })
        }
      } catch (error) {
        if (error instanceof AuthRateLimitUnavailableError) {
          return reply.code(503).send({ message: 'Autenticação temporariamente indisponível' })
        }
        throw error
      }
    }
  }

  const errors = {
    400: authErrorSchema,
    401: authErrorSchema,
    403: authErrorSchema,
    409: authErrorSchema,
    429: authErrorSchema,
    503: authErrorSchema,
  }

  await app.register(async (instance) => {
    const routes = instance.withTypeProvider<ZodTypeProvider>()
    routes.addHook('onRequest', async (request, reply) => {
      reply.header('Cache-Control', 'no-store')
      if (request.method !== 'GET' && request.method !== 'HEAD' && request.method !== 'OPTIONS') {
        const origin = request.headers.origin
        const sameOrigin = origin === `${request.protocol}://${request.host}`
        if ((origin && !sameOrigin && !config.CORS_ORIGINS.includes(origin)) || request.headers['sec-fetch-site'] === 'cross-site') {
          return reply.code(403).send({ message: 'Origem da requisição não permitida' })
        }
      }
    })

    routes.post('/register', {
      onRequest: [limit('register')],
      schema: {
        tags: ['Autenticação'],
        summary: 'Cria uma conta com senha',
        body: registerBodySchema,
        response: { 201: userResponseSchema, ...errors },
      },
    }, async (request, reply) => {
      const user = await service.register(request.body)
      return reply.code(201).send({ user })
    })

    routes.post('/login', {
      onRequest: [limit('login')],
      schema: {
        tags: ['Autenticação'],
        summary: 'Autentica por e-mail e senha e cria uma sessão',
        body: loginBodySchema,
        response: { 200: sessionResponseSchema, ...errors },
      },
    }, async (request, reply) => sendSession(reply,
      await service.login(request.body, request.headers['user-agent'])))

    routes.post('/refresh', {
      onRequest: [limit('refresh')],
      schema: {
        tags: ['Autenticação'],
        summary: 'Renova os tokens usando o cookie de refresh',
        description: 'Rotação de uso único: invalida a sessão e o access token anteriores.',
        response: { 200: sessionResponseSchema, ...errors },
      },
    }, async (request, reply) => {
      try {
        return sendSession(reply, await service.refresh(request.cookies[refreshCookieName], request.headers['user-agent']))
      } catch (error) {
        if (error instanceof AuthError && error.statusCode === 401) clearSessionCookie(reply)
        throw error
      }
    })

    routes.post('/logout', {
      schema: {
        tags: ['Autenticação'],
        summary: 'Encerra a sessão do cookie atual e revoga seus tokens',
        response: { 204: z.null(), 403: authErrorSchema },
      },
    }, async (request, reply) => {
      await service.logout(request.cookies[refreshCookieName])
      clearSessionCookie(reply)
      return reply.code(204).send(null)
    })

    routes.get('/me', {
      preHandler: [app.authenticate],
      schema: {
        tags: ['Autenticação'],
        summary: 'Retorna o usuário da sessão autenticada',
        security: [{ bearerAuth: [] }],
        response: { 200: userResponseSchema, 401: authErrorSchema },
      },
    }, async (request) => ({ user: await service.getUser(request.user.sub) }))
  }, { prefix: '/auth' })
}
