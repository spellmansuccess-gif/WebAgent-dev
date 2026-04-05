import type { FastifyPluginAsync } from 'fastify'
import { randomUUID } from 'crypto'
import {
  runDesktopTask,
  cancelDesktopTask,
  resolveDesktopUserInput,
} from '../../../electron/services/desktop.service'
import { makeBroadcastSender } from '../ws/hub'

export const desktopRoutes: FastifyPluginAsync = async (app) => {

  // POST /api/v1/desktop/run
  app.post<{
    Body: {
      agentId: string
      agentName: string
      systemPrompt: string
      task: string
      runId?: string
    }
  }>('/api/v1/desktop/run', async (req, reply) => {
    const { agentId, agentName, systemPrompt, task, runId: reqRunId } = req.body
    const runId = reqRunId ?? randomUUID()
    const sender = makeBroadcastSender()
    runDesktopTask(sender, agentId, agentName, systemPrompt, task, runId).catch((err) => {
      console.error('[desktopRoutes] runDesktopTask error:', err)
      sender.send('agent:taskError', { runId, error: err?.message ?? String(err) })
    })
    return reply.status(202).send({ runId })
  })

  // POST /api/v1/desktop/cancel
  app.post('/api/v1/desktop/cancel', async (_req, reply) => {
    cancelDesktopTask()
    return reply.status(204).send()
  })

  // POST /api/v1/desktop/input
  app.post<{ Body: { input: string } }>('/api/v1/desktop/input', async (req, reply) => {
    resolveDesktopUserInput(req.body.input)
    return reply.status(204).send()
  })
}
