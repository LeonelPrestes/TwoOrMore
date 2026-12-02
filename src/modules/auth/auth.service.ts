import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { argon2id, hash, verify } from 'argon2'
import type { Env } from '../../config/env.js'
import { AuthError } from './auth.errors.js'
import {
  AuthUserUnavailableError,
  isUniqueConstraintError,
  type AuthRepository,
  type User,
} from './auth.repository.js'
import type { LoginInput, PublicUser, RegisterInput } from './auth.schema.js'

const passwordOptions = { type: argon2id, memoryCost: 65_536, timeCost: 3, parallelism: 1 } as const
// Hash de uma senha fictícia: contas inexistentes também executam a verificação Argon2.
const dummyPasswordHash = '$argon2id$v=19$m=65536,t=3,p=1$RnrRVXot1/gFCYitbl/f+g$Q2i5DG+FL6k0zpr+ceUB5/JnbLR7oC/R68xaLJji0jY'
const refreshTokenPattern = /^[a-f0-9]{96}$/

export function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

function toPublicUser(user: User): PublicUser {
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    role: user.role,
    plan: user.plan,
    isAgeVerified: user.isAgeVerified,
    isEmailVerified: user.isEmailVerified,
    twoFactorEnabled: user.twoFactorEnabled,
    createdAt: user.createdAt.toISOString(),
  }
}

export interface AccessPrincipal {
  sub: string
  role: User['role']
  sid: string
}

export interface AuthenticatedSession {
  user: PublicUser
  sessionId: string
  refreshToken: string
}

export function createAuthService(repository: AuthRepository, config: Env) {
  function newSession(userAgent?: string) {
    const refreshToken = randomBytes(48).toString('hex')
    return {
      refreshToken,
      stored: {
        id: randomUUID(),
        tokenHash: hashRefreshToken(refreshToken),
        userAgent: userAgent?.slice(0, 512),
        expiresAt: new Date(Date.now() + config.REFRESH_TOKEN_TTL_DAYS * 86_400_000),
      },
    }
  }

  async function register(input: RegisterInput): Promise<PublicUser> {
    const passwordHash = await hash(input.password, passwordOptions)
    try {
      return toPublicUser(await repository.createUser({
        username: input.username,
        email: input.email,
        passwordHash,
      }))
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new AuthError(409, 'Nome de usuário ou e-mail indisponível')
      }
      throw error
    }
  }

  async function login(input: LoginInput, userAgent?: string): Promise<AuthenticatedSession> {
    const user = await repository.findUserByEmail(input.email)
    const matches = await verify(user?.passwordHash ?? dummyPasswordHash, input.password)
    if (!user || !matches || user.scheduledDeletionAt !== null) {
      throw new AuthError(401, 'E-mail ou senha inválidos')
    }
    if (user.twoFactorEnabled) {
      throw new AuthError(403, 'Esta conta exige autenticação em duas etapas, ainda indisponível')
    }
    const session = newSession(userAgent)
    try {
      await repository.createSession({ ...session.stored, userId: user.id })
    } catch (error) {
      if (error instanceof AuthUserUnavailableError) throw new AuthError(401, 'E-mail ou senha inválidos')
      throw error
    }
    return { user: toPublicUser(user), sessionId: session.stored.id, refreshToken: session.refreshToken }
  }

  async function refresh(token: string | undefined, userAgent?: string): Promise<AuthenticatedSession> {
    if (!token || !refreshTokenPattern.test(token)) throw new AuthError(401, 'Sessão inválida ou expirada')
    const session = newSession(userAgent)
    const user = await repository.rotateSession(hashRefreshToken(token), session.stored, new Date())
    if (!user) throw new AuthError(401, 'Sessão inválida ou expirada')
    return { user: toPublicUser(user), sessionId: session.stored.id, refreshToken: session.refreshToken }
  }

  async function logout(token: string | undefined): Promise<void> {
    if (token && refreshTokenPattern.test(token)) await repository.deleteSession(hashRefreshToken(token))
  }

  async function isAccessAllowed(principal: AccessPrincipal): Promise<boolean> {
    if (!await repository.isSessionActive(principal.sid, principal.sub, new Date())) return false
    const user = await repository.findUserById(principal.sub)
    return Boolean(user && user.scheduledDeletionAt === null && !user.twoFactorEnabled && user.role === principal.role)
  }

  async function getUser(id: string): Promise<PublicUser> {
    const user = await repository.findUserById(id)
    if (!user || user.scheduledDeletionAt !== null || user.twoFactorEnabled) {
      throw new AuthError(401, 'Não autorizado')
    }
    return toPublicUser(user)
  }

  return { register, login, refresh, logout, isAccessAllowed, getUser }
}

export type AuthService = ReturnType<typeof createAuthService>
