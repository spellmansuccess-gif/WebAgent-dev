/**
 * pulse.service.ts — Intelligence feed + credit tracker for WebAgent.
 * Monitors GitHub releases, npm versions, AI research, and git regressions.
 */

import Anthropic from '@anthropic-ai/sdk'
import { createHash } from 'crypto'
import { readFile } from 'fs/promises'
import { execFile } from 'child_process'
import { promisify } from 'util'
import { join } from 'path'
import { getSettings } from './settings.service'
import { dbAll } from './database.service'
import { BASE_DIR } from './codeguard.service'

const execFileAsync = promisify(execFile)

const CACHE_TTL_MS = 24 * 60 * 60 * 1000
let lastCheckAt = 0

const TRACKED_REPOS = [
  { owner: 'anthropics', repo: 'anthropic-sdk-typescript' },
  { owner: 'microsoft', repo: 'playwright' },
  { owner: 'langchain-ai', repo: 'langchainjs' },
]

const TRACKED_NPM = ['@anthropic-ai/sdk', 'playwright', 'electron', 'drizzle-orm']

// ── Types ──────────────────────────────────────────────────────

export type PulseSource = 'github' | 'npm' | 'ai_research' | 'git_regression' | 'npm_audit' | 'error_pattern' | 'changelog'

export interface RawPulseFinding {
  source: PulseSource
  source_url: string
  title: string
  summary: string
}

export interface ScoredPulseFinding extends RawPulseFinding {
  relevance: number
  relevance_reason: string
  affected_file: string
  old_text: string
  new_text: string
}

export interface CreditStats {
  today: { cost: number; tokensIn: number; tokensOut: number; runs: number }
  week: { cost: number; tokensIn: number; tokensOut: number; runs: number }
  month: { cost: number; tokensIn: number; tokensOut: number; runs: number }
  byAgent: Array<{ agent_id: string; cost: number; tokensIn: number; tokensOut: number; runs: number }>
}

// ── Helpers ─────────────────────────────────────────────────────

export function computeDedupHash(url: string, title: string): string {
  return createHash('sha256').update(`${url}|${title}`).digest('hex')
}

export function shouldRunCheck(): boolean {
  return Date.now() - lastCheckAt >= CACHE_TTL_MS
}

export function markCheckComplete(): void {
  lastCheckAt = Date.now()
}

// ── GitHub Releases ─────────────────────────────────────────────

// Map GitHub repos to their npm package names for auto-patching
const REPO_TO_NPM: Record<string, string> = {
  'anthropics/anthropic-sdk-typescript': '@anthropic-ai/sdk',
  'microsoft/playwright': 'playwright',
}

export async function fetchGitHubReleases(owner: string, repo: string): Promise<ScoredPulseFinding[]> {
  try {
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/releases?per_page=3`, {
      headers: { 'User-Agent': 'WebAgent/1.0', Accept: 'application/vnd.github+json' },
    })
    if (!res.ok) return []
    const releases = await res.json() as any[]

    // Check if this repo maps to a dependency we use
    const npmPkg = REPO_TO_NPM[`${owner}/${repo}`]
    let pkgRaw = ''
    let currentVersion = ''
    if (npmPkg) {
      try {
        pkgRaw = await readFile(join(BASE_DIR, 'package.json'), 'utf-8')
        const pkgJson = JSON.parse(pkgRaw)
        const deps = { ...pkgJson.dependencies, ...pkgJson.devDependencies }
        currentVersion = (deps[npmPkg] ?? '').replace(/[\^~]/, '')
      } catch {}
    }

    // Verify which versions actually exist on npm before proposing patches
    const npmLatest: Record<string, string> = {}
    if (npmPkg) {
      try {
        const npmRes = await fetch(`https://registry.npmjs.org/${encodeURIComponent(npmPkg)}/latest`, { headers: { Accept: 'application/json' } })
        if (npmRes.ok) { const d = await npmRes.json() as any; npmLatest[npmPkg] = d.version ?? '' }
      } catch {}
    }

    return releases.slice(0, 3).map((r) => {
      const versionMatch = (r.tag_name ?? '').match(/v?(\d+\.\d+\.\d+)/)
      const releaseVersion = versionMatch?.[1] ?? ''

      // Auto-generate package.json patch — only for UPGRADES that exist on npm
      let affected_file = ''
      let old_text = ''
      let new_text = ''
      if (npmPkg && currentVersion && releaseVersion && releaseVersion !== currentVersion) {
        // Only patch if: version is an upgrade AND actually published on npm
        const isUpgrade = releaseVersion.localeCompare(currentVersion, undefined, { numeric: true }) > 0
        const existsOnNpm = npmLatest[npmPkg] && releaseVersion.localeCompare(npmLatest[npmPkg], undefined, { numeric: true }) <= 0
        if (isUpgrade && existsOnNpm) {
          const oldLine = `"${npmPkg}": "^${currentVersion}"`
          const newLine = `"${npmPkg}": "^${releaseVersion}"`
          if (pkgRaw.includes(oldLine)) {
            affected_file = 'package.json'
            old_text = oldLine
            new_text = newLine
          }
        }
      }

      return {
        source: 'github' as const,
        source_url: r.html_url ?? '',
        title: `${owner}/${repo} ${r.tag_name}: ${(r.name || '').slice(0, 80)}`,
        summary: (r.body || '').slice(0, 500),
        relevance: affected_file ? 4 : 2,
        relevance_reason: affected_file ? `Dependency update: ${currentVersion} → ${releaseVersion}` : `Release from tracked repo`,
        affected_file,
        old_text,
        new_text,
      }
    })
  } catch { return [] }
}

// ── npm Versions ────────────────────────────────────────────────

export async function fetchNpmVersions(pkg: string): Promise<ScoredPulseFinding[]> {
  try {
    const res = await fetch(`https://registry.npmjs.org/${encodeURIComponent(pkg)}/latest`, {
      headers: { Accept: 'application/json' },
    })
    if (!res.ok) return []
    const data = await res.json() as any

    // Read current version + raw line from package.json
    let currentVersion = 'unknown'
    let pkgRaw = ''
    try {
      pkgRaw = await readFile(join(BASE_DIR, 'package.json'), 'utf-8')
      const pkgJson = JSON.parse(pkgRaw)
      const deps = { ...pkgJson.dependencies, ...pkgJson.devDependencies }
      currentVersion = (deps[pkg] ?? 'unknown').replace(/[\^~]/, '')
    } catch {}

    const latestVersion = data.version ?? 'unknown'
    if (currentVersion === latestVersion) return []

    // Generate package.json patch deterministically — no LLM needed
    const oldLine = `"${pkg}": "^${currentVersion}"`
    const newLine = `"${pkg}": "^${latestVersion}"`
    const hasMatch = pkgRaw.includes(oldLine)

    return [{
      source: 'npm' as const,
      source_url: `https://www.npmjs.com/package/${pkg}`,
      title: `${pkg}: ${currentVersion} → ${latestVersion}`,
      summary: data.description ?? '',
      relevance: 4,
      relevance_reason: `Direct dependency update from ${currentVersion} to ${latestVersion}`,
      affected_file: hasMatch ? 'package.json' : '',
      old_text: hasMatch ? oldLine : '',
      new_text: hasMatch ? newLine : '',
    }]
  } catch { return [] }
}

// ── AI Research ─────────────────────────────────────────────────

export async function fetchAIResearch(): Promise<RawPulseFinding[]> {
  const { anthropicApiKey } = getSettings()
  if (!anthropicApiKey) return []

  try {
    const client = new Anthropic({ apiKey: anthropicApiKey, timeout: 60_000 })
    const resp = await client.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 1500,
      messages: [{
        role: 'user',
        content: `List the top 5 recent developments (last 30 days) in AI agent frameworks, browser automation, and the Anthropic Claude API that would be relevant to an Electron desktop app that orchestrates browser/desktop automation agents via Claude. Output ONLY a JSON array of objects with: title, summary (1 sentence), source_url (best guess or empty string). No markdown.`,
      }],
    })
    const text = resp.content.find(b => b.type === 'text')?.text ?? '[]'
    try {
      const items = JSON.parse(text) as any[]
      return items.slice(0, 5).map(i => ({
        source: 'ai_research' as const,
        source_url: i.source_url ?? '',
        title: i.title ?? 'Untitled',
        summary: i.summary ?? '',
      }))
    } catch {
      const match = text.match(/\[[\s\S]*\]/)
      if (match) {
        try {
          return (JSON.parse(match[0]) as any[]).slice(0, 5).map(i => ({
            source: 'ai_research' as const,
            source_url: i.source_url ?? '',
            title: i.title ?? 'Untitled',
            summary: i.summary ?? '',
          }))
        } catch {}
      }
      return []
    }
  } catch { return [] }
}

// ── Git Regressions ─────────────────────────────────────────────

export async function checkGitRegressions(): Promise<RawPulseFinding[]> {
  const { anthropicApiKey } = getSettings()
  if (!anthropicApiKey) return []

  try {
    const { stdout: log } = await execFileAsync('git', ['log', '--oneline', '-10'], { cwd: BASE_DIR, timeout: 5000 })
    const { stdout: diff } = await execFileAsync('git', ['diff', 'HEAD~3', '--stat'], { cwd: BASE_DIR, timeout: 5000 })

    let claudeMd = ''
    try { claudeMd = await readFile(join(BASE_DIR, 'CLAUDE.md'), 'utf-8') } catch {}

    if (!log.trim() && !diff.trim()) return []

    const client = new Anthropic({ apiKey: anthropicApiKey, timeout: 60_000 })
    const resp = await client.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 1500,
      messages: [{
        role: 'user',
        content: `You are checking a WebAgent project for regressions.\n\nCLAUDE.md invariants:\n${claudeMd.slice(0, 3000)}\n\nRecent git log:\n${log}\n\nRecent diff stat:\n${diff}\n\nCheck if any recent changes might violate the invariants in CLAUDE.md. Output ONLY a JSON array of findings (title, summary). Empty array if no regressions found. No markdown.`,
      }],
    })
    const text = resp.content.find(b => b.type === 'text')?.text ?? '[]'
    try {
      return (JSON.parse(text) as any[]).slice(0, 3).map(i => ({
        source: 'git_regression' as const,
        source_url: '',
        title: i.title ?? 'Potential regression',
        summary: i.summary ?? '',
      }))
    } catch { return [] }
  } catch { return [] }
}

// ── Relevance Scoring ───────────────────────────────────────────

export async function scoreRelevance(findings: RawPulseFinding[]): Promise<ScoredPulseFinding[]> {
  if (findings.length === 0) return []
  const { anthropicApiKey } = getSettings()
  if (!anthropicApiKey) return findings.map(f => ({ ...f, relevance: 3, relevance_reason: 'Could not score (no API key)', affected_file: '', old_text: '', new_text: '' }))

  // Read package.json
  let pkgRaw = ''
  try { pkgRaw = await readFile(join(BASE_DIR, 'package.json'), 'utf-8') } catch {}

  // Read key source files so Claude can propose patches for ALL finding types
  const keyFiles = [
    'electron/services/browser.service.ts',
    'electron/services/desktop.service.ts',
    'electron/services/collaboration.service.ts',
    'electron/services/agent.service.ts',
    'electron/main.ts',
  ]
  const sourceContext: string[] = []
  for (const f of keyFiles) {
    try {
      const content = await readFile(join(BASE_DIR, f), 'utf-8')
      sourceContext.push(`// FILE: ${f}\n${content.slice(0, 4000)}`)
    } catch {}
  }

  const findingsJson = JSON.stringify(findings.map((f, i) => ({ index: i, title: f.title, summary: f.summary, source: f.source, source_url: f.source_url })))

  try {
    const client = new Anthropic({ apiKey: anthropicApiKey, timeout: 120_000 })
    const resp = await client.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 8192,
      messages: [{
        role: 'user',
        content: `You are Pulse, an update advisor for a WebAgent desktop app (Electron + React + TypeScript) that orchestrates browser/desktop automation agents via the Claude API.

## package.json (for version bump patches):
\`\`\`json
${pkgRaw.slice(0, 2500)}
\`\`\`

## Key source files (for code improvement patches):
${sourceContext.join('\n\n')}

## Findings to evaluate:
${findingsJson}

For EACH finding, output a JSON object with:
- index: the finding index
- relevance: 1-5 score (5 = critical, 1 = irrelevant)
- relevance_reason: 1 sentence
- affected_file: relative file path to change ("package.json" for version bumps, "electron/services/browser.service.ts" for code changes, or "" if purely informational)
- old_text: exact text to find in the file (CHARACTER-FOR-CHARACTER from the content above, must appear EXACTLY ONCE, include 3-5 lines of context)
- new_text: exact replacement text
- description: what the change does (1 sentence)

RULES FOR EACH SOURCE TYPE:
1. **npm version bumps**: affected_file="package.json", old_text is the exact current dependency line, new_text is the updated version
2. **GitHub releases**: if it's a dependency we use AND version is outdated, propose a package.json version bump. If the release mentions API changes that affect our code, propose a code patch to the affected source file
3. **AI research findings**: if the finding describes a best practice or technique that WebAgent's code doesn't follow, propose a CONSERVATIVE code change to one of the key source files above. Only propose changes you're confident are correct. If unsure, leave old_text and new_text empty.
4. **Git regressions**: if you can identify the exact code that regressed, propose the fix. Otherwise leave empty.

SAFETY:
- Be CONSERVATIVE. Only propose patches you're highly confident about.
- old_text MUST be copied CHARACTER-FOR-CHARACTER from the file content above
- If you can't find the exact text to match, leave old_text and new_text as empty strings
- Output ONLY a JSON array. No markdown, no prose.`,
      }],
    })
    const text = resp.content.find(b => b.type === 'text')?.text ?? '[]'
    let scores: any[] = []
    try { scores = JSON.parse(text) } catch {
      const m = text.match(/\[[\s\S]*\]/)
      if (m) try { scores = JSON.parse(m[0]) } catch {}
    }

    return findings.map((f, i) => {
      const score = scores.find((s: any) => s.index === i)
      return {
        ...f,
        relevance: score?.relevance ?? 3,
        relevance_reason: score?.relevance_reason ?? '',
        affected_file: score?.affected_file ?? '',
        old_text: score?.old_text ?? '',
        new_text: score?.new_text ?? '',
      }
    })
  } catch {
    return findings.map(f => ({ ...f, relevance: 3, relevance_reason: 'Scoring failed', affected_file: '', old_text: '', new_text: '' }))
  }
}

// ── Credit Stats ────────────────────────────────────────────────

export function getCreditStats(): CreditStats {
  const now = new Date()
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString()
  const weekStart = new Date(now.getTime() - 7 * 86400000).toISOString()
  const monthStart = new Date(now.getTime() - 30 * 86400000).toISOString()

  function sumPeriod(since: string) {
    const rows = dbAll(
      `SELECT COALESCE(SUM(cost_usd),0) as cost, COALESCE(SUM(tokens_input),0) as ti, COALESCE(SUM(tokens_output),0) as to2, COUNT(*) as runs FROM agent_runs WHERE created_at >= ?`,
      [since]
    )
    const r = rows[0] ?? {}
    return { cost: Number(r.cost ?? 0), tokensIn: Number(r.ti ?? 0), tokensOut: Number(r.to2 ?? 0), runs: Number(r.runs ?? 0) }
  }

  const byAgentRows = dbAll(
    `SELECT agent_id, COALESCE(SUM(cost_usd),0) as cost, COALESCE(SUM(tokens_input),0) as ti, COALESCE(SUM(tokens_output),0) as to2, COUNT(*) as runs FROM agent_runs WHERE created_at >= ? GROUP BY agent_id`,
    [monthStart]
  )

  // Per-model breakdown
  const byModelRows = dbAll(
    `SELECT
       CASE WHEN latency_ms > 30000 THEN 'opus' WHEN latency_ms > 10000 THEN 'sonnet' ELSE 'haiku' END as model_tier,
       COALESCE(SUM(cost_usd),0) as cost, COALESCE(SUM(tokens_input),0) as ti, COALESCE(SUM(tokens_output),0) as to2, COUNT(*) as runs
     FROM agent_runs WHERE created_at >= ? GROUP BY model_tier`,
    [monthStart]
  )

  // Cost projection: extrapolate from this week to full month
  const weekCost = sumPeriod(weekStart)
  const daysInWeek = Math.max(1, Math.min(7, (Date.now() - new Date(weekStart).getTime()) / 86400000))
  const projectedMonthly = (weekCost.cost / daysInWeek) * 30

  return {
    today: sumPeriod(todayStart),
    week: weekCost,
    month: sumPeriod(monthStart),
    projectedMonthly,
    byAgent: byAgentRows.map((r: any) => ({
      agent_id: String(r.agent_id ?? 'unknown'),
      cost: Number(r.cost ?? 0),
      tokensIn: Number(r.ti ?? 0),
      tokensOut: Number(r.to2 ?? 0),
      runs: Number(r.runs ?? 0),
    })),
    byModel: byModelRows.map((r: any) => ({
      model: String(r.model_tier ?? 'unknown'),
      cost: Number(r.cost ?? 0),
      runs: Number(r.runs ?? 0),
    })),
  }
}

// ── Budget Alerts ──────────────────────────────────────────────

export interface BudgetAlert {
  type: 'warning' | 'exceeded'
  period: 'daily' | 'monthly'
  current: number
  limit: number
  message: string
}

export function checkBudgetAlerts(dailyLimit = 5, monthlyLimit = 50): BudgetAlert[] {
  const stats = getCreditStats()
  const alerts: BudgetAlert[] = []

  if (stats.today.cost >= dailyLimit) {
    alerts.push({ type: 'exceeded', period: 'daily', current: stats.today.cost, limit: dailyLimit, message: `Daily budget exceeded: $${stats.today.cost.toFixed(2)} / $${dailyLimit}` })
  } else if (stats.today.cost >= dailyLimit * 0.8) {
    alerts.push({ type: 'warning', period: 'daily', current: stats.today.cost, limit: dailyLimit, message: `Approaching daily budget: $${stats.today.cost.toFixed(2)} / $${dailyLimit}` })
  }

  if (stats.month.cost >= monthlyLimit) {
    alerts.push({ type: 'exceeded', period: 'monthly', current: stats.month.cost, limit: monthlyLimit, message: `Monthly budget exceeded: $${stats.month.cost.toFixed(2)} / $${monthlyLimit}` })
  } else if (stats.month.cost >= monthlyLimit * 0.8) {
    alerts.push({ type: 'warning', period: 'monthly', current: stats.month.cost, limit: monthlyLimit, message: `Approaching monthly budget: $${stats.month.cost.toFixed(2)} / $${monthlyLimit}` })
  }

  return alerts
}

// ── Dependency Chain Detection ──────────────────────────────────

export async function detectDependencyChains(updatedPkg: string, newVersion: string): Promise<ScoredPulseFinding[]> {
  // Check if updating this package requires updating peer deps
  try {
    const pkgRaw = await readFile(join(BASE_DIR, 'package.json'), 'utf-8')
    const pkgJson = JSON.parse(pkgRaw)
    const lockPath = join(BASE_DIR, 'package-lock.json')
    let lockJson: any = null
    try { lockJson = JSON.parse(await readFile(lockPath, 'utf-8')) } catch {}

    if (!lockJson) return []

    // Find packages that depend on the updated package
    const chainFindings: ScoredPulseFinding[] = []
    const deps = { ...pkgJson.dependencies, ...pkgJson.devDependencies }

    for (const [pkg, ver] of Object.entries(deps) as [string, string][]) {
      if (pkg === updatedPkg) continue
      const lockEntry = lockJson.packages?.[`node_modules/${pkg}`]
      if (!lockEntry?.peerDependencies?.[updatedPkg]) continue

      const peerRange = lockEntry.peerDependencies[updatedPkg]
      chainFindings.push({
        source: 'npm',
        source_url: `https://www.npmjs.com/package/${pkg}`,
        title: `${pkg} may need updating (peer dep on ${updatedPkg})`,
        summary: `${pkg} has a peer dependency on ${updatedPkg} (${peerRange}). Updating ${updatedPkg} to ${newVersion} may require updating ${pkg} as well.`,
        relevance: 3,
        relevance_reason: `Peer dependency chain: ${pkg} → ${updatedPkg}`,
        affected_file: '', old_text: '', new_text: '',
      })
    }
    return chainFindings
  } catch { return [] }
}

// ── Fetch All Sources ───────────────────────────────────────────

export async function fetchAllSources(
  onProgress?: (msg: string, progress: number) => void
): Promise<ScoredPulseFinding[]> {
  onProgress?.('Checking GitHub releases…', 10)
  const ghResults = await Promise.all(
    TRACKED_REPOS.map(r => fetchGitHubReleases(r.owner, r.repo))
  )

  onProgress?.('Checking npm versions…', 30)
  const npmResults = await Promise.all(
    TRACKED_NPM.map(p => fetchNpmVersions(p))
  )

  onProgress?.('Searching AI research…', 50)
  const aiResults = await fetchAIResearch()

  onProgress?.('Searching GitHub issues…', 60)
  const issueResults = await Promise.all(
    TRACKED_REPOS.map(r => fetchGitHubIssues(r.owner, r.repo))
  )

  onProgress?.('Checking git regressions…', 70)
  const gitResults = await checkGitRegressions()

  // Summarize long GitHub changelogs
  onProgress?.('Summarizing changelogs…', 75)
  const ghFlat = ghResults.flat()
  for (const f of ghFlat) {
    if (f.summary.length > 200) {
      f.summary = await summarizeChangelog(f.summary)
    }
  }

  // GitHub, npm, and issues already return ScoredPulseFinding with patches pre-built
  const preScored: ScoredPulseFinding[] = [
    ...ghFlat,
    ...npmResults.flat(),
    ...issueResults.flat(),
  ]

  onProgress?.('Running npm audit…', 78)
  const auditResults = await runNpmAudit()

  onProgress?.('Analyzing error patterns…', 82)
  const errorResults = analyzeErrorPatterns()

  // GitHub and npm already return ScoredPulseFinding with patches pre-built
  // npm audit and error patterns are also pre-scored
  const preScored2: ScoredPulseFinding[] = [
    ...preScored,
    ...auditResults,
    ...errorResults,
  ]

  // AI research and git regressions need LLM scoring
  const needsScoring: RawPulseFinding[] = [
    ...aiResults,
    ...gitResults,
  ]

  onProgress?.('Scoring relevance…', 90)
  const llmScored = needsScoring.length > 0 ? await scoreRelevance(needsScoring) : []

  const allScored = [...preScored2, ...llmScored]

  // SECOND PASS: generate patches for patchless findings
  const patchless = allScored.filter(f => !f.old_text && !f.new_text && f.relevance >= 2)
  if (patchless.length > 0) {
    onProgress?.('Generating code fixes…', 93)
    const patched = await generatePatchesForFindings(patchless)
    // Merge patches back
    for (const p of patched) {
      const idx = allScored.findIndex(f => f.title === p.title && f.source === p.source)
      if (idx >= 0 && p.old_text && p.new_text) {
        allScored[idx].affected_file = p.affected_file
        allScored[idx].old_text = p.old_text
        allScored[idx].new_text = p.new_text
      }
    }
  }

  onProgress?.('Done', 100)
  return allScored
}

// ── npm Audit (Security Advisories) ────────────────────────────

export async function runNpmAudit(): Promise<ScoredPulseFinding[]> {
  try {
    const { stdout } = await execFileAsync('npm', ['audit', '--json'], { cwd: BASE_DIR, timeout: 30_000 })
    const audit = JSON.parse(stdout)
    const vulns = audit.vulnerabilities ?? {}
    const findings: ScoredPulseFinding[] = []

    for (const [pkg, info] of Object.entries(vulns) as [string, any][]) {
      const severity = info.severity ?? 'low'
      const relevance = severity === 'critical' ? 5 : severity === 'high' ? 4 : severity === 'moderate' ? 3 : 2
      const fixAvailable = info.fixAvailable
      let old_text = ''
      let new_text = ''
      let affected_file = ''

      // If a fix is available, try to generate a package.json patch
      if (fixAvailable && typeof fixAvailable === 'object' && fixAvailable.version) {
        try {
          const pkgRaw = await readFile(join(BASE_DIR, 'package.json'), 'utf-8')
          const pkgJson = JSON.parse(pkgRaw)
          const deps = { ...pkgJson.dependencies, ...pkgJson.devDependencies }
          const currentVer = (deps[fixAvailable.name ?? pkg] ?? '').replace(/[\^~]/, '')
          if (currentVer) {
            const oldLine = `"${fixAvailable.name ?? pkg}": "^${currentVer}"`
            const newLine = `"${fixAvailable.name ?? pkg}": "^${fixAvailable.version}"`
            if (pkgRaw.includes(oldLine)) {
              affected_file = 'package.json'
              old_text = oldLine
              new_text = newLine
            }
          }
        } catch {}
      }

      findings.push({
        source: 'npm_audit',
        source_url: `https://www.npmjs.com/advisories`,
        title: `Security: ${pkg} — ${severity} vulnerability`,
        summary: `${info.via?.[0]?.title ?? info.via?.[0] ?? 'Vulnerability detected'}. Range: ${info.range ?? 'unknown'}`,
        relevance,
        relevance_reason: `${severity} security vulnerability in ${pkg}`,
        affected_file, old_text, new_text,
      })
    }
    return findings.slice(0, 10)
  } catch (err: any) {
    // npm audit exits non-zero when vulnerabilities exist — parse stdout from error
    try {
      const stdout = err.stdout ?? ''
      if (stdout) {
        const audit = JSON.parse(stdout)
        const vulns = audit.vulnerabilities ?? {}
        const findings: ScoredPulseFinding[] = []
        for (const [pkg, info] of Object.entries(vulns) as [string, any][]) {
          const severity = info.severity ?? 'low'
          findings.push({
            source: 'npm_audit', source_url: 'https://www.npmjs.com/advisories',
            title: `Security: ${pkg} — ${severity} vulnerability`,
            summary: `${info.via?.[0]?.title ?? info.via?.[0] ?? 'Vulnerability detected'}`,
            relevance: severity === 'critical' ? 5 : severity === 'high' ? 4 : 3,
            relevance_reason: `${severity} vulnerability`, affected_file: '', old_text: '', new_text: '',
          })
        }
        return findings.slice(0, 10)
      }
    } catch {}
    return []
  }
}

// ── Error Pattern Analysis ─────────────────────────────────────

export function analyzeErrorPatterns(): ScoredPulseFinding[] {
  const findings: ScoredPulseFinding[] = []

  // Find recurring errors (same message 3+ times in last 7 days)
  const weekAgo = new Date(Date.now() - 7 * 86400000).toISOString()
  const errors = dbAll(
    `SELECT error, COUNT(*) as cnt, agent_id FROM agent_runs
     WHERE error != '' AND error IS NOT NULL AND created_at >= ?
     GROUP BY error HAVING cnt >= 2 ORDER BY cnt DESC LIMIT 5`,
    [weekAgo]
  )

  for (const row of errors as any[]) {
    const errorMsg = String(row.error).slice(0, 200)
    const count = Number(row.cnt)
    const agentId = String(row.agent_id ?? 'unknown')

    findings.push({
      source: 'error_pattern',
      source_url: '',
      title: `Recurring error (${count}x): ${errorMsg.slice(0, 80)}`,
      summary: `Agent "${agentId}" has failed with this error ${count} times in the last 7 days: ${errorMsg}`,
      relevance: count >= 5 ? 5 : count >= 3 ? 4 : 3,
      relevance_reason: `${count} occurrences in 7 days from ${agentId}`,
      affected_file: '', old_text: '', new_text: '',
    })
  }

  // Find abort rate
  const abortStats = dbAll(
    `SELECT COUNT(*) as total,
            SUM(CASE WHEN status='cancelled' THEN 1 ELSE 0 END) as cancelled,
            SUM(CASE WHEN status='error' THEN 1 ELSE 0 END) as errors
     FROM agent_runs WHERE created_at >= ?`,
    [weekAgo]
  ) as any[]

  if (abortStats[0]) {
    const total = Number(abortStats[0].total)
    const errorRate = total > 0 ? Number(abortStats[0].errors) / total : 0
    if (errorRate > 0.5 && total >= 3) {
      findings.push({
        source: 'error_pattern',
        source_url: '',
        title: `High error rate: ${Math.round(errorRate * 100)}% of runs failed`,
        summary: `${abortStats[0].errors} out of ${total} runs failed in the last 7 days. This may indicate a systemic issue.`,
        relevance: 5,
        relevance_reason: `${Math.round(errorRate * 100)}% failure rate is critically high`,
        affected_file: '', old_text: '', new_text: '',
      })
    }
  }

  return findings
}

// ── Background Monitoring ──────────────────────────────────────

const BACKGROUND_CHECK_MS = 4 * 60 * 60 * 1000 // 4 hours
let backgroundTimer: ReturnType<typeof setInterval> | null = null

export function startBackgroundMonitoring(
  onNewFindings: (count: number) => void
): void {
  if (backgroundTimer) return
  backgroundTimer = setInterval(async () => {
    if (!shouldRunCheck()) return
    try {
      const scored = await fetchAllSources()
      if (scored.length > 0) onNewFindings(scored.length)
    } catch {}
  }, BACKGROUND_CHECK_MS)
}

export function stopBackgroundMonitoring(): void {
  if (backgroundTimer) { clearInterval(backgroundTimer); backgroundTimer = null }
}

// ── Credit History Snapshot ────────────────────────────────────

export function saveCreditSnapshot(): void {
  const stats = getCreditStats()
  const today = new Date().toISOString().split('T')[0]
  try {
    const { dbRun: run } = require('./database.service')
    run(
      `INSERT OR REPLACE INTO pulse_credit_history (date, cost, tokens_in, tokens_out, runs) VALUES (?, ?, ?, ?, ?)`,
      [today, stats.today.cost, stats.today.tokensIn, stats.today.tokensOut, stats.today.runs]
    )
  } catch {}
}

export function getCreditHistory(days = 30): Array<{ date: string; cost: number; tokens_in: number; tokens_out: number; runs: number }> {
  const since = new Date(Date.now() - days * 86400000).toISOString().split('T')[0]
  try {
    return dbAll('SELECT * FROM pulse_credit_history WHERE date >= ? ORDER BY date ASC', [since]) as any[]
  } catch { return [] }
}

// ── Auto-dismiss Stale Findings ────────────────────────────────

export function autoDismissStale(): number {
  const weekAgo = new Date(Date.now() - 7 * 86400000).toISOString()
  try {
    const { dbRun: run } = require('./database.service')
    run(
      `UPDATE pulse_findings SET status = 'dismissed', updated_at = ? WHERE status = 'new' AND relevance < 3 AND created_at < ?`,
      [new Date().toISOString(), weekAgo]
    )
    return 1
  } catch { return 0 }
}

// ── Trend Detection ────────────────────────────────────────────

export function detectTrends(): Array<{ package: string; frequency: string; signal: 'noisy' | 'important' | 'normal' }> {
  // Check how frequently each source produces findings
  const rows = dbAll(
    `SELECT source, title, COUNT(*) as cnt FROM pulse_findings
     WHERE created_at >= ? GROUP BY source ORDER BY cnt DESC`,
    [new Date(Date.now() - 30 * 86400000).toISOString()]
  ) as any[]

  // Track per-package update frequency from title patterns
  const pkgCounts = new Map<string, number>()
  const allFindings = dbAll('SELECT title, source FROM pulse_findings WHERE source IN ("github","npm") ORDER BY created_at DESC LIMIT 100', []) as any[]
  for (const f of allFindings) {
    // Extract package name from title
    const match = (f.title as string).match(/^([^:]+):/) ?? (f.title as string).match(/^(\S+\/\S+)\s/)
    if (match) pkgCounts.set(match[1], (pkgCounts.get(match[1]) ?? 0) + 1)
  }

  const trends: Array<{ package: string; frequency: string; signal: 'noisy' | 'important' | 'normal' }> = []
  for (const [pkg, count] of pkgCounts) {
    if (count >= 10) trends.push({ package: pkg, frequency: `${count} updates/month`, signal: 'noisy' })
    else if (count === 1) trends.push({ package: pkg, frequency: '1 update/month', signal: 'important' })
    else trends.push({ package: pkg, frequency: `${count} updates/month`, signal: 'normal' })
  }

  return trends.sort((a, b) => {
    const order = { important: 0, normal: 1, noisy: 2 }
    return (order[a.signal] ?? 1) - (order[b.signal] ?? 1)
  })
}

// ── Changelog Summarization ────────────────────────────────────

export async function summarizeChangelog(changelog: string): Promise<string> {
  const { anthropicApiKey } = getSettings()
  if (!anthropicApiKey || !changelog.trim()) return changelog.slice(0, 200)

  try {
    const client = new Anthropic({ apiKey: anthropicApiKey, timeout: 30_000 })
    const resp = await client.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 300,
      messages: [{
        role: 'user',
        content: `Summarize this release changelog in 2-3 sentences. Highlight any BREAKING CHANGES in caps. Be concise.\n\n${changelog.slice(0, 2000)}`,
      }],
    })
    return resp.content.find(b => b.type === 'text')?.text ?? changelog.slice(0, 200)
  } catch { return changelog.slice(0, 200) }
}

// ── GitHub Issues Search ───────────────────────────────────────

// ── Patch Generation for Patchless Findings ────────────────────

async function generatePatchesForFindings(findings: ScoredPulseFinding[]): Promise<ScoredPulseFinding[]> {
  const { anthropicApiKey } = getSettings()
  if (!anthropicApiKey) return findings

  // Read key source files for context
  const keyFiles = [
    'electron/services/browser.service.ts',
    'electron/services/desktop.service.ts',
    'electron/services/collaboration.service.ts',
    'electron/services/agent.service.ts',
    'electron/main.ts',
    'package.json',
  ]
  const sourceContext: string[] = []
  for (const f of keyFiles) {
    try {
      const content = await readFile(join(BASE_DIR, f), 'utf-8')
      sourceContext.push(`// FILE: ${f}\n${content.slice(0, 4000)}`)
    } catch {}
  }

  const findingsJson = JSON.stringify(findings.map((f, i) => ({
    index: i, title: f.title, summary: f.summary, source: f.source,
  })))

  try {
    const client = new Anthropic({ apiKey: anthropicApiKey, timeout: 120_000 })
    const resp = await client.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 8192,
      messages: [{
        role: 'user',
        content: `You are Pulse, generating code fixes for WebAgent findings.

## Source files:
${sourceContext.join('\n\n')}

## Findings that need code fixes:
${findingsJson}

For EACH finding, generate a JSON object with:
- index: the finding index
- affected_file: which file to change (relative path from list above, or "" if no fix possible)
- old_text: exact text to find (CHARACTER-FOR-CHARACTER from the source above, 3-5 lines of context, must appear EXACTLY ONCE)
- new_text: exact replacement text
- description: what the fix does (1 sentence)

RULES:
- For error patterns ("Request was aborted", "tool_use ids without tool_result"): look for the code that causes the error and propose a defensive fix
- For security vulnerabilities: propose the package.json version bump if the affected package is a direct dependency, otherwise leave empty
- For AI research/best practices: propose a conservative code improvement if you can find the relevant code, otherwise leave empty
- old_text MUST be character-for-character from the source files above
- If you cannot produce a precise fix, leave affected_file, old_text, new_text as empty strings
- Output ONLY a JSON array. No markdown.`,
      }],
    })

    const text = resp.content.find(b => b.type === 'text')?.text ?? '[]'
    let patches: any[] = []
    try { patches = JSON.parse(text) } catch {
      const m = text.match(/\[[\s\S]*\]/)
      if (m) try { patches = JSON.parse(m[0]) } catch {}
    }

    return findings.map((f, i) => {
      const patch = patches.find((p: any) => p.index === i)
      return {
        ...f,
        affected_file: patch?.affected_file || f.affected_file,
        old_text: patch?.old_text || f.old_text,
        new_text: patch?.new_text || f.new_text,
      }
    })
  } catch { return findings }
}

export async function fetchGitHubIssues(owner: string, repo: string): Promise<ScoredPulseFinding[]> {
  try {
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/issues?state=open&labels=bug&per_page=3&sort=updated`, {
      headers: { 'User-Agent': 'WebAgent/1.0', Accept: 'application/vnd.github+json' },
    })
    if (!res.ok) return []
    const issues = await res.json() as any[]
    return issues.filter((i: any) => !i.pull_request).slice(0, 3).map((issue: any) => ({
      source: 'github' as PulseSource,
      source_url: issue.html_url ?? '',
      title: `Bug: ${owner}/${repo}#${issue.number} — ${(issue.title ?? '').slice(0, 80)}`,
      summary: (issue.body ?? '').slice(0, 300),
      relevance: 2,
      relevance_reason: `Open bug in ${owner}/${repo} that may affect WebAgent`,
      affected_file: '', old_text: '', new_text: '',
    }))
  } catch { return [] }
}
