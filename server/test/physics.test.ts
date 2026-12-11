// Pruebas de la física compartida (la misma que usa el cliente para predecir).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DT, KEY, MOVE_SPEED, SLIDE_COOLDOWN, SLIDE_SPEED, SLIDE_STAMINA, SLIDE_TIME, SPRINT_SPEED, STAMINA_DELAY, STAMINA_MAX, STAMINA_MIN, STAMINA_RECHARGE,
} from "../../shared/src/constants";
import { eyeHeight, hitboxes, stepMove, type MoveState } from "../../shared/src/physics";

const RUN = KEY.FORWARD | KEY.SPRINT;
const speed = (s: MoveState) => Math.hypot(s.vx ?? 0, s.vz ?? 0);
/** Un jugador en campo abierto, mirando hacia -Z. */
const fresh = (): MoveState => ({ x: 0, y: 0, z: 0, vy: 0, onGround: true, vx: 0, vz: 0 });
const run = (s: MoveState, keys: number, ticks: number) => { for (let i = 0; i < ticks; i++) stepMove(s, keys, 0, DT, []); };

test("deslizarse: corriendo y pulsando la tecla sale con impulso, frena y termina", () => {
  const s = fresh();
  run(s, RUN, 15);
  assert.ok(Math.abs(speed(s) - SPRINT_SPEED) < 0.01, "corre a toda velocidad");
  run(s, RUN | KEY.SLIDE, 1);
  assert.ok(s.slide! > 0, "empieza a deslizarse");
  assert.ok(speed(s) > SPRINT_SPEED + 1 && speed(s) <= SLIDE_SPEED, `sale con impulso (${speed(s)})`);
  assert.ok(eyeHeight(s) < 1.2, "los ojos bajan");
  assert.ok(hitboxes(0, 0, 0, true).head.max[1] < hitboxes(0, 0, 0).head.max[1] - 0.5, "la cabeza queda más baja");
  // mantener la tecla no hace nada más; frena poco a poco
  let prev = speed(s);
  for (let i = 0; i < 10 && s.slide; i++) { run(s, RUN | KEY.SLIDE, 1); assert.ok(speed(s) <= prev + 1e-9); prev = speed(s); }
  run(s, RUN | KEY.SLIDE, Math.ceil(SLIDE_TIME / DT) + 2);
  assert.equal(s.slide, 0, "termina solo");
  // mantener la tecla pulsada no vuelve a deslizar, ni tampoco pulsarla durante la espera
  run(s, RUN, 1); run(s, RUN | KEY.SLIDE, 1);
  assert.ok(!s.slide, "hay que esperar antes de repetir");
  run(s, RUN, Math.ceil(SLIDE_COOLDOWN / DT) + 2);
  run(s, RUN | KEY.SLIDE, 1);
  assert.ok(s.slide! > 0, "pasada la espera se puede repetir");
});

test("deslizarse: caminando o quieto no se puede; saltar lo corta y conserva el impulso", () => {
  const walk = fresh();
  run(walk, KEY.FORWARD, 15);
  assert.ok(Math.abs(speed(walk) - MOVE_SPEED) < 0.01);
  run(walk, KEY.FORWARD | KEY.SLIDE, 1);
  assert.ok(!walk.slide, "caminando no");
  const still = fresh();
  run(still, KEY.SLIDE | KEY.SPRINT, 1);
  assert.ok(!still.slide, "quieto no");

  const s = fresh();
  run(s, RUN, 15);
  run(s, RUN | KEY.SLIDE, 3);
  const before = speed(s);
  run(s, RUN | KEY.JUMP, 1);
  assert.ok(!s.slide, "el salto corta el deslizamiento");
  assert.ok(!s.onGround && s.vy > 0, "y salta");
  assert.ok(speed(s) > SPRINT_SPEED && speed(s) >= before - 0.5, "conservando el impulso");
});

test("energía para correr: se gasta, se recarga sola y se puede usar a medias", () => {
  const s = fresh();
  run(s, RUN, 15);
  assert.ok(Math.abs(speed(s) - SPRINT_SPEED) < 0.01, "con la barra llena corre");
  // corriendo sin parar se vacía y pasa a caminar
  let ticks = 0;
  while (s.stamina! > 0 && ticks++ < 1000) run(s, RUN, 1);
  assert.ok(Math.abs(ticks * DT + 15 * DT - STAMINA_MAX) < 0.1, `dura unos ${STAMINA_MAX} s (${ticks * DT + 15 * DT})`);
  run(s, RUN, 10);
  assert.ok(Math.abs(speed(s) - MOVE_SPEED) < 0.01, `sin energía camina (${speed(s)})`);
  // la recarga empieza tras una breve espera, aunque siga con la tecla pulsada...
  assert.equal(s.stamina, 0, "espera antes de recargar");
  run(s, RUN, Math.ceil((STAMINA_DELAY + 1) / DT));
  const partial = s.stamina!;
  assert.ok(partial > STAMINA_MIN && partial < STAMINA_MAX * 0.5, `se recarga poco a poco (${partial})`);
  // ...pero no vuelve a correr a tirones mientras no suelte la tecla
  assert.ok(Math.abs(speed(s) - MOVE_SPEED) < 0.01, "tras agotarse hay que soltar la tecla");
  run(s, KEY.FORWARD, 1);
  // con lo acumulado ya puede volver a correr, sin esperar a que se llene
  run(s, RUN, 10);
  assert.ok(Math.abs(speed(s) - SPRINT_SPEED) < 0.01, "corre con la energía que tenga");
  assert.ok(s.stamina! < partial + 0.05, "y la gasta");
  // recarga completa en STAMINA_RECHARGE segundos
  run(s, 0, Math.ceil((STAMINA_DELAY + STAMINA_RECHARGE) / DT) + 2);
  assert.equal(s.stamina, STAMINA_MAX, "se llena");
});

test("energía para correr: con la barra casi vacía no se empieza a correr; deslizarse gasta energía", () => {
  const s = fresh();
  s.stamina = STAMINA_MIN * 0.5;
  s.staminaCd = STAMINA_DELAY;
  run(s, RUN, 5);
  assert.ok(Math.abs(speed(s) - MOVE_SPEED) < 0.01, "no alcanza para empezar a correr");
  const t = fresh();
  run(t, RUN, 15);
  const before = t.stamina!;
  run(t, RUN | KEY.SLIDE, 1);
  assert.ok(t.slide! > 0 && t.stamina! <= before - SLIDE_STAMINA, "el deslizamiento gasta energía");
});

// ---------- Hipercubo: trampolines, apariciones y que todo se pueda alcanzar ----------
import { MAPS } from "../../shared/src/maps";
import { PAD_RADIUS, SOLIDS, SUMMIT, TOP } from "../../shared/src/hipercubo";
import { PLAYER_HEIGHT, PLAYER_RADIUS } from "../../shared/src/constants";

const HC = MAPS.hipercubo;
const onTop = (x: number, y: number, z: number) =>
  y === 0 || HC.boxes.some((b) => Math.abs(b.max[1] - y) < 0.01 && x > b.min[0] - PLAYER_RADIUS && x < b.max[0] + PLAYER_RADIUS && z > b.min[2] - PLAYER_RADIUS && z < b.max[2] + PLAYER_RADIUS);
const blocked = (x: number, y: number, z: number) => HC.boxes.some((b) =>
  x + PLAYER_RADIUS > b.min[0] && x - PLAYER_RADIUS < b.max[0] && y + PLAYER_HEIGHT > b.min[1] && y < b.max[1] - 0.01 && z + PLAYER_RADIUS > b.min[2] && z - PLAYER_RADIUS < b.max[2]);

test("Hipercubo: cada trampolín lanza y aterriza en su destino, se pise por donde se pise", () => {
  assert.equal(HC.pads!.length, 4);
  for (const [i, p] of HC.pads!.entries()) {
    // se llega caminando desde 8 direcciones, mirando hacia el trampolín (y con W pulsada todo el vuelo)
    for (let k = 0; k < 8; k++) {
      const a = k * Math.PI / 4, off = PAD_RADIUS + 0.9;
      const sx = p.x + Math.cos(a) * off, sz = p.z + Math.sin(a) * off;
      if (blocked(sx, p.y, sz) || !onTop(sx, p.y, sz)) continue;
      const s: MoveState = { x: sx, y: p.y, z: sz, vy: 0, onGround: true, vx: 0, vz: 0 };
      const yaw = Math.atan2(s.x - p.x, s.z - p.z);
      let ticks = 0, launched = -1;
      while (ticks++ < 400) {
        stepMove(s, KEY.FORWARD | KEY.SPRINT, launched < 0 ? yaw : yaw + 1.3, DT, HC.boxes);
        if (launched < 0 && s.pad) { launched = ticks; assert.equal(s.pad, i + 1); continue; }
        if (launched >= 0 && !s.pad) break;
      }
      assert.ok(launched >= 0, `trampolín ${i} dirección ${k}: lanza`);
      assert.ok(s.onGround, `trampolín ${i} dirección ${k}: termina aterrizando (no chocando)`);
      assert.ok(Math.abs(s.y - p.ty) < 0.01, `trampolín ${i} dirección ${k}: aterriza a ${s.y.toFixed(2)} m y no a ${p.ty} m`);
      assert.ok(Math.hypot(s.x - p.tx, s.z - p.tz) < 0.6, `trampolín ${i} dirección ${k}: aterriza en (${s.x.toFixed(1)}, ${s.z.toFixed(1)})`);
      assert.equal(ticks - launched, p.n, `trampolín ${i}: vuela ${p.n} ticks`);
    }
  }
});

test("Hipercubo: saltar o caer sobre un trampolín también lanza; parado al lado, no", () => {
  const p = HC.pads![0];
  const s: MoveState = { x: p.x + PAD_RADIUS + 0.5, y: p.y, z: p.z, vy: 0, onGround: true, vx: 0, vz: 0 };
  for (let i = 0; i < 30; i++) stepMove(s, 0, 0, DT, HC.boxes);
  assert.ok(!s.pad && s.onGround, "al lado del trampolín no pasa nada");
  const j: MoveState = { x: p.x, y: p.y + 2, z: p.z, vy: 0, onGround: false, vx: 0, vz: 0 };
  for (let i = 0; i < 30 && !j.pad; i++) stepMove(j, 0, 0, DT, HC.boxes);
  assert.equal(j.pad, 1, "al caer encima, lanza");
});

test("Hipercubo: apariciones y botiquines sobre suelo firme y sin nada encima", () => {
  for (const sp of HC.spawns) {
    const y = sp.y ?? 0;
    assert.ok(onTop(sp.x, y, sp.z), `aparición (${sp.x}, ${y}, ${sp.z}) sobre algo`);
    assert.ok(!blocked(sp.x, y, sp.z), `aparición (${sp.x}, ${y}, ${sp.z}) libre`);
    assert.ok(HC.pads!.every((p) => Math.hypot(p.x - sp.x, p.z - sp.z) > PAD_RADIUS + 1 || Math.abs(p.y - y) > 1), "no aparece sobre un trampolín");
    const s: MoveState = { x: sp.x, y, z: sp.z, vy: 0, onGround: true, vx: 0, vz: 0 };
    for (let i = 0; i < 10; i++) stepMove(s, 0, sp.yaw, DT, HC.boxes);
    assert.ok(Math.abs(s.y - y) < 0.01 && Math.hypot(s.x - sp.x, s.z - sp.z) < 0.01, "se queda quieto donde aparece");
  }
  for (const pk of HC.pickups) assert.ok(onTop(pk.x, pk.y, pk.z) && !blocked(pk.x, pk.y, pk.z), `botiquín ${pk.id} sobre algo y libre`);
});

test("Hipercubo: la sala es cerrada y todos los cubos se alcanzan a pie desde el piso", () => {
  // nadie sale de la sala ni atraviesa el techo
  const s: MoveState = { x: 0, y: 0, z: 40, vy: 0, onGround: true, vx: 0, vz: 0 };
  for (let i = 0; i < 300; i++) stepMove(s, KEY.FORWARD | KEY.SPRINT | KEY.JUMP, Math.PI, DT, HC.boxes);
  assert.ok(s.z < 50 - PLAYER_RADIUS + 0.01, "la pared sur frena");
  const up: MoveState = { x: 0, y: TOP - 3, z: 30, vy: 20, onGround: false, vx: 0, vz: 0 };
  for (let i = 0; i < 20; i++) stepMove(up, 0, 0, DT, HC.boxes);
  assert.ok(up.y + PLAYER_HEIGHT <= TOP + 0.01, "el techo frena");
  // superficies donde se puede estar de pie: saltos de hasta 1,15 m de alto y 1,8 m de lado (o bajar)
  const inside = (o: (typeof SOLIDS)[number], x: number, z: number) => x > o.a[0] && x < o.b[0] && z > o.a[2] && z < o.b[2];
  const surf = SOLIDS.filter((o) => {
    const h = o.b[1], w = o.b[0] - o.a[0], d = o.b[2] - o.a[2], ix = Math.min(0.3, w / 2 - 0.05), iz = Math.min(0.3, d / 2 - 0.05);
    if (h >= TOP - 1.9) return false;
    for (const fx of [0, 0.5, 1]) for (const fz of [0, 0.5, 1]) {
      const x = o.a[0] + ix + (w - 2 * ix) * fx, z = o.a[2] + iz + (d - 2 * iz) * fz;
      if (!SOLIDS.some((q) => q !== o && q.a[1] < h + 1.85 && q.b[1] > h + 0.02 && inside(q, x, z))) return true;
    }
    return false;
  });
  const gap = (p: (typeof SOLIDS)[number], q: (typeof SOLIDS)[number]) =>
    Math.hypot(Math.max(0, q.a[0] - p.b[0], p.a[0] - q.b[0]), Math.max(0, q.a[2] - p.b[2], p.a[2] - q.b[2]));
  const seen = new Set(surf.filter((q) => q.b[1] <= 1.15));
  const queue = [...seen];
  while (queue.length) {
    const p = queue.shift()!;
    for (const q of surf) {
      if (seen.has(q)) continue;
      if ((q.b[1] - p.b[1] <= 1.15 && gap(p, q) <= 1.8) || (q.b[1] <= p.b[1] && gap(p, q) <= 3.2)) { seen.add(q); queue.push(q); }
    }
  }
  const missing = surf.filter((q) => !seen.has(q));
  assert.equal(missing.length, 0, `cubos sin alcance: ${JSON.stringify(missing.slice(0, 3))}`);
  assert.ok(surf.some((q) => q.b[1] === SUMMIT && seen.has(q)), "se llega a la cima");
  assert.ok(surf.length > 450, `hay ${surf.length} superficies`);
});
