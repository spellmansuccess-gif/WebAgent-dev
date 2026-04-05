import React from 'react'
import { WorkflowSaveDialog } from './WorkflowSaveDialog'

/**
 * App-level overlay — only renders WorkflowSaveDialog.
 * RecordingModePanel is embedded directly in WebAutomationAgent's header bar.
 */
export function RecordingOverlay() {
  return <WorkflowSaveDialog />
}
