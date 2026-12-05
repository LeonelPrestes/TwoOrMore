import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const name = process.argv[2]
if (!['staging', 'production'].includes(name)) throw new Error('Use: node scripts/prepare-environment.mjs staging|production [--local]')
const local = process.argv.includes('--local')
const directoryIndex = process.argv.indexOf('--directory')
const domainIndex = process.argv.indexOf('--domain')
if (directoryIndex >= 0 && !process.argv[directoryIndex + 1]) throw new Error('Informe o diretório de instalação.')
const folder = directoryIndex >= 0 ? resolve(process.argv[directoryIndex + 1]) : resolve(root, 'deploy/environments', name)
if (existsSync(resolve(folder, '.env')) || existsSync(resolve(folder, 'images.env'))) throw new Error('Ambiente já preparado; arquivos existentes foram preservados.')
mkdirSync(folder, { recursive: true })
const portBase = name === 'staging' ? 18000 : 28000
const domain = domainIndex >= 0 ? process.argv[domainIndex + 1] : local ? `${name}.localhost` : `${name}.example.com`
if (!domain || !/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/i.test(domain) || !domain.includes('.')) throw new Error('Informe somente um hostname válido para --domain.')
const origin = `https://${domain}${local ? `:${portBase + 443}` : ''}`
const secret = () => randomBytes(32).toString('hex')
const values = {
  DEPLOY_ENV: name, APP_DOMAIN: domain, APP_ORIGIN: origin,
  RUNTIME_DIR: directoryIndex >= 0 ? '.' : `./environments/${name}`, EDGE_BIND: local ? '127.0.0.1' : '0.0.0.0',
  APPLICATION_SUBNET: `172.29.${name === 'staging' ? 240 : 241}.0/24`,
  APPLICATION_DYNAMIC_RANGE: `172.29.${name === 'staging' ? 240 : 241}.128/25`,
  GATEWAY_IP: `172.29.${name === 'staging' ? 240 : 241}.2`,
  WEB_IP: `172.29.${name === 'staging' ? 240 : 241}.3`,
  HTTP_PORT: local ? portBase + 81 : 80, HTTPS_PORT: local ? portBase + 443 : 443,
  WEB_PORT: portBase + 80, PROMETHEUS_PORT: portBase + 1090, ALERTMANAGER_PORT: portBase + 1093,
  DB_NAME: 'twoormore', DB_USER: 'twoormore', DB_ADMIN_PASSWORD: secret(), DB_PASSWORD: secret(),
  MIGRATION_USER: 'twoormore_migrator', MIGRATION_PASSWORD: secret(),
  REDIS_PASSWORD: secret(), JWT_SECRET: secret(), LOG_LEVEL: 'info',
}
writeFileSync(resolve(folder, '.env'), Object.entries(values).map(([key, value]) => `${key}=${value}`).join('\n') + '\n', { mode: 0o600, flag: 'wx' })
const tag = process.env.LOCAL_RELEASE_TAG || 's4-local'
const images = local
  ? `API_IMAGE=twoormore-api:${tag}\nMIGRATION_IMAGE=twoormore-api-migrate:${tag}\nWEB_IMAGE=twoormore-web:${tag}\n`
  : 'API_IMAGE=ghcr.io/leonelprestes/twoormore-api:REPLACE_WITH_COMMIT_SHA\nMIGRATION_IMAGE=ghcr.io/leonelprestes/twoormore-api-migrate:REPLACE_WITH_COMMIT_SHA\nWEB_IMAGE=ghcr.io/leonelprestes/twoormore-web:REPLACE_WITH_COMMIT_SHA\n'
writeFileSync(resolve(folder, 'images.env'), images, { mode: 0o600, flag: 'wx' })
writeFileSync(resolve(folder, 'tls.caddy'), local ? 'tls internal\n' : '# Caddy obtains public certificates automatically after DNS is configured.\n', { mode: 0o600, flag: 'wx' })
writeFileSync(resolve(folder, 'backup.key'), secret(), { mode: 0o600, flag: 'wx' })
console.log(`Ambiente ${name} preparado. Segredos gerados e omitidos da saída.`)
console.log(`Origem: ${origin}; web loopback: ${values.WEB_PORT}; Prometheus loopback: ${values.PROMETHEUS_PORT}.`)
