import { randomBytes } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'

const templatePath = new URL('../.env.example', import.meta.url)
const destination = new URL('../.env', import.meta.url)
const template = await readFile(templatePath, 'utf8')
const contents = template.replace(/^JWT_SECRET=.*$/m, `JWT_SECRET=${randomBytes(48).toString('hex')}`)

try {
  await writeFile(destination, contents, { flag: 'wx', mode: 0o600 })
  console.log('.env criado com segredo JWT aleatório. Confira as configurações locais.')
} catch (error) {
  if (error.code !== 'EEXIST') throw error
  console.log('.env já existe e foi preservado.')
}
