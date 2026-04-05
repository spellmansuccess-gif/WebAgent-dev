import { ipcMain } from 'electron'
import { runWorkflowMigration } from './db/migrations/add-workflow-tables'
import {
  saveWorkflowRecording,
  getAllWorkflowRecordings,
  getWorkflowRecording,
  deleteWorkflowRecording,
  updateWorkflowStats,
  exportJsonBackup,
  initWorkflowStorage,
} from './services/workflowStorage'
import { replayWorkflow, findSimilarWorkflow } from './services/workflowReplay'
import { pruneStaleWorkflows, generateWorkflowReport, optimizeAfterReplay } from './services/workflowOptimizer'

export function setupWorkflowIPC(): void {
  runWorkflowMigration()
  initWorkflowStorage()

  ipcMain.handle('workflow:saveRecording', (_event, recording) => {
    try {
      saveWorkflowRecording(recording)
      return { success: true }
    } catch (err) {
      console.error('[ipc-workflow] saveRecording error:', err)
      return { success: false, error: String(err) }
    }
  })

  ipcMain.handle('workflow:getLibrary', () => {
    return getAllWorkflowRecordings()
  })

  ipcMain.handle('workflow:deleteRecording', (_event, id: string) => {
    deleteWorkflowRecording(id)
    return { success: true }
  })

  ipcMain.handle('workflow:findSimilar', (_event, task: string, url: string) => {
    return findSimilarWorkflow(task, url)
  })

  ipcMain.handle('workflow:replay', async (_event, id: string) => {
    const w = getWorkflowRecording(id)
    if (!w) return { success: false, failureReason: 'Workflow not found', workflowId: id, stepsCompleted: 0, stepsFailed: 0, latencyMs: 0 }

    const result = await replayWorkflow(w)
    updateWorkflowStats(id, result.success, result.latencyMs)
    if (result.success) {
      optimizeAfterReplay(id).catch(err => console.error('[ipc-workflow] optimizeAfterReplay error:', err))
    }
    return result
  })

  ipcMain.handle('workflow:pruneStale', () => {
    return pruneStaleWorkflows()
  })

  ipcMain.handle('workflow:report', () => {
    return generateWorkflowReport()
  })

  ipcMain.handle('workflow:exportBackup', () => {
    exportJsonBackup()
    return { success: true }
  })
}
