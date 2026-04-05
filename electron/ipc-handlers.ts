import { ipcMain, dialog, shell, app } from 'electron'
import * as fs from 'fs'
import * as path from 'path'
import crypto from 'crypto'
import { eq, desc, asc, sql } from 'drizzle-orm'
import { getDatabase, getSqliteDb } from './services/database.service'
import { getDrizzleDb } from './db/client'
import {
  agentConfigs, agentRuns, teams, teamMembers, contacts,
  courses, projects, todoTasks, siteCredentials, calendarEvents,
  portfolioPhotos, tripItinerary, financeAccounts, financeTransactions,
  scheduledRuns, workflows, workflowSteps, workflowRuns, workflowStepRuns,
} from './db/schema'
import * as workflowService from './services/workflow.service'
import { runAgentStream, cancelCurrentRun, runChatStream, cancelChatStream } from './services/agent.service'
import { getSettings, saveSettings } from './services/settings.service'
import {
  setBrowserBounds, showBrowser, hideBrowser,
  browserNavigate, browserGoBack, browserGoForward,
  runBrowserTask, cancelBrowserTask, resumeBrowserTask, sendUserMessage, pauseBrowserTask,
  clarifyBrowserTask, setBrowserBreakpoints,
} from './services/browser.service'
import { runDesktopTask, cancelDesktopTask, probeScreenPermission, resolveDesktopUserInput } from './services/desktop.service'
import { clearSharedMemory, getSharedMemory } from './services/collaboration.service'
import { getAgentSettings, saveAgentSettings } from './services/agentSettings'

function now(): string {
  return new Date().toISOString()
}

function uuid(): string {
  return crypto.randomUUID()
}

function ipcHandle<T>(
  channel: string,
  handler: (...args: any[]) => T | Promise<T>
): void {
  ipcMain.handle(channel, async (event, ...args) => {
    try {
      return await handler(event, ...args)
    } catch (err) {
      console.error(`[IPC] ${channel} error:`, err instanceof Error ? err.message : String(err))
      throw err
    }
  })
}

export async function setupIPC(): Promise<void> {
  const sqliteDb = await getDatabase()
  const orm = getDrizzleDb(sqliteDb)

  // Clean up runs left in 'running' state from a previous session
  orm.update(agentRuns).set({ status: 'cancelled' }).where(eq(agentRuns.status, 'running')).run()

  // ── Browser View ───────────────────────────────────
  ipcHandle('browser:setBounds', (_, bounds) => setBrowserBounds(bounds))
  ipcHandle('browser:show', () => showBrowser())
  ipcHandle('browser:hide', () => hideBrowser())
  ipcHandle('browser:navigate', (_, url: string) => browserNavigate(url))
  ipcHandle('browser:goBack', () => browserGoBack())
  ipcHandle('browser:goForward', () => browserGoForward())

  ipcHandle('browser:runTask', async (event, agentId: string, agentName: string, systemPrompt: string, task: string, browserType?: string, timeoutMinutes?: number) => {
    const runId = crypto.randomUUID()
    const validBrowserTypes = ['chromium', 'chrome', 'firefox', 'chrome-cdp'] as const
    const safeBrowserType: 'chromium' | 'chrome' | 'firefox' | 'chrome-cdp' =
      validBrowserTypes.includes(browserType as any) ? (browserType as typeof validBrowserTypes[number]) : 'chromium'

    const onSenderDestroyed = () => cancelBrowserTask()
    event.sender.once('destroyed', onSenderDestroyed)

    runBrowserTask(event, agentId, agentName, systemPrompt, task, runId, safeBrowserType, timeoutMinutes ?? null)
      .catch((err) => {
        if (err?.name === 'AbortError' || err?.message === 'Request was aborted.') return
        console.error('[browser:runTask]', err)
        if (!event.sender.isDestroyed()) {
          event.sender.send('agent:taskError', { runId, error: err?.message ?? String(err) })
        }
      })
      .finally(() => {
        event.sender.off('destroyed', onSenderDestroyed)
      })

    return runId
  })

  ipcHandle('browser:cancelTask', () => cancelBrowserTask())
  ipcHandle('browser:resumeTask', () => resumeBrowserTask())
  ipcHandle('browser:pauseTask', () => pauseBrowserTask())
  ipcHandle('browser:sendUserMessage', (_event, msg: string) => sendUserMessage(msg))
  ipcHandle('browser:clarifyTask', async (_event, task: string, systemPrompt: string) =>
    clarifyBrowserTask(task, systemPrompt)
  )

  ipcHandle('desktop:runTask', async (event, agentId: string, agentName: string, systemPrompt: string, task: string) => {
    const runId = uuid()
    const controller = new AbortController()
    const onSenderDestroyed = () => controller.abort()
    event.sender.once('destroyed', onSenderDestroyed)
    runDesktopTask(event, agentId, agentName, systemPrompt, task, runId, undefined, controller.signal).catch((err) => {
      if (err?.name === 'AbortError' || err?.message === 'Task cancelled') return
      console.error('[desktop:runTask]', err)
      event.sender?.send?.('agent:taskError', { runId, error: err?.message ?? String(err) })
    }).finally(() => {
      event.sender.off('destroyed', onSenderDestroyed)
    })
    return runId
  })
  ipcHandle('desktop:cancelTask', () => cancelDesktopTask())
  ipcHandle('desktop:provideInput', (_, input: string) => resolveDesktopUserInput(input))
  ipcHandle('desktop:probePermission', () => probeScreenPermission())
  ipcHandle('desktop:openScreenSettings', () =>
    shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture')
  )

  // ── Agent Configs ──────────────────────────────────
  ipcHandle('agent:getConfigs', () => {
    return orm.select().from(agentConfigs).orderBy(desc(agentConfigs.created_at)).all()
  })

  ipcHandle('agent:createConfig', (_, config: Record<string, unknown>) => {
    const id = uuid()
    const ts = now()
    orm.insert(agentConfigs).values({
      id, name: config.name as string, type: config.type as string,
      capabilities: config.capabilities != null ? String(config.capabilities) : '[]',
      system_prompt: config.system_prompt as string ?? '',
      browser_type: (config.browser_type as string) ?? 'chromium',
      created_at: ts, updated_at: ts,
    }).run()
    return id
  })

  ipcHandle('agent:updateConfig', (_, id: string, updates: Record<string, unknown>) => {
    const patch: Partial<typeof agentConfigs.$inferInsert> = {}
    if (updates.name !== undefined) patch.name = updates.name as string
    if (updates.type !== undefined) patch.type = updates.type as string
    if (updates.capabilities !== undefined) patch.capabilities = updates.capabilities as string
    if (updates.system_prompt !== undefined) patch.system_prompt = updates.system_prompt as string
    if (updates.browser_type !== undefined) patch.browser_type = updates.browser_type as string
    patch.updated_at = now()
    orm.update(agentConfigs).set(patch).where(eq(agentConfigs.id, id)).run()
  })

  ipcHandle('agent:deleteConfig', (_, id: string) => {
    orm.delete(agentConfigs).where(eq(agentConfigs.id, id)).run()
  })

  // ── Teams ──────────────────────────────────────────
  ipcHandle('teams:getAll', () => {
    return orm.select().from(teams).orderBy(asc(teams.name)).all()
  })

  ipcHandle('teams:create', (_, name: string, description?: string) => {
    const id = uuid()
    const ts = now()
    orm.insert(teams).values({ id, name, description: description ?? '', created_at: ts, updated_at: ts }).run()
    return id
  })

  ipcHandle('teams:update', (_, id: string, updates: Record<string, unknown>) => {
    const patch: Partial<typeof teams.$inferInsert> = {}
    if (updates.name !== undefined) patch.name = updates.name as string
    if (updates.description !== undefined) patch.description = updates.description as string
    patch.updated_at = now()
    orm.update(teams).set(patch).where(eq(teams.id, id)).run()
  })

  ipcHandle('teams:delete', (_, id: string) => {
    const db = getSqliteDb()
    db.transaction(() => {
      orm.delete(teamMembers).where(eq(teamMembers.team_id, id)).run()
      orm.delete(teams).where(eq(teams.id, id)).run()
    })()
  })

  ipcHandle('teams:getMembers', (_, teamId: string) => {
    return orm.select().from(teamMembers).where(eq(teamMembers.team_id, teamId)).orderBy(asc(teamMembers.name)).all()
  })

  ipcHandle('teams:addMember', (_, teamId: string, member: Record<string, unknown>) => {
    const id = uuid()
    orm.insert(teamMembers).values({
      id, team_id: teamId, name: member.name as string, role: member.role as string,
      email: (member.email ?? '') as string, status: (member.status ?? 'active') as string,
      contact_id: (member.contact_id ?? null) as string | null,
      created_at: now(),
    }).run()
    return id
  })

  ipcHandle('teams:getByContact', (_, contactId: string) => {
    return orm.select({ team: teams })
      .from(teamMembers)
      .innerJoin(teams, eq(teamMembers.team_id, teams.id))
      .where(eq(teamMembers.contact_id, contactId))
      .all()
      .map((r) => r.team)
  })

  ipcHandle('teams:removeMember', (_, id: string) => {
    orm.delete(teamMembers).where(eq(teamMembers.id, id)).run()
  })

  // ── People ─────────────────────────────────────────
  ipcHandle('people:getAll', () => {
    return orm.select().from(contacts).orderBy(asc(contacts.name)).all()
  })

  ipcHandle('people:create', (_, contact: Record<string, unknown>) => {
    const id = uuid()
    const ts = now()
    orm.insert(contacts).values({
      id, name: contact.name as string,
      email: contact.email as string ?? '', phone: contact.phone as string ?? '',
      role: contact.role as string ?? '', notes: contact.notes as string ?? '',
      created_at: ts, updated_at: ts,
    }).run()
    return id
  })

  ipcHandle('people:update', (_, id: string, updates: Record<string, unknown>) => {
    const patch: Partial<typeof contacts.$inferInsert> = {}
    if (updates.name !== undefined) patch.name = updates.name as string
    if (updates.email !== undefined) patch.email = updates.email as string
    if (updates.phone !== undefined) patch.phone = updates.phone as string
    if (updates.role !== undefined) patch.role = updates.role as string
    if (updates.notes !== undefined) patch.notes = updates.notes as string
    patch.updated_at = now()
    orm.update(contacts).set(patch).where(eq(contacts.id, id)).run()
  })

  ipcHandle('people:delete', (_, id: string) => {
    orm.delete(contacts).where(eq(contacts.id, id)).run()
  })

  // ── Courses ────────────────────────────────────────
  ipcHandle('courses:getAll', () => {
    return orm.select().from(courses).orderBy(desc(courses.created_at)).all()
  })

  ipcHandle('courses:create', (_, course: Record<string, unknown>) => {
    const id = uuid()
    const ts = now()
    orm.insert(courses).values({
      id, title: course.title as string, description: course.description as string ?? '',
      category: course.category as string ?? '', difficulty: course.difficulty as string ?? 'beginner',
      status: 'not_started', progress: 0, created_at: ts, updated_at: ts,
    }).run()
    return id
  })

  ipcHandle('courses:update', (_, id: string, updates: Record<string, unknown>) => {
    const patch: Partial<typeof courses.$inferInsert> = {}
    if (updates.title !== undefined) patch.title = updates.title as string
    if (updates.description !== undefined) patch.description = updates.description as string
    if (updates.category !== undefined) patch.category = updates.category as string
    if (updates.difficulty !== undefined) patch.difficulty = updates.difficulty as string
    if (updates.status !== undefined) patch.status = updates.status as string
    if (updates.progress !== undefined) patch.progress = updates.progress as number
    patch.updated_at = now()
    orm.update(courses).set(patch).where(eq(courses.id, id)).run()
  })

  ipcHandle('courses:delete', (_, id: string) => {
    orm.delete(courses).where(eq(courses.id, id)).run()
  })

  // ── Projects ───────────────────────────────────────
  ipcHandle('projects:getAll', () => {
    return orm.select().from(projects).orderBy(desc(projects.created_at)).all()
  })

  ipcHandle('projects:create', (_, name: string, description?: string) => {
    const id = uuid()
    const ts = now()
    orm.insert(projects).values({ id, name, description: description ?? '', status: 'active', created_at: ts, updated_at: ts }).run()
    return id
  })

  ipcHandle('projects:update', (_, id: string, updates: Record<string, unknown>) => {
    const patch: Partial<typeof projects.$inferInsert> = {}
    if (updates.name !== undefined) patch.name = updates.name as string
    if (updates.description !== undefined) patch.description = updates.description as string
    if (updates.status !== undefined) patch.status = updates.status as string
    if (updates.team_id !== undefined) patch.team_id = updates.team_id as string
    patch.updated_at = now()
    orm.update(projects).set(patch).where(eq(projects.id, id)).run()
  })

  ipcHandle('projects:delete', (_, id: string) => {
    orm.delete(projects).where(eq(projects.id, id)).run()
  })

  // ── To-do ──────────────────────────────────────────
  ipcHandle('todo:getAll', () => {
    return orm.select().from(todoTasks).orderBy(asc(todoTasks.completed), desc(todoTasks.created_at)).all()
  })

  ipcHandle('todo:create', (_, task: Record<string, unknown>) => {
    const id = uuid()
    const ts = now()
    orm.insert(todoTasks).values({
      id, title: task.title as string, description: task.description as string ?? '',
      completed: 0, priority: task.priority as string ?? 'medium',
      due_date: task.due_date as string ?? '', project_id: task.project_id as string ?? '',
      created_at: ts, updated_at: ts,
    }).run()
    return id
  })

  ipcHandle('todo:update', (_, id: string, updates: Record<string, unknown>) => {
    const patch: Partial<typeof todoTasks.$inferInsert> = {}
    if (updates.title !== undefined) patch.title = updates.title as string
    if (updates.description !== undefined) patch.description = updates.description as string
    if (updates.completed !== undefined) patch.completed = updates.completed as number
    if (updates.priority !== undefined) patch.priority = updates.priority as string
    if (updates.due_date !== undefined) patch.due_date = updates.due_date as string
    if (updates.project_id !== undefined) patch.project_id = updates.project_id as string
    patch.updated_at = now()
    orm.update(todoTasks).set(patch).where(eq(todoTasks.id, id)).run()
  })

  ipcHandle('todo:delete', (_, id: string) => {
    orm.delete(todoTasks).where(eq(todoTasks.id, id)).run()
  })

  ipcHandle('todo:toggle', (_, id: string) => {
    const row = orm.select({ completed: todoTasks.completed }).from(todoTasks).where(eq(todoTasks.id, id)).get()
    if (row) {
      orm.update(todoTasks).set({ completed: row.completed ? 0 : 1, updated_at: now() }).where(eq(todoTasks.id, id)).run()
    }
  })

  // ── Agent Runs ─────────────────────────────────────
  ipcHandle('agent:run', async (event, agentId: string, agentName: string, systemPrompt: string, capabilities: string[], input: string) => {
    const runId = uuid()
    runAgentStream(event, agentId, agentName, systemPrompt, capabilities, input, runId).catch(console.error)
    return runId
  })

  ipcHandle('agent:cancelRun', () => { cancelCurrentRun() })

  ipcHandle('agent:chatStream', async (event, systemPrompt, messages, runId) => {
    runChatStream(event, systemPrompt, messages, runId).catch(console.error)
  })
  ipcHandle('agent:cancelChat', () => { cancelChatStream() })

  ipcHandle('agent:getRecentRuns', () =>
    orm.select().from(agentRuns).orderBy(desc(agentRuns.created_at)).limit(20).all())

  ipcHandle('agent:getRuns', (_, agentId: string) =>
    orm.select().from(agentRuns).where(eq(agentRuns.agent_id, agentId)).orderBy(desc(agentRuns.created_at)).limit(50).all())

  ipcHandle('agent:deleteRun', (_, id: string) => {
    orm.delete(agentRuns).where(eq(agentRuns.id, id)).run()
  })

  ipcHandle('agent:clearAllRuns', () => {
    orm.delete(agentRuns).run()
  })

  ipcHandle('agent:togglePin', (_, runId: string, pinned: number) => {
    const newPinned = pinned ? 0 : 1
    orm.update(agentRuns).set({ pinned: newPinned }).where(eq(agentRuns.id, runId)).run()
    return newPinned
  })

  ipcHandle('agent:exportRun', async (_, runId: string, format: 'json' | 'md') => {
    const run = orm.select().from(agentRuns).where(eq(agentRuns.id, runId)).get()
    if (!run) return null
    const tokensTotal = (run.tokens_input ?? 0) + (run.tokens_output ?? 0)
    const content = format === 'json'
      ? JSON.stringify(run, null, 2)
      : `# Agent Run — ${run.created_at}\n\n**Task**: ${run.input}\n\n**Output**:\n${run.output}\n\n**Status**: ${run.status}\n**Tokens**: ${tokensTotal}\n**Latency**: ${run.latency_ms}ms`
    const { filePath } = await dialog.showSaveDialog({
      defaultPath: `agent-run-${String(runId).slice(0, 8)}.${format === 'json' ? 'json' : 'md'}`,
      filters: format === 'json'
        ? [{ name: 'JSON', extensions: ['json'] }]
        : [{ name: 'Markdown', extensions: ['md'] }],
    })
    if (filePath) fs.writeFileSync(filePath, content, 'utf8')
    return filePath ?? null
  })

  // ── Schedules ──────────────────────────────────────────────
  ipcHandle('schedule:getAll', () => {
    return orm.select().from(scheduledRuns).orderBy(desc(scheduledRuns.created_at)).all()
  })

  ipcHandle('schedule:create', (_, s: Record<string, unknown>) => {
    const id = uuid()
    const ts = now()
    orm.insert(scheduledRuns).values({
      id, agent_id: s.agent_id as string, task: s.task as string,
      cron_expr: s.cron_expr as string ?? 'daily', enabled: s.enabled as number ?? 1,
      last_run: null, next_run: null, created_at: ts,
    }).run()
    return id
  })

  ipcHandle('schedule:delete', (_, id: string) => {
    orm.delete(scheduledRuns).where(eq(scheduledRuns.id, id)).run()
  })

  ipcHandle('browser:setBreakpoints', (_, _runId: string, breakpoints: number[]) => {
    setBrowserBreakpoints(breakpoints)
  })

  // ── Credentials ────────────────────────────────────
  ipcHandle('credentials:getAll', () => {
    return orm.select().from(siteCredentials).orderBy(asc(siteCredentials.site_name)).all()
  })

  ipcHandle('credentials:create', (_, cred: Record<string, unknown>) => {
    const id = uuid()
    const ts = now()
    orm.insert(siteCredentials).values({
      id, site_name: cred.site_name as string, site_url: cred.site_url as string ?? '',
      username: cred.username as string ?? '', password: cred.password as string ?? '',
      notes: cred.notes as string ?? '', created_at: ts, updated_at: ts,
    }).run()
    return id
  })

  ipcHandle('credentials:update', (_, id: string, updates: Record<string, unknown>) => {
    const patch: Partial<typeof siteCredentials.$inferInsert> = {}
    if (updates.site_name !== undefined) patch.site_name = updates.site_name as string
    if (updates.site_url !== undefined) patch.site_url = updates.site_url as string
    if (updates.username !== undefined) patch.username = updates.username as string
    if (updates.password !== undefined) patch.password = updates.password as string
    if (updates.notes !== undefined) patch.notes = updates.notes as string
    patch.updated_at = now()
    orm.update(siteCredentials).set(patch).where(eq(siteCredentials.id, id)).run()
  })

  ipcHandle('credentials:delete', (_, id: string) => {
    orm.delete(siteCredentials).where(eq(siteCredentials.id, id)).run()
  })

  // ── Calendar ───────────────────────────────────────
  ipcHandle('calendar:getAll', () => {
    return orm.select().from(calendarEvents).orderBy(asc(calendarEvents.date), asc(calendarEvents.time)).all()
  })

  ipcHandle('calendar:create', (_, event: Record<string, unknown>) => {
    const id = uuid()
    const ts = now()
    orm.insert(calendarEvents).values({
      id, type: event.type as string ?? 'appointment', title: event.title as string,
      date: event.date as string ?? '', end_date: event.end_date as string ?? '',
      time: event.time as string ?? '', location: event.location as string ?? '',
      notes: event.notes as string ?? '', created_at: ts, updated_at: ts,
    }).run()
    return id
  })

  ipcHandle('calendar:update', (_, id: string, updates: Record<string, unknown>) => {
    const patch: Partial<typeof calendarEvents.$inferInsert> = {}
    if (updates.type !== undefined) patch.type = updates.type as string
    if (updates.title !== undefined) patch.title = updates.title as string
    if (updates.date !== undefined) patch.date = updates.date as string
    if (updates.end_date !== undefined) patch.end_date = updates.end_date as string
    if (updates.time !== undefined) patch.time = updates.time as string
    if (updates.location !== undefined) patch.location = updates.location as string
    if (updates.notes !== undefined) patch.notes = updates.notes as string
    patch.updated_at = now()
    orm.update(calendarEvents).set(patch).where(eq(calendarEvents.id, id)).run()
  })

  ipcHandle('calendar:delete', (_, id: string) => {
    const db = getSqliteDb()
    db.transaction(() => {
      orm.delete(tripItinerary).where(eq(tripItinerary.trip_id, id)).run()
      orm.delete(calendarEvents).where(eq(calendarEvents.id, id)).run()
    })()
  })

  // ── Trip Itinerary ─────────────────────────────────
  ipcHandle('itinerary:getByTrip', (_, tripId: string) => {
    return orm.select().from(tripItinerary)
      .where(eq(tripItinerary.trip_id, tripId))
      .orderBy(asc(tripItinerary.day), asc(tripItinerary.time), asc(tripItinerary.created_at))
      .all()
  })

  ipcHandle('itinerary:create', (_, item: Record<string, unknown>) => {
    const id = uuid()
    const ts = now()
    orm.insert(tripItinerary).values({
      id, trip_id: item.trip_id as string, day: item.day as number ?? 1,
      time: item.time as string ?? '', activity: item.activity as string,
      location: item.location as string ?? '', notes: item.notes as string ?? '',
      created_at: ts,
    }).run()
    return id
  })

  ipcHandle('itinerary:update', (_, id: string, updates: Record<string, unknown>) => {
    const patch: Partial<typeof tripItinerary.$inferInsert> = {}
    if (updates.day !== undefined) patch.day = updates.day as number
    if (updates.time !== undefined) patch.time = updates.time as string
    if (updates.activity !== undefined) patch.activity = updates.activity as string
    if (updates.location !== undefined) patch.location = updates.location as string
    if (updates.notes !== undefined) patch.notes = updates.notes as string
    if (Object.keys(patch).length === 0) {
      console.warn('[itinerary:update] called with no updatable fields for id', id)
      return
    }
    orm.update(tripItinerary).set(patch).where(eq(tripItinerary.id, id)).run()
  })

  ipcHandle('itinerary:delete', (_, id: string) => {
    orm.delete(tripItinerary).where(eq(tripItinerary.id, id)).run()
  })

  ipcHandle('itinerary:deleteByTrip', (_, tripId: string) => {
    orm.delete(tripItinerary).where(eq(tripItinerary.trip_id, tripId)).run()
  })

  // ── Portfolio ──────────────────────────────────────
  ipcHandle('portfolio:getAll', () => {
    return orm.select().from(portfolioPhotos).orderBy(desc(portfolioPhotos.created_at)).all()
  })

  ipcHandle('portfolio:addPhoto', async () => {
    const { filePaths, canceled } = await dialog.showOpenDialog({
      title: 'Choose a photo',
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'heif'] }],
    })
    if (canceled || filePaths.length === 0) return null

    const src = filePaths[0]
    const ext = path.extname(src).toLowerCase() || '.jpg'
    const id = uuid()
    const destDir = path.join(app.getPath('userData'), 'portfolio')
    if (!fs.existsSync(destDir)) fs.mkdirSync(destDir, { recursive: true })
    const dest = path.join(destDir, `${id}${ext}`)
    fs.copyFileSync(src, dest)

    const originalName = path.basename(src)
    const title = path.basename(src, path.extname(src))
    const ts = now()
    orm.insert(portfolioPhotos).values({ id, title, description: '', file_path: dest, original_name: originalName, created_at: ts }).run()
    return { id, title, description: '', file_path: dest, original_name: originalName, created_at: ts }
  })

  ipcHandle('portfolio:readPhoto', (_, id: string) => {
    const row = orm.select({ file_path: portfolioPhotos.file_path }).from(portfolioPhotos).where(eq(portfolioPhotos.id, id)).get()
    if (!row) return null
    const filePath = path.resolve(row.file_path)
    if (!fs.existsSync(filePath)) return null
    try {
      const realBase = fs.realpathSync(path.resolve(app.getPath('userData')))
      const realFile = fs.realpathSync(filePath)
      const rel = path.relative(realBase, realFile)
      if (rel.startsWith('..') || path.isAbsolute(rel)) return null
    } catch {
      return null
    }
    const ext = path.extname(filePath).toLowerCase().replace('.', '')
    const mime = ext === 'png' ? 'image/png' : ext === 'gif' ? 'image/gif' : ext === 'webp' ? 'image/webp' : 'image/jpeg'
    const data = fs.readFileSync(filePath).toString('base64')
    return `data:${mime};base64,${data}`
  })

  ipcHandle('portfolio:deletePhoto', (_, id: string) => {
    const row = orm.select({ file_path: portfolioPhotos.file_path }).from(portfolioPhotos).where(eq(portfolioPhotos.id, id)).get()
    if (row) {
      try { if (fs.existsSync(row.file_path)) fs.unlinkSync(row.file_path) } catch (e) {
        console.warn('[portfolio:deletePhoto] file delete failed:', e)
      }
    }
    orm.delete(portfolioPhotos).where(eq(portfolioPhotos.id, id)).run()
  })

  // ── Finance ────────────────────────────────────────
  ipcHandle('finance:getAccounts', () => {
    return orm.select().from(financeAccounts).orderBy(asc(financeAccounts.name)).all()
  })

  ipcHandle('finance:createAccount', (_, account: Record<string, unknown>) => {
    const id = uuid()
    const ts = now()
    orm.insert(financeAccounts).values({
      id, name: account.name as string, type: account.type as string,
      balance: account.balance as number ?? 0, currency: account.currency as string ?? 'USD',
      color: account.color as string ?? '#F59E0B', created_at: ts, updated_at: ts,
    }).run()
    return id
  })

  ipcHandle('finance:updateAccount', (_, id: string, updates: Record<string, unknown>) => {
    const patch: Partial<typeof financeAccounts.$inferInsert> = {}
    if (updates.name !== undefined) patch.name = updates.name as string
    if (updates.type !== undefined) patch.type = updates.type as string
    if (updates.balance !== undefined) patch.balance = updates.balance as number
    if (updates.currency !== undefined) patch.currency = updates.currency as string
    if (updates.color !== undefined) patch.color = updates.color as string
    patch.updated_at = now()
    orm.update(financeAccounts).set(patch).where(eq(financeAccounts.id, id)).run()
  })

  ipcHandle('finance:deleteAccount', (_, id: string) => {
    const db = getSqliteDb()
    db.transaction(() => {
      orm.delete(financeTransactions).where(eq(financeTransactions.account_id, id)).run()
      orm.delete(financeAccounts).where(eq(financeAccounts.id, id)).run()
    })()
  })

  ipcHandle('finance:getTransactions', () => {
    return orm.select().from(financeTransactions).orderBy(desc(financeTransactions.date)).all()
  })

  function recalcBalance(accountId: string): void {
    orm.update(financeAccounts).set({
      balance: sql<number>`(SELECT COALESCE(SUM(CASE WHEN type='income' THEN amount ELSE -amount END), 0) FROM finance_transactions WHERE account_id = ${accountId})`,
      updated_at: now(),
    }).where(eq(financeAccounts.id, accountId)).run()
  }

  ipcHandle('finance:createTransaction', (_, tx: Record<string, unknown>) => {
    const id = uuid()
    const ts = now()
    orm.insert(financeTransactions).values({
      id, account_id: tx.account_id as string, type: tx.type as string,
      category: tx.category as string, description: tx.description as string,
      amount: tx.amount as number, date: tx.date as string,
      notes: tx.notes as string ?? '', created_at: ts, updated_at: ts,
    }).run()
    recalcBalance(tx.account_id as string)
    return id
  })

  ipcHandle('finance:updateTransaction', (_, id: string, updates: Record<string, unknown>) => {
    const patch: Partial<typeof financeTransactions.$inferInsert> = {}
    if (updates.account_id !== undefined) patch.account_id = updates.account_id as string
    if (updates.type !== undefined) patch.type = updates.type as string
    if (updates.category !== undefined) patch.category = updates.category as string
    if (updates.description !== undefined) patch.description = updates.description as string
    if (updates.amount !== undefined) patch.amount = updates.amount as number
    if (updates.date !== undefined) patch.date = updates.date as string
    if (updates.notes !== undefined) patch.notes = updates.notes as string
    patch.updated_at = now()
    const row = orm.select({ account_id: financeTransactions.account_id }).from(financeTransactions).where(eq(financeTransactions.id, id)).get()
    if (!row) return
    orm.update(financeTransactions).set(patch).where(eq(financeTransactions.id, id)).run()
    recalcBalance(row.account_id)
    if (updates.account_id && updates.account_id !== row.account_id) {
      recalcBalance(updates.account_id as string)
    }
  })

  ipcHandle('finance:deleteTransaction', (_, id: string) => {
    const row = orm.select({ account_id: financeTransactions.account_id }).from(financeTransactions).where(eq(financeTransactions.id, id)).get()
    orm.delete(financeTransactions).where(eq(financeTransactions.id, id)).run()
    if (row) recalcBalance(row.account_id)
  })

  // ── Settings ───────────────────────────────────────
  ipcHandle('settings:get', () => getSettings())
  ipcHandle('settings:set', (_, updates: Record<string, unknown>) => { saveSettings(updates) })

  // ── Agent Advanced Settings ─────────────────────────
  ipcHandle('agentSettings:get', () => getAgentSettings())
  ipcHandle('agentSettings:save', (_, partial) => saveAgentSettings(partial))

  // ── Collaboration ───────────────────────────────────
  ipcHandle('collaboration:clearMemory', () => clearSharedMemory())
  ipcHandle('collaboration:getMemory', () => getSharedMemory())

  // ── Workflows ───────────────────────────────────────
  ipcHandle('workflow:getAll', () =>
    orm.select().from(workflows).orderBy(desc(workflows.created_at)).all())

  ipcHandle('workflow:getById', (_, id: string) =>
    orm.select().from(workflows).where(eq(workflows.id, id)).get() ?? null)

  ipcHandle('workflow:create', (_, w: Record<string, unknown>) => {
    const id = uuid()
    const ts = now()
    orm.insert(workflows).values({
      id, name: w.name as string, description: w.description as string ?? '',
      trigger_type: w.trigger_type as string ?? 'manual',
      trigger_config: w.trigger_config as string ?? '{}',
      input_schema: w.input_schema as string ?? '[]',
      enabled: 1, created_at: ts, updated_at: ts,
    }).run()
    return id
  })

  ipcHandle('workflow:update', (_, id: string, updates: Record<string, unknown>) => {
    const patch: Partial<typeof workflows.$inferInsert> = {}
    if (updates.name !== undefined) patch.name = updates.name as string
    if (updates.description !== undefined) patch.description = updates.description as string
    if (updates.trigger_type !== undefined) patch.trigger_type = updates.trigger_type as string
    if (updates.trigger_config !== undefined) patch.trigger_config = updates.trigger_config as string
    if (updates.input_schema !== undefined) patch.input_schema = updates.input_schema as string
    if (updates.enabled !== undefined) patch.enabled = updates.enabled as number
    patch.updated_at = now()
    orm.update(workflows).set(patch).where(eq(workflows.id, id)).run()
  })

  ipcHandle('workflow:delete', (_, id: string) => {
    const db = getSqliteDb()
    db.transaction(() => {
      orm.delete(workflowSteps).where(eq(workflowSteps.workflow_id, id)).run()
      orm.delete(workflows).where(eq(workflows.id, id)).run()
    })()
  })

  ipcHandle('workflow:getSteps', (_, wid: string) =>
    orm.select().from(workflowSteps).where(eq(workflowSteps.workflow_id, wid)).orderBy(asc(workflowSteps.step_order)).all())

  ipcHandle('workflow:addStep', (_, wid: string, step: Record<string, unknown>) => {
    const id = uuid()
    const ts = now()
    const rows = orm.select({ m: workflowSteps.step_order }).from(workflowSteps).where(eq(workflowSteps.workflow_id, wid)).all()
    const maxOrder = rows.length > 0 ? Math.max(...rows.map(r => r.m ?? -1)) : -1
    orm.insert(workflowSteps).values({
      id, workflow_id: wid, step_order: maxOrder + 1,
      type: step.type as string, label: step.label as string ?? '',
      config: step.config as string ?? '{}', on_failure: step.on_failure as string ?? 'stop',
      created_at: ts, updated_at: ts,
    }).run()
    return id
  })

  ipcHandle('workflow:updateStep', (_, id: string, updates: Record<string, unknown>) => {
    const patch: Partial<typeof workflowSteps.$inferInsert> = {}
    if (updates.type !== undefined) patch.type = updates.type as string
    if (updates.label !== undefined) patch.label = updates.label as string
    if (updates.config !== undefined) patch.config = updates.config as string
    if (updates.on_failure !== undefined) patch.on_failure = updates.on_failure as string
    if (updates.step_order !== undefined) patch.step_order = updates.step_order as number
    patch.updated_at = now()
    orm.update(workflowSteps).set(patch).where(eq(workflowSteps.id, id)).run()
  })

  ipcHandle('workflow:deleteStep', (_, id: string) => {
    orm.delete(workflowSteps).where(eq(workflowSteps.id, id)).run()
  })

  ipcHandle('workflow:reorderSteps', (_, _wid: string, orderedIds: string[]) => {
    orderedIds.forEach((id, idx) =>
      orm.update(workflowSteps).set({ step_order: idx, updated_at: now() }).where(eq(workflowSteps.id, id)).run()
    )
  })

  ipcHandle('workflow:run', (event, wid: string, inputs: Record<string, unknown>) =>
    workflowService.runWorkflow(event, wid, inputs ?? {}))

  ipcHandle('workflow:cancelRun', (_, rid: string) =>
    workflowService.cancelWorkflowRun(rid))

  ipcHandle('workflow:getRuns', (_, wid: string) =>
    orm.select().from(workflowRuns).where(eq(workflowRuns.workflow_id, wid)).orderBy(desc(workflowRuns.started_at)).limit(50).all())

  ipcHandle('workflow:getStepRuns', (_, rid: string) =>
    orm.select().from(workflowStepRuns).where(eq(workflowStepRuns.run_id, rid)).orderBy(asc(workflowStepRuns.step_order)).all())
}
