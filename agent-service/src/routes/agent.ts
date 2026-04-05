import type { FastifyPluginAsync } from 'fastify'
import { randomUUID } from 'crypto'
import {
  runAgentStream,
  cancelCurrentRun,
  runChatStream,
  cancelChatStream,
} from '../../../electron/services/agent.service'
import { makeBroadcastSender } from '../ws/hub'

export const agentRoutes: FastifyPluginAsync = async (app) => {

  // POST /api/v1/agent/run
  // Body: { agentId, agentName, systemPrompt, capabilities, input, runId? }
  // Returns: { runId }
  // Events are broadcast to all WS clients.
  app.post<{
    Body: {
      agentId: string
      agentName: string
      systemPrompt: string
      capabilities: string[]
      input: string
      runId?: string
    }
  }>('/api/v1/agent/run', async (req, reply) => {
    const { agentId, agentName, systemPrompt, capabilities, input, runId: reqRunId } = req.body
    const runId = reqRunId ?? randomUUID()
    const sender = makeBroadcastSender()
    runAgentStream(sender, agentId, agentName, systemPrompt, capabilities, input, runId).catch((err) => {
      console.error('[agentRoutes] runAgentStream error:', err)
      sender.send('agent:runError', { runId, error: err?.message ?? String(err) })
    })
    return reply.status(202).send({ runId })
  })

  // POST /api/v1/agent/cancel
  app.post('/api/v1/agent/cancel', async (_req, reply) => {
    cancelCurrentRun()
    return reply.status(204).send()
  })

  // POST /api/v1/chat/start
  // Body: { systemPrompt, messages, runId? }
  // Returns: { runId }
  app.post<{
    Body: {
      systemPrompt: string
      messages: Array<{ role: string; content: string }>
      runId?: string
    }
  }>('/api/v1/chat/start', async (req, reply) => {
    const { systemPrompt, messages, runId: reqRunId } = req.body
    const runId = reqRunId ?? randomUUID()
    const sender = makeBroadcastSender()
    runChatStream(sender, systemPrompt, messages, runId).catch((err) => {
      console.error('[agentRoutes] runChatStream error:', err)
      sender.send('chat:error', err?.message ?? String(err), runId)
    })
    return reply.status(202).send({ runId })
  })

  // POST /api/v1/chat/cancel
  app.post('/api/v1/chat/cancel', async (_req, reply) => {
    cancelChatStream()
    return reply.status(204).send()
  })
}
