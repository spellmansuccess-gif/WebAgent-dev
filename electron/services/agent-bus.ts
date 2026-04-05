/**
 * agent-bus.ts
 *
 * Singleton typed EventEmitter that acts as the internal pub/sub backbone
 * for all sub-agent and background-search activity in the main process.
 *
 * No IPC, no Playwright, no Anthropic — pure Node.js events.
 * Any service file imports `agentBus` and calls emit/on.
 * IPC forwarding to the renderer is handled by the callers (sub-agent-manager,
 * background-search) via `event.sender.send('agent:step', ...)` using the
 * existing preload channel.
 */

import { EventEmitter } from 'node:events'

// ── Event payload types ────────────────────────────────────────────────────

export interface SubAgentSpawnedEvent {
  parentRunId: string
  subRunId: string
  role: string
  task: string
  agentType: 'text' | 'browser' | 'desktop'
  spawnedAt: string
}

export interface SubAgentStepEvent {
  parentRunId: string
  subRunId: string
  stepType: string
  stepData: unknown
}

export interface SubAgentProgressEvent {
  parentRunId: string
  subRunId: string
  role: string
  progress: number   // 0–100
  currentStep: string
}

export interface SubAgentCompleteEvent {
  parentRunId: string
  subRunId: string
  role: string
  result: string
  tokensIn: number
  tokensOut: number
  latencyMs: number
}

export interface SubAgentErrorEvent {
  parentRunId: string
  subRunId: string
  role: string
  error: string
  recovery: string   // e.g. 'retrying' | 'skipped' | 'escalated_to_main'
}

export interface SubAgentDismissedEvent {
  subRunId: string
}

export interface SearchStartedEvent {
  searchId: string
  query: string
  parentRunId?: string
}

export interface SearchResultEvent {
  searchId: string
  query: string
  summary: string
  sources: string[]
  tokensIn: number
  tokensOut: number
  parentRunId?: string
}

export interface SearchErrorEvent {
  searchId: string
  query: string
  error: string
  parentRunId?: string
}

export interface ResourceWarningEvent {
  type: 'memory' | 'concurrency' | 'lifetime'
  value: number
  threshold: number
  message: string
}

// ── Typed event map ─────────────────────────────────────────────────────────

export interface AgentBusEvents {
  'subagent:spawned':   [SubAgentSpawnedEvent]
  'subagent:step':      [SubAgentStepEvent]
  'subagent:progress':  [SubAgentProgressEvent]
  'subagent:complete':  [SubAgentCompleteEvent]
  'subagent:error':     [SubAgentErrorEvent]
  'subagent:dismissed': [SubAgentDismissedEvent]
  'search:started':     [SearchStartedEvent]
  'search:result':      [SearchResultEvent]
  'search:error':       [SearchErrorEvent]
  'resource:warning':   [ResourceWarningEvent]
}

// ── Singleton bus ───────────────────────────────────────────────────────────

class AgentBus extends EventEmitter {
  constructor() {
    super()
    // High listener limit — many services subscribe simultaneously
    this.setMaxListeners(50)
  }

  /**
   * Type-safe emit helper.
   * @param event  Event name from AgentBusEvents
   * @param payload  Typed payload for that event
   */
  emitTyped<K extends keyof AgentBusEvents>(
    event: K,
    payload: AgentBusEvents[K][0]
  ): boolean {
    return this.emit(event, payload)
  }

  /**
   * Type-safe on helper.
   * @param event  Event name from AgentBusEvents
   * @param listener  Callback receiving the typed payload
   */
  onTyped<K extends keyof AgentBusEvents>(
    event: K,
    listener: (payload: AgentBusEvents[K][0]) => void
  ): this {
    return this.on(event, listener)
  }

  /**
   * Type-safe once helper.
   * @param event  Event name from AgentBusEvents
   * @param listener  Callback receiving the typed payload (fires once)
   */
  onceTyped<K extends keyof AgentBusEvents>(
    event: K,
    listener: (payload: AgentBusEvents[K][0]) => void
  ): this {
    return this.once(event, listener)
  }
}

/** Global singleton — import this anywhere in the main process. */
export const agentBus = new AgentBus()
