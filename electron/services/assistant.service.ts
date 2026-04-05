/**
 * assistant.service.ts — Multimodal AI chat with tool use, file analysis, and code editing.
 */

import Anthropic from '@anthropic-ai/sdk'
import { readFile, writeFile, mkdir, copyFile, access, readdir } from 'fs/promises'
import { join, extname, basename } from 'path'
import { execFile } from 'child_process'
import { promisify } from 'util'
import { randomUUID } from 'crypto'
import { getSettings } from './settings.service'
import { applySearchReplace, safeResolve, BASE_DIR } from './codeguard.service'
import { buildSystemPrompt } from './webagent-system-prompt'
import { dbAll } from './database.service'

const execFileAsync = promisify(execFile)
const FILES_DIR = join(BASE_DIR, '.ai-chat-files')

// ── Tool definitions ──────────────────────────────────────────

export const ASSISTANT_TOOLS: Anthropic.Tool[] = [
  {
    name: 'read_file',
    description: 'Read a file from the WebAgent project. Returns file content (max 8KB).',
    input_schema: { type: 'object' as const, properties: { path: { type: 'string', description: 'Relative path from project root' } }, required: ['path'] },
  },
  {
    name: 'list_files',
    description: 'List files in the project matching a directory or pattern.',
    input_schema: { type: 'object' as const, properties: { directory: { type: 'string', description: 'Directory to list (e.g. "electron/services" or "src/components")' } }, required: ['directory'] },
  },
  {
    name: 'search_code',
    description: 'Search for text/regex in project source files. Returns matching lines with file paths.',
    input_schema: { type: 'object' as const, properties: { query: { type: 'string', description: 'Text or pattern to search for' } }, required: ['query'] },
  },
  {
    name: 'get_agent_runs',
    description: 'Get recent agent run history from the database.',
    input_schema: { type: 'object' as const, properties: { limit: { type: 'number', description: 'Max runs to return (default 10)' } } },
  },
  {
    name: 'run_terminal',
    description: 'Execute a terminal command. REQUIRES user approval before execution. Use for npm, git, or other CLI operations.',
    input_schema: { type: 'object' as const, properties: { command: { type: 'string', description: 'Shell command to execute' } }, required: ['command'] },
  },
]

// ── Tool execution ────────────────────────────────────────────

const pendingTerminalApprovals = new Map<string, { resolve: (approved: boolean) => void }>()

export function approveTerminalCommand(commandId: string): void {
  pendingTerminalApprovals.get(commandId)?.resolve(true)
  pendingTerminalApprovals.delete(commandId)
}

export function rejectTerminalCommand(commandId: string): void {
  pendingTerminalApprovals.get(commandId)?.resolve(false)
  pendingTerminalApprovals.delete(commandId)
}

async function executeTool(
  toolName: string,
  toolInput: Record<string, unknown>,
  broadcast: (channel: string, payload: unknown) => void,
): Promise<string> {
  try {
    switch (toolName) {
      case 'read_file': {
        const filePath = safeResolve(String(toolInput.path))
        const content = await readFile(filePath, 'utf-8')
        return content.slice(0, 8000)
      }
      case 'list_files': {
        const dir = safeResolve(String(toolInput.directory))
        const items = await readdir(dir, { withFileTypes: true })
        return items
          .filter(i => !i.name.startsWith('.') && i.name !== 'node_modules')
          .map(i => `${i.isDirectory() ? '[dir] ' : ''}${i.name}`)
          .join('\n')
      }
      case 'search_code': {
        const query = String(toolInput.query)
        try {
          const { stdout } = await execFileAsync('grep', ['-rn', '--include=*.ts', '--include=*.tsx', '--include=*.js', query, '.'], { cwd: BASE_DIR, timeout: 10000 })
          return stdout.slice(0, 5000)
        } catch { return 'No matches found.' }
      }
      case 'get_agent_runs': {
        const limit = Number(toolInput.limit ?? 10)
        const runs = dbAll(
          'SELECT id, agent_id, input, output, status, error, created_at FROM agent_runs ORDER BY created_at DESC LIMIT ?',
          [limit]
        )
        return JSON.stringify(runs, null, 2).slice(0, 5000)
      }
      case 'run_terminal': {
        const command = String(toolInput.command)
        const cmdId = `cmd_${Date.now()}`
        broadcast('assistant:terminal', { id: cmdId, command, status: 'pending', output: '' })

        const approved = await new Promise<boolean>((resolve) => {
          pendingTerminalApprovals.set(cmdId, { resolve })
          setTimeout(() => {
            if (pendingTerminalApprovals.has(cmdId)) {
              pendingTerminalApprovals.delete(cmdId)
              resolve(false)
            }
          }, 120_000)
        })

        if (!approved) return 'Command rejected by user.'

        try {
          const { stdout, stderr } = await execFileAsync('bash', ['-c', command], { cwd: BASE_DIR, timeout: 30_000 })
          const output = (stdout + (stderr ? '\nSTDERR: ' + stderr : '')).slice(0, 5000)
          broadcast('assistant:terminal', { id: cmdId, command, status: 'completed', output })
          return output || 'Command completed (no output).'
        } catch (err: any) {
          const output = `Error: ${err.message}`
          broadcast('assistant:terminal', { id: cmdId, command, status: 'error', output })
          return output
        }
      }
      default:
        return `Unknown tool: ${toolName}`
    }
  } catch (err: any) {
    return `Tool error: ${err.message}`
  }
}

// ── File processing ───────────────────────────────────────────

export async function processUploadedFile(
  conversationId: string,
  sourcePath: string,
): Promise<{ type: string; path: string; name: string; mimeType: string; extractedText?: string }> {
  const convDir = join(FILES_DIR, conversationId)
  await mkdir(convDir, { recursive: true })

  const name = basename(sourcePath)
  const ext = extname(name).toLowerCase()
  const destPath = join(convDir, `${Date.now()}_${name}`)
  await copyFile(sourcePath, destPath)

  const mimeMap: Record<string, string> = {
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
    '.gif': 'image/gif', '.webp': 'image/webp',
    '.pdf': 'application/pdf',
    '.mp4': 'video/mp4', '.webm': 'video/webm',
    '.ts': 'text/typescript', '.tsx': 'text/typescript', '.js': 'text/javascript',
    '.py': 'text/python', '.json': 'application/json', '.css': 'text/css',
    '.html': 'text/html', '.md': 'text/markdown',
  }

  const mimeType = mimeMap[ext] ?? 'application/octet-stream'
  let type: 'image' | 'pdf' | 'code' | 'video' = 'code'
  if (['.png', '.jpg', '.jpeg', '.gif', '.webp'].includes(ext)) type = 'image'
  else if (ext === '.pdf') type = 'pdf'
  else if (['.mp4', '.webm'].includes(ext)) type = 'video'

  let extractedText: string | undefined
  if (type === 'pdf') {
    try {
      const pdfParse = require('pdf-parse')
      const buf = await readFile(destPath)
      const data = await pdfParse(buf)
      extractedText = data.text?.slice(0, 10000)
    } catch { extractedText = '(PDF text extraction failed)' }
  } else if (type === 'code') {
    extractedText = (await readFile(destPath, 'utf-8')).slice(0, 10000)
  }

  return { type, path: destPath, name, mimeType, extractedText }
}

export async function captureScreenshot(conversationId: string): Promise<{ path: string; name: string }> {
  const convDir = join(FILES_DIR, conversationId)
  await mkdir(convDir, { recursive: true })
  const name = `screenshot_${Date.now()}.png`
  const dest = join(convDir, name)
  await execFileAsync('screencapture', ['-i', dest], { timeout: 30_000 })
  await access(dest)
  return { path: dest, name }
}

// ── Build content blocks from attachments ─────────────────────

async function buildAttachmentBlocks(attachments: Array<{ type: string; path: string; mimeType: string; extractedText?: string }>): Promise<any[]> {
  const blocks: any[] = []
  for (const att of attachments) {
    if (att.type === 'image') {
      const buf = await readFile(att.path)
      blocks.push({
        type: 'image',
        source: { type: 'base64', media_type: att.mimeType, data: buf.toString('base64') },
      })
    } else if (att.type === 'pdf' && att.extractedText) {
      blocks.push({ type: 'text', text: `[PDF content]:\n${att.extractedText}` })
    } else if (att.type === 'code' && att.extractedText) {
      blocks.push({ type: 'text', text: `[File: ${basename(att.path)}]:\n\`\`\`\n${att.extractedText}\n\`\`\`` })
    } else if (att.type === 'video') {
      // Extract frames via ffmpeg if available
      try {
        const framesDir = join(FILES_DIR, 'frames_' + Date.now())
        await mkdir(framesDir, { recursive: true })
        await execFileAsync('ffmpeg', ['-i', att.path, '-vf', 'fps=1/10', '-frames:v', '5', join(framesDir, 'frame_%02d.jpg')], { timeout: 30_000 })
        const frames = await readdir(framesDir)
        for (const frame of frames.sort().slice(0, 5)) {
          const buf = await readFile(join(framesDir, frame))
          blocks.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: buf.toString('base64') } })
        }
      } catch {
        blocks.push({ type: 'text', text: '[Video uploaded but ffmpeg not available for frame extraction. Install with: brew install ffmpeg]' })
      }
    }
  }
  return blocks
}

// ── Core chat with streaming + tool use ───────────────────────

let chatController: AbortController | null = null

export function cancelAssistantChat(): void {
  chatController?.abort()
  chatController = null
}

const ASSISTANT_SYSTEM = buildSystemPrompt(`You are Sparkles (Assistant), WebAgent's versatile AI copilot.

You have tools to read project files, search code, view agent run history, and execute terminal commands (with user approval). Use them proactively to answer questions accurately.

When proposing code changes, wrap them in <proposal> tags:
<proposal>{"affected_file": "relative/path", "old_text": "exact text to find", "new_text": "replacement text", "description": "what this changes"}</proposal>

Rules for proposals:
- old_text must be CHARACTER-FOR-CHARACTER exact from the file. Include 3-5 lines of context.
- If you haven't read the file yet, use read_file first before proposing changes.

For terminal commands, use the run_terminal tool. The user will see an approval prompt before execution.

You can analyze images, PDFs, code files, and video frames that the user uploads. Describe what you see and answer questions about them.`)

export async function runAssistantChat(
  broadcast: (channel: string, payload: unknown) => void,
  message: string,
  history: Anthropic.MessageParam[],
  model: string,
  attachmentBlocks: any[],
): Promise<{ content: string; tokensIn: number; tokensOut: number }> {
  const { anthropicApiKey } = getSettings()
  if (!anthropicApiKey) throw new Error('API key not configured')

  chatController = new AbortController()

  // Build user content with attachments
  const userContent: any[] = [...attachmentBlocks, { type: 'text', text: message }]

  const messages: Anthropic.MessageParam[] = [
    ...history.slice(-20),
    { role: 'user', content: userContent },
  ]

  const client = new Anthropic({ apiKey: anthropicApiKey, timeout: 120_000 })
  let fullText = ''
  let totalIn = 0
  let totalOut = 0
  let emittedProposals = 0
  const proposalRe = /<proposal>([\s\S]*?)<\/proposal>/g

  // Multi-turn tool use loop
  let currentMessages = messages
  const maxTurns = 10

  for (let turn = 0; turn < maxTurns; turn++) {
    const stream = client.messages.stream(
      { model, max_tokens: 4096, system: ASSISTANT_SYSTEM, tools: ASSISTANT_TOOLS, messages: currentMessages },
      { signal: chatController.signal }
    )

    let turnText = ''
    stream.on('text', (text: string) => {
      turnText += text
      fullText += text
      broadcast('assistant:chunk', text)

      // Check for completed proposals
      proposalRe.lastIndex = 0
      let match: RegExpExecArray | null
      let count = 0
      while ((match = proposalRe.exec(fullText)) !== null) {
        count++
        if (count > emittedProposals) {
          try {
            const p = JSON.parse(match[1])
            broadcast('assistant:proposal', { id: `prop_${Date.now()}_${count}`, affected_file: p.affected_file, old_text: p.old_text, new_text: p.new_text ?? '', description: p.description ?? '', status: 'pending' })
          } catch {}
          emittedProposals = count
        }
      }
    })

    const response = await stream.finalMessage()
    totalIn += response.usage?.input_tokens ?? 0
    totalOut += response.usage?.output_tokens ?? 0

    // Check if we need to handle tool calls
    const toolUses = response.content.filter(b => b.type === 'tool_use') as Anthropic.ToolUseBlock[]

    if (toolUses.length === 0 || response.stop_reason === 'end_turn') {
      break // Done
    }

    // Execute tools and continue
    const toolResults: Anthropic.ToolResultBlockParam[] = []
    for (const tu of toolUses) {
      broadcast('assistant:toolCall', { id: tu.id, name: tu.name, input: tu.input, output: '', status: 'running' })
      const result = await executeTool(tu.name, tu.input as Record<string, unknown>, broadcast)
      broadcast('assistant:toolCall', { id: tu.id, name: tu.name, input: tu.input, output: result.slice(0, 500), status: 'completed' })
      toolResults.push({ type: 'tool_result', tool_use_id: tu.id, content: result })
    }

    // Continue conversation with tool results
    currentMessages = [
      ...currentMessages,
      { role: 'assistant' as const, content: response.content },
      { role: 'user' as const, content: toolResults as any },
    ]
  }

  broadcast('assistant:complete', { in: totalIn, out: totalOut })
  chatController = null

  const cleanText = fullText.replace(/<proposal>[\s\S]*?<\/proposal>/g, '').trim()
  return { content: cleanText, tokensIn: totalIn, tokensOut: totalOut }
}

export { buildAttachmentBlocks }
