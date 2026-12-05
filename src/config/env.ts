import { config } from 'dotenv'
import { isIP } from 'node:net'
import { z } from 'zod'

config({ quiet: true })

const optionalText = z.preprocess(
  (value) => value === '' ? undefined : value,
  z.string().trim().min(1).optional(),
)

const serviceUrl = (protocols: string[]) => z.string().refine(
  (value) => {
    try {
      return protocols.includes(new URL(value).protocol)
    } catch {
      return false
    }
  },
  'Protocolo de conexão inválido',
)

const corsOrigins = z.string().transform((value) => value.split(',').map((origin) => origin.trim()))
  .pipe(z.array(z.string().url().refine((origin) => {
    try {
      const url = new URL(origin)
      return ['http:', 'https:'].includes(url.protocol) && url.origin === origin
    } catch {
      return false
    }
  }, 'Informe uma origem HTTP(S) exata')).min(1))

const trustedProxies = z.string()
  .transform((value) => value.trim() === '' ? [] : value.split(',').map((proxy) => proxy.trim()))
  .pipe(z.array(z.string().refine((value) => {
    const separator = value.indexOf('/')
    const address = separator === -1 ? value : value.slice(0, separator)
    const version = isIP(address)
    if (version === 0 || address.includes('%')) return false
    if (separator === -1) return true
    const prefix = value.slice(separator + 1)
    return /^[1-9]\d{0,2}$/.test(prefix) && Number(prefix) <= (version === 4 ? 32 : 128)
  }, 'Informe um IP literal ou CIDR válido com prefixo maior que zero')))

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().trim().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3333),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: serviceUrl(['postgres:', 'postgresql:']),
  REDIS_URL: serviceUrl(['redis:', 'rediss:']),
  CORS_ORIGINS: corsOrigins.default(['http://localhost:5173', 'http://127.0.0.1:5173']),
  TRUSTED_PROXIES: trustedProxies.default([]),
  JWT_SECRET: z.string().trim().min(32),
  JWT_ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(86400).default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(7),
  RESEND_API_KEY: optionalText,
  EMAIL_FROM: z.preprocess((value) => value === '' ? undefined : value, z.email().optional()),
}).superRefine((value, context) => {
  if (Boolean(value.RESEND_API_KEY) !== Boolean(value.EMAIL_FROM)) {
    context.addIssue({ code: 'custom', path: ['EMAIL_FROM'], message: 'Configure RESEND_API_KEY e EMAIL_FROM juntos' })
  }
  if (value.NODE_ENV === 'production' && value.CORS_ORIGINS.some((origin) => !origin.startsWith('https://'))) {
    context.addIssue({ code: 'custom', path: ['CORS_ORIGINS'], message: 'Produção requer origens HTTPS' })
  }
})

export type Env = z.infer<typeof envSchema>

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source)
  if (!result.success) {
    const fields = [...new Set(result.error.issues.map((issue) => issue.path.join('.')))]
    throw new Error(`Configuração inválida: ${fields.join(', ')}. Confira .env.example.`)
  }
  return result.data
}
