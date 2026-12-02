import {
  pgTable,
  uuid,
  varchar,
  text,
  boolean,
  timestamp,
  pgEnum,
  index
} from 'drizzle-orm/pg-core'

export const roleEnum = pgEnum('user_role', ['USER', 'MODERATOR', 'ADMIN'])
export const planEnum = pgEnum('user_plan', ['FREE', 'PREMIUM'])

export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  username: varchar('username', { length: 30 }).notNull().unique(),
  email: varchar('email', { length: 255 }).notNull().unique(),
  passwordHash: text('password_hash').notNull(),

  // Regras específicas da rede social (+18 e planos)
  role: roleEnum('role').default('USER').notNull(),
  plan: planEnum('plan').default('FREE').notNull(),
  isAgeVerified: boolean('is_age_verified').default(false).notNull(),
  isEmailVerified: boolean('is_email_verified').default(false).notNull(),

  // Controle de 2FA (via E-mail ou App Autenticador)
  // Ativado somente após o usuário configurar e verificar um segundo fator.
  twoFactorEnabled: boolean('two_factor_enabled').default(false).notNull(),

  // Conformidade LGPD (exclusão programada)
  scheduledDeletionAt: timestamp('scheduled_deletion_at', { withTimezone: true }),

  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})

export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    userAgent: text('user_agent'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('refresh_tokens_user_id_idx').on(table.userId),
  ],
)
