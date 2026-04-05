import { sqliteTable, text, integer, real } from 'drizzle-orm/sqlite-core'

export const agentConfigs = sqliteTable('agent_configs', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  type: text('type').notNull().default('general'),
  capabilities: text('capabilities').default('[]'),
  system_prompt: text('system_prompt').default(''),
  browser_type: text('browser_type').default('chromium'),
  created_at: text('created_at').notNull(),
  updated_at: text('updated_at').notNull(),
})

export const teams = sqliteTable('teams', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  description: text('description').default(''),
  created_at: text('created_at').notNull(),
  updated_at: text('updated_at').notNull(),
})

export const teamMembers = sqliteTable('team_members', {
  id: text('id').primaryKey(),
  team_id: text('team_id').notNull(),
  name: text('name').notNull(),
  role: text('role').notNull(),
  email: text('email').default(''),
  status: text('status').default('active'),
  contact_id: text('contact_id'),
  created_at: text('created_at').notNull(),
})

export const contacts = sqliteTable('contacts', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').default(''),
  phone: text('phone').default(''),
  role: text('role').default(''),
  notes: text('notes').default(''),
  created_at: text('created_at').notNull(),
  updated_at: text('updated_at').notNull(),
})

export const courses = sqliteTable('courses', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  description: text('description').default(''),
  category: text('category').default(''),
  difficulty: text('difficulty').default('beginner'),
  status: text('status').default('not_started'),
  progress: integer('progress').default(0),
  created_at: text('created_at').notNull(),
  updated_at: text('updated_at').notNull(),
})

export const projects = sqliteTable('projects', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  description: text('description').default(''),
  status: text('status').default('active'),
  team_id: text('team_id').default(''),
  created_at: text('created_at').notNull(),
  updated_at: text('updated_at').notNull(),
})

export const todoTasks = sqliteTable('todo_tasks', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  description: text('description').default(''),
  completed: integer('completed').default(0),
  priority: text('priority').default('medium'),
  due_date: text('due_date').default(''),
  project_id: text('project_id').default(''),
  created_at: text('created_at').notNull(),
  updated_at: text('updated_at').notNull(),
})

export const agentRuns = sqliteTable('agent_runs', {
  id: text('id').primaryKey(),
  agent_id: text('agent_id').notNull(),
  input: text('input').notNull(),
  output: text('output').notNull().default(''),
  status: text('status').default('running'),
  tokens_input: integer('tokens_input').default(0),
  tokens_output: integer('tokens_output').default(0),
  latency_ms: integer('latency_ms').default(0),
  error: text('error').default(''),
  created_at: text('created_at').notNull(),
  pinned: integer('pinned').default(0),
  failure_summary: text('failure_summary').default(''),
})

export const siteCredentials = sqliteTable('site_credentials', {
  id: text('id').primaryKey(),
  site_name: text('site_name').notNull(),
  site_url: text('site_url').notNull().default(''),
  username: text('username').notNull().default(''),
  password: text('password').notNull().default(''),
  notes: text('notes').default(''),
  created_at: text('created_at').notNull(),
  updated_at: text('updated_at').notNull(),
})

export const calendarEvents = sqliteTable('calendar_events', {
  id: text('id').primaryKey(),
  type: text('type').notNull().default('appointment'),
  title: text('title').notNull(),
  date: text('date').notNull().default(''),
  end_date: text('end_date').default(''),
  time: text('time').default(''),
  location: text('location').default(''),
  notes: text('notes').default(''),
  created_at: text('created_at').notNull(),
  updated_at: text('updated_at').notNull(),
})

export const portfolioPhotos = sqliteTable('portfolio_photos', {
  id: text('id').primaryKey(),
  title: text('title').default(''),
  description: text('description').default(''),
  file_path: text('file_path').notNull(),
  original_name: text('original_name').notNull(),
  created_at: text('created_at').notNull(),
})

export const tripItinerary = sqliteTable('trip_itinerary', {
  id: text('id').primaryKey(),
  trip_id: text('trip_id').notNull(),
  day: integer('day').notNull().default(1),
  time: text('time').default(''),
  activity: text('activity').notNull(),
  location: text('location').default(''),
  notes: text('notes').default(''),
  created_at: text('created_at').notNull(),
})

export const financeAccounts = sqliteTable('finance_accounts', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  type: text('type').notNull(),
  balance: real('balance').default(0),
  currency: text('currency').default('USD'),
  color: text('color').default('#F59E0B'),
  created_at: text('created_at').notNull(),
  updated_at: text('updated_at').notNull(),
})

export const financeTransactions = sqliteTable('finance_transactions', {
  id: text('id').primaryKey(),
  account_id: text('account_id').notNull(),
  type: text('type').notNull(),
  category: text('category').notNull(),
  description: text('description').notNull(),
  amount: real('amount').notNull(),
  date: text('date').notNull(),
  notes: text('notes').default(''),
  created_at: text('created_at').notNull(),
  updated_at: text('updated_at').notNull(),
})

export const scheduledRuns = sqliteTable('scheduled_runs', {
  id: text('id').primaryKey(),
  agent_id: text('agent_id').notNull(),
  task: text('task').notNull(),
  cron_expr: text('cron_expr').notNull(),
  enabled: integer('enabled').default(1),
  last_run: text('last_run'),
  next_run: text('next_run'),
  created_at: text('created_at').notNull(),
})

export const workflows = sqliteTable('workflows', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  description: text('description').default(''),
  trigger_type: text('trigger_type').notNull().default('manual'),
  trigger_config: text('trigger_config').default('{}'),
  input_schema: text('input_schema').default('[]'),
  enabled: integer('enabled').default(1),
  created_at: text('created_at').notNull(),
  updated_at: text('updated_at').notNull(),
})

export const workflowSteps = sqliteTable('workflow_steps', {
  id: text('id').primaryKey(),
  workflow_id: text('workflow_id').notNull(),
  step_order: integer('step_order').notNull().default(0),
  type: text('type').notNull(),
  label: text('label').notNull().default(''),
  config: text('config').notNull().default('{}'),
  on_failure: text('on_failure').notNull().default('stop'),
  created_at: text('created_at').notNull(),
  updated_at: text('updated_at').notNull(),
})

export const workflowRuns = sqliteTable('workflow_runs', {
  id: text('id').primaryKey(),
  workflow_id: text('workflow_id').notNull(),
  status: text('status').notNull().default('running'),
  inputs: text('inputs').notNull().default('{}'),
  variables: text('variables').notNull().default('{}'),
  error: text('error').default(''),
  started_at: text('started_at').notNull(),
  completed_at: text('completed_at').default(''),
})

export const workflowStepRuns = sqliteTable('workflow_step_runs', {
  id: text('id').primaryKey(),
  run_id: text('run_id').notNull(),
  step_id: text('step_id').notNull(),
  step_order: integer('step_order').notNull().default(0),
  status: text('status').notNull().default('pending'),
  output: text('output').default('{}'),
  error: text('error').default(''),
  started_at: text('started_at').default(''),
  completed_at: text('completed_at').default(''),
})
