/**
 * ServiceManager — runs the agent service as an embedded Fastify server
 * inside the Electron main process. This avoids native-module version
 * mismatches (better-sqlite3 compiled for Electron's Node, not system Node).
 *
 * The React renderer still talks to the service via HTTP/WebSocket on localhost,
 * so the migration path to a true out-of-process service in a later phase is
 * a one-line change here (swap to child_process.spawn) with zero renderer changes.
 */
import * as net from 'net'
import * as path from 'path'
import type { FastifyInstance } from 'fastify'

export class ServiceManager {
  private app: FastifyInstance | null = null
  private port: number = 3847

  getBaseUrl(): string { return `http://127.0.0.1:${this.port}` }
  getWsUrl(): string   { return `ws://127.0.0.1:${this.port}/ws` }

  async start(dbPath: string): Promise<void> {
    this.port = await findFreePort(3847)

    const settingsPath = path.join(path.dirname(dbPath), 'settings.json')

    // Dynamic import keeps the agent-service code tree-shaken out of the
    // preload bundle and only loaded when the main process actually starts.
    const { buildServer } = await import('../agent-service/src/server')

    this.app = await buildServer({ dbPath, settingsPath })
    await this.app.listen({ port: this.port, host: '127.0.0.1' })

    console.log(`[service-manager] Agent service ready at ${this.getBaseUrl()}`)
  }

  async stop(): Promise<void> {
    if (!this.app) return
    try {
      await this.app.close()
    } catch { /* ignore errors on shutdown */ }
    this.app = null
  }

  isRunning(): boolean { return this.app !== null }
}

// ── Port utilities ─────────────────────────────────────────────────────────────

async function findFreePort(start: number): Promise<number> {
  for (let port = start; port <= start + 10; port++) {
    if (await isPortFree(port)) return port
  }
  throw new Error('No free port found in range 3847–3857')
}

function isPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer()
    server.once('error', () => resolve(false))
    server.once('listening', () => server.close(() => resolve(true)))
    server.listen(port, '127.0.0.1')
  })
}
