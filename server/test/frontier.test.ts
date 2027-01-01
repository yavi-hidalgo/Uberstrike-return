// Pruebas del mapa Orbital Frontier: se llega a todo, nadie se cae y los dos lados son iguales.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DT, KEY, PLAYER_HEIGHT } from "../../shared/src/constants";
import { BOXES, PICKUPS, SPAWNS, VACIO, Y0, ZONAS } from "../../shared/src/frontier";
import { mapById } from "../../shared/src/maps";
import { lineOfSight, rayMap, rayMapHit, stepMove, type MoveState } from "../../shared/src/physics";
import { enPlanta, esferaEnPrisma, prisma } from "../../shared/src/prismas";
import { Rutas } from "../src/rutas";

const map = mapById("frontier");
const rutas = new Rutas(map);
const nuevo = (x: number, y: number, z: number): MoveState => ({ x, y, z, vy: 0, onGround: true, vx: 0, vz: 0 });
/** Camina con la física del juego siguiendo las rutas; devuelve los segundos que tarda (Infinity si no llega). */
function camina(s: MoveState, x: number, z: number, variante: number, keys = KEY.FORWARD | KEY.SPRINT, cerca = 1.5): number {
  for (let i = 0; i < 90 / DT; i++) {
    if (Math.hypot(s.x - x, s.z - z) < cerca) return i * DT;
    const p = rutas.siguiente(s.x, s.z, x, z, variante) ?? { x, z };
    stepMove(s, keys, Math.atan2(-(p.x - s.x), -(p.z - s.z)), DT, BOXES);
    if (s.y < Y0 - 1) return Infinity;
  }
  return Infinity;
}

test("frontier: las apariciones quedan de pie sobre el piso, libres, ocho por equipo", () => {
  assert.equal(SPAWNS.filter((s) => s.equipo === 0).length, 8);
  assert.equal(SPAWNS.filter((s) => s.equipo === 1).length, 8);
  for (const sp of SPAWNS) {
    const s = nuevo(sp.x, sp.y!, sp.z);
    for (let i = 0; i < 30; i++) stepMove(s, 0, 0, DT, BOXES);
    assert.ok(s.onGround && Math.abs(s.y - sp.y!) < 0.1, `de pie en ${sp.x},${sp.z}: ${s.y}`);
    assert.ok(Math.hypot(s.x - sp.x, s.z - sp.z) < 0.02, `nada lo empuja en ${sp.x},${sp.z}`);
  }
});

test("frontier: desde cada cuartel se camina a las cinco zonas y a todos los botiquines", () => {
  for (const equipo of [0, 1]) {
    const sp = SPAWNS.find((s) => s.equipo === equipo)!;
    for (const z of ZONAS) {
      for (let v = 0; v < 4; v++) {
        const s = nuevo(sp.x, sp.y!, sp.z), t = camina(s, z.x, z.z, v);
        assert.ok(t < 60, `equipo ${equipo} a ${z.id} por la ruta ${v}: ${t} s (queda en ${s.x.toFixed(1)}, ${s.y.toFixed(1)}, ${s.z.toFixed(1)})`);
        assert.ok(Math.abs(s.y - z.y) < 0.6, `el piso de ${z.id} está a la altura de la zona (${s.y} y ${z.y})`);
      }
    }
    for (const p of PICKUPS) {
      const s = nuevo(sp.x, sp.y!, sp.z), t = camina(s, p.x, p.z, 0, KEY.FORWARD, 0.9);
      assert.ok(t < 80 && Math.abs(s.y - p.y) < 0.8, `equipo ${equipo} al botiquín ${p.id}: ${t} s, altura ${s.y} y ${p.y}`);
    }
  }
});

test("frontier: nadie se cae ni se queda metido en una pared, aunque corra y salte sin mirar", () => {
  let semilla = 7;
  const azar = () => ((semilla = (semilla * 48271) % 2147483647) / 2147483647);
  const celdas = [...rutas.y.keys()].filter((c) => rutas.y[c] === rutas.y[c]);
  const solidos = BOXES.filter((b) => b.kind !== "invisible");
  for (let n = 0; n < 260; n++) {
    const c = celdas[Math.floor(azar() * celdas.length)], [x, z] = rutas.centro(c), s = nuevo(x, rutas.y[c] + 0.05, z);
    let yaw = azar() * 7, quieto = 0;
    for (let i = 0; i < 360; i++) {
      if (azar() < 0.03) yaw = azar() * 7;
      const keys = KEY.FORWARD | (azar() < 0.8 ? KEY.SPRINT : 0) | (azar() < 0.2 ? KEY.JUMP : 0) | (azar() < 0.05 ? KEY.SLIDE : 0);
      stepMove(s, keys, yaw, DT, BOXES);
      assert.ok(s.y > Y0 - 1, `se cae en ${s.x.toFixed(1)}, ${s.y.toFixed(1)}, ${s.z.toFixed(1)} (sale de ${x.toFixed(1)}, ${z.toFixed(1)})`);
      quieto = s.onGround ? 0 : quieto + 1;
      assert.ok(quieto < 90, `queda colgado en ${s.x.toFixed(1)}, ${s.y.toFixed(1)}, ${s.z.toFixed(1)}`);
    }
    const ojos = s.y + PLAYER_HEIGHT / 2;
    for (const b of solidos) if (!b.poly!.hi && !b.poly!.lo && ojos > b.min[1] && ojos < b.max[1]) assert.ok(!enPlanta(b, s.x, s.z, -0.05), `metido en una pared en ${s.x.toFixed(1)}, ${s.z.toFixed(1)}`);
  }
});

test("frontier: los dos lados son un espejo y las zonas quedan a la misma distancia", () => {
  const [A, B, C, D, E] = ZONAS;
  assert.equal(A.x, -E.x); assert.equal(A.z, E.z); assert.equal(A.y, E.y);
  const dist = (a: { x: number; z: number }, b: { x: number; z: number }) => rutas.distancia(a.x, a.z, b.x, b.z);
  const rojo = SPAWNS[0], azul = SPAWNS[8];
  const parecido = (a: number, b: number, que: string, margen = 0.06) => assert.ok(Math.abs(a - b) / Math.max(a, b) < margen, `${que}: ${a.toFixed(0)} y ${b.toFixed(0)} m`);
  parecido(dist(rojo, A), dist(azul, E), "a la zona propia");
  parecido(dist(rojo, C), dist(azul, C), "al centro");
  parecido(dist(rojo, D), dist(azul, B), "a la zona neutral cercana");
  parecido(dist(rojo, B), dist(azul, D), "a la zona neutral lejana", 0.15);
  // los puentes, las escaleras y los túneles del oeste tienen su espejo en el este
  const firma = (signo: number) => BOXES.filter((b) => b.walkOnly === undefined && (b.min[0] + b.max[0]) * signo > 60).map((b) => [(Math.abs(b.min[0] + b.max[0]) / 2).toFixed(1), b.min[1].toFixed(1), b.max[1].toFixed(1), ((b.min[2] + b.max[2]) / 2).toFixed(1)].join("/"));
  const o = new Set(firma(-1)), e = firma(1), iguales = e.filter((f) => o.has(f)).length;
  assert.ok(iguales / e.length > 0.7, `choques con espejo: ${iguales} de ${e.length}`); // el resto es el cambio de B por la plataforma de bobinas
  const vida = (signo: number) => PICKUPS.filter((p) => p.x * signo > 1).reduce((t, p) => t + p.amount, 0);
  assert.equal(vida(-1), vida(1), "la misma vida a cada lado");
});

test("frontier: las balas paran en paredes y coberturas, no en los bordes invisibles ni en el vacío", () => {
  const C = ZONAS[2];
  // del centro hacia arriba no hay nada
  assert.equal(rayMap(C.x, C.y + 1.6, C.z, 0, 1, 0, 200, BOXES), 200);
  // hacia abajo da con el piso, con la normal hacia arriba
  const h = rayMapHit(C.x, C.y + 1.6, C.z, 0, -1, 0, 50, BOXES)!;
  assert.ok(h && Math.abs(h.t - 1.5) < 0.3 && h.normal[1] > 0.9, JSON.stringify(h));
  // por fuera de las plataformas no hay suelo
  assert.equal(rayMapHit(-10, 40, 72, 0, -1, 0, 60, BOXES).kind, null);
  // de una base no se ve la otra por el centro: el núcleo tapa
  const ojo = (z: { x: number; y: number; z: number }) => [z.x, z.y + 1.6, z.z] as const;
  const [a, e] = [ojo(ZONAS[0]), ojo(ZONAS[4])];
  assert.ok(!lineOfSight(a[0], a[1], a[2], e[0], e[1], e[2], BOXES), "de base a base no hay tiro directo");
  assert.ok(VACIO < Y0 - 4);
});

test("prismas: el cilindro resbala por una pared en diagonal, sube rampas y choca con techos", () => {
  const caja = (x0: number, z0: number, x1: number, z1: number) => [x0, z0, x1, z0, x1, z1, x0, z1];
  const mundo = [
    prisma(caja(-50, -50, 50, 50), -1, 0, "metal"),
    prisma([0, -10, 1, -11, 11, -1, 10, 0], 0, 3, "metal"), // muro a 45°
    prisma(caja(-20, -4, -16, 4), 0, [0, -0.25, 1], "metal"), // rampa que sube hacia -z
    prisma(caja(-30, -4, -26, 4), 2, 3, "metal"), // techo bajo
  ];
  const s = nuevo(5, 0, 2);
  for (let i = 0; i < 75; i++) stepMove(s, KEY.FORWARD, 0, DT, mundo); // hacia -z, contra el muro
  assert.ok(s.x < 2 && s.z < 0, `resbaló por el muro (${s.x.toFixed(2)}, ${s.z.toFixed(2)})`);
  const r = nuevo(-18, 0, 6);
  let alto = 0;
  for (let i = 0; i < 45; i++) { stepMove(r, KEY.FORWARD, 0, DT, mundo); alto = Math.max(alto, r.y); }
  assert.ok(alto > 1.6, `subió la rampa (${alto.toFixed(2)})`);
  const t = nuevo(-28, 0, 0);
  for (let i = 0; i < 20; i++) { stepMove(t, KEY.JUMP, 0, DT, mundo); assert.ok(t.y + PLAYER_HEIGHT < 2.01, `no atraviesa el techo (${t.y})`); }
});

test("frontier: los cuerpos que caen descansan sobre las cubiertas y las rampas, y salen de las paredes", () => {
  const n: [number, number, number] = [0, 0, 0];
  const losa = prisma([0, 0, 8, 0, 8, 8, 0, 8], 0, 2, "metal"), rampa = prisma([0, 0, 10, 0, 10, 4, 0, 4], 0, [0.5, 0, 1], "metal");
  assert.ok(Math.abs(esferaEnPrisma(losa, 4, 2.05, 4, 0.2, n) - 0.15) < 1e-9 && n[1] === 1, "sobre la losa sale hacia arriba");
  assert.equal(esferaEnPrisma(losa, 4, 2.3, 4, 0.2, n), 0, "sin tocarla no hace nada");
  assert.ok(Math.abs(esferaEnPrisma(losa, -0.1, 1, 4, 0.2, n) - 0.1) < 1e-9 && n[0] === -1, "de la pared sale hacia fuera");
  // en la rampa se apoya a un radio de distancia, en perpendicular
  const m = esferaEnPrisma(rampa, 5, 3.55, 2, 0.2, n), p = [5 + n[0] * m, 3.55 + n[1] * m, 2 + n[2] * m];
  assert.ok(n[0] < 0 && n[1] > 0.8 && Math.abs((p[1] - (0.5 * p[0] + 1)) / Math.hypot(0.5, 1) - 0.2) < 1e-6);
});
