// Pruebas de la «Estación orbital» con la física real del juego: apariciones, botiquines, barandas y campo de fuerza
// que solo frenan el paso, y que nadie se salga de la estación ni suba a los techos.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DT, KEY, PLAYER_HEIGHT, PLAYER_RADIUS } from "../../shared/src/constants";
import { lineOfSight, rayMap, stepMove, type MoveState } from "../../shared/src/physics";
import type { Box } from "../../shared/src/map";
import { MAPS, PLAYABLE_MAPS } from "../../shared/src/maps";
import { BOUNDS, HGR, PIECES, TUN, Y0 } from "../../shared/src/estacion";

const M = MAPS.station;
const B = M.boxes;
const at = (x: number, y: number, z: number, ground = false): MoveState => ({ x, y, z, vy: 0, onGround: ground, vx: 0, vz: 0 });
const sim = (s: MoveState, keys: number, yaw: number, ticks: number) => { for (let i = 0; i < ticks; i++) stepMove(s, keys, yaw, DT, B); };
const blocked = (x: number, y: number, z: number) => B.some((b) =>
  x + PLAYER_RADIUS > b.min[0] && x - PLAYER_RADIUS < b.max[0] && y + PLAYER_HEIGHT > b.min[1] && y < b.max[1] - 0.01 && z + PLAYER_RADIUS > b.min[2] && z - PLAYER_RADIUS < b.max[2]);

test("Estación orbital: se registra con 16 jugadores, 16 apariciones y 9 botiquines", () => {
  assert.ok(M.orbital);
  assert.ok(PLAYABLE_MAPS.includes("station"));
  assert.equal(M.name, "Estación orbital");
  assert.equal(M.maxPlayers, 16);
  assert.equal(M.spawns.length, 16);
  assert.equal(M.pickups.length, 9);
  assert.equal(new Set(M.pickups.map((p) => p.id)).size, 9);
  // los túneles son el suelo del juego (y = 0): nada queda por debajo
  assert.equal(TUN.y + Y0, 0);
  assert.ok(B.every((b) => b.min[1] >= -0.5), "ninguna caja hundida bajo el suelo");
  // el cliente dibuja lo mismo que choca: cada pieza tiene nombre de función
  assert.ok(PIECES.length > 500 && PIECES.every((p) => typeof p[0] === "string"));
});

test("Estación orbital: apariciones libres, en el suelo y quietas; botiquines sobre el piso", () => {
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

test("Estación orbital: barandas y campo de fuerza frenan el paso, pero no las balas ni la vista", () => {
  const walk = B.filter((b) => b.walkOnly);
  assert.ok(walk.length > 50);
  assert.ok(walk.every((b) => b.kind === "invisible"));
  // desde el hangar se dispara a través del campo de fuerza hacia el espacio, pero no se puede salir
  const y = 2 + Y0;
  assert.ok(lineOfSight(0, y, HGR.z1 - 3, 0, y, HGR.z1 + 3, B), "se ve a través del campo de fuerza");
  assert.equal(rayMap(0, y, HGR.z1 - 3, 0, 0, 1, 6, B), 6, "las balas lo atraviesan");
  const s = at(0, 0.5 + Y0, HGR.z1 - 3, true);
  sim(s, KEY.FORWARD | KEY.SPRINT, Math.PI, 90);
  assert.ok(s.z < HGR.z1, `no sale por la bahía (z ${s.z.toFixed(2)})`);
});

test("Estación orbital: corriendo y saltando sin parar nadie sale de la estación ni sube a los techos", () => {
  let seed = 4321;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const keysets = [KEY.FORWARD, KEY.FORWARD | KEY.JUMP, KEY.FORWARD | KEY.SPRINT | KEY.JUMP, KEY.FORWARD | KEY.LEFT | KEY.JUMP, KEY.FORWARD | KEY.RIGHT];
  let top = 0;
  for (const sp of M.spawns) {
    const s = at(sp.x, sp.y!, sp.z, true);
    let yaw = sp.yaw, keys: number = KEY.FORWARD;
    for (let t = 0; t < 30 * 40; t++) {
      if (t % 18 === 0) { yaw = rnd() * Math.PI * 2; keys = keysets[(rnd() * keysets.length) | 0]; }
      stepMove(s, keys, yaw, DT, B);
      top = Math.max(top, s.y);
      const tag = `desde (${sp.x}, ${sp.y}, ${sp.z}) en el tick ${t}: (${s.x.toFixed(1)}, ${s.y.toFixed(1)}, ${s.z.toFixed(1)})`;
      assert.ok(s.x > BOUNDS.minX && s.x < BOUNDS.maxX && s.z > BOUNDS.minZ && s.z < BOUNDS.maxZ, `dentro de la estación ${tag}`);
      // lo más alto que se pisa son las pasarelas y el balcón (y 5 del diseño) y el techo de la lanzadera
      assert.ok(s.y < 5 + Y0 + 1.1 + 1.5, `sin subir a los techos ${tag}`);
      assert.ok(s.y > -0.01, `sin caer bajo el suelo ${tag}`);
    }
  }
  assert.ok(top > 5 + Y0 - 0.1, `alguien llegó a las pasarelas (máximo ${top.toFixed(2)})`);
});
