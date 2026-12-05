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
