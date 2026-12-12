// Mapa «El Castillo»: una fortaleza de piedra por dentro (gran salón, patio de armas con pórticos, capilla,
// armería, biblioteca, cocina, despensa, bodega abovedada y cuatro torres unidas por adarves).
//
// El trazado es la propuesta aprobada, escrito una sola vez como una lista de piezas (PIECES): el servidor
// saca de ahí las cajas que chocan y el cliente dibuja cada pieza (muros con puertas y ventanas en arco,
// losas, escaleras, almenas, columnas, arcadas, techos, muebles…). Así lo que se ve y lo que choca coinciden.
//
// Medidas en metros. x: oeste (−) a este (+); z: norte (−) a sur (+). Simétrico de oeste a este: (x, z) → (−x, z).
// Las piezas están en las alturas del diseño (patio en 0, bodega en −4,5). En el juego todo el castillo sube
// Y0 = 4,5 m: así la bodega queda en el suelo del juego (y = 0) y no hace falta suelo por debajo de cero.

import type { Box, Material, Pickup, SpawnPoint } from "./map";

export const Y0 = 4.5;
export const LV = { B: -4.5, G: 0, U: 5, R: 10, T: 15 };
export const OUT = { x: 50, z: 40 }, IN = { x: 47, z: 37 };          // muralla: cara de afuera y de adentro
export const YARD = { x: 20, z: 19 };                                // patio a cielo abierto
export const HALL = { x: 20, z0: -37, z1: -20.5, wall: 11, ridge: 17.5 };
export const WING = { x0: 47, x1: 25.5 };                            // armería (oeste) y biblioteca (este)
export const GUARD = [[-36, -37, -21.5, -20.5], [-47, -26, -36, -20.5]]; // sala de guardia (en L alrededor de la torre)
export const STAIRH = [[-36, 20.5, -21.5, 37], [-47, 20.5, -36, 26]];   // sala de la escalera sur (en L)
export const KIT = { x0: -20, x1: -9.5, z0: 20.5, z1: 37 };          // cocina (oeste) y despensa (este)
export const CHAP = { x: 8, z0: 20.5, z1: 37, spring: 10.5, apex: 20, ridge: 24, apse: 8, choir: 25, domeH: 5.6 };
export const CELL = { x: 36, z: 4, y: -4.5, top: -0.8, wallTop: -2.2 }; // bodega bajo el patio y las alas
export const STEP = 0.2;

/** Escalera: [x0, z0, x1, z1, y abajo, y arriba, eje por donde sube, sentido (+1 / −1)]. */
export type Stair = [number, number, number, number, number, number, "x" | "z", number];
const STAIRS_W: Stair[] = [
  [-16.5, -22.9, -8, -20.5, 0, 5, "x", -1],     // salón: de la nave a la galería del extremo
  [-31.5, -37, -23, -34.8, 0, 5, "x", -1],      // sala de guardia: planta baja → piso
  [-31.5, -34.6, -23, -32.4, 5, 10, "x", 1],    // sala de guardia: piso → azotea
  [-24, 10, -22, 18.6, 0, 5, "z", 1],           // pórtico: patio → galería
  [-47, 6, -44.8, 14.6, 0, 5, "z", 1],          // armería: planta baja → piso
  [-34.5, -3.8, -28, -1.4, -4.5, 0, "x", 1],    // armería → bodega
  [-17.5, 1.4, -11, 3.8, -4.5, 0, "x", -1],     // patio → bodega
  [-31.5, 34.8, -23, 37, 0, 5, "x", -1],        // sala de la escalera sur: planta baja → piso
  [-31.5, 32.4, -23, 34.6, 5, 10, "x", 1],      // … piso → azotea
  [-48.5, -36.6, -46.5, -28.2, 0, 5, "z", -1],  // torre NO: tramo 1
  [-46.3, -38.5, -38.2, -36.5, 5, 10, "x", 1],  // torre NO: tramo 2
  [-39.5, -36.3, -37.5, -27.9, 10, 15, "z", 1], // torre NO: tramo 3
  [-48.5, 28.2, -46.5, 36.6, 0, 5, "z", 1],     // torre SO: tramo 1
  [-46.3, 36.5, -38.2, 38.5, 5, 10, "x", 1],    // torre SO: tramo 2
  [-39.5, 27.9, -37.5, 36.3, 10, 15, "z", -1],  // torre SO: tramo 3
  [-8, 25, -6.4, 33, 0, 5, "z", -1],            // capilla: nave → coro
];
export const STAIRS: Stair[] = [...STAIRS_W, ...STAIRS_W.map(([x0, z0, x1, z1, ya, yb, ax, sg]): Stair => [-x1, z0, -x0, z1, ya, yb, ax, ax === "x" ? -sg : sg])];

type Row = [number, number, number, ...number[]];
const mirrorX = <T extends Row>(list: T[]): T[] => [...list, ...list.map(([x, ...r]) => [-x, ...r] as T)];
/** Apariciones (16) y botiquines (7), en alturas del diseño: [x, y, z, (vida)]. */
export const SPAWN_LIST = mirrorX<Row>([[-29, 0, -29], [-42, 0, -23], [-40, 0, -9], [-38, 5, 9], [-29, 0, 29.5], [-43, 0, -33], [-32.5, -4.5, 1.5], [-15, 0, 30]]);
export const PICKUP_LIST = [[0, -4.5, 0, 50], [0, 5, -35.3, 30], [0, 5, 22.8, 30], ...mirrorX<Row>([[-36, 5, -8, 30], [-15, 0, 33.5, 30]])];

// ====================== PIEZAS ======================
/** Hueco en un muro: puerta (sin vidrio) o ventana (con vidrio); arco de medio punto "r" o apuntado "p". */
export interface Hole { u: number; y: number; w: number; h: number; arch?: "r" | "p"; glass?: "clear" | "stained"; circle?: boolean; r?: number; rose?: boolean }
type V3 = [number, number, number];
type B6 = [number, number, number, number, number, number];
/** Mueble u objeto (se dibuja en el cliente; las cajas que chocan ya van en COL). */
export type Furn =
  | { f: "table"; x: number; y: number; z: number; ry: number; len: number; wid: number; benches: boolean }
  | { f: "chair"; x: number; y: number; z: number; ry: number; high: boolean }
  | { f: "stool"; x: number; y: number; z: number }
  | { f: "bed"; x: number; y: number; z: number; ry: number }
  | { f: "chest"; x: number; y: number; z: number; ry: number }
  | { f: "bookcase"; x: number; y: number; z: number; ry: number; len: number; h: number; dbl: boolean }
  | { f: "rack"; x: number; y: number; z: number; ry: number; len: number }
  | { f: "hay"; x: number; y: number; z: number; ry: number }
  | { f: "sack"; x: number; y: number; z: number }
  | { f: "crates"; x: number; y: number; z: number; ry: number; plan: number[][] }
  | { f: "barrel"; x: number; y: number; z: number; s: number }
  | { f: "cart"; x: number; z: number; ry: number }
  | { f: "well" }
  | { f: "pew"; x0: number; x1: number; z: number }
  | { f: "prop"; m: string; x: number; y: number; z: number; ry: number; s: number; rx?: number; rz?: number };
export type Piece =
  | { t: "box"; k: string; b: B6 }
  | { t: "wall"; k: string; ax: "x" | "z"; a0: number; a1: number; c0: number; c1: number; y0: number; y1: number; holes: Hole[] }
  | { t: "slab"; k: string; x0: number; z0: number; x1: number; z1: number; y0: number; y1: number; holes: number[][] }
  | { t: "stairs"; k: string; q: Stair }
  | { t: "crenel"; k: string; ax: "x" | "z"; a0: number; a1: number; c0: number; c1: number; y: number; high: number; merlon: number }
  | { t: "column"; k: string; x: number; z: number; y0: number; h: number; r: number }
  | { t: "arcade"; k: string; ax: "x" | "z"; a0: number; a1: number; c0: number; c1: number; spring: number; top: number; cols: number[]; pier: number }
  | { t: "roof"; P: V3[]; thick: number; out: string; inn: string }
  | { t: "gable"; k: string; ax: "x" | "z"; pts: [number, number][]; c0: number; c1: number }
  | { t: "rail"; x0: number; z0: number; x1: number; z1: number; y: number; post?: number }
  | { t: "cyl"; k: string; rt: number; rb: number; h: number; seg: number; x: number; y: number; z: number }
  | { t: "furn"; o: Furn };

export const PIECES: Piece[] = [];
/** Cajas que chocan, en alturas del diseño (BOXES las sube Y0). */
const COL: { b: B6; k: Material; walk?: boolean }[] = [];

const lo = Math.min, hi = Math.max;
const PI = Math.PI;
const KIND: Record<string, Material> = { board: "wood", beam: "wood", darkwood: "wood", roof: "rock", iron: "metal" };
const kindOf = (k: string): Material => KIND[k] ?? "concrete";
function col(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, k: Material = "concrete", walk = false) {
  const b: B6 = [lo(x0, x1), lo(y0, y1), lo(z0, z1), hi(x0, x1), hi(y0, y1), hi(z0, z1)];
  if (b[3] - b[0] < 1e-3 || b[4] - b[1] < 1e-3 || b[5] - b[2] < 1e-3) return;
  COL.push(walk ? { b, k: "invisible", walk: true } : { b, k });
}
/** Altura de las barreras: nadie llega encima de ellas. */
const SKY = 32;
/** Barrera que solo frena el paso (los disparos y la vista la atraviesan): almenas, techos y el contorno del castillo. */
const barrier = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => col(x0, y0, z0, x1, y1, z1, "invisible", true);

function box(k: string, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, solid = true) {
  const b: B6 = [lo(x0, x1), lo(y0, y1), lo(z0, z1), hi(x0, x1), hi(y0, y1), hi(z0, z1)];
  PIECES.push({ t: "box", k, b });
  if (solid) col(...b, kindOf(k));
}
// ---- muro recto con huecos: ax "x" corre de a0 a a1 en x, grosor de c0 a c1 en z; ax "z" al revés ----
function wall(k: string, ax: "x" | "z", a0: number, a1: number, c0: number, c1: number, y0: number, y1: number, holes: Hole[] = []) {
  PIECES.push({ t: "wall", k, ax, a0, a1, c0, c1, y0, y1, holes });
  const A0 = lo(a0, a1), A1 = hi(a0, a1), C0 = lo(c0, c1), C1 = hi(c0, c1);
  // se pasa por las puertas (huecos sin vidrio y anchos); las ventanas y saeteras chocan
  const open = holes.filter((h) => !h.glass && !h.circle && h.w >= 0.8)
    .map((h) => ({ u0: h.u - h.w / 2, u1: h.u + h.w / 2, y0: h.y, y1: h.y + h.h - (h.arch === "p" ? 0.45 * h.w : h.arch === "r" || !h.arch ? 0.3 * h.w : 0) }));
  const us = [...new Set([A0, A1, ...open.flatMap((o) => [Math.max(A0, Math.min(A1, o.u0)), Math.max(A0, Math.min(A1, o.u1))])])].sort((a, b) => a - b);
  const kd = kindOf(k);
  for (let i = 0; i < us.length - 1; i++) {
    const ua = us[i], ub = us[i + 1], m = (ua + ub) / 2;
    const here = open.filter((o) => m > o.u0 && m < o.u1).sort((a, b) => a.y0 - b.y0);
    let y = y0;
    const emit = (ya: number, yb: number) => (ax === "x" ? col(ua, ya, C0, ub, yb, C1, kd) : col(C0, ya, ua, C1, yb, ub, kd));
    for (const o of here) { if (o.y0 > y) emit(y, o.y0); y = Math.max(y, o.y1); }
    if (y < y1) emit(y, y1);
  }
}
/** Losa con huecos rectangulares (en cajas). */
function slabBoxes(x0: number, z0: number, x1: number, z1: number, holes: number[][], out: (a: number, b: number, c: number, d: number) => void) {
  const X0 = lo(x0, x1), X1 = hi(x0, x1), Z0 = lo(z0, z1), Z1 = hi(z0, z1);
  const cl = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
  const xs = [X0, X1], zs = [Z0, Z1];
  for (const [a, b, c, d] of holes) { xs.push(cl(lo(a, c), X0, X1), cl(hi(a, c), X0, X1)); zs.push(cl(lo(b, d), Z0, Z1), cl(hi(b, d), Z0, Z1)); }
  const ux = [...new Set(xs)].sort((a, b) => a - b), uz = [...new Set(zs)].sort((a, b) => a - b);
  for (let i = 0; i < ux.length - 1; i++) {
    let start: number | null = null;
    for (let j = 0; j <= uz.length - 1; j++) {
      const cx = (ux[i] + ux[i + 1]) / 2, cz = j < uz.length - 1 ? (uz[j] + uz[j + 1]) / 2 : null;
      const inHole = cz == null || holes.some(([a, b, c, d]) => cx > lo(a, c) && cx < hi(a, c) && cz > lo(b, d) && cz < hi(b, d));
      if (!inHole && start == null) start = uz[j];
      if (inHole && start != null) { out(ux[i], start, ux[i + 1], uz[j]); start = null; }
    }
  }
}
function slab(k: string, x0: number, z0: number, x1: number, z1: number, y0: number, y1: number, holes: number[][] = []) {
  PIECES.push({ t: "slab", k, x0, z0, x1, z1, y0, y1, holes });
  slabBoxes(x0, z0, x1, z1, holes, (a, b, c, d) => col(a, y0, b, c, y1, d, kindOf(k)));
}
/** Escalones de 20 cm; si arranca en el aire lleva zancas de madera (las dibuja el cliente). */
function stairs(q: Stair, k = "wall") {
  PIECES.push({ t: "stairs", k, q });
  const [x0, z0, x1, z1, ya, yb, ax, sg] = q;
  const n = Math.round((yb - ya) / STEP), run = ax === "x" ? x1 - x0 : z1 - z0, d = run / n, solid = ya <= 0.01;
  for (let i = 0; i < n; i++) {
    const t0 = sg > 0 ? i * d : run - (i + 1) * d, t1 = t0 + d, top = ya + (i + 1) * STEP, bot = solid ? ya - 0.05 : top - 0.45;
    if (ax === "x") col(x0 + t0, bot, z0, x0 + t1, top, z1, kindOf(k)); else col(x0, bot, z0 + t0, x1, top, z0 + t1, kindOf(k));
  }
}
/** Parapeto con almenas. No se sube a él: encima lleva una barrera (los disparos pasan entre las almenas). */
function crenel(k: string, ax: "x" | "z", a0: number, a1: number, c0: number, c1: number, y: number, high = 1.1, merlon = 0.95) {
  PIECES.push({ t: "crenel", k, ax, a0, a1, c0, c1, y, high, merlon });
  const A0 = lo(a0, a1), A1 = hi(a0, a1), C0 = lo(c0, c1), C1 = hi(c0, c1);
  const B = (u0: number, ya: number, u1: number, yb: number, fn = col) => (ax === "x" ? fn(u0, ya, C0, u1, yb, C1) : fn(C0, ya, u0, C1, yb, u1));
  B(A0, y, A1, y + high);
  const n = Math.max(1, Math.round((A1 - A0) / 2.3)), w = (A1 - A0) / n;
  for (let i = 0; i < n; i++) B(A0 + i * w + w * 0.27, y + high, A0 + (i + 1) * w - w * 0.27, y + high + merlon);
  B(A0, y + high, A1, SKY, barrier);
}
function column(x: number, z: number, y0: number, h: number, r = 0.3, k = "wall") {
  PIECES.push({ t: "column", k, x, z, y0, h, r });
  col(x - r - 0.1, y0, z - r - 0.1, x + r + 0.1, y0 + h, z + r + 0.1);
}
/** Arcada: muro sobre columnas con arcos de medio punto. Choca por encima de los arcos (y en sus arranques). */
function arcade(k: string, ax: "x" | "z", a0: number, a1: number, c0: number, c1: number, spring: number, top: number, cols: number[], pier: number) {
  PIECES.push({ t: "arcade", k, ax, a0, a1, c0, c1, spring, top, cols, pier });
  const pts = [lo(a0, a1), ...cols, hi(a0, a1)], C0 = lo(c0, c1), C1 = hi(c0, c1);
  const B = (u0: number, ya: number, u1: number) => (ax === "x" ? col(u0, ya, C0, u1, top, C1) : col(C0, ya, u0, C1, top, u1));
  for (let i = 1; i < pts.length; i++) {
    const l0 = pts[i - 1] + pier / 2, r0 = pts[i] - pier / 2, w = r0 - l0, rad = w / 2;
    B(pts[i - 1] - (i === 1 ? 0 : pier / 2), spring, l0 + w * 0.22);
    B(l0 + w * 0.22, spring + rad * 0.82, r0 - w * 0.22);
    B(r0 - w * 0.22, spring, pts[i] + (i === pts.length - 1 ? 0 : pier / 2));
  }
}
/** Plano de techo (tejas por fuera, tablas por dentro). Choca como una cáscara escalonada si la pendiente va en x o en z. */
function roofQuad(P: V3[], thick = 0.25, out = "roof", inn = "ceil", solid = true) {
  PIECES.push({ t: "roof", P, thick, out, inn });
  if (!solid) return;
  const xs = P.map((p) => p[0]), ys = P.map((p) => p[1]), zs = P.map((p) => p[2]);
  const X0 = lo(...xs), X1 = hi(...xs), Z0 = lo(...zs), Z1 = hi(...zs);
  // ¿la altura cambia con x o con z?
  // la altura cambia con x si los puntos de igual x tienen igual altura (y al revés)
  const sloped = P.some((p) => P.some((q) => Math.abs(p[1] - q[1]) > 1e-3));
  const alongX = sloped && P.every((p) => P.every((q) => Math.abs(p[0] - q[0]) > 1e-3 || Math.abs(p[1] - q[1]) < 1e-3));
  const alongZ = sloped && P.every((p) => P.every((q) => Math.abs(p[2] - q[2]) > 1e-3 || Math.abs(p[1] - q[1]) < 1e-3));
  if (!alongX && !alongZ) return;
  const s0 = alongZ ? Z0 : X0, s1 = alongZ ? Z1 : X1;
  const yAt = (s: number) => { const p = P.reduce((a, q) => ((alongZ ? q[2] : q[0]) <= (alongZ ? a[2] : a[0]) ? q : a)); const r = P.reduce((a, q) => ((alongZ ? q[2] : q[0]) >= (alongZ ? a[2] : a[0]) ? q : a)); const f = (s - s0) / (s1 - s0); return p[1] + (r[1] - p[1]) * f; };
  const rise = Math.abs(yAt(s1) - yAt(s0)), n = Math.max(1, Math.ceil(rise / 0.35));
  for (let i = 0; i < n; i++) {
    const a = s0 + (s1 - s0) * i / n, b = s0 + (s1 - s0) * (i + 1) / n, ya = yAt(a), yb = yAt(b);
    const top = hi(ya, yb), bot = lo(ya, yb) - thick - 0.15;
    if (alongZ) col(X0, bot, a, X1, top, b, "rock"); else col(a, bot, Z0, b, top, Z1, "rock");
  }
}
/** Polígono vertical extruido (hastiales) en el plano x = c (ax "z") o z = c (ax "x"). Choca en franjas verticales. */
function gable(k: string, ax: "x" | "z", pts: [number, number][], c0: number, c1: number, solid = true) {
  PIECES.push({ t: "gable", k, ax, pts, c0, c1 });
  if (solid) polySlices(pts, 0.5, (u0, u1, v0, v1) => (ax === "x" ? col(u0, v0, lo(c0, c1), u1, v1, hi(c0, c1), kindOf(k)) : col(lo(c0, c1), v0, u0, hi(c0, c1), v1, u1, kindOf(k))));
}
/** Corta un polígono (aunque sea cóncavo) en franjas verticales de ancho `w` y da sus tramos llenos. */
function polySlices(pts: [number, number][], w: number, out: (u0: number, u1: number, v0: number, v1: number) => void) {
  const us = pts.map((p) => p[0]), U0 = lo(...us), U1 = hi(...us), n = Math.max(1, Math.round((U1 - U0) / w));
  for (let i = 0; i < n; i++) {
    const a = U0 + (U1 - U0) * i / n, b = U0 + (U1 - U0) * (i + 1) / n;
    // franja: lo que el polígono cubre en todo su ancho (intersección de los tramos en sus dos bordes y el centro)
    const spans = (u: number) => {
      const v: number[] = [];
      for (let k = 0; k < pts.length; k++) {
        const [pa, pb] = [pts[k], pts[(k + 1) % pts.length]];
        if ((pa[0] <= u && pb[0] > u) || (pb[0] <= u && pa[0] > u)) v.push(pa[1] + (pb[1] - pa[1]) * (u - pa[0]) / (pb[0] - pa[0]));
      }
      v.sort((x, y) => x - y);
      const s: [number, number][] = [];
      for (let k = 0; k + 1 < v.length; k += 2) s.push([v[k], v[k + 1]]);
      return s;
    };
    const e = 1e-4, A = spans(a + e), Bs = spans(b - e), C = spans((a + b) / 2);
    for (const [v0, v1] of C) {
      const clip = (L: [number, number][]) => { const m = L.find(([p, q]) => q > v0 && p < v1); return m ? [hi(m[0], v0), lo(m[1], v1)] : null; };
      const ca = clip(A), cb = clip(Bs);
      if (!ca || !cb) continue;
      const y0 = hi(ca[0], cb[0]), y1 = lo(ca[1], cb[1]);
      if (y1 > y0 + 0.05) out(a, b, y0, y1);
    }
  }
}
/** Baranda de madera (pasamanos, zócalo y barrotes; o pasamanos y postes cada `post` m). Frena el paso; los disparos pasan. */
function rail(x0: number, z0: number, x1: number, z1: number, y: number, post?: number) {
  PIECES.push({ t: "rail", x0, z0, x1, z1, y, ...(post ? { post } : {}) });
  barrier(lo(x0, x1) - 0.06, y, lo(z0, z1) - 0.06, hi(x0, x1) + 0.06, y + 1.1, hi(z0, z1) + 0.06);
}
/** Viga (caja larga) que se corta donde pasa sobre un hueco de escalera. */
function beam(k: string, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, holes: number[][], solid = true) {
  const alongX = Math.abs(x1 - x0) > Math.abs(z1 - z0);
  const [a0, a1, c0, c1] = alongX ? [lo(x0, x1), hi(x0, x1), lo(z0, z1), hi(z0, z1)] : [lo(z0, z1), hi(z0, z1), lo(x0, x1), hi(x0, x1)];
  let parts: [number, number][] = [[a0, a1]];
  for (const [hx0, hz0, hx1, hz1] of holes) {
    const [h0, h1, k0, k1] = alongX ? [lo(hx0, hx1), hi(hx0, hx1), lo(hz0, hz1), hi(hz0, hz1)] : [lo(hz0, hz1), hi(hz0, hz1), lo(hx0, hx1), hi(hx0, hx1)];
    if (k1 <= c0 || k0 >= c1) continue;
    parts = parts.flatMap(([u, v]): [number, number][] => (h1 <= u || h0 >= v ? [[u, v]] : [[u, h0], [h1, v]].filter(([p, q]) => q - p > 0.05) as [number, number][]));
  }
  for (const [u, v] of parts) alongX ? box(k, u, y0, c0, v, y1, c1, solid) : box(k, c0, y0, u, c1, y1, v, solid);
}
function cyl(k: string, rt: number, rb: number, h: number, seg: number, x: number, y: number, z: number, solid = true) {
  PIECES.push({ t: "cyl", k, rt, rb, h, seg, x, y, z });
  if (solid) { const r = hi(rt, rb) * 0.95; col(x - r, y, z - r, x + r, y + h, z + r, kindOf(k)); }
}
/** Caja local de un objeto girado `ry` alrededor de (cx, cz), como caja alineada a los ejes. */
function lcol(cx: number, cz: number, ry: number, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, k: Material = "wood") {
  const c = Math.cos(ry), s = Math.sin(ry);
  let a = Infinity, b = -Infinity, d = Infinity, e = -Infinity;
  for (const [x, z] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1]]) {
    const wx = cx + x * c + z * s, wz = cz - x * s + z * c;
    a = lo(a, wx); b = hi(b, wx); d = lo(d, wz); e = hi(e, wz);
  }
  // girado en diagonal, la caja alineada crece: se achica un poco para no estorbar de más
  const diag = Math.abs(Math.sin(2 * ry)), sh = diag * 0.18 * lo(b - a, e - d) / 2;
  col(a + sh, y0, d + sh, b - sh, y1, e - sh, k);
}
const both = (fn: (s: number) => void) => { fn(1); fn(-1); };
const win = (u: number, y: number, w: number, h: number, arch: "r" | "p" = "r", glass: "clear" | "stained" = "clear"): Hole => ({ u, y, w, h, arch, glass });
const door = (u: number, y: number, w: number, h: number, arch: "r" | "p" = "r"): Hole => ({ u, y, w, h, arch });

// ---- muebles: se guardan para el cliente y se calcula lo que choca ----
const MODEL: Record<string, B6> = { // caja del modelo a escala 1: [x0, y0, z0, x1, y1, z1]
  wine_barrel_01: [-0.37, 0, -0.37, 0.37, 0.87, 0.39], wooden_crate_01: [-0.41, 0, -0.2, 0.41, 0.34, 0.21], wooden_crate_02: [-0.26, 0, -0.58, 0.26, 0.45, 0.58],
  cannon_01: [-0.76, 0, -0.68, 0.47, 0.77, 1.62], gothic_statue: [-0.42, 0, -0.42, 0.42, 1.72, 0.42], GothicCabinet_01: [-0.86, 0, -0.46, 0.86, 2.36, 0.62],
  stone_fire_pit: [-0.7, -0.19, -0.7, 0.7, 0.19, 0.7],
};
function furn(o: Furn) {
  PIECES.push({ t: "furn", o });
  switch (o.f) {
    case "table": {
      const hl = o.len / 2, hw = o.wid / 2;
      lcol(o.x, o.z, o.ry, -hl, o.y, -hw, hl, o.y + 0.78, hw);
      if (o.benches) for (const sd of [-1, 1]) { const bz = sd * (hw + 0.45); lcol(o.x, o.z, o.ry, -hl + 0.1, o.y, bz - 0.17, hl - 0.1, o.y + 0.47, bz + 0.17); }
      break;
    }
    case "chair": lcol(o.x, o.z, o.ry, -0.24, o.y, -0.24, 0.24, o.y + (o.high ? 1.5 : 1.02), 0.22); break;
    case "bed": lcol(o.x, o.z, o.ry, -1.05, o.y, -0.48, 1.0, o.y + 0.6, 0.48); break;
    case "chest": lcol(o.x, o.z, o.ry, -0.52, o.y, -0.32, 0.52, o.y + 0.52, 0.32); break;
    case "bookcase": { const d = o.dbl ? 0.38 : 0.2; lcol(o.x, o.z, o.ry, -o.len / 2, o.y, -d, o.len / 2, o.y + o.h, d); break; }
    case "rack": lcol(o.x, o.z, o.ry, -o.len / 2, o.y, -0.28, o.len / 2, o.y + 1.78, 0.28); break;
    case "hay": lcol(o.x, o.z, o.ry, -0.6, o.y, -0.28, 0.6, o.y + 0.52, 0.28); break;
    case "crates": {
      const ca = Math.cos(o.ry), sa = Math.sin(o.ry);
      for (const [dx, dz, l, k] of o.plan) {
        const big = k === 2, sc = big ? 1.55 : 1.7, m = MODEL[big ? "wooden_crate_02" : "wooden_crate_01"], hgt = (big ? 0.46 : 0.35) * sc;
        const y = o.y + l * hgt + 0.01;
        lcol(o.x + dx * ca + dz * sa, o.z - dx * sa + dz * ca, o.ry + (l % 2) * 0.12, m[0] * sc, y, m[2] * sc, m[3] * sc, y + hgt, m[5] * sc, "crate");
      }
      break;
    }
    case "barrel": { const r = 0.37 * o.s; col(o.x - r, o.y, o.z - r, o.x + r, o.y + 0.87 * o.s, o.z + r, "wood"); break; }
    case "cart": lcol(o.x, o.z, o.ry, -1.35, 0, -0.88, 1.3, 1.8, 0.88); break;
    case "well":
      col(-1.4, 0, -1.4, 1.4, 1.06, 1.4);
      for (const x of [-1.22, 1.22]) col(x - 0.09, 1.06, -0.09, x + 0.09, 2.95, 0.09, "wood");
      col(-1.7, 2.75, -1.05, 1.7, 3.45, 1.05, "wood");
      break;
    case "pew": col(o.x0, 0, o.z - 0.27, o.x1, 1.02, o.z + 0.22, "wood"); break;
    case "prop": {
      const m = MODEL[o.m];
      if (!m || o.rx || o.rz) break;
      lcol(o.x, o.z, o.ry, m[0] * o.s, o.y + m[1] * o.s, m[2] * o.s, m[3] * o.s, o.y + m[4] * o.s, m[5] * o.s, o.m === "cannon_01" ? "metal" : "wood");
      break;
    }
    default: break; // banquetas y sacos: no estorban
  }
}
const prop = (m: string, x: number, y: number, z: number, ry = 0, s = 1, rx = 0, rz = 0) => furn({ f: "prop", m, x, y, z, ry, s, ...(rx ? { rx } : {}), ...(rz ? { rz } : {}) });
const table = (x: number, y: number, z: number, ry: number, len: number, wid = 1.0, benches = true) => furn({ f: "table", x, y, z, ry, len, wid, benches });
const chair = (x: number, y: number, z: number, ry: number, high = false) => furn({ f: "chair", x, y, z, ry, high });
const stool = (x: number, y: number, z: number) => furn({ f: "stool", x, y, z });
const crates = (x: number, y: number, z: number, ry: number, plan: number[][]) => furn({ f: "crates", x, y, z, ry, plan });
const barrel = (x: number, y: number, z: number, s = 1.05) => furn({ f: "barrel", x, y, z, s });
const hay = (x: number, y: number, z: number, ry = 0) => furn({ f: "hay", x, y, z, ry });
const sack = (x: number, y: number, z: number) => furn({ f: "sack", x, y, z });
const bookcase = (x: number, y: number, z: number, ry: number, len: number, h = 2.4, dbl = false) => furn({ f: "bookcase", x, y, z, ry, len, h, dbl });
const rack = (x: number, y: number, z: number, ry: number, len = 3.0) => furn({ f: "rack", x, y, z, ry, len });

// ====================== ARQUITECTURA ======================
// ---- muralla y torres ----
both((s) => {
  const X = (x: number) => s * x;
  // muralla oeste/este con ventanas de la armería/biblioteca y adarve encima
  wall("outer", "z", -26, 26, X(-50), X(-47), 0, 10, [-15, -5, 5, 15].flatMap((z) => [win(z, 1.3, 0.9, 2.4), win(z, 6.3, 0.9, 2.4)]));
  crenel("outer", "z", -26, 26, X(-50), X(-49.4), 10);
  box("outer", X(-50.5), 0, -26, X(-50), 1.4, 26); // zarpa al pie
  for (const zs of [1, -1]) {
    const Z = (z: number) => zs * z;
    wall("outer", "x", X(-36), X(-21.5), Z(-40), Z(-37), 0, 10, [win(X(-28), 6.4, 0.8, 2.2)]);
    crenel("outer", "x", X(-36), X(-21.5), Z(-40), Z(-39.4), 10);
    // torre: cuatro muros de 1,5 m, saeteras, pisos a 5 y 10, cima a 15 con almenas
    const tx0 = X(-50), tx1 = X(-36), tz0 = Z(-40), tz1 = Z(-26), ix0 = X(-48.5), ix1 = X(-37.5), iz0 = Z(-38.5), iz1 = Z(-27.5);
    const slits = (a: number, b: number): Hole[] => [6.5, 11.5, 1.8].map((y) => ({ u: (a + b) / 2, y, w: 0.28, h: 1.7 }));
    wall("outer", "x", tx0, tx1, tz0, Z(-38.5), 0, 15, slits(tx0, tx1));
    wall("outer", "z", tz0, tz1, tx0, X(-48.5), 0, 15, slits(tz0, tz1));
    wall("outer", "z", tz0, tz1, X(-37.5), tx1, 0, 15, [door(Z(-32), 0, 2, 3.1), door(Z(-32), 5, 2, 3), door(Z(-32), 10, 1.8, 2.8)]);
    wall("outer", "x", tx0, tx1, Z(-27.5), tz1, 0, 15, [door(X(-42), 0, 2, 3.1), door(X(-42), 5, 2, 3), door(X(-42), 10, 1.8, 2.8)]);
    // zarpa al pie (solo por fuera del castillo) y cornisa alrededor, bajo las almenas
    box("outer", X(-50.6), 0, Z(-40.6), X(-50), 1.6, Z(-26)); box("outer", X(-50), 0, Z(-40.6), X(-36), 1.6, Z(-40));
    const cx0 = lo(tx0, tx1), cx1 = hi(tx0, tx1), cz0 = lo(tz0, tz1), cz1 = hi(tz0, tz1);
    box("outer", cx0 - 0.25, 14.2, cz0 - 0.25, cx1 + 0.25, 14.6, cz0); box("outer", cx0 - 0.25, 14.2, cz1, cx1 + 0.25, 14.6, cz1 + 0.25);
    box("outer", cx0 - 0.25, 14.2, cz0, cx0, 14.6, cz1); box("outer", cx1, 14.2, cz0, cx1 + 0.25, 14.6, cz1);
    const st = STAIRS.filter((q) => Math.sign(q[0] + q[2]) === -s && Math.sign(q[1] + q[3]) === -zs && Math.abs(q[0] + q[2]) / 2 > 37 && Math.abs(q[1] + q[3]) / 2 > 27);
    const hole = (q: Stair) => [q[0], q[1], q[2], q[3]];
    slab("floor", ix0, iz0, ix1, iz1, -0.3, 0);
    slab("board", ix0, iz0, ix1, iz1, 4.7, 5, st.filter((q) => q[5] === 5).map(hole));
    slab("board", ix0, iz0, ix1, iz1, 9.7, 10, st.filter((q) => q[5] === 10).map(hole));
    slab("outer", tx0, tz0, tx1, tz1, 14.6, 15, st.filter((q) => q[5] === 15).map(hole));
    for (const q of st) stairs(q, "board");
    crenel("outer", "x", tx0, tx1, tz0, Z(-39.4), 15); crenel("outer", "x", tx0, tx1, tz1, Z(-26.6), 15);
    crenel("outer", "z", Z(-39.4), Z(-26.6), tx0, X(-49.4), 15); crenel("outer", "z", Z(-39.4), Z(-26.6), tx1, X(-36.6), 15);
  }
});
// muralla norte detrás del gran salón (su muro norte) con ventanas altas
wall("outer", "x", -21.5, 21.5, -40, -37, 0, 12.9, [-13.9, -4.6, 4.6, 13.9].map((x) => win(x, 7.4, 1.2, 3.2)));
// muralla sur detrás de la cocina y la despensa (no se camina por encima: barrera)
both((s) => {
  wall("outer", "x", s * -21.5, s * -9.5, 37, 40, 0, 9); crenel("outer", "x", s * -21.5, s * -9.5, 39.4, 40, 9);
  barrier(s * -21.5, 9, 37, s * -9.5, SKY, 40);
});

// ---- alas norte y sur: salas de guardia y de la escalera (en L, dos pisos y azotea) ----
both((s) => {
  const X = (x: number) => s * x;
  for (const zs of [1, -1]) {
    const Z = (z: number) => zs * z, wz0 = Z(-20.5), wz1 = Z(-19);
    wall("wall", "x", X(-47), X(-21.5), wz0, wz1, 0, 10, [door(X(-40), 0, 2.2, 3.3), door(X(-40), 5, 2, 3), door(X(-22.75), 0, 2.2, 3.4), door(X(-22.75), 5, 2, 3.1)]);
    const L = (zs > 0 ? GUARD : STAIRH).map(([a, b, c, d]) => [X(a), b, X(c), d]);
    const st = STAIRS.filter((q) => Math.sign(q[0] + q[2]) === -s && Math.sign(q[1] + q[3]) === -zs && Math.abs(q[0] + q[2]) / 2 > 22 && Math.abs(q[0] + q[2]) / 2 < 33 && Math.abs(q[1] + q[3]) / 2 > 30);
    for (const r of L) {
      slab("floor", r[0], r[1], r[2], r[3], -0.3, 0);
      slab("board", r[0], r[1], r[2], r[3], 4.65, 5, st.filter((q) => q[5] === 5).map((q) => [q[0], q[1], q[2], q[3]]));
      slab("outer", r[0], r[1], r[2], r[3], 9.6, 10, st.filter((q) => q[5] === 10).map((q) => [q[0], q[1], q[2], q[3]]));
      for (let x = lo(r[0], r[2]) + 1.2; x < hi(r[0], r[2]); x += 2.4) beam("beam", x - 0.15, 4.3, lo(r[1], r[3]), x + 0.15, 4.65, hi(r[1], r[3]), st.filter((q) => q[5] === 5).map((q) => [q[0], q[1], q[2], q[3]]));
    }
    for (const q of st) stairs(q, q[4] === 0 ? "wall" : "board");
    // azotea: parapeto bajo con almenas delante del techo del ala; por encima del pórtico se pasa a su azotea
    crenel("outer", "x", X(-47), X(-25.5), Z(-19.6), wz1, 10, 0.6, 0.7);
  }
});

// ---- gran salón ----
{
  slab("floor", -20, -37, 20, -20.5, -0.3, 0);
  const up = [0, -4.6, 4.6, -9.25, 9.25, -13.9, 13.9].map((x) => win(x, 5.9, 1.9, 4.6));
  const low = [-4.6, 4.6, -13.9, 13.9].map((x) => win(x, 1.3, 1.3, 2.5));
  wall("wall", "x", -21.5, 21.5, -20.5, -19, 0, 12.2, [door(0, 0, 3.2, 4.9), door(-9.25, 0, 2.2, 3.7), door(9.25, 0, 2.2, 3.7), ...up, ...low]);
  for (const x of [-16.6, -11.55, -6.95, -2.3, 2.3, 6.95, 11.55, 16.6]) { box("wall", x - 0.45, 0, -19, x + 0.45, 9.6, -18.1); box("wall", x - 0.45, 9.6, -19, x + 0.45, 10.4, -18.5); }
  box("wall", -21.5, 11.0, -19.0, 21.5, 11.5, -18.6); // cornisa
  both((s) => {
    wall("wall", "z", -37, -20.5, s * -21.5, s * -20, 0, 11, [door(-27, 0, 2.2, 3.4), door(-35.2, 5, 1.9, 3)]);
    gable("wall", "z", [[-40.3, 11], [-18.7, 11], [-28.75, 17.6]], s * -21.6, s * -20);
  });
  // galería en U a 5 m sobre columnas
  slab("board", -20, -37, 20, -33.5, 4.65, 5);
  both((s) => slab("board", s * -20, -33.5, s * -16.5, -20.5, 4.65, 5));
  for (let x = -19.4; x < 20; x += 1.2) box("beam", x - 0.14, 4.25, -37, x + 0.14, 4.65, -33.5);
  both((s) => { for (let z = -32.9; z < -20.5; z += 1.2) box("beam", s * -20, 4.25, z - 0.14, s * -16.5, 4.65, z + 0.14); });
  for (const x of [-14.44, -10.31, -6.19, -2.06, 2.06, 6.19, 10.31, 14.44]) column(x, -33.6, 0, 4.3, 0.32);
  both((s) => { column(s * -16.6, -33.6, 0, 4.3, 0.34); for (const z of [-29.2, -24.9]) column(s * -16.6, z, 0, 4.3, 0.32); });
  box("darkwood", -16.9, 4.3, -33.85, 16.9, 4.65, -33.35);
  both((s) => box("darkwood", s * -16.85, 4.3, -33.85, s * -16.35, 4.65, -20.5));
  rail(-16.5, -33.5, 16.5, -33.5, 5); both((s) => rail(s * -16.5, -33.5, s * -16.5, -22.9, 5));
  // techo de vigas (las cerchas las dibuja el cliente)
  roofQuad([[-22.2, 11, -40.3], [22.2, 11, -40.3], [22.2, 17.6, -28.75], [-22.2, 17.6, -28.75]]);
  roofQuad([[-22.2, 17.6, -28.75], [22.2, 17.6, -28.75], [22.2, 11, -18.7], [-22.2, 11, -18.7]]);
  // el techo no se pisa
  barrier(-22.2, 11, -40.3, 22.2, SKY, -18.7);
  // estrado de la mesa principal, bajo la galería norte
  box("floor", -5.2, 0, -36.9, 5.2, 0.32, -34.3);
}

// ---- patio de armas, pórticos y alas largas (armería al oeste, biblioteca al este) ----
slab("cobble", -20, -19, 20, 19, -0.3, 0, STAIRS.filter((q) => q[4] === -4.5 && Math.abs(q[0] + q[2]) / 2 < 20).map((q) => [q[0], q[1], q[2], q[3]]));
both((s) => {
  const X = (x: number) => s * x;
  const cols = [-15.2, -11.4, -7.6, -3.8, 0, 3.8, 7.6, 11.4, 15.2];
  for (const z of cols) { column(X(-20.3), z, 0, 2.95, 0.3); column(X(-20.3), z, 5.0, 2.85, 0.24); }
  arcade("wall", "z", -19, 19, X(-20.65), X(-19.95), 2.95, 4.65, cols, 0.62);
  arcade("wall", "z", -19, 19, X(-20.6), X(-20.0), 7.85, 9.6, cols, 0.5);
  for (let i = 0; i <= cols.length; i++) { const z0 = i ? cols[i - 1] + 0.3 : -19, z1 = i < cols.length ? cols[i] - 0.3 : 19; box("wall", X(-20.6), 5, z0, X(-20.0), 6.0, z1); box("wall", X(-20.7), 5.95, z0 - 0.04, X(-19.9), 6.08, z1 + 0.04); }
  slab("floor", X(-25.5), -19, X(-20), 19, -0.3, 0);
  slab("board", X(-24), -19, X(-20), 19, 4.65, 5, [[X(-24), 10, X(-22), 18.6]]);
  for (let z = -18.4; z < 19; z += 1.2) beam("beam", X(-24), 4.3, z - 0.13, X(-20.3), 4.65, z + 0.13, [[X(-24), 10, X(-22), 18.6]]);
  slab("outer", X(-25.5), -20.5, X(-20), 20.5, 9.6, 10);
  for (let z = -18.4; z < 19; z += 1.2) box("beam", X(-24), 9.3, z - 0.13, X(-20.3), 9.6, z + 0.13);
  crenel("outer", "z", -20.5, 20.5, X(-20.6), X(-19.95), 10);
  stairs(STAIRS.find((q) => q[4] === 0 && q[5] === 5 && q[1] === 10 && Math.sign(q[0] + q[2]) === -s)!, "wall");
  wall("wall", "z", -19, 19, X(-25.5), X(-24), 0, 10, [door(-12, 0, 2.2, 3.4), door(12, 0, 2.2, 3.4), door(-12, 5, 2, 3.1), door(12, 5, 2, 3.1),
    ...[-6, 0, 6].flatMap((z) => [win(z, 1.3, 1.3, 2.6), win(z, 6.2, 1.2, 2.5)])]);
  const sw = STAIRS.filter((q) => Math.sign(q[0] + q[2]) === -s && Math.abs(q[0] + q[2]) / 2 > 25 && Math.abs(q[0] + q[2]) / 2 < 47 && Math.abs(q[1] + q[3]) / 2 < 19);
  slab("floor", X(-47), -19, X(-25.5), 19, -0.3, 0, sw.filter((q) => q[4] === -4.5).map((q) => [q[0], q[1], q[2], q[3]]));
  slab("board", X(-47), -19, X(-25.5), 19, 4.65, 5, sw.filter((q) => q[5] === 5).map((q) => [q[0], q[1], q[2], q[3]]));
  for (let z = -18.4; z < 19; z += 1.6) beam("beam", X(-47), 4.25, z - 0.17, X(-25.5), 4.65, z + 0.17, sw.filter((q) => q[5] === 5).map((q) => [q[0], q[1], q[2], q[3]]));
  for (const q of sw) if (q[4] >= 0) stairs(q, "board");
  roofQuad([[X(-47), 10, -19], [X(-47), 10, 19], [X(-36.25), 14.6, 19], [X(-36.25), 14.6, -19]]);
  roofQuad([[X(-36.25), 14.6, -19], [X(-36.25), 14.6, 19], [X(-25.5), 10, 19], [X(-25.5), 10, -19]]);
  for (let z = -16; z <= 16.01; z += 4) { box("beam", X(-47), 9.7, z - 0.18, X(-25.5), 10.15, z + 0.18); box("beam", X(-36.45), 10.15, z - 0.16, X(-36.05), 14.2, z + 0.16, false); }
  box("beam", X(-36.5), 14.0, -19, X(-36.0), 14.35, 19, false);
  for (const zs of [1, -1]) gable("wall", "x", [[X(-47), 10], [X(-25.5), 10], [X(-36.25), 14.7]], zs * 19, zs * 19.6);
  // los techos de las alas no se pisan
  barrier(X(-47), 10, -19.6, X(-25.5), SKY, 19.6);
});

// ---- capilla: fachada con portada y rosetón, muros con vitrales, ábside de cinco lados, bóveda apuntada, coro ----
export const APSE: { p0: [number, number]; p1: [number, number]; len: number; ang: number }[] = [];
{
  const sp = CHAP.spring;
  slab("floor", -8, 20.5, 8, 37, -0.3, 0);
  wall("wall", "x", -9.5, 9.5, 19, 20.5, 0, sp, [{ u: 0, y: 0, w: 3.4, h: 5.6, arch: "p" }, { u: 0, y: 7.2, w: 1.4, h: 2.6, arch: "p", glass: "stained" }]);
  // frontón con el rosetón: lo dibuja el cliente; choca como hastial
  polySlices([[-9.8, sp], [9.8, sp], [0, CHAP.ridge + 0.2]], 0.5, (u0, u1, v0, v1) => col(u0, v0, 19, u1, v1, 20.5));
  both((s) => {
    wall("wall", "z", 20.5, 37, s * -9.5, s * -8, 0, sp, [door(33.5, 0, 1.8, 3.1), ...[24.4, 28.75, 33.1].map((z) => win(z, 7.0, 1.3, 3.3, "p", "stained"))]);
    for (const z of [20.9, 24.6, 28.75, 32.9, 36.7]) cyl("wall", 0.26, 0.28, sp, 12, s * -7.85, 0, z);
  });
  // ábside: medio decágono de radio 8 alrededor de (0, 37); cada muro se dibuja en el cliente y choca en trozos
  for (let k = 0; k < 5; k++) {
    const a0 = k * PI / 5, a1 = (k + 1) * PI / 5;
    const p0: [number, number] = [8 * Math.cos(a0), 37 + 8 * Math.sin(a0)], p1: [number, number] = [8 * Math.cos(a1), 37 + 8 * Math.sin(a1)];
    const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]), ang = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]);
    APSE.push({ p0, p1, len, ang });
    // el muro va del lado de afuera de la cuerda hacia adentro 1,5 m; choca su mitad de adentro en trozos cortos
    const n = 8, ix = -Math.sin(ang), iz = Math.cos(ang); // normal hacia el centro
    for (let i = 0; i < n; i++) {
      const f0 = i / n, f1 = (i + 1) / n;
      const q = [[p0[0] + (p1[0] - p0[0]) * f0, p0[1] + (p1[1] - p0[1]) * f0], [p0[0] + (p1[0] - p0[0]) * f1, p0[1] + (p1[1] - p0[1]) * f1]];
      const pts = [...q, ...q.map(([x, z]) => [x + ix * 1.0, z + iz * 1.0])];
      const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]);
      const sh = 0.12;
      col(lo(...xs) + sh, 0, lo(...zs) + sh, hi(...xs) - sh, sp, hi(...zs) - sh);
    }
  }
  // piso del ábside: medio metro más alto que la nave (lo dibuja el cliente; choca en franjas)
  for (let z = 37; z < 45; z += 0.5) {
    const zc = z + 0.25, hw = (() => { // medio ancho del medio decágono a esa altura
      let w = 0;
      for (let k = 0; k < 5; k++) { const a0 = k * PI / 5, a1 = (k + 1) * PI / 5, z0 = 8 * Math.sin(a0), z1 = 8 * Math.sin(a1); if ((z0 <= zc - 37 && z1 >= zc - 37) || (z1 <= zc - 37 && z0 >= zc - 37)) { const f = (zc - 37 - z0) / (z1 - z0 || 1); w = hi(w, Math.abs(8 * Math.cos(a0) + (8 * Math.cos(a1) - 8 * Math.cos(a0)) * f)); } }
      return w;
    })();
    if (hw > 0.3) col(-hw + 0.1, -0.3, z, hw - 0.1, 0.5, z + 0.5);
  }
  for (let i = 0; i < 3; i++) box("floor", -6.2 + i * 0.1, 0, 35.3 + i * 0.6, 6.2 - i * 0.1, 0.17 * (i + 1), 37);
  // techo: dos aguas y medio cono sobre el ábside (los planos del cono no chocan: no se llega)
  roofQuad([[-10, sp + 0.2, 18.7], [-10, sp + 0.2, 37], [0, CHAP.ridge, 37], [0, CHAP.ridge, 18.7]], 0.3, "roof", "roof");
  roofQuad([[0, CHAP.ridge, 18.7], [0, CHAP.ridge, 37], [10, sp + 0.2, 37], [10, sp + 0.2, 18.7]], 0.3, "roof", "roof");
  for (let k = 0; k < 5; k++) { const a0 = k * PI / 5, a1 = (k + 1) * PI / 5, r = 9.9; roofQuad([[r * Math.cos(a0), sp + 0.2, 37 + r * Math.sin(a0)], [r * Math.cos(a1), sp + 0.2, 37 + r * Math.sin(a1)], [0.01, CHAP.ridge - 0.5, 37.01], [0, CHAP.ridge - 0.5, 37]], 0.3, "roof", "roof", false); }
  { // arco triunfal: el muro sobre el ábside se abre con la forma de su media cúpula
    const ry = CHAP.domeH, pts: [number, number][] = [[-10, sp], [-8, sp]];
    for (let i = 0; i <= 18; i++) { const a = PI - PI * i / 18; pts.push([8 * Math.cos(a), sp + ry * Math.sin(a)]); }
    pts.push([8, sp], [10, sp], [0, CHAP.ridge]); gable("wall", "x", pts, 36.6, 37.0);
  }
  // los muros y el techo no se pisan
  barrier(-10, CHAP.spring, 18.7, 10, SKY, 47);
  // coro de madera a 5 m sobre la entrada, con baranda y huecos para las dos escaleras
  slab("board", -8, 20.5, 8, 25, 4.65, 5, [[-8, 24.6, -6.4, 25], [6.4, 24.6, 8, 25]]);
  for (let x = -7.4; x < 8; x += 1.2) box("beam", x - 0.14, 4.25, 20.5, x + 0.14, 4.65, 25);
  box("darkwood", -6.4, 4.25, 24.75, 6.4, 4.65, 25.15);
  for (const x of [-3, 3]) box("darkwood", x - 0.17, 0, 24.78, x + 0.17, 4.25, 25.12);
  rail(-6.4, 25.0, 6.4, 25.0, 5);
  both((s) => stairs(STAIRS.find((q) => q[1] === 25 && Math.sign(q[0] + q[2]) === -s)!, "board"));
}

// ---- cocina (oeste) y despensa (este): un piso, techo de una agua ----
both((s) => {
  const X = (x: number) => s * x;
  slab("floor", X(KIT.x0), KIT.z0, X(KIT.x1), KIT.z1, -0.3, 0);
  wall("wall", "x", X(-21.5), X(-9.5), 19, 20.5, 0, 6.2, [door(X(-14.75), 0, 2.4, 3.5), win(X(-18), 1.4, 1.2, 2.3), win(X(-11.5), 1.4, 1.2, 2.3)]);
  wall("wall", "z", 20.5, 37, X(-21.5), X(-20), 0, 10, [door(30, 0, 2, 3.2)]);
  roofQuad([[X(-20), 5.9, 18.8], [X(-9.5), 5.9, 18.8], [X(-9.5), 7.6, 37], [X(-20), 7.6, 37]]);
  for (let z = 22; z < 37; z += 2.2) box("beam", X(-20), 5.6 + (z - 20.5) * 0.093, z - 0.16, X(-9.5), 5.95 + (z - 20.5) * 0.093, z + 0.16, false);
  // su techo no se pisa
  barrier(X(-20), 5.5, 18.8, X(-9.5), SKY, 37);
});

// ---- bodega: pasillo abovedado de lado a lado bajo el patio y las alas ----
export const CSTAIR = STAIRS.filter((q) => q[4] === -4.5);
{
  const yb = CELL.y, wt = CELL.wallTop;
  slab("cfloor", -36, -4, 36, 4, yb - 0.3, yb);
  for (const zs of [1, -1]) box("cellar", -36.8, yb, zs * 4, 36.8, wt, zs * 4.8);
  for (const s of [1, -1]) box("cellar", s * 36, yb, -4.8, s * 36.8, -0.3, 4.8);
  const cuts = CSTAIR.map((q) => [lo(q[0], q[2]), hi(q[0], q[2]), Math.sign(q[1] + q[3])]);
  for (const c of cuts) { const zs = c[2]; box("cellar", c[0], -1.0, zs * 1.2, c[1], 0, zs * 1.4); box("cellar", c[0], wt, zs * 4, c[1], 0, zs * 4.8); }
  // pilastras cada 6 m (los arcos y la bóveda los dibuja el cliente)
  for (let x = -33; x <= 33; x += 6) {
    if (cuts.some((c) => x > c[0] - 0.5 && x < c[1] + 0.5)) continue;
    for (const zs of [1, -1]) box("cellar", x - 0.35, yb, zs * 3.7, x + 0.35, wt, zs * 4);
  }
  for (const q of CSTAIR) stairs(q, "cellar");
  // pretil alrededor de las bajadas del patio
  for (const q of CSTAIR.filter((q) => Math.abs(q[0] + q[2]) / 2 < 20)) {
    const x0 = lo(q[0], q[2]), x1 = hi(q[0], q[2]), inner = Math.abs(x0) < Math.abs(x1) ? x0 : x1;
    box("wall", x0, 0, q[1] - 0.45, x1, 0.95, q[1]); box("wall", x0, 0, q[3], x1, 0.95, q[3] + 0.45);
    box("wall", inner - (inner < 0 ? 0 : 0.45), 0, q[1] - 0.45, inner + (inner < 0 ? 0.45 : 0), 0.95, q[3] + 0.45);
  }
  // techo que choca: la bóveda en tres franjas (más baja junto a los muros), abierta sobre las escaleras
  const holes = CSTAIR.map((q) => [q[0], q[1], q[2], q[3]]);
  for (const [za, zb, bot] of [[0, 2.6, -1.45], [2.6, 3.4, -1.75], [3.4, 4, -2.15]]) for (const zs of [1, -1]) {
    slabBoxes(-36, zs * za, 36, zs * zb, holes, (a, b, c, d) => col(a, bot, b, c, -0.3, d));
  }
}
// relleno macizo bajo la planta baja (del suelo del juego a la cara de abajo de las losas), salvo la bodega
{
  const F = -0.3, B = CELL.y;
  col(-50.6, B, -40.6, 50.6, F, -4); col(-50.6, B, 4, 50.6, F, 40.6);
  col(-50.6, B, -4, -36, F, 4); col(36, B, -4, 50.6, F, 4);
  col(-9.6, B, 40.6, 9.6, F, 46.6);
}

// ====================== MUEBLES (los que chocan, para cubrirse; el resto lo pone el cliente) ======================
// gran salón: mesas largas con bancos, mesa del estrado, estatuas, chimenea central
for (const x of [-8, 8]) for (const z of [-30.6, -24.4]) table(x, 0, z, 0, 9.5);
table(0, 0.32, -35.35, 0, 7, 1.1, false);
for (const x of [-2.4, -1.2, 0, 1.2, 2.4]) chair(x, 0.32, -36.35, 0, x === 0);
both((s) => prop("gothic_statue", s * 7.6, 0, -35.5, 0, 1.25));
prop("stone_fire_pit", 0, 0.19 * 1.7, -27.5, 0.4, 1.7);
// patio: pozo, braseros, carretas, cajas, toneles y heno
furn({ f: "well" });
both((s) => {
  const X = (x: number) => s * x;
  prop("stone_fire_pit", X(8), 0.19, -6, 0.8 * s, 1.0);
  furn({ f: "cart", x: X(-11), z: -11.5, ry: 0.45 * s });
  crates(X(-16), 0, -14.5, 0.2 * s, [[0, 0, 0, 2], [0.9, 0, 0, 2], [0.45, 0, 1, 2], [-0.1, 1.2, 0, 1]]);
  crates(X(-5), 0, 12.5, -0.3 * s, [[0, 0, 0, 1], [1.45, 0, 0, 1], [0.7, 0, 1, 1], [0.6, 0.95, 0, 2]]);
  crates(X(-14.5), 0, 9, 0.9 * s, [[0, 0, 0, 2], [0, 0, 1, 2]]);
  for (const [x, z] of [[-17.8, -3.3], [-17.7, -4.2], [-16.95, -3.75]]) barrel(X(x), 0, z);
  barrel(X(-17.4), 0.91, -3.75);
  for (const [x, z] of [[-6.5, -14.5], [-6.3, -13.6]]) barrel(X(x), 0, z);
  hay(X(-13.2), 0, -15.6, 0.1); hay(X(-12.6), 0, -16.3, -0.15); hay(X(-12.9), 0.52, -15.95, 0.3);
});
// armería: armeros, armarios, cañones guardados, cajas y toneles
rack(-37, 0, -14, 0, 3.6); rack(-37, 0, 8.5, 0, 3.6); rack(-30.5, 0, -12.5, PI / 2, 3.0); rack(-30.5, 0, 12.5, PI / 2, 3.0);
for (const z of [-16.5, -3, 3, 16.5]) prop("GothicCabinet_01", -26.02, 0, z, -PI / 2, 1.0);
prop("cannon_01", -44.4, 0, -15.2, -PI / 2, 1.1); prop("cannon_01", -44.4, 0, 17.2, -PI / 2, 1.1);
crates(-45.4, 0, -17.6, 0, [[0, 0, 0, 2], [0, 0, 1, 2]]); barrel(-43.6, 0, -18.1); barrel(-42.8, 0, -18.2);
// barandas de las bajadas a la bodega desde las alas
both((s) => {
  const x0 = s > 0 ? -34.5 : 28, x1 = s > 0 ? -28 : 34.5, xe = s > 0 ? -34.5 : 34.5;
  for (const z of [-3.8, -1.4]) rail(x0, z, x1, z, 0, 1.3);
  rail(xe, -3.85, xe, -1.35, 0, 1.2);
});
// biblioteca: estanterías en la pared y en hileras, mesas de lectura
for (const [z, len] of [[-10, 7.6], [0, 7.6], [-17.45, 2.6], [17.45, 2.6]]) bookcase(46.75, 0, z, -PI / 2, len);
for (const z of [-15.5, -11.5, 11.5, 15.5]) bookcase(34.5, 0, z, 0, 7, 2.4, true);
for (const z of [-5.6, 5.6]) {
  table(38.2, 0, z, 0, 3.2, 1.1, false);
  for (const dx of [-0.9, 0.9]) { chair(38.2 + dx, 0, z - 0.95, 0); chair(38.2 + dx, 0, z + 0.95, PI); }
}
// piso de arriba: barracas sobre la armería, más libros sobre la biblioteca
for (const z of [-17.5, -13.5, -9.5, -2.5, 1.5, 17.5]) { furn({ f: "bed", x: -45.95, y: 5, z, ry: 0 }); furn({ f: "chest", x: -44.35, y: 5, z, ry: PI / 2 }); }
table(-36, 5, -6, 0, 3.2, 0.9, true); table(-36, 5, 2, 0, 3.2, 0.9, true);
for (const [z, len] of [[-10, 7.6], [0, 7.6], [-17.45, 2.6], [17.45, 2.6]]) bookcase(46.75, 5, z, -PI / 2, len);
for (const z of [-15.5, -11.5, 11.5, 15.5]) bookcase(34.5, 5, z, 0, 7, 2.4, true);
table(38.2, 5, 0, 0, 3.2, 1.1, false); for (const dx of [-0.9, 0.9]) { chair(38.2 + dx, 5, -0.95, 0); chair(38.2 + dx, 5, 0.95, PI); }
// salas de guardia y de la escalera sur, torres
both((s) => {
  const X = (x: number) => s * x;
  table(X(-27), 0, -25.5, 0, 2.6, 0.9, false); for (const dx of [-0.8, 0.8]) for (const dz of [-0.85, 0.85]) stool(X(-27 + dx), 0, -25.5 + dz);
  rack(X(-33.5), 0, -29, PI / 2, 2.6);
  barrel(X(-35), 0, -22.2); barrel(X(-34.2), 0, -22.0); barrel(X(-34.6), 0.91, -22.1);
  crates(X(-26), 0, 22.6, 0, [[0, 0, 0, 2], [1.1, 0, 0, 2], [0.55, 0, 1, 2]]);
  for (let i = 0; i < 4; i++) sack(X(-33.8 + i * 0.55), 0, 21.6);
  barrel(X(-45), 0, 22.6); barrel(X(-44.2), 0, 22.4);
  for (const zs of [1, -1]) {
    const Z = (z: number) => zs * z;
    crates(X(-46.6), 0, Z(-37.4), 0, [[0, 0, 0, 1], [0, 0, 1, 1]]); barrel(X(-38.6), 0, Z(-37.6));
    prop("cannon_01", X(-44.6), 15, Z(-34.6), Math.atan2(-s, -zs), 1.15);
  }
});
// cocina: gran chimenea contra la muralla sur, mesa, sacos, toneles
{
  for (const x of [-17.4, -13.2]) box("wall", x, 0, 35.6, x + 0.6, 2.3, 37);
  box("wall", -17.7, 2.3, 35.4, -12.3, 3.05, 37); box("plaster", -16.9, 3.05, 36.05, -13.1, 7.6, 37);
  box("floor", -16.8, 0, 35.8, -13.2, 0.12, 37, false); box("cellar", -16.8, 0.12, 36.85, -13.2, 2.3, 37);
  table(-15, 0, 28, 0, 3.4, 1.1, false); for (const dx of [-1.1, 0, 1.1]) stool(-15 + dx, 0, 26.9);
  for (const [x, z] of [[-15.9, 28], [-14.3, 28.1]]) sack(x, 0.78, z);
  for (let i = 0; i < 6; i++) sack(-19.3, (i % 2) * 0.4, 23 + Math.floor(i / 2) * 0.62);
  col(-19.75, 0, 22.6, -18.85, 0.85, 24.9, "wood");
  barrel(-19.1, 0, 34.4); barrel(-19.2, 0, 33.5); crates(-11, 0, 22.2, 0.1, [[0, 0, 0, 1], [0.8, 0, 0, 1], [0.4, 0, 1, 1]]);
}
// despensa: toneles acostados, sacos, cajas
{
  for (let i = 0; i < 4; i++) for (let l = 0; l < 2; l++) if (l === 0 || i < 3) prop("wine_barrel_01", 19.85, 0.39 + l * 0.66, 24 + i * 0.8 + l * 0.4, -PI / 2, 1.0, PI / 2);
  col(19.4, 0, 23.6, 20.3, 1.4, 27, "wood");
  for (let i = 0; i < 9; i++) sack(11 + (i % 3) * 0.6, Math.floor(i / 3) * 0.36, 35.6 + (i % 2) * 0.3);
  col(10.6, 0, 35.3, 12.6, 1.0, 36.3, "wood");
  crates(17.8, 0, 34.8, 0, [[0, 0, 0, 2], [0, 1.0, 0, 2], [0, 0.5, 1, 2]]); crates(11.4, 0, 22.4, 0.2, [[0, 0, 0, 1], [0.8, 0, 0, 1]]);
  table(15, 0, 28, 0, 3.0, 1.0, false); for (const dx of [-0.8, 0.6]) sack(15 + dx, 0.78, 28);
}
// capilla: bancos, altar y estatuas
for (let i = 0; i < 6; i++) { const z = 26.6 + i * 1.4; for (const [x0, x1] of [[-6.0, -1.0], [1.0, 6.0]]) furn({ f: "pew", x0, x1, z }); }
box("wall", -1.4, 0.5, 40.0, 1.4, 1.5, 41.0); box("wall", -1.6, 1.5, 39.85, 1.6, 1.62, 41.15);
both((s) => prop("gothic_statue", s * 4.4, 0.5, 39.6, Math.atan2(-s * 4.4, -8.5), 1.1));
// bodega: toneles en hileras sobre durmientes a los dos lados, cajas y toneles sueltos
export const CELLAR_RUNS: { zs: number; a: number; b: number; xs: number[] }[] = [];
{
  const pil = [-27, -21, -9, -3, 3, 9, 21, 27];
  for (const zs of [1, -1]) {
    let run: { zs: number; a: number; b: number; xs: number[] } | null = null;
    for (let x = -35.3; x <= 35.31; x += 0.82) {
      const skip = pil.some((p) => Math.abs(x - p) < 0.78) || Math.abs(x) < 0.9 || (zs > 0 && Math.abs(x) > 10.4 && Math.abs(x) < 18.1) || (zs < 0 && Math.abs(x) > 27.4 && Math.abs(x) < 35.1);
      if (skip) { run = null; continue; }
      if (!run) CELLAR_RUNS.push(run = { zs, a: x, b: x, xs: [] });
      run.b = x; run.xs.push(x);
    }
  }
  for (const r of CELLAR_RUNS) col(r.a - 0.41, CELL.y, r.zs > 0 ? 3.25 : -4, r.b + 0.41, CELL.y + 1.0, r.zs > 0 ? 4 : -3.25, "wood");
  crates(-9.4, CELL.y, -3.2, 0.1, [[0, 0, 0, 2], [0, 0, 1, 2]]); crates(9.4, CELL.y, -3.2, -0.1, [[0, 0, 0, 2], [0, 0, 1, 2]]);
  for (const s of [1, -1]) { barrel(s * 26.6, CELL.y, 2.9); barrel(s * 25.8, CELL.y, 3.1); }
}

// ====================== LO QUE USA EL JUEGO ======================
/** Mitad del ancho y del fondo del mapa (con el ábside, que sale hacia el sur). */
export const BOUNDS = { minX: -51.2, maxX: 51.2, minZ: -41.2, maxZ: 47.2 };
// paredes invisibles pegadas al castillo por fuera (y alrededor del ábside): nadie sale
{
  const B = CELL.y, o = 50.6, n = -40.6, sz = 40.6, ax = 9.6, az = 46.6, t = 0.6;
  barrier(-o - t, B, n - t, o + t, SKY, n); barrier(-o - t, B, n, -o, SKY, sz + t); barrier(o, B, n, o + t, SKY, sz + t);
  both((s) => { barrier(s * o, B, sz, s * ax, SKY, sz + t); barrier(s * ax, B, sz, s * (ax + t), SKY, az + t); });
  barrier(-ax, B, az, ax, SKY, az + t);
}

export const BOXES: Box[] = COL.map(({ b, k, walk }): Box => ({ min: [b[0], b[1] + Y0, b[2]], max: [b[3], b[4] + Y0, b[5]], kind: k, hidden: true, ...(walk ? { walkOnly: true } : {}) }));
/** Cada aparición mira hacia el centro del castillo. */
export const SPAWNS: SpawnPoint[] = SPAWN_LIST.map(([x, y, z]) => ({ x, y: y + Y0, z, yaw: Math.atan2(x, z) }));
export const PICKUPS: Pickup[] = PICKUP_LIST.map(([x, y, z, amount], i) => ({
  id: i + 1, type: "health" as const, x, y: y + Y0, z, amount, respawnMs: amount >= 50 ? 20000 : 15000,
}));
