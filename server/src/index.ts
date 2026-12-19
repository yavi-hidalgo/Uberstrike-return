import { crearServidor } from "./app";

const port = Number(process.env.PORT ?? 2567);
// En un VPS el servidor escucha solo dentro de la máquina (HOST=127.0.0.1): desde fuera se entra por Caddy
const host = process.env.HOST || undefined;

crearServidor().listen(port, host).then(() => {
  console.log(`Servidor de juego escuchando en ws://${host ?? "localhost"}:${port}`);
});
