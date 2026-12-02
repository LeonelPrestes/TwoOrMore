import fastifyJwt from '@fastify/jwt'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import type { Env } from '../config/env.js'
import type { AccessPrincipal } from '../modules/auth/auth.service.js'

const accessTokenPayload = z.object({
  sub: z.uuid(),
  role: z.enum(['USER', 'MODERATOR', 'ADMIN']),
  sid: z.uuid(),
})

type AccessTokenPayload = z.infer<typeof accessTokenPayload>

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: AccessTokenPayload
    user: AccessTokenPayload
  }
}

declare module 'fastify' {
  interface FastifyInstance {
    authenticate(request: FastifyRequest, reply: FastifyReply): Promise<void>
  }
}

// Chamada diretamente no app para compartilhar os decorators com suas rotas.
export async function registerJwt(
  app: FastifyInstance,
  config: Env,
  isAccessAllowed: (principal: AccessPrincipal) => Promise<boolean>,
) {
  await app.register(fastifyJwt, {
    secret: config.JWT_SECRET,
    sign: {
      algorithm: 'HS256',
      expiresIn: config.JWT_ACCESS_TOKEN_TTL_SECONDS,
      iss: 'twoormore-api',
      aud: 'twoormore',
    },
    verify: {
      algorithms: ['HS256'],
      allowedIss: 'twoormore-api',
      allowedAud: 'twoormore',
      requiredClaims: ['sub', 'role', 'sid', 'exp', 'iat', 'iss', 'aud'],
    },
  })

  app.decorate('authenticate', async function (request: FastifyRequest, reply: FastifyReply) {
    let principal: AccessPrincipal
    try {
      await request.jwtVerify()
      principal = accessTokenPayload.parse(request.user)
    } catch {
      await reply.code(401).send({ message: 'Não autorizado' })
      return
    }
    // Erros de infraestrutura seguem como 500; falhas de assinatura/sessão são 401.
    if (!await isAccessAllowed(principal)) await reply.code(401).send({ message: 'Não autorizado' })
  })
}
