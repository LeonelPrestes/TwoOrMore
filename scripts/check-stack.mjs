import { readFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { request } from 'node:https'
import { randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'

const environment = process.argv[2]
if (!['staging', 'production'].includes(environment)) throw new Error('Use check-stack.mjs staging|production')
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const runtime = resolve(root, 'deploy/environments', environment)
const config = Object.fromEntries(readFileSync(resolve(runtime, '.env'), 'utf8').split(/\r?\n/).flatMap(line => {
  const match = line.match(/^([A-Z_]+)=(.*)$/); return match ? [[match[1], match[2]]] : []
}))
const compose = ['compose', '--env-file', resolve(runtime, '.env'), '--env-file', resolve(runtime, 'images.env'), '-f', resolve(root, 'deploy/compose.yaml')]
function docker(args) {
  const result = spawnSync('docker', args, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] })
  if (result.status !== 0) throw new Error('Operação Docker de verificação falhou; valores de ambiente omitidos.')
  return result.stdout.trim()
}
const gateway = docker([...compose, 'ps', '-q', 'gateway'])
assert(gateway, 'Gateway não está ativo')
docker(['cp', `${gateway}:/data/caddy/pki/authorities/local/root.crt`, resolve(runtime, 'local-ca.crt')])
const ca = readFileSync(resolve(runtime, 'local-ca.crt'))
function http(path, options = {}) {
  return new Promise((res, reject) => {
    const body = options.body === undefined ? undefined : JSON.stringify(options.body)
    const req = request(new URL(path, config.APP_ORIGIN), {
      ca, servername: config.APP_DOMAIN,
      lookup: (_hostname, _options, callback) => callback(null, [{ address: '127.0.0.1', family: 4 }]),
      method: options.method || 'GET',
      headers: { Origin: config.APP_ORIGIN, ...(body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {}), ...options.headers },
    }, response => {
      const chunks = []; response.on('data', chunk => chunks.push(chunk))
      response.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8'); let json
        try { json = JSON.parse(text) } catch {}
        res({ status: response.statusCode, headers: response.headers, text, json })
      })
    })
    req.setTimeout(15000, () => req.destroy(new Error('Timeout no teste HTTPS')))
    req.on('error', reject); req.end(body)
  })
}
const username = `s4_${environment}_${randomBytes(4).toString('hex')}`
const email = `${username}@example.test`, password = randomBytes(24).toString('hex')
let created = false
try {
  for (const path of ['/healthz', '/health/ready', '/telas', '/app/feed', '/design-system', '/mapa-do-projeto', '/validacao-do-prototipo']) {
    assert.equal((await http(path)).status, 200, `HTTPS/SPA: ${path}`)
  }
  const rejected = await http('/auth/register', { method: 'POST', headers: { Origin: 'https://untrusted.example' }, body: { username, email, password } })
  assert.equal(rejected.status, 403, 'Origem não autorizada deve ser recusada')
  const registered = await http('/auth/register', { method: 'POST', body: { username, email, password } })
  assert.equal(registered.status, 201, 'Cadastro por HTTPS deve funcionar'); created = true
  const login = await http('/auth/login', { method: 'POST', body: { email, password } })
  assert.equal(login.status, 200, 'Login por HTTPS deve funcionar')
  assert(login.headers['set-cookie']?.some(cookie => /Secure/.test(cookie) && /HttpOnly/.test(cookie)), 'Refresh deve usar cookie Secure/HttpOnly')
  const access = login.json.accessToken, cookie = login.headers['set-cookie'][0].split(';')[0]
  assert.equal((await http('/auth/me', { headers: { Authorization: `Bearer ${access}` } })).status, 200)
  const refreshed = await http('/auth/refresh', { method: 'POST', headers: { Cookie: cookie } })
  assert.equal(refreshed.status, 200, 'Refresh por HTTPS deve funcionar')
  assert.equal((await http('/auth/me', { headers: { Authorization: `Bearer ${access}` } })).status, 401, 'Token anterior deve ser revogado')
  const nextCookie = refreshed.headers['set-cookie'][0].split(';')[0], nextAccess = refreshed.json.accessToken
  assert.equal((await http('/auth/logout', { method: 'POST', headers: { Cookie: nextCookie, Authorization: `Bearer ${nextAccess}` } })).status, 204)
  assert.equal((await http('/auth/me', { headers: { Authorization: `Bearer ${nextAccess}` } })).status, 401)
  console.log(`${environment}: HTTPS com CA verificada, SPA, proteção de origem, cadastro/login/JWT/refresh/logout e cookies Secure aprovados.`)
} finally {
  if (created) docker([...compose, 'exec', '-T', 'db', 'sh', '-ec', `psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 -c "DELETE FROM refresh_tokens WHERE user_id IN (SELECT id FROM users WHERE username='${username}'); DELETE FROM users WHERE username='${username}';" >/dev/null`])
}
