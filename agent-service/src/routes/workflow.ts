import type { FastifyPluginAsync } from 'fastify'
import { runWorkflow, cancelWorkflowRun } from '../../../electron/services/workflow.service'
import { makeBroadcastSender } from '../ws/hub'

export const workflowRoutes: FastifyPluginAsync = async (app) => {

  // POST /api/v1/workflows/:id/run
  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/api/v1/workflows/:id/run',
    async (req, reply) => {
      const { id } = req.params
      const inputs = (req.body ?? {}) as Record<string, unknown>
      const sender = makeBroadcastSender()
      const runId = runWorkflow(sender, id, inputs)
      return reply.status(202).send({ runId })
    }
  )

  // POST /api/v1/workflows/runs/:runId/cancel
  app.post<{ Params: { runId: string } }>(
    '/api/v1/workflows/runs/:runId/cancel',
    async (req, reply) => {
      cancelWorkflowRun(req.params.runId)
      return reply.status(204).send()
    }
  )
}
