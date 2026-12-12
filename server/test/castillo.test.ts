// Pruebas de «El Castillo» con la física real del juego: apariciones, botiquines, barandas que solo frenan el paso
// y que nadie se salga del castillo ni suba a los tejados.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DT, KEY, PLAYER_HEIGHT, PLAYER_RADIUS } from "../../shared/src/constants";
import { lineOfSight, rayMap, stepMove, type MoveState } from "../../shared/src/physics";
import type { Box } from "../../shared/src/map";
import { MAPS, PLAYABLE_MAPS } from "../../shared/src/maps";
import { BOUNDS, CELL, Y0 } from "../../shared/src/castillo";

const M = MAPS.castillo;
const B = M.boxes;
const at = (x: number, y: number, z: number, ground = false): MoveState => ({ x, y, z, vy: 0, onGround: ground, vx: 0, vz: 0 });
const sim = (s: MoveState, keys: number, yaw: number, ticks: number, boxes: Box[] = B) => { for (let i = 0; i < ticks; i++) stepMove(s, keys, yaw, DT, boxes); };
const blocked = (x: number, y: number, z: number) => B.some((b) =>
  x + PLAYER_RADIUS > b.min[0] && x - PLAYER_RADIUS < b.max[0] && y + PLAYER_HEIGHT > b.min[1] && y < b.max[1] - 0.01 && z + PLAYER_RADIUS > b.min[2] && z - PLAYER_RADIUS < b.max[2]);

test("El Castillo: se registra con 16 jugadores, 16 apariciones y 7 botiquines", () => {
  assert.ok(M.castle);
  assert.ok(PLAYABLE_MAPS.includes("castillo"));
  assert.equal(M.name, "El Castillo");
  assert.equal(M.maxPlayers, 16);
  assert.equal(M.spawns.length, 16);
  assert.equal(M.pickups.length, 7);
  assert.equal(new Set(M.pickups.map((p) => p.id)).size, 7);
  // la bodega es el suelo del juego (y = 0): nada queda por debajo
  assert.equal(CELL.y + Y0, 0);
  assert.ok(B.every((b) => b.min[1] >= -0.5), "ninguna caja hundida bajo el suelo");
});

test("El Castillo: apariciones libres, en el suelo y quietas; botiquines sobre el piso", () => {
  for (const sp of M.spawns) {
    const tag = `aparición (${sp.x}, ${sp.y}, ${sp.z})`;
    assert.ok(!blocked(sp.x, sp.y!, sp.z), `${tag} libre`);
    const s = at(sp.x, sp.y! + 0.05, sp.z);
    sim(s, 0, sp.yaw, 30);
    assert.ok(s.onGround, `${tag} en el suelo`);
    assert.ok(Math.abs(s.y - sp.y!) < 0.12 && Math.hypot(s.x - sp.x, s.z - sp.z) < 0.05, `${tag} quieta (y → ${s.y.toFixed(2)})`);
  }
  for (const pk of M.pickups) {
    const s = at(pk.x, pk.y + 0.3, pk.z);
    sim(s, 0, 0, 20);
    assert.ok(Math.abs(s.y - pk.y) < 0.15 && !blocked(pk.x, pk.y + 0.05, pk.z), `botiquín ${pk.id} sobre el piso (${pk.y.toFixed(2)} → ${s.y.toFixed(2)})`);
  }
});

test("Barandas y bordes de azotea: frenan el paso, pero no las balas ni la vista", () => {
  const rail: Box = { min: [-5, 0, -0.1], max: [5, 1.1, 0.1], kind: "invisible", hidden: true, walkOnly: true };
  const boxes: Box[] = [rail];
  // la bala y la vista lo atraviesan
  assert.equal(rayMap(0, 0.8, -3, 0, 0, 1, 6, boxes), 6);
  assert.ok(lineOfSight(0, 0.8, -3, 0, 0.8, 3, boxes));
  // caminar contra ella no la cruza (mirando hacia +Z: yaw = π)
  const s = at(0, 0, -2, true);
  sim(s, KEY.FORWARD, Math.PI, 60, boxes);
  assert.ok(s.z < -0.1 - PLAYER_RADIUS + 0.03, `se queda del lado de partida (z ${s.z.toFixed(2)})`);
  // en el castillo hay barandas así y todas son invisibles
  const walk = B.filter((b) => b.walkOnly);
  assert.ok(walk.length > 20);
  assert.ok(walk.every((b) => b.kind === "invisible"));
});

test("El Castillo: corriendo y saltando sin parar nadie sale del castillo ni sube a los tejados", () => {
  let seed = 12345;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const keysets = [KEY.FORWARD, KEY.FORWARD | KEY.JUMP, KEY.FORWARD | KEY.SPRINT | KEY.JUMP, KEY.FORWARD | KEY.LEFT | KEY.JUMP, KEY.FORWARD | KEY.RIGHT];
  for (const sp of M.spawns) {
    const s = at(sp.x, sp.y!, sp.z, true);
    let yaw = sp.yaw, keys: number = KEY.FORWARD;
    for (let t = 0; t < 30 * 40; t++) {
      if (t % 18 === 0) { yaw = rnd() * Math.PI * 2; keys = keysets[(rnd() * keysets.length) | 0]; }
      stepMove(s, keys, yaw, DT, B);
      const tag = `desde (${sp.x}, ${sp.y}, ${sp.z}) en el tick ${t}: (${s.x.toFixed(1)}, ${s.y.toFixed(1)}, ${s.z.toFixed(1)})`;
      assert.ok(s.x > BOUNDS.minX && s.x < BOUNDS.maxX && s.z > BOUNDS.minZ && s.z < BOUNDS.maxZ, `dentro del castillo ${tag}`);
      // el punto más alto que se pisa es la azotea de las torres (y 15 del diseño) con su parapeto
      assert.ok(s.y < 15 + Y0 + 2.2, `sin subir a los tejados ${tag}`);
      assert.ok(s.y > -0.01, `sin caer bajo el suelo ${tag}`);
    }
  }
});
