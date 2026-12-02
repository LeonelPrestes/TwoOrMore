import { randomUUID } from 'node:crypto'
import {
  AuthUserUnavailableError,
  type AuthRepository,
  type StoredRefresh,
  type User,
} from '../../src/modules/auth/auth.repository.js'

export const bootstrapPrincipal = {
  sub: '11111111-1111-4111-8111-111111111111',
  sid: '22222222-2222-4222-8222-222222222222',
  role: 'USER' as const,
}

function duplicate() {
  return Object.assign(new Error('Unique constraint test fixture'), { code: '23505' })
}

export function createMemoryAuthRepository() {
  const users = new Map<string, User>()
  const sessions = new Map<string, StoredRefresh>()

  function seedUser(overrides: Partial<User> = {}): User {
    const user: User = {
      id: randomUUID(),
      username: 'test_user',
      email: 'test@example.com',
      passwordHash: 'unused-fixture-hash',
      role: 'USER',
      plan: 'FREE',
      isAgeVerified: false,
      isEmailVerified: false,
      twoFactorEnabled: false,
      scheduledDeletionAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      ...overrides,
    }
    users.set(user.id, user)
    return user
  }

  function available(user: User | undefined): user is User {
    return Boolean(user && user.scheduledDeletionAt === null && !user.twoFactorEnabled)
  }

  const repository: AuthRepository = {
    async createUser(input) {
      if ([...users.values()].some((user) => user.username === input.username || user.email === input.email)) throw duplicate()
      return seedUser(input)
    },
    async findUserByEmail(email) {
      return [...users.values()].find((user) => user.email === email)
    },
    async findUserById(id) {
      return users.get(id)
    },
    async createSession(input) {
      if (!available(users.get(input.userId))) throw new AuthUserUnavailableError()
      if (sessions.has(input.id) || [...sessions.values()].some((session) => session.tokenHash === input.tokenHash)) throw duplicate()
      sessions.set(input.id, { ...input, userAgent: input.userAgent ?? null, createdAt: new Date() })
    },
    async rotateSession(oldTokenHash, next, now) {
      const current = [...sessions.values()].find((session) => session.tokenHash === oldTokenHash)
      if (!current || current.expiresAt.getTime() <= now.getTime()) return undefined
      const user = users.get(current.userId)
      if (!available(user)) return undefined
      if (sessions.has(next.id) || [...sessions.values()].some((session) => session.tokenHash === next.tokenHash)) throw duplicate()
      // A substituição ocorre sem await; testes de locks reais ficam na suíte PostgreSQL.
      sessions.delete(current.id)
      sessions.set(next.id, { ...next, userId: user.id, userAgent: next.userAgent ?? null, createdAt: now })
      return user
    },
    async deleteSession(tokenHash) {
      for (const session of sessions.values()) {
        if (session.tokenHash === tokenHash) sessions.delete(session.id)
      }
    },
    async isSessionActive(sessionId, userId, now) {
      const session = sessions.get(sessionId)
      return Boolean(session && session.userId === userId && session.expiresAt.getTime() > now.getTime()
        && available(users.get(userId)))
    },
  }

  return { repository, users, sessions, seedUser }
}

export function createBootstrapAuthRepository() {
  const memory = createMemoryAuthRepository()
  memory.seedUser({ id: bootstrapPrincipal.sub })
  memory.sessions.set(bootstrapPrincipal.sid, {
    id: bootstrapPrincipal.sid,
    userId: bootstrapPrincipal.sub,
    tokenHash: 'bootstrap-fixture-only',
    expiresAt: new Date(Date.now() + 86_400_000),
    createdAt: new Date(),
    userAgent: null,
  })
  return memory.repository
}
