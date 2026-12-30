import { createServer, type AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { ignoreAbandonedSockets } from "../src/socketGuard.js";

// Accepts connections, then drops them before the WebSocket has opened.
const server = createServer((socket) => void setTimeout(() => socket.resetAndDestroy(), 20));
const original = WebSocket.prototype.emit;
let url = "";
beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`;
  ignoreAbandonedSockets();
});
afterAll(() => {
  WebSocket.prototype.emit = original;
  server.close();
});

it("survives the network dropping on a connection discord.js has given up on", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const socket = new WebSocket(url);
  socket.onerror = () => {};
  socket.onerror = null; // what @discordjs/ws does when it destroys a shard
  await new Promise((resolve) => socket.on("close", resolve));
  expect(warn).toHaveBeenCalledWith(expect.stringContaining("abandoned"), expect.any(String));
  warn.mockRestore();
});

it("still reports errors on connections in use", async () => {
  const socket = new WebSocket(url);
  const error = await new Promise<Error>((resolve) => (socket.onerror = (e) => resolve(e.error as Error)));
  expect(error).toBeInstanceOf(Error);
});
