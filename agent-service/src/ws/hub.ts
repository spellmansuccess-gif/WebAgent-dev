import type { SocketStream } from '@fastify/websocket'
import type { WebSocket } from 'ws'
import type { Sender } from '../../../electron/services/sender'

const clients = new Set<WebSocket>()

/** Register a raw WebSocket connection. */
export function registerClient(ws: WebSocket): void {
  clients.add(ws)
  ws.on('close', () => clients.delete(ws))
}

/** Register from a v8 SocketStream (connection.socket). */
export function registerStream(connection: SocketStream): void {
  registerClient(connection.socket)
}

export function broadcast(channel: string, ...args: unknown[]): void {
  const data = JSON.stringify({ channel, args })
  for (const client of clients) {
    if (client.readyState === 1 /* OPEN */) {
      client.send(data)
    }
  }
}

/** Create a Sender that broadcasts events to all connected WS clients. */
export function makeBroadcastSender(): Sender {
  return {
    send(channel, ...args) {
      broadcast(channel, ...args)
    },
  }
}
