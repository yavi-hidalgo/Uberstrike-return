// Choques con forma: prismas verticales de planta convexa (círculos, octágonos, puentes en diagonal) con el techo
// plano o inclinado (rampas). Los usa Orbital Frontier, donde casi nada está alineado a los ejes. Cada prisma es una
// `Box` corriente (su caja envolvente sirve para la rejilla) con la forma exacta en `poly`.
// El jugador choca como un cilindro: resbala por las paredes en diagonal en vez de engancharse en escalones.
import { PLAYER_HEIGHT, PLAYER_RADIUS } from "./constants";
import type { Box, Material, Poly, Terrain } from "./map";

const EPS = 1e-4;
/** Cuesta más empinada que se sube caminando (altura por metro recorrido, ~50°). */
const CUESTA = 1.2;
/** Altura o plano (a·x + b·z + c). */
export type Altura = number | [number, number, number];

/** Prisma a partir de su planta [x, z, x, z…] (en cualquier sentido) y las alturas de abajo y de arriba. */
export function prisma(planta: number[], lo: Altura, hi: Altura, kind: Material, walkOnly = false): Box {
  let v = planta;
  let area = 0;
  const m = v.length / 2;
  for (let i = 0; i < m; i++) { const j = (i + 1) % m; area += v[i * 2] * v[j * 2 + 1] - v[j * 2] * v[i * 2 + 1]; }
  if (area < 0) { v = []; for (let i = m - 1; i >= 0; i--) v.push(planta[i * 2], planta[i * 2 + 1]); }
  const n = new Float64Array(m * 3);
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  const alto = (h: Altura, x: number, z: number) => (typeof h === "number" ? h : h[0] * x + h[1] * z + h[2]);
  for (let i = 0; i < m; i++) {
    const x = v[i * 2], z = v[i * 2 + 1], j = (i + 1) % m, dx = v[j * 2] - x, dz = v[j * 2 + 1] - z, l = Math.hypot(dx, dz);
    n[i * 3] = dz / l; n[i * 3 + 1] = -dx / l; n[i * 3 + 2] = (dz * x - dx * z) / l;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
    y0 = Math.min(y0, alto(lo, x, z)); y1 = Math.max(y1, alto(hi, x, z));
  }
  const poly: Poly = { v: Float64Array.from(v), n };
  if (typeof hi !== "number") poly.hi = hi;
  if (typeof lo !== "number") poly.lo = lo;
  return { min: [x0, y0, z0], max: [x1, y1, z1], kind, hidden: true, ...(walkOnly ? { walkOnly } : {}), poly };
}

/** Altura del techo sobre (x, z); fuera de la planta, la del borde más cercano. */
export function techo(b: Box, x: number, z: number): number {
  const p = b.poly?.hi;
  if (!p) return b.max[1];
  const h = p[0] * x + p[1] * z + p[2];
  return h > b.max[1] ? b.max[1] : Math.max(h, b.poly!.lo ? b.min[1] : Math.max(b.min[1], minHi(b)));
}
/** Lo más bajo del techo inclinado (se calcula una vez). */
function minHi(b: Box): number {
  const q = b.poly!;
  if (q.minHi === undefined) {
    const h = q.hi!;
    q.minHi = Infinity;
    for (let i = 0; i < q.v.length; i += 2) q.minHi = Math.min(q.minHi, h[0] * q.v[i] + h[1] * q.v[i + 1] + h[2]);
  }
  return q.minHi;
}
/** Altura de la cara de abajo sobre (x, z). */
export function base(b: Box, x: number, z: number): number {
  const p = b.poly?.lo;
  return p ? Math.max(b.min[1], p[0] * x + p[1] * z + p[2]) : b.min[1];
}

/** Hacia dónde empujar (lo deja `hundido`). */
let nx = 0, nz = 0;
/** Cuánto se mete en la planta un círculo de radio `r` (0: no la toca). Deja en `nx`, `nz` la dirección de salida. */
function hundido(b: Box, x: number, z: number, r: number): number {
  if (x + r <= b.min[0] || x - r >= b.max[0] || z + r <= b.min[2] || z - r >= b.max[2]) return 0;
  const { n, v } = b.poly!, m = n.length / 3;
  let best = -Infinity, k = 0;
  for (let i = 0; i < m; i++) {
    const s = n[i * 3] * x + n[i * 3 + 1] * z - n[i * 3 + 2];
    if (s >= r) return 0;
    if (s > best) { best = s; k = i; }
  }
  nx = n[k * 3]; nz = n[k * 3 + 1];
  if (best <= 0) return r - best;
  // fuera del polígono: lo más cercano es el lado o una de sus esquinas
  const ax = v[k * 2], az = v[k * 2 + 1], j = (k + 1) % m, bx = v[j * 2], bz = v[j * 2 + 1];
  const ex = bx - ax, ez = bz - az, t = ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez);
  if (t >= 0 && t <= 1) return r - best;
  const dx = x - (t < 0 ? ax : bx), dz = z - (t < 0 ? az : bz), d = Math.hypot(dx, dz);
  if (d >= r) return 0;
  nx = dx / d; nz = dz / d;
  return r - d;
}

interface Cuerpo { x: number; y: number; z: number; vy: number; onGround: boolean }

/** ¿Cabe de pie con los pies a la altura `y`? */
function cabe(x: number, y: number, z: number, cand: Box[]): boolean {
  for (const b of cand) {
    if (y >= techo(b, x, z) - EPS || y + PLAYER_HEIGHT <= base(b, x, z)) continue;
    if (hundido(b, x, z, PLAYER_RADIUS - 1e-3) > 0) return false;
  }
  return true;
}

/**
 * Mueve al jugador un tick entre prismas: avanza en horizontal a pasos cortos (sube escalones y rampas, resbala por
 * las paredes) y después en vertical. Devuelve la velocidad que queda y si chocó con algo.
 */
export function muevePrismas(s: Cuerpo, vx: number, vz: number, dt: number, wasGround: boolean, cand: Box[], stepUp: number, T?: Terrain): { vx: number; vz: number; bumped: boolean } {
  const R = PLAYER_RADIUS;
  let bumped = false;
  const pasos = Math.max(1, Math.ceil((Math.hypot(vx, vz) * dt) / 0.2)), h = dt / pasos;
  for (let k = 0; k < pasos; k++) {
    const x0 = s.x, y0 = s.y, z0 = s.z;
    s.x += vx * h;
    s.z += vz * h;
    let libre = false;
    for (let it = 0; it < 8 && !libre; it++) {
      libre = true;
      // primero las paredes y después lo que se puede subir: así no estorba una pared junto a un escalón
      for (let fase = 0; fase < 2; fase++) {
        for (const b of cand) {
          const top = techo(b, s.x, s.z);
          if (s.y >= top - EPS || s.y + PLAYER_HEIGHT <= base(b, s.x, s.z)) continue;
          const sube = top - s.y <= stepUp && ((wasGround && s.vy <= 0) || !!b.poly!.hi);
          if (sube !== (fase === 1)) continue;
          const d = hundido(b, s.x, s.z, R);
          if (d <= 0) continue;
          const px = nx, pz = nz;
          if (sube && cabe(s.x, top + EPS, s.z, cand)) {
            s.y = top + EPS;
            if (s.vy < 0) s.vy = 0;
            if (s.vy <= 0) s.onGround = true;
            continue;
          }
          s.x += px * (d + EPS);
          s.z += pz * (d + EPS);
          const vn = vx * px + vz * pz;
          if (vn < 0) { vx -= vn * px; vz -= vn * pz; }
          bumped = true;
          libre = false;
        }
      }
      if (!T || !libre) continue;
      // relieve: las cuestas suaves se suben; las empinadas empujan hacia fuera, como una pared
      const f = T.floor(s.x, s.z, s.y);
      if (s.y >= f - EPS) continue;
      const n = T.normal(s.x, s.z), m = Math.hypot(n[0], n[2]) / n[1];
      if (m <= CUESTA) {
        if (!cabe(s.x, f + EPS, s.z, cand)) { it = 8; libre = false; break; }
        s.y = f;
        if (s.vy <= 0) { s.vy = 0; s.onGround = true; }
        continue;
      }
      const l = Math.hypot(n[0], n[2]), px = n[0] / l, pz = n[2] / l, d = Math.min(0.5, (f - s.y) / m + EPS);
      s.x += px * d;
      s.z += pz * d;
      const vn = vx * px + vz * pz;
      if (vn < 0) { vx -= vn * px; vz -= vn * pz; }
      bumped = true;
      libre = false;
    }
    if (!libre) { s.x = x0; s.y = y0; s.z = z0; vx = vz = 0; break; } // rincón sin salida: se queda donde estaba
  }
  // vertical
  const y0 = s.y;
  s.y += s.vy * dt;
  for (const b of cand) {
    const top = techo(b, s.x, s.z), bot = base(b, s.x, s.z);
    if (s.y >= top || s.y + PLAYER_HEIGHT <= bot || hundido(b, s.x, s.z, R - 1e-3) <= 0) continue;
    if (s.vy <= 0) {
      if (top > y0 + 0.06) continue;
      s.y = top;
      s.onGround = true;
      s.vy = 0;
    } else if (bot >= y0 + PLAYER_HEIGHT - 0.06) {
      s.y = bot - PLAYER_HEIGHT - EPS;
      s.vy = 0;
      bumped = true;
    }
  }
  if (T) {
    const f = T.floor(s.x, s.z, s.y);
    if (s.y <= f) {
      const n = T.normal(s.x, s.z), m = Math.hypot(n[0], n[2]) / n[1];
      if (m <= CUESTA) { s.y = f; if (s.vy <= 0) { s.vy = 0; s.onGround = true; } }
      else {
        // demasiado empinado para quedarse de pie: resbala cuesta abajo; en una grieta sin salida, sí se apoya
        const l = Math.hypot(n[0], n[2]), d = Math.min(0.5, (f - s.y) / m + 0.01), x = s.x + (n[0] / l) * d, z = s.z + (n[2] / l) * d;
        if (T.floor(x, z, s.y) <= s.y + 0.02 && cabe(x, s.y, z, cand)) { s.x = x; s.z = z; if (s.vy < -9) s.vy = -9; }
        else { s.y = f; if (s.vy <= 0) { s.vy = 0; s.onGround = true; } }
      }
    }
  }
  return { vx, vz, bumped };
}

/** Suelo más alto bajo los pies, sin pasar de `y` ni bajar de `y - alcance` (-Infinity si no hay). */
export function sueloPrismas(x: number, y: number, z: number, cand: Box[], alcance: number, T?: Terrain): number {
  let f = -Infinity;
  if (T) { const h = T.floor(x, z, y); if (h <= y + EPS && h >= y - alcance) f = h; }
  for (const b of cand) {
    const top = techo(b, x, z);
    if (top > y + EPS || top < y - alcance || top <= f) continue;
    if (hundido(b, x, z, PLAYER_RADIUS - 1e-3) > 0) f = top;
  }
  return f;
}

/** Normal de la cara que tocó el último `rayPrisma`. */
export const golpe: [number, number, number] = [0, 1, 0];

/** Distancia del rayo al prisma (0 si empieza dentro, Infinity si no lo toca). Deja la normal en `golpe`. */
export function rayPrisma(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, b: Box): number {
  const q = b.poly!, n = q.n;
  let t0 = 0, t1 = Infinity, gx = 0, gy = 0, gz = 0;
  /** Recorta con el semiespacio a·x + b·y + c·z <= d. */
  const corta = (a: number, bb: number, c: number, d: number): boolean => {
    const s = a * ox + bb * oy + c * oz - d, v = a * dx + bb * dy + c * dz;
    if (Math.abs(v) < 1e-12) return s <= 0;
    const t = -s / v;
    if (v < 0) { if (t > t0) { t0 = t; gx = a; gy = bb; gz = c; } } else if (t < t1) t1 = t;
    return t0 <= t1;
  };
  if (!(q.hi ? corta(-q.hi[0], 1, -q.hi[1], q.hi[2]) : corta(0, 1, 0, b.max[1]))) return Infinity;
  if (!(q.lo ? corta(q.lo[0], -1, q.lo[1], -q.lo[2]) : corta(0, -1, 0, -b.min[1]))) return Infinity;
  for (let i = 0; i < n.length; i += 3) if (!corta(n[i], 0, n[i + 1], n[i + 2])) return Infinity;
  if (t1 < 0) return Infinity;
  const l = Math.hypot(gx, gy, gz) || 1;
  golpe[0] = gx / l; golpe[1] = l === 1 && !gx && !gy && !gz ? 1 : gy / l; golpe[2] = gz / l;
  return t0;
}

/** ¿El punto (x, z) está dentro de la planta, con margen `r`? */
export function enPlanta(b: Box, x: number, z: number, r = 0): boolean {
  const n = b.poly!.n;
  for (let i = 0; i < n.length; i += 3) if (n[i] * x + n[i + 1] * z - n[i + 2] > r) return false;
  return true;
}

/**
 * Cuánto se mete una esfera en el prisma (0: no lo toca) y hacia dónde sale (en `out`). La usan los cuerpos que caen:
 * sale por la cara más cercana, sin redondear las aristas.
 */
export function esferaEnPrisma(b: Box, x: number, y: number, z: number, r: number, out: [number, number, number]): number {
  if (x + r <= b.min[0] || x - r >= b.max[0] || z + r <= b.min[2] || z - r >= b.max[2] || y + r <= b.min[1] || y - r >= b.max[1]) return 0;
  const { n, hi } = b.poly!, m = n.length / 3;
  let best = -Infinity;
  for (let i = 0; i < m; i++) {
    const s = n[i * 3] * x + n[i * 3 + 1] * z - n[i * 3 + 2];
    if (s >= r) return 0;
    if (s > best) { best = s; out[0] = n[i * 3]; out[1] = 0; out[2] = n[i * 3 + 1]; }
  }
  const l = hi ? 1 / Math.hypot(hi[0], 1, hi[1]) : 1, arriba = (y - techo(b, x, z)) * l, abajo = base(b, x, z) - y;
  if (arriba >= r || abajo >= r) return 0;
  if (arriba > best) { best = arriba; out[0] = hi ? -hi[0] * l : 0; out[1] = l; out[2] = hi ? -hi[1] * l : 0; }
  if (abajo > best) { best = abajo; out[0] = 0; out[1] = -1; out[2] = 0; }
  return r - best;
}
