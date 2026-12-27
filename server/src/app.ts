// Servidor completo: partidas (WebSocket) y la API de cuentas (HTTP) en el mismo puerto.
import { createServer } from "node:http";
import { Server } from "@colyseus/core";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { ArenaRoom } from "./ArenaRoom";
import { SalaRoom } from "./SalaRoom";
import { apiHandler } from "./api";
import { cuentas } from "./cuentas";

export function crearServidor(): Server {
  const http = createServer((req, res) => {
    if (apiHandler(req, res)) return;
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Neonstrike");
  });
  const gameServer = new Server({
    transport: new WebSocketTransport({
      server: http,
      pingInterval: 5000,
      pingMaxRetries: 3,
      maxPayload: 4 * 1024, // ningún mensaje legítimo del cliente pesa más de esto
    }),
  });
  // Una partida pública distinta por mapa y modo: quien elige la fábrica no cae en la estación
  gameServer.define("arena", ArenaRoom).filterBy(["map", "modo"]);
  // Salas privadas (sala de espera con código)
  gameServer.define("sala", SalaRoom);
  // al apagar o reiniciar, lo pendiente de las cuentas se guarda antes de salir
  gameServer.onShutdown(() => cuentas().flush());
  return gameServer;
}
