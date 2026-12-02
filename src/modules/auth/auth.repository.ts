import { and, eq, gt, isNull } from 'drizzle-orm'
import { refreshTokens, users } from '../../database/schema.js'
import type { Infrastructure } from '../../lib/infrastructure.js'

type Database = Infrastructure['db']

export type User = typeof users.$inferSelect
export type NewUser = Pick<User, 'username' | 'email' | 'passwordHash'>
export type StoredRefresh = typeof refreshTokens.$inferSelect

export interface NewSession {
  id: string
  userId: string
  tokenHash: string
  userAgent?: string
  expiresAt: Date
}

export type NextSession = Omit<NewSession, 'userId'>

export interface AuthRepository {
  createUser(input: NewUser): Promise<User>
  findUserByEmail(email: string): Promise<User | undefined>
  findUserById(id: string): Promise<User | undefined>
  createSession(input: NewSession): Promise<void>
  rotateSession(oldTokenHash: string, next: NextSession, now: Date): Promise<User | undefined>
  deleteSession(tokenHash: string): Promise<void>
  isSessionActive(sessionId: string, userId: string, now: Date): Promise<boolean>
}

export class AuthUserUnavailableError extends Error {
  constructor() {
    super('Usuário indisponível para autenticação.')
    this.name = 'AuthUserUnavailableError'
  }
}

// O Drizzle preserva o erro PostgreSQL como cause. Não exponha detalhes ao cliente.
export function isUniqueConstraintError(error: unknown): boolean {
  const visited = new Set<object>()
  let current = error
  while (typeof current === 'object' && current !== null && !visited.has(current)) {
    visited.add(current)
    if ('code' in current && current.code === '23505') return true
    current = 'cause' in current ? current.cause : undefined
  }
  return false
}

export function createAuthRepository(db: Database): AuthRepository {
  return {
    async createUser(input) {
      const [user] = await db.insert(users).values(input).returning()
      if (!user) throw new Error('Não foi possível criar o usuário.')
      return user
    },

    async findUserByEmail(email) {
      const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1)
      return user
    },

    async findUserById(id) {
      const [user] = await db.select().from(users).where(eq(users.id, id)).limit(1)
      return user
    },

    async createSession(input) {
      await db.transaction(async (tx) => {
        const [user] = await tx.select({ id: users.id })
          .from(users)
          .where(and(
            eq(users.id, input.userId),
            isNull(users.scheduledDeletionAt),
            eq(users.twoFactorEnabled, false),
          ))
          .for('update')
        if (!user) throw new AuthUserUnavailableError()
        await tx.insert(refreshTokens).values(input)
      })
    },

    async rotateSession(oldTokenHash, next, now) {
      return db.transaction(async (tx) => {
        // A primeira leitura descobre o usuário; a leitura sob lock abaixo é decisiva.
        const [candidate] = await tx.select({ userId: refreshTokens.userId })
          .from(refreshTokens)
          .where(eq(refreshTokens.tokenHash, oldTokenHash))
          .limit(1)
        if (!candidate) return undefined

        // Ordem consistente de locks: usuário e depois sua sessão.
        const [user] = await tx.select().from(users)
          .where(and(
            eq(users.id, candidate.userId),
            isNull(users.scheduledDeletionAt),
            eq(users.twoFactorEnabled, false),
          ))
          .for('update')
        if (!user) return undefined

        const [current] = await tx.select().from(refreshTokens)
          .where(and(
            eq(refreshTokens.tokenHash, oldTokenHash),
            eq(refreshTokens.userId, user.id),
          ))
          .limit(1)
          .for('update')
        if (!current || current.expiresAt.getTime() <= now.getTime()) return undefined

        await tx.delete(refreshTokens).where(eq(refreshTokens.id, current.id))
        await tx.insert(refreshTokens).values({ ...next, userId: user.id })
        return user
      })
    },

    async deleteSession(tokenHash) {
      await db.delete(refreshTokens).where(eq(refreshTokens.tokenHash, tokenHash))
    },

    async isSessionActive(sessionId, userId, now) {
      const [session] = await db.select({ id: refreshTokens.id })
        .from(refreshTokens)
        .innerJoin(users, eq(users.id, refreshTokens.userId))
        .where(and(
          eq(refreshTokens.id, sessionId),
          eq(refreshTokens.userId, userId),
          gt(refreshTokens.expiresAt, now),
          isNull(users.scheduledDeletionAt),
          eq(users.twoFactorEnabled, false),
        ))
        .limit(1)
      return session !== undefined
    },
  }
}
