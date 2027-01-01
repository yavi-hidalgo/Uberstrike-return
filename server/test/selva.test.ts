// Pruebas del mapa Selva Profunda: los equipos aparecen solo en A y en B, se llega a todo, de todo se sale y los dos
// lados tardan lo mismo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DT, KEY, PLAYER_HEIGHT } from "../../shared/src/constants";
import { BOXES, BOUNDS, PICKUPS, RELIEVE, SPAWNS, Y0, ZONAS, aguaSelva, alturaSelva } from "../../shared/src/selva";
import { mapById } from "../../shared/src/maps";
import { lineOfSight, rayMapHit, stepMove, type MoveState } from "../../shared/src/physics";
import { enPlanta, techo } from "../../shared/src/prismas";
import { Rutas, type Sitio } from "../src/rutas";

const map = mapById("selva");
await map.carga!();
const rutas = new Rutas(map);
const nuevo = (x: number, y: number, z: number): MoveState => ({ x, y, z, vy: 0, onGround: true, vx: 0, vz: 0 });
const pies = (s: MoveState) => `${s.x.toFixed(1)}, ${s.y.toFixed(1)}, ${s.z.toFixed(1)}`;
/** Camina con la física del juego siguiendo las rutas; devuelve los segundos que tarda (Infinity si no llega). */
function camina(s: MoveState, meta: Sitio, variante = 0, keys = KEY.FORWARD | KEY.SPRINT, cerca = 1.5, tope = 90): number {
  for (let i = 0; i < tope / DT; i++) {
    if (Math.hypot(s.x - meta.x, s.z - meta.z) < cerca) return i * DT;
    const p = rutas.siguiente(s, meta, variante) ?? meta;
    stepMove(s, keys, Math.atan2(-(p.x - s.x), -(p.z - s.z)), DT, BOXES);
  }
  return Infinity;
}

test("selva: los equipos aparecen solo en A y en B, de pie y libres; C, D y E empiezan sin dueño", () => {
  assert.deepEqual(ZONAS.map((z) => [z.id, z.inicio]), [["A", 0], ["B", 1], ["C", null], ["D", null], ["E", null]]);
  for (const equipo of [0, 1]) {
    const suyas = SPAWNS.filter((s) => s.equipo === equipo), base = ZONAS[equipo];
    assert.equal(suyas.length, 8);
    for (const s of suyas) assert.ok(Math.hypot(s.x - base.x, s.z - base.z) < 21, `el equipo ${equipo} aparece en ${base.id}`);
  }
  assert.ok(SPAWNS.every((s) => s.equipo !== undefined), "no hay apariciones sueltas");
  for (const sp of SPAWNS) {
    const s = nuevo(sp.x, sp.y!, sp.z);
    for (let i = 0; i < 30; i++) stepMove(s, 0, 0, DT, BOXES);
    assert.ok(s.onGround && Math.abs(s.y - sp.y!) < 0.1, `de pie en ${pies(s)}: ${sp.y}`);
    assert.ok(Math.hypot(s.x - sp.x, s.z - sp.z) < 0.02, `nada lo empuja en ${pies(s)}`);
  }
});

test("selva: desde cada base se camina a las cinco zonas por cuatro caminos y a todos los botiquines", () => {
  for (const equipo of [0, 1]) {
    const sp = SPAWNS.find((s) => s.equipo === equipo)!;
    for (const z of ZONAS) for (let v = 0; v < 4; v++) {
      const s = nuevo(sp.x, sp.y!, sp.z), t = camina(s, z, v);
      assert.ok(t < 75, `equipo ${equipo} a ${z.id} por la ruta ${v}: ${t} s (queda en ${pies(s)})`);
      assert.ok(Math.abs(s.y - z.y) < 0.6, `el piso de ${z.id} está a la altura de la zona (${s.y} y ${z.y})`);
    }
    for (const p of PICKUPS) {
      const s = nuevo(sp.x, sp.y!, sp.z), t = camina(s, p, 0, KEY.FORWARD | KEY.SPRINT, 0.9);
      assert.ok(t < 75 && Math.abs(s.y - p.y) < 0.9, `equipo ${equipo} al botiquín ${p.id}: ${t} s, altura ${s.y} y ${p.y}`);
    }
  }
});

test("selva: los dos equipos tardan lo mismo en llegar al centro, a su zona cercana y a la lejana", () => {
  const t = (equipo: number, z: number) => { const sp = SPAWNS.find((s) => s.equipo === equipo)!; return camina(nuevo(sp.x, sp.y!, sp.z), ZONAS[z], 0, undefined, ZONAS[z].r); };
  const parecido = (a: number, b: number, que: string, margen: number) => assert.ok(Math.abs(a - b) / Math.max(a, b) < margen, `${que}: ${a.toFixed(1)} y ${b.toFixed(1)} s`);
  parecido(t(0, 2), t(1, 2), "a C", 0.06);
  parecido(t(0, 3), t(1, 4), "a la zona neutral cercana", 0.08);
  parecido(t(0, 4), t(1, 3), "a la zona neutral lejana", 0.08);
  parecido(t(0, 1), t(1, 0), "a la base rival", 0.12);
  assert.ok(t(0, 0) < 3 && t(1, 1) < 3, "la base propia queda al lado");
  const vida = (signo: number) => PICKUPS.filter((p) => p.x * signo > 5).reduce((n, p) => n + p.amount, 0);
  assert.equal(vida(-1), vida(1), "la misma vida a cada lado");
  const [a, b] = ZONAS;
  assert.ok(!lineOfSight(a.x, a.y + 1.6, a.z, b.x, b.y + 1.6, b.z, BOXES), "de base a base no hay tiro directo");
});

test("selva: nadie atraviesa el suelo, ni se sale, ni se queda sin salida, aunque corra y salte sin mirar", () => {
  let semilla = 11;
  const azar = () => ((semilla = (semilla * 48271) % 2147483647) / 2147483647);
  const celdas = [...rutas.y.keys()].filter((c) => rutas.y[c] === rutas.y[c]);
  const solidos = BOXES.filter((b) => b.kind !== "invisible" && !b.walkOnly && !b.poly!.hi && !b.poly!.lo);
  let atrapados = 0;
  const donde: string[] = [];
  for (let n = 0; n < 260; n++) {
    const c = celdas[Math.floor(azar() * celdas.length)], [x, z] = rutas.centro(c), s = nuevo(x, rutas.y[c] + 0.05, z);
    let yaw = azar() * 7, quieto = 0;
    for (let i = 0; i < 360; i++) {
      if (azar() < 0.03) yaw = azar() * 7;
      const keys = KEY.FORWARD | (azar() < 0.8 ? KEY.SPRINT : 0) | (azar() < 0.2 ? KEY.JUMP : 0) | (azar() < 0.05 ? KEY.SLIDE : 0);
      stepMove(s, keys, yaw, DT, BOXES);
      const piso = alturaSelva(s.x, s.z);
      assert.ok(s.y > piso - 0.06, `atraviesa el suelo en ${pies(s)} (${piso.toFixed(1)}; sale de ${x.toFixed(1)}, ${z.toFixed(1)})`);
      assert.ok(s.x > BOUNDS.minX - 2 && s.x < BOUNDS.maxX + 2 && s.z > BOUNDS.minZ - 2 && s.z < BOUNDS.maxZ + 3, `se sale del mapa en ${pies(s)}`);
      quieto = s.onGround ? 0 : quieto + 1;
      assert.ok(quieto < 110, `queda colgado en ${pies(s)}`);
    }
    const ojos = s.y + PLAYER_HEIGHT / 2;
    for (const b of solidos) if (ojos > b.min[1] && ojos < b.max[1]) assert.ok(!enPlanta(b, s.x, s.z, -0.08), `metido en algo sólido en ${pies(s)}`);
    // desde donde haya caído tiene que poder volver a una zona
    const de = pies(s);
    let libre = false;
    for (let v = 0; v < 8 && !libre; v++) {
      const meta = ZONAS.reduce((m, q) => (rutas.distancia(s, q) < rutas.distancia(s, m) ? q : m));
      libre = camina(s, meta, v % 4, KEY.FORWARD | KEY.SPRINT, meta.r, v ? 30 : 60) < Infinity;
      // atascado en lo alto de una roca o contra una rama: como cualquiera, da unos saltos y vuelve a intentarlo
      for (let i = 0, y = azar() * 7; i < 75 && !libre; i++) stepMove(s, KEY.FORWARD | KEY.JUMP, y, DT, BOXES);
    }
    if (!libre) { atrapados++; donde.push(`${de} → ${pies(s)}`); }
  }
  assert.equal(atrapados, 0, `sin salida: ${donde.join(" | ")}`);
});

test("selva: los ríos se cruzan a pie y más despacio, y las cuestas empinadas no se trepan", () => {
  // en medio del río central hay agua hasta la cintura como mucho
  let agua = 0;
  for (let z = -10; z < 70; z += 4) for (let x = -3; x <= 3; x += 3) { const w = aguaSelva(x, z); if (w > -Infinity) { agua++; assert.ok(w - alturaSelva(x, z) < 1.1, `muy hondo en ${x}, ${z}: ${(w - alturaSelva(x, z)).toFixed(2)}`); } }
  assert.ok(agua > 20, "hay río");
  const corre = (x: number, z: number) => { const s = nuevo(x, alturaSelva(x, z), z); for (let i = 0; i < 20; i++) stepMove(s, KEY.FORWARD, Math.PI, DT, BOXES); return Math.hypot(s.x - x, s.z - z); };
  assert.ok(corre(4, 36) < corre(-90, -2) * 0.9, "en el agua se va más despacio");
  // los acantilados del norte: por mucho que se salte contra ellos, no se sube
  for (const x of [-120, -60, 70, 130]) {
    let z = -60;
    while (z > -140 && RELIEVE.normal(x, z)[1] > 0.5) z--;
    const s = nuevo(x, alturaSelva(x, z + 3), z + 3), y0 = s.y;
    for (let i = 0; i < 300; i++) stepMove(s, KEY.FORWARD | KEY.SPRINT | KEY.JUMP, 0, DT, BOXES);
    assert.ok(s.y < y0 + 9 && s.z > -125, `trepa el acantilado en ${x}: de ${y0.toFixed(1)} a ${pies(s)}`);
  }
});

test("selva: las balas paran en el suelo, en los troncos y en los muros, no en los bordes invisibles", () => {
  const C = ZONAS[2], h = rayMapHit(C.x + 6, C.y + 1.6, C.z + 6, 0, -1, 0, 50, BOXES)!;
  assert.ok(h && Math.abs(h.t - 1.6) < 0.2 && h.normal[1] > 0.9, JSON.stringify(h));
  const g = rayMapHit(-60, Y0 + 40, 10, 0, -1, 0, 80, BOXES)!;
  assert.ok(Math.abs(Y0 + 40 - g.t - Math.max(alturaSelva(-60, 10), Y0)) < 12, "el terreno para las balas");
  const tronco = BOXES.find((b) => b.kind === "wood" && b.max[1] - b.min[1] > 15)!, x = (tronco.min[0] + tronco.max[0]) / 2, z = (tronco.min[2] + tronco.max[2]) / 2, y = alturaSelva(x, z) + 6;
  assert.ok(techo(tronco, x, z) > y);
  const r = rayMapHit(x - 8, y, z, 1, 0, 0, 20, BOXES)!;
  assert.ok(r.t < 9, "el tronco de un árbol gigante para las balas");
});
