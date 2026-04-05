import { ipcMain, BrowserWindow } from 'electron'
import {
  startSession,
  stopSession,
  discardSession,
  getSessionSteps,
  updateSessionSteps,
  addStepToSession,
} from './services/recordingSessionManager'
import { startCapturing, stopCapturing } from './services/actionRecorder'
import { saveWorkflowRecording } from './services/workflowStorage'
import type { RecordedStep, WorkflowRecording } from './services/workflowSchema'

function getMainWindow(): BrowserWindow | null {
  return BrowserWindow.getAllWindows()[0] ?? null
}

export function setupRecordingIPC(): void {
  ipcMain.handle('recording:start', (_event, { task, url }: { task: string; url: string }) => {
    try {
      const sessionId = startSession(task, url)
      startCapturing((step: RecordedStep) => {
        addStepToSession(sessionId, step)
        const win = getMainWindow()
        win?.webContents.send('recording:step', step)
      })
      return { success: true, sessionId }
    } catch (err) {
      console.error('[ipc-recording] recording:start error:', err)
      return { success: false, error: String(err) }
    }
  })

  ipcMain.handle('recording:stop', (_event, { sessionId }: { sessionId: string }) => {
    try {
      stopCapturing()
      const recording = stopSession(sessionId)
      return { success: true, recording }
    } catch (err) {
      console.error('[ipc-recording] recording:stop error:', err)
      return { success: false, error: String(err) }
    }
  })

  ipcMain.handle('recording:discard', (_event, { sessionId }: { sessionId: string }) => {
    try {
      stopCapturing()
      discardSession(sessionId)
      return { success: true }
    } catch (err) {
      console.error('[ipc-recording] recording:discard error:', err)
      return { success: false, error: String(err) }
    }
  })

  ipcMain.handle('recording:getSteps', (_event, { sessionId }: { sessionId: string }) => {
    return getSessionSteps(sessionId)
  })

  ipcMain.handle('recording:updateSteps', (_event, { sessionId, steps }: { sessionId: string; steps: RecordedStep[] }) => {
    try {
      updateSessionSteps(sessionId, steps)
      return { success: true }
    } catch (err) {
      console.error('[ipc-recording] recording:updateSteps error:', err)
      return { success: false, error: String(err) }
    }
  })

  ipcMain.handle('recording:save', (_event, { recording }: { recording: WorkflowRecording }) => {
    try {
      saveWorkflowRecording(recording)
      return { success: true }
    } catch (err) {
      console.error('[ipc-recording] recording:save error:', err)
      return { success: false, error: String(err) }
    }
  })
}
