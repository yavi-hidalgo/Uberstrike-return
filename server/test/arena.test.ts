// Pruebas de integración: levantan un servidor real y conectan clientes por WebSocket.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { Server, matchMaker } from "@colyseus/core";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { Client, type Room } from "colyseus.js";
import { ArenaRoom, INTERMISSION_MS, REMATCH_DELAY_MS } from "../src/ArenaRoom";
import { DT, KEY, MOVE_SPEED, SWITCH_TICKS, VISIBILITY_GRACE_MS } from "../../shared/src/constants";
import { CATEGORY_NAMES, COMBO_TICKS, Combo, DEFAULT_PRIMARY, DEFAULT_PRIMARY2, GOLPES, HOJA, HOJA_ID, HOJA_SLOT, SLOT_COUNT, WEAPON_MODELS, ZODIACO, hojaName, slotStatsOf, weaponStats } from "../../shared/src/weapons";
import { SKINS } from "../../shared/src/gear";
import { BotBrain } from "../src/bots";
import { modoDe } from "../../shared/src/modos";
const FRAG_LIMIT = modoDe("todos").limite;
const WEAPON = weaponStats(DEFAULT_PRIMARY);
const ESCOPETA = weaponStats(DEFAULT_PRIMARY2);
import type { SnapshotMsg } from "../../shared/src/protocol";

const PORT = 2600 + Math.floor(Math.random() * 300);
let server: Server;

before(async () => {
  server = new Server({ transport: new WebSocketTransport() });
  server.define("arena", ArenaRoom).filterBy(["map", "modo"]);
  await server.listen(PORT);
});

after(async () => {
  await server.gracefullyShutdown(false);
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Bot {
  room: Room;
  id: number;
  last: SnapshotMsg | null;
  events: { type: string; msg: any }[];
}

async function join(name: string, roomId?: string, extra: Record<string, unknown> = {}): Promise<Bot> {
  const client = new Client(`ws://localhost:${PORT}`);
  const room = roomId
    ? await client.joinById(roomId, { name, ...extra })
    : await client.create("arena", { name, map: "observatory", ...extra });
  const bot: Bot = { room, id: 0, last: null, events: [] };
  room.onMessage("welcome", (m) => (bot.id = m.id));
  room.onMessage("snap", (m) => (bot.last = m));
  room.onMessage("ping", (m) => room.send("pong", m));
  for (const t of ["hit", "kill", "shot", "damaged", "roster", "picked", "pickups", "proj", "boom", "swing"]) {
    room.onMessage(t, (m) => bot.events.push({ type: t, msg: m }));
  }
  await sleep(150);
  return bot;
}

function serverRoom(bot: Bot): any {
  return matchMaker.getLocalRoomById(bot.room.roomId);
}

function serverPlayer(bot: Bot): any {
  return serverRoom(bot).players.get(bot.room.sessionId);
}

test("un jugador entra, recibe su id y su estado", async () => {
  const a = await join("Ana");
  assert.ok(a.id > 0);
  assert.ok(a.last, "debe recibir snapshots");
  assert.equal(a.last!.you.hp, 100);
  assert.equal(a.last!.you.alive, true);
  await a.room.leave();
});

test("los nombres se limpian en el servidor", async () => {
  const a = await join("<script>alert(1)</script>Ana_con_un_nombre_larguisimo");
  const p = serverPlayer(a);
  assert.ok(!p.name.includes("<"));
  assert.ok(p.name.length <= 16);
  await a.room.leave();
});

test("anti speed-hack: mandar 300 inputs de golpe no te hace ir más rápido", async () => {
  const a = await join("Rapido");
  const p = serverPlayer(a);
  // Lo ponemos en un sitio despejado mirando a lo largo de un pasillo libre.
  Object.assign(p.move, { x: -27, y: 0, z: -12, vy: 0, onGround: true });
  const start = { x: p.move.x, z: p.move.z };

  for (let i = 1; i <= 300; i++) {
    a.room.send("input", { seq: i, keys: KEY.FORWARD, yaw: Math.PI, pitch: 0 }); // hacia +z
  }
  await sleep(1000);

  const dist = Math.hypot(p.move.x - start.x, p.move.z - start.z);
  const honestMax = MOVE_SPEED * 1.2; // ~1 s de movimiento honesto, con margen
  assert.ok(dist <= honestMax, `se movió ${dist.toFixed(1)} m; máximo honesto ${honestMax}`);
  await a.room.leave().catch(() => {});
});

test("movimiento normal: 30 inputs por segundo avanzan ~MOVE_SPEED metros", async () => {
  const a = await join("Normal");
  const p = serverPlayer(a);
  Object.assign(p.move, { x: -27, y: 0, z: -12, vy: 0, onGround: true });
  for (let i = 1; i <= 30; i++) {
    a.room.send("input", { seq: i, keys: KEY.FORWARD, yaw: Math.PI, pitch: 0 });
    await sleep(DT * 1000);
  }
  await sleep(200);
  const dist = Math.abs(p.move.z - -12);
  assert.ok(Math.abs(dist - MOVE_SPEED) < 0.6, `avanzó ${dist.toFixed(2)} m`);
  await a.room.leave();
});

test("inputs basura acaban en expulsión", async () => {
  const a = await join("Basura");
  let closedCode = 0;
  a.room.onLeave((code) => (closedCode = code));
  for (let i = 0; i < 10; i++) a.room.send("input", { seq: "x", keys: {}, yaw: NaN });
  await sleep(300);
  assert.equal(closedCode, 4001);
});

test("disparo autoritativo: el servidor calcula el impacto y la muerte", async () => {
  const a = await join("Tirador");
  const b = await join("Blanco", a.room.roomId);
  const pa = serverPlayer(a), pb = serverPlayer(b);
  // Frente a frente en campo abierto, a 10 m, sin nada entre medio.
  Object.assign(pa.move, { x: -27, y: 0, z: -12, vy: 0, onGround: true });
  Object.assign(pb.move, { x: -27, y: 0, z: -2, vy: 0, onGround: true });
  await sleep(500); // llenar el historial de posiciones

  const shotsToKill = Math.ceil(100 / WEAPON.damage);
  let seq = 1;
  for (let i = 0; i < shotsToKill * WEAPON.fireIntervalTicks + 2; i++) {
    a.room.send("input", { seq: seq++, keys: KEY.FIRE, yaw: Math.PI, pitch: -0.02 });
    await sleep(DT * 1000);
  }
  await sleep(200);

  const kill = a.events.find((e) => e.type === "kill");
  assert.ok(kill, "debe haber una muerte");
  assert.equal(kill!.msg.killer, a.id);
  assert.equal(kill!.msg.victim, b.id);
  // empujón para la caída del cuerpo, en la dirección del disparo
  const push = kill!.msg.push as [number, number, number];
  assert.ok(Math.hypot(...push) > 1.5 && Math.hypot(...push) <= 8, `empujón ${push}`);
  assert.ok(push[0] * (pb.move.x - pa.move.x) + push[2] * (pb.move.z - pa.move.z) > 0, "empuja alejándolo del tirador");
  assert.ok(kill!.msg.at > 0.2 && kill!.msg.at < 2, `altura ${kill!.msg.at}`);
  assert.equal(kill!.msg.blast, false);
  assert.equal(pb.alive, false);
  // el radar de quien recibe el daño marca desde dónde le dispararon (y solo a él)
  const dmg = b.events.find((e) => e.type === "damaged");
  assert.ok(dmg, "aviso de daño");
  assert.equal(dmg!.msg.by, a.id);
  assert.deepEqual(dmg!.msg.from, [-27, 0, -12]);
  assert.ok(!a.events.some((e) => e.type === "damaged"), "el tirador no recibe el aviso");
  await a.room.leave();
  await b.room.leave();
});

test("anti wallhack: no recibes la posición de enemigos detrás de una pared", async () => {
  const a = await join("Ojo");
  const b = await join("Escondido", a.room.roomId);
  const pa = serverPlayer(a), pb = serverPlayer(b);
  // La cabaña de (-18, -20) mide 5 x 4 m y 3 m de alto: tapa por completo.
  Object.assign(pa.move, { x: -25, y: 0, z: -20, vy: 0, onGround: true });
  Object.assign(pb.move, { x: -11, y: 0, z: -20, vy: 0, onGround: true, vx: 0, vz: 0 });
  Object.assign(pa.move, { vx: 0, vz: 0 });
  await sleep(VISIBILITY_GRACE_MS + 400);
  assert.equal(a.last!.others.length, 0, "detrás de la cabaña no debe llegar nada");

  // Sale de detrás de la cabaña: ahora sí debe aparecer.
  Object.assign(pb.move, { x: -11, y: 0, z: -12 });
  await sleep(200);
  assert.equal(a.last!.others.length, 1);
  assert.equal(a.last!.others[0][0], b.id);
  await a.room.leave();
  await b.room.leave();
});

test("botiquín: lo recoge el servidor y desaparece hasta reaparecer", async () => {
  const a = await join("Herido");
  const p = serverPlayer(a);
  const room = serverRoom(a);
  p.hp = 40;
  // Botiquín 4 en (0, 0, -27), +25 de vida
  Object.assign(p.move, { x: 0, y: 0, z: -27, vy: 0, onGround: true });
  await sleep(200);
  assert.equal(p.hp, 65);
  assert.ok(a.events.some((e) => e.type === "picked"));
  assert.ok(room.pickupRespawn.get(4) > 0, "debe quedar en espera de reaparición");
  await a.room.leave();
});

test("cadencia de disparo limitada aunque se mande FIRE en cada input", async () => {
  const a = await join("Metralla");
  const p = serverPlayer(a);
  Object.assign(p.move, { x: -27, y: 0, z: -12, vy: 0, onGround: true });
  for (let i = 1; i <= 200; i++) a.room.send("input", { seq: i, keys: KEY.FIRE, yaw: 0, pitch: 0 });
  await sleep(1000);
  const used = WEAPON.magazine - p.ammo[0];
  const maxShots = Math.ceil((1.2 * 30) / WEAPON.fireIntervalTicks) + 1;
  assert.ok(used <= maxShots, `gastó ${used} balas en ~1 s (máximo ${maxShots})`);
  await a.room.leave().catch(() => {});
});

test("cambio de arma y escopeta semiautomática: mantener el gatillo dispara solo una vez", async () => {
  const a = await join("Escopetero");
  const p = serverPlayer(a);
  Object.assign(p.move, { x: -27, y: 0, z: -12, vy: 0, onGround: true });
  let seq = 1;
  a.room.send("input", { seq: seq++, keys: KEY.WEAPON2, yaw: 0, pitch: 0 });
  for (let i = 0; i < SWITCH_TICKS + 2; i++) {
    a.room.send("input", { seq: seq++, keys: 0, yaw: 0, pitch: 0 });
    await sleep(DT * 1000);
  }
  assert.equal(p.weapon, 1);
  assert.ok(ESCOPETA.semiAuto && ESCOPETA.fireIntervalTicks < 30);
  // Gatillo mantenido 1 segundo: la escopeta solo dispara una vez
  for (let i = 0; i < 30; i++) {
    a.room.send("input", { seq: seq++, keys: KEY.FIRE, yaw: 0, pitch: 0 });
    await sleep(DT * 1000);
  }
  await sleep(200);
  assert.equal(p.ammo[1], ESCOPETA.magazine - 1);
  assert.equal(p.ammo[0], WEAPON.magazine, "el rifle no se toca");
  assert.equal(a.last!.you.weapon, 1);
  await a.room.leave();
});

test("dos armas: la tecla 2 saca la segunda y cada una tiene su cargador", async () => {
  const a = await join("Doble", undefined, { primary: "f32fe06215", primary2: "3a5f98f75e" }); // AR-181 y SMG-M32
  const p = serverPlayer(a);
  assert.deepEqual(p.loadout, ["f32fe06215", "3a5f98f75e"]);
  const smg = weaponStats("3a5f98f75e");
  Object.assign(p.move, { x: -27, y: 0, z: -12, vy: 0, onGround: true });
  let seq = 1;
  a.room.send("input", { seq: seq++, keys: KEY.WEAPON2, yaw: 0, pitch: 0 });
  for (let i = 0; i < SWITCH_TICKS + 2; i++) {
    a.room.send("input", { seq: seq++, keys: 0, yaw: 0, pitch: 0 });
    await sleep(DT * 1000);
  }
  assert.equal(p.weapon, 1);
  for (let i = 0; i < 3; i++) {
    a.room.send("input", { seq: seq++, keys: KEY.FIRE, yaw: 0, pitch: 0 });
    await sleep(DT * 1000);
  }
  a.room.send("input", { seq: seq++, keys: 0, yaw: 0, pitch: 0 });
  await sleep(200);
  assert.ok(p.ammo[1] < smg.magazine, "la segunda gasta su cargador");
  assert.equal(p.ammo[0], weaponStats(p.loadout[0]).magazine, "la primera no se toca");
  await a.room.leave();
});

test("armas zodiacales: las doce con su tipo, sus reglas y todos sus archivos", () => {
  const TIPOS = { rifle: ["aries", "cancer", "leo", "virgo", "libra", "acuario"], shotgun: ["tauro", "piscis", "capricornio"], sniper: ["geminis", "escorpion", "sagitario"] };
  assert.equal(ZODIACO.length, 12);
  const assets = new URL("../../client/public/assets/", import.meta.url);
  for (const [tipo, ids] of Object.entries(TIPOS)) {
    // lo que pega una por segundo se queda entre la más floja y la más fuerte de su tipo
    const fuerza = (id: string) => { const s = weaponStats(id); return (s.damage * s.pellets) / s.fireIntervalTicks; };
    const resto = WEAPON_MODELS.filter((m) => m.category === tipo && !m.lema).map((m) => fuerza(m.id));
    for (const id of ids) {
      const m = ZODIACO.find((x) => x.id === id);
      assert.equal(m?.category, tipo, id);
      assert.ok(m!.lema, `${id} sin lema`);
      // un 2 % de margen: el daño y los tiempos van en números enteros
      assert.ok(fuerza(id) >= Math.min(...resto) * 0.98 && fuerza(id) <= Math.max(...resto) * 1.02, `${id} desequilibrada: ${fuerza(id)}`);
      for (const f of [`weapons/${id}.glb`, `weapons/${id}-lejos.glb`, ...["cas", "isl", "est"].map((l) => `ui/miras/${id}-${l}.webp`)]) assert.ok(existsSync(new URL(f, assets)), `falta ${f}`);
    }
  }
  assert.ok(weaponStats("libra").scope && weaponStats("libra").zoomFov > weaponStats("geminis").zoomFov, "Libra aumenta menos que un francotirador");
});

test("equipamiento: el servidor rechaza armas inventadas y las que ya no están en el juego", async () => {
  const a = await join("Tramposo", undefined, { primary: "arma_inventada", primary2: "32838f1430", secondary: "32838f1430", melee: "778d3dfe4c" });
  const p = serverPlayer(a);
  assert.deepEqual(p.loadout, [DEFAULT_PRIMARY, DEFAULT_PRIMARY2], "arma desconocida o quitada (una pistola) -> la predeterminada");
  // la tecla 4 de antes (bit 8192) ya no cambia de arma
  a.room.send("input", { seq: 1, keys: 8192, yaw: 0, pitch: 0 }); await sleep(120);
  assert.equal(p.weapon, 0);
  await a.room.leave();
  // la misma arma dos veces: la segunda se cambia por otra
  const b = await join("Repetido", undefined, { primary: DEFAULT_PRIMARY2, primary2: DEFAULT_PRIMARY2 });
  const q = serverPlayer(b);
  assert.equal(q.loadout[0], DEFAULT_PRIMARY2);
  assert.notEqual(q.loadout[1], q.loadout[0]);
  await b.room.leave();
});

test("escopeta: un disparo lanza varios perdigones y suma su daño", async () => {
  const a = await join("Escopetero", undefined, { primary: "6db0ad4764" }); // Remington 870
  const b = await join("Blanco2", a.room.roomId);
  const pa = serverPlayer(a), pb = serverPlayer(b);
  const sg = weaponStats("6db0ad4764");
  assert.equal(sg.pellets, 8);
  Object.assign(pa.move, { x: -27, y: 0, z: -12, vy: 0, onGround: true });
  Object.assign(pb.move, { x: -27, y: 0, z: -9, vy: 0, onGround: true }); // a 3 m
  await sleep(500);
  a.room.send("input", { seq: 1, keys: KEY.FIRE, yaw: Math.PI, pitch: -0.05 });
  await sleep(300);
  const hit = a.events.find((e) => e.type === "hit");
  assert.ok(hit, "debe impactar");
  assert.ok(hit!.msg.damage > sg.damage, `a 3 m varios perdigones deben acertar (daño ${hit!.msg.damage})`);
  assert.equal(pa.ammo[0], sg.magazine - 1, "un disparo gasta un solo cartucho");
  await a.room.leave();
  await b.room.leave();
});

test("mapa fábrica: se aparece en sitio libre, se camina y los muros tapan la vista", async () => {
  const client = new Client(`ws://localhost:${PORT}`);
  const room = await client.create("arena", { name: "Explorador", map: "factory" });
  room.onMessage("*", () => {});
  let welcome: any = null;
  room.onMessage("welcome", (m) => (welcome = m));
  await sleep(300);
  assert.equal(welcome?.map, "factory");
  const r: any = matchMaker.getLocalRoomById(room.roomId);
  const p: any = r.players.get(room.sessionId);
  const { MAPS } = await import("../../shared/src/maps");
  const boxes = MAPS.factory.boxes;
  const inside = boxes.some((b: any) =>
    p.move.x + 0.4 > b.min[0] && p.move.x - 0.4 < b.max[0] && p.move.z + 0.4 > b.min[2] && p.move.z - 0.4 < b.max[2] &&
    p.move.y + 1.8 > b.min[1] && p.move.y < b.max[1]);
  assert.equal(inside, false, "no debe aparecer dentro de una pared");
  const start = { x: p.move.x, z: p.move.z };
  for (let i = 1; i <= 15; i++) { room.send("input", { seq: i, keys: KEY.FORWARD, yaw: p.yaw, pitch: 0 }); await sleep(DT * 1000); }
  await sleep(200);
  assert.ok(Math.hypot(p.move.x - start.x, p.move.z - start.z) > 1, "debe poder caminar desde el punto de aparición");
  await room.leave();
});

test("mapas: cada mapa tiene su propia partida", async () => {
  const c = new Client(`ws://localhost:${PORT}`);
  const f = await c.joinOrCreate("arena", { name: "EnFabrica", map: "factory" });
  const s2 = await c.joinOrCreate("arena", { name: "EnEstacion", map: "station" });
  f.onMessage("*", () => {}); s2.onMessage("*", () => {});
  assert.notEqual(f.roomId, s2.roomId, "la estación no debe compartir sala con la fábrica");
  const r: any = matchMaker.getLocalRoomById(s2.roomId);
  assert.equal(r.map.id, "station");
  await f.leave(); await s2.leave();
});

test("el daño baja con la distancia según el arma, y las de energía casi no lo pierden", async () => {
  const { damageFalloff, weaponStats, effectiveSpread } = await import("../../shared/src/weapons");
  const rifle = weaponStats("f32fe06215"), smg = weaponStats("2e9bf75870"), shotgun = weaponStats("6db0ad4764");
  const sniper = weaponStats("bf79b7f1d4"), energy = weaponStats("2d0d341097");
  assert.equal(damageFalloff(rifle, 10), 1);
  assert.ok(damageFalloff(smg, 40) < damageFalloff(rifle, 40), "el subfusil pierde daño antes que el rifle");
  assert.ok(damageFalloff(shotgun, 30) < 0.3, "la escopeta casi no hace daño de lejos");
  assert.equal(damageFalloff(sniper, 200), 1);
  assert.ok(energy.energy && damageFalloff(energy, 110) >= 0.9, "las armas de energía mantienen el daño");
  // Apuntar cierra la mira; correr y disparar en ráfaga la abren
  const still = { aiming: false, bloom: 0, speed: 0, onGround: true };
  assert.ok(effectiveSpread(rifle, { ...still, aiming: true }) < effectiveSpread(rifle, still));
  assert.ok(effectiveSpread(rifle, { ...still, speed: 8.8 }) > effectiveSpread(rifle, still));
  assert.ok(effectiveSpread(rifle, { ...still, bloom: 1 }) > effectiveSpread(rifle, still) * 2);
  assert.ok(effectiveSpread(sniper, still) > effectiveSpread(sniper, { ...still, aiming: true }) * 20, "sin mira el francotirador es impreciso");
});

test("movimiento: aceleración, correr y apuntar", async () => {
  const { stepMove } = await import("../../shared/src/physics");
  const { DT, KEY, MOVE_SPEED, SPRINT_SPEED } = await import("../../shared/src/constants");
  const run = (keys: number, ticks: number) => {
    const s = { x: 0, y: 0, z: 0, vy: 0, onGround: true, vx: 0, vz: 0 };
    for (let i = 0; i < ticks; i++) stepMove(s, keys, 0, DT, []);
    return s;
  };
  // El primer tick no alcanza la velocidad máxima (hay aceleración), pero enseguida sí
  assert.ok(Math.hypot(run(KEY.FORWARD, 1).vx!, run(KEY.FORWARD, 1).vz!) < MOVE_SPEED);
  assert.ok(Math.abs(Math.hypot(run(KEY.FORWARD, 15).vx!, run(KEY.FORWARD, 15).vz!) - MOVE_SPEED) < 0.01);
  assert.ok(Math.abs(Math.hypot(run(KEY.FORWARD | KEY.SPRINT, 15).vx!, run(KEY.FORWARD | KEY.SPRINT, 15).vz!) - SPRINT_SPEED) < 0.01);
  // No se corre hacia atrás, disparando ni apuntando
  assert.ok(Math.hypot(run(KEY.BACK | KEY.SPRINT, 15).vx!, run(KEY.BACK | KEY.SPRINT, 15).vz!) <= MOVE_SPEED + 0.01);
  assert.ok(Math.hypot(run(KEY.FORWARD | KEY.SPRINT | KEY.FIRE, 15).vx!, run(KEY.FORWARD | KEY.SPRINT | KEY.FIRE, 15).vz!) <= MOVE_SPEED + 0.01);
  assert.ok(Math.hypot(run(KEY.FORWARD | KEY.AIM, 15).vx!, run(KEY.FORWARD | KEY.AIM, 15).vz!) < MOVE_SPEED);
  // Al soltar las teclas se frena del todo en pocos ticks
  const s = run(KEY.FORWARD, 15);
  for (let i = 0; i < 6; i++) stepMove(s, 0, 0, DT, []);
  assert.equal(Math.hypot(s.vx!, s.vz!), 0);
});

test("escalones: se suben y se bajan caminando sin despegar del suelo; un borde alto sí es caída", async () => {
  const { stepMove } = await import("../../shared/src/physics");
  const { DT, KEY } = await import("../../shared/src/constants");
  // escalera de 3 escalones de 0,5 m (hacia -z) y una plataforma de 2 m más allá
  const box = (z0: number, z1: number, h: number) => ({ min: [-2, 0, z0] as [number, number, number], max: [2, h, z1] as [number, number, number], kind: "concrete" as const });
  const stairs = [box(-3, -2, 0.5), box(-4, -3, 1.0), box(-5, -4, 1.5)];
  const walk = (s: { x: number; y: number; z: number; vy: number; onGround: boolean; vx?: number; vz?: number }, yaw: number, ticks: number, boxes = stairs, keys = KEY.FORWARD) => {
    let air = 0;
    for (let i = 0; i < ticks; i++) { stepMove(s, keys, yaw, DT, boxes); if (!s.onGround) air++; }
    return air;
  };
  // subir (yaw 0 = hacia -z)
  const up = { x: 0, y: 0, z: 0, vy: 0, onGround: true, vx: 0, vz: 0 };
  assert.equal(walk(up, 0, 22), 0, "subir no despega del suelo");
  assert.ok(Math.abs(up.y - 1.5) < 0.01 && up.z < -4, "llega arriba");
  // bajar (yaw PI = hacia +z): antes cada escalón era una pequeña caída con aterrizaje
  const down = { x: 0, y: 1.5, z: -4.5, vy: 0, onGround: true, vx: 0, vz: 0 };
  assert.equal(walk(down, Math.PI, 30), 0, "bajar no despega del suelo");
  assert.ok(down.y === 0 && down.z > -2, "llega abajo");
  // saltar desde un escalón sigue funcionando
  const jump = { x: 0, y: 1.0, z: -3.5, vy: 0, onGround: true, vx: 0, vz: 0 };
  stepMove(jump, KEY.JUMP, 0, DT, stairs);
  assert.ok(!jump.onGround && jump.vy > 0, "el salto despega");
  // un borde de 2 m no se "baja": se cae
  const ledge = [box(-10, 0, 2)];
  const top = { x: 0, y: 2, z: -0.5, vy: 0, onGround: true, vx: 0, vz: 0 };
  assert.ok(walk(top, Math.PI, 12, ledge) > 3, "desde 2 m se cae");
});

test("contenedores abiertos: se entra por la hoja abierta y el fondo detiene las balas", async () => {
  const { MAPS } = await import("../../shared/src/maps");
  const { stepMove, rayMap } = await import("../../shared/src/physics");
  const { DT, KEY } = await import("../../shared/src/constants");
  const m = MAPS.factory;
  // contenedor a ras del suelo con la puerta hacia el pasillo (fila 0, giro 0: puerta en -z, mitad +x)
  const c = m.expansion!.pieces.find((p) => p.kind === "containerOpen" && p.y === 0 && p.rot === 0 && Math.abs(((p.z - p.d / 2) - -33)) < 0.01)!;
  assert.ok(c, "hay un contenedor abierto al pasillo");
  const s = { x: c.x + 0.6, y: 0, z: c.z - c.d / 2 - 2.5, vy: 0, onGround: true };
  for (let i = 0; i < 90; i++) stepMove(s, KEY.FORWARD, Math.PI, DT, m.boxes); // yaw PI = hacia +z
  assert.ok(Math.abs(s.x - c.x) < 1.1 && Math.abs(s.z - c.z) < c.d / 2 && s.y > 0.1, "el jugador quedó dentro");
  // desde dentro, un disparo hacia el fondo choca con la pared trasera
  const t = rayMap(s.x, s.y + 1.6, s.z, 0, 0, 1, 50, m.boxes);
  assert.ok(Math.abs((s.z + t) - (c.z + c.d / 2 - 0.14)) < 0.05);
});

test("el catálogo solo tiene armas de fuego: la hoja no se elige, la llevan todos", () => {
  assert.deepEqual(Object.keys(CATEGORY_NAMES).sort(), ["cannon", "rifle", "shotgun", "smg", "sniper"]);
  for (const m of WEAPON_MODELS) {
    assert.ok(m.category in CATEGORY_NAMES, m.name);
    const w = weaponStats(m.id);
    assert.ok(w.magazine > 0 && w.reloadTicks > 0 && w.range > 20 && !w.melee, m.name);
  }
  const s = slotStatsOf([DEFAULT_PRIMARY, DEFAULT_PRIMARY2]);
  assert.equal(s.length, SLOT_COUNT);
  assert.equal(s[HOJA_SLOT], HOJA);
  for (const d of SKINS) assert.equal(hojaName(d.id), `Hoja de ${d.name}`);
});

test("hoja: tecla 3 sin elegirla, golpea de cerca, no gasta munición, no pasa paredes y suma su baja", async () => {
  const a = await join("Filo", undefined, { skin: "agua" });
  const b = await join("Blanco3", a.room.roomId);
  const pa = serverPlayer(a), pb = serverPlayer(b);
  Object.assign(pa.move, { x: -27, y: 0, z: -12, vy: 0, onGround: true, vx: 0, vz: 0 });
  Object.assign(pb.move, { x: -27, y: 0, z: -10, vy: 0, onGround: true, vx: 0, vz: 0 }); // a 2 m
  await sleep(400);
  let seq = 0;
  const manda = async (keys: number, yaw = Math.PI) => { a.room.send("input", { seq: ++seq, keys, yaw, pitch: 0 }); await sleep(DT * 1000); };
  await manda(KEY.WEAPON3);
  // mientras cambia de arma sigue mandando inputs, como un cliente de verdad (30 por segundo)
  for (let i = 0; i < 18; i++) await manda(0);
  await sleep(100);
  assert.equal(a.last!.you.weapon, HOJA_SLOT);
  assert.equal(a.last!.you.ammo, -1, "la hoja no tiene munición");
  /** Un clic y los ticks que tarda el ataque entero en terminar (y en olvidarse la secuencia). */
  const golpea = async (yaw = Math.PI) => { await manda(KEY.FIRE, yaw); for (let i = 0; i < GOLPES[0].ticks + COMBO_TICKS + 2; i++) await manda(0, yaw); await sleep(80); };
  await manda(KEY.FIRE);
  for (let i = 0; i < GOLPES[0].cortes[0] - 4; i++) await manda(0);
  await sleep(60);
  assert.ok(b.events.some((e) => e.type === "swing" && e.msg.id === pa.id && e.msg.n === 0), "el rival ve venir el gancho largo");
  assert.equal(pb.hp, 100, "aún no ha cortado");
  for (let i = 0; i < GOLPES[0].ticks + COMBO_TICKS + 2; i++) await manda(0);
  await sleep(80);
  const hit = a.events.find((e) => e.type === "hit");
  assert.ok(hit, "el golpe debe acertar a 2 m");
  assert.equal(hit!.msg.damage, HOJA.damage);
  assert.equal(pb.hp, 100 - HOJA.damage);
  // de espaldas no acierta; a 6 m no llega
  a.events.length = 0;
  await golpea(0);
  Object.assign(pb.move, { x: -27, y: 0, z: -6 });
  await sleep(500);
  await golpea();
  assert.ok(!a.events.find((e) => e.type === "hit"), "de espaldas o fuera de alcance no acierta");
  // segundo golpe: lo tumba y la baja se apunta a la hoja
  Object.assign(pb.move, { x: -27, y: 0, z: -10 });
  await sleep(500);
  await golpea();
  assert.equal(pb.alive, false, "dos golpes tumban a un rival");
  assert.equal(pa.kills, 1);
  assert.deepEqual(pa.weaponKills, { [HOJA_ID]: 1 });
  assert.deepEqual([...pa.ammo.slice(0, 2)], [WEAPON.magazine, ESCOPETA.magazine], "las otras armas no se tocan");
  // con la tecla 1 vuelve al arma de siempre
  await manda(KEY.WEAPON1);
  await sleep(150);
  assert.equal(pa.weapon, 0);
  await a.room.leave();
  await b.room.leave();
});

test("hoja: la secuencia va en orden, corta a su tiempo y se olvida al parar o cambiar de arma", () => {
  assert.deepEqual(GOLPES.map((g) => g.id), ["largo", "menton", "dos"]);
  for (const g of GOLPES) assert.ok(g.cortes.every((c, i) => c > (g.cortes[i - 1] ?? 0) && c < g.ticks), `${g.id}: corta antes de poder encadenar`);
  const c = new Combo();
  const golpe = () => { const n = c.ataca(), cortes: number[] = []; for (let t = 1; t <= GOLPES[n].ticks; t++) if (c.tick()) cortes.push(t); return [n, cortes]; };
  assert.deepEqual([golpe(), golpe(), golpe(), golpe()], [0, 1, 2, 0].map((n) => [n, GOLPES[n].cortes]));
  for (let t = 0; t < COMBO_TICKS; t++) c.tick();
  assert.equal(c.ataca(), 0, "al parar, vuelve a empezar");
  c.corta();
  for (let t = 0; t < 30; t++) assert.equal(c.tick(), null, "cambiar de arma cancela el corte");
});

test("hoja: con el clic apretado encadena gancho largo, ascendente y doble gancho", async () => {
  const a = await join("Combo", undefined, { skin: "fuego" });
  const b = await join("Saco", a.room.roomId);
  const pa = serverPlayer(a), pb = serverPlayer(b);
  Object.assign(pa.move, { x: -27, y: 0, z: -12, vy: 0, onGround: true, vx: 0, vz: 0 });
  Object.assign(pb.move, { x: -27, y: 0, z: -10, vy: 0, onGround: true, vx: 0, vz: 0 });
  pb.hp = pb.maxHp = 1000;
  await sleep(400);
  let seq = 0;
  const manda = async (keys: number) => { a.room.send("input", { seq: ++seq, keys, yaw: Math.PI, pitch: 0 }); await sleep(DT * 1000); };
  await manda(KEY.WEAPON3);
  for (let i = 0; i < 18; i++) await manda(0);
  const total = GOLPES.reduce((s, g) => s + g.ticks, 0);
  for (let i = 0; i < total; i++) await manda(KEY.FIRE);
  await manda(0);
  await sleep(150);
  assert.deepEqual(a.events.filter((e) => e.type === "hit").map((e) => e.msg.damage), [65, 65, 40, 40]);
  assert.deepEqual(b.events.filter((e) => e.type === "swing").map((e) => e.msg.n), [0, 1, 2]);
  await a.room.leave();
  await b.room.leave();
});

test("bot sin balas y con el rival encima: saca la hoja, va a por él y luego recarga", () => {
  const bot = new BotBrain(0.8);
  const me = { id: 1, alive: true, hp: 100, yaw: Math.PI, pitch: 0, move: { x: 0, y: 0, z: 0 }, ammo: [0, 6, 0], weapon: 0 };
  const rival = { id: 2, alive: true, move: { x: 0, y: 0, z: 3.5 } };
  const piensa = (now: number) => bot.think(me, [rival], [], [], now).keys;
  assert.ok(piensa(1000) & KEY.WEAPON3, "pide la hoja");
  me.weapon = HOJA_SLOT;
  assert.ok(piensa(1100) & KEY.FORWARD, "se acerca");
  rival.move.z = 1.8;
  let golpes = 0;
  for (let i = 0; i < 90; i++) if (piensa(2000 + i * 33) & KEY.FIRE) golpes++;
  assert.ok(golpes > 0, "golpea al tenerlo a mano");
  rival.move.z = 12;
  assert.ok(piensa(6000) & KEY.WEAPON1, "lejos vuelve a su arma");
  me.weapon = 0;
  assert.ok(piensa(6100) & KEY.RELOAD, "y recarga");
});

test("cañón de cohetes: el proyectil viaja, explota y hace daño en área (también a su dueño)", async () => {
  const a = await join("Artillero", undefined, { primary: "bf7d92ee04" }); // bazuca
  const b = await join("Blanco4", a.room.roomId);
  const pa = serverPlayer(a), pb = serverPlayer(b);
  const rk = weaponStats("bf7d92ee04");
  assert.ok(rk.projectile && rk.projectile.radius > 3);
  Object.assign(pa.move, { x: -27, y: 0, z: -14, vy: 0, onGround: true, vx: 0, vz: 0 });
  Object.assign(pb.move, { x: -27.3, y: 0, z: -5, vy: 0, onGround: true, vx: 0, vz: 0 }); // a 9 m
  await sleep(400);
  // dispara al suelo delante del rival (cae ~1.5 m antes): yaw PI = hacia +z; un poco hacia abajo
  a.room.send("input", { seq: 1, keys: KEY.FIRE, yaw: Math.PI, pitch: -0.2 });
  await sleep(150);
  assert.ok(a.events.find((e) => e.type === "proj"), "todos reciben el aviso del proyectil");
  assert.equal(pb.hp, 100, "el cohete tarda en llegar: todavía no hay daño");
  await sleep(700);
  const boom = b.events.find((e) => e.type === "boom");
  assert.ok(boom, "debe explotar");
  assert.ok(pb.hp < 100 && pb.hp > 100 - rk.projectile!.splash, `daño en área parcial (vida ${pb.hp})`);
  assert.equal(pa.hp, 100, "a 7 m la explosión no alcanza al tirador");
  // disparo a los pies: el tirador se hace daño (la mitad)
  await sleep(1300);
  a.room.send("input", { seq: 2, keys: 0, yaw: Math.PI, pitch: -1.4 });
  await sleep(100);
  a.room.send("input", { seq: 3, keys: KEY.FIRE, yaw: Math.PI, pitch: -1.4 });
  await sleep(500);
  assert.ok(pa.hp < 100 && pa.hp >= 100 - Math.ceil(rk.projectile!.splash / 2), `el propio cohete hiere a su dueño (vida ${pa.hp})`);
  await a.room.leave();
  await b.room.leave();
});

test("aspecto: se elige uno de los cuatro dioses; lo demás cae en el de siempre y no suma vida", async () => {
  const { validLook, lookFor, SKINS, DEFAULT_SKIN } = await import("../../shared/src/gear");
  assert.deepEqual(SKINS.map((s) => s.id), ["fuego", "aire", "agua", "tierra"]);
  for (const s of SKINS) assert.deepEqual(validLook({ skin: s.id }), { skin: s.id });
  for (const skin of ["no_existe", "operator", 7, null, undefined]) assert.deepEqual(validLook({ skin }), { skin: DEFAULT_SKIN });
  assert.equal(new Set([1, 2, 3, 4].map((n) => lookFor(n).skin)).size, 4, "los bots se reparten los cuatro");
  const a = await join("Marina", undefined, { skin: "agua", helmet: "7b095c71ce" });
  const b = await join("Antiguo", undefined, { skin: "operator" });
  assert.deepEqual(serverPlayer(a).look, { skin: "agua" });
  assert.deepEqual(serverPlayer(b).look, { skin: DEFAULT_SKIN });
  assert.equal(serverPlayer(a).maxHp, 100);
  assert.equal(a.last!.you.hp, 100);
  await a.room.leave();
  await b.room.leave();
});

test("bots: aparecen al pedirlos, se mueven, disparan y se van cuando no queda nadie", async () => {
  const a = await join("Probador", undefined, { bots: 3 });
  const room = serverRoom(a);
  const bots = () => [...room.players.values()].filter((p: any) => p.bot);
  assert.equal(bots().length, 3, "tres bots en la sala");
  const roster = a.events.filter((e) => e.type === "roster").pop();
  assert.equal(roster?.msg.players.length, 4, "los bots salen en el marcador");
  // al probador lo dejamos quieto e inmortal para que la prueba no dependa de quién gana
  const me = serverPlayer(a);
  const start = bots().map((p: any) => ({ x: p.move.x, z: p.move.z }));
  for (let i = 0; i < 40; i++) { me.hp = me.maxHp; await sleep(100); }
  const moved = bots().filter((p: any, i: number) => Math.hypot(p.move.x - start[i].x, p.move.z - start[i].z) > 1).length;
  assert.ok(moved >= 2, `los bots caminan (se movieron ${moved})`);
  // con muchos bots, alguien termina disparando (su munición baja o hubo daño)
  const shots = bots().reduce((n: number, p: any) => n + (p.stats[0].magazine - p.ammo[0]) + p.kills + p.deaths, 0) + a.events.filter((e) => e.type === "damaged" || e.type === "shot").length;
  assert.ok(shots > 0, "los bots disparan");
  await a.room.leave();
  await sleep(150);
  assert.equal(bots().length, 0, "sin personas no quedan bots");
});

test("fin de partida: estadísticas en la lista y «Jugar otra vez» empieza la siguiente", async () => {
  const a = await join("Ganador");
  const b = await join("Perdedor", a.room.roomId);
  const pa = serverPlayer(a), pb = serverPlayer(b);
  Object.assign(pa.move, { x: -27, y: 0, z: -12, vy: 0, onGround: true });
  Object.assign(pb.move, { x: -27, y: 0, z: -2, vy: 0, onGround: true });
  pa.kills = FRAG_LIMIT - 1; // le falta una baja para ganar
  await sleep(500);

  let seq = 1;
  for (let i = 0; i < Math.ceil(100 / WEAPON.damage) * WEAPON.fireIntervalTicks + 2; i++) {
    if (a.events.some((e) => e.type === "kill")) break;
    a.room.send("input", { seq: seq++, keys: KEY.FIRE, yaw: Math.PI, pitch: -0.02 });
    await sleep(DT * 1000);
  }
  await sleep(200);
  const rosters = () => a.events.filter((e) => e.type === "roster").map((e) => e.msg);
  const end = rosters().at(-1);
  assert.equal(end.winnerId, a.id, "gana quien llega al límite de bajas");
  assert.ok(end.intermission > INTERMISSION_MS - 2000, "la pantalla final dura lo previsto");
  const ra = end.players.find((p: any) => p.id === a.id), rb = end.players.find((p: any) => p.id === b.id);
  assert.equal(ra.kills, FRAG_LIMIT);
  assert.equal(ra.bestStreak, 1);
  assert.equal(ra.damage, 100, "daño causado = la vida que le quitó");
  assert.ok(ra.shots >= ra.hits && ra.hits >= 1);
  assert.equal(rb.deaths, 1);
  assert.equal(rb.damage, 0);
  assert.equal(ra.bot, false);

  // Uno pide la revancha: todavía falta el otro, la pantalla sigue
  a.room.send("rematch");
  await sleep(200);
  assert.ok(rosters().at(-1).players.find((p: any) => p.id === a.id).rematch);
  assert.ok(rosters().at(-1).intermission > REMATCH_DELAY_MS + 1000);
  // Los dos: la siguiente empieza en unos segundos, con todo a cero
  b.room.send("rematch");
  await sleep(200);
  assert.ok(rosters().at(-1).intermission <= REMATCH_DELAY_MS);
  await sleep(REMATCH_DELAY_MS + 300);
  const next = rosters().at(-1);
  assert.equal(next.winner, null);
  assert.equal(next.intermission, 0);
  for (const p of next.players) {
    assert.equal(p.kills, 0); assert.equal(p.deaths, 0); assert.equal(p.damage, 0); assert.equal(p.shots, 0); assert.equal(p.rematch, false);
  }
  // Fuera de la pantalla final, «rematch» no hace nada (ni expulsa)
  a.room.send("rematch");
  await sleep(150);
  assert.equal(serverRoom(a).intermissionUntil, 0);
  await a.room.leave();
  await b.room.leave();
});

test("deslizarse: el servidor lo acepta y los demás lo ven", async () => {
  const a = await join("Corre");
  const b = await join("Mira", a.room.roomId);
  const pa = serverPlayer(a), pb = serverPlayer(b);
  Object.assign(pa.move, { x: -27, y: 0, z: -12, vy: 0, vx: 0, vz: 0, onGround: true });
  Object.assign(pb.move, { x: -24, y: 0, z: -6, vy: 0, vx: 0, vz: 0, onGround: true });
  let seq = 0;
  const send = (keys: number) => a.room.send("input", { seq: ++seq, keys, yaw: Math.PI, pitch: 0 });
  for (let i = 0; i < 15; i++) { send(KEY.FORWARD | KEY.SPRINT); await sleep(DT * 1000); }
  let sawSelf = false, sawOther = false, maxSlide = 0;
  for (let i = 0; i < 12; i++) {
    send(KEY.FORWARD | KEY.SPRINT | KEY.SLIDE);
    await sleep(DT * 1000);
    maxSlide = Math.max(maxSlide, pa.move.slide ?? 0);
    if ((a.last?.you.sl ?? 0) > 0) sawSelf = true;
    if (b.last?.others.some((o) => o[0] === a.id && o[9] === 1)) sawOther = true;
  }
  assert.ok(maxSlide > 0, "el servidor desliza al jugador");
  assert.ok(sawSelf, "el propio jugador recibe su estado de deslizamiento");
  assert.ok(sawOther, "los demás ven que se desliza");
  await a.room.leave();
  await b.room.leave();
});
