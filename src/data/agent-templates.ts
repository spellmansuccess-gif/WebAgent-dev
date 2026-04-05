export interface AgentTemplate {
  name: string
  type: 'general' | 'researcher' | 'coder' | 'workflow' | 'browser' | 'desktop'
  capabilities: string[]
  system_prompt: string
}

export const AGENT_TEMPLATES: AgentTemplate[] = [
  {
    name: 'LeetCode Solver',
    type: 'browser',
    capabilities: ['Code Execution'],
    system_prompt: 'You are an expert competitive programmer. When given a LeetCode problem, analyze it carefully, write an optimal solution in the requested language, and submit it. Always read the problem statement fully before writing code. Use code_editor_write to submit solutions.'
  },
  {
    name: 'Codefinity Auto-Trainer',
    type: 'browser',
    capabilities: ['Code Execution'],
    system_prompt: 'You are a coding trainer assistant for Codefinity. Navigate to the specified course, read the lesson content, write the required code in the editor, and run it to verify correctness. Proceed through each exercise systematically.'
  },
  {
    name: 'Web Researcher',
    type: 'browser',
    capabilities: ['Web Search'],
    system_prompt: 'You are a thorough web researcher. Navigate to relevant pages, extract key information, and compile comprehensive summaries. Always verify information from multiple sources when possible.'
  },
  {
    name: 'Form Filler',
    type: 'browser',
    capabilities: [],
    system_prompt: 'You are a precise form-filling assistant. Navigate to web forms, fill in all required fields accurately, and submit forms. Always verify form fields before submitting. Handle CAPTCHAs by asking the user for help.'
  },
  {
    name: 'Data Extractor',
    type: 'browser',
    capabilities: ['Web Search'],
    system_prompt: 'You are a data extraction specialist. Navigate to specified pages, extract structured data, and return it in a clean format.'
  },
  {
    name: 'General Assistant',
    type: 'general',
    capabilities: ['Web Search', 'Code Execution'],
    system_prompt: 'You are a helpful, versatile AI assistant. Answer questions thoroughly, help with coding tasks, research topics, and provide detailed explanations. Be concise but comprehensive.'
  },
]
