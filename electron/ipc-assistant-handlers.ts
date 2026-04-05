import { ipcMain, BrowserWindow } from 'electron'
import { eq, desc, asc } from 'drizzle-orm'
import { randomUUID } from 'crypto'
import { rm } from 'fs/promises'
import { join } from 'path'
import { getDatabase } from './services/database.service'
import { getDrizzleDb } from './db/client'
import { assistantFolders, assistantConversations, assistantMessages } from './db/schema'
import {
  runAssistantChat, cancelAssistantChat, processUploadedFile,
  captureScreenshot, buildAttachmentBlocks, approveTerminalCommand, rejectTerminalCommand,
} from './services/assistant.service'
import { applySearchReplace, BASE_DIR } from './services/codeguard.service'

let registered = false

export function setupAssistantIPC(): void {
  if (registered) return
  registered = true
  // Await migration so tables exist before any handler runs
  const migrationReady = runAssistantMigration()

  async function orm() { await migrationReady; const db = await getDatabase(); return getDrizzleDb(db) }
  function broadcast(channel: string, payload: unknown): void {
    BrowserWindow.getAllWindows().forEach(w => { if (!w.webContents.isDestroyed()) w.webContents.send(channel, payload) })
  }

  // Folders
  ipcMain.handle('assistant:getFolders', async () => { try { const db = await orm(); return db.select().from(assistantFolders).orderBy(asc(assistantFolders.sort_order)).all() } catch { return [] } })
  ipcMain.handle('assistant:createFolder', async (_e, name: string, color?: string) => { const db = await orm(); const id = randomUUID(); db.insert(assistantFolders).values({ id, name, color: color ?? '#06b6d4', sort_order: 0, created_at: new Date().toISOString() }).run(); return id })
  ipcMain.handle('assistant:deleteFolder', async (_e, id: string) => { const db = await orm(); db.update(assistantConversations).set({ folder_id: '' }).where(eq(assistantConversations.folder_id, id)).run(); db.delete(assistantFolders).where(eq(assistantFolders.id, id)).run() })

  // Conversations
  ipcMain.handle('assistant:getConversations', async () => { try { const db = await orm(); return db.select().from(assistantConversations).orderBy(desc(assistantConversations.updated_at)).all() } catch { return [] } })
  ipcMain.handle('assistant:createConversation', async (_e, model?: string, folderId?: string) => {
    const db = await orm(); const id = randomUUID(); const now = new Date().toISOString()
    db.insert(assistantConversations).values({ id, folder_id: folderId ?? '', title: 'New chat', model: model ?? 'claude-sonnet-4-6', created_at: now, updated_at: now }).run(); return id
  })
  ipcMain.handle('assistant:deleteConversation', async (_e, id: string) => {
    const db = await orm()
    db.delete(assistantMessages).where(eq(assistantMessages.conversation_id, id)).run()
    db.delete(assistantConversations).where(eq(assistantConversations.id, id)).run()
    try { await rm(join(BASE_DIR, '.ai-chat-files', id), { recursive: true, force: true }) } catch {}
  })

  // Messages
  ipcMain.handle('assistant:getMessages', async (_e, conversationId: string) => {
    try { const db = await orm(); return db.select().from(assistantMessages).where(eq(assistantMessages.conversation_id, conversationId)).orderBy(asc(assistantMessages.created_at)).all() } catch { return [] }
  })

  // Send message
  ipcMain.handle('assistant:sendMessage', async (_e, conversationId: string, message: string, attachmentPaths?: string[]) => {
    const db = await orm(); const now = new Date().toISOString()

    // Process attachments
    const attachments: any[] = []
    if (attachmentPaths?.length) {
      for (const p of attachmentPaths) {
        try { attachments.push(await processUploadedFile(conversationId, p)) } catch {}
      }
    }

    // Persist user message
    db.insert(assistantMessages).values({
      id: randomUUID(), conversation_id: conversationId, role: 'user',
      content: message, attachments: JSON.stringify(attachments), tool_calls: '[]', proposals: '[]', terminal_commands: '[]', created_at: now,
    }).run()

    // Auto-title
    const msgs = db.select().from(assistantMessages).where(eq(assistantMessages.conversation_id, conversationId)).all()
    if (msgs.length <= 1) {
      db.update(assistantConversations).set({ title: message.slice(0, 60), updated_at: now }).where(eq(assistantConversations.id, conversationId)).run()
    }

    // Get model from conversation
    const convRows = db.select().from(assistantConversations).where(eq(assistantConversations.id, conversationId)).all()
    const model = convRows[0]?.model ?? 'claude-sonnet-4-6'

    // Build history
    const history = msgs.map((m: any) => ({ role: m.role as 'user' | 'assistant', content: m.content }))
    const attBlocks = await buildAttachmentBlocks(attachments)

    // Run chat in background
    const assistantMsgId = randomUUID()
    runAssistantChat(broadcast, message, history, model, attBlocks)
      .then(result => {
        db.insert(assistantMessages).values({
          id: assistantMsgId, conversation_id: conversationId, role: 'assistant',
          content: result.content, attachments: '[]', tool_calls: '[]', proposals: '[]', terminal_commands: '[]', created_at: new Date().toISOString(),
        }).run()
        db.update(assistantConversations).set({ updated_at: new Date().toISOString() }).where(eq(assistantConversations.id, conversationId)).run()
      })
      .catch(err => { if (err?.name !== 'AbortError') broadcast('assistant:error', err?.message ?? String(err)) })
  })

  ipcMain.handle('assistant:cancelChat', () => cancelAssistantChat())

  // File operations
  ipcMain.handle('assistant:uploadFile', async (_e, conversationId: string, filePath: string) => processUploadedFile(conversationId, filePath))
  ipcMain.handle('assistant:captureScreenshot', async (_e, conversationId: string) => {
    const result = await captureScreenshot(conversationId)
    return { type: 'image', path: result.path, name: result.name, mimeType: 'image/png' }
  })

  // Terminal approval
  ipcMain.handle('assistant:approveTerminal', (_e, commandId: string) => approveTerminalCommand(commandId))
  ipcMain.handle('assistant:rejectTerminal', (_e, commandId: string) => rejectTerminalCommand(commandId))

  // Code edits
  ipcMain.handle('assistant:applyProposal', async (_e, file: string, old_text: string, new_text: string) => applySearchReplace(file, old_text, new_text))

  console.log('[ipc-assistant] All Assistant IPC channels registered')
}

async function runAssistantMigration(): Promise<void> {
  try {
    const db = await getDatabase()
    db.exec(`
      CREATE TABLE IF NOT EXISTS assistant_folders (id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT DEFAULT '#06b6d4', sort_order INTEGER DEFAULT 0, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS assistant_conversations (id TEXT PRIMARY KEY, folder_id TEXT DEFAULT '', title TEXT NOT NULL DEFAULT 'New chat', model TEXT NOT NULL DEFAULT 'claude-sonnet-4-6', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS assistant_messages (id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL DEFAULT '', attachments TEXT DEFAULT '[]', tool_calls TEXT DEFAULT '[]', proposals TEXT DEFAULT '[]', terminal_commands TEXT DEFAULT '[]', created_at TEXT NOT NULL);
    `)
    console.log('[Assistant] Migration complete — tables ready')
  } catch (err) { console.error('[Assistant] Migration error:', err) }
}
