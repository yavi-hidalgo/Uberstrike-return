// Pruebas de «Tres Islas» con la física real del juego: relieve, agua, aire, túnel, galeón y trampolines.
import { test } from "node:test";
import assert from "node:assert/strict";
import { AIR_MAX, DT, FLOAT_DEPTH, KEY, PLAYER_HEIGHT, PLAYER_RADIUS, SWIM_DEPTH } from "../../shared/src/constants";
import { eyeHeight, lineOfSight, rayMap, rayMapHit, stepMove, type MoveState } from "../../shared/src/physics";
import { MAPS } from "../../shared/src/maps";
import { HATCH, HX, Hs, PIER, SHIP, TERRAIN, TUN, WELLS, WS, hullHalf } from "../../shared/src/islas";
import { PAD_RADIUS } from "../../shared/src/hipercubo";

const M = MAPS.islas;
const B = M.boxes;
const at = (x: number, y: number, z: number, ground = false): MoveState => ({ x, y, z, vy: 0, onGround: ground, vx: 0, vz: 0 });
/** Simula `ticks` ticks con las mismas teclas y la misma mirada. */
const sim = (s: MoveState, keys: number, yaw: number, ticks: number, pitch = 0, each?: (s: MoveState) => void) => {
  for (let i = 0; i < ticks; i++) { stepMove(s, keys, yaw, DT, B, 1, pitch); each?.(s); }
};
// mirar hacia +X, -X, +Z o -Z (forwardVector(yaw) = (-sen, -cos))
const EAST = -Math.PI / 2, WEST = Math.PI / 2, SOUTH = Math.PI, NORTH = 0;
const blocked = (x: number, y: number, z: number) => B.some((b) =>
  x + PLAYER_RADIUS > b.min[0] && x - PLAYER_RADIUS < b.max[0] && y + PLAYER_HEIGHT > b.min[1] && y < b.max[1] - 0.01 && z + PLAYER_RADIUS > b.min[2] && z - PLAYER_RADIUS < b.max[2]);
const floatY = WS - FLOAT_DEPTH;

test("Tres Islas: el mapa se registra con relieve, agua, 16 jugadores y 4 trampolines", () => {
  assert.ok(M.terrain && M.terrain.water === WS);
  assert.equal(M.maxPlayers, 16);
  assert.equal(M.pads!.length, 4);
  assert.equal(M.spawns.length, 16);
  assert.equal(M.pickups.length, 7);
});

test("Tres Islas: apariciones en suelo firme, sin nada encima y sin moverse al quedarse quieto", () => {
  for (const sp of M.spawns) {
    const s = at(sp.x, sp.y!, sp.z, true);
    assert.ok(!blocked(sp.x, sp.y!, sp.z), `aparición (${sp.x.toFixed(1)}, ${sp.z.toFixed(1)}) libre`);
    sim(s, 0, sp.yaw, 30);
    assert.ok(s.onGround && !s.swim, `aparición (${sp.x.toFixed(1)}, ${sp.z.toFixed(1)}) en tierra`);
    assert.ok(Math.abs(s.y - sp.y!) < 0.12 && Math.hypot(s.x - sp.x, s.z - sp.z) < 0.05, `aparición (${sp.x.toFixed(1)}, ${sp.z.toFixed(1)}) quieta (y ${sp.y!.toFixed(2)} → ${s.y.toFixed(2)})`);
    assert.ok(M.pads!.every((p) => Math.hypot(p.x - sp.x, p.z - sp.z) > PAD_RADIUS + 1), "no aparece sobre un trampolín");
  }
  for (const pk of M.pickups) {
    // bajo el agua se flota: para llegar al fondo se bucea (Ctrl)
    const s = at(pk.x, pk.y + 0.3, pk.z);
    sim(s, pk.y + SWIM_DEPTH < WS ? KEY.SLIDE : 0, 0, 20);
    assert.ok(Math.abs(s.y - pk.y) < 0.35 && !blocked(pk.x, pk.y + 0.05, pk.z), `botiquín ${pk.id} sobre el suelo (${pk.y.toFixed(2)} → ${s.y.toFixed(2)})`);
  }
});

test("Tres Islas: cada trampolín lanza y aterriza en su destino", () => {
  for (const [i, p] of M.pads!.entries()) {
    let tried = 0;
    for (let k = 0; k < 8; k++) {
      const a = k * Math.PI / 4, off = PAD_RADIUS + 1.5;
      const sx = p.x + Math.cos(a) * off, sz = p.z + Math.sin(a) * off, sy = Hs(sx, sz);
      if (sy < WS - 0.3 || blocked(sx, sy, sz)) continue;
      const s = at(sx, sy + 0.05, sz);
      sim(s, 0, 0, 10);
      const yaw = Math.atan2(s.x - p.x, s.z - p.z);
      let ticks = 0, launched = -1;
      while (ticks++ < 400) {
        stepMove(s, KEY.FORWARD, launched < 0 ? yaw : yaw + 1.3, DT, B);
        if (launched < 0 && s.pad) { launched = ticks; assert.equal(s.pad, i + 1); continue; }
        if (launched >= 0 && !s.pad) break;
      }
      tried++;
      assert.ok(launched >= 0, `trampolín ${i} dirección ${k}: lanza`);
      assert.ok(s.onGround, `trampolín ${i} dirección ${k}: aterriza (no choca)`);
      assert.ok(Math.abs(s.y - p.ty) < 0.01, `trampolín ${i} dirección ${k}: aterriza a ${s.y.toFixed(2)} m y no a ${p.ty} m`);
      assert.ok(Math.hypot(s.x - p.tx, s.z - p.tz) < 0.6, `trampolín ${i} dirección ${k}: aterriza en (${s.x.toFixed(1)}, ${s.z.toFixed(1)})`);
    }
    assert.ok(tried >= 3, `trampolín ${i}: se llega por ${tried} lados`);
  }
});

test("Tres Islas: en el agua se flota con la cabeza fuera; bajo el agua el aire se gasta y se recupera al salir", () => {
  const s = at(20, Hs(20, 60), 60, true);
  sim(s, 0, NORTH, 30 * 8);
  assert.ok(s.swim, "nada");
  assert.ok(Math.abs(s.y - floatY) < 0.05, `flota en la superficie (pies a ${s.y.toFixed(2)})`);
  assert.ok(s.y + eyeHeight(s) > WS && s.air === AIR_MAX, "con los ojos fuera respira");
  // bucear: mirando hacia abajo y nadando hacia delante
  sim(s, KEY.FORWARD, NORTH, 30, -1.2);
  assert.ok(s.y < floatY - 1.5, `baja nadando (${s.y.toFixed(2)})`);
  // abajo, sin aire en 15 s
  sim(s, KEY.SLIDE, NORTH, 30 * 16);
  assert.ok(s.y < Hs(s.x, s.z) + 0.05, "Ctrl lo lleva al fondo");
  assert.equal(s.air, 0, "sin aire tras 15 s");
  // soltando todo vuelve a la superficie y el aire se llena enseguida
  let up = 0;
  sim(s, 0, NORTH, 30 * 12, 0, (q) => { if (!up && q.y + eyeHeight(q) > WS) up = 1; else if (up) up++; });
  assert.ok(up > 0, "sube solo");
  assert.equal(s.air, AIR_MAX, "aire lleno");
  // Espacio en mar abierto no lo saca del agua
  sim(s, KEY.JUMP, NORTH, 30);
  assert.ok(s.swim && s.y < floatY + 0.05, "en mar abierto no salta fuera del agua");
});

test("Tres Islas: de la playa se entra al agua caminando y se vuelve a salir", () => {
  // playa sur de la isla oeste: se busca el borde del agua bajando hacia el sur
  const x = -100;
  let z = 0;
  while (Hs(x, z) > WS + 0.3) z += 0.5;
  const s = at(x, Hs(x, z - 3), z - 3, true);
  sim(s, 0, SOUTH, 10);
  assert.ok(s.onGround && !s.swim, "empieza en la arena");
  let swam = false;
  sim(s, KEY.FORWARD, SOUTH, 30 * 6, 0, (q) => { swam ||= !!q.swim; });
  assert.ok(swam, "al meterse se pone a nadar");
  sim(s, KEY.FORWARD, NORTH, 30 * 9);
  assert.ok(!s.swim && s.onGround && s.y > WS, `sale caminando a la arena (y ${s.y.toFixed(2)})`);
});

test("Tres Islas: el túnel se cruza nadando por debajo de la isla mayor, con techo y pozos para respirar", () => {
  const s = at(0, Hs(0, -45) + 0.2, -45);
  let maxHead = 0, wellBreath = false;
  sim(s, KEY.FORWARD, SOUTH, 30 * 30, -0.25, (q) => {
    if (Math.abs(q.z) < TUN.z - 0.5) maxHead = Math.max(maxHead, q.y + PLAYER_HEIGHT);
  });
  assert.ok(s.z > TUN.z + 2, `sale por la otra boca (z ${s.z.toFixed(1)})`);
  assert.ok(maxHead <= TUN.h + 0.01, `el techo del túnel frena (cabeza a ${maxHead.toFixed(2)} m)`);
  // desde el túnel, bajo un pozo, se sube a respirar
  const w = at(WELLS[1][0], 0.5, WELLS[1][1]);
  sim(w, 0, NORTH, 30 * 10, 0, (q) => { if (q.y + eyeHeight(q) > WS) wellBreath = true; });
  assert.ok(wellBreath && Math.abs(w.y - floatY) < 0.1, `en el pozo asoma la cabeza (pies a ${w.y.toFixed(2)})`);
  // fuera del pozo, en el túnel, subir choca con el techo
  const c = at(0, 0.5, -25);
  sim(c, KEY.JUMP, NORTH, 30 * 3);
  assert.ok(c.y + PLAYER_HEIGHT <= TUN.h + 0.01, "no atraviesa el techo");
});

test("Tres Islas: nadando, Espacio con un borde delante sube al muelle y a la cubierta del galeón", () => {
  // agua junto al muelle (lado este), mirando hacia el muelle
  const s = at(PIER.x1 + 0.45, Hs(PIER.x1 + 0.45, -24.2), -24.2, true);
  sim(s, 0, WEST, 10);
  assert.ok(s.swim, "está en el agua");
  // se suelta Espacio al pisar el muelle (si no, salta otra vez y se cae por el otro lado)
  for (let i = 0; i < 40 && !(s.onGround && !s.swim); i++) stepMove(s, KEY.FORWARD | KEY.JUMP, WEST, DT, B);
  sim(s, 0, WEST, 10);
  assert.ok(s.onGround && Math.abs(s.y - PIER.top) < 0.01 && s.x > PIER.x0 && s.x < PIER.x1, `sube al muelle (y ${s.y.toFixed(2)})`);
  // dentro de la bodega, bajo la escotilla, flotando: sube a la cubierta
  const hx = SHIP.x + HATCH.x1 - 0.6, hz = SHIP.z;
  const h = at(hx, floatY, hz);
  sim(h, 0, EAST, 20);
  assert.ok(h.swim, "flota dentro del casco");
  for (let i = 0; i < 45 && !(h.onGround && !h.swim); i++) stepMove(h, KEY.FORWARD | KEY.JUMP, EAST, DT, B);
  sim(h, KEY.FORWARD, EAST, 15);
  assert.ok(h.onGround && h.y >= SHIP.deck - 0.01, `sube a la cubierta (y ${h.y.toFixed(2)})`);
});

test("Tres Islas: se entra nadando al galeón por el boquete del casco", () => {
  const wo = hullHalf(0) * 0.97;
  const s = at(SHIP.x, 1.6, SHIP.z - wo - 2.5);
  sim(s, KEY.FORWARD, SOUTH, 30 * 4, -0.2);
  assert.ok(s.z > SHIP.z - wo + 1 && s.y < WS, `entra a la bodega (z ${s.z.toFixed(1)}, y ${s.y.toFixed(2)})`);
});

test("Tres Islas: los acantilados frenan, los disparos chocan con el relieve y nadie sale del mapa", () => {
  // a los pies de una pared de roca, caminar contra ella no la sube
  let found = 0;
  for (let x = -70; x < 70 && found < 6; x += 0.5) for (let z = -40; z < 40 && found < 6; z += 0.5) {
    const h = Hs(x, z);
    if (h < WS + 0.6 || Hs(x + 2.5, z) - h < 3.5 || blocked(x, h, z)) continue;
    if (Math.hypot(Hs(x + 0.4, z) - Hs(x - 0.4, z), Hs(x, z + 0.4) - Hs(x, z - 0.4)) > 0.25) continue;
    const s = at(x, h + 0.02, z);
    sim(s, 0, EAST, 10);
    if (!s.onGround || Math.abs(s.x - x) > 0.1) continue;
    found++;
    sim(s, KEY.FORWARD, EAST, 60);
    assert.ok(s.y < h + 2, `pared en (${x}, ${z}): no se sube caminando (de ${h.toFixed(1)} a ${s.y.toFixed(1)})`);
  }
  assert.ok(found >= 3, `se probaron ${found} paredes`);
  // la isla mayor tapa la vista de un lado al otro; por encima del mar se ve lejos
  assert.ok(!lineOfSight(-60, 8, 0, 60, 8, 0, B), "la isla tapa");
  assert.ok(lineOfSight(-30, 8, 72, 30, 8, 72, B), "sobre el mar se ve");
  assert.ok(lineOfSight(-20, 3, 72, 20, 3, 72, B), "bajo el agua también se ve");
  assert.ok(!lineOfSight(-40, 8, 50, -40, 8, 74, B), "el galeón tapa");
  const t = rayMap(-60, 8, 0, 1, 0, 0, 200, B);
  assert.ok(t > 10 && t < 40 && Hs(-60 + t, 0) > 7.9, `el disparo choca con la isla (a ${t.toFixed(1)} m)`);
  const hit = rayMapHit(-60, 8, 0.3, 1, -0.05, 0, 200, B);
  assert.ok(hit.kind === "ground" || hit.kind === "rock");
  assert.ok(hit.normal[0] < 0, "la normal mira hacia el tirador");
  // en el túnel el disparo sigue derecho; hacia arriba choca con el techo
  assert.ok(rayMap(0, 1.5, -30, 0, 0, 1, 50, B) >= 50, "el túnel está libre");
  assert.ok(Math.abs(rayMap(0, 1.5, -25, 0, 1, 0, 20, B) - (TUN.h - 1.5)) < 0.02, "el techo del túnel para el disparo");
  assert.ok(TERRAIN.solid(0, 6, -25) && !TERRAIN.solid(0, 2, -25), "roca encima del túnel, agua dentro");
  // borde del mapa
  const e = at(HX - 3, floatY, 0);
  sim(e, KEY.FORWARD, EAST, 30 * 3);
  assert.ok(e.x <= HX - PLAYER_RADIUS + 0.01, "el borde frena");
});

test("Tres Islas: hondo se nada, por las rodillas se camina", () => {
  assert.ok(SWIM_DEPTH < FLOAT_DEPTH, "se flota más hondo de lo que hace falta para nadar");
});
