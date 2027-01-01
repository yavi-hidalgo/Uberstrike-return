// Dominio de Zonas: equipos rojo y azul, captura de las cinco zonas, puntos, final de la partida y bots que la juegan.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join as ruta } from "node:path";
import { matchMaker, type Server } from "@colyseus/core";
import { Client, type Room } from "colyseus.js";
import { crearServidor } from "../src/app";
import { Cuentas, usarCuentas } from "../src/cuentas";
import { Dominio } from "../src/dominio";
import { MAPS, mapById } from "../../shared/src/maps";
import { MODOS, QUITAR_S, TOMAR_S, cupo, modoDe, modoEn, seJuega, textoModo, topeBots } from "../../shared/src/modos";
import type { RosterMsg, SnapshotMsg, ZonaMsg, ZonasMsg } from "../../shared/src/protocol";
import type { EstadoSala } from "../../shared/src/online";

const PORT = 3700 + Math.floor(Math.random() * 300);
let server: Server, dir: string, db: Cuentas;
before(async () => {
  dir = mkdtempSync(ruta(tmpdir(), "zonas-"));
  usarCuentas((db = new Cuentas(dir)));
  server = crearServidor();
  await server.listen(PORT);
});
after(async () => { await server.gracefullyShutdown(false); rmSync(dir, { recursive: true, force: true }); });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
interface Yo { room: Room; id: number; modo: string; snap: SnapshotMsg | null; roster: RosterMsg | null; zonas: ZonasMsg | null; cambios: ZonaMsg[] }
function escucha(room: Room): Yo {
  const yo: Yo = { room, id: 0, modo: "", snap: null, roster: null, zonas: null, cambios: [] };
  room.onMessage("welcome", (m) => { yo.id = m.id; yo.modo = m.modo; });
  room.onMessage("snap", (m) => (yo.snap = m));
  room.onMessage("roster", (m) => (yo.roster = m));
  room.onMessage("zonas", (m) => (yo.zonas = m));
  room.onMessage("zona", (m) => yo.cambios.push(m));
  for (const t of ["ping", "shot", "damaged", "picked", "pickups", "swing", "hit", "kill"]) room.onMessage(t, () => {});
  return yo;
}
async function entra(opts: Record<string, unknown>): Promise<Yo> {
  const yo = escucha(await new Client(`ws://localhost:${PORT}`).joinOrCreate("arena", { map: "frontier", modo: "zonas", ...opts }));
  await sleep(150);
  return yo;
}
const sala = (y: Yo): any => matchMaker.getLocalRoomById(y.room.roomId);
const jugador = (y: Yo): any => sala(y).players.get(y.room.sessionId);
const todos = (y: Yo): any[] => [...sala(y).players.values()];
const bots = (y: Yo): any[] => todos(y).filter((p: any) => p.bot);
/** Los bots se quedan quietos. */
const congela = (y: Yo) => { for (const b of bots(y)) b.bot.think = () => ({ seq: 0, keys: 0, yaw: 0, pitch: 0 }); };

const defs = mapById("frontier").zonas!;
const gente = (...l: [number, 0 | 1, number][]) => l.map(([id, equipo, z]) => ({ id, equipo, alive: true, move: { x: defs[z].x, y: defs[z].y, z: defs[z].z } }));
/** Segundos hasta que la zona `z` cambia a `dueno`. */
function tarda(d: Dominio, quien: ReturnType<typeof gente>, z: number, dueno: 0 | 1): number {
  for (let t = 0; t < 60; t += 0.1) { d.avanza(0.1, quien); if (d.zonas[z].dueno === dueno) return t; }
  return Infinity;
}

test("zonas: el modo solo se juega en los mapas con zonas: de a diez en Orbital Frontier y de a doce en Selva Profunda", () => {
  assert.equal(cupo(modoDe("zonas"), MAPS.frontier), 10);
  assert.ok(seJuega(modoDe("zonas"), MAPS.frontier) && !seJuega(modoDe("zonas"), MAPS.castillo) && !seJuega(modoDe("todos"), MAPS.frontier));
  assert.equal(modoEn("todos", MAPS.frontier).id, "zonas");
  assert.equal(modoEn("zonas", MAPS.castillo).id, "todos");
  assert.equal(topeBots(modoDe("zonas"), MAPS.frontier), 9);
  assert.deepEqual([cupo(modoDe("zonas"), MAPS.selva), topeBots(modoDe("zonas"), MAPS.selva), textoModo(modoDe("zonas"), MAPS.selva)], [12, 11, "6 contra 6: captura las zonas"]);
  assert.match(textoModo(modoDe("zonas"), MAPS.frontier), /^5 contra 5/);
  assert.ok(MODOS.every((m) => Object.values(MAPS).some((q) => seJuega(m, q))), "todos los modos tienen mapa");
});

test("zonas: tomar, quitar, disputar y volver", () => {
  const d = new Dominio(defs);
  assert.deepEqual(d.zonas.map((z) => z.dueno), [0, null, null, null, 1]);
  const solo = tarda(d, gente([1, 0, 2]), 2, 0);
  assert.ok(Math.abs(solo - TOMAR_S) < 0.3, `una persona tarda ${solo} s`);
  // el azul primero la quita y luego la toma
  const quita = tarda(d, gente([2, 1, 2]), 2, 1);
  assert.ok(Math.abs(quita - TOMAR_S - QUITAR_S) < 0.3, `quitarla tarda ${quita} s`);
  // entre tres se tarda la mitad; con más ya no mejora
  const tres = tarda(d, gente([1, 0, 3], [3, 0, 3], [4, 0, 3]), 3, 0);
  assert.ok(Math.abs(tres - TOMAR_S / 2) < 0.3, `entre tres tarda ${tres} s`);
  // disputada no avanza
  d.avanza(3, gente([1, 0, 1]));
  const v = d.zonas[1].v;
  for (let i = 0; i < 50; i++) d.avanza(0.1, gente([1, 0, 1], [2, 1, 1]));
  assert.equal(d.zonas[1].v, v);
  // vacía vuelve a ser de nadie; quien está muerto no cuenta
  for (let i = 0; i < 200; i++) d.avanza(0.1, gente([1, 0, 1]).map((p) => ({ ...p, alive: false })));
  assert.equal(d.zonas[1].v, 0);
  // por debajo del disco (otra altura) tampoco
  const abajo = gente([1, 0, 1]).map((p) => ({ ...p, move: { ...p.move, y: p.move.y - 8 } }));
  d.avanza(1, abajo);
  assert.deepEqual(d.zonas[1].dentro, [0, 0]);
});

test("zonas: cada zona da un punto cada tres segundos y desempata quien tiene más zonas", () => {
  const d = new Dominio(defs);
  for (let i = 0; i < 900; i++) d.avanza(1 / 30, []);
  assert.deepEqual(d.enteros, [10, 10]);
  assert.equal(d.lider(), null);
  d.zonas[2].dueno = 1; d.zonas[2].v = 1;
  assert.equal(d.lider(), 1, "con los mismos puntos gana quien tiene más zonas");
  for (let i = 0; i < 90; i++) d.avanza(1 / 30, []);
  assert.deepEqual(d.enteros, [11, 12]);
  d.reinicia();
  assert.deepEqual([d.enteros, d.zonas.map((z) => z.dueno)], [[0, 0], [0, null, null, null, 1]]);
});

test("zonas: los bots completan dos equipos de cinco y las personas se reparten", async () => {
  const a = await entra({ name: "A", bots: 0 });
  assert.equal(a.modo, "zonas");
  assert.equal(todos(a).length, 10);
  const por = (y: Yo, e: number, bot?: boolean) => todos(y).filter((p) => p.equipo === e && (bot === undefined || !!p.bot === bot)).length;
  assert.deepEqual([por(a, 0), por(a, 1)], [5, 5]);
  const b = await entra({ name: "B" }), c = await entra({ name: "C" }), d = await entra({ name: "D" });
  assert.equal(b.room.roomId, a.room.roomId);
  assert.notEqual(jugador(a).equipo, jugador(b).equipo, "el segundo va al otro equipo");
  assert.deepEqual([por(a, 0, false), por(a, 1, false), por(a, 0), por(a, 1)], [2, 2, 5, 5]);
  // cada quien aparece en el cuartel de su equipo, sin amontonarse
  for (const p of todos(a)) if (!p.bot) assert.ok(p.equipo === 0 ? p.move.x < -60 : p.move.x > 60);
  await b.room.leave(); await d.room.leave(); await sleep(150);
  assert.deepEqual([por(a, 0), por(a, 1)], [5, 5]);
  // al empezar la siguiente se reparten otra vez las personas
  sala(a).startRound();
  assert.deepEqual([por(a, 0, false), por(a, 1, false)], [1, 1]);
  assert.ok(a.roster!.players.every((p) => p.equipo === 0 || p.equipo === 1));
  await Promise.all([a, c].map((y) => y.room.leave()));
});

test("zonas: no hay fuego amigo, los compañeros se ven siempre y los rivales no", async () => {
  const a = await entra({ name: "A" });
  congela(a);
  const s = sala(a), pa = jugador(a), amigo = bots(a).find((b) => b.equipo === pa.equipo), rival = bots(a).find((b) => b.equipo !== pa.equipo);
  assert.ok(s.aliados(pa, amigo) && !s.aliados(pa, rival));
  await sleep(700);
  const ids = new Set(a.snap!.others.map((o) => o[0]));
  assert.ok(bots(a).filter((b) => b.equipo === pa.equipo).every((b) => ids.has(b.id)), "se ve a todo el equipo");
  assert.ok(!ids.has(rival.id), "el rival está en su cuartel, al otro lado del mapa");
  await a.room.leave();
});

test("zonas: se toma estando dentro, se avisa quién fue y gana el primero que llega a 500", async () => {
  const cuenta = await db.register("Zonera", "clave12345");
  const a = await entra({ token: cuenta.token });
  congela(a);
  const s = sala(a), pa = jugador(a), D = defs[3], e = pa.equipo;
  Object.assign(pa.move, { x: D.x + 4, y: D.y + 0.2, z: D.z + 2, vx: 0, vz: 0 });
  await sleep(1200);
  assert.ok(Math.abs(a.zonas!.z[3][1]) > 0.08 && Math.sign(a.zonas!.z[3][1]) === (e ? 1 : -1), "avanza hacia su equipo");
  assert.equal(a.zonas!.z[3][2 + e], 1);
  s.dominio.zonas[3].v = (e ? 1 : -1) * 0.97;
  await sleep(500);
  const mio = a.cambios.find((c) => c.zona === 3)!;
  assert.deepEqual([mio.dueno, mio.antes, mio.quien], [e, -1, [a.id]]);
  assert.equal(a.roster!.players.find((p) => p.id === a.id)!.capturas, 1);
  // llegar al límite termina la partida
  s.dominio.puntos[e] = modoDe("zonas").limite - 0.05;
  await sleep(500);
  assert.equal(a.roster!.ganaEquipo, e);
  assert.equal(a.roster!.winner, e ? "Equipo azul" : "Equipo rojo");
  assert.equal(a.roster!.puntos![e], 500);
  assert.ok(a.roster!.intermission > 0);
  const acc = db.session(cuenta.token)!;
  assert.deepEqual([db.profile(acc).wins, db.profile(acc).recent[0].map, db.profile(acc).recent[0].place], [1, "frontier", 1]);
  assert.equal(db.ranking("siempre", acc).me?.points ?? 0, 0, "solo contra bots no da puntos de ranking");
  s.startRound();
  await sleep(300);
  assert.deepEqual(a.zonas!.z.map((z) => z[0]), [0, -1, -1, -1, 1]);
  assert.ok(a.roster!.timeLeft! > 14 * 60_000, "dura 15 minutos como mucho");
  // al acabarse el tiempo gana quien tenga más puntos
  s.dominio.puntos[e ? 0 : 1] = 40;
  s.roundStartedAt = Date.now() - 15 * 60_000;
  await sleep(200);
  assert.equal(a.roster!.ganaEquipo, e ? 0 : 1);
  await a.room.leave();
});

for (const [mapa, n, suelo] of [["frontier", 10, 9], ["selva", 12, 0.5]] as const) test(`zonas: en ${mapa} los bots cruzan el mapa, toman zonas y pelean (dos minutos de partida)`, async () => {
  const a = await entra({ name: "Mira", map: mapa });
  assert.equal(todos(a).length, n);
  assert.deepEqual([0, 1].map((e) => todos(a).filter((p) => p.equipo === e).length), [n / 2, n / 2]);
  const s = sala(a), pa = jugador(a);
  Object.assign(pa.move, { y: 400 }); pa.alive = false; pa.respawnAt = Infinity; // solo mira
  clearTimeout(s.loopTimer); s.loopTimer = setTimeout(() => {}, 1e6);
  const ahora = Date.now, t0 = ahora();
  let extra = 0;
  Date.now = () => t0 + extra;
  const recorrido = new Map<number, number>(), antes = new Map<number, { x: number; z: number }>();
  let quietos = 0, medido = 0;
  const t = performance.now();
  try {
    for (let i = 0; i < 120 * 30; i++) {
      extra += 1000 / 30;
      s.update();
      if (i % 90 === 0) for (const b of bots(a)) {
        const q = antes.get(b.id);
        if (q && b.alive) { const d = Math.hypot(b.move.x - q.x, b.move.z - q.z); recorrido.set(b.id, (recorrido.get(b.id) ?? 0) + d); medido++; if (d < 0.8) quietos++; }
        antes.set(b.id, { x: b.move.x, z: b.move.z });
        assert.ok(b.move.y > suelo, "ningún bot se cae");
      }
    }
  } finally { Date.now = ahora; clearTimeout(s.loopTimer); }
  const ms = (performance.now() - t) / (120 * 30);
  const cambios = a.cambios.length || s.dominio.puntos[0] + s.dominio.puntos[1];
  const capturas = bots(a).reduce((n, b) => n + b.capturas, 0), bajas = bots(a).reduce((n, b) => n + b.kills, 0);
  console.log(`# ${mapa} ${JSON.stringify(s.dominio.mensaje())} capturas ${capturas} bajas ${bajas} quietos ${quietos}/${medido} ${ms.toFixed(2)} ms por tick, recorrido ${[...recorrido.values()].map((v) => v.toFixed(0)).join(" ")}`);
  assert.ok(cambios > 0 && capturas >= 4, `toman zonas (${capturas})`);
  assert.ok(bajas >= 3, `pelean (${bajas} bajas)`);
  assert.ok([...recorrido.values()].every((v) => v > 120), "todos recorren el mapa");
  assert.ok(quietos / medido < 0.15, `casi nunca se atascan (${quietos} de ${medido})`);
  assert.ok(ms < 12, `el tick cuesta poco (${ms.toFixed(2)} ms)`);
  await a.room.leave();
});

test("zonas: la sala privada empareja mapa y modo, y deja elegir de 0 a 9 bots", async () => {
  const c = new Client(`ws://localhost:${PORT}`), host = await c.create("sala", { name: "Ana", map: "castillo", modo: "todos", bots: 2 });
  let st: EstadoSala | null = null, empieza: any = null;
  host.onMessage("estado", (m) => (st = m)); host.onMessage("error", () => {}); host.onMessage("empezar", (m) => (empieza = m));
  await sleep(150);
  host.send("ajustes", { map: "frontier" }); await sleep(100);
  assert.deepEqual([st!.map, st!.modo, st!.max, st!.bots], ["frontier", "zonas", 10, 9]);
  host.send("ajustes", { modo: "todos" }); await sleep(100);
  assert.ok(st!.modo === "todos" && st!.map !== "frontier");
  host.send("ajustes", { modo: "zonas", bots: 0 }); await sleep(100);
  assert.deepEqual([st!.map, st!.modo, st!.bots], ["frontier", "zonas", 0]);
  const otro = await c.joinById(host.roomId, { name: "Beto" }); otro.onMessage("*", () => {});
  host.send("empezar"); await sleep(300);
  const ya = escucha(await c.joinById(empieza.roomId, { name: "Ana" })), ella = escucha(await c.joinById(empieza.roomId, { name: "Beto" }));
  await sleep(200);
  assert.equal(todos(ya).length, 2, "sin bots");
  assert.notEqual(jugador(ya).equipo, jugador(ella).equipo);
  await Promise.all([host, otro, ya.room, ella.room].map((r) => r.leave().catch(() => {})));
});
