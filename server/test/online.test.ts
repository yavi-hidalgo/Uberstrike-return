// Pruebas del juego en línea: cuentas, sesiones, estadísticas, amigos, invitaciones y salas privadas.
// Levantan el servidor completo (partidas + API) con una carpeta de datos temporal.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { matchMaker, type Server } from "@colyseus/core";
import { Client, type Room } from "colyseus.js";
import { Cuentas, usarCuentas, weekId } from "../src/cuentas";
import { crearServidor } from "../src/app";
import type { EmpezarSala, EstadoSala } from "../../shared/src/online";

const PORT = 3000 + Math.floor(Math.random() * 300);
const BASE = `http://localhost:${PORT}`;
const dir = mkdtempSync(join(tmpdir(), "neon-cuentas-"));
let db: Cuentas;
let server: Server;

before(async () => {
  db = new Cuentas(dir);
  usarCuentas(db);
  server = crearServidor();
  await server.listen(PORT);
});

after(async () => {
  await server.gracefullyShutdown(false);
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function api(path: string, opts: { token?: string; body?: unknown } = {}): Promise<{ status: number; data: any }> {
  const res = await fetch(`${BASE}/api/${path}`, {
    method: opts.body !== undefined ? "POST" : "GET",
    headers: { "Content-Type": "application/json", ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}) },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  return { status: res.status, data: await res.json() };
}

async function cuenta(usuario: string, clave = "secreta123"): Promise<{ token: string; codigo: string }> {
  const r = await api("registro", { body: { usuario, clave } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data;
}

function collect(room: Room, types: string[]) {
  const ev: Record<string, any[]> = {};
  for (const t of types) { ev[t] = []; room.onMessage(t, (m) => ev[t].push(m)); }
  room.onMessage("ping", (m) => room.send("pong", m));
  return ev;
}

test("crear cuenta: valida el usuario y la contraseña, y no repite nombres", async () => {
  const ok = await cuenta("Nova");
  assert.ok(ok.token.length > 30);
  assert.match(ok.codigo, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal((await api("registro", { body: { usuario: "nova", clave: "otraclave1" } })).status, 400, "sin distinguir mayúsculas");
  assert.equal((await api("registro", { body: { usuario: "a b", clave: "secreta123" } })).status, 400);
  assert.equal((await api("registro", { body: { usuario: "Corto", clave: "1234567" } })).status, 400);
  assert.equal((await api("registro", { body: { usuario: "BOT_Rayo", clave: "secreta123" } })).status, 400, "nombres de bot reservados");
  // la contraseña y el código no se guardan en claro
  db.flush();
  const file = readFileSync(join(dir, "cuentas.json"), "utf8");
  assert.ok(!file.includes("secreta123") && !file.includes(ok.codigo) && !file.includes(ok.token));
});

test("entrar, perfil, salir y recuperar la contraseña con el código", async () => {
  const { codigo } = await cuenta("Lupe");
  assert.equal((await api("entrar", { body: { usuario: "Lupe", clave: "mal" } })).status, 400);
  const login = await api("entrar", { body: { usuario: "lupe", clave: "secreta123" } });
  assert.equal(login.status, 200);
  assert.equal(login.data.name, "Lupe");
  const perfil = await api("perfil", { token: login.data.token });
  assert.equal(perfil.data.name, "Lupe");
  assert.equal(perfil.data.level, 1);
  assert.equal((await api("perfil")).status, 401);
  await api("salir", { token: login.data.token, body: {} });
  assert.equal((await api("perfil", { token: login.data.token })).status, 401, "la sesión cerrada ya no vale");

  assert.equal((await api("recuperar", { body: { usuario: "Lupe", codigo: "AAAA-BBBB-CCCC", clave: "nuevaclave1" } })).status, 400);
  const rec = await api("recuperar", { body: { usuario: "Lupe", codigo: codigo.toLowerCase(), clave: "nuevaclave1" } });
  assert.equal(rec.status, 200, JSON.stringify(rec.data));
  assert.notEqual(rec.data.codigo, codigo, "da un código nuevo");
  assert.equal((await api("entrar", { body: { usuario: "Lupe", clave: "secreta123" } })).status, 400, "la contraseña vieja ya no vale");
  assert.equal((await api("entrar", { body: { usuario: "Lupe", clave: "nuevaclave1" } })).status, 200);
  assert.equal((await api("recuperar", { body: { usuario: "Lupe", codigo, clave: "otraclave22" } })).status, 400, "el código viejo ya no vale");
});

test("en la partida: la cuenta juega con su nombre y un invitado no puede usarlo", async () => {
  const { token } = await cuenta("Tito_77");
  const a = await new Client(`ws://localhost:${PORT}`).create("arena", { name: "Otro", token, map: "factory" });
  const b = await new Client(`ws://localhost:${PORT}`).joinById(a.roomId, { name: "tito_77" });
  const ev = collect(b, ["roster"]);
  await sleep(250);
  const names = ev.roster.at(-1).players.map((p: any) => p.name).sort();
  assert.ok(names.includes("Tito_77"), names.join());
  assert.ok(names.some((n: string) => /^Invitado\d+$/.test(n)), names.join());
  await a.leave();
  await b.leave();
});

test("estadísticas: al terminar la partida se suman a la cuenta y al ranking", async () => {
  const { token } = await cuenta("Rayo");
  const room = await new Client(`ws://localhost:${PORT}`).create("arena", { name: "Rayo", token, map: "factory", bots: 2 });
  await sleep(200);
  const sr: any = matchMaker.getLocalRoomById(room.roomId);
  const p: any = sr.players.get(room.sessionId);
  p.kills = 5; p.botKills = 5; p.deaths = 2; p.bestStreak = 4; p.weaponKills = { [p.loadout[0]]: 2, "778d3dfe4c": 3 }; // la katana ya no está en el juego: no puede ser la favorita
  sr.endRound(p);
  const perfil = (await api("perfil", { token })).data;
  assert.equal(perfil.games, 1);
  assert.equal(perfil.wins, 1);
  assert.equal(perfil.kills, 5);
  assert.equal(perfil.deaths, 2);
  assert.equal(perfil.bestStreak, 4);
  assert.equal(perfil.favWeapon, p.loadout[0]);
  assert.equal(perfil.recent[0].place, 1);
  assert.equal(perfil.xp, 20 + 50 + 100);
  // bajas a bots y una victoria sin otra persona: no dan puntos de ranking
  const rk = (await api("ranking?periodo=semana", { token })).data;
  assert.equal(rk.me.points, 0);
  assert.equal(rk.me.name, "Rayo");
  // la pantalla final no vuelve a sumar si se va
  await room.leave();
  await sleep(100);
  assert.equal((await api("perfil", { token })).data.games, 1);
  assert.match(weekId(Date.UTC(2026, 11, 19)), /^2026-W51$/);
});

test("amigos: solicitud, aceptar, presencia e invitación", async () => {
  const a = await cuenta("Kira_9");
  const b = await cuenta("Mako");
  assert.equal((await api("amigos/solicitar", { token: a.token, body: { usuario: "nadie_x" } })).status, 400);
  assert.equal((await api("amigos/solicitar", { token: a.token, body: { usuario: "mako" } })).data.result, "enviada");
  const pend = (await api("amigos", { token: b.token })).data;
  assert.deepEqual(pend.requests, ["Kira_9"]);
  assert.equal((await api("estado", { token: b.token })).data.solicitudes, 1);
  assert.equal((await api("amigos/aceptar", { token: b.token, body: { usuario: "Kira_9" } })).status, 200);
  let fa = (await api("amigos", { token: a.token })).data.friends;
  assert.equal(fa[0].name, "Mako");
  // Mako consulta su estado (está en el menú) y luego entra a una partida
  await api("estado?c=pestana-mako", { token: b.token });
  fa = (await api("amigos", { token: a.token })).data.friends;
  assert.equal(fa[0].state, "on");
  const room = await new Client(`ws://localhost:${PORT}`).create("arena", { token: b.token, map: "castillo" });
  await sleep(150);
  fa = (await api("amigos", { token: a.token })).data.friends;
  assert.equal(fa[0].state, "play");
  assert.equal(fa[0].map, "castillo");
  assert.equal(fa[0].join.roomId, room.roomId);
  // Mako invita a Kira a su partida
  assert.equal((await api("invitar", { token: b.token, body: { usuario: "Kira_9" } })).status, 200);
  const st = (await api("estado", { token: a.token })).data;
  assert.equal(st.amigos, 1);
  assert.equal(st.invitaciones[0].from, "Mako");
  assert.equal(st.invitaciones[0].roomId, room.roomId);
  // no se puede invitar a quien no es tu amigo
  assert.equal((await api("invitar", { token: b.token, body: { usuario: "Nova" } })).status, 400);
  await room.leave();
});

test("sala privada: código, anfitrión, ajustes y «Empezar» llevan a una partida privada", async () => {
  const host = await cuenta("Zeta");
  const c1 = new Client(`ws://localhost:${PORT}`), c2 = new Client(`ws://localhost:${PORT}`);
  const lobby = await c1.create("sala", { token: host.token, map: "castillo", bots: 2 });
  const ev1 = collect(lobby, ["estado", "empezar"]);
  await sleep(150);
  const code = ev1.estado.at(-1).code as string;
  assert.match(code, /^[A-Z2-9]{6}$/);
  const dest = (await api(`codigo/${code.toLowerCase()}`)).data;
  assert.equal(dest.tipo, "sala");
  const guest = await c2.joinById(dest.roomId, { name: "Amigo" });
  const ev2 = collect(guest, ["estado", "empezar"]);
  await sleep(150);
  let st: EstadoSala = ev2.estado.at(-1);
  assert.equal(st.members.length, 2);
  assert.equal(st.host, lobby.sessionId);
  // solo el anfitrión cambia los ajustes
  guest.send("ajustes", { map: "factory" });
  lobby.send("ajustes", { map: "islas", minutes: 5, bots: 3 });
  await sleep(150);
  st = ev2.estado.at(-1);
  assert.equal(st.map, "islas");
  assert.equal(st.minutes, 5);
  assert.equal(st.bots, 3);
  guest.send("empezar");
  await sleep(100);
  assert.equal(ev2.empezar.length, 0, "el invitado no puede empezar");
  lobby.send("empezar");
  await sleep(250);
  const go: EmpezarSala = ev2.empezar.at(-1);
  assert.equal(go.map, "islas");
  assert.equal((await api(`codigo/${code}`)).data.roomId, go.roomId, "el código ya lleva a la partida");
  // la partida privada no sale en la lista pública y no hace caso a los bots que pida quien entra
  const lista = (await api("partidas")).data;
  assert.ok(!lista.rooms.some((r: any) => r.roomId === go.roomId));
  await lobby.leave(); await guest.leave();
  const g = await new Client(`ws://localhost:${PORT}`).joinById(go.roomId, { name: "Amigo", bots: 8, map: "islas" });
  const evg = collect(g, ["welcome", "roster"]);
  await sleep(250);
  const roster = evg.roster.at(-1);
  assert.equal(roster.players.filter((p: any) => p.bot).length, 3);
  assert.ok(roster.timeLeft > 4 * 60_000 && roster.timeLeft <= 5 * 60_000);
  // con el tiempo agotado gana quien va primero
  const sr: any = matchMaker.getLocalRoomById(go.roomId);
  sr.roundStartedAt -= 5 * 60_000;
  await sleep(150);
  assert.ok(sr.intermissionUntil > 0, "terminó por tiempo");
  await g.leave();
});

test("una partida no puede hacerse privada sin el pase de la sala", async () => {
  const room = await new Client(`ws://localhost:${PORT}`).create("arena", { name: "X", map: "hipercubo", pase: "inventado" });
  await sleep(150);
  const lista = (await api("partidas")).data;
  const mine = lista.rooms.find((r: any) => r.roomId === room.roomId);
  assert.ok(mine, "sale en la lista pública");
  assert.equal(mine.map, "hipercubo");
  assert.equal(mine.players, 1);
  await room.leave();
});

test("demasiados intentos de contraseña desde la misma conexión se frenan", async () => {
  let last = 0;
  for (let i = 0; i < 12; i++) last = (await api("entrar", { body: { usuario: "Nova", clave: `mal${i}xxxx` } })).status;
  assert.equal(last, 429);
});
