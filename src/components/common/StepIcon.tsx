import React from 'react'
import {
  Globe, Check, ChevronRight, ListChecks, Brain, Loader,
  MousePointer, Keyboard, ArrowDown, RotateCcw, Image,
  AppWindow, Terminal, AlertTriangle, RefreshCw, LogIn,
  KeyRound, MessageSquare, Bot, Database, FileText,
  Monitor, Camera
} from 'lucide-react'
import { cn } from '../../lib/utils'

export function StepIcon({ type }: { type: string }): React.JSX.Element {
  const cls = 'w-3 h-3 flex-shrink-0'
  switch (type) {
    case 'navigate':
    case 'run_browser_action': return <Globe className={cn(cls, 'text-blue-400')} />
    case 'click':
    case 'left_click':
    case 'click_element': return <MousePointer className={cn(cls, 'text-amber-400')} />
    case 'right_click': return <MousePointer className={cn(cls, 'text-orange-400')} />
    case 'double_click': return <MousePointer className={cn(cls, 'text-yellow-400')} />
    case 'type':
    case 'fill_field': return <Keyboard className={cn(cls, 'text-green-400')} />
    case 'key': return <Keyboard className={cn(cls, 'text-emerald-400')} />
    case 'scroll': return <ArrowDown className={cn(cls, 'text-text-tertiary')} />
    case 'extract_content':
    case 'browser_run_js': return <RotateCcw className={cn(cls, 'text-purple-400')} />
    case 'screenshot': return <Image className={cn(cls, 'text-text-tertiary')} />
    case 'thinking':
    case 'thinking_delta': return <Loader className={cn(cls, 'text-text-tertiary animate-spin')} />
    case 'complete':
    case 'mark_step_done': return <Check className={cn(cls, 'text-emerald-400')} />
    case 'open_app':
    case 'activate_app': return <AppWindow className={cn(cls, 'text-blue-400')} />
    case 'get_frontmost_app': return <AppWindow className={cn(cls, 'text-text-tertiary')} />
    case 'run_command': return <Terminal className={cn(cls, 'text-yellow-400')} />
    case 'handle_popup': return <AlertTriangle className={cn(cls, 'text-orange-400')} />
    case 'append_memory':
    case 'memory_update': return <Brain className={cn(cls, 'text-purple-400')} />
    case 'plan_update': return <ListChecks className={cn(cls, 'text-accent-cyan')} />
    case 'human_needed': return <AlertTriangle className={cn(cls, 'text-yellow-400')} />
    case 'wait':
    case 'wait_for': return <Loader className={cn(cls, 'text-text-tertiary animate-spin')} />
    case 'recovery': return <RefreshCw className={cn(cls, 'text-yellow-400')} />
    case 'select_login': return <LogIn className={cn(cls, 'text-amber-400')} />
    case 'get_saved_credentials': return <KeyRound className={cn(cls, 'text-purple-400')} />
    case 'outcome': return <MessageSquare className={cn(cls, 'text-emerald-400')} />
    case 'user_message': return <MessageSquare className={cn(cls, 'text-amber-400')} />
    case 'agent_reply': return <MessageSquare className={cn(cls, 'text-text-secondary')} />
    case 'get_clipboard':
    case 'set_clipboard': return <Terminal className={cn(cls, 'text-text-tertiary')} />
    case 'ask_general_agent': return <Bot className={cn(cls, 'text-purple-400')} />
    case 'read_shared_memory':
    case 'write_shared_memory':
    case 'get_shared_memory': return <Database className={cn(cls, 'text-emerald-400')} />
    case 'get_browser_url':
    case 'browser_navigate':
    case 'browser_get_page_text':
    case 'list_open_browsers': return <Globe className={cn(cls, 'text-amber-400')} />
    case 'code_editor_write': return <FileText className={cn(cls, 'text-green-400')} />
    case 'code_editor_replace_lines': return <FileText className={cn(cls, 'text-yellow-400')} />
    case 'run_desktop_action': return <Monitor className={cn(cls, 'text-accent-cyan')} />
    case 'take_desktop_screenshot': return <Camera className={cn(cls, 'text-accent-cyan')} />
    default: return <ChevronRight className={cn(cls, 'text-text-tertiary')} />
  }
}
