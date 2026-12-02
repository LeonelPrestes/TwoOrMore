import { z } from 'zod'

const emailSchema = z.string().trim().toLowerCase().pipe(z.email().max(255))

export const registerBodySchema = z.strictObject({
  username: z.string().trim().toLowerCase().min(3).max(30).regex(/^[a-z0-9_]+$/),
  email: emailSchema,
  password: z.string().min(12).max(128),
})

export const loginBodySchema = z.strictObject({
  email: emailSchema,
  password: z.string().min(1).max(128),
})

export const publicUserSchema = z.object({
  id: z.uuid(),
  username: z.string(),
  email: z.email(),
  role: z.enum(['USER', 'MODERATOR', 'ADMIN']),
  plan: z.enum(['FREE', 'PREMIUM']),
  isAgeVerified: z.boolean(),
  isEmailVerified: z.boolean(),
  twoFactorEnabled: z.boolean(),
  createdAt: z.iso.datetime(),
})

export const userResponseSchema = z.object({ user: publicUserSchema })
export const sessionResponseSchema = z.object({
  user: publicUserSchema,
  accessToken: z.string(),
  tokenType: z.literal('Bearer'),
  expiresIn: z.number().int().positive(),
})
export const authErrorSchema = z.object({ message: z.string() })

export type RegisterInput = z.infer<typeof registerBodySchema>
export type LoginInput = z.infer<typeof loginBodySchema>
export type PublicUser = z.infer<typeof publicUserSchema>
