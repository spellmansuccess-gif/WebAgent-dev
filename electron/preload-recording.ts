import { contextBridge, ipcRenderer } from 'electron'

const recordingApi = {
  startRecording: (task: string, url: string) =>
    ipcRenderer.invoke('recording:start', { task, url }),

  stopRecording: (sessionId: string) =>
    ipcRenderer.invoke('recording:stop', { sessionId }),

  discardRecording: (sessionId: string) =>
    ipcRenderer.invoke('recording:discard', { sessionId }),

  getSteps: (sessionId: string) =>
    ipcRenderer.invoke('recording:getSteps', { sessionId }),

  updateSteps: (sessionId: string, steps: unknown[]) =>
    ipcRenderer.invoke('recording:updateSteps', { sessionId, steps }),

  saveRecording: (recording: unknown) =>
    ipcRenderer.invoke('recording:save', { recording }),

  onStep: (cb: (step: unknown) => void) => {
    ipcRenderer.on('recording:step', (_e, step) => cb(step))
  },

  offStepListener: () => {
    ipcRenderer.removeAllListeners('recording:step')
  },
}

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('recordingApi', recordingApi)
  } catch (e) {
    console.error('[preload-recording] contextBridge error:', e)
  }
} else {
  window.recordingApi = recordingApi
}
