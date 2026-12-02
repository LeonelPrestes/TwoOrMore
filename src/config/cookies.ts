import type { CookieSerializeOptions } from '@fastify/cookie'
import type { Env } from './env.js'

export const refreshCookieName = 'refresh_token'

export function getRefreshCookieOptions(config: Env): CookieSerializeOptions {
  return {
    httpOnly: true,
    secure: config.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/auth',
    maxAge: config.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60,
  }
}
