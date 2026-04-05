import Anthropic from '@anthropic-ai/sdk'
import { getSettings, saveSettings } from './settings.service'

// ── Lesson persistence ────────────────────────────────────────
// Lessons may be plain strings (global) or prefixed with "[hostname] " (platform-specific).
export function persistLesson(lesson: string, platform?: string): void {
  const entry = platform ? `[${platform}] ${lesson}` : lesson
  const existing = getSettings().learnedLessons ?? []
  const deduped = Array.from(new Set([...existing, entry])).slice(-20)
  saveSettings({ learnedLessons: deduped })
}

export function filterLessons(lessons: string[], hostname: string): string[] {
  return lessons.filter(l => {
    const m = l.match(/^\[([^\]]+)\]/)
    if (!m) return true // global lesson
    return hostname.includes(m[1]) || m[1].includes(hostname)
  }).map(l => l.replace(/^\[[^\]]+\]\s*/, ''))
}

export async function distillLesson(
  client: Anthropic,
  context: string,
  signal: AbortSignal
): Promise<string | null> {
  try {
    const response = await client.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 80,
      system: 'You extract a single, concise, reusable lesson from an automation task outcome. Output only the lesson as a plain sentence (max 20 words). No preamble.',
      messages: [{ role: 'user', content: context }]
    }, { signal })
    const text = response.content.find(b => b.type === 'text')?.text?.trim()
    return text && text.length > 10 ? text : null
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      console.warn('[distillLesson] aborted or timed out')
    } else {
      console.error('[distillLesson] error:', err)
    }
    return null
  }
}
