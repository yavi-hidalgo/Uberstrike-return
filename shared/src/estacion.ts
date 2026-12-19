// Mapa «Estación orbital»: una estación grande en órbita baja, con la Tierra debajo. Un núcleo con cúpula de vidrio
// y balcón, cuatro pasillos de dos pisos, puente de mando, hangar con lanzadera y campo de fuerza, reactor de plasma,
// invernadero, camarotes, comedor, almacén, esclusa y túneles de mantenimiento por debajo.
//
// El trazado es la propuesta aprobada, escrito una sola vez: cada llamada de dibujo queda guardada en PIECES
// ([nombre de la función del cliente, ...argumentos]) y las piezas que estorban suman sus cajas a COL. El servidor
// usa las cajas; el cliente vuelve a llamar las mismas funciones para dibujar. Así lo que se ve y lo que choca coinciden.
//
// Medidas en metros. x: oeste (−) a este (+); z: norte (−) a sur (+). Simétrica de oeste a este: (x, z) → (−x, z).
// Las piezas están en las alturas del diseño (cubierta en 0, túneles en −4,5). En el juego toda la estación sube
// Y0 = 4,5 m: así los túneles quedan en el suelo del juego (y = 0) y no hace falta suelo por debajo de cero.

import type { Box, Material, Pickup, SpawnPoint } from "./map";

export const Y0 = 4.5;
export const LV = { B: -4.5, G: 0, U: 5 };
export const ATR = { h: 14, r: 14, cut: 23, bal: 10, balCut: 16.4, core: 2.6, ring: 4.4, dome: 5 }; // núcleo: octógono |x|,|z| ≤ 14 y |x|+|z| ≤ 23
export const SPK = { n: 3, w: 2.5, h: 4 };                       // pasillos: medio ancho (norte/sur 3, oeste/este 2,5), alto de cada piso
export const BRG = { x: 20, z0: -46, z1: -26, h: 11, win: [-17, 17, 1, 9.5], plat: [-6, -40, 6, -33, 1.2], balZ: -30 };
export const HGR = { x: 30, z0: 28, z1: 66, h: 20, bay: [-22, 22, 0.5, 17], cw: 4, booth: [-7, 28, 7, 34] };
export const ENG = { x0: 58, x1: 30, z: 16, h: 14, cx: 44, plat: 6.5, ringIn: 4.2, ringOut: 7, cw: 3 }; // reactor (oeste) e invernadero (este)
export const QTR = { x0: 56, x1: 24, z0: -46, z1: -22, h: 4.2, hall: [-37, -31] }; // camarotes (oeste) y comedor (este)
export const WHS = { x0: 58, x1: 32, z0: 22, z1: 50, h: 9 };      // almacén (oeste) y esclusa (este)
export const LINK = [-45, -41];                                    // pasos de camarotes y almacén al reactor (x del oeste)
export const TUN = { y: -4.5, top: -1, pump: 8 };                  // túneles: oeste-este z −2..2, norte-sur x −2..2, sala de bombas |x|,|z| ≤ 8
export const STEP = 0.2;

/** Escalera: [x0, z0, x1, z1, y abajo, y arriba, eje por donde sube, sentido (+1 / −1)]. */
export type Stair = [number, number, number, number, number, number, "x" | "z", number];
export const STAIRS_W: Stair[] = [
  [-10, -4.25, -7.6, 4.25, 0, 5, "z", -1],         // núcleo: del piso al balcón
  [-17, -38.5, -14.6, -30, 0, 5, "z", 1],           // puente: a la galería del fondo
  [-26, 42, -23.6, 50.5, 0, 5, "z", -1],            // hangar: a la pasarela oeste
  [-42, -12.8, -33.5, -10.4, 0, 5, "x", -1],        // reactor: a la pasarela norte
  [-41.5, 8, -33, 10.4, -4.5, 0, "x", 1],           // reactor → túnel
];
export const STAIRS_C: Stair[] = [
  [-1.1, -24, 1.1, -15.5, -4.5, 0, "z", -1],        // pasillo norte → túnel
  [-1.1, 15.5, 1.1, 24, -4.5, 0, "z", 1],           // pasillo sur → túnel
];
export const STAIRS: Stair[] = [...STAIRS_W, ...STAIRS_W.map(([x0, z0, x1, z1, ya, yb, ax, sg]): Stair => [-x1, z0, -x0, z1, ya, yb, ax, ax === "x" ? -sg : sg]), ...STAIRS_C];

type Row = [number, number, number, ...number[]];
const mirrorX = <T extends Row>(list: T[]): T[] => [...list, ...list.map(([x, ...r]) => [-x, ...r] as T)];
/** Apariciones (16) y botiquines (9), en alturas del diseño: [x, y, z, (vida)]. */
export const SPAWN_LIST = mirrorX<Row>([[-50, 0, -41.5], [-52, 0, -34], [-53, 0, -11], [-56.5, 5, 2], [-50, 0, 44], [-24, 0, 61], [-14, 0, -42.5], [-38, -4.5, 1]]);
export const PICKUP_LIST: Row[] = [[0, -4.5, 0, 50], [0, 1.2, -36.5, 30], [0, 1.6, 44, 30], ...mirrorX<Row>([[-34.5, 0, -34, 30], [-45, 0, 28, 30], [-44, 5, 6, 30]])];

// ====================== PIEZAS ======================
/** Una llamada de dibujo: nombre de la función del cliente y sus argumentos (alturas del diseño). */
export type Piece = [string, ...unknown[]];
export const PIECES: Piece[] = [];
type B6 = [number, number, number, number, number, number];
type V3 = [number, number, number];
/** Cajas que chocan, en alturas del diseño (BOXES las sube Y0). */
const COL: { b: B6; k: Material; walk?: boolean }[] = [];

const lo = Math.min, hi = Math.max;
const PI = Math.PI, TAU = PI * 2;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const rec = (...p: Piece) => { PIECES.push(p); };
function col(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, k: Material = "metal", walk = false) {
  const b: B6 = [lo(x0, x1), lo(y0, y1), lo(z0, z1), hi(x0, x1), hi(y0, y1), hi(z0, z1)];
  if (b[3] - b[0] < 1e-3 || b[4] - b[1] < 1e-3 || b[5] - b[2] < 1e-3) return;
  COL.push(walk ? { b, k: "invisible", walk: true } : { b, k });
}
/** Altura de las barreras del contorno: nadie llega encima de ellas. */
const SKY = 30;
/** Barrera que solo frena el paso (las balas, la vista y los cuerpos la atraviesan): barandas y el campo de fuerza. */
const barrier = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => col(x0, y0, z0, x1, y1, z1, "invisible", true);
/** Cilindro de pie como tres cajas (casi un octógono). */
function cylCol(x: number, z: number, r: number, y0: number, y1: number, k: Material = "metal") {
  if (r < 0.7) { const a = r * 0.9; col(x - a, y0, z - a, x + a, y1, z + a, k); return; }
  const a = r * 0.97, b = r * 0.5, c = r * 0.74;
  col(x - a, y0, z - b, x + a, y1, z + b, k); col(x - b, y0, z - a, x + b, y1, z + a, k); col(x - c, y0, z - c, x + c, y1, z + c, k);
}
/** Caja local de un objeto girado `ry` alrededor de (cx, cz), como caja alineada a los ejes (en diagonal se achica un poco). */
function lcol(cx: number, cz: number, ry: number, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, k: Material = "metal") {
  const c = Math.cos(ry), s = Math.sin(ry);
  let a = Infinity, b = -Infinity, d = Infinity, e = -Infinity;
  for (const [x, z] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1]]) {
    const wx = cx + x * c + z * s, wz = cz - x * s + z * c;
    a = lo(a, wx); b = hi(b, wx); d = lo(d, wz); e = hi(e, wz);
  }
  const diag = Math.abs(Math.sin(2 * ry)), sh = diag * 0.18 * lo(b - a, e - d) / 2;
  col(a + sh, y0, d + sh, b - sh, y1, e - sh, k);
}
/** Muro o baranda en una línea inclinada: trozos cortos alineados a los ejes. */
function segCol(x0: number, z0: number, x1: number, z1: number, y0: number, y1: number, thick: number, walk = false) {
  const len = Math.hypot(x1 - x0, z1 - z0); if (len < 1e-3) return;
  const dx = (x1 - x0) / len, dz = (z1 - z0) / len, n = Math.max(1, Math.ceil(len / 0.4)), piece = len / n;
  const hx = Math.abs(dx) * piece / 2 + Math.abs(dz) * thick / 2, hz = Math.abs(dz) * piece / 2 + Math.abs(dx) * thick / 2;
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) * piece, cx = x0 + dx * t, cz = z0 + dz * t;
    if (walk) barrier(cx - hx, y0, cz - hz, cx + hx, y1, cz + hz); else col(cx - hx, y0, cz - hz, cx + hx, y1, cz + hz);
  }
}

// ---- dibujo con choque: las mismas funciones que la propuesta ----
/** Materiales que solo se ven (luces, franjas pintadas, chapa del piso): no chocan salvo que se pida. */
const DECOR = new Set(["ledB", "ledG", "ledO", "light", "stripe", "yellow", "skid", "grow", "screen"]);
function box(key: string, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, solid?: boolean) {
  rec("box", key, x0, y0, z0, x1, y1, z1);
  if (solid ?? !DECOR.has(key)) col(x0, y0, z0, x1, y1, z1);
}
const rbox = (key: string, cx: number, cy: number, cz: number, w: number, h: number, d: number, ry: number, rx = 0, rz = 0) => rec("rbox", key, cx, cy, cz, w, h, d, ry, rx, rz);
function cyl(key: string, rt: number, rb: number, h: number, x: number, y: number, z: number, seg = 16, open = false, solid = false) {
  rec("cyl", key, rt, rb, h, x, y, z, seg, open);
  if (solid) cylCol(x, z, hi(rt, rb), y, y + h);
}
const rod = (key: string, a: V3, b: V3, r: number, seg = 10) => rec("rod", key, a, b, r, seg);
type Hole = number[];
function wallBoxes(a0: number, a1: number, y0: number, y1: number, holes: Hole[], out: (a: number, b: number, ya: number, yb: number) => void) {
  const us = [a0, a1]; for (const h of holes) us.push(clamp(h[0], a0, a1), clamp(h[1], a0, a1));
  const u = [...new Set(us)].sort((p, q) => p - q);
  for (let i = 0; i < u.length - 1; i++) {
    const a = u[i], b = u[i + 1], m = (a + b) / 2, hs = holes.filter((h) => m > h[0] && m < h[1]).sort((p, q) => p[2] - q[2]);
    let y = y0; for (const h of hs) { out(a, b, y, h[2]); y = h[3]; } out(a, b, y, y1);
  }
}
/** Muro a lo largo de x (grosor de z0 a z1) con huecos [u0, u1, v0, v1] (u en x, v en y). */
function wallX(key: string, x0: number, x1: number, z0: number, z1: number, y0: number, y1: number, holes: Hole[] = []) {
  rec("wallX", key, x0, x1, z0, z1, y0, y1, holes);
  wallBoxes(x0, x1, y0, y1, holes, (a, b, ya, yb) => col(a, ya, z0, b, yb, z1));
}
function wallZ(key: string, z0: number, z1: number, x0: number, x1: number, y0: number, y1: number, holes: Hole[] = []) {
  rec("wallZ", key, z0, z1, x0, x1, y0, y1, holes);
  wallBoxes(z0, z1, y0, y1, holes, (a, b, ya, yb) => col(x0, ya, a, x1, yb, b));
}
/** Losa en cajas con huecos rectangulares [x0, z0, x1, z1]. */
export function slabBoxes(x0: number, z0: number, x1: number, z1: number, holes: Hole[], out: (a: number, b: number, c: number, d: number) => void) {
  const X0 = lo(x0, x1), X1 = hi(x0, x1), Z0 = lo(z0, z1), Z1 = hi(z0, z1), xs = [X0, X1], zs = [Z0, Z1];
  for (const [a, b, c, d] of holes) { xs.push(clamp(lo(a, c), X0, X1), clamp(hi(a, c), X0, X1)); zs.push(clamp(lo(b, d), Z0, Z1), clamp(hi(b, d), Z0, Z1)); }
  const ux = [...new Set(xs)].sort((a, b) => a - b), uz = [...new Set(zs)].sort((a, b) => a - b);
  for (let i = 0; i < ux.length - 1; i++) {
    let st: number | null = null;
    for (let j = 0; j <= uz.length - 1; j++) {
      const cx = (ux[i] + ux[i + 1]) / 2, cz = j < uz.length - 1 ? (uz[j] + uz[j + 1]) / 2 : null;
      const inH = cz == null || holes.some(([a, b, c, d]) => cx > lo(a, c) && cx < hi(a, c) && cz > lo(b, d) && cz < hi(b, d));
      if (!inH && st == null) st = uz[j];
      if (inH && st != null) { out(ux[i], st, ux[i + 1], uz[j]); st = null; }
    }
  }
}
function slab(key: string, x0: number, z0: number, x1: number, z1: number, y0: number, y1: number, holes: Hole[] = []) {
  rec("slab", key, x0, z0, x1, z1, y0, y1, holes);
  slabBoxes(x0, z0, x1, z1, holes, (a, b, c, d) => col(a, y0, b, c, y1, d));
}
/** Baranda de acero: frena el paso (las balas pasan). */
function rail(x0: number, z0: number, x1: number, z1: number, y: number, h = 1.05) {
  if (Math.hypot(x1 - x0, z1 - z0) < 0.2) return;
  rec("rail", x0, z0, x1, z1, y, h);
  if (Math.abs(x1 - x0) < 1e-3 || Math.abs(z1 - z0) < 1e-3) barrier(lo(x0, x1) - 0.06, y, lo(z0, z1) - 0.06, hi(x0, x1) + 0.06, y + 1.1, hi(z0, z1) + 0.06);
  else segCol(x0, z0, x1, z1, y, y + 1.1, 0.12, true);
}
/** Pasarela de rejilla con vigas en los bordes. */
function catwalk(x0: number, z0: number, x1: number, z1: number, y = 5) {
  rec("catwalk", x0, z0, x1, z1, y);
  col(x0, y - 0.35, z0, x1, y, z1);
}
/** Escalones macizos hasta abajo, con borde amarillo y barandas. */
function stairs(q: Stair, key = "tread") {
  rec("stairs", q, key);
  const [x0, z0, x1, z1, ya, yb, ax, sg] = q;
  const n = Math.round((yb - ya) / STEP), len = ax === "x" ? x1 - x0 : z1 - z0, d = len / n;
  for (let i = 0; i < n; i++) {
    const top = ya + (i + 1) * STEP, k = sg > 0 ? i : n - 1 - i;
    if (ax === "x") col(x0 + k * d, ya, z0, x0 + (k + 1) * d, top, z1); else col(x0, ya, z0 + k * d, x1, top, z0 + (k + 1) * d);
  }
}
/** Octógono |x|,|z| ≤ h y |x| + |z| ≤ c: medio ancho en z a la distancia |x| del centro. */
const octHalf = (h: number, c: number, x: number) => (Math.abs(x) > h ? -1 : lo(h, c - Math.abs(x)));
/** Losa octogonal (con hueco octogonal o redondo, opcional), en franjas de 0,25 m. */
function octCol(H: number, C: number, y0: number, y1: number, hole?: { h?: number; c?: number; r?: number }) {
  const w = 0.25;
  for (let x = -H; x < H - 1e-6; x += w) {
    const xm = x + w / 2, xi = Math.abs(xm) < w ? 0 : Math.abs(xm) - w / 2; // borde de la franja más cerca del centro: cubre hasta el muro
    const zo = octHalf(H, C, xi); if (zo <= 0) continue;
    let zi = -1;
    if (hole?.h) zi = octHalf(hole.h, hole.c!, xm);
    if (hole?.r) zi = Math.abs(xm) < hole.r ? Math.sqrt(hole.r * hole.r - xm * xm) : -1;
    if (zi <= 0) col(x, y0, -zo, x + w, y1, zo);
    else { col(x, y0, -zo, x + w, y1, -zi); col(x, y0, zi, x + w, y1, zo); }
  }
}
/** Corona plana (RingGeometry) de r0 a r1 alrededor de (x, z), mirando arriba o abajo. */
const ring = (key: string, r0: number, r1: number, seg: number, x: number, y: number, z: number, up = true) => rec("ring", key, r0, r1, seg, x, y, z, up);
/** Toro: "x" acostado (gira en x), "y" mirando a ±x, "" mirando a ±z. */
const torus = (key: string, R: number, r: number, rs: number, ts: number, x: number, y: number, z: number, rot: "x" | "y" | "") => rec("torus", key, R, r, rs, ts, x, y, z, rot);
const sphere = (key: string, r: number, x: number, y: number, z: number, ws = 16, hs = 8, p0 = 0, pl = TAU, t0 = 0, tl = PI, ry = 0) => rec("sphere", key, r, x, y, z, ws, hs, p0, pl, t0, tl, ry);
const sign = (text: string, sub: string, x: number, y: number, z: number, ry: number, w = 2.4) => rec("sign", text, sub, x, y, z, ry, w);
const lamp = (x: number, y: number, z: number, r: number, color: number, k = 1) => rec("lamp", x, y, z, r, color, k);
const door = (ax: "x" | "z", c: number, a0: number, a1: number, y0: number, h: number, t = 0.6) => rec("door", ax, c, a0, a1, y0, h, t);
/** Ventana: marco y vidrio en un hueco de muro (el vidrio choca). */
function windowX(z: number, x0: number, x1: number, y0: number, y1: number, nx = 1, ny = 1, t = 0.6) {
  rec("windowX", z, x0, x1, y0, y1, nx, ny, t);
  col(x0, y0, z - t / 2, x1, y1, z + t / 2);
}
function windowZ(x: number, z0: number, z1: number, y0: number, y1: number, nz = 1, ny = 1, t = 0.6) {
  rec("windowZ", x, z0, z1, y0, y1, nz, ny, t);
  col(x - t / 2, y0, z0, x + t / 2, y1, z1);
}
function porthole(z: number, x: number, y: number, r: number, t = 0.6, nrm = 1) {
  torus("frame", r, 0.1, 8, 24, x, y, z + nrm * (t / 2 + 0.03), "");
  rec("pane", "c", z, x, y, r);
  col(x - 0.4, 1.65, z - t / 2, x + 0.4, 2.45, z + t / 2);
}
const corridorX = (x0: number, x1: number, zc: number, hw: number, y0: number, h: number, step = 3) => rec("corridorX", x0, x1, zc, hw, y0, h, step);
const corridorZ = (z0: number, z1: number, xc: number, hw: number, y0: number, h: number, step = 3) => rec("corridorZ", z0, z1, xc, hw, y0, h, step);
const ceilLight = (x: number, y: number, z: number, w: number, d: number) => rec("ceilLight", x, y, z, w, d);
/** Techo (choca). */
const roof = (x0: number, z0: number, x1: number, z1: number, y0: number, y1 = y0 + 0.6) => box("roof", x0, y0, z0, x1, y1, z1);
const T6 = 0.6; // grosor de muro

// ---- muebles ----
/** Modelos de Poly Haven que estorban: su caja a escala 1 [x0, y0, z0, x1, y1, z1]. Los chicos (extintores, banquetas…) no chocan. */
const MODEL: Record<string, B6> = {
  industrial_storage_cart: [-0.8, 0, -0.55, 0.8, 1.38, 0.55],
  metal_tool_chest: [-0.37, 0, -0.2, 0.32, 0.65, 0.21],
  portable_welding_cart: [-0.42, 0, -0.39, 0.42, 1.56, 0.27],
  steel_frame_shelves_02: [-0.3, 0, -0.25, 0.3, 2.14, 0.25],
  tool_cart: [-0.66, 0, -0.39, 0.62, 0.96, 0.37],
};
function prop(m: string, x: number, y: number, z: number, ry = 0, s = 1, sy = s) {
  rec("prop", m, x, y, z, ry, s, sy);
  const b = MODEL[m];
  if (b) lcol(x, z, ry, b[0] * s, y + b[1] * sy, b[2] * s, b[3] * s, y + b[4] * sy, b[5] * s);
}
const faceY = (nx: number, nz: number) => Math.atan2(nx, nz); // gira el frente (+z local) hacia (nx, nz)
/** Caja en coordenadas propias de un mueble girado `ry` alrededor de (cx, cz). */
function lb(key: string, cx: number, cz: number, ry: number, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, solid = false) {
  rec("lb", key, cx, cz, ry, x0, y0, z0, x1, y1, z1);
  if (solid) lcol(cx, cz, ry, x0, y0, z0, x1, y1, z1);
}
const loc = (cx: number, cz: number, ry: number, x: number, z: number): [number, number] => [cx + x * Math.cos(ry) + z * Math.sin(ry), cz - x * Math.sin(ry) + z * Math.cos(ry)];
/** Pantalla: una de las 8 interfaces del atlas, en un plano que mira a +z local, inclinada hacia arriba. */
const screen = (cx: number, cz: number, ry: number, lx: number, ly: number, lz: number, w: number, h: number, cell: number, tilt = 0) => rec("screen", cx, cz, ry, lx, ly, lz, w, h, cell, tilt);
/** Cilindro acostado a lo largo de z. */
const czl = (key: string, r0: number, r1: number, len: number, x: number, y: number, zc: number, seg = 24, open = false) => rec("czl", key, r0, r1, len, x, y, zc, seg, open);
/** Consola: mueble oscuro, pupitre inclinado con pantalla y monitor detrás; quien la usa se para del lado +z local. */
function consoleAt(cx: number, cz: number, ry: number, w = 1.6, cell = 0, y = 0, tall = true) {
  lb("dark", cx, cz, ry, -w / 2, y, -0.35, w / 2, y + 0.82, 0.35);
  lb("frame", cx, cz, ry, -w / 2 - 0.03, y + 0.82, -0.42, w / 2 + 0.03, y + 0.88, 0.42);
  rec("desk", cx, cz, ry, w, y);
  screen(cx, cz, ry, 0, y + 1.081, -0.103, w - 0.16, 0.5, cell, PI / 2 - 0.5);
  lb("ledB", cx, cz, ry, -w / 2, y + 0.1, 0.35, w / 2, y + 0.13, 0.37);
  if (tall) { lb("dark", cx, cz, ry, -w / 2 + 0.08, y + 1.3, -0.44, w / 2 - 0.08, y + 2.0, -0.36); screen(cx, cz, ry, 0, y + 1.65, -0.355, w - 0.28, 0.6, (cell + 3) % 8); }
  lcol(cx, cz, ry, -w / 2, y, -0.44, w / 2, y + (tall ? 2.0 : 1.2), 0.42);
}
/** Contenedor de carga (6,1 × 2,6 × 2,44 m) con esquinas de acero y franja. */
function pod(cx: number, cz: number, ry: number, y = 0, key = "podW", L = 6.1, H = 2.6, W = 2.44) {
  lb(key, cx, cz, ry, -L / 2, y, -W / 2, L / 2, y + H, W / 2);
  for (const a of [-1, 1]) for (const b of [-1, 1]) lb("dark", cx, cz, ry, a * L / 2 - 0.09, y, b * W / 2 - 0.09, a * L / 2 + 0.09, y + H, b * W / 2 + 0.09);
  for (const b of [-1, 1]) for (const yy of [y, y + H - 0.16]) lb("dark", cx, cz, ry, -L / 2, yy, b * W / 2 - 0.08, L / 2, yy + 0.16, b * W / 2 + 0.08);
  lb("stripe", cx, cz, ry, -L / 2 - 0.01, y + H * 0.72, -W / 2 - 0.01, L / 2 + 0.01, y + H * 0.72 + 0.22, W / 2 + 0.01);
  lcol(cx, cz, ry, -L / 2 - 0.09, y, -W / 2 - 0.09, L / 2 + 0.09, y + H, W / 2 + 0.09);
}
/** Caja de carga con cantos de metal. */
function crate(cx: number, y: number, cz: number, ry: number, w: number, h: number, d: number, key = "podW", solid = true) {
  lb(key, cx, cz, ry, -w / 2, y, -d / 2, w / 2, y + h, d / 2);
  for (const yy of [y, y + h - 0.06]) { lb("dark", cx, cz, ry, -w / 2 - 0.01, yy, -d / 2 - 0.01, w / 2 + 0.01, yy + 0.06, -d / 2 + 0.05); lb("dark", cx, cz, ry, -w / 2 - 0.01, yy, d / 2 - 0.05, w / 2 + 0.01, yy + 0.06, d / 2 + 0.01); }
  if (solid) lcol(cx, cz, ry, -w / 2, y, -d / 2, w / 2, y + h, d / 2);
}
const M2 = (f: (s: number) => void) => { for (const s of [-1, 1]) f(s); }; // lo mismo a cada lado (oeste −1, este +1)

// ====================== NÚCLEO ======================
{
  const H = ATR.r, C = ATR.cut;
  rec("oct", "rubber", H, C, -0.3, 0); octCol(H, C, -0.3, 0);
  // muros rectos con puertas (abajo y arriba) y muros en diagonal
  const dr = [[-SPK.n, SPK.n], [-SPK.w, SPK.w]];
  wallX("wall", -(C - H), C - H, -H - T6, -H, -0.3, ATR.h, [[dr[0][0], dr[0][1], 0, 4], [dr[0][0], dr[0][1], 5, 9]]);
  wallX("wall", -(C - H), C - H, H, H + T6, -0.3, ATR.h, [[dr[0][0], dr[0][1], 0, 4], [dr[0][0], dr[0][1], 5, 9]]);
  wallZ("wall", -(C - H), C - H, -H - T6, -H, -0.3, ATR.h, [[dr[1][0], dr[1][1], 0, 4], [dr[1][0], dr[1][1], 5, 9]]);
  wallZ("wall", -(C - H), C - H, H, H + T6, -0.3, ATR.h, [[dr[1][0], dr[1][1], 0, 4], [dr[1][0], dr[1][1], 5, 9]]);
  const dl = Math.SQRT2 * (2 * H - C), dc = (H + (C - H)) / 2 + T6 * 0.35;
  for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    const ry = sx * sz > 0 ? PI / 4 : -PI / 4;
    rbox("wall", sx * dc, ATR.h / 2 - 0.15, sz * dc, dl + 0.6, ATR.h + 0.3, T6, ry);
    const ux = Math.cos(ry) * (dl + 0.6) / 2, uz = -Math.sin(ry) * (dl + 0.6) / 2;
    segCol(sx * dc - ux, sz * dc - uz, sx * dc + ux, sz * dc + uz, -0.3, ATR.h, T6);
  }
  for (const [ax, c] of [["x", -H], ["x", H], ["z", -H], ["z", H]] as ["x" | "z", number][]) { const w = ax === "x" ? SPK.n : SPK.w; door(ax, c + (c < 0 ? -T6 / 2 : T6 / 2), -w, w, 0, 4); door(ax, c + (c < 0 ? -T6 / 2 : T6 / 2), -w, w, 5, 4); }
  // balcón a 5 m: anillo octogonal con baranda; descansos de las escaleras
  rec("octRing", "rubber", H, C, ATR.bal, ATR.balCut, 4.6, 5); octCol(H, C, 4.6, 5, { h: ATR.bal, c: ATR.balCut });
  for (const s of [1, -1]) box("rubber", s > 0 ? -10.4 : 7.6, 4.6, -6.5, s > 0 ? -7.6 : 10.4, 5, -4.25);
  // contorno de adentro del balcón (sentido de la propuesta: esquinas del octógono interior)
  const h = ATR.bal, c = ATR.balCut;
  const ip = [[-h, c - h], [-(c - h), h], [c - h, h], [h, c - h], [h, -(c - h)], [c - h, -h], [-(c - h), -h], [-h, -(c - h)]].map(([x, z]) => [x, z]);
  for (let i = 0; i < 8; i++) {
    const [x0, z0] = ip[i], [x1, z1] = ip[(i + 1) % 8];
    if (Math.abs(x0 - x1) < 0.01 && Math.abs(Math.abs(x0) - 10) < 0.01) { // tramos oeste y este: hueco donde llega la escalera
      const s = Math.sign(x0), za = lo(z0, z1), zb = hi(z0, z1);
      rail(x0, za, x0, -6.5, 5); rail(x0, -4.25, x0, zb, 5); rail(x0, -6.5, s * 7.6, -6.5, 5); rail(s * 7.6, -6.5, s * 7.6, -4.25, 5);
    } else rail(x0, z0, x1, z1, 5);
  }
  // canto del balcón con luz
  for (let i = 0; i < 8; i++) { const [x0, z0] = ip[i], [x1, z1] = ip[(i + 1) % 8]; const len = Math.hypot(x1 - x0, z1 - z0); rbox("ledB", (x0 + x1) / 2, 4.62, (z0 + z1) / 2, len, 0.06, 0.06, -Math.atan2(z1 - z0, x1 - x0)); }
  // techo con el hueco de la cúpula (el vidrio y sus nervios los pone el cliente)
  rec("octRoof", "roof", H + T6, C + T6, ATR.dome * 1.8, ATR.h, ATR.h + 0.6); octCol(H + T6, C + T6, ATR.h, ATR.h + 0.6, { r: ATR.dome * 1.8 });
  rec("dome");
  // columna central y jardinera alrededor
  cyl("frame", ATR.core, ATR.core, ATR.h + ATR.dome, 0, 0, 0, 32, false, true); cyl("steel", ATR.core + 0.4, ATR.core + 0.4, 0.5, 0, ATR.h + ATR.dome - 0.5, 0, 32);
  for (let i = 0; i < 8; i++) { const a = i / 8 * TAU; rbox("ledB", Math.cos(a) * (ATR.core + 0.02), 7, Math.sin(a) * (ATR.core + 0.02), 0.08, 12.6, 0.12, -a); }
  for (const y of [0.8, 4.8, 9.2, 13.4]) cyl("steel", ATR.core + 0.15, ATR.core + 0.15, 0.3, 0, y, 0, 32);
  ring("soil", ATR.core, ATR.ring, 40, 0, 0.55, 0);
  cyl("wallG", ATR.ring, ATR.ring, 0.6, 0, 0, 0, 40, true); cylCol(0, 0, ATR.ring + 0.3, 0, 0.6);
  ring("steel", ATR.ring, ATR.ring + 0.3, 40, 0, 0.6, 0);
  cyl("ledB", ATR.ring + 0.31, ATR.ring + 0.31, 0.05, 0, 0.08, 0, 40, true);
  // luces del techo alrededor de la cúpula
  for (let i = 0; i < 8; i++) { const a = (i + 0.5) / 8 * TAU; ceilLight(Math.cos(a) * 11.3, ATR.h, Math.sin(a) * 11.3, 2.2, 1.2); }
  for (let i = 0; i < 4; i++) { const a = i / 4 * TAU + PI / 4; lamp(Math.cos(a) * 8, 10, Math.sin(a) * 8, 18, 0xdfeeff, 1.0); }
  sign("NÚCLEO", "Sector central · cubierta 0", -6.5, 11.6, -13.95, 0, 4.2);
  sign("NÚCLEO", "Sector central · cubierta 0", 6.5, 11.6, 13.95, PI, 4.2);
}

// ====================== PASILLOS RADIALES (dos pisos) ======================
{
  const N = SPK.n, W = SPK.w;
  // norte y sur: x −3..3
  for (const [z0, z1, s] of [[-26, -14, -1], [14, 28, 1]]) {
    const st = s < 0 ? STAIRS_C[0] : STAIRS_C[1], hole = [st[0], st[1], st[2], st[3]];
    slab("rubber", -N, z0, N, z1, -0.3, 0, [hole]);
    slab("dark", -N, z0, N, z1, 4, 4.6); slab("rubber", -N, z0, N, z1, 4.6, 5);
    wallZ("wall", z0, z1, -N - T6, -N, -0.3, 9); wallZ("wall", z0, z1, N, N + T6, -0.3, 9);
    roof(-N - T6, z0, N + T6, z1, 9);
    corridorZ(z0, z1, 0, N, 0, 4); corridorZ(z0, z1, 0, N, 5, 4);
    const [hx0, hz0, hx1, hz1] = hole;
    rail(hx0 - 0.05, hz0, hx0 - 0.05, hz1, 0); rail(hx1 + 0.05, hz0, hx1 + 0.05, hz1, 0);
    rail(hx0, s < 0 ? hz1 + 0.05 : hz0 - 0.05, hx1, s < 0 ? hz1 + 0.05 : hz0 - 0.05, 0);
    box("stripe", hx0 - 0.1, 0, s < 0 ? hz0 - 0.15 : hz1, hx1 + 0.1, 0.01, s < 0 ? hz0 : hz1 + 0.15);
    lamp(0, 3.2, (z0 + z1) / 2, 9, 0xe6f2ff, 0.9); lamp(0, 8.2, (z0 + z1) / 2, 9, 0xe6f2ff, 0.9);
  }
  sign("PUENTE DE MANDO", "Cubierta 0 y galería", -2.95, 2.5, -20, PI / 2, 2.6);
  sign("HANGAR 1", "Torre de control · cubierta 5", 2.95, 2.5, 20, -PI / 2, 2.6);
  sign("TÚNELES", "Mantenimiento · sala de bombas", 2.95, 2.5, -20, -PI / 2, 2.6);
  // oeste y este: z −2,5..2,5
  for (const s of [-1, 1]) {
    const x0 = s < 0 ? -30 : 14, x1 = s < 0 ? -14 : 30;
    slab("rubber", x0, -W, x1, W, -0.3, 0); slab("dark", x0, -W, x1, W, 4, 4.6); slab("rubber", x0, -W, x1, W, 4.6, 5);
    wallX("wall", x0, x1, -W - T6, -W, -0.3, 9); wallX("wall", x0, x1, W, W + T6, -0.3, 9);
    roof(x0, -W - T6, x1, W + T6, 9);
    corridorX(x0, x1, 0, W, 0, 4); corridorX(x0, x1, 0, W, 5, 4);
    lamp((x0 + x1) / 2, 3.2, 0, 9, 0xe6f2ff, 0.9); lamp((x0 + x1) / 2, 8.2, 0, 9, 0xe6f2ff, 0.9);
    sign(s < 0 ? "REACTOR" : "INVERNADERO", s < 0 ? "Ingeniería · sector oeste" : "Hidroponía · sector este", s < 0 ? -24 : 23, 2.5, -W + 0.05, 0, 2.6);
  }
}

// ====================== PUENTE DE MANDO ======================
{
  const { x: X, z0, z1, h } = BRG, [wx0, wx1, wy0, wy1] = BRG.win, [px0, pz0, px1, pz1, py] = BRG.plat;
  slab("deckD", -X, z0, X, z1, -0.3, 0);
  wallX("wall", -X - T6, X + T6, z0 - T6, z0, -0.3, h, [[wx0, wx1, wy0, wy1]]);
  windowX(z0 - T6 / 2, wx0, wx1, wy0, wy1, 10, 2);
  wallX("wall", -X - T6, X + T6, z1, z1 + T6, -0.3, h, [[-SPK.n, SPK.n, 0, 4], [-SPK.n, SPK.n, 5, 9]]);
  for (const s of [-1, 1]) {
    wallZ("wall", z0, z1, s < 0 ? -X - T6 : X, s < 0 ? -X : X + T6, -0.3, h, [[-36, -32, 0, 3.5]]);
    door("z", s * (X + T6 / 2), -36, -32, 0, 3.5);
  }
  roof(-X - T6, z0 - T6, X + T6, z1 + T6, h);
  // galería del fondo a 5 m
  catwalk(-X, BRG.balZ, X, z1);
  { const [a, , b] = STAIRS_W[1], BZ = BRG.balZ; rail(-X, BZ, a, BZ, 5); rail(b, BZ, -b, BZ, 5); rail(-a, BZ, X, BZ, 5); }
  for (let x = -16; x <= 16; x += 8) box("frame", x - 0.15, 0, BRG.balZ + 0.1, x + 0.15, 4.6, BRG.balZ + 0.4);
  box("ledB", -X, 4.58, BRG.balZ - 0.04, X, 4.64, BRG.balZ + 0.02);
  // plataforma de mando con escalones alrededor
  box("deckD", px0, 0, pz0, px1, py, pz1); box("frame", px0 - 0.05, py - 0.05, pz0 - 0.05, px1 + 0.05, py + 0.01, pz1 + 0.05, false);
  for (let k = 1; k <= 2; k++) { const e = k * 0.5; box("tread", px0 - e, 0, pz0 - e, px1 + e, py - k * 0.4, pz1 + e); }
  box("ledB", px0 - 1.0, 0.02, pz0 - 1.02, px1 + 1.0, 0.06, pz0 - 0.98);
  // techo: vigas y paneles de luz
  for (let x = -16; x <= 16; x += 8) box("frame", x - 0.25, h - 0.6, z0, x + 0.25, h, z1);
  for (let x = -12; x <= 12; x += 8) for (const z of [-41, -35]) ceilLight(x, h - 0.6, z, 2.4, 1.2);
  lamp(-10, 7, -38, 16, 0xdfeeff, 0.9); lamp(10, 7, -38, 16, 0xdfeeff, 0.9); lamp(0, 3, -44, 12, 0x6fc4ff, 0.6);
  sign("PUENTE DE MANDO", "Estación orbital · EO-7", 8, 2.6, z1 - 0.05, PI, 4);
}

// ====================== HANGAR ======================
{
  const { x: X, z0, z1, h } = HGR, [bx0, bx1, by0, by1] = HGR.bay, [ox0, oz0, ox1, oz1] = HGR.booth;
  slab("hfloor", -X, z0, X, z1, -0.3, 0);
  box("skid", -12, 0, 36, 12, 0.02, 58);
  for (const [a, b, c, d] of [[-12.4, 35.6, 12.4, 36], [-12.4, 58, 12.4, 58.4], [-12.4, 36, -12, 58], [12, 36, 12.4, 58]]) box("stripe", a, 0, b, c, 0.025, d);
  box("ledO", -0.15, 0.02, 59, 0.15, 0.04, 65.5);
  for (let z = 60; z <= 65; z += 2.5) for (const x of [-12, 12]) box("ledB", x - 0.3, 0.02, z - 0.3, x + 0.3, 0.05, z + 0.3);
  // muros: oeste/este con puerta al almacén y a la esclusa, norte con el pasillo y la torre, sur con la bahía
  for (const s of [-1, 1]) {
    wallZ("corr", z0, z1, s < 0 ? -X - T6 : X, s < 0 ? -X : X + T6, -0.3, 6, [[42, 46, 0, 4]]);
    wallZ("wall", z0, z1, s < 0 ? -X - T6 : X, s < 0 ? -X : X + T6, 6, h);
    door("z", s * (X + T6 / 2), 42, 46, 0, 4);
    for (let z = z0 + 3.8; z < z1; z += 7.6) box("frame", s < 0 ? -X : X - 0.8, 0, z - 0.4, s < 0 ? -X + 0.8 : X, h, z + 0.4);
  }
  wallX("wall", -X - T6, X + T6, z0 - T6, z0, -0.3, h, [[-SPK.n, SPK.n, 0, 4], [-SPK.n, SPK.n, 5, 9]]);
  door("x", z0 - T6 / 2, -SPK.n, SPK.n, 0, 4);
  wallX("wall", -X - T6, X + T6, z1, z1 + T6, -0.3, h, [[bx0, bx1, by0, by1]]);
  for (const x of [bx0, bx1]) box("stripe", x - (x < 0 ? 0.5 : 0), by0, z1 - 0.05, x + (x > 0 ? 0.5 : 0), by1, z1 + T6 + 0.05);
  box("frame", bx0 - 0.6, by1, z1 - 0.3, bx1 + 0.6, by1 + 1.2, z1 + T6 + 0.3);
  box("stripe", bx0, 0, z1, bx1, by0, z1 + T6, true);
  roof(-X - T6, z0 - T6, X + T6, z1 + T6, h, h + 1);
  for (let x = -X + 7.5; x < X; x += 7.5) box("frame", x - 0.3, h - 1.6, z0, x + 0.3, h, z1);
  for (let z = z0 + 3.8; z < z1; z += 7.6) box("frame", -X, h - 1.2, z - 0.25, X, h - 0.8, z + 0.25);
  for (let x = -22.5; x <= 22.5; x += 15) for (let z = 35; z <= 60; z += 12.5) { cyl("frame", 0.9, 0.9, 0.35, x, h - 2.0, z, 20); cyl("light", 0.75, 0.75, 0.05, x, h - 2.06, z, 20); }
  // pasarelas a 5 m (oeste, este y norte) con postes y barandas
  for (const s of [-1, 1]) {
    const a = s < 0 ? -X : X - HGR.cw, b = s < 0 ? -X + HGR.cw : X;
    catwalk(a, z0, b, z1 - 2);
    const ex = s < 0 ? b : a, px = ex + (s < 0 ? -0.3 : 0.3);
    rail(ex, z0 + HGR.cw, ex, 40.5, 5); rail(ex, 42, ex, z1 - 2, 5); rail(a, z1 - 2, b, z1 - 2, 5);
    for (let z = z0 + 7.6; z < z1 - 2; z += 7.6) box("frame", px - 0.12, 0, z - 0.12, px + 0.12, 4.85, z + 0.12);
    box("tread", s < 0 ? -26 : 23.6, 4.6, 40.5, s < 0 ? -23.6 : 26, 5, 42);
    rail(s < 0 ? -23.6 : 23.6, 40.5, s < 0 ? -23.6 : 23.6, 42, 5); rail(s < 0 ? -26 : 23.6, 40.5, s < 0 ? -23.6 : 26, 40.5, 5);
  }
  for (const [a, b] of [[-X + HGR.cw, ox0], [ox1, X - HGR.cw]]) { catwalk(a, z0, b, z0 + HGR.cw); rail(a, z0 + HGR.cw, b, z0 + HGR.cw, 5); }
  // torre de control: cabina de vidrio a 5 m que asoma sobre el hangar
  box("dark", ox0, 4.6, oz0, ox1, 5, oz1); box("rubber", ox0, 4.98, oz0, ox1, 5.0, oz1, false);
  box("hull", ox0 - 0.3, 8.6, oz0, ox1 + 0.3, 9.2, oz1 + 0.3);
  for (const x of [ox0, ox1]) { box("frame", x - 0.15, 5, oz0, x + 0.15, 8.6, z0 + 0.4); box("frame", x - 0.15, 5, z0 + 3.6, x + 0.15, 8.6, oz1); box("frame", x - 0.15, 7.6, z0, x + 0.15, 8.6, z0 + 3.6); }
  windowX(oz1, ox0, ox1, 5.9, 8.6, 4, 1, 0.3); box("frame", ox0, 5, oz1 - 0.15, ox1, 5.9, oz1 + 0.15);
  for (const x of [ox0, ox1]) { windowZ(x, z0 + 3.6, oz1, 5.9, 8.6, 1, 1, 0.3); box("frame", x - 0.15, 5, z0 + 3.6, x + 0.15, 5.9, oz1); }
  box("dark", ox0 + 0.4, 5, oz1 - 1.1, ox1 - 0.4, 5.95, oz1 - 0.35);
  // lámparas grandes del hangar
  for (const [x, z] of [[-15, 38], [15, 38], [-15, 56], [15, 56]]) lamp(x, 14, z, 28, 0xe8f1ff, 1.2);
  sign("HANGAR 1", "Bahía de atraque · campo de fuerza activo", 0, 12.6, z0 + 0.05, 0, 7);
  sign("ALMACÉN", "Carga y repuestos", -X + 0.05, 5.6, 44, PI / 2, 2.6);
  sign("ESCLUSA", "Trajes y salida al exterior", X - 0.05, 5.6, 44, -PI / 2, 2.6);
  // campo de fuerza en la bahía: se ve el espacio y pasan las balas, pero nadie sale
  rec("field");
  barrier(bx0, by0, z1, bx1, by1, z1 + T6);
  box("ledB", -22, 0.42, HGR.z1 + 0.05, 22, 0.5, HGR.z1 + 0.55); box("ledB", -22, 17.0, HGR.z1 + 0.05, 22, 17.08, HGR.z1 + 0.55);
}

// ====================== REACTOR (oeste) E INVERNADERO (este) ======================
for (const s of [-1, 1]) {
  const X0 = s < 0 ? -ENG.x0 : ENG.x1, X1 = s < 0 ? -ENG.x1 : ENG.x0, Z = ENG.z, h = ENG.h, cx = s * ENG.cx;
  const inner = s < 0 ? X1 : X0, outer = s < 0 ? X0 : X1; // muro hacia el núcleo y muro de afuera
  const sw = STAIRS_W[4], tsW: Stair = s < 0 ? sw : [-sw[2], sw[1], -sw[0], sw[3], -4.5, 0, "x", -1];
  slab(s < 0 ? "tread" : "tile", X0, -Z, X1, Z, -0.3, 0, [[tsW[0], tsW[1], tsW[2], tsW[3]]]);
  wallZ("wall", -Z - T6, Z + T6, s < 0 ? inner : inner - T6, s < 0 ? inner + T6 : inner, -0.3, h, [[-SPK.w, SPK.w, 0, 4], [-SPK.w, SPK.w, 5, 9]]);
  door("z", inner + (s < 0 ? T6 / 2 : -T6 / 2), -SPK.w, SPK.w, 0, 4); door("z", inner + (s < 0 ? T6 / 2 : -T6 / 2), -SPK.w, SPK.w, 5, 4);
  wallZ("wall", -Z - T6, Z + T6, s < 0 ? outer - T6 : outer, s < 0 ? outer : outer + T6, -0.3, h, [[-9, -3, 6.4, 8.4], [3, 9, 6.4, 8.4]]);
  for (const [a, b] of [[-9, -3], [3, 9]]) windowZ(outer + (s < 0 ? -T6 / 2 : T6 / 2), a, b, 6.4, 8.4, 2, 1);
  const lx = s < 0 ? LINK : [-LINK[1], -LINK[0]];
  for (const zs of [-1, 1]) {
    wallX("wall", X0 - T6, X1 + T6, zs < 0 ? -Z - T6 : Z, zs < 0 ? -Z : Z + T6, -0.3, h, [[lx[0], lx[1], 0, 3.5]]);
    door("x", zs * (Z + T6 / 2), lx[0], lx[1], 0, 3.5);
  }
  roof(X0 - T6, -Z - T6, X1 + T6, Z + T6, h);
  for (let z = -12; z <= 12; z += 8) box("frame", X0, h - 1.0, z - 0.3, X1, h, z + 0.3);
  // pasarelas a 5 m: norte, sur, de afuera, puente al pasillo y anillo alrededor del centro
  const cw = ENG.cw;
  for (const zs of [-1, 1]) catwalk(X0, zs < 0 ? -Z : Z - cw, X1, zs < 0 ? -Z + cw : Z);
  { const a = s < 0 ? X0 : X1 - cw, b = s < 0 ? X0 + cw : X1; catwalk(a, -Z + cw, b, Z - cw); rail(s < 0 ? b : a, -Z + cw, s < 0 ? b : a, Z - cw, 5); }
  { const a = s < 0 ? cx + ENG.ringOut - 0.3 : inner, b = s < 0 ? inner : cx - ENG.ringOut + 0.3; catwalk(a, -2, b, 2); rail(a, -2, b, -2, 5); rail(a, 2, b, 2, 5); }
  { const gx = s < 0 ? -44 : 42; box("tread", gx, 4.6, -13, gx + 2, 5, -10.4); rail(s < 0 ? gx : gx + 2, -13, s < 0 ? gx : gx + 2, -10.4, 5); rail(gx, -10.4, gx + 2, -10.4, 5); }
  // anillo de rejilla alrededor del centro, con baranda adentro y afuera (afuera, menos donde llega el puente)
  {
    rec("ringWalk", cx, s);
    const r0 = ENG.ringIn, r1 = ENG.ringOut, w = 0.25;
    for (let x = -r1; x < r1 - 1e-6; x += w) {
      const xm = x + w / 2, xi = Math.abs(xm) < w ? 0 : Math.abs(xm) - w / 2, zo = Math.sqrt(Math.max(0, r1 * r1 - xi * xi)), zi = Math.abs(xm) < r0 ? Math.sqrt(r0 * r0 - xm * xm) : -1;
      if (zo <= 0) continue;
      if (zi <= 0) col(cx + x, 4.65, -zo, cx + x + w, 5, zo); else { col(cx + x, 4.65, -zo, cx + x + w, 5, -zi); col(cx + x, 4.65, zi, cx + x + w, 5, zo); }
    }
    for (const r of [r0, r1]) {
      const n = 24;
      for (let i = 0; i < n; i++) {
        const a0 = i / n * TAU, a1 = (i + 1) / n * TAU;
        if (r === r1 && -s * Math.cos((a0 + a1) / 2) > 0.955) continue;
        segCol(cx + Math.cos(a0) * r, Math.sin(a0) * r, cx + Math.cos(a1) * r, Math.sin(a1) * r, 5, 6.1, 0.12, true);
      }
    }
    for (let i = 0; i < 6; i++) { const a = i / 6 * TAU + 0.3, px = cx + Math.cos(a) * (r1 - 0.4), pz = Math.sin(a) * (r1 - 0.4); col(px - 0.12, 0.8, pz - 0.12, px + 0.12, 4.6, pz + 0.12); }
  }
  for (const zs of [-1, 1]) { const ez = zs * (Z - cw); const gap = s < 0 ? [-44, -42] : [42, 44]; rail(X0 + (s > 0 ? 0 : cw), ez, lo(gap[0], gap[1]), ez, 5); rail(hi(gap[0], gap[1]), ez, X1 - (s < 0 ? 0 : cw), ez, 5); }
  for (let x = X0 + 4; x < X1; x += 6) for (const zs of [-1, 1]) box("frame", x - 0.12, 0, zs * (Z - cw) - 0.12, x + 0.12, 4.6, zs * (Z - cw) + 0.12);
  { const [a, b, c, d] = tsW; rail(a, b - 0.05, c, b - 0.05, 0); rail(a, d + 0.05, c, d + 0.05, 0); const e = s < 0 ? a - 0.05 : c + 0.05; rail(e, b, e, d, 0); }
  // luces del techo
  for (let x = X0 + 4.5; x < X1; x += 7) for (const z of [-8, 8]) ceilLight(x, h - 1.0, z, 2.4, 1.0);
  if (s < 0) { lamp(cx, 3, 0, 14, 0x55d8ff, 2.2); lamp(cx, 10, 0, 14, 0x55d8ff, 1.6); lamp(-36, 9, -9, 14, 0xdfeeff, 0.8); lamp(-52, 9, 9, 14, 0xdfeeff, 0.8); }
  else { lamp(cx, 3, 0, 14, 0xff6fe0, 1.6); lamp(cx, 10, 0, 14, 0xc89bff, 1.2); lamp(36, 9, -9, 14, 0xf1e6ff, 0.8); lamp(52, 9, 9, 14, 0xf1e6ff, 0.8); }
  sign(s < 0 ? "REACTOR DE FUSIÓN" : "INVERNADERO", s < 0 ? "Peligro · radiación controlada" : "Hidroponía · soporte vital", (X0 + X1) / 2, 10.8, -Z + 0.05, 0, 6);
}

// ====================== CAMAROTES (oeste) Y COMEDOR (este) ======================
for (const s of [-1, 1]) {
  const X0 = s < 0 ? -QTR.x0 : QTR.x1, X1 = s < 0 ? -QTR.x1 : QTR.x0, z0 = QTR.z0, z1 = QTR.z1, h = QTR.h, [hz0, hz1] = QTR.hall;
  slab(s < 0 ? "rubber" : "tile", X0, z0, X1, z1, -0.3, 0);
  const lx = s < 0 ? LINK : [-LINK[1], -LINK[0]];
  wallX("wall", X0 - T6, X1 + T6, z1, z1 + T6, -0.3, h, [[lx[0], lx[1], 0, 3.5]]);
  door("x", z1 + T6 / 2, lx[0], lx[1], 0, 3.5);
  const inner = s < 0 ? X1 : X0, outer = s < 0 ? X0 : X1;
  wallZ("wall", z0 - T6, z1 + T6, s < 0 ? inner : inner - T6, s < 0 ? inner + T6 : inner, -0.3, h, [[-36, -32, 0, 3.5]]);
  door("z", inner + (s < 0 ? T6 / 2 : -T6 / 2), -36, -32, 0, 3.5);
  wallZ("wall", z0 - T6, z1 + T6, s < 0 ? outer - T6 : outer, s < 0 ? outer : outer + T6, -0.3, h);
  roof(X0 - T6, z0 - T6, X1 + T6, z1 + T6, h);
  if (s < 0) {
    // ojos de buey en los camarotes del norte
    const cw = (X1 - X0) / 6;
    wallX("wall", X0 - T6, X1 + T6, z0 - T6, z0, -0.3, h, Array.from({ length: 6 }, (_, i) => [X0 + cw * (i + 0.5) - 0.4, X0 + cw * (i + 0.5) + 0.4, 1.65, 2.45]));
    for (let i = 0; i < 6; i++) porthole(z0 - T6 / 2, X0 + cw * (i + 0.5), 2.05, 0.5, T6, 1);
    // tabiques de los camarotes: norte (z0..hz0) y sur (hz1..z1); el del medio al sur es el paso al reactor
    for (const [a, b, front] of [[z0, hz0, hz0], [hz1, z1, hz1]]) {
      for (let i = 1; i < 6; i++) { const x = X0 + cw * i; box("wallG", x - 0.12, 0, a, x + 0.12, h, b); }
      for (let i = 0; i < 6; i++) {
        const xa = X0 + cw * i, xb = xa + cw, xm = (xa + xb) / 2;
        if (front === hz1 && xm > lx[0] && xm < lx[1]) continue;
        wallX("wallG", xa, xb, front - 0.12, front + 0.12, 0, h, [[xm - 0.9, xm + 0.9, 0, 2.6]]);
        box("frame", xm - 1.0, 2.6, front - 0.18, xm + 1.0, 2.75, front + 0.18);
        box("ledB", xm - 0.3, 2.78, front - 0.19, xm + 0.3, 2.84, front + 0.19);
      }
    }
    for (let x = X0 + 3; x < X1; x += 5.2) ceilLight(x, h, (hz0 + hz1) / 2, 1.8, 0.9);
    lamp(-48, 3.4, -34, 13, 0xfff0dc, 0.8); lamp(-32, 3.4, -34, 13, 0xfff0dc, 0.8);
    sign("CAMAROTES", "Tripulación · silencio", -22, 2.2, -35.95, 0, 1.6);
  } else {
    // comedor: ventanal largo al norte
    wallX("wall", X0 - T6, X1 + T6, z0 - T6, z0, -0.3, h, [[28, 52, 1.0, 3.6]]);
    windowX(z0 - T6 / 2, 28, 52, 1.0, 3.6, 8, 1);
    for (let x = X0 + 4; x < X1; x += 6) for (const z of [-41, -34, -27]) ceilLight(x, h, z, 2.0, 1.0);
    lamp(32, 3.4, -38, 12, 0xfff3e0, 0.9); lamp(48, 3.4, -38, 12, 0xfff3e0, 0.9); lamp(32, 3.4, -27, 12, 0xfff3e0, 0.8); lamp(48, 3.4, -27, 12, 0xfff3e0, 0.8);
    sign("COMEDOR", "Turnos de 06:00 a 22:00", 22, 2.2, -35.95, 0, 1.6);
  }
}

// ====================== PASOS CORTOS (puente ↔ camarotes/comedor, módulos ↔ reactor/invernadero) ======================
for (const s of [-1, 1]) {
  const xa = s < 0 ? -24 : 20, xb = s < 0 ? -20 : 24;
  slab("rubber", xa, -36, xb, -32, -0.3, 0); wallX("wallG", xa, xb, -36 - 0.4, -36, -0.3, 3.6); wallX("wallG", xa, xb, -32, -32 + 0.4, -0.3, 3.6); roof(xa, -36.4, xb, -31.6, 3.6);
  corridorX(xa, xb, -34, 2, 0, 3.6, 2);
  const lx = s < 0 ? LINK : [-LINK[1], -LINK[0]];
  for (const [za, zb] of [[-22, -16], [16, 22]]) {
    slab("rubber", lx[0], za, lx[1], zb, -0.3, 0); wallZ("wallG", za, zb, lx[0] - 0.4, lx[0], -0.3, 3.6); wallZ("wallG", za, zb, lx[1], lx[1] + 0.4, -0.3, 3.6); roof(lx[0] - 0.4, za, lx[1] + 0.4, zb, 3.6);
    corridorZ(za, zb, (lx[0] + lx[1]) / 2, 2, 0, 3.6, 2);
  }
  // paso del hangar al almacén / esclusa
  const pa = s < 0 ? -32 : 30, pb = s < 0 ? -30 : 32;
  slab("rubber", pa, 42, pb, 46, -0.3, 0); wallX("wallG", pa, pb, 41.6, 42, -0.3, 4); wallX("wallG", pa, pb, 46, 46.4, -0.3, 4); roof(pa, 41.6, pb, 46.4, 4);
}

// ====================== ALMACÉN (oeste) Y ESCLUSA (este) ======================
for (const s of [-1, 1]) {
  const X0 = s < 0 ? -WHS.x0 : WHS.x1, X1 = s < 0 ? -WHS.x1 : WHS.x0, z0 = WHS.z0, z1 = WHS.z1, h = WHS.h;
  slab(s < 0 ? "hfloor" : "tread", X0, z0, X1, z1, -0.3, 0);
  const lx = s < 0 ? LINK : [-LINK[1], -LINK[0]];
  wallX("wall", X0 - T6, X1 + T6, z0 - T6, z0, -0.3, h, [[lx[0], lx[1], 0, 3.5]]);
  door("x", z0 - T6 / 2, lx[0], lx[1], 0, 3.5);
  wallX("wall", X0 - T6, X1 + T6, z1, z1 + T6, -0.3, h);
  const inner = s < 0 ? X1 : X0, outer = s < 0 ? X0 : X1;
  wallZ("wall", z0, z1, s < 0 ? inner : inner - T6, s < 0 ? inner + T6 : inner, -0.3, h, [[42, 46, 0, 4]]);
  door("z", inner + (s < 0 ? T6 / 2 : -T6 / 2), 42, 46, 0, 4);
  if (s < 0) wallZ("wall", z0, z1, outer - T6, outer, -0.3, h);
  else {
    // esclusa: cámara con puerta interior y escotilla redonda al espacio (el vidrio de la escotilla choca)
    wallZ("wall", z0, z1, outer, outer + T6, -0.3, h, [[33.3, 36.7, 1.3, 4.7]]);
    col(outer, 1.3, 33.3, outer + T6, 4.7, 36.7);
    wallZ("wallG", 26, 41, 50 - 0.25, 50 + 0.25, 0, h, [[33.5, 36.5, 0, 3.4], [37.4, 40.2, 1.4, 3.2]]);
    door("z", 50, 33.5, 36.5, 0, 3.4); windowZ(50, 37.4, 40.2, 1.4, 3.2, 1, 1, 0.5);
    wallX("wallG", 50, 58, 26 - 0.25, 26 + 0.25, 0, h); wallX("wallG", 50, 58, 41 - 0.25, 41 + 0.25, 0, h);
    roof(50, 26, 58, 41, 5.2, 5.6);
    torus("frame", 2.1, 0.35, 12, 40, outer - 0.05, 3.0, 35, "y");
    rec("pane", "cz", outer + T6 / 2, 35, 3.0, 1.85);
    box("stripe", 50.2, 0, 26.2, 57.8, 0.02, 40.8);
    lamp(54, 4.5, 35, 9, 0xffa060, 0.8);
  }
  roof(X0 - T6, z0 - T6, X1 + T6, z1 + T6, h);
  for (let x = X0 + 4.5; x < X1; x += 6) box("frame", x - 0.25, h - 0.7, z0, x + 0.25, h, z1);
  for (let x = X0 + 4.5; x < X1; x += 6) for (const z of [28, 38, 46]) ceilLight(x, h - 0.7, z, 2.0, 1.0);
  lamp(s * 40, 7, 30, 16, 0xe6f0ff, 0.9); lamp(s * (s < 0 ? 51 : 44), 7, 42, 16, 0xe6f0ff, 0.8);
  sign(s < 0 ? "ALMACÉN" : "ESCLUSA", s < 0 ? "Carga · máximo 2 t por estante" : "Trajes · salida al exterior", (X0 + X1) / 2, 6.4, z0 + 0.05, 0, 4.2);
}

// ====================== TÚNELES DE MANTENIMIENTO (−4,5 m) ======================
{
  const y0 = TUN.y, y1 = TUN.top, P = TUN.pump;
  const yc = -0.3; // las paredes suben hasta el piso de arriba
  const tunX = (x0: number, x1: number) => { slab("tread", x0, -2, x1, 2, y0 - 0.3, y0); wallX("worn", x0, x1, -2.4, -2, y0, yc); wallX("worn", x0, x1, 2, 2.4, y0, yc); corridorX(x0, x1, 0, 2, y0, y1 - y0, 2.5); };
  const tunZ = (z0: number, z1: number) => { slab("tread", -2, z0, 2, z1, y0 - 0.3, y0); wallZ("worn", z0, z1, -2.4, -2, y0, yc); wallZ("worn", z0, z1, 2, 2.4, y0, yc); corridorZ(z0, z1, 0, 2, y0, y1 - y0, 2.5); };
  tunX(-30, -P); tunX(P, 30); tunZ(-16, -P); tunZ(P, 16);
  for (const s of [-1, 1]) wallX("worn", -2.4, 2.4, s < 0 ? -16.4 : 16, s < 0 ? -16 : 16.4, y0, yc, [[-1.1, 1.1, y0, yc]]);
  // sala de bombas bajo el núcleo
  slab("tread", -P, -P, P, P, y0 - 0.3, y0);
  for (const [ax, c] of [["x", -P], ["x", P], ["z", -P], ["z", P]] as ["x" | "z", number][]) {
    if (ax === "x") wallX("worn", -P, P, c < 0 ? c - 0.4 : c, c < 0 ? c : c + 0.4, y0, yc, [[-2, 2, y0, y0 + 3.3]]);
    else wallZ("worn", -P, P, c < 0 ? c - 0.4 : c, c < 0 ? c : c + 0.4, y0, yc, [[-2, 2, y0, y0 + 3.3]]);
  }
  for (const [x, z] of [[-5, -5], [5, -5], [-5, 5], [5, 5]]) { cyl("steel", 1.0, 1.0, 2.6, x, y0, z, 24, false, true); cyl("orange", 1.05, 1.05, 0.25, x, y0 + 1.9, z, 24); cyl("dark", 0.45, 0.45, 0.7, x, y0 + 2.6, z, 16); rod("steel", [x, y0 + 3.3, z], [x * 0.2, y0 + 3.3, z * 0.2], 0.18, 10); }
  cyl("dark", 1.4, 1.4, 0.03, 0, y0, 0, 32);
  // fosos de las escaleras norte y sur (desde los pasillos radiales)
  for (const st of STAIRS_C) { const [a, b, c, d] = st; wallZ("worn", b, d, a - 0.3, a, y0, 0); wallZ("worn", b, d, c, c + 0.3, y0, 0); }
  // salas del fondo bajo el reactor y el invernadero (llega la escalera)
  for (const s of [-1, 1]) {
    const xa = s < 0 ? -44 : 30, xb = s < 0 ? -30 : 44;
    slab("tread", xa, -4, xb, 12, y0 - 0.3, y0);
    wallZ("worn", -4, 12, s < 0 ? xa - 0.4 : xb, s < 0 ? xa : xb + 0.4, y0, yc);
    wallX("worn", xa, xb, -4.4, -4, y0, yc); wallX("worn", xa, xb, 12, 12.4, y0, yc);
    wallZ("worn", -4, 12, s < 0 ? xb : xa - 0.4, s < 0 ? xb + 0.4 : xa, y0, yc, [[-2, 2, y0, y1]]);
    for (const z of [-3.3, 11.3]) for (let x = xa + 1; x < xb - 1; x += 3.2) cyl(z > 5 ? "orange" : "steel", 0.4, 0.4, 2.2, x, y0, z, 14, false, true);
    lamp(s * 37, y0 + 2.8, 4, 10, 0xffa060, 1.0);
  }
  for (const x of [-20, 20]) lamp(x, y0 + 2.8, 0, 11, 0xffa060, 0.9);
  lamp(0, y0 + 3, 0, 10, 0x7fc8ff, 0.9); lamp(0, y0 + 2.8, -12, 7, 0xffa060, 0.7); lamp(0, y0 + 2.8, 12, 7, 0xffa060, 0.7);
  sign("SALA DE BOMBAS", "Agua y refrigeración", -5, y0 + 2.5, -P + 0.05, 0, 2.6);
}

// escaleras (todas, con su espejo)
for (const st of STAIRS) stairs(st);

// ====================== LANZADERA (se entra por la rampa de atrás) ======================
// el casco, las alas y los motores los dibuja el cliente; aquí van el piso, la rampa, la carga y lo que choca
{
  rec("shuttle");
  // por dentro: piso a 1,6 m; por fuera: costados, techo, nariz cerrada, alas, motores, deriva y tren
  col(-3.0, 0.9, 38, 3.0, 1.6, 51.9);                              // panza y piso
  for (const s of [-1, 1]) col(s * 2.5, 0.9, 38, s * 3.1, 5.3, 52);  // costados
  col(-3.0, 5.0, 38, 3.0, 5.4, 52);                                // techo
  col(-2.95, 0.95, 51.9, 2.95, 5.1, 53.2); col(-2.55, 1.05, 53.2, 2.55, 4.7, 55.5); col(-1.9, 1.25, 55.5, 1.9, 4.0, 57.4); col(-1.2, 1.6, 57.4, 1.2, 3.3, 58.8); // cabina
  // rampa: escalones de 20 cm
  for (let i = 0; i < 8; i++) col(-2.2, 0, 34 + i * 0.5, 2.2, (i + 1) * 0.2, 34.5 + i * 0.5);
  for (const s of [-1, 1]) {
    for (let x = 2.6; x < 9.6 - 1e-6; x += 1) { const xa = x, xb = Math.min(9.6, x + 1), za = 39 + (xa - 2.6) / 7 * 1.6, zb = 52 - (xa - 2.6) / 7 * 8.8; col(s * xa, 1.55, za, s * xb, 1.85, zb); } // ala
    col(s * 4.5 - 1.12, 1.48, 37.5, s * 4.5 + 1.12, 3.72, 45.1);    // motor
    col(s * 2.3 - 0.35, 0, 44, s * 2.3 + 0.35, 1.0, 45);             // tren
  }
  col(-0.17, 4.9, 37.6, 0.17, 8.7, 43.6);                          // deriva
  col(-0.3, 0, 54.8, 0.3, 1.3, 55.6);                              // tren de nariz
  // carga adentro
  crate(1.1, 1.6, 50.8, 0.05, 1.2, 0.9, 0.9, "podO"); crate(-1.2, 1.6, 50.9, -0.08, 1.0, 0.7, 0.8, "podB"); prop("plastic_crate_01", 1.1, 2.5, 50.8, 0.3);
  lamp(0, 4.2, 45, 7.5, 0xdfeeff, 0.9);
}

// ====================== HANGAR: contenedores, grúa, carros ======================
M2((s) => {
  const X = (x: number) => s * x, R = (r: number) => s * r;
  pod(X(-19), 35, 0, 0, s < 0 ? "podO" : "podB"); pod(X(-19.2), 35.15, R(0.06), 2.6, "podW");
  pod(X(-20.5), 55, PI / 2, 0, "podW"); pod(X(-20.5), 55.1, PI / 2 + R(0.05), 2.6, s < 0 ? "podB" : "podO");
  pod(X(-21), 63.5, 0, 0, s < 0 ? "podB" : "podO");
  crate(X(-15.6), 0, 50.5, R(0.3), 1.4, 1.1, 1.2, "podO"); crate(X(-15.4), 1.1, 50.6, R(0.5), 1.0, 0.8, 0.9, "podW"); crate(X(-14.4), 0, 52.2, R(-0.2), 1.2, 0.9, 1.0, "podB");
  prop("propane_tank", X(-28.8), 0, 37.5); prop("propane_tank", X(-28.3), 0, 38.1, 1); prop("propane_tank", X(-28.95), 0, 38.7, 2);
  prop("metal_tool_chest", X(-29.4), 0, 52, faceY(s < 0 ? 1 : -1, 0));
  for (let k = 0; k < 4; k++) prop("steel_frame_shelves_02", X(-29.5), 0, 60.4 + k * 0.62, faceY(s < 0 ? 1 : -1, 0));
  prop("korean_fire_extinguisher_01", X(-10.5), 0, 28.4); prop("korean_fire_extinguisher_01", X(-29.6), 0, 47.2, faceY(s < 0 ? 1 : -1, 0));
  prop("power_box_01", X(-29.75), 1.5, 40.2, faceY(s < 0 ? 1 : -1, 0));
});
prop("tool_cart", -6.2, 0, 32.8, 0.4); prop("industrial_storage_cart", 7.2, 0, 31.4, -0.3); prop("portable_welding_cart", -11.2, 0, 46.5, 1.2); prop("metal_tool_chest", 10.6, 0, 40.5, -1.4);
// grúa puente bajo el techo, con un contenedor colgado
{
  for (const x of [-13, 13]) box("frame", x - 0.3, 17.2, 29, x + 0.3, 17.8, 65);
  box("yellow", -13.3, 16.6, 51.4, 13.3, 17.3, 52.6); box("dark", 3.2, 15.9, 51.2, 5.2, 16.6, 52.8);
  for (const dz of [-0.4, 0.4]) rod("steel", [4.2, 15.9, 52 + dz], [4.2, 11.6, 52 + dz], 0.035, 6);
  box("yellow", 3.6, 11.0, 51.5, 4.8, 11.6, 52.5);
  for (const [dx, dz] of [[-2.6, -1], [2.6, -1], [-2.6, 1], [2.6, 1]]) rod("steel", [4.2, 11.0, 52], [4.2 + dx, 9.65, 52 + dz], 0.025, 6);
  pod(4.2, 52, 0, 7.05, "podO");
  box("ledO", 4.0, 15.85, 51.9, 4.4, 15.9, 52.1);
}
// torre de control: pupitres y pantallas mirando al hangar
for (const x of [-4.2, 0, 4.2]) consoleAt(x, HGR.booth[3] - 0.9, PI, 1.8, [3, 0, 5][(x / 4.2 + 1) | 0], 5, false);
for (const x of [-4.2, 0, 4.2]) prop("metal_stool_02", x, 5, HGR.booth[3] - 2.1);

// ====================== NÚCLEO: helechos, quioscos y pantallas ======================
for (let i = 0; i < 9; i++) { const a = i / 9 * TAU + 0.2; prop("fern_02", Math.cos(a) * 3.5, 0.55, Math.sin(a) * 3.5, a * 2.3, 0.78, 1.9); }
for (const [x, z] of [[-7.4, -7.4], [7.4, -7.4], [-7.4, 7.4], [7.4, 7.4]]) {
  const ry = faceY(-x, -z);
  lb("frame", x, z, ry, -0.5, 0, -0.25, 0.5, 0.25, 0.25, true); lb("dark", x, z, ry, -0.4, 0.25, -0.12, 0.4, 2.1, 0.12, true); lb("ledB", x, z, ry, -0.42, 2.1, -0.14, 0.42, 2.14, 0.14);
  screen(x, z, ry, 0, 1.45, 0.125, 0.66, 1.0, 4); screen(x, z, ry + PI, 0, 1.45, 0.125, 0.66, 1.0, 0);
}
for (const [x, z, ry] of [[-11.15, -11.15, faceY(1, 1)], [11.15, 11.15, faceY(-1, -1)]]) { lb("dark", x, z, ry, -1.6, 1.4, -0.45, 1.6, 3.3, -0.35); screen(x, z, ry, 0, 2.35, -0.34, 3.0, 1.7, 0); }
for (const [x, z, ry] of [[11.15, -11.15, faceY(-1, 1)], [-11.15, 11.15, faceY(1, -1)]]) { lb("dark", x, z, ry, -1.6, 1.4, -0.45, 1.6, 3.3, -0.35); screen(x, z, ry, 0, 2.35, -0.34, 3.0, 1.7, 2); }
M2((s) => { prop("korean_fire_extinguisher_01", s * 4.1, 0, -13.7); prop("korean_fire_extinguisher_01", s * 4.1, 5, 13.7, PI); });

// ====================== PUENTE DE MANDO: consolas, sillón y mesa de navegación ======================
{
  for (const x of [-13.5, -8.5, 8.5, 13.5]) { consoleAt(x, -43.6, 0, 2.0, (x + 14) % 8 | 0); prop("metal_stool_02", x - 0.45, 0, -42.6); prop("metal_stool_02", x + 0.45, 0, -42.6); }
  M2((s) => { consoleAt(s * 19.0, -42.5, s < 0 ? PI / 2 : -PI / 2, 1.8, s < 0 ? 5 : 7); consoleAt(s * 19.0, -40.3, s < 0 ? PI / 2 : -PI / 2, 1.8, s < 0 ? 1 : 6); prop("metal_stool_02", s * 18.0, 0, -41.4); });
  const Y = BRG.plat[4];
  lb("dark", 0, -34.0, 0, -0.35, Y, -0.35, 0.35, Y + 0.45, 0.35); lb("cloth", 0, -34.0, 0, -0.45, Y + 0.45, -0.45, 0.45, Y + 0.62, 0.42); lb("cloth", 0, -34.0, 0, -0.45, Y + 0.62, 0.3, 0.45, Y + 1.55, 0.45);
  col(-0.62, Y, -34.45, 0.62, Y + 1.55, -33.55);
  M2((s) => { lb("frame", s * 0.62, -34.0, 0, -0.1, Y + 0.6, -0.4, 0.1, Y + 0.75, 0.35); consoleAt(s * 3.6, -37.4, s * 0.35, 1.6, s < 0 ? 4 : 3, Y); });
  lb("dark", 0, -38.9, 0, -1.6, Y, -0.8, 1.6, Y + 0.9, 0.8, true); lb("frame", 0, -38.9, 0, -1.7, Y + 0.9, -0.9, 1.7, Y + 0.96, 0.9, true);
  rec("navScreen", 0, Y + 0.965, -38.9);
  for (const x of [-10, 10]) consoleAt(x, -27.6, 0, 2.0, x < 0 ? 6 : 2, 5);
  M2((s) => prop("korean_fire_extinguisher_01", s * 19.6, 0, -27));
}

// ====================== REACTOR (oeste) ======================
{
  const cx = -ENG.cx;
  cyl("dark", 3.4, 3.6, 0.9, cx, 0, 0, 40, false, true); cyl("steel", 2.6, 3.0, 0.5, cx, 0.9, 0, 40, false, true); cyl("frame", 2.4, 2.4, 0.6, cx, 1.4, 0, 40);
  cylCol(cx, 0, 2.4, 1.4, 14);  // tubo de vidrio con el plasma: macizo
  cyl("frame", 2.4, 2.4, 0.8, cx, 11.4, 0, 40); cyl("dark", 3.0, 2.5, 1.0, cx, 12.2, 0, 40); cyl("steel", 3.1, 3.1, 0.8, cx, 13.2, 0, 40);
  for (let y = 2.8; y < 11.2; y += 1.4) torus("frame", 2.08, 0.12, 8, 40, cx, y, 0, "x");
  for (let i = 0; i < 6; i++) { const a = i / 6 * TAU; rod("steel", [cx + Math.cos(a) * 2.15, 2.0, Math.sin(a) * 2.15], [cx + Math.cos(a) * 2.15, 11.4, Math.sin(a) * 2.15], 0.07, 8); }
  for (const [dx, dz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) { rod("orange", [cx + dx * 2.0, 12.7, dz * 2.0], [cx + dx * 5.5, 13.95, dz * 5.5], 0.32, 12); rod("blue", [cx + dx * 2.2, 0.45, dz * 2.2], [cx + dx * 3.3, 0.45, dz * 3.3], 0.22, 10); box("dark", cx + dx * 3.3 - 0.4, 0, dz * 3.3 - 0.4, cx + dx * 3.3 + 0.4, 0.7, dz * 3.3 + 0.4); }
  ring("stripe", 3.75, 4.05, 48, cx, 0.012, 0);
  rec("reactorCore", cx);
  // tanques de refrigerante bajo la pasarela de afuera, consolas y tableros
  for (const z of [-10.2, -6.6, 6.6, 10.2]) { cyl("steel", 1.1, 1.1, 3.6, -56.4, 0, z, 28, false, true); cyl("orange", 1.13, 1.13, 0.3, -56.4, 2.6, z, 28); sphere("steel", 1.1, -56.4, 3.6, z, 24, 10, 0, TAU, 0, PI / 2); cylCol(-56.4, z, 1.1, 3.6, 4.7); rod("blue", [-56.4, 0.45, z], [-52.4, 0.45, z], 0.18, 8); }
  for (const a of [0.55, -0.55, PI]) { const r = 5.3, x = cx + Math.cos(a) * r, z = Math.sin(a) * r; consoleAt(x, z, faceY(Math.cos(a), Math.sin(a)), 1.6, a === PI ? 1 : 5); }
  for (const x of [-52, -36]) prop("power_box_01", x, 1.6, -15.75);
  prop("power_box_01", -36, 1.6, 15.75, PI);
  prop("korean_fire_extinguisher_01", -30.8, 0, -4.4); prop("korean_fire_extinguisher_01", -30.8, 0, 4.4, PI);
  prop("metal_tool_chest", -53.5, 0, -14.9); prop("tool_cart", -51, 0, 14.2, PI); prop("portable_welding_cart", -33.2, 0, 13.6, PI / 2);
  for (const z of [-15.2, 15.2]) for (let k = 0; k < 3; k++) rod(["blue", "orange", "steel"][k], [-57.8, 8.2 + k * 0.35, z * 0.99], [-30.8, 8.2 + k * 0.35, z * 0.99], 0.1, 8);
}

// ====================== INVERNADERO (este) ======================
{
  const cx = ENG.cx;
  cyl("frame", 0.9, 0.9, 13.6, cx, 0, 0, 24);
  cylCol(cx, 0, 3.6, 0, 12.7);   // torre de bandejas: maciza
  for (let i = 0; i < 4; i++) { const a = i / 4 * TAU + PI / 4; box("frame", cx + Math.cos(a) * 3.65 - 0.1, 0, Math.sin(a) * 3.65 - 0.1, cx + Math.cos(a) * 3.65 + 0.1, 13.6, Math.sin(a) * 3.65 + 0.1); }
  const lv = [0.9, 2.5, 4.1, 6.3, 7.9, 9.5, 11.1, 12.7];
  for (let k = 0; k < lv.length; k++) {
    const y = lv[k];
    cyl("wallG", 3.6, 3.6, 0.32, cx, y - 0.32, 0, 40, true); cyl("wallG", 1.0, 1.0, 0.32, cx, y - 0.32, 0, 24, true);
    ring("soil", 1.0, 3.6, 40, cx, y - 0.05, 0); ring("dark", 1.0, 3.6, 40, cx, y - 0.32, 0, false);
    if (k < lv.length - 1) torus("grow", 2.4, 0.05, 6, 40, cx, y - 0.4, 0, "x");
    for (let i = 0; i < 7; i++) { const a = i / 7 * TAU + k * 0.5; prop("fern_02", cx + Math.cos(a) * 2.3, y - 0.06, Math.sin(a) * 2.3, a + k, 0.62, 1.9); }
  }
  // jardineras en el suelo con luces de cultivo encima
  const bed = (x0: number, z0: number, x1: number, z1: number, lightY: number) => {
    box("wallG", x0, 0, z0, x1, 0.75, z1); box("soil", x0 + 0.08, 0.6, z0 + 0.08, x1 - 0.08, 0.72, z1 - 0.08, false);
    const L = Math.max(x1 - x0, z1 - z0), alongX = x1 - x0 > z1 - z0, n = Math.floor(L / 1.35);
    for (let i = 0; i < n; i++) { const t = (i + 0.5) / n, x = alongX ? x0 + (x1 - x0) * t : (x0 + x1) / 2, z = alongX ? (z0 + z1) / 2 : z0 + (z1 - z0) * t; prop("fern_02", x, 0.7, z, i * 1.9, 0.72, 2.1); }
    if (lightY) {
      box("grow", alongX ? x0 : (x0 + x1) / 2 - 0.08, lightY, alongX ? (z0 + z1) / 2 - 0.08 : z0, alongX ? x1 : (x0 + x1) / 2 + 0.08, lightY + 0.05, alongX ? (z0 + z1) / 2 + 0.08 : z1);
      box("frame", alongX ? x0 : (x0 + x1) / 2 - 0.12, lightY + 0.05, alongX ? (z0 + z1) / 2 - 0.12 : z0, alongX ? x1 : (x0 + x1) / 2 + 0.12, lightY + 0.12, alongX ? (z0 + z1) / 2 + 0.12 : z1, false);
    }
  };
  bed(56.4, -12.4, 57.8, -0.8, 4.3); bed(56.4, 0.8, 57.8, 12.4, 4.3);
  bed(51.8, -8.4, 55.0, -7.0, 3.2); bed(51.8, 6.8, 55.0, 8.2, 3.2);
  bed(31.2, -7.2, 36.6, -5.8, 3.2); bed(31.2, 5.6, 36.6, 7.0, 3.2);
  for (const z of [-13.6, 13.6]) { cyl("blue", 1.0, 1.0, 3.4, 52.6, 0, z, 28, false, true); sphere("blue", 1.0, 52.6, 3.4, z, 24, 10, 0, TAU, 0, PI / 2); cylCol(52.6, z, 1.0, 3.4, 4.4); rod("steel", [52.6, 2.8, z], [57.6, 2.8, z], 0.08, 8); }
  for (const a of [0.55, -0.55]) { const r = 5.4, x = cx - Math.cos(a) * r, z = Math.sin(a) * r; consoleAt(x, z, faceY(-Math.cos(a), Math.sin(a)), 1.4, 6); }
  prop("korean_fire_extinguisher_01", 30.8, 0, -4.4); prop("korean_fire_extinguisher_01", 30.8, 0, 4.4, PI);
  prop("industrial_storage_cart", 50.5, 0, -14.3, 0.1); prop("plastic_crate_01", 37.2, 0, 14.6, 0.3); prop("plastic_crate_01", 37.7, 0, 14.4, 1.2); prop("plastic_crate_01", 37.4, 0.26, 14.55, 0.8);
}

// ====================== CAMAROTES (oeste): literas, armarios y escritorios ======================
{
  const X0 = -QTR.x0, cw = (QTR.x0 - QTR.x1) / 6, [hz0, hz1] = QTR.hall;
  for (const [back, front, d] of [[QTR.z0, hz0, 1], [QTR.z1, hz1, -1]]) {
    for (let i = 0; i < 6; i++) {
      const xa = X0 + cw * i, xb = xa + cw, xm = (xa + xb) / 2;
      if (front === hz1 && xm > LINK[0] && xm < LINK[1]) continue;
      const zb = back + d * 0.12;
      // litera contra el fondo
      for (const y of [0, 1.45]) { box("frame", xa + 0.25, y + 0.3, zb + (d > 0 ? 0 : -0.95), xa + 2.35, y + 0.45, zb + (d > 0 ? 0.95 : 0), false); box("clothW", xa + 0.28, y + 0.45, zb + (d > 0 ? 0.03 : -0.92), xa + 2.32, y + 0.62, zb + (d > 0 ? 0.92 : -0.03), false); box("cloth", xa + 0.95, y + 0.62, zb + (d > 0 ? 0.02 : -0.93), xa + 2.33, y + 0.67, zb + (d > 0 ? 0.93 : -0.02), false); box("clothW", xa + 0.32, y + 0.62, zb + d * 0.15, xa + 0.7, y + 0.74, zb + d * 0.8, false); }
      for (const x of [xa + 0.25, xa + 2.3]) box("frame", x, 0, zb + (d > 0 ? 0.9 : -0.95), x + 0.05, 2.2, zb + (d > 0 ? 0.95 : -0.9), false);
      col(xa + 0.25, 0, zb + (d > 0 ? 0 : -0.95), xa + 2.35, 2.2, zb + (d > 0 ? 0.95 : 0));
      // armario y escritorio
      box("wallG", xb - 1.0, 0, zb + (d > 0 ? 0 : -0.6), xb - 0.25, 2.1, zb + (d > 0 ? 0.6 : 0)); box("dark", xb - 0.64, 0.1, zb + (d > 0 ? 0.6 : -0.61), xb - 0.61, 2.0, zb + (d > 0 ? 0.61 : -0.6), false);
      box("frame", xb - 0.75, 0.74, (back + front) / 2 - 0.7, xb - 0.15, 0.78, (back + front) / 2 + 0.7, false); box("dark", xb - 0.2, 0, (back + front) / 2 - 0.65, xb - 0.15, 0.74, (back + front) / 2 + 0.65, false);
      col(xb - 0.75, 0, (back + front) / 2 - 0.7, xb - 0.15, 0.78, (back + front) / 2 + 0.7);
      screen(xb - 0.16, (back + front) / 2, -PI / 2, 0, 1.25, 0, 0.9, 0.55, (i * 3 + (d > 0 ? 0 : 1)) % 8);
      prop("metal_stool_02", xb - 1.2, 0, (back + front) / 2 + 0.2 * d);
      if (i % 2 === 0) prop("plastic_crate_01", xa + 2.8, 0, zb + d * 0.3, 0.4);
    }
  }
  prop("korean_fire_extinguisher_01", -24.6, 0, -36.6); prop("korean_fire_extinguisher_01", -55.4, 0, -31.6);
  prop("medical_box", -24.35, 1.5, -31.5, -PI / 2);
}

// ====================== COMEDOR (este) ======================
{
  const table = (x0: number, x1: number, z: number) => {
    box("tile", x0, 0.74, z - 0.5, x1, 0.79, z + 0.5, false); box("frame", x0, 0.69, z - 0.45, x1, 0.74, z + 0.45, false);
    for (let x = x0 + 0.4; x < x1; x += (x1 - x0 - 0.8) / 2) box("steel", x - 0.05, 0, z - 0.05, x + 0.05, 0.69, z + 0.05, false);
    col(x0, 0, z - 0.5, x1, 0.79, z + 0.5);
    for (const s of [-1, 1]) {
      box("cloth", x0 + 0.2, 0.42, z + s * 0.95 - 0.22, x1 - 0.2, 0.48, z + s * 0.95 + 0.22, false);
      for (let x = x0 + 0.5; x < x1; x += (x1 - x0 - 1) / 2) box("frame", x - 0.05, 0, z + s * 0.95 - 0.05, x + 0.05, 0.42, z + s * 0.95 + 0.05, false);
      col(x0 + 0.2, 0, z + s * 0.95 - 0.22, x1 - 0.2, 0.48, z + s * 0.95 + 0.22);
    }
  };
  for (const z of [-40, -29]) { table(29.5, 37.5, z); table(41, 48.5, z); }
  // cocina
  box("dark", 54.8, 0, -44.5, 55.8, 0.9, -27); box("steel", 54.7, 0.9, -44.6, 55.9, 0.95, -26.9);
  for (const z of [-44, -42.8]) box("wallG", 54.9, 0, z, 55.9, 2.2, z + 1.1);
  box("steel", 55.0, 0.95, -38.5, 55.8, 1.0, -36.5, false); for (const z of [-38, -37]) cyl("dark", 0.2, 0.2, 0.05, 55.4, 1.0, z, 16);
  screen(55.88, -33, -PI / 2, 0, 2.2, 0, 2.4, 1.3, 2); box("dark", 55.9, 1.45, -34.3, 56.0, 2.95, -31.7, false);
  for (const x of [26.2, 53.6]) { cyl("wallG", 0.45, 0.35, 0.7, x, 0, -45.2, 16, false, true); prop("fern_02", x, 0.62, -45.2, x, 0.55, 2.2); }
  prop("korean_fire_extinguisher_01", 24.6, 0, -36.6); prop("medical_box", 24.35, 1.5, -31.5, PI / 2);
}

// ====================== ALMACÉN (oeste) ======================
{
  let rs = 3; const rnd = () => (rs = rs * 16807 % 2147483647) / 2147483647;
  const rack = (x0: number, x1: number, z: number) => {
    const H = 4.4, d = 0.55, bays = Math.round((x1 - x0) / 2.7), bw = (x1 - x0) / bays;
    for (let i = 0; i <= bays; i++) { const x = x0 + i * bw; for (const s of [-1, 1]) box("orange", x - 0.05, 0, z + s * d - 0.05, x + 0.05, H, z + s * d + 0.05, false); }
    for (const y of [0.12, 1.55, 3.0]) { for (const s of [-1, 1]) box("orange", x0, y, z + s * d - 0.06, x1, y + 0.12, z + s * d + 0.06, false); box("grate", x0, y + 0.1, z - d, x1, y + 0.13, z + d, false); }
    col(x0 - 0.05, 0, z - d - 0.06, x1 + 0.05, H, z + d + 0.06);
    for (let i = 0; i < bays; i++) for (const y of [0.25, 1.68, 3.13]) {
      const x = x0 + (i + 0.5) * bw, r = rnd();
      if (r < 0.28) { prop("plastic_crate_01", x - 0.4, y, z, 0, 1.6); prop("plastic_crate_01", x + 0.45, y, z, 0.1, 1.6); }
      else if (r < 0.85) crate(x + (rnd() - 0.5) * 0.3, y, z, (rnd() - 0.5) * 0.2, 1.4 + rnd() * 0.6, 0.7 + rnd() * 0.45, 0.95, ["podW", "podB", "podO", "corr"][rnd() * 4 | 0], false);
    }
  };
  rack(-56.5, -47, 28.5); rack(-56.5, -47, 35); rack(-56.5, -47, 41.5); rack(-39.2, -33.8, 28.5); rack(-39.2, -33.8, 35);
  prop("industrial_storage_cart", -36.2, 0, 46.6, 0.2); crate(-43.2, 0, 47.6, 0.15, 1.6, 1.1, 1.2, "podO"); crate(-43.0, 1.1, 47.5, -0.1, 1.2, 0.8, 1.0, "podW");
  prop("propane_tank", -57.3, 0, 48.9); prop("propane_tank", -56.7, 0, 49.2, 1); prop("korean_fire_extinguisher_01", -32.6, 0, 40.8, -PI / 2);
  prop("power_box_01", -45, 1.6, 22.25);
}

// ====================== ESCLUSA (este) ======================
{
  const suit = (x: number, z: number, ry: number) => {
    lb("frame", x, z, ry, -0.4, 0, -0.32, 0.4, 0.05, 0.1); lb("dark", x, z, ry, -0.35, 1.0, -0.34, 0.35, 1.7, -0.28); // soporte
    const [px, pz] = loc(x, z, ry, 0, -0.12);
    cyl("suit", 0.27, 0.3, 0.72, px, 0.95, pz, 16); sphere("suit", 0.27, px, 1.67, pz, 16, 8, 0, TAU, 0, PI / 2);
    for (const s of [-1, 1]) { const [lx, lz] = loc(x, z, ry, s * 0.13, -0.12); cyl("suit", 0.11, 0.12, 0.88, lx, 0.08, lz, 10); const [ax, az] = loc(x, z, ry, s * 0.36, -0.1); cyl("suit", 0.09, 0.1, 0.66, ax, 1.0, az, 10); cyl("dark", 0.13, 0.13, 0.1, lx, 0.05, lz, 10); }
    sphere("suit", 0.21, px, 1.95, pz, 18, 12);
    sphere("gold", 0.19, px, 1.95, pz, 18, 12, -PI / 2 - 0.9, 1.8, PI * 0.28, PI * 0.4, ry);
    lb("wallG", x, z, ry, -0.24, 1.0, -0.42, 0.24, 1.65, -0.3); lb("ledB", x, z, ry, -0.08, 1.4, 0.13, 0.08, 1.46, 0.16);
    lcol(x, z, ry, -0.42, 0, -0.45, 0.42, 2.2, 0.15);
  };
  for (let k = 0; k < 6; k++) suit(35 + k * 2.2, 49.25, PI);
  for (const [a, b] of [[33, 40.5], [45.5, 49.4]]) for (let x = a; x < b - 0.6; x += 0.75) { box("wallG", x, 0, 22.05, x + 0.72, 2.1, 22.6); box("dark", x + 0.55, 1.0, 22.6, x + 0.6, 1.3, 22.62, false); box("dark", x + 0.1, 1.85, 22.6, x + 0.6, 1.9, 22.62, false); }
  box("cloth", 38.5, 0.42, 35.6, 43.5, 0.5, 36.4); for (const x of [38.8, 43.2]) box("frame", x - 0.08, 0, 35.7, x + 0.08, 0.42, 36.3);
  for (const z of [27, 40]) for (let y = 1; y < 4.5; y += 0.8) rod("yellow", [57.7, y, z - 0.5], [57.7, y, z + 0.5], 0.03, 6);
  consoleAt(49.3, 31.6, -PI / 2, 1.2, 2, 0, false); prop("medical_box", 49.7, 1.6, 38.6, -PI / 2);
  prop("korean_fire_extinguisher_01", 32.6, 0, 40.8, PI / 2); prop("metal_tool_chest", 33.4, 0, 30, PI / 2);
}

// ====================== PASILLOS Y TÚNELES ======================
{
  for (const z of [-22, 22]) prop("korean_fire_extinguisher_01", 2.6, 0, z, -PI / 2);
  for (const x of [-22, 22]) prop("korean_fire_extinguisher_01", x, 0, 2.1, PI);
  const y0 = TUN.y;
  // tuberías a lo largo de los túneles
  for (const s of [-1, 1]) {
    for (const [k, dy] of [["orange", 2.5], ["blue", 2.05]] as [string, number][]) { rod(k, [s * 8.4, y0 + dy, -1.8], [s * 29.8, y0 + dy, -1.8], 0.12, 8); rod(k, [-1.8, y0 + dy, s * 8.4], [-1.8, y0 + dy, s * 15.6], 0.12, 8); }
    for (const x of [s * 14, s * 24]) torus("yellow", 0.18, 0.04, 6, 14, x, y0 + 2.5, -1.65, "");
    prop("power_box_01", s * 19, y0 + 1.4, 1.95, PI); prop("plastic_crate_01", s * 27.8, y0, 1.2, 0.4); prop("plastic_crate_01", s * 27.6, y0, 0.6, 1.1);
  }
  prop("metal_tool_chest", 6.6, y0, -1.1 + 8, PI);
}

// casco de afuera (vigas, paneles solares, radiadores, antena, puerto de atraque): solo se ve
rec("exterior");

// ====================== LO QUE USA EL JUEGO ======================
/** Contorno de la estación (por fuera de los muros). */
export const BOUNDS = { minX: -59.4, maxX: 59.4, minZ: -47.4, maxZ: 67.4 };
// paredes invisibles alrededor de todo: nadie sale (ni por la bahía del hangar)
{
  const B = TUN.y - 0.3, x = 58.8, n = -46.8, s = 66.8, t = 0.6;
  barrier(-x - t, B, n - t, x + t, SKY, n); barrier(-x - t, B, s, x + t, SKY, s + t);
  barrier(-x - t, B, n, -x, SKY, s); barrier(x, B, n, x + t, SKY, s);
}

export const BOXES: Box[] = COL.map(({ b, k, walk }): Box => ({ min: [b[0], b[1] + Y0, b[2]], max: [b[3], b[4] + Y0, b[5]], kind: k, hidden: true, ...(walk ? { walkOnly: true } : {}) }));
/** Cada aparición mira hacia el núcleo. */
export const SPAWNS: SpawnPoint[] = SPAWN_LIST.map(([x, y, z]) => ({ x, y: y + Y0, z, yaw: Math.atan2(x, z - 8) }));
export const PICKUPS: Pickup[] = PICKUP_LIST.map(([x, y, z, amount], i) => ({
  id: i + 1, type: "health" as const, x, y: y + Y0, z, amount, respawnMs: amount >= 50 ? 20000 : 15000,
}));
