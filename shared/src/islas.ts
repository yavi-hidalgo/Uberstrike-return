// Mapa «Tres Islas»: tres islas tropicales con relieve en agua de 4 a 6 m de hondo. Entre las islas se
// nada y se dispara bajo el agua; un túnel inundado cruza bajo la isla mayor y dos galeones hundidos se
// recorren por dentro. Es la propuesta aprobada pasada al juego: mismas medidas y misma semilla.
//
// Medidas en metros. El fondo del mar está cerca de y = 0 y el agua llega hasta y = 6.
// Es simétrico girando 180° ((x, z) → (-x, -z)): ningún lado tiene ventaja.
//
// Hay dos capas que chocan:
//  - el relieve (rejilla de alturas cada 0,5 m) con el túnel y los pozos, y
//  - cajas (construcciones), como en los otros mapas.
// El servidor y el cliente construyen exactamente lo mismo al cargar.

import { DT, GRAVITY } from "./constants";
import type { Box, Material, Pickup, SpawnPoint } from "./map";
import type { Pad } from "./hipercubo";

export const WS = 6, HX = 138, HZ = 78, CELL = 0.5;
export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
export const sstep = (a: number, b: number, v: number) => smooth((v - a) / (b - a));
type Row = number[];
export const mirror = <T extends Row>(list: T[]): T[] => list.flatMap(([x, y, z, ...r]) => [[x, y, z, ...r] as T, [-x, y, -z, ...r] as T]);

// ---------- Ruido suave y determinista; sn es simétrico (sn(x, z) = sn(-x, -z)) ----------
export function hash2(i: number, j: number) { let h = (Math.imul(i, 374761393) + Math.imul(j, 668265263)) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
export function vn(x: number, z: number) {
  const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz, sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz), b = hash2(ix + 1, iz), c = hash2(ix, iz + 1), d = hash2(ix + 1, iz + 1);
  return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz;
}
export function fbm(x: number, z: number, o: number) { let s = 0, a = 1, t = 0; for (let i = 0; i < o; i++) { s += a * vn(x, z); t += a; x = x * 2.07 + 17.3; z = z * 2.07 - 9.1; a *= 0.5; } return s / t; }
export const sn = (x: number, z: number, f: number, o = 3) => (fbm(x * f + 41.3, z * f + 7.7, o) + fbm(-x * f + 41.3, -z * f + 7.7, o) - 1) * 1.4;

// ---------- Relieve ----------
interface Isle { cx: number; cz: number; rx: number; rz: number; cliffs: [number, number][] }
// islas: centro y radios; hacia dónde caen en acantilado (ahí casi no hay playa ni arrecife)
export const ISLES: Isle[] = [
  { cx: -96, cz: 4, rx: 29, rz: 26, cliffs: [[1, 0]] },
  { cx: 0, cz: 0, rx: 40, rz: 31, cliffs: [[1, 0], [-1, 0]] },
  { cx: 96, cz: -4, rx: 29, rz: 26, cliffs: [[-1, 0]] },
];
export interface Mesa { cx: number; cz: number; rx: number; rz: number; top: number }
// mesetas, lomas e islotes: [x, altura de arriba, z, radio x, radio z]; los bordes son acantilados de roca
export const MESAS: Mesa[] = [
  ...mirror([[-84.5, 11, 4, 16.3, 12.4], [-90, 14.5, -1.3, 9.5, 8.5], [-54.6, 7.0, 31.2, 4.2, 3.4], [-59.8, 6.8, -28.6, 3.4, 2.9], [-26, 7.2, 44.2, 3.1, 2.6]]),
  [0, 11, 0, 41, 17], [0, 15, 0, 10.4, 8.5],
].map(([cx, top, cz, rx, rz]) => ({ cx, cz, rx, rz, top }));
interface Ramp { x0: number; z0: number; x1: number; z1: number; h0: number; h1: number; w: number }
// caminos de tierra: [x0, z0, x1, z1, altura al llegar, ancho]; la altura de salida es la del suelo
const RAMPS: Ramp[] = [
  [-88.4, 24, -88.4, 13.3, 11, 3.2], [-119, 3.9, -98.2, 3.9, 11, 3.2], [-78, -13, -78, -4.8, 11, 3.2], [-76.5, 0.4, -83.5, 0, 14.5, 2.8],
  [-15.6, 24.7, -15.6, 13, 11, 3.2], [22.1, 22.1, 22.1, 11.7, 11, 3.2], [-16.25, 1.3, -7.8, 1.3, 15, 3],
].flatMap(([x0, z0, x1, z1, h1, w]) => [{ x0, z0, x1, z1, h0: 0, h1, w }, { x0: -x0, z0: -z0, x1: -x1, z1: -z1, h0: 0, h1, w }]);
export { RAMPS };
/** Túnel inundado bajo la isla mayor (de norte a sur): medio ancho, alto, medio largo y largo del cañón de cada boca. */
export const TUN = { x: 1.8, h: 3, z: 35, can: 18 };
/** Dos pozos bajan al túnel desde la meseta (medio lado: WELL). */
export const WELLS: [number, number][] = [[0, -13], [0, 13]], WELL = 1.3;

function coast(d: number, cf: number, sbv: number, x: number, z: number) {
  const sw = lerp(3, 0.6, cf), shw = lerp(8, 0.8, cf), dw = lerp(9, 4.5, cf), bw = lerp(10, 1.5, cf);
  if (d >= 0) {
    if (d < sw) return WS - 1.4 * (d / sw);
    const d1 = d - sw;
    if (d1 < shw) return 4.6 - (d1 / shw) + 0.35 * sn(x, z, 0.3) * sstep(0, 1.5, d1) * (1 - sstep(shw - 1.5, shw, d1));
    const d2 = d1 - shw;
    if (d2 < dw) { const t = d2 / dw; return lerp(3.6, sbv, smooth(t)) + 0.5 * sn(x, z, 0.4) * (1 - t) * smooth(t * 4); }
    return sbv;
  }
  const e = -d;
  if (e < bw) return WS + e / bw;
  const e2 = e - bw;
  return 7 + Math.min(1.3, e2 * 0.08) + 0.45 * sn(x, z, 0.09) * sstep(0, 6, e2);
}
function isleH(I: Isle, x: number, z: number, sbv: number) {
  const dx = x - I.cx, dz = z - I.cz, q = Math.hypot(dx / I.rx, dz / I.rz);
  if (q > 2.3) return -1;
  const r = Math.hypot(dx, dz) || 1e-6, R = r / Math.max(q, 1e-6);
  const d = (q * (1 + 0.09 * sn(x, z, 0.05) + 0.035 * sn(x, z, 0.16)) - 1) * R;
  let cf = 0; for (const [cx, cz] of I.cliffs) cf = Math.max(cf, sstep(0.45, 0.85, (dx * cx + dz * cz) / r));
  return coast(d, cf, sbv, x, z);
}
function mesaH(m: Mesa, x: number, z: number) {
  const dx = x - m.cx, dz = z - m.cz, q = Math.hypot(dx / m.rx, dz / m.rz);
  if (q > 1 + 7 / Math.min(m.rx, m.rz)) return -1;
  const r = Math.hypot(dx, dz) || 1e-6, R = r / Math.max(q, 1e-6);
  const d = (q * (1 + 0.07 * sn(x + 5, z, 0.07) + 0.03 * sn(x, z - 3, 0.2)) - 1) * R;
  if (d <= 0) return m.top + 0.22 * sn(x, z, 0.11) * sstep(0, 3, -d);
  return m.top - (d < 0.5 ? 3.4 * d * d : 3.4 * (d - 0.25)) + 0.9 * sn(x, z, 0.45) * Math.min(1, d);
}
let lastDirt = 0;
/** Distancia al borde del arrecife exterior (positiva fuera): ahí el fondo cae al azul profundo, con una orilla redondeada e irregular. */
export function outD(x: number, z: number) {
  const R = 60, qx = Math.abs(x) - (HX + 22 - R), qz = Math.abs(z) - (HZ + 22 - R);
  return Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0) - R + 18 * sn(x, z, 0.016) + 6 * sn(x + 40, z - 9, 0.05);
}
export const outDrop = (od: number) => Math.min(30, od * 0.34 + od * od * 0.011);
/** Altura del relieve sin el túnel ni los pozos (lo usa la boca del túnel al dibujarse). */
export function Hraw(x: number, z: number, ramps = true) {
  const sbv = clamp(0.75 + 0.45 * sn(x, z, 0.022), 0.15, 1.4);
  let h = sbv;
  for (const I of ISLES) { const v = isleH(I, x, z, sbv); if (v > h) h = v; }
  for (const m of MESAS) { const v = mesaH(m, x, z); if (v > h) h = v; }
  lastDirt = 0;
  if (ramps) for (const R of RAMPS) {
    const vx = R.x1 - R.x0, vz = R.z1 - R.z0, t = ((x - R.x0) * vx + (z - R.z0) * vz) / (vx * vx + vz * vz);
    if (t < -0.15 || t > 1.15) continue;
    const tc = clamp(t, 0, 1), dd = Math.hypot(x - R.x0 - vx * tc, z - R.z0 - vz * tc), hw = R.w / 2;
    if (dd > hw + 1.6) continue;
    let w = 1 - sstep(hw, hw + 1.6, dd);
    if (t < 0) w *= 1 - sstep(0, 0.15, -t); else if (t > 1) w *= 1 - sstep(0, 0.15, t - 1);
    h = lerp(h, lerp(R.h0, R.h1, tc), w); lastDirt = Math.max(lastDirt, w);
  }
  const od = outD(x, z);
  return od > 0 ? h - outDrop(od) : h;
}
for (const R of RAMPS) R.h0 = Hraw(R.x0, R.z0, false);
function Hfin(x: number, z: number) {
  let h = Hraw(x, z);
  if (Math.abs(x) < TUN.x) { const az = Math.abs(z); if (az >= TUN.z && az < TUN.z + TUN.can) h = Math.min(h, lerp(0, 0.6, (az - TUN.z) / TUN.can)); }
  for (const [wx, wz] of WELLS) if (Math.abs(x - wx) < WELL && Math.abs(z - wz) < WELL) h = 0;
  return h;
}
// rejilla de alturas cada 0,5 m (también guarda dónde hay camino de tierra)
export const GX = HX + 20, GZ = HZ + 20;
const GNX = Math.round(2 * GX / CELL) + 1, GNZ = Math.round(2 * GZ / CELL) + 1;
const HG = new Float32Array(GNX * GNZ), DG = new Float32Array(GNX * GNZ);
for (let k = 0, half = Math.ceil(GNX * GNZ / 2); k < half; k++) {
  const i = k % GNX, j = (k - i) / GNX, h = Hfin(-GX + i * CELL, -GZ + j * CELL), m = GNX * GNZ - 1 - k;
  HG[k] = HG[m] = h; DG[k] = DG[m] = lastDirt;
}
function gridAt(G: Float32Array, x: number, z: number) {
  const fx = clamp((x + GX) / CELL, 0, GNX - 1.001), fz = clamp((z + GZ) / CELL, 0, GNZ - 1.001), i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j, k = j * GNX + i;
  return (G[k] * (1 - tx) + G[k + 1] * tx) * (1 - tz) + (G[k + GNX] * (1 - tx) + G[k + GNX + 1] * tx) * tz;
}
/** Altura del relieve (con el túnel y los pozos) en (x, z). */
export const Hs = (x: number, z: number) => gridAt(HG, x, z);
/** Cuánto camino de tierra hay en (x, z) (0..1). */
export const Ds = (x: number, z: number) => gridAt(DG, x, z);

// ---------- Cajas (construcciones) ----------
/** Pieza de la propuesta: esquinas, tipo (para el dibujo y el material) y si se puede pisar. */
export interface Part { a: [number, number, number]; b: [number, number, number]; kind: string; walk: boolean }
export const PARTS: Part[] = [];
function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, kind: string, sym = true, walk = true) {
  PARTS.push({ a: [x0, y0, z0], b: [x1, y1, z1], kind, walk });
  if (sym) PARTS.push({ a: [-x1, y0, -z1], b: [-x0, y1, -z0], kind, walk });
}
const cbox = (cx: number, cz: number, hx: number, hz: number, y0: number, y1: number, kind: string, sym?: boolean, walk?: boolean) => box(cx - hx, y0, cz - hz, cx + hx, y1, cz + hz, kind, sym, walk);
// faro (oeste) y torre de vigía (este): misma planta; la galería de arriba es un nido
export const TW: [number, number] = [-90, -1.3];
export const PLINTH = 15.2, TB = 31.1, BAL = 31.5, GAL = 4.2;
cbox(TW[0], TW[1], 4.3, 4.3, 14.2, PLINTH, "stone");
cbox(TW[0], TW[1], 3.3, 3.3, PLINTH, TB, "tower", true, false);
cbox(TW[0], TW[1], GAL, GAL, TB, BAL, "nest");
for (const s of [-1, 1]) { cbox(TW[0] + s * (GAL - 0.06), TW[1], 0.06, GAL, BAL, BAL + 1.1, "rail", true, false); cbox(TW[0], TW[1] + s * (GAL - 0.06), GAL, 0.06, BAL, BAL + 1.1, "rail", true, false); }
cbox(TW[0], TW[1], 1.9, 1.9, BAL, BAL + 3.6, "lantern", true, false);
box(TW[0] + 3.2, PLINTH, TW[1] - 1.2, TW[0] + 3.9, PLINTH + 3.3, TW[1] + 1.2, "portal", true, false); // portal de entrada (el de la torre queda simétrico)
box(TW[0] + 4.3, 14.2, TW[1] - 1.1, TW[0] + 5.0, 14.85, TW[1] + 1.1, "stone"); // escalón al zócalo
// casa del farero y cuartel
export const HOUSE = { x: -78.5, z: 11.5, hx: 3.4, hz: 2.6 };
cbox(HOUSE.x, HOUSE.z, HOUSE.hx, HOUSE.hz, 10.4, 15.2, "house", true, false);
// pozos: brocal de piedra
for (const [wx, wz] of WELLS) for (const s of [-1, 1]) {
  box(wx - 1.8, 10.5, wz + s * 1.3 - (s > 0 ? 0 : 0.5), wx + 1.8, 11.75, wz + s * 1.3 + (s > 0 ? 0.5 : 0), "rim", false);
  box(wx + s * 1.3 - (s > 0 ? 0 : 0.5), 10.5, wz - 1.3, wx + s * 1.3 + (s > 0 ? 0.5 : 0), 11.75, wz + 1.3, "rim", false);
}
// templo en ruinas sobre la loma central
export const TEMPLE = 15.4;
box(-5.5, 14.4, -4, 5.5, TEMPLE, 4, "stone", false);
export const COLS = mirror([[-4.6, 0, -3.3, 6.2], [-1.55, 0, -3.3, 6.2], [1.55, 0, -3.3, 2.3], [4.6, 0, -3.3, 4.4], [-4.6, 0, 0, 1.1]]);
for (const [x, , z, h] of COLS) cbox(x, z, 0.42, 0.42, TEMPLE, TEMPLE + h, "column", false, h < 1.3);
box(-5.1, TEMPLE + 6.2, -3.75, -1.05, TEMPLE + 7.0, -2.85, "lintel", true, false);
box(-3.4, TEMPLE, 1.1, -0.4, TEMPLE + 1.6, 1.6, "ruinwall", true, false);
box(2.45, TEMPLE, 1.88, 3.55, TEMPLE + 0.84, 2.72, "drum", true, true);
// puentes colgantes de meseta a meseta (tablones con curva y barandas de cuerda)
export interface Bridge { z: number; xa: number; xb: number; h: number; sag: number; planks: [number, number][] }
export const BRIDGES: Bridge[] = [];
function bridge(z: number) {
  let xa = -78, xb = -32;
  for (let x = -74; x < -52; x += 0.25) if (Hs(x, z) > 10.6 && Hs(x, z - 1) > 10.4 && Hs(x, z + 1) > 10.4) xa = x;
  for (let x = -30; x > -52; x -= 0.25) if (Hs(x, z) > 10.6 && Hs(x, z - 1) > 10.4 && Hs(x, z + 1) > 10.4) xb = x;
  xa -= 1; xb += 1;
  const n = Math.round((xb - xa) / 0.5), step = (xb - xa) / n, h = 11.3, sag = 1.3, planks: [number, number][] = [];
  for (let k = 0; k < n; k++) {
    const x = xa + k * step, t = (k + 0.5) / n, y = h - sag * 4 * t * (1 - t);
    box(x, y - 0.12, z - 1.1, x + step, y, z + 1.1, "bridge");
    planks.push([x + step / 2, y]);
    if (k % 4 === 0) for (const s of [-1, 1]) box(x, y, z + s * 1.16 - 0.04, x + step * 4, y + 1.1, z + s * 1.16 + 0.04, "rail", true, false);
  }
  BRIDGES.push({ z, xa, xb, h, sag, planks }, { z: -z, xa: -xb, xb: -xa, h, sag, planks: planks.map(([x, y]) => [-x, y] as [number, number]).reverse() });
}
bridge(2);
// muelle sobre pilotes con su plataforma al final (se puede nadar por debajo)
export const PIER = { x0: -109.1, x1: -106.7, z0: -43, z1: -17, top: 6.8, end: [-111.4, -104.4, -43, -40], cx: 0 }; PIER.cx = (PIER.x0 + PIER.x1) / 2;
box(PIER.x0, PIER.top - 0.25, PIER.z0, PIER.x1, PIER.top, PIER.z1, "pier");
box(PIER.end[0], PIER.top - 0.25, PIER.end[2], PIER.end[1], PIER.top, PIER.end[3], "pier");
export const POSTS: [number, number][] = [];
for (let z = PIER.z1 - 1; z > PIER.z0; z -= 2.5) for (const x of [PIER.x0 + 0.15, PIER.x1 - 0.15]) POSTS.push([x, z]);
for (const x of [PIER.end[0] + 0.2, PIER.cx, PIER.end[1] - 0.2]) for (const z of [PIER.end[2] + 0.2, PIER.end[3] - 0.2]) POSTS.push([x, z]);
for (const [x, z] of POSTS) box(x - 0.15, Math.min(Hs(x, z), PIER.top - 0.3), z - 0.15, x + 0.15, PIER.top - 0.25, z + 0.15, "post", true, false);
box(PIER.end[0] + 0.2, PIER.top, PIER.end[2] + 0.2, PIER.end[0] + 1.3, PIER.top + 1.0, PIER.end[2] + 1.3, "crate");
box(PIER.end[1] - 1.0, PIER.top, PIER.end[2] + 0.1, PIER.end[1] - 0.2, PIER.top + 0.8, PIER.end[2] + 0.9, "crate");

// ---------- Galeón hundido (casco hueco: bodega, cubierta, castillo de popa y de proa) ----------
export const SHIP = { x: -40, z: 62, L2: 25, B: 7.2, keel: -0.8, deck: 7.0, bul: 8.1, qd: 9.8, pd: 12.4, fc: 9.0, qdX: -14, pdX: -20, fcX: 15 };
export const hullHalf = (u: number) => (u >= 0 ? SHIP.B * Math.pow(Math.max(0, 1 - Math.pow(u, 2.4)), 0.6) : SHIP.B * (1 - 0.3 * Math.pow(-u, 2.6)));
export const BREACH = [{ s: -1, x0: -4, x1: 4, y0: 1.0, y1: 4.6 }, { s: 1, x0: 9, x1: 13, y0: 1.0, y1: 4.0 }];
export const HATCH = { x0: 2, x1: 4.5, z0: -1.25, z1: 1.25 }, DHOLE = { x0: -9, x1: -6.5, z0: 1, z1: 3.6 };
export const DK0 = SHIP.deck - 0.4; // cara de abajo de la cubierta
const SB = (lx0: number, y0: number, lz0: number, lx1: number, y1: number, lz1: number, kind: string, walk: boolean) => box(SHIP.x + lx0, y0, SHIP.z + lz0, SHIP.x + lx1, y1, SHIP.z + lz1, kind, true, walk);
for (let k = 0; k < 2 * SHIP.L2; k++) {
  const lx0 = -SHIP.L2 + k, lx1 = lx0 + 1, wo = hullHalf((lx0 + 0.5) / SHIP.L2) * 0.97, wi = wo - 0.4;
  const top = lx1 <= SHIP.pdX ? SHIP.pd + 1 : lx1 <= SHIP.qdX ? SHIP.qd + 1 : lx0 >= SHIP.fcX ? SHIP.fc + 1 : SHIP.bul;
  if (wi < 0.7) { SB(lx0, 0, -wo, lx1, top - 1, wo, "hull", false); continue; }
  SB(lx0, 0, -wi, lx1, 1.0, wi, "hold", true);
  for (const s of [-1, 1]) {
    const br = BREACH.find((b) => b.s === s && lx0 >= b.x0 && lx1 <= b.x1), z0 = s < 0 ? -wo : wi, z1 = s < 0 ? -wi : wo;
    if (br) { SB(lx0, 0, z0, lx1, br.y0, z1, "hull", false); SB(lx0, br.y1, z0, lx1, top, z1, "hull", false); }
    else SB(lx0, 0, z0, lx1, top, z1, "hull", false);
  }
  if (lx1 <= SHIP.pdX) { SB(lx0, DK0, -wi, lx1, SHIP.pd, wi, "poop", true); continue; }
  if (lx1 <= SHIP.qdX) { SB(lx0, DK0, -wi, lx1, SHIP.qd, wi, "qdeck", true); continue; }
  if (lx0 >= SHIP.fcX) { SB(lx0, DK0, -wi, lx1, SHIP.fc, wi, "fcastle", true); continue; }
  const hole = [HATCH, DHOLE].find((h) => lx0 >= h.x0 && lx1 <= h.x1 + 0.5 && lx0 + 0.5 >= h.x0);
  if (hole) { SB(lx0, DK0, -wi, lx1, SHIP.deck, hole.z0, "deck", true); SB(lx0, DK0, hole.z1, lx1, SHIP.deck, wi, "deck", true); }
  else SB(lx0, DK0, -wi, lx1, SHIP.deck, wi, "deck", true);
}
// escaleras: cubierta → alcázar (centro) y alcázar → toldilla (a estribor)
export const STEPS_Q: [number, number, number][] = [], STEPS_P: [number, number, number][] = [], STEPS_F: [number, number, number][] = [];
for (let k = 0; k < 6; k++) { const x1 = SHIP.qdX + 3.9 - k * 0.65, t = SHIP.deck + (SHIP.qd - SHIP.deck) * (k + 1) / 6; STEPS_Q.push([x1 - 0.65, x1, t]); SB(x1 - 0.65, SHIP.deck, -1.1, x1, t, 1.1, "step", true); }
for (let k = 0; k < 6; k++) { const x1 = SHIP.pdX + 3.9 - k * 0.65, t = SHIP.qd + (SHIP.pd - SHIP.qd) * (k + 1) / 6; STEPS_P.push([x1 - 0.65, x1, t]); SB(x1 - 0.65, SHIP.qd, 2.2, x1, t, 3.6, "step", true); }
for (let k = 0; k < 4; k++) { const x0 = SHIP.fcX - 2.6 + k * 0.65, t = SHIP.deck + (SHIP.fc - SHIP.deck) * (k + 1) / 4; STEPS_F.push([x0, x0 + 0.65, t]); SB(x0, SHIP.deck, -1.1, x0 + 0.65, t, 1.1, "step", true); }
export const MASTS: [number, number, number, number][] = [[0, 1.0, 24, 0.5], [-22.5, SHIP.pd, 19, 0.38], [19.5, SHIP.fc, 14.5, 0.45]];
for (const [x, y0, y1, r] of MASTS) SB(x - r, y0, -r, x + r, y1, r, "mast", false);
{ const w = hullHalf(-1) * 0.97; SB(-SHIP.L2 - 0.35, 0, -w, -SHIP.L2, SHIP.pd + 1, w, "hull", false); } // espejo de popa
export const WHEEL: [number, number] = [-16.8, -0.6];
SB(WHEEL[0] - 0.3, SHIP.qd, WHEEL[1] - 0.7, WHEEL[0] + 0.3, SHIP.qd + 1.5, WHEEL[1] + 0.7, "wheel", false);
export const CAPSTAN = -3.6;
SB(CAPSTAN - 0.55, SHIP.deck, -0.55, CAPSTAN + 0.55, SHIP.deck + 1.0, 0.55, "capstan", true);
for (const [x0, x1, z0, z1] of [[HATCH.x0 - 0.15, HATCH.x0, HATCH.z0 - 0.15, HATCH.z1 + 0.15], [HATCH.x1, HATCH.x1 + 0.15, HATCH.z0 - 0.15, HATCH.z1 + 0.15], [HATCH.x0, HATCH.x1, HATCH.z0 - 0.15, HATCH.z0], [HATCH.x0, HATCH.x1, HATCH.z1, HATCH.z1 + 0.15]]) SB(x0, SHIP.deck, z0, x1, SHIP.deck + 0.3, z1, "coaming", true);
export const CANNONS: [number, number, number][] = [];
for (const s of [-1, 1]) for (const lx of [-11, -5, 0.8, 7, 11.5]) { const z = s * (hullHalf(lx / SHIP.L2) * 0.97 - 1.5); CANNONS.push([lx, z, s]); SB(lx - 0.5, SHIP.deck, z - 0.85, lx + 0.5, SHIP.deck + 0.75, z + 0.85, "cannon", true); }
// arco de roca en el fondo para pasar nadando
export const ARCH = { x: -78, z: 52.3 };
box(ARCH.x - 4.3, 0, ARCH.z - 1.4, ARCH.x - 2.0, 5.3, ARCH.z + 1.4, "rock");
box(ARCH.x + 2.0, 0, ARCH.z - 1.4, ARCH.x + 4.3, 5.3, ARCH.z + 1.4, "rock");
box(ARCH.x - 2.0, 4.2, ARCH.z - 1.4, ARCH.x + 2.0, 5.3, ARCH.z + 1.4, "rock");

// ---------- Trampolines (vuelo calculado con la misma integración por ticks que la física) ----------
/** Trampolín de la propuesta: dónde está, a dónde llega y la altura del vuelo (para el dibujo). */
export interface IslaPad { p: [number, number, number]; t: [number, number, number]; h: number; group: number; T: number; vx: number; vy: number; vz: number; at: (t: number) => [number, number, number] }
export const PADS_V: IslaPad[] = [];
/** Trampolines del juego (mismo formato que en el Hipercubo). */
export const PADS: Pad[] = [];
/** Alto de la plataforma del trampolín sobre la arena (es una caja: al pisarla la altura es exacta). */
export const PAD_TOP = 0.18;
function pad(x: number, z: number, tx: number, ty: number, tz: number, over: number, group: number) {
  // la plataforma tapa toda la arena que pisa: su cara de arriba queda sobre el punto más alto
  let ground = -Infinity;
  for (let ax = -1.2; ax <= 1.2; ax += 0.3) for (let az = -1.2; az <= 1.2; az += 0.3) ground = Math.max(ground, Hs(x + ax, z + az));
  const y = ground + PAD_TOP;
  const h = Math.max(y, ty) + over;
  const v0 = Math.sqrt(2 * GRAVITY * (h - y));
  const T = v0 / GRAVITY + Math.sqrt(2 * (h - ty) / GRAVITY);
  const n = Math.round(T / DT);
  // tras n ticks: y = y0 + n·vy·dt − g·dt²·n(n+1)/2; se apunta 15 cm por debajo del borde para tocarlo en el tick n
  const vy = (ty - 0.15 - y + GRAVITY * DT * DT * n * (n + 1) / 2) / (n * DT);
  for (const s of [1, -1]) {
    PADS.push({ x: s * x, y, z: s * z, tx: s * tx, ty, tz: s * tz, n, vy, h });
    const p: [number, number, number] = [s * x, y, s * z], t: [number, number, number] = [s * tx, ty, s * tz];
    const Tn = n * DT, pvx = (t[0] - p[0]) / Tn, pvz = (t[2] - p[2]) / Tn;
    PADS_V.push({ p, t, h, group, T: Tn, vx: pvx, vy, vz: pvz, at: (q) => [p[0] + pvx * q, p[1] + vy * q - GRAVITY * q * q / 2, p[2] + pvz * q] });
    box(s * x - 1.2, ground - 1.0, s * z - 1.2, s * x + 1.2, y, s * z + 1.2, "padbase", false);
  }
}
pad(-5.2, 25.4, -3, TEMPLE, 2.6, 3, 0); // playa norte de la isla mayor → templo (y su gemelo en la playa sur)
{ const px = -109.2, pz = 19.5, dx = px - TW[0], dz = pz - TW[1], dl = Math.hypot(dx, dz); pad(px, pz, TW[0] + dx / dl * 3.4, BAL, TW[1] + dz / dl * 3.4, 4.5, 1); } // playa → galería del faro (entre el farol y la baranda)

// ---------- Apariciones y botiquines ----------
const onGround = ([x, z, y]: number[]): [number, number, number] => [x, y == null ? Hs(x, z) : y, z];
export const SPAWN_LIST = mirror([[-114.4, 11.7], [-101.4, 22.1], [-93, 9.5], [PIER.cx, -31, PIER.top], [-28.6, 17.5], [-26, -3.9], [SHIP.x - 7, SHIP.z - 2.5, SHIP.deck], [SHIP.x - 22, SHIP.z + 1.5, SHIP.pd]].map(onGround));
export const PICKUP_LIST = [[0, TEMPLE, 0, 50], ...mirror([[0, 0, -23.4, 30], [-97, Hs(-97, 9), 9, 30], [SHIP.x - 2, 1.0, SHIP.z + 1.2, 30]])];

// palmeras: repartidas en playas y mesetas lejos de caminos, pozos y construcciones (solo el tronco choca)
/** Palmeras: [x, y, z, alto, azar]. */
export const PALMS: number[][] = [];
{
  let s = 777; const r = () => (s = s * 16807 % 2147483647) / 2147483647;
  const avoid: number[][] = [[TW[0], TW[1], 7.5], [HOUSE.x, HOUSE.z, 6], [0, 0, 12], [PIER.cx, PIER.z1, 3], ...WELLS.map(([x, z]) => [x, z, 3.5])];
  for (const R of RAMPS) for (let t = -0.15; t <= 1.15; t += 0.1) avoid.push([lerp(R.x0, R.x1, t), lerp(R.z0, R.z1, t), R.w / 2 + 1.8]);
  for (const pd of PADS_V) avoid.push([pd.p[0], pd.p[2], 3.2]);
  for (const [x, , z] of SPAWN_LIST) avoid.push([x, z, 1.6]);
  for (const B of BRIDGES) avoid.push([B.xa, B.z, 4], [B.xb, B.z, 4]);
  const got: number[][] = [];
  for (let i = 0; i < 9000 && got.length < 50; i++) {
    const x = -130 + r() * 127, z = -34 + r() * 68, h = Hs(x, z);
    if (h < 6.45 || h > 12.2) continue;
    if (Math.hypot(Hs(x + 0.5, z) - Hs(x - 0.5, z), Hs(x, z + 0.5) - Hs(x, z - 0.5)) > 0.3) continue;
    if (h > 8.6 && r() < 0.65) continue;
    if (avoid.some(([ax, az, ar]) => Math.hypot(x - ax, z - az) < ar)) continue;
    if (got.some(([cx, , cz]) => Math.hypot(x - cx, z - cz) < 5 || Math.hypot(x + cx, z + cz) < 5)) continue;
    got.push([x, h, z, 6.5 + r() * 3.5, r()]);
  }
  PALMS.push(...mirror(got));
  for (const [x, y, z] of PALMS) cbox(x, z, 0.25, 0.25, y - 0.2, y + 4, "palm", false, false);
}
// paredes invisibles en el borde (arriba boyas, abajo una red)
box(-HX - 2, -40, -HZ - 2, -HX, 60, HZ + 2, "edge", true, false);
box(-HX, -40, -HZ - 2, HX, 60, -HZ, "edge", true, false);

// ---------- Lo que usa el juego ----------
const MATERIAL: Record<string, Material> = {
  stone: "rock", rim: "rock", column: "rock", lintel: "rock", ruinwall: "rock", drum: "rock", rock: "rock",
  tower: "concrete", nest: "concrete", house: "concrete", padbase: "concrete",
  lantern: "metal", cannon: "metal", edge: "invisible",
};
/** Cajas de colisión. Todo lo dibuja el cliente aparte (hidden). */
export const BOXES: Box[] = PARTS.map((p): Box => ({ min: [...p.a], max: [...p.b], kind: MATERIAL[p.kind] ?? "wood", hidden: true }));

/** Cada aparición mira hacia el centro del mapa. */
export const SPAWNS: SpawnPoint[] = SPAWN_LIST.map(([x, y, z]) => ({ x, y, z, yaw: Math.atan2(x, z) }));

export const PICKUPS: Pickup[] = PICKUP_LIST.map(([x, y, z, amount], i) => ({
  id: i + 1, type: "health" as const, x, y, z, amount, respawnMs: amount >= 50 ? 20000 : 15000,
}));

// ---------- Relieve para la física ----------
/** ¿(x, z) cae dentro del túnel (en planta)? */
export const inTunnel = (x: number, z: number) => Math.abs(x) < TUN.x && Math.abs(z) < TUN.z;

/**
 * Suelo de roca y arena para la física: la rejilla de alturas, con el túnel por debajo de la isla mayor.
 * Dentro del túnel (en planta y por debajo de su techo) el piso es y = 0 y el techo TUN.h; los pozos no tienen techo.
 */
export const TERRAIN = {
  water: WS,
  floor(x: number, z: number, y: number): number {
    if (y < TUN.h && inTunnel(x, z)) return 0;
    return Hs(x, z);
  },
  ceil(x: number, z: number, y: number): number {
    if (y < TUN.h && inTunnel(x, z) && Hs(x, z) > TUN.h) return TUN.h;
    return Infinity;
  },
  solid(x: number, y: number, z: number): boolean {
    if (y < TUN.h && inTunnel(x, z)) return y < 0;
    return y < Hs(x, z);
  },
  /** Normal de la superficie del relieve en (x, z) (para los efectos de impacto). */
  normal(x: number, z: number): [number, number, number] {
    const hx = Hs(x + 0.25, z) - Hs(x - 0.25, z), hz = Hs(x, z + 0.25) - Hs(x, z - 0.25), l = Math.hypot(hx, 0.5, hz);
    return [-hx / l, 0.5 / l, -hz / l];
  },
  /** Rejilla gruesa con la altura máxima de cada celda: los rayos se saltan las celdas que pasan por encima. */
  coarse: { x0: -GX, z0: -GZ, cell: 4, nx: 0, nz: 0, max: new Float32Array(0) },
};
{
  const c = TERRAIN.coarse;
  c.nx = Math.ceil(2 * GX / c.cell); c.nz = Math.ceil(2 * GZ / c.cell);
  c.max = new Float32Array(c.nx * c.nz).fill(-Infinity);
  for (let j = 0; j < GNZ; j++) for (let i = 0; i < GNX; i++) {
    const x = i * CELL, z = j * CELL, h = HG[j * GNX + i];
    // cada muestra toca las celdas de alrededor (la interpolación llega hasta medio paso)
    for (const ci of [Math.floor((x - CELL) / c.cell), Math.floor((x + CELL) / c.cell)]) for (const cj of [Math.floor((z - CELL) / c.cell), Math.floor((z + CELL) / c.cell)]) {
      if (ci < 0 || cj < 0 || ci >= c.nx || cj >= c.nz) continue;
      const k = cj * c.nx + ci;
      if (h > c.max[k]) c.max[k] = h;
    }
  }
}
