import type { IpcMainInvokeEvent } from 'electron'

/**
 * Transport-agnostic message emitter.
 * Wraps either Electron IPC or WebSocket broadcasts so that service functions
 * don't depend on Electron types.
 */
export interface Sender {
  send(channel: string, ...args: unknown[]): void
}

/** Wrap an IpcMainInvokeEvent as a Sender. */
export function makeIpcSender(event: IpcMainInvokeEvent): Sender {
  return {
    send(channel, ...args) {
      if (!event.sender.isDestroyed()) event.sender.send(channel, ...args)
    },
  }
}
