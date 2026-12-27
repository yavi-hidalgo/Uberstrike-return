// Modos de juego: Todos contra todos, Colaborativo (personas contra bots) y Entrenamiento (una persona sola).
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join as ruta } from "node:path";
import { matchMaker, type Server } from "@colyseus/core";
import { Client, type Room } from "colyseus.js";
import { crearServidor } from "../src/app";
import { Cuentas, usarCuentas } from "../src/cuentas";
import { DT, KEY } from "../../shared/src/constants";
import { MAPS } from "../../shared/src/maps";
import { MODOS, cupo, modoDe } from "../../shared/src/modos";
import type { RosterMsg, SnapshotMsg } from "../../shared/src/protocol";
import type { EstadoSala, Partidas } from "../../shared/src/online";

const PORT = 3300 + Math.floor(Math.random() * 300);
let server: Server, dir: string, db: Cuentas;
before(async () => {
  dir = mkdtempSync(ruta(tmpdir(), "modos-"));
  usarCuentas((db = new Cuentas(dir)));
  server = crearServidor();
  await server.listen(PORT);
});
after(async () => { await server.gracefullyShutdown(false); rmSync(dir, { recursive: true, force: true }); });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
interface Yo { room: Room; id: number; modo: string; snap: SnapshotMsg | null; roster: RosterMsg | null; hits: any[]; kills: any[] }
async function entra(opts: Record<string, unknown>, roomId?: string): Promise<Yo> {
  const c = new Client(`ws://localhost:${PORT}`);
  const room = roomId ? await c.joinById(roomId, opts) : await c.joinOrCreate("arena", { map: "observatory", ...opts });
  const yo: Yo = { room, id: 0, modo: "", snap: null, roster: null, hits: [], kills: [] };
  room.onMessage("welcome", (m) => { yo.id = m.id; yo.modo = m.modo; });
  room.onMessage("snap", (m) => (yo.snap = m));
  room.onMessage("roster", (m) => (yo.roster = m));
  room.onMessage("hit", (m) => yo.hits.push(m));
  room.onMessage("kill", (m) => yo.kills.push(m));
  for (const t of ["ping", "shot", "damaged", "picked", "pickups", "proj", "boom", "swing"]) room.onMessage(t, () => {});
  await sleep(150);
  return yo;
}
const sala = (y: Yo): any => matchMaker.getLocalRoomById(y.room.roomId);
const jugador = (y: Yo): any => sala(y).players.get(y.room.sessionId);
const bots = (y: Yo): any[] => [...sala(y).players.values()].filter((p: any) => p.bot);
/** Pone a `a` y `b` cara a cara en campo abierto (los bots quietos, para que no se muevan de ahí). */
function enfrenta(a: any, b: any) {
  Object.assign(a.move, { x: -27, y: 0, z: -12, vy: 0, onGround: true });
  Object.assign(b.move, { x: -27, y: 0, z: -4, vy: 0, onGround: true });
}
async function dispara(y: Yo, ticks: number, keys: number = KEY.FIRE) {
  let seq = jugador(y).lastSeq + 1;
  for (let i = 0; i < ticks; i++) { y.room.send("input", { seq: seq++, keys, yaw: Math.PI, pitch: -0.02 }); await sleep(DT * 1000); }
  await sleep(120);
}

test("modos: cuántas personas caben en cada uno", () => {
  assert.deepEqual(MODOS.map((m) => cupo(m, MAPS.castillo)), [16, 4, 1]);
  assert.equal(cupo(modoDe("todos"), MAPS.factory), 12);
  assert.equal(modoDe("inventado").id, "todos");
});

test("cada modo tiene su propia partida en el mismo mapa", async () => {
  const a = await entra({ name: "A", modo: "todos" }), b = await entra({ name: "B", modo: "junto" }), c = await entra({ name: "C", modo: "junto" });
  assert.notEqual(a.room.roomId, b.room.roomId);
  assert.equal(b.room.roomId, c.room.roomId);
  assert.deepEqual([a.modo, b.modo], ["todos", "junto"]);
  assert.equal(a.roster!.fragLimit, 20);
  const lista = (await (await fetch(`http://localhost:${PORT}/api/partidas`)).json()) as Partidas;
  const mia = lista.rooms.find((r) => r.roomId === b.room.roomId)!;
  assert.deepEqual([mia.modo, mia.players, mia.max], ["junto", 2, 4]);
  await Promise.all([a, b, c].map((y) => y.room.leave()));
});

test("Colaborativo: caben cuatro; la quinta persona va a otra partida", async () => {
  const cinco: Yo[] = [];
  for (let i = 0; i < 5; i++) cinco.push(await entra({ name: `P${i}`, modo: "junto", bots: 1 }));
  assert.equal(new Set(cinco.slice(0, 4).map((y) => y.room.roomId)).size, 1);
  assert.notEqual(cinco[4].room.roomId, cinco[0].room.roomId);
  await Promise.all(cinco.map((y) => y.room.leave()));
});

test("Colaborativo: entre compañeros no hay daño, a los bots sí, y se ven siempre", async () => {
  const a = await entra({ name: "A", modo: "junto", bots: 0 }), b = await entra({ name: "B", modo: "junto", bots: 0 });
  assert.equal(bots(a).length, 1, "siempre hay al menos un bot");
  const bot = bots(a)[0], pa = jugador(a), pb = jugador(b);
  bot.bot.think = () => ({ seq: 0, keys: 0, yaw: 0, pitch: 0 });
  enfrenta(pa, pb);
  Object.assign(bot.move, { x: 20, y: 0, z: 20 });
  await sleep(500);
  await dispara(a, 30);
  assert.equal(pb.hp, 100, "el compañero no pierde vida");
  assert.equal(a.hits.length, 0);
  // con la hoja y con una explosión tampoco
  await dispara(a, 14, KEY.WEAPON3);
  Object.assign(pa.move, { x: -27, y: 0, z: -5.5 });
  await dispara(a, 20);
  sala(a).explode({ id: 1, owner: pa, slot: 0, w: { damage: 90, projectile: { splash: 80, radius: 4 } } }, pb.move.x, 1, pb.move.z, pb, 0, 1, 0);
  assert.equal(pb.hp, 100);
  // detrás de una pared, el compañero sigue llegando y un rival no
  const pared = MAPS.observatory.boxes.find((o) => o.max[1] > 3 && o.max[0] - o.min[0] > 4 && o.min[1] < 0.5)!;
  Object.assign(pa.move, { x: (pared.min[0] + pared.max[0]) / 2, y: 0, z: pared.max[2] + 6, vx: 0, vz: 0 });
  Object.assign(pb.move, { x: pa.move.x, y: 0, z: pared.min[2] - 6, vx: 0, vz: 0 });
  await sleep(900);
  assert.ok(a.snap!.others.some((o) => o[0] === b.id), "el compañero se ve siempre");
  // al bot sí se le hace daño, y su baja es del equipo
  enfrenta(pa, bot);
  await dispara(a, 14, KEY.WEAPON1);
  await dispara(a, 60);
  assert.ok(a.hits.some((h) => h.victim === bot.id), "al bot sí le da");
  assert.equal(a.roster!.equipos!.personas, pa.kills);
  assert.ok(pa.kills >= 1);
  await Promise.all([a, b].map((y) => y.room.leave()));
});

test("Colaborativo: los bots no se atacan entre ellos y gana el primer equipo que llega a 30", async () => {
  const cuenta = await db.register("Coopera", "clave12345");
  const a = await entra({ token: cuenta.token, modo: "junto", bots: 4 });
  const s = sala(a), pa = jugador(a), [b1, b2] = bots(a);
  assert.ok(s.aliados(b1, b2) && !s.aliados(b1, pa));
  s.applyDamage(b1, pa, 500, false);
  assert.deepEqual(s.equipos, { personas: 0, bots: 1 });
  s.equipos.personas = modoDe("junto").limite - 1;
  b1.alive = true; b1.hp = 100;
  s.applyDamage(pa, b1, 500, false);
  await sleep(150);
  assert.equal(a.roster!.gana, "personas");
  assert.equal(a.roster!.winner, "Tu equipo");
  assert.equal(a.roster!.winnerId, null);
  assert.deepEqual(a.roster!.equipos, { personas: 30, bots: 1 });
  assert.ok(a.roster!.intermission > 0);
  // se guarda como victoria, pero sin puntos de ranking (eran bots)
  const acc = db.session(cuenta.token)!;
  assert.equal(db.profile(acc).wins, 1);
  assert.equal(db.profile(acc).recent[0].place, 1);
  assert.equal(db.ranking("siempre", acc).me?.points ?? 0, 0);
  s.startRound();
  assert.deepEqual(s.equipos, { personas: 0, bots: 0 });
  await a.room.leave();
});

test("Entrenamiento: una persona sola, los bots no atacan y la partida no termina ni cuenta", async () => {
  const cuenta = await db.register("Practica", "clave12345");
  const a = await entra({ token: cuenta.token, modo: "entrena", bots: 3 }), b = await entra({ name: "Otro", modo: "entrena", bots: 0 });
  assert.notEqual(a.room.roomId, b.room.roomId, "cada quien en la suya");
  await assert.rejects(entra({ name: "Colado" }, a.room.roomId), "no se puede entrar a la de otro");
  assert.equal(bots(a).length, 3);
  assert.equal(bots(b).length, 0);
  assert.equal(a.roster!.fragLimit, 0);
  const lista = (await (await fetch(`http://localhost:${PORT}/api/partidas`)).json()) as Partidas;
  assert.ok(!lista.rooms.some((r) => r.roomId === a.room.roomId), "no sale en la lista pública");
  // con los bots encima, nadie dispara
  const s = sala(a), pa = jugador(a);
  for (const k of bots(a)) Object.assign(k.move, { x: pa.move.x + 5, y: pa.move.y, z: pa.move.z });
  await sleep(2500);
  assert.equal(pa.hp, 100);
  assert.ok(bots(a).every((k) => k.shots === 0));
  // muchas bajas y sigue
  for (let i = 0; i < 40; i++) { const k = bots(a)[0]; k.alive = true; k.hp = 100; s.applyDamage(pa, k, 500, false); }
  await sleep(150);
  assert.equal(pa.kills, 40);
  assert.equal(a.roster!.intermission, 0);
  await a.room.leave(); await b.room.leave();
  await sleep(150);
  assert.equal(db.profile(db.session(cuenta.token)!).games, 0);
});

test("sala privada: se puede elegir Colaborativo (hasta 4) y no Entrenamiento", async () => {
  const c = new Client(`ws://localhost:${PORT}`), host = await c.create("sala", { name: "Ana", map: "castillo", modo: "junto", bots: 0 });
  let st: EstadoSala | null = null, error = "", empieza: any = null;
  host.onMessage("estado", (m) => (st = m)); host.onMessage("error", (m) => (error = m)); host.onMessage("empezar", (m) => (empieza = m));
  await sleep(150);
  assert.deepEqual([st!.modo, st!.max, st!.bots], ["junto", 4, 1]);
  host.send("ajustes", { modo: "entrena" });
  await sleep(100);
  assert.equal(st!.modo, "junto");
  host.send("ajustes", { modo: "todos", bots: 0 });
  await sleep(100);
  assert.deepEqual([st!.modo, st!.max, st!.bots], ["todos", 16, 0]);
  const otros: Room[] = [];
  for (let i = 0; i < 4; i++) { const r = await c.joinById(host.roomId, { name: `I${i}` }); r.onMessage("*", () => {}); otros.push(r); }
  host.send("ajustes", { modo: "junto" });
  await sleep(100);
  assert.equal(st!.modo, "todos", "son cinco: no caben");
  assert.match(error, /caben 4/);
  await otros.pop()!.leave();
  await sleep(100);
  host.send("ajustes", { modo: "junto" });
  await sleep(100);
  assert.equal(st!.modo, "junto");
  await assert.rejects(c.joinById(host.roomId, { name: "Tarde" }), "con cuatro ya está llena");
  host.send("empezar");
  await sleep(300);
  const s: any = matchMaker.getLocalRoomById(empieza.roomId);
  assert.equal(s.modo.id, "junto");
  assert.equal(s.maxClients, 4);
  await Promise.all([host, ...otros].map((r) => r.leave().catch(() => {})));
});
