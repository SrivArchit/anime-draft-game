import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';

export function createSocketServer(httpServer: HttpServer) {
  const io = new Server(httpServer, {
    // Socket.IO's defaults can take 45 seconds to notice a lost connection.
    // These notice it within 10, which the 10-second reconnect rule depends on.
    pingInterval: 5_000,
    pingTimeout: 5_000,
    // No game message comes near 10 KB. The default limit is 1 MB.
    maxHttpBufferSize: 10_000,
  });

  // Room and game events arrive in Phase 4.
  io.on('connection', (socket) => {
    console.log(`Socket connected: ${socket.id}`);
    socket.on('disconnect', (reason) => console.log(`Socket disconnected: ${socket.id} (${reason})`));
  });

  return io;
}
