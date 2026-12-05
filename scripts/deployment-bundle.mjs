import { readdirSync, mkdirSync, copyFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const source = resolve(root, 'deploy')
const destination = resolve(source, 'bundles/server')
mkdirSync(destination, { recursive: true })
for (const file of ['compose.yaml', 'Caddyfile', 'bootstrap-host.sh', 'deploy-component.sh', '.env.example', 'images.env.example']) copyFileSync(resolve(source, file), resolve(destination, file))
function copyDirectory(from, to) {
  mkdirSync(to, { recursive: true })
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    if (entry.isDirectory()) copyDirectory(resolve(from, entry.name), resolve(to, entry.name))
    else if (entry.isFile()) copyFileSync(resolve(from, entry.name), resolve(to, entry.name))
    else throw new Error('O pacote não aceita links simbólicos.')
  }
}
for (const directory of ['postgres', 'monitoring']) copyDirectory(resolve(source, directory), resolve(destination, directory))
mkdirSync(resolve(destination, 'scripts'), { recursive: true })
for (const script of ['prepare-environment.mjs', 'backup.mjs']) copyFileSync(resolve(root, 'scripts', script), resolve(destination, 'scripts', script))
console.log('Pacote de servidor preparado em deploy/bundles/server. Não inclui arquivos de ambiente, credenciais, certificados ou backups.')
