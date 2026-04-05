import Fastify from 'fastify'
import cors from '@fastify/cors'
import websocket from '@fastify/websocket'
import { initDb } from './db/client'
import { healthRoutes } from './routes/health'
import { crudRoutes } from './routes/crud'
import { agentRoutes } from './routes/agent'
import { browserRoutes } from './routes/browser'
import { desktopRoutes } from './routes/desktop'
import { workflowRoutes } from './routes/workflow'
import { registerStream } from './ws/hub'

export interface ServerOptions {
  dbPath: string
  settingsPath?: string
  logger?: boolean
}

export async function buildServer(opts: ServerOptions) {
  // Initialize the shared SQLite database before registering any routes
  initDb(opts.dbPath)

  // Tell the settings service where to find settings.json. When running
  // in-process inside Electron this is passed directly; when run as a
  // standalone child process it comes from the WEBAGENT_SETTINGS_PATH env var.
  if (opts.settingsPath) {
    process.env.WEBAGENT_SETTINGS_PATH = opts.settingsPath
  }

  const app = Fastify({ logger: opts.logger ?? false })

  // Allow requests from Electron renderer (file://) and dev server (localhost:5173)
  await app.register(cors, {
    origin: (origin, cb) => {
      if (!origin || origin.startsWith('file://') || origin.includes('localhost')) {
        cb(null, true)
      } else {
        cb(new Error('Not allowed by CORS'), false)
      }
    },
  })

  await app.register(websocket)

  // WebSocket hub — all agent streaming events are broadcast here
  app.get('/ws', { websocket: true }, (connection) => {
    registerStream(connection)
  })

  await app.register(healthRoutes)
  await app.register(crudRoutes)
  await app.register(agentRoutes)
  await app.register(browserRoutes)
  await app.register(desktopRoutes)
  await app.register(workflowRoutes)

  return app
}
