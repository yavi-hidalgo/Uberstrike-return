// Mapa «Hipercubo»: cubos azules flotando dentro de una sala cúbica cerrada de 100 × 46 × 100 m.
// No hay vacío: el piso, las paredes y el techo cierran la sala. Todos los cubos se alcanzan a pie
// desde el piso y cuatro trampolines lanzan por el aire (piso → mirador → cima).
//
// El diseño es simétrico girando 180° (x → -x, z → -z), así ningún lado tiene ventaja.
// Las cajas salen de una semilla fija: el servidor y el cliente construyen exactamente lo mismo.

import { DT, GRAVITY } from "./constants";
import type { Box, Pickup, SpawnPoint } from "./map";

/** Papel de cada caja (solo cambia cómo se dibuja). */
export type CubeRole = "cube" | "plat" | "top" | "step" | "hop" | "pillar";

export interface Solid {
  a: [number, number, number];
  b: [number, number, number];
  /** Tono entre el azul oscuro (0) y el claro (1). */
  t: number;
  kind: CubeRole;
}

/** Trampolín: al pisarlo te lanza hasta (tx, ty, tz). */
export interface Pad {
  x: number; y: number; z: number;
  tx: number; ty: number; tz: number;
  /** Ticks de vuelo hasta aterrizar. */
  n: number;
  /** Velocidad vertical al salir (m/s), calculada con la misma integración que la física. */
  vy: number;
  /** Altura máxima aproximada del vuelo (para el dibujo). */
  h: number;
}

export const HALF = 50;
export const TOP = 46;
const RISE = 0.9;
export const BASE = 12;

let seed = 20261211;
const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
export const SOLIDS: Solid[] = [];
function add(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, sym = true, kind: CubeRole = "cube") {
  const t = rnd();
  SOLIDS.push({ a: [x0, y0, z0], b: [x1, y1, z1], t, kind });
  if (sym) SOLIDS.push({ a: [-x1, y0, -z1], b: [-x0, y1, -z0], t, kind });
}
const cube = (cx: number, y: number, cz: number, s: number, sym = true, kind: CubeRole = "cube") =>
  add(cx - s / 2, y, cz - s / 2, cx + s / 2, y + s, cz + s / 2, sym, kind);
const slab = (cx: number, y: number, cz: number, sx: number, sy: number, sz: number, sym = true, kind: CubeRole = "plat") =>
  add(cx - sx / 2, y, cz - sz / 2, cx + sx / 2, y + sy, cz + sz / 2, sym, kind);
const rad = (d: number) => d * Math.PI / 180;

// plataforma central (12 m) y plataformas norte y oeste (5,5 m); sur y este salen por simetría
slab(0, BASE - 1.5, 0, 18, 1.5, 18, false);
slab(0, 4, -30, 14, 1.5, 12); slab(-30, 4, 0, 12, 1.5, 14);
cube(-5.5, 5.5, -34.5, 1); cube(5.5, 5.5, -34.5, 1); cube(-34.5, 5.5, 5, 1); cube(-26, 5.5, -5.5, 1);
// escalones desde el piso y escaleras flotantes hasta el centro
for (let i = 0; i < 11; i++) add(-18 + i, 0, -33, -17 + i, 0.5 * (i + 1), -29, true, "step");
for (let i = 0; i < 11; i++) add(-33, 0, 17 - i, -29, 0.5 * (i + 1), 18 - i, true, "step");
for (let i = 0; i < 15; i++) { const t = Math.min(BASE, 6 + 0.5 * i); add(-1, t - 1, -24 + i, 1, t, -23 + i, true, "step"); }
for (let i = 0; i < 15; i++) { const t = Math.min(BASE, 6 + 0.5 * i); add(-24 + i, t - 1, -1, -23 + i, t, 1, true, "step"); }
// doble espiral sobre el centro hasta la cima (12 escalones por vuelta, nunca sobre los accesos)
const HELIX = 26, HR = 6, HS = 1.6, A0 = 345;
const hAng = (k: number) => A0 + 30 * k, hTop = (k: number) => BASE + RISE * k;
for (let k = 1; k <= HELIX; k++) { const a = rad(hAng(k)); cube(HR * Math.cos(a), hTop(k) - HS, HR * Math.sin(a), HS, true, "hop"); }
export const SUMMIT = hTop(HELIX + 1);
cube(0, SUMMIT - 6, 0, 6, false, "top");
// torres de las esquinas: columna de piso a techo, escalones en espiral y un balcón hacia el centro
const STEPS = 18;
export const BALC = RISE * STEPS + 0.9;
function tower(px: number, pz: number, face: number) {
  let y = 0;
  while (y < TOP - 0.01) { const h = Math.min(1.8 + rnd() * 0.8, TOP - y); add(px - 1.1, y, pz - 1.1, px + 1.1, y + h, pz + 1.1, true, "pillar"); y += h; }
  for (let k = 1; k <= STEPS; k++) { const a = rad(face - 45 * (STEPS - k)); cube(px + 2.9 * Math.cos(a), RISE * k - 1.4, pz + 2.9 * Math.sin(a), 1.4, true, "hop"); }
  const d = 7.78;
  slab(px + d * Math.cos(rad(face)), BALC - 1, pz + d * Math.sin(rad(face)), 5, 1, 5);
}
tower(-40, -40, 45); tower(40, -40, 135);
// miradores en la pared norte (y sur por simetría) e islas flotantes
export const LOOK = 20;
const ISLE = 9.5;
slab(0, LOOK - 1, -46.5, 8, 1, 7);
slab(-22, ISLE - 1, -22, 8, 1, 8); slab(22, ISLE - 1, -22, 8, 1, 8);
// caminos de cubos flotantes entre dos bordes (cada salto sube como mucho 0,9 m)
function chain(sx: number, sz: number, sh: number, ex: number, ez: number, eh: number) {
  const dist = Math.max(Math.abs(ex - sx), Math.abs(ez - sz));
  const n = Math.max(Math.ceil(Math.abs(eh - sh) / 0.85), Math.ceil(dist / 2.3), 2), sp = dist / n;
  const s = Math.max(0.9, Math.min(1.6, sp - 0.2));
  for (let i = 1; i < n; i++) { const f = i / n; cube(sx + (ex - sx) * f, sh + (eh - sh) * f - s, sz + (ez - sz) * f, s, true, "hop"); }
}
chain(-32, -32, BALC, -5.1, -5.1, hTop(8)); // balcón noroeste → espiral
chain(32, -32, BALC, 5.1, -5.1, hTop(11)); // balcón noreste → espiral
chain(-32, -37, BALC, -4, -43, LOOK); // balcón noroeste → mirador norte
chain(4, -43, LOOK, 32, -37, BALC); // mirador norte → balcón noreste
chain(-7, -25, 5.5, -18, -24, ISLE); // plataforma norte → isla noroeste
chain(7, -25, 5.5, 18, -24, ISLE); // plataforma norte → isla noreste

// ---------- Trampolines ----------
// El vuelo se calcula con la misma integración por ticks que usa stepMove, para aterrizar justo en el destino.
export const PADS: Pad[] = [];
function pad(x: number, y: number, z: number, tx: number, ty: number, tz: number, over: number) {
  const h = Math.max(y, ty) + over;
  const v0 = Math.sqrt(2 * GRAVITY * (h - y));
  const T = v0 / GRAVITY + Math.sqrt(2 * (h - ty) / GRAVITY);
  const n = Math.round(T / DT);
  // tras n ticks: y = y0 + n·vy·dt − g·dt²·n(n+1)/2; se apunta 15 cm por debajo del borde para tocarlo en el tick n
  const vy = (ty - 0.15 - y + GRAVITY * DT * DT * n * (n + 1) / 2) / (n * DT);
  for (const s of [1, -1]) PADS.push({ x: s * x, y, z: s * z, tx: s * tx, ty, tz: s * tz, n, vy, h });
}
pad(-5, 0, -20, -2, LOOK, -44.5, 3); // piso → mirador (pasa por encima de la plataforma norte)
pad(2, LOOK, -47.5, 1.5, SUMMIT, -1.5, 4); // mirador → cima
/** Distancia al centro del trampolín a la que te lanza (m). */
export const PAD_RADIUS = 1.1;

// ---------- Apariciones y botiquines ----------
const mirror = (list: number[][]) => list.flatMap(([x, y, z, ...r]) => [[x, y, z, ...r], [-x, y, -z, ...r]]);
const SPAWN_LIST = mirror([[-14, 0, -45], [14, 0, -45], [-45, 0, -14], [3, 5.5, -27], [-45, 0, 17], [26, 0, -36]]);
const PICKUP_LIST = [[0, BASE, 0, 50], [-1.8, SUMMIT, -1.8, 30], ...mirror([[-15, 0, -15, 30], [-30, 5.5, 0, 30], [-34.5, BALC, -34.5, 30]])];

// cubos en el piso, cada uno con sus escalones (cubos más chicos pegados) para poder subir
type Rect = [number, number, number, number];
const keep: Rect[] = [[-19, -34, -6, -28], [-34, 6, -28, 19], [-2.5, -25, 2.5, -8], [-25, -2.5, -8, 2.5], [-10, -10, 10, 10], [-12, -24, -2.5, -8]];
const plats: Rect[] = [[-7, -36, 7, -24], [-36, -7, -24, 7], [-26, -26, -18, -18], [18, -26, 26, -18]];
const towersXZ = [[-40, -40], [40, -40], [40, 40], [-40, 40]];
const hit = (r: Rect, [a, b, c, d]: Rect, m: number) => r[2] > a - m && r[0] < c + m && r[3] > b - m && r[1] < d + m;
function floorFree(r: Rect, m: number) {
  const mir: Rect = [-r[2], -r[3], -r[0], -r[1]];
  return [r, mir].every((q) => q[0] > -HALF + 0.5 && q[2] < HALF - 0.5 && q[1] > -HALF + 0.5 && q[3] < HALF - 0.5
    && !keep.some((k) => hit(q, k, m)) && !towersXZ.some(([x, z]) => hit(q, [x - 4.4, z - 4.4, x + 4.4, z + 4.4], 0))
    && !SOLIDS.some((o) => o.a[1] < 2.5 && hit(q, [o.a[0], o.a[2], o.b[0], o.b[2]], m))
    && !SPAWN_LIST.some(([x, y, z]) => y === 0 && hit(q, [x, z, x, z], 2.4)) && !PICKUP_LIST.some(([x, y, z]) => y === 0 && hit(q, [x, z, x, z], 2))
    && !PADS.some(({ x, y, z }) => y === 0 && hit(q, [x, z, x, z], 3)))
    && !hit(r, mir, m);
}
const dirs: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
for (let n = 0, tries = 0; n < 26 && tries < 3000; tries++) {
  const s = [1, 1.5, 2, 2, 3, 3, 4, 5][Math.floor(rnd() * 8)];
  const x = Math.round((rnd() * 88 - 44) * 2) / 2, z = Math.round((-3 - rnd() * 42) * 2) / 2;
  const parts: [number, number, number][] = [[x, z, s]];
  let ok = true, [cx, cz, cs] = parts[0], dir = dirs[Math.floor(rnd() * 4)];
  while (ok && cs > 1.15) {
    const ns = cs >= 2 ? cs - 1 : 1;
    let placed = false;
    for (let t = 0; t < 4 && !placed; t++) {
      const [dx, dz] = t === 0 ? dir : dirs[(dirs.indexOf(dir) + t) % 4];
      const nx = cx + dx * (cs + ns) / 2, nz = cz + dz * (cs + ns) / 2;
      const r: Rect = [nx - ns / 2, nz - ns / 2, nx + ns / 2, nz + ns / 2];
      if (parts.some(([px, pz, ps]) => hit(r, [px - ps / 2, pz - ps / 2, px + ps / 2, pz + ps / 2], -0.01))) continue;
      parts.push([nx, nz, ns]); cx = nx; cz = nz; cs = ns; dir = [dx, dz]; placed = true; // (array nuevo: igual que en la propuesta, cambia el orden de prueba)
    }
    ok = placed;
  }
  if (!ok || !parts.every(([px, pz, ps]) => floorFree([px - ps / 2, pz - ps / 2, px + ps / 2, pz + ps / 2], 1.3)
    && (ps <= 1 || !plats.some((p) => hit([px - ps / 2, pz - ps / 2, px + ps / 2, pz + ps / 2], p, 0))))) continue;
  for (const [px, pz, ps] of parts) cube(px, 0, pz, ps);
  if (s >= 2 && rnd() < 0.5) cube(x + (rnd() - 0.5) * (s - 1), s, z + (rnd() - 0.5) * (s - 1), s >= 3 ? 1 : 0.5);
  n++;
}

// ---------- Lo que usa el juego ----------
/** Cajas de colisión: los cubos y la sala. Todo es de metal (chispas al disparar); el cliente lo dibuja aparte. */
export const BOXES: Box[] = [
  ...SOLIDS.map((o): Box => ({ min: [...o.a], max: [...o.b], kind: "metal", hidden: true })),
  // paredes, techo y una losa bajo el piso (para que los disparos al piso suenen y salten como metal)
  { min: [-HALF - 1, 0, -HALF - 1], max: [HALF + 1, TOP + 1, -HALF], kind: "metal", hidden: true },
  { min: [-HALF - 1, 0, HALF], max: [HALF + 1, TOP + 1, HALF + 1], kind: "metal", hidden: true },
  { min: [-HALF - 1, 0, -HALF], max: [-HALF, TOP + 1, HALF], kind: "metal", hidden: true },
  { min: [HALF, 0, -HALF], max: [HALF + 1, TOP + 1, HALF], kind: "metal", hidden: true },
  { min: [-HALF, TOP, -HALF], max: [HALF, TOP + 1, HALF], kind: "metal", hidden: true },
  { min: [-HALF, -1, -HALF], max: [HALF, 0, HALF], kind: "metal", hidden: true },
];

/** Cada aparición mira hacia el centro de la sala. */
export const SPAWNS: SpawnPoint[] = SPAWN_LIST.map(([x, y, z]) => ({ x, y, z, yaw: Math.atan2(x, z) }));

export const PICKUPS: Pickup[] = PICKUP_LIST.map(([x, y, z, amount], i) => ({
  id: i + 1, type: "health" as const, x, y, z, amount, respawnMs: amount >= 50 ? 20000 : 15000,
}));
