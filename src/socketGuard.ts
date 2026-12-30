import { WebSocket } from "ws";

/**
 * When discord.js gives up on a connection that is still opening, it stops listening for errors on
 * it. If that connection then fails, as it does when the network drops, Node would stop the whole
 * bot. discord.js has already started a new connection by then, so the old error only needs logging.
 */
export function ignoreAbandonedSockets(): void {
  const emit = WebSocket.prototype.emit;
  WebSocket.prototype.emit = function (this: WebSocket, event: string | symbol, ...args: unknown[]) {
    if (event === "error" && this.listenerCount("error") === 0) {
      console.warn("[discord] an abandoned connection failed:", (args[0] as Error | undefined)?.message);
      return false;
    }
    return Reflect.apply(emit, this, [event, ...args]) as boolean;
  } as typeof emit;
}
