import { MAPS } from "../../shared/src/maps";
import { crearServidor } from "./app";
import { rutasDe } from "./tactica";

const port = Number(process.env.PORT ?? 2567);
// En un VPS el servidor escucha solo dentro de la máquina (HOST=127.0.0.1): desde fuera se entra por Caddy
const host = process.env.HOST || undefined;

crearServidor().listen(port, host).then(async () => {
  console.log(`Servidor de juego escuchando en ws://${host ?? "localhost"}:${port}`);
  // las rutas de los bots se calculan al arrancar (medio segundo) y no al crear la primera sala, con gente jugando
  for (const m of Object.values(MAPS)) { await m.carga?.(); if (m.zonas) rutasDe(m); }
});
