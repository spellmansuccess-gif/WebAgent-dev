import type { FastifyPluginAsync } from 'fastify'
import { randomUUID } from 'crypto'
import {
  runBrowserTask,
  cancelBrowserTask,
  pauseBrowserTask,
  resumeBrowserTask,
  sendUserMessage,
  clarifyBrowserTask,
  setBrowserBreakpoints,
} from '../../../electron/services/browser.service'
import { makeBroadcastSender } from '../ws/hub'

export const browserRoutes: FastifyPluginAsync = async (app) => {

  // POST /api/v1/browser/run
  app.post<{
    Body: {
      agentId: string
      agentName: string
      systemPrompt: string
      task: string
      browserType?: string
      timeoutMinutes?: number
      runId?: string
    }
  }>('/api/v1/browser/run', async (req, reply) => {
    const { agentId, agentName, systemPrompt, task, browserType, timeoutMinutes, runId: reqRunId } = req.body
    const runId = reqRunId ?? randomUUID()
    const validBrowserTypes = ['chromium', 'chrome', 'firefox', 'chrome-cdp'] as const
    const safeBrowserType: 'chromium' | 'chrome' | 'firefox' | 'chrome-cdp' =
      validBrowserTypes.includes(browserType as (typeof validBrowserTypes)[number])
        ? (browserType as (typeof validBrowserTypes)[number])
        : 'chromium'
    const sender = makeBroadcastSender()
    runBrowserTask(sender, agentId, agentName, systemPrompt, task, runId, safeBrowserType, timeoutMinutes ?? null).catch((err) => {
      console.error('[browserRoutes] runBrowserTask error:', err)
      sender.send('agent:taskError', { runId, error: err?.message ?? String(err) })
    })
    return reply.status(202).send({ runId })
  })

  // POST /api/v1/browser/cancel
  app.post('/api/v1/browser/cancel', async (_req, reply) => {
    cancelBrowserTask()
    return reply.status(204).send()
  })

  // POST /api/v1/browser/pause
  app.post('/api/v1/browser/pause', async (_req, reply) => {
    pauseBrowserTask()
    return reply.status(204).send()
  })

  // POST /api/v1/browser/resume
  app.post('/api/v1/browser/resume', async (_req, reply) => {
    resumeBrowserTask()
    return reply.status(204).send()
  })

  // POST /api/v1/browser/message
  app.post<{ Body: { message: string } }>('/api/v1/browser/message', async (req, reply) => {
    sendUserMessage(req.body.message)
    return reply.status(204).send()
  })

  // POST /api/v1/browser/clarify
  app.post<{ Body: { task: string; systemPrompt: string } }>('/api/v1/browser/clarify', async (req, reply) => {
    const result = await clarifyBrowserTask(req.body.task, req.body.systemPrompt)
    return reply.send(result)
  })

  // POST /api/v1/browser/breakpoints
  app.post<{ Body: { runId: string; breakpoints: number[] } }>('/api/v1/browser/breakpoints', async (req, reply) => {
    setBrowserBreakpoints(req.body.breakpoints)
    return reply.status(204).send()
  })
}
