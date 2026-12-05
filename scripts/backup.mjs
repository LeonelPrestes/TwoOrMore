import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync, appendFileSync, openSync, readSync, closeSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { dirname, resolve, basename } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'

const [environment, operation = 'create', requestedFile] = process.argv.slice(2)
if (!['staging', 'production'].includes(environment) || !['create', 'verify', 'restore-check'].includes(operation)) throw new Error('Use backup.mjs staging|production create|verify|restore-check [arquivo.tombak]')
const deploy = resolve(process.env.DEPLOY_DIRECTORY || resolve(dirname(fileURLToPath(import.meta.url)), '../deploy'))
const runtime = resolve(process.env.DEPLOY_ENV_DIR || resolve(deploy, 'environments', environment))
const backups = resolve(runtime, 'backups')
const keyPath = resolve(runtime, 'backup.key')
if (!existsSync(keyPath)) {
  if (operation !== 'create') throw new Error('Chave de backup ausente. Recupere a chave original antes de verificar ou restaurar.')
  writeFileSync(keyPath, randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' })
}
const keyText = readFileSync(keyPath, 'utf8').trim()
if (!/^[a-f0-9]{64}$/i.test(keyText)) throw new Error('Chave de backup inválida; nenhum segredo foi exibido.')
const key = Buffer.from(keyText, 'hex')
const compose = ['compose', '--env-file', resolve(runtime, '.env'), '--env-file', resolve(runtime, 'images.env'), '-f', resolve(deploy, 'compose.yaml')]
function db(command) {
  const child = spawn('docker', [...compose, 'exec', '-T', 'db', 'sh', '-ec', command], { stdio: ['pipe', 'pipe', 'pipe'] })
  let diagnostic = ''
  child.stderr.on('data', chunk => { diagnostic = (diagnostic + chunk.toString()).slice(-8000) })
  const done = new Promise((res, reject) => {
    child.on('error', () => reject(new Error('Não foi possível executar Docker.')))
    child.on('close', code => {
      if (code === 0) return res()
      const summary = diagnostic.split(/\r?\n/).find(line => /ERROR:|FATAL:|pg_restore: error:/.test(line))
        ?.replace(/[a-f0-9]{32,}/gi, '[omitido]').replace(/postgres(?:ql)?:\/\/\S+/g, '[conexão omitida]')
      reject(new Error(`A operação PostgreSQL falhou.${summary ? ` ${summary}` : ' Confira o estado do ambiente.'}`))
    })
  })
  done.catch(() => {})
  return { child, done }
}
const magic = Buffer.from('TOMBACK1')
function decrypt(file) {
  const size = statSync(file).size
  if (size < 37) throw new Error('Backup inválido.')
  const header = Buffer.alloc(20), tag = Buffer.alloc(16)
  const fd = openSync(file, 'r')
  try { readSync(fd, header, 0, 20, 0); readSync(fd, tag, 0, 16, size - 16) }
  finally { closeSync(fd) }
  if (!header.subarray(0, 8).equals(magic)) throw new Error('Formato de backup desconhecido.')
  const cipher = createDecipheriv('aes-256-gcm', key, header.subarray(8))
  cipher.setAAD(magic)
  cipher.setAuthTag(tag)
  return { stream: createReadStream(file, { start: 20, end: size - 17 }), cipher }
}
async function validate(file) {
  const { stream, cipher } = decrypt(file)
  const target = db('exec pg_restore --list >/dev/null')
  target.child.stdout.resume()
  await Promise.all([pipeline(stream, cipher, target.child.stdin), target.done])
}
if (operation === 'create') {
  mkdirSync(backups, { recursive: true, mode: 0o700 })
  const name = `${environment}-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomBytes(3).toString('hex')}.tombak`
  const file = resolve(backups, name)
  const iv = randomBytes(12)
  writeFileSync(file, Buffer.concat([magic, iv]), { mode: 0o600, flag: 'wx' })
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(magic)
  const source = db('exec pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --no-owner --no-acl')
  source.child.stdin.end()
  try {
    await Promise.all([pipeline(source.child.stdout, cipher, createWriteStream(file, { flags: 'a', mode: 0o600 })), source.done])
    appendFileSync(file, cipher.getAuthTag())
    await validate(file)
    console.log(`Backup criptografado e verificado: ${file}`)
  } catch (error) {
    source.child.kill()
    if (existsSync(file)) unlinkSync(file)
    throw error
  }
} else {
  if (!requestedFile || basename(requestedFile) !== requestedFile || !/^[\w.-]+\.tombak$/.test(requestedFile)) throw new Error('Informe somente o nome de um backup deste ambiente.')
  const file = resolve(backups, requestedFile)
  await validate(file)
  if (operation === 'verify') console.log('Integridade AES-GCM e formato pg_dump verificados.')
  else {
    const name = `restore_check_${randomBytes(8).toString('hex')}`
    try {
      const create = db(`createdb -U "$POSTGRES_USER" --owner="$MIGRATION_DB_USER" "${name}"; psql -U "$POSTGRES_USER" -d "${name}" -v ON_ERROR_STOP=1 -c 'CREATE EXTENSION IF NOT EXISTS postgis' >/dev/null`)
      create.child.stdout.resume(); create.child.stdin.end(); await create.done
      const target = db(`exec pg_restore -U "$POSTGRES_USER" -d "${name}" --no-owner --no-acl --no-comments --exit-on-error`)
      target.child.stdout.resume()
      const { stream, cipher } = decrypt(file)
      await Promise.all([pipeline(stream, cipher, target.child.stdin), target.done])
      const adopt = db(`psql -U "$POSTGRES_USER" -d "${name}" -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
\\getenv migration_user MIGRATION_DB_USER
SELECT format('ALTER %s %I.%I OWNER TO %I', CASE WHEN c.relkind = 'S' THEN 'SEQUENCE' ELSE 'TABLE' END, n.nspname, c.relname, :'migration_user')
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname IN ('public','drizzle') AND c.relkind IN ('r','p','S')
AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')
ORDER BY CASE WHEN c.relkind = 'S' THEN 1 ELSE 0 END \\gexec
SELECT format('ALTER TYPE %I.%I OWNER TO %I', n.nspname, t.typname, :'migration_user')
FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
WHERE n.nspname = 'public' AND t.typtype = 'e'
AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_type'::regclass AND d.objid = t.oid AND d.deptype = 'e') \\gexec
SQL`)
      adopt.child.stdout.resume(); adopt.child.stdin.end(); await adopt.done
      const permissions = db(`POSTGRES_DB="${name}" sh /docker-entrypoint-initdb.d/20-init-app.sh >/dev/null`)
      permissions.child.stdout.resume(); permissions.child.stdin.end(); await permissions.done
      const check = db(`psql -U "$APP_DB_USER" -d "${name}" -v ON_ERROR_STOP=1 -c 'SELECT count(*) FROM users' >/dev/null; psql -U "$APP_DB_USER" -d "${name}" -At -c "SELECT has_table_privilege('users','SELECT') AND NOT has_database_privilege(current_database(),'CREATE') AND NOT has_schema_privilege('drizzle','USAGE')"`)
      let rights = ''
      check.child.stdout.on('data', chunk => { rights += chunk.toString() }); check.child.stdin.end(); await check.done
      if (rights.trim() !== 't') throw new Error('Privilégios de restauração não conferem.')
      console.log('Restauração, ownership e permissões DML verificados em banco temporário isolado; banco principal preservado.')
    } finally {
      const drop = db(`exec dropdb -U "$POSTGRES_USER" --if-exists "${name}"`)
      drop.child.stdout.resume(); drop.child.stdin.end(); await drop.done
    }
  }
}
