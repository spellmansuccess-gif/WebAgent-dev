/**
 * crud.ts — Phase 4
 * All stateless CRUD routes. Each group maps 1-to-1 with an existing IPC handler
 * in electron/ipc-handlers.ts so behaviour is identical.
 */
import type { FastifyPluginAsync } from 'fastify'
import crypto from 'crypto'
import { eq, desc, asc, sql } from 'drizzle-orm'
import { getOrm, getSqlite } from '../db/client'
import {
  agentConfigs, agentRuns,
  teams, teamMembers, contacts,
  courses, projects, todoTasks,
  siteCredentials, calendarEvents,
  portfolioPhotos, tripItinerary,
  financeAccounts, financeTransactions,
  scheduledRuns,
  workflows, workflowSteps, workflowRuns, workflowStepRuns,
} from '../db/schema'
import { getSettings, saveSettings, getAgentSettings, saveAgentSettings } from '../services/settings'

function uuid() { return crypto.randomUUID() }
function now() { return new Date().toISOString() }

export const crudRoutes: FastifyPluginAsync = async (app) => {
  // ── Agent Configs ──────────────────────────────────────────────────────────

  app.get('/api/v1/agents', async () => {
    const orm = getOrm()
    return orm.select().from(agentConfigs).orderBy(desc(agentConfigs.created_at)).all()
  })

  app.post('/api/v1/agents', async (req, reply) => {
    const orm = getOrm()
    const c = req.body as Record<string, unknown>
    const id = uuid(); const ts = now()
    orm.insert(agentConfigs).values({
      id, name: c.name as string, type: c.type as string,
      capabilities: c.capabilities != null ? String(c.capabilities) : '[]',
      system_prompt: (c.system_prompt as string) ?? '',
      browser_type: (c.browser_type as string) ?? 'chromium',
      created_at: ts, updated_at: ts,
    }).run()
    reply.code(201)
    return id
  })

  app.patch('/api/v1/agents/:id', async (req, reply) => {
    const orm = getOrm()
    const { id } = req.params as { id: string }
    const u = req.body as Record<string, unknown>
    const patch: Partial<typeof agentConfigs.$inferInsert> = {}
    if (u.name !== undefined) patch.name = u.name as string
    if (u.type !== undefined) patch.type = u.type as string
    if (u.capabilities !== undefined) patch.capabilities = u.capabilities as string
    if (u.system_prompt !== undefined) patch.system_prompt = u.system_prompt as string
    if (u.browser_type !== undefined) patch.browser_type = u.browser_type as string
    patch.updated_at = now()
    orm.update(agentConfigs).set(patch).where(eq(agentConfigs.id, id)).run()
    reply.code(204)
  })

  app.delete('/api/v1/agents/:id', async (req, reply) => {
    const orm = getOrm()
    const { id } = req.params as { id: string }
    orm.delete(agentConfigs).where(eq(agentConfigs.id, id)).run()
    reply.code(204)
  })

  // ── Agent Runs ─────────────────────────────────────────────────────────────

  app.get('/api/v1/runs/recent', async () => {
    const orm = getOrm()
    return orm.select().from(agentRuns).orderBy(desc(agentRuns.created_at)).limit(20).all()
  })

  app.get('/api/v1/runs', async (req) => {
    const orm = getOrm()
    const { agentId } = req.query as { agentId?: string }
    if (!agentId) return []
    return orm.select().from(agentRuns)
      .where(eq(agentRuns.agent_id, agentId))
      .orderBy(desc(agentRuns.created_at))
      .limit(50).all()
  })

  app.delete('/api/v1/runs', async (_req, reply) => {
    const orm = getOrm()
    orm.delete(agentRuns).run()
    reply.code(204)
  })

  app.delete('/api/v1/runs/:id', async (req, reply) => {
    const orm = getOrm()
    const { id } = req.params as { id: string }
    orm.delete(agentRuns).where(eq(agentRuns.id, id)).run()
    reply.code(204)
  })

  app.patch('/api/v1/runs/:id/pin', async (req, reply) => {
    const orm = getOrm()
    const { id } = req.params as { id: string }
    const { pinned } = req.body as { pinned: number }
    const newPinned = pinned ? 0 : 1
    orm.update(agentRuns).set({ pinned: newPinned }).where(eq(agentRuns.id, id)).run()
    reply.code(204)
  })

  // ── Teams ──────────────────────────────────────────────────────────────────

  app.get('/api/v1/teams', async (req) => {
    const orm = getOrm()
    const { contactId } = req.query as { contactId?: string }
    if (contactId) {
      return orm.select({ team: teams })
        .from(teamMembers)
        .innerJoin(teams, eq(teamMembers.team_id, teams.id))
        .where(eq(teamMembers.contact_id, contactId))
        .all()
        .map((r) => r.team)
    }
    return orm.select().from(teams).orderBy(asc(teams.name)).all()
  })

  app.post('/api/v1/teams', async (req, reply) => {
    const orm = getOrm()
    const { name, description } = req.body as { name: string; description?: string }
    const id = uuid(); const ts = now()
    orm.insert(teams).values({ id, name, description: description ?? '', created_at: ts, updated_at: ts }).run()
    reply.code(201)
    return id
  })

  app.patch('/api/v1/teams/:id', async (req, reply) => {
    const orm = getOrm()
    const { id } = req.params as { id: string }
    const u = req.body as Record<string, unknown>
    const patch: Partial<typeof teams.$inferInsert> = {}
    if (u.name !== undefined) patch.name = u.name as string
    if (u.description !== undefined) patch.description = u.description as string
    patch.updated_at = now()
    orm.update(teams).set(patch).where(eq(teams.id, id)).run()
    reply.code(204)
  })

  app.delete('/api/v1/teams/:id', async (req, reply) => {
    const orm = getOrm()
    const db = getSqlite()
    const { id } = req.params as { id: string }
    db.transaction(() => {
      orm.delete(teamMembers).where(eq(teamMembers.team_id, id)).run()
      orm.delete(teams).where(eq(teams.id, id)).run()
    })()
    reply.code(204)
  })

  app.get('/api/v1/teams/:id/members', async (req) => {
    const orm = getOrm()
    const { id } = req.params as { id: string }
    return orm.select().from(teamMembers)
      .where(eq(teamMembers.team_id, id))
      .orderBy(asc(teamMembers.name)).all()
  })

  app.post('/api/v1/teams/:id/members', async (req, reply) => {
    const orm = getOrm()
    const { id: teamId } = req.params as { id: string }
    const m = req.body as Record<string, unknown>
    const memberId = uuid()
    orm.insert(teamMembers).values({
      id: memberId, team_id: teamId,
      name: m.name as string, role: m.role as string,
      email: (m.email ?? '') as string, status: (m.status ?? 'active') as string,
      contact_id: (m.contact_id ?? null) as string | null,
      created_at: now(),
    }).run()
    reply.code(201)
    return memberId
  })

  app.delete('/api/v1/teams/members/:id', async (req, reply) => {
    const orm = getOrm()
    const { id } = req.params as { id: string }
    orm.delete(teamMembers).where(eq(teamMembers.id, id)).run()
    reply.code(204)
  })

  // ── People ─────────────────────────────────────────────────────────────────

  app.get('/api/v1/people', async () => {
    const orm = getOrm()
    return orm.select().from(contacts).orderBy(asc(contacts.name)).all()
  })

  app.post('/api/v1/people', async (req, reply) => {
    const orm = getOrm()
    const c = req.body as Record<string, unknown>
    const id = uuid(); const ts = now()
    orm.insert(contacts).values({
      id, name: c.name as string,
      email: (c.email as string) ?? '', phone: (c.phone as string) ?? '',
      role: (c.role as string) ?? '', notes: (c.notes as string) ?? '',
      created_at: ts, updated_at: ts,
    }).run()
    reply.code(201)
    return id
  })

  app.patch('/api/v1/people/:id', async (req, reply) => {
    const orm = getOrm()
    const { id } = req.params as { id: string }
    const u = req.body as Record<string, unknown>
    const patch: Partial<typeof contacts.$inferInsert> = {}
    if (u.name !== undefined) patch.name = u.name as string
    if (u.email !== undefined) patch.email = u.email as string
    if (u.phone !== undefined) patch.phone = u.phone as string
    if (u.role !== undefined) patch.role = u.role as string
    if (u.notes !== undefined) patch.notes = u.notes as string
    patch.updated_at = now()
    orm.update(contacts).set(patch).where(eq(contacts.id, id)).run()
    reply.code(204)
  })

  app.delete('/api/v1/people/:id', async (req, reply) => {
    const orm = getOrm()
    const { id } = req.params as { id: string }
    orm.delete(contacts).where(eq(contacts.id, id)).run()
    reply.code(204)
  })

  // ── Courses ────────────────────────────────────────────────────────────────

  app.get('/api/v1/courses', async () => {
    const orm = getOrm()
    return orm.select().from(courses).orderBy(desc(courses.created_at)).all()
  })

  app.post('/api/v1/courses', async (req, reply) => {
    const orm = getOrm()
    const c = req.body as Record<string, unknown>
    const id = uuid(); const ts = now()
    orm.insert(courses).values({
      id, title: c.title as string,
      description: (c.description as string) ?? '',
      category: (c.category as string) ?? '',
      difficulty: (c.difficulty as string) ?? 'beginner',
      status: 'not_started', progress: 0,
      created_at: ts, updated_at: ts,
    }).run()
    reply.code(201)
    return id
  })

  app.patch('/api/v1/courses/:id', async (req, reply) => {
    const orm = getOrm()
    const { id } = req.params as { id: string }
    const u = req.body as Record<string, unknown>
    const patch: Partial<typeof courses.$inferInsert> = {}
    if (u.title !== undefined) patch.title = u.title as string
    if (u.description !== undefined) patch.description = u.description as string
    if (u.category !== undefined) patch.category = u.category as string
    if (u.difficulty !== undefined) patch.difficulty = u.difficulty as string
    if (u.status !== undefined) patch.status = u.status as string
    if (u.progress !== undefined) patch.progress = u.progress as number
    patch.updated_at = now()
    orm.update(courses).set(patch).where(eq(courses.id, id)).run()
    reply.code(204)
  })

  app.delete('/api/v1/courses/:id', async (req, reply) => {
    const orm = getOrm()
    const { id } = req.params as { id: string }
    orm.delete(courses).where(eq(courses.id, id)).run()
    reply.code(204)
  })

  // ── Projects ───────────────────────────────────────────────────────────────

  app.get('/api/v1/projects', async () => {
    const orm = getOrm()
    return orm.select().from(projects).orderBy(desc(projects.created_at)).all()
  })

  app.post('/api/v1/projects', async (req, reply) => {
    const orm = getOrm()
    const { name, description } = req.body as { name: string; description?: string }
    const id = uuid(); const ts = now()
    orm.insert(projects).values({ id, name, description: description ?? '', status: 'active', created_at: ts, updated_at: ts }).run()
    reply.code(201)
    return id
  })

  app.patch('/api/v1/projects/:id', async (req, reply) => {
    const orm = getOrm()
    const { id } = req.params as { id: string }
    const u = req.body as Record<string, unknown>
    const patch: Partial<typeof projects.$inferInsert> = {}
    if (u.name !== undefined) patch.name = u.name as string
    if (u.description !== undefined) patch.description = u.description as string
    if (u.status !== undefined) patch.status = u.status as string
    if (u.team_id !== undefined) patch.team_id = u.team_id as string
    patch.updated_at = now()
    orm.update(projects).set(patch).where(eq(projects.id, id)).run()
    reply.code(204)
  })

  app.delete('/api/v1/projects/:id', async (req, reply) => {
    const orm = getOrm()
    const { id } = req.params as { id: string }
    orm.delete(projects).where(eq(projects.id, id)).run()
    reply.code(204)
  })

  // ── To-do ──────────────────────────────────────────────────────────────────

  app.get('/api/v1/todo', async () => {
    const orm = getOrm()
    return orm.select().from(todoTasks)
      .orderBy(asc(todoTasks.completed), desc(todoTasks.created_at)).all()
  })

  app.post('/api/v1/todo', async (req, reply) => {
    const orm = getOrm()
    const t = req.body as Record<string, unknown>
    const id = uuid(); const ts = now()
    orm.insert(todoTasks).values({
      id, title: t.title as string,
      description: (t.description as string) ?? '',
      completed: 0, priority: (t.priority as string) ?? 'medium',
      due_date: (t.due_date as string) ?? '',
      project_id: (t.project_id as string) ?? '',
      created_at: ts, updated_at: ts,
    }).run()
    reply.code(201)
    return id
  })

  app.patch('/api/v1/todo/:id', async (req, reply) => {
    const orm = getOrm()
    const { id } = req.params as { id: string }
    const u = req.body as Record<string, unknown>
    const patch: Partial<typeof todoTasks.$inferInsert> = {}
    if (u.title !== undefined) patch.title = u.title as string
    if (u.description !== undefined) patch.description = u.description as string
    if (u.completed !== undefined) patch.completed = u.completed as number
    if (u.priority !== undefined) patch.priority = u.priority as string
    if (u.due_date !== undefined) patch.due_date = u.due_date as string
    if (u.project_id !== undefined) patch.project_id = u.project_id as string
    patch.updated_at = now()
    orm.update(todoTasks).set(patch).where(eq(todoTasks.id, id)).run()
    reply.code(204)
  })

  app.delete('/api/v1/todo/:id', async (req, reply) => {
    const orm = getOrm()
    const { id } = req.params as { id: string }
    orm.delete(todoTasks).where(eq(todoTasks.id, id)).run()
    reply.code(204)
  })

  app.post('/api/v1/todo/:id/toggle', async (req, reply) => {
    const orm = getOrm()
    const { id } = req.params as { id: string }
    const row = orm.select({ completed: todoTasks.completed }).from(todoTasks).where(eq(todoTasks.id, id)).get()
    if (row) {
      orm.update(todoTasks).set({ completed: row.completed ? 0 : 1, updated_at: now() })
        .where(eq(todoTasks.id, id)).run()
    }
    reply.code(204)
  })

  // ── Calendar ───────────────────────────────────────────────────────────────

  app.get('/api/v1/calendar', async () => {
    const orm = getOrm()
    return orm.select().from(calendarEvents)
      .orderBy(asc(calendarEvents.date), asc(calendarEvents.time)).all()
  })

  app.post('/api/v1/calendar', async (req, reply) => {
    const orm = getOrm()
    const e = req.body as Record<string, unknown>
    const id = uuid(); const ts = now()
    orm.insert(calendarEvents).values({
      id, type: (e.type as string) ?? 'appointment', title: e.title as string,
      date: (e.date as string) ?? '', end_date: (e.end_date as string) ?? '',
      time: (e.time as string) ?? '', location: (e.location as string) ?? '',
      notes: (e.notes as string) ?? '', created_at: ts, updated_at: ts,
    }).run()
    reply.code(201)
    return id
  })

  app.patch('/api/v1/calendar/:id', async (req, reply) => {
    const orm = getOrm()
    const { id } = req.params as { id: string }
    const u = req.body as Record<string, unknown>
    const patch: Partial<typeof calendarEvents.$inferInsert> = {}
    if (u.type !== undefined) patch.type = u.type as string
    if (u.title !== undefined) patch.title = u.title as string
    if (u.date !== undefined) patch.date = u.date as string
    if (u.end_date !== undefined) patch.end_date = u.end_date as string
    if (u.time !== undefined) patch.time = u.time as string
    if (u.location !== undefined) patch.location = u.location as string
    if (u.notes !== undefined) patch.notes = u.notes as string
    patch.updated_at = now()
    orm.update(calendarEvents).set(patch).where(eq(calendarEvents.id, id)).run()
    reply.code(204)
  })

  app.delete('/api/v1/calendar/:id', async (req, reply) => {
    const orm = getOrm()
    const db = getSqlite()
    const { id } = req.params as { id: string }
    db.transaction(() => {
      orm.delete(tripItinerary).where(eq(tripItinerary.trip_id, id)).run()
      orm.delete(calendarEvents).where(eq(calendarEvents.id, id)).run()
    })()
    reply.code(204)
  })

  // ── Trip Itinerary ─────────────────────────────────────────────────────────

  app.get('/api/v1/itinerary', async (req) => {
    const orm = getOrm()
    const { tripId } = req.query as { tripId?: string }
    if (!tripId) return []
    return orm.select().from(tripItinerary)
      .where(eq(tripItinerary.trip_id, tripId))
      .orderBy(asc(tripItinerary.day), asc(tripItinerary.time), asc(tripItinerary.created_at))
      .all()
  })

  app.post('/api/v1/itinerary', async (req, reply) => {
    const orm = getOrm()
    const item = req.body as Record<string, unknown>
    const id = uuid()
    orm.insert(tripItinerary).values({
      id, trip_id: item.trip_id as string,
      day: (item.day as number) ?? 1,
      time: (item.time as string) ?? '',
      activity: item.activity as string,
      location: (item.location as string) ?? '',
      notes: (item.notes as string) ?? '',
      created_at: now(),
    }).run()
    reply.code(201)
    return id
  })

  app.patch('/api/v1/itinerary/:id', async (req, reply) => {
    const orm = getOrm()
    const { id } = req.params as { id: string }
    const u = req.body as Record<string, unknown>
    const patch: Partial<typeof tripItinerary.$inferInsert> = {}
    if (u.day !== undefined) patch.day = u.day as number
    if (u.time !== undefined) patch.time = u.time as string
    if (u.activity !== undefined) patch.activity = u.activity as string
    if (u.location !== undefined) patch.location = u.location as string
    if (u.notes !== undefined) patch.notes = u.notes as string
    if (Object.keys(patch).length > 0) {
      orm.update(tripItinerary).set(patch).where(eq(tripItinerary.id, id)).run()
    }
    reply.code(204)
  })

  app.delete('/api/v1/itinerary/:id', async (req, reply) => {
    const orm = getOrm()
    const { id } = req.params as { id: string }
    orm.delete(tripItinerary).where(eq(tripItinerary.id, id)).run()
    reply.code(204)
  })

  // DELETE /api/v1/itinerary?tripId=  (bulk delete by trip)
  app.delete('/api/v1/itinerary', async (req, reply) => {
    const orm = getOrm()
    const { tripId } = req.query as { tripId?: string }
    if (tripId) orm.delete(tripItinerary).where(eq(tripItinerary.trip_id, tripId)).run()
    reply.code(204)
  })

  // ── Portfolio ──────────────────────────────────────────────────────────────

  app.get('/api/v1/portfolio', async () => {
    const orm = getOrm()
    return orm.select().from(portfolioPhotos).orderBy(desc(portfolioPhotos.created_at)).all()
  })

  // addPhoto and readPhoto stay on IPC (need Electron dialog + file system access)

  app.delete('/api/v1/portfolio/:id', async (req, reply) => {
    const orm = getOrm()
    const { id } = req.params as { id: string }
    const row = orm.select({ file_path: portfolioPhotos.file_path })
      .from(portfolioPhotos).where(eq(portfolioPhotos.id, id)).get()
    if (row) {
      try {
        const fs = await import('fs')
        if (fs.existsSync(row.file_path)) fs.unlinkSync(row.file_path)
      } catch { /* best-effort */ }
    }
    orm.delete(portfolioPhotos).where(eq(portfolioPhotos.id, id)).run()
    reply.code(204)
  })

  // ── Finance ────────────────────────────────────────────────────────────────

  app.get('/api/v1/finance/accounts', async () => {
    const orm = getOrm()
    return orm.select().from(financeAccounts).orderBy(asc(financeAccounts.name)).all()
  })

  app.post('/api/v1/finance/accounts', async (req, reply) => {
    const orm = getOrm()
    const a = req.body as Record<string, unknown>
    const id = uuid(); const ts = now()
    orm.insert(financeAccounts).values({
      id, name: a.name as string, type: a.type as string,
      balance: (a.balance as number) ?? 0,
      currency: (a.currency as string) ?? 'USD',
      color: (a.color as string) ?? '#F59E0B',
      created_at: ts, updated_at: ts,
    }).run()
    reply.code(201)
    return id
  })

  app.patch('/api/v1/finance/accounts/:id', async (req, reply) => {
    const orm = getOrm()
    const { id } = req.params as { id: string }
    const u = req.body as Record<string, unknown>
    const patch: Partial<typeof financeAccounts.$inferInsert> = {}
    if (u.name !== undefined) patch.name = u.name as string
    if (u.type !== undefined) patch.type = u.type as string
    if (u.balance !== undefined) patch.balance = u.balance as number
    if (u.currency !== undefined) patch.currency = u.currency as string
    if (u.color !== undefined) patch.color = u.color as string
    patch.updated_at = now()
    orm.update(financeAccounts).set(patch).where(eq(financeAccounts.id, id)).run()
    reply.code(204)
  })

  app.delete('/api/v1/finance/accounts/:id', async (req, reply) => {
    const orm = getOrm()
    const db = getSqlite()
    const { id } = req.params as { id: string }
    db.transaction(() => {
      orm.delete(financeTransactions).where(eq(financeTransactions.account_id, id)).run()
      orm.delete(financeAccounts).where(eq(financeAccounts.id, id)).run()
    })()
    reply.code(204)
  })

  app.get('/api/v1/finance/transactions', async () => {
    const orm = getOrm()
    return orm.select().from(financeTransactions)
      .orderBy(desc(financeTransactions.date)).all()
  })

  function recalcBalance(accountId: string): void {
    const orm = getOrm()
    orm.update(financeAccounts).set({
      balance: sql<number>`(SELECT COALESCE(SUM(CASE WHEN type='income' THEN amount ELSE -amount END), 0) FROM finance_transactions WHERE account_id = ${accountId})`,
      updated_at: now(),
    }).where(eq(financeAccounts.id, accountId)).run()
  }

  app.post('/api/v1/finance/transactions', async (req, reply) => {
    const orm = getOrm()
    const tx = req.body as Record<string, unknown>
    const id = uuid(); const ts = now()
    orm.insert(financeTransactions).values({
      id, account_id: tx.account_id as string, type: tx.type as string,
      category: tx.category as string, description: tx.description as string,
      amount: tx.amount as number, date: tx.date as string,
      notes: (tx.notes as string) ?? '', created_at: ts, updated_at: ts,
    }).run()
    recalcBalance(tx.account_id as string)
    reply.code(201)
    return id
  })

  app.patch('/api/v1/finance/transactions/:id', async (req, reply) => {
    const orm = getOrm()
    const { id } = req.params as { id: string }
    const u = req.body as Record<string, unknown>
    const existing = orm.select({ account_id: financeTransactions.account_id })
      .from(financeTransactions).where(eq(financeTransactions.id, id)).get()
    const patch: Partial<typeof financeTransactions.$inferInsert> = {}
    if (u.type !== undefined) patch.type = u.type as string
    if (u.category !== undefined) patch.category = u.category as string
    if (u.description !== undefined) patch.description = u.description as string
    if (u.amount !== undefined) patch.amount = u.amount as number
    if (u.date !== undefined) patch.date = u.date as string
    if (u.notes !== undefined) patch.notes = u.notes as string
    patch.updated_at = now()
    orm.update(financeTransactions).set(patch).where(eq(financeTransactions.id, id)).run()
    if (existing) recalcBalance(existing.account_id)
    reply.code(204)
  })

  app.delete('/api/v1/finance/transactions/:id', async (req, reply) => {
    const orm = getOrm()
    const { id } = req.params as { id: string }
    const existing = orm.select({ account_id: financeTransactions.account_id })
      .from(financeTransactions).where(eq(financeTransactions.id, id)).get()
    orm.delete(financeTransactions).where(eq(financeTransactions.id, id)).run()
    if (existing) recalcBalance(existing.account_id)
    reply.code(204)
  })

  // ── Credentials ────────────────────────────────────────────────────────────

  app.get('/api/v1/credentials', async () => {
    const orm = getOrm()
    return orm.select().from(siteCredentials)
      .orderBy(asc(siteCredentials.site_name)).all()
  })

  app.post('/api/v1/credentials', async (req, reply) => {
    const orm = getOrm()
    const c = req.body as Record<string, unknown>
    const id = uuid(); const ts = now()
    orm.insert(siteCredentials).values({
      id, site_name: c.site_name as string,
      site_url: (c.site_url as string) ?? '',
      username: (c.username as string) ?? '',
      password: (c.password as string) ?? '',
      notes: (c.notes as string) ?? '',
      created_at: ts, updated_at: ts,
    }).run()
    reply.code(201)
    return id
  })

  app.patch('/api/v1/credentials/:id', async (req, reply) => {
    const orm = getOrm()
    const { id } = req.params as { id: string }
    const u = req.body as Record<string, unknown>
    const patch: Partial<typeof siteCredentials.$inferInsert> = {}
    if (u.site_name !== undefined) patch.site_name = u.site_name as string
    if (u.site_url !== undefined) patch.site_url = u.site_url as string
    if (u.username !== undefined) patch.username = u.username as string
    if (u.password !== undefined) patch.password = u.password as string
    if (u.notes !== undefined) patch.notes = u.notes as string
    patch.updated_at = now()
    orm.update(siteCredentials).set(patch).where(eq(siteCredentials.id, id)).run()
    reply.code(204)
  })

  app.delete('/api/v1/credentials/:id', async (req, reply) => {
    const orm = getOrm()
    const { id } = req.params as { id: string }
    orm.delete(siteCredentials).where(eq(siteCredentials.id, id)).run()
    reply.code(204)
  })

  // ── Schedules ──────────────────────────────────────────────────────────────

  app.get('/api/v1/schedules', async () => {
    const orm = getOrm()
    return orm.select().from(scheduledRuns).orderBy(desc(scheduledRuns.created_at)).all()
  })

  app.post('/api/v1/schedules', async (req, reply) => {
    const orm = getOrm()
    const s = req.body as Record<string, unknown>
    const id = uuid()
    orm.insert(scheduledRuns).values({
      id, agent_id: s.agent_id as string, task: s.task as string,
      cron_expr: (s.cron_expr as string) ?? 'daily',
      enabled: (s.enabled as number) ?? 1,
      last_run: null, next_run: null, created_at: now(),
    }).run()
    reply.code(201)
    return id
  })

  app.delete('/api/v1/schedules/:id', async (req, reply) => {
    const orm = getOrm()
    const { id } = req.params as { id: string }
    orm.delete(scheduledRuns).where(eq(scheduledRuns.id, id)).run()
    reply.code(204)
  })

  // ── Settings ───────────────────────────────────────────────────────────────

  app.get('/api/v1/settings', async () => getSettings())

  app.patch('/api/v1/settings', async (req, reply) => {
    saveSettings(req.body as Record<string, unknown>)
    reply.code(204)
  })

  app.get('/api/v1/agent-settings', async () => getAgentSettings())

  app.patch('/api/v1/agent-settings', async (req, reply) => {
    saveAgentSettings(req.body as Record<string, unknown>)
    reply.code(204)
  })

  // ── Workflows ──────────────────────────────────────────────────────────────

  app.get('/api/v1/workflows', async () => {
    const orm = getOrm()
    return orm.select().from(workflows).orderBy(desc(workflows.created_at)).all()
  })

  app.get('/api/v1/workflows/:id', async (req) => {
    const orm = getOrm()
    const { id } = req.params as { id: string }
    return orm.select().from(workflows).where(eq(workflows.id, id)).get() ?? null
  })

  app.post('/api/v1/workflows', async (req, reply) => {
    const orm = getOrm()
    const w = req.body as Record<string, unknown>
    const id = uuid(); const ts = now()
    orm.insert(workflows).values({
      id, name: w.name as string, description: (w.description as string) ?? '',
      trigger_type: (w.trigger_type as string) ?? 'manual',
      trigger_config: (w.trigger_config as string) ?? '{}',
      input_schema: (w.input_schema as string) ?? '[]',
      enabled: 1, created_at: ts, updated_at: ts,
    }).run()
    reply.code(201)
    return id
  })

  app.patch('/api/v1/workflows/:id', async (req, reply) => {
    const orm = getOrm()
    const { id } = req.params as { id: string }
    const updates = req.body as Record<string, unknown>
    const patch: Partial<typeof workflows.$inferInsert> = {}
    if (updates.name !== undefined) patch.name = updates.name as string
    if (updates.description !== undefined) patch.description = updates.description as string
    if (updates.trigger_type !== undefined) patch.trigger_type = updates.trigger_type as string
    if (updates.trigger_config !== undefined) patch.trigger_config = updates.trigger_config as string
    if (updates.input_schema !== undefined) patch.input_schema = updates.input_schema as string
    if (updates.enabled !== undefined) patch.enabled = updates.enabled as number
    patch.updated_at = now()
    orm.update(workflows).set(patch).where(eq(workflows.id, id)).run()
    reply.code(204)
  })

  app.delete('/api/v1/workflows/:id', async (req, reply) => {
    const orm = getOrm()
    const db = getSqlite()
    const { id } = req.params as { id: string }
    db.transaction(() => {
      orm.delete(workflowSteps).where(eq(workflowSteps.workflow_id, id)).run()
      orm.delete(workflows).where(eq(workflows.id, id)).run()
    })()
    reply.code(204)
  })

  // ── Workflow Steps ─────────────────────────────────────────────────────────

  app.get('/api/v1/workflows/:id/steps', async (req) => {
    const orm = getOrm()
    const { id } = req.params as { id: string }
    return orm.select().from(workflowSteps).where(eq(workflowSteps.workflow_id, id)).orderBy(asc(workflowSteps.step_order)).all()
  })

  app.post('/api/v1/workflows/:id/steps', async (req, reply) => {
    const orm = getOrm()
    const { id: wid } = req.params as { id: string }
    const step = req.body as Record<string, unknown>
    const id = uuid(); const ts = now()
    const rows = orm.select({ m: workflowSteps.step_order }).from(workflowSteps).where(eq(workflowSteps.workflow_id, wid)).all()
    const maxOrder = rows.length > 0 ? Math.max(...rows.map(r => r.m ?? -1)) : -1
    orm.insert(workflowSteps).values({
      id, workflow_id: wid, step_order: maxOrder + 1,
      type: step.type as string, label: (step.label as string) ?? '',
      config: (step.config as string) ?? '{}', on_failure: (step.on_failure as string) ?? 'stop',
      created_at: ts, updated_at: ts,
    }).run()
    reply.code(201)
    return id
  })

  app.patch('/api/v1/workflows/steps/:id', async (req, reply) => {
    const orm = getOrm()
    const { id } = req.params as { id: string }
    const updates = req.body as Record<string, unknown>
    const patch: Partial<typeof workflowSteps.$inferInsert> = {}
    if (updates.type !== undefined) patch.type = updates.type as string
    if (updates.label !== undefined) patch.label = updates.label as string
    if (updates.config !== undefined) patch.config = updates.config as string
    if (updates.on_failure !== undefined) patch.on_failure = updates.on_failure as string
    if (updates.step_order !== undefined) patch.step_order = updates.step_order as number
    patch.updated_at = now()
    orm.update(workflowSteps).set(patch).where(eq(workflowSteps.id, id)).run()
    reply.code(204)
  })

  app.delete('/api/v1/workflows/steps/:id', async (req, reply) => {
    const orm = getOrm()
    const { id } = req.params as { id: string }
    orm.delete(workflowSteps).where(eq(workflowSteps.id, id)).run()
    reply.code(204)
  })

  app.patch('/api/v1/workflows/:id/steps/reorder', async (req, reply) => {
    const orm = getOrm()
    const orderedIds = (req.body as { ids: string[] }).ids
    orderedIds.forEach((sid, idx) =>
      orm.update(workflowSteps).set({ step_order: idx, updated_at: now() }).where(eq(workflowSteps.id, sid)).run()
    )
    reply.code(204)
  })

  // ── Workflow Runs ──────────────────────────────────────────────────────────

  app.get('/api/v1/workflows/:id/runs', async (req) => {
    const orm = getOrm()
    const { id } = req.params as { id: string }
    return orm.select().from(workflowRuns).where(eq(workflowRuns.workflow_id, id)).orderBy(desc(workflowRuns.started_at)).limit(50).all()
  })

  app.get('/api/v1/workflows/runs/:runId/steps', async (req) => {
    const orm = getOrm()
    const { runId } = req.params as { runId: string }
    return orm.select().from(workflowStepRuns).where(eq(workflowStepRuns.run_id, runId)).orderBy(asc(workflowStepRuns.step_order)).all()
  })
}
