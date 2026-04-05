import { buildServer } from './server'

const port = parseInt(process.env.WEBAGENT_PORT ?? '3847', 10)
const dbPath = process.env.WEBAGENT_DB_PATH ?? ''

if (!dbPath) {
  console.error('[agent-service] WEBAGENT_DB_PATH env var is required')
  process.exit(1)
}

async function main() {
  const app = await buildServer({ dbPath })

  process.on('SIGTERM', async () => {
    console.log('[agent-service] SIGTERM received — shutting down')
    await app.close()
    process.exit(0)
  })

  process.on('SIGINT', async () => {
    await app.close()
    process.exit(0)
  })

  try {
    await app.listen({ port, host: '127.0.0.1' })
    console.log(`[agent-service] listening on http://127.0.0.1:${port}`)
  } catch (err) {
    console.error('[agent-service] Failed to start:', err)
    process.exit(1)
  }
}

main()
