import Anthropic from '@anthropic-ai/sdk'
import { getSettings } from './settings.service'
import { getWorkflowRecording, saveWorkflowRecording, deleteWorkflowRecording, getAllWorkflowRecordings } from './workflowStorage'

function getClient(): Anthropic | null {
  const key = getSettings().anthropicApiKey
  if (!key) return null
  return new Anthropic({ apiKey: key })
}

/**
 * After a successful replay, call Claude Haiku to suggest better selectors.
 * Updates workflow steps in-place.
 */
export async function optimizeAfterReplay(workflowId: string): Promise<void> {
  try {
    const client = getClient()
    if (!client) return

    const workflow = getWorkflowRecording(workflowId)
    if (!workflow) return

    const replayableSteps = workflow.steps.filter(s => s.replayable && s.primarySelector)
    if (!replayableSteps.length) return

    const stepSummary = replayableSteps.map(s =>
      `Step ${s.stepNumber} (${s.toolName}): selector="${s.primarySelector}" fallbacks=${JSON.stringify(s.selectorFallbacks)}`
    ).join('\n')

    const resp = await client.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 1024,
      messages: [{
        role: 'user',
        content: `You are a web automation expert. Review these selectors and suggest improvements.
Prefer data-testid, aria-label, or semantic selectors over positional CSS or XPath.
For each step, return a JSON array with the improved primary selector first, then fallbacks.
Only return a JSON object mapping step numbers to selector arrays. No explanation.

Steps:
${stepSummary}

Return format: {"1": ["best-selector", "fallback1", "fallback2"], "2": [...], ...}`
      }]
    })

    const content = resp.content[0]
    if (content.type !== 'text') return

    let suggestions: Record<string, string[]>
    try {
      const jsonMatch = content.text.match(/\{[\s\S]*\}/)
      if (!jsonMatch) return
      suggestions = JSON.parse(jsonMatch[0])
    } catch {
      return
    }

    for (const step of workflow.steps) {
      const improved = suggestions[String(step.stepNumber)]
      if (improved && Array.isArray(improved) && improved.length > 0) {
        step.primarySelector = improved[0]
        step.selectorFallbacks = improved.slice(1)
      }
    }

    workflow.updatedAt = new Date().toISOString()
    saveWorkflowRecording(workflow)
    console.log(`[workflowOptimizer] Optimized selectors for workflow ${workflowId}`)
  } catch (err) {
    console.error('[workflowOptimizer] optimizeAfterReplay error:', err)
  }
}

/**
 * Removes workflows with runCount >= 3 AND successCount/runCount < 0.3.
 * Returns count of pruned workflows.
 */
export function pruneStaleWorkflows(): number {
  const recordings = getAllWorkflowRecordings()
  let pruned = 0

  for (const rec of recordings) {
    if (rec.runCount >= 3 && rec.runCount > 0 && rec.successCount / rec.runCount < 0.3) {
      deleteWorkflowRecording(rec.id)
      console.log(`[workflowOptimizer] Pruned stale workflow: "${rec.name}" (${rec.successCount}/${rec.runCount} success rate)`)
      pruned++
    }
  }

  return pruned
}

/**
 * Returns a Markdown report of workflow library health.
 */
export function generateWorkflowReport(): string {
  const recordings = getAllWorkflowRecordings()
  if (!recordings.length) return '# Workflow Library\n\nNo workflows recorded yet.'

  const totalRuns = recordings.reduce((s, r) => s + r.runCount, 0)
  const totalSuccesses = recordings.reduce((s, r) => s + r.successCount, 0)
  const avgSuccessRate = totalRuns > 0 ? Math.round((totalSuccesses / totalRuns) * 100) : 0

  const top5 = [...recordings]
    .sort((a, b) => b.runCount - a.runCount)
    .slice(0, 5)

  const needsReview = recordings.filter(
    r => r.runCount >= 2 && r.successCount / Math.max(r.runCount, 1) < 0.5
  )

  const lines: string[] = [
    '# Workflow Library Report',
    '',
    `**Total Workflows:** ${recordings.length}`,
    `**Total Runs:** ${totalRuns}`,
    `**Average Success Rate:** ${avgSuccessRate}%`,
    '',
    '## Top 5 by Usage',
    '',
  ]

  for (const r of top5) {
    const rate = r.runCount > 0 ? Math.round((r.successCount / r.runCount) * 100) : 0
    lines.push(`- **${r.name}** — ${r.runCount} runs, ${rate}% success, avg ${Math.round(r.avgLatencyMs / 1000)}s`)
  }

  if (needsReview.length) {
    lines.push('', '## Needs Review (low success rate)', '')
    for (const r of needsReview) {
      const rate = Math.round((r.successCount / r.runCount) * 100)
      lines.push(`- **${r.name}** — ${rate}% success (${r.runCount} runs)`)
    }
  }

  return lines.join('\n')
}
