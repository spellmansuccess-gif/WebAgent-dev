/**
 * resource-guard.ts
 *
 * Prevents sub-agent sprawl from consuming excessive system resources by:
 *   - Enforcing a configurable MAX_CONCURRENT_AGENTS limit (default 5)
 *   - Queuing spawn requests that exceed the limit and auto-fulfilling them
 *     as slots free up
 *   - Monitoring total process memory and emitting warnings when it exceeds
 *     a configurable threshold (default 1 GB)
 *   - Auto-dismissing sub-agents that exceed MAX_LIFETIME_MS (default 5 min)
 *   - Registering a cleanup handler so open browser contexts are closed on
 *     SIGTERM / SIGINT / uncaughtException
 */

import { agentBus } from './agent-bus'

// ── Configuration ──────────────────────────────────────────────────────────

export interface ResourceGuardConfig {
  /** Maximum sub-agents allowed to run simultaneously. Default: 5 */
  maxConcurrent: number
  /** Memory threshold in bytes before a warning is emitted. Default: 1 GB */
  memoryThresholdBytes: number
  /** Maximum lifetime per sub-agent in milliseconds. Default: 5 minutes */
  maxLifetimeMs: number
  /** Interval in ms for the lifetime-enforcement check. Default: 10 s */
  lifetimeCheckIntervalMs: number
  /** Interval in ms for memory monitoring. Default: 15 s */
  memoryCheckIntervalMs: number
}

const DEFAULT_CONFIG: ResourceGuardConfig = {
  maxConcurrent: 5,
  memoryThresholdBytes: 1_073_741_824, // 1 GB
  maxLifetimeMs: 5 * 60 * 1000,        // 5 min
  lifetimeCheckIntervalMs: 10_000,
  memoryCheckIntervalMs: 15_000,
}

// ── Types ──────────────────────────────────────────────────────────────────

export type DismissCallback = (subRunId: string) => Promise<void>

interface ActiveAgent {
  subRunId: string
  role: string
  spawnedAt: number  // Date.now()
  dismiss: DismissCallback
}

interface QueuedRequest {
  resolve: (slot: boolean) => void
  role: string
  task: string
}

// ── ResourceGuard class ────────────────────────────────────────────────────

class ResourceGuard {
  private config: ResourceGuardConfig
  private activeAgents = new Map<string, ActiveAgent>()
  private queue: QueuedRequest[] = []
  private lifetimeInterval: NodeJS.Timeout | null = null
  private memoryInterval: NodeJS.Timeout | null = null
  private cleanupHandlersInstalled = false

  constructor(config: Partial<ResourceGuardConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config }
    this._installCleanupHandlers()
    this._startLifetimeMonitor()
    this._startMemoryMonitor()
  }

  // ── Public API ────────────────────────────────────────────────────────

  /**
   * Stop all internal monitoring timers. Call this on app quit to avoid
   * Node keeping the process alive via the interval handles.
   */
  destroy(): void {
    if (this.lifetimeInterval !== null) {
      clearInterval(this.lifetimeInterval)
      this.lifetimeInterval = null
    }
    if (this.memoryInterval !== null) {
      clearInterval(this.memoryInterval)
      this.memoryInterval = null
    }
  }

  /**
   * Request a concurrency slot.  Returns immediately if a slot is available.
   * Otherwise enqueues the request and waits until one frees up.
   *
   * @param subRunId  Unique ID of the sub-agent requesting a slot
   * @param role      Role name (for logging)
   * @param task      Task description (for queue entries)
   * @param dismiss   Callback to forcibly dismiss this agent if it exceeds lifetime
   * @returns `true` when the slot was granted, `false` if aborted
   */
  async acquireSlot(
    subRunId: string,
    role: string,
    task: string,
    dismiss: DismissCallback
  ): Promise<boolean> {
    if (this.activeAgents.size < this.config.maxConcurrent) {
      this._register(subRunId, role, dismiss)
      return true
    }

    // Queue — emit resource warning
    agentBus.emitTyped('resource:warning', {
      type: 'concurrency',
      value: this.activeAgents.size,
      threshold: this.config.maxConcurrent,
      message: `Concurrency limit reached (${this.activeAgents.size}/${this.config.maxConcurrent}). Sub-agent "${subRunId}" queued.`,
    })

    console.log(`[resource-guard] slot queued for ${subRunId} — active: ${this.activeAgents.size}/${this.config.maxConcurrent}`)

    return new Promise<boolean>((resolve) => {
      // Build the wrapped resolve before pushing so _drainQueue always calls
      // the correct function, even if multiple acquireSlot() calls interleave.
      const wrappedResolve = (slot: boolean) => {
        if (slot) this._register(subRunId, role, dismiss)
        resolve(slot)
      }
      this.queue.push({ resolve: wrappedResolve, role, task })
    })
  }

  /**
   * Release the concurrency slot held by a sub-agent.  Call this when the
   * sub-agent completes, fails, or is dismissed.
   *
   * @param subRunId  The ID of the sub-agent releasing its slot
   */
  releaseSlot(subRunId: string): void {
    this.activeAgents.delete(subRunId)
    console.log(`[resource-guard] slot released by ${subRunId} — active: ${this.activeAgents.size}`)
    this._drainQueue()
  }

  /**
   * Returns the number of currently active sub-agents.
   */
  activeCount(): number {
    return this.activeAgents.size
  }

  /**
   * Returns the number of queued spawn requests waiting for a slot.
   */
  queueLength(): number {
    return this.queue.length
  }

  /**
   * Returns a snapshot of all active agents (id, role, elapsed ms).
   */
  snapshot(): Array<{ subRunId: string; role: string; elapsedMs: number }> {
    const now = Date.now()
    return [...this.activeAgents.values()].map((a) => ({
      subRunId: a.subRunId,
      role: a.role,
      elapsedMs: now - a.spawnedAt,
    }))
  }

  /**
   * Forcibly dismisses ALL active agents and clears the queue.
   * Used on app close or task cancellation.
   *
   * @returns Promise that resolves when all dismiss callbacks complete
   */
  async dismissAll(): Promise<void> {
    // Drain the queue first — reject all pending requests
    for (const req of this.queue) {
      req.resolve(false)
    }
    this.queue = []

    // Dismiss all active agents concurrently
    const dismissals = [...this.activeAgents.values()].map(async (agent) => {
      try {
        await agent.dismiss(agent.subRunId)
      } catch (err) {
        console.warn(`[resource-guard] dismissAll error for ${agent.subRunId}:`, err)
      }
    })
    await Promise.allSettled(dismissals)
    this.activeAgents.clear()
    console.log('[resource-guard] all agents dismissed')
  }

  /**
   * Update the configuration at runtime (e.g. from settings).
   */
  updateConfig(updates: Partial<ResourceGuardConfig>): void {
    this.config = { ...this.config, ...updates }
  }

  // ── Private helpers ───────────────────────────────────────────────────

  private _register(subRunId: string, role: string, dismiss: DismissCallback): void {
    this.activeAgents.set(subRunId, { subRunId, role, spawnedAt: Date.now(), dismiss })
  }

  private _drainQueue(): void {
    while (this.queue.length > 0 && this.activeAgents.size < this.config.maxConcurrent) {
      const next = this.queue.shift()!
      next.resolve(true)
    }
  }

  private _startLifetimeMonitor(): void {
    this.lifetimeInterval = setInterval(() => {
      const now = Date.now()
      for (const agent of this.activeAgents.values()) {
        const elapsed = now - agent.spawnedAt
        if (elapsed > this.config.maxLifetimeMs) {
          agentBus.emitTyped('resource:warning', {
            type: 'lifetime',
            value: elapsed,
            threshold: this.config.maxLifetimeMs,
            message: `Sub-agent "${agent.subRunId}" (${agent.role}) exceeded max lifetime (${Math.round(elapsed / 1000)}s). Auto-dismissing.`,
          })
          console.warn(`[resource-guard] auto-dismissing timed-out agent: ${agent.subRunId}`)
          agent.dismiss(agent.subRunId).catch(console.warn)
          this.releaseSlot(agent.subRunId)
        }
      }
    }, this.config.lifetimeCheckIntervalMs)

    if (this.lifetimeInterval.unref) this.lifetimeInterval.unref()
  }

  private _startMemoryMonitor(): void {
    this.memoryInterval = setInterval(() => {
      const used = process.memoryUsage().heapUsed
      if (used > this.config.memoryThresholdBytes) {
        agentBus.emitTyped('resource:warning', {
          type: 'memory',
          value: used,
          threshold: this.config.memoryThresholdBytes,
          message: `Process heap usage ${Math.round(used / 1024 / 1024)} MB exceeds threshold ${Math.round(this.config.memoryThresholdBytes / 1024 / 1024)} MB.`,
        })
      }
    }, this.config.memoryCheckIntervalMs)

    if (this.memoryInterval.unref) this.memoryInterval.unref()
  }

  private _installCleanupHandlers(): void {
    if (this.cleanupHandlersInstalled) return
    this.cleanupHandlersInstalled = true

    const cleanup = async () => {
      console.log('[resource-guard] cleanup triggered — dismissing all sub-agents')
      try {
        await this.dismissAll()
      } catch (err) {
        console.error('[resource-guard] cleanup error:', err)
      }
    }

    process.once('SIGTERM', () => { cleanup().catch(console.error) })
    process.once('SIGINT',  () => { cleanup().catch(console.error) })
    process.once('exit',    () => { cleanup().catch(console.error) })
  }
}

/** Singleton resource guard — import from anywhere in the main process. */
export const resourceGuard = new ResourceGuard()

/**
 * Update guard configuration from settings at runtime.
 * @param updates  Partial config overrides
 */
export function configureResourceGuard(updates: Partial<ResourceGuardConfig>): void {
  resourceGuard.updateConfig(updates)
}
