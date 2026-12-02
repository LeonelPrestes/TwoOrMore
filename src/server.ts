import { buildApp } from './app.js'
import { loadEnv } from './config/env.js'
import { createInfrastructure } from './lib/infrastructure.js'

async function start() {
  const config = loadEnv()
  const infrastructure = createInfrastructure(config)
  const app = await buildApp({ config, infrastructure })

  const shutdown = async () => {
    try {
      await app.close()
    } catch {
      process.exitCode = 1
    }
  }
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)

  try {
    await infrastructure.check()
    await app.listen({ host: config.HOST, port: config.PORT })
  } catch {
    app.log.error('Não foi possível iniciar a API. Confira as configurações, as portas e os serviços PostgreSQL/Redis.')
    await shutdown()
    process.exitCode = 1
  }
}

start().catch((error: unknown) => {
  // loadEnv só apresenta os nomes dos campos inválidos, sem os valores.
  console.error(error instanceof Error && error.message.startsWith('Configuração inválida:')
    ? error.message : 'Falha ao inicializar a API.')
  process.exitCode = 1
})
