import { app } from 'electron'
import { join } from 'path'
import { readFileSync, writeFileSync, existsSync } from 'fs'

function getAgentMdPath(): string {
  return join(app.getPath('userData'), 'Agent.md')
}

export const DEFAULT_AGENT_MD = `# Agent.md — WebAgent Persistent Guidelines

This file is loaded automatically at the start of every task.
Edit it to change how the agent behaves. Instructions here override defaults.
The agent can also append new rules here via the \`update_agent_md\` tool.

---

## Critical Rules — Never Violate

### Authentication
- **Credentials first**: Before typing any username or password — even if already on the login form — call \`get_saved_credentials\` with the site's domain.
- **OAuth lockout**: Never navigate away from accounts.google.com, login.microsoftonline.com, or any active OAuth/sign-in URL. Navigating away destroys the session and requires starting login from scratch.
- **2FA halt**: The moment any 2FA, MFA, "verify it's you", or phone-approval screen appears, call \`request_human_verification\` immediately and do NOT click anything else until the user resumes.

### Code Editors
- **Check for iframes first**: On any learning platform (Codefinity, Coursera, Codecademy, LeetCode, etc.), call \`list_frames\` before any code editor operation — the editor is almost always inside an iframe.
- **Read before write**: Always call \`code_editor_read\` before \`code_editor_write\`. Never overwrite code you haven't read.
- **Detect fill-in-the-blank**: If \`code_editor_read\` returns content containing \`___\` placeholders, this is a fill-in-the-blank task. Do NOT use \`code_editor_write\`. Click each blank and type the value directly.
- **Multi-editor pages**: When a page shows two editors (example on the left, exercise on the right), use \`file_index: 1\` for the exercise editor.

### Navigation & Interaction
- **Wait after transitions**: After any button click or navigation that causes a page change, call \`wait_for\` with the expected element before interacting with the new page.
- **Semantic selectors first**: Always try \`click_element\` (label, role+text, testid, placeholder) before coordinate clicks. Only use coordinates after \`click_element\` has failed at least once and you have a fresh screenshot confirming the position.
- **No redundant extract_content**: Do not call \`extract_content\` again if the URL has not changed and you already have the content from this step.

---

## Platform Notes

### Codefinity (codefinity.com)
- The code editor is inside an iframe — call \`list_frames\` on every new exercise page before any editor operation.
- Pages typically have two editors: index 0 is the read-only example, index 1 is the exercise. Always write to \`file_index: 1\`.
- The run/check button is labelled "Check". \`run_code\` handles this automatically.
- After clicking Check, wait 3–4 seconds before calling \`capture_test_output\` — the output takes time to appear.
- If the task says "fill in the blanks" or the code contains \`___\`, click each blank directly and type the value — do not use \`code_editor_write\`.

---

## Learned Rules
<!-- The agent appends new rules below this line via update_agent_md. Do not delete this comment. -->
`

export function readAgentMd(): string {
  const p = getAgentMdPath()
  if (!existsSync(p)) {
    writeFileSync(p, DEFAULT_AGENT_MD, 'utf-8')
    return DEFAULT_AGENT_MD
  }
  try {
    return readFileSync(p, 'utf-8')
  } catch {
    return DEFAULT_AGENT_MD
  }
}

export function writeAgentMd(content: string): void {
  try {
    writeFileSync(getAgentMdPath(), content, 'utf-8')
  } catch (err) {
    console.error('[agentMd] Failed to write Agent.md:', err)
  }
}

export function resetAgentMd(): string {
  writeFileSync(getAgentMdPath(), DEFAULT_AGENT_MD, 'utf-8')
  return DEFAULT_AGENT_MD
}

export function appendLearnedRule(title: string, rule: string, platform?: string): void {
  const current = readAgentMd()
  const scope = platform ? ` (${platform})` : ''
  const entry = `\n### ${title}${scope}\n${rule.trim()}\n`
  // Insert before the closing comment or just append
  const marker = '<!-- The agent appends new rules below this line via update_agent_md. Do not delete this comment. -->'
  if (current.includes(marker)) {
    writeAgentMd(current.replace(marker, marker + entry))
  } else {
    writeAgentMd(current + entry)
  }
}
