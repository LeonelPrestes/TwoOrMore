import { spawnSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const deploy = resolve(root, 'deploy')
const environment = process.argv[2] || 'staging'
if (!['staging', 'production'].includes(environment)) throw new Error('Ambiente inválido.')
const compose = ['compose', '--env-file', resolve(deploy, 'environments', environment, '.env'), '--env-file', resolve(deploy, 'environments', environment, 'images.env'), '-f', resolve(deploy, 'compose.yaml')]
function docker(args) {
  const result = spawnSync('docker', args, { stdio: 'inherit' })
  if (result.status !== 0) throw new Error('A verificação da infraestrutura falhou.')
}
docker([...compose, 'config', '--quiet'])
docker(['run', '--rm', '--network', 'none', '--entrypoint', 'promtool', '--mount', `type=bind,source=${resolve(deploy, 'monitoring')},target=/rules,readonly`, '--workdir', '/rules', 'prom/prometheus:v3.16.0', 'test', 'rules', 'alerts.test.yml'])
if (process.argv.includes('--containers')) {
  docker([...compose, 'up', '-d', '--wait', 'db', 'redis'])
  docker([...compose, '--profile', 'ops', 'run', '--rm', '-T', 'migrate'])
  docker([...compose, 'up', '-d', '--wait', 'api'])
  docker([...compose, 'exec', '-T', 'api', 'node', '-e', "fetch('http://127.0.0.1:3333/health/ready').then(async r=>{if(!r.ok)throw Error('API não está pronta');console.log('API e dependências prontas')}).catch(()=>process.exit(1))"])
  docker([...compose, 'exec', '-T', 'db', 'sh', '-ec', `psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 -c "SELECT 1 / (has_table_privilege('$APP_DB_USER','users','INSERT') AND NOT has_schema_privilege('$APP_DB_USER','drizzle','USAGE'))::int AS runtime_permissions"`])
}
console.log('Compose e regras de alerta verificados.')
