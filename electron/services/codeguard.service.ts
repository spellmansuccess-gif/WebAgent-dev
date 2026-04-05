/**
 * codeguard.service.ts
 *
 * Core analysis engine for the CodeGuard agent.
 * Analyses agent run logs, generates code-improvement findings, and safely
 * applies search-and-replace patches against the project source tree.
 *
 * Safety invariants:
 *   - All file paths are resolved under BASE_DIR (~/Desktop/web-agent/)
 *   - No file deletions — only patches / backups
 *   - Backups are timestamped in .codeguard-backups/ (not littered in source)
 *   - old_text must match exactly once before replacement is applied
 *   - Post-apply: tsc --noEmit validates the patched file; auto-reverts on failure
 *   - 30-second minimum interval between successive scan triggers
 */

import Anthropic from '@anthropic-ai/sdk'
import { readFile, writeFile, access, readdir, mkdir } from 'fs/promises'
import { buildSystemPrompt, buildCompactPrompt } from './webagent-system-prompt'
import { join, resolve, normalize } from 'path'
import { homedir } from 'os'
import { execFile } from 'child_process'
import { promisify } from 'util'
import { getSettings } from './settings.service'
import { setSharedMemory } from './collaboration.service'
import type { IpcMainInvokeEvent } from 'electron'

const execFileAsync = promisify(execFile)

// ── Constants ──────────────────────────────────────────────────
export const BASE_DIR = join(homedir(), 'Desktop', 'web-agent')
const SCAN_RATE_LIMIT_MS = 30_000
let lastScanAt = 0

// ── Path safety ────────────────────────────────────────────────
export function safeResolve(relativePath: string): string {
  const full = resolve(join(BASE_DIR, normalize(relativePath).replace(/^(\.\.\/)+/, '')))
  if (!full.startsWith(BASE_DIR)) {
    throw new Error(`Path escape detected: ${relativePath}`)
  }
  return full
}

// ── Rate-limit guard ───────────────────────────────────────────
export function checkScanRateLimit(): void {
  const now = Date.now()
  if (now - lastScanAt < SCAN_RATE_LIMIT_MS) {
    const wait = Math.ceil((SCAN_RATE_LIMIT_MS - (now - lastScanAt)) / 1000)
    throw new Error(`Scan rate limit: please wait ${wait}s before running another scan.`)
  }
}

export function markScanStarted(): void {
  lastScanAt = Date.now()
}

export function resetScanRateLimit(): void {
  lastScanAt = 0
}

// ── Source file reader ─────────────────────────────────────────
export async function getRelevantSourceCode(relativePaths: string[]): Promise<string> {
  const parts: string[] = []
  for (const rel of relativePaths.slice(0, 10)) {
    try {
      const full = safeResolve(rel)
      await access(full)
      const content = await readFile(full, 'utf-8')
      parts.push(`\n\`\`\`\n// FILE: ${rel}\n${content.slice(0, 8000)}\n\`\`\``)
    } catch {
      // skip unreadable files
    }
  }
  return parts.join('\n')
}

// ── Register in shared memory ──────────────────────────────────
export function registerInSharedMemory(): void {
  setSharedMemory('codeguard:agent', 'active')
  setSharedMemory('codeguard:version', '2.0.0')
  setSharedMemory('codeguard:base_dir', BASE_DIR)
}

// ── Project file tree scanner ──────────────────────────────────
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'out', 'out-test', '.claude', '.vite', 'build', '.codeguard-backups'])
const CODE_EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.json', '.css', '.html'])

async function getProjectFileTree(dir: string, prefix = ''): Promise<string[]> {
  const entries: string[] = []
  try {
    const items = await readdir(dir, { withFileTypes: true })
    for (const item of items) {
      if (SKIP_DIRS.has(item.name) || item.name.startsWith('.')) continue
      const relPath = prefix ? `${prefix}/${item.name}` : item.name
      if (item.isDirectory()) {
        entries.push(...await getProjectFileTree(join(dir, item.name), relPath))
      } else {
        const ext = item.name.includes('.') ? '.' + item.name.split('.').pop() : ''
        if (CODE_EXTS.has(ext)) entries.push(relPath)
      }
    }
  } catch { /* skip unreadable dirs */ }
  return entries
}

// ── CodeGuard system prompt (v2: search-and-replace) ───────────
const CODEGUARD_SYSTEM_PROMPT = buildSystemPrompt(`You are CodeGuard, WebAgent's code review and quality assurance agent.

Your PRIMARY focus is finding bugs in WebAgent's agent code and workflows by analysing real run logs. You are an expert in:
- AI agent loop design: tool_use/tool_result message pairing, context window management, abort/retry handling
- Anthropic Claude API contracts: alternating user/assistant roles, streaming, structured tool calls
- Browser automation: Playwright selectors, CDP connections, iframe handling, page lifecycle
- Multi-agent coordination: shared memory, subtask delegation, abort signal propagation
- Workflow reliability: error recovery, state cleanup, resource leaks (intervals, controllers, connections)

You will be given:
1. The project's file tree — ONLY reference files that exist in this list
2. The content of key source files for context
3. Recent agent run logs showing REAL failures, errors, and aborts

Your job: identify the ROOT CAUSE of failures in the run logs, trace them to specific code, and propose fixes.

ANALYSIS PRIORITIES (in order):
1. CRASHES & 400 ERRORS: tool_use/tool_result mismatches, malformed API requests, missing imports, syntax errors
2. AGENT LOOP BUGS: abort signal not propagated, stale singleton state between runs, race conditions in concurrent tasks
3. WORKFLOW FAILURES: steps that consistently fail, selectors that can't find elements, editor interactions that produce garbled output
4. RESOURCE LEAKS: intervals not cleared, browser contexts not closed, AbortControllers not reset
5. ERROR HANDLING GAPS: errors swallowed silently, catch blocks that don't report to UI, missing fallback paths

AI AGENT WORKFLOW BEST PRACTICES to check against:
- Every tool_use block MUST be immediately followed by a tool_result (no exceptions)
- Messages array must alternate user/assistant roles strictly
- AbortSignal must propagate from parent to child tasks (subtasks, browser delegations)
- Module-level singletons (activeController, activeBrowser) must be fully reset between runs
- History pruning must never split a tool_use/tool_result pair
- Streaming responses must handle partial JSON, mid-stream abort, and connection drops
- Error messages must surface to the UI — never silently swallowed

You output a JSON array of findings. Each finding must conform exactly to this shape:

{
  "title": "Short imperative title (max 80 chars)",
  "severity": "critical" | "warning" | "suggestion" | "optimization",
  "category": "bug" | "performance" | "reliability" | "ux" | "security",
  "description": "2-4 sentence explanation of the problem and why it matters.",
  "affected_file": "relative/path/to/file.ts",
  "old_text": "exact text to find and replace in the file",
  "new_text": "exact replacement text",
  "evidence": "Relevant excerpt from the run log that motivated this finding."
}

Rules:
- Output ONLY valid JSON (an array). No markdown fences, no prose.
- affected_file MUST be a path from the project file tree provided. NEVER invent file paths. ONE file per finding.
- old_text must be copied CHARACTER-FOR-CHARACTER from the source file content provided above. It must appear EXACTLY ONCE in the file. Include 3-5 lines of surrounding context so the match is unique. Do NOT paraphrase or approximate.
- new_text is the exact replacement. For pure additions, include the surrounding context lines in both old_text and new_text, with the new lines inserted in new_text.
- If you cannot produce a precise old_text/new_text pair (e.g. you lack the full file content), leave BOTH as empty strings — do not guess.
- Never suggest deleting files.
- Limit to 8 findings per scan.
- FOCUS ON REAL BUGS from the run logs. Skip style nits, naming conventions, or theoretical issues not evidenced in the logs.
- Prioritise findings that explain WHY specific runs failed — trace errors back to code.`)

// ── Core analyser ──────────────────────────────────────────────
export interface RawFinding {
  title: string
  severity: string
  category: string
  description: string
  affected_file: string
  old_text: string
  new_text: string
  evidence: string
}

export async function analyzeRuns(
  runLogs: Array<{ id: string; input: string; output: string; error: string }>,
  onProgress?: (msg: string, progress: number) => void
): Promise<RawFinding[]> {
  const { anthropicApiKey } = getSettings()
  if (!anthropicApiKey) throw new Error('Anthropic API key not configured')

  onProgress?.('Scanning project file tree…', 5)

  const fileTree = await getProjectFileTree(BASE_DIR)
  const fileTreeStr = fileTree.join('\n')

  onProgress?.('Reading key source files…', 10)

  // Key files: agent core, workflows, collaboration, IPC — the areas where bugs cause run failures
  const keyFiles = [
    'electron/services/browser.service.ts',
    'electron/services/desktop.service.ts',
    'electron/services/collaboration.service.ts',
    'electron/services/agent.service.ts',
    'electron/services/workflow.service.ts',
    'electron/ipc-handlers.ts',
    'electron/main.ts',
    'electron/services/editor.service.ts',
    'src/components/pages/WebAutomationAgent.tsx',
    'src/components/pages/DesktopAgentPage.tsx',
  ]
  const sourceContext = await getRelevantSourceCode(keyFiles)

  onProgress?.('Preparing run logs…', 15)

  const logSummary = runLogs
    .slice(0, 20)
    .map((r, i) => {
      const out = r.output.slice(0, 1200)
      const err = r.error ? `\nERROR: ${r.error.slice(0, 500)}` : ''
      return `--- Run ${i + 1} (id=${r.id}) ---\nINPUT: ${r.input.slice(0, 400)}\nOUTPUT: ${out}${err}`
    })
    .join('\n\n')

  onProgress?.('Calling Claude for analysis…', 30)

  const client = new Anthropic({ apiKey: anthropicApiKey, timeout: 120_000 })
  const response = await client.messages.create({
    model: 'claude-sonnet-4-6',
    max_tokens: 4096,
    system: CODEGUARD_SYSTEM_PROMPT,
    messages: [
      {
        role: 'user',
        content: [
          '## Project File Tree (ONLY use these paths in affected_file)\n```\n' + fileTreeStr + '\n```',
          '## Key Source Files\n' + sourceContext,
          '## Recent Agent Run Logs\n' + logSummary,
          '\nAnalyse the run logs above. Use the file tree and source code to produce a JSON array of findings with old_text/new_text pairs against the REAL file content.',
        ].join('\n\n'),
      },
    ],
  })

  onProgress?.('Parsing findings…', 80)

  const text = response.content.find((b) => b.type === 'text')?.text ?? '[]'
  let findings: RawFinding[] = []
  try {
    const parsed = JSON.parse(text)
    if (Array.isArray(parsed)) findings = parsed
  } catch {
    const match = text.match(/\[[\s\S]*\]/)
    if (match) {
      try { findings = JSON.parse(match[0]) } catch { /* skip */ }
    }
  }

  // Filter: only keep findings with valid titles and real file paths
  const fileSet = new Set(fileTree)
  findings = findings.filter((f) => {
    if (typeof f.title !== 'string' || typeof f.severity !== 'string') return false
    if (typeof f.affected_file === 'string' && f.affected_file) {
      if (!fileSet.has(f.affected_file)) return false
    } else {
      return false
    }
    return true
  })

  onProgress?.(`Validated ${findings.length} findings against project tree`, 90)
  return findings
}

// ══════════════════════════════════════════════════════════════════
// SEARCH-AND-REPLACE PATCH SYSTEM (v2)
// ══════════════════════════════════════════════════════════════════

// ── Backup system ─────────────────────────────────────────────
const BACKUP_DIR = join(BASE_DIR, '.codeguard-backups')

async function createBackup(relativePath: string, content: string): Promise<string> {
  await mkdir(BACKUP_DIR, { recursive: true })
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
  const safeName = relativePath.replace(/\//g, '__')
  const backupPath = join(BACKUP_DIR, `${safeName}.${timestamp}.bak`)
  await writeFile(backupPath, content, 'utf-8')
  return backupPath
}

export async function revertFromBackup(relativePath: string): Promise<void> {
  const safeName = relativePath.replace(/\//g, '__')
  const fullPath = safeResolve(relativePath)

  // Try new backup system first
  try {
    const files = await readdir(BACKUP_DIR)
    const matching = files
      .filter(f => f.startsWith(safeName + '.') && f.endsWith('.bak'))
      .sort()
      .reverse() // newest first
    if (matching.length > 0) {
      const content = await readFile(join(BACKUP_DIR, matching[0]), 'utf-8')
      await writeFile(fullPath, content, 'utf-8')
      return
    }
  } catch { /* no backup dir */ }

  // Fallback: legacy .codeguard.bak
  const legacyPath = `${fullPath}.codeguard.bak`
  try {
    await access(legacyPath)
    const content = await readFile(legacyPath, 'utf-8')
    await writeFile(fullPath, content, 'utf-8')
  } catch {
    throw new Error(`No backup found for ${relativePath}`)
  }
}

// ── Post-apply validation ─────────────────────────────────────
async function validatePatched(relativePath: string): Promise<string | null> {
  const ext = relativePath.split('.').pop() ?? ''
  if (!['ts', 'tsx'].includes(ext)) return null // only validate TypeScript

  try {
    const fullPath = safeResolve(relativePath)
    await execFileAsync('npx', ['tsc', '--noEmit', '--pretty', fullPath], {
      cwd: BASE_DIR,
      timeout: 30_000,
    })
    return null // no error — file compiles
  } catch (err: any) {
    const stderr = err.stderr ?? err.message ?? 'Unknown TypeScript error'
    return stderr.split('\n')[0].slice(0, 300)
  }
}

// ── Core: safe search-and-replace ─────────────────────────────
function countOccurrences(haystack: string, needle: string): number {
  let count = 0
  let pos = 0
  while ((pos = haystack.indexOf(needle, pos)) !== -1) {
    count++
    pos += needle.length
  }
  return count
}

function tryNormalizedMatch(original: string, oldText: string): string | null {
  // Normalize whitespace: collapse runs of spaces/tabs to single space
  const normalize = (s: string) => s.replace(/[^\S\n]+/g, ' ')
  const normOrig = normalize(original)
  const normOld = normalize(oldText)

  const idx = normOrig.indexOf(normOld)
  if (idx === -1) return null
  // Check uniqueness in normalized form
  if (normOrig.indexOf(normOld, idx + normOld.length) !== -1) return null

  // Map back to original positions: find the un-normalized substring
  // Walk the original string character by character, tracking normalized position
  let normPos = 0
  let origStart = -1
  let origEnd = -1
  for (let i = 0; i < original.length && origEnd === -1; i++) {
    if (normPos === idx && origStart === -1) origStart = i
    if (normPos === idx + normOld.length) origEnd = i

    // Advance normPos by the normalized equivalent of this character
    const ch = original[i]
    if (ch === '\n') {
      normPos++
    } else if (/[^\S\n]/.test(ch)) {
      // Consume all consecutive non-newline whitespace as one normalized space
      while (i + 1 < original.length && /[^\S\n]/.test(original[i + 1])) i++
      normPos++
    } else {
      normPos++
    }
  }
  if (origEnd === -1) origEnd = original.length

  if (origStart === -1) return null
  return original.slice(origStart, origEnd)
}

export async function applySearchReplace(
  relativePath: string,
  oldText: string,
  newText: string,
  dryRun = false
): Promise<{ success: boolean; preview?: string; error?: string }> {
  if (!oldText.trim()) {
    return { success: false, error: 'old_text is empty — nothing to match' }
  }

  const fullPath = safeResolve(relativePath)
  let original: string
  try {
    await access(fullPath)
    original = await readFile(fullPath, 'utf-8')
  } catch {
    return { success: false, error: `File not found: ${relativePath}` }
  }

  // Count exact occurrences
  const occurrences = countOccurrences(original, oldText)

  if (occurrences === 0) {
    // Try whitespace-normalized fallback
    const realMatch = tryNormalizedMatch(original, oldText)
    if (realMatch) {
      // Retry with the real text from the file
      return applySearchReplace(relativePath, realMatch, newText, dryRun)
    }
    return { success: false, error: 'old_text not found in file. The code may have changed since the scan, or the match text is incorrect.' }
  }

  if (occurrences > 1) {
    return { success: false, error: `old_text found ${occurrences} times in file. It must be unique — include more surrounding context.` }
  }

  // Exactly 1 match — safe to replace
  const patched = original.replace(oldText, newText)

  if (dryRun) {
    return { success: true, preview: patched }
  }

  // Create backup before writing
  await createBackup(relativePath, original)

  // Write patched file
  await writeFile(fullPath, patched, 'utf-8')

  // Post-apply validation (TypeScript files only)
  const validationError = await validatePatched(relativePath)
  if (validationError) {
    // Auto-revert
    await writeFile(fullPath, original, 'utf-8')
    return { success: false, error: `Patch reverted — TypeScript compilation failed: ${validationError}` }
  }

  return { success: true }
}

// ══════════════════════════════════════════════════════════════════
// LEGACY (kept for backward compat with old reviews, never called for new ones)
// ══════════════════════════════════════════════════════════════════

export async function revertDiff(relativePath: string): Promise<void> {
  return revertFromBackup(relativePath)
}

// ── Stub: handle a shared task delegated from another agent ────
export async function handleSharedTask(
  _event: IpcMainInvokeEvent,
  task: string
): Promise<string> {
  setSharedMemory('codeguard:last_task', task)
  return `CodeGuard received task: ${task}. Analysis queued.`
}

// ══════════════════════════════════════════════════════════════════
// CODEGUARD CHAT — Conversational code editing
// ══════════════════════════════════════════════════════════════════

let chatController: AbortController | null = null

export function cancelCodeGuardChat(): void {
  chatController?.abort()
  chatController = null
}

const CODEGUARD_CHAT_SYSTEM = buildSystemPrompt(`You are CodeGuard Chat, WebAgent's conversational code editing agent.

The user will ask you to make changes to the WebAgent source code in plain English. You can:
- Explain code, answer questions about the codebase
- Propose precise code changes that the user can apply with one click

When you want to propose a code change, wrap it in a <proposal> tag with this exact JSON structure:
<proposal>{"affected_file": "relative/path/to/file.ts", "old_text": "exact text to find", "new_text": "exact replacement text", "description": "What this change does"}</proposal>

CRITICAL RULES for proposals:
- affected_file MUST be a real path from the project file tree
- old_text must be copied CHARACTER-FOR-CHARACTER from the source file provided. It must appear EXACTLY ONCE in the file.
- Include 3-5 lines of surrounding context in old_text so the match is unique
- new_text is the exact replacement
- For pure additions, include surrounding context in both old_text and new_text
- If you cannot produce a precise old_text (e.g. you lack the file content), explain what you'd change and ask the user to share the relevant code
- You may include MULTIPLE <proposal> blocks in one response for multi-file changes
- NEVER guess at file contents. Only propose changes for files whose content you can see above.

Between proposals, explain your reasoning in plain text so the user understands what each change does and why.`)

export async function runCodeGuardChat(
  broadcast: (channel: string, payload: unknown) => void,
  message: string,
  history: Array<{ role: string; content: string }>
): Promise<{ content: string; tokensIn: number; tokensOut: number }> {
  const { anthropicApiKey } = getSettings()
  if (!anthropicApiKey) throw new Error('Anthropic API key not configured')

  chatController = new AbortController()

  // Build context: file tree + files mentioned in the conversation
  const fileTree = await getProjectFileTree(BASE_DIR)
  const fileTreeStr = fileTree.join('\n')

  // Extract file paths mentioned in the user's message or recent history
  const allText = message + ' ' + history.map(m => m.content).join(' ')
  const mentionedFiles = fileTree.filter(f => allText.includes(f))

  // Also include key files if nothing specific was mentioned
  const filesToRead = mentionedFiles.length > 0
    ? mentionedFiles.slice(0, 6)
    : ['electron/main.ts', 'electron/ipc-handlers.ts', 'electron/services/browser.service.ts']
  const sourceContext = await getRelevantSourceCode(filesToRead)

  // Build the context-enriched user message
  const enrichedMessage = [
    '## Project File Tree\n```\n' + fileTreeStr + '\n```',
    sourceContext ? '## Source Files\n' + sourceContext : '',
    '## User Request\n' + message,
  ].filter(Boolean).join('\n\n')

  // Build message array: history + new enriched user message
  const messages: Array<{ role: 'user' | 'assistant'; content: string }> = [
    ...history.slice(-18).map(m => ({
      role: m.role as 'user' | 'assistant',
      content: m.content,
    })),
    { role: 'user', content: enrichedMessage },
  ]

  const client = new Anthropic({ apiKey: anthropicApiKey, timeout: 120_000 })
  const stream = client.messages.stream(
    {
      model: 'claude-sonnet-4-6',
      max_tokens: 4096,
      system: CODEGUARD_CHAT_SYSTEM,
      messages,
    },
    { signal: chatController.signal }
  )

  let fullText = ''
  let emittedProposalCount = 0
  const proposalRegex = /<proposal>([\s\S]*?)<\/proposal>/g

  stream.on('text', (text: string) => {
    fullText += text
    broadcast('codeguard:chatChunk', text)

    // Check for newly completed proposals
    let match: RegExpExecArray | null
    let count = 0
    proposalRegex.lastIndex = 0
    while ((match = proposalRegex.exec(fullText)) !== null) {
      count++
      if (count > emittedProposalCount) {
        try {
          const proposal = JSON.parse(match[1])
          if (proposal.affected_file && typeof proposal.old_text === 'string') {
            broadcast('codeguard:chatProposal', {
              id: `proposal_${Date.now()}_${count}`,
              affected_file: proposal.affected_file,
              old_text: proposal.old_text,
              new_text: proposal.new_text ?? '',
              description: proposal.description ?? '',
              status: 'pending',
            })
          }
        } catch { /* malformed JSON — skip */ }
        emittedProposalCount = count
      }
    }
  })

  const response = await stream.finalMessage()

  const tokensIn = response.usage?.input_tokens ?? 0
  const tokensOut = response.usage?.output_tokens ?? 0

  broadcast('codeguard:chatComplete', { in: tokensIn, out: tokensOut })

  chatController = null

  // Strip <proposal> tags from the display text
  const cleanText = fullText.replace(/<proposal>[\s\S]*?<\/proposal>/g, '').trim()
  return { content: cleanText, tokensIn, tokensOut }
}
