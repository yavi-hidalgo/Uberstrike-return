// Mapa «Selva Profunda»: una selva tropical enorme con las ruinas de una instalación tecnológica, para dos equipos de seis.
// Cinco zonas: A (base roja, al oeste), B (base azul, al este), C (gran complejo del norte, en lo alto), D (templo
// hundido en raíces, al suroeste) y E (círculo de monolitos entre rocas, al sureste). Los equipos aparecen solo en A y
// en B; C, D y E empiezan sin dueño. Tres rutas principales (alta, central y baja), senderos, puentes, túneles y ríos
// que se cruzan a pie.
//
// El relieve, el agua y los choques (maps/selva.json) salen del mismo generador que dibuja el escenario, así lo que se
// ve y lo que choca coinciden. Ocupan bastante: se cargan solo al entrar en este mapa (`carga`), y el servidor al
// arrancar.
//
// Medidas en metros. x: oeste (−) a este (+); z: norte (−) a sur (+). Altura del diseño + Y0.
import type { Box, Equipo, Material, Pickup, SpawnPoint, Terrain, Zona } from "./map";
import { prisma, type Altura } from "./prismas";

export const Y0 = 10;
export const BOUNDS = { minX: -181, maxX: 181, minZ: -119, maxZ: 129 };

export const ZONAS: Zona[] = [
  { id: "A", x: -150, y: Y0 + 9, z: -4, r: 11.2, inicio: 0 },
  { id: "B", x: 142, y: Y0 + 9, z: -14, r: 11.2, inicio: 1 },
  { id: "C", x: 0, y: Y0 + 17, z: -78, r: 14, inicio: null },
  { id: "D", x: -90, y: Y0 + 4, z: 80, r: 10.4, inicio: null },
  { id: "E", x: 106, y: Y0 + 9, z: 92, r: 11.2, inicio: null },
];

/** Detrás de cada base, entre la plataforma y el muro de la fortaleza: centro, hacia dónde queda la espalda y equipo. */
const ESPALDA: [number, number, number, Equipo][] = [[-150, -4, Math.PI, 0], [142, -14, -0.33, 1]];
/** Cada equipo aparece solo en su base, mirando hacia la plataforma (la altura se completa al cargar el relieve). */
export const SPAWNS: SpawnPoint[] = ESPALDA.flatMap(([x, z, a, equipo]) => [0.1, -0.1, 0.28, -0.28, 0.46, -0.46, 0.64, -0.64].map((d) => {
  const px = x + 19.7 * Math.cos(a + d), pz = z + 19.7 * Math.sin(a + d);
  return { x: px, y: Y0 + 8, z: pz, yaw: Math.atan2(px - x, pz - z), equipo };
}));

/** Botiquines: [x, z, vida]. Cada lado tiene los mismos, a la misma distancia de su base. */
const KITS: [number, number, number][] = [
  [4, 114, 50], [0, -87, 50],
  [-108, -49, 30], [109, -57, 30], [-52, -12, 30], [54, -18, 30], [-137, 50, 30], [145, 36, 30], [-54, 116, 30], [62, 117, 30], [-103, 43, 30], [104, 46, 30],
];
export const PICKUPS: Pickup[] = KITS.map(([x, z, amount], i) => ({ id: i + 1, type: "health" as const, x, y: Y0, z, amount, respawnMs: amount === 50 ? 20000 : 15000 }));

interface Datos { x0: number; z0: number; nx: number; nz: number; h: string; agua: string; camino: string; n: number; ch: string }
const KINDS: Material[] = ["concrete", "rock", "wood", "metal", "crate", "invisible"];

/** Lee enteros guardados con 7 bits por byte (los pares son positivos y los impares negativos). */
function lector(s: string) {
  const b = atob(s);
  let i = 0;
  return {
    byte: () => b.charCodeAt(i++),
    num() {
      let v = 0, k = 1;
      for (;;) { const c = b.charCodeAt(i++); v += (c & 127) * k; if (c < 128) break; k *= 128; }
      return v & 1 ? -(v + 1) / 2 : v / 2;
    },
  };
}

/** Choques del mapa (vacío hasta que se carga). */
export const BOXES: Box[] = [];
let H = new Float32Array(4), NX = 2, NZ = 2, X0 = -1, Z0 = -1, AGUA: Uint8Array = new Uint8Array(1), CAMINO: Uint8Array = new Uint8Array(1), AX = 1, AZ = 1;

/** Altura del suelo (entre las cuatro esquinas de la rejilla de 1 m). */
export function alturaSelva(x: number, z: number): number {
  const u = Math.min(NX - 1.0001, Math.max(0, x - X0)), v = Math.min(NZ - 1.0001, Math.max(0, z - Z0)), i = Math.floor(u), j = Math.floor(v), f = u - i, g = v - j, k = j * NX + i;
  return (H[k] * (1 - f) + H[k + 1] * f) * (1 - g) + (H[k + NX] * (1 - f) + H[k + NX + 1] * f) * g;
}
/** Nivel del agua del río en (x, z), o −Infinity si ahí no hay. */
export function aguaSelva(x: number, z: number): number {
  const i = Math.round((x - X0) / 2), j = Math.round((z - Z0) / 2), a = i < 0 || j < 0 || i >= AX || j >= AZ ? 0 : AGUA[j * AX + i];
  return a ? a / 5 : -Infinity;
}
/** ¿Pasa por ahí un camino o una plataforma? */
export function caminoSelva(x: number, z: number): boolean {
  const i = Math.round((x - X0) / 2), j = Math.round((z - Z0) / 2);
  return i >= 0 && j >= 0 && i < AX && j < AZ && CAMINO[j * AX + i] === 1;
}

const GRUESO = 4;
export const RELIEVE: Terrain = {
  water: -Infinity, // nadie nada: los ríos se cruzan a pie
  prismas: true,
  vado: aguaSelva,
  camino: caminoSelva,
  floor: alturaSelva,
  ceil: () => Infinity,
  solid: (x, y, z) => y < alturaSelva(x, z),
  normal(x, z) {
    const a = alturaSelva(x - 0.5, z) - alturaSelva(x + 0.5, z), b = alturaSelva(x, z - 0.5) - alturaSelva(x, z + 0.5), l = Math.hypot(a, 1, b);
    return [a / l, 1 / l, b / l];
  },
  coarse: { x0: -196, z0: -136, cell: GRUESO, nx: 1, nz: 1, max: new Float32Array(1) },
};

/** Alturas de la rejilla, para dibujar el terreno. */
export function rejillaSelva() { return { h: H, nx: NX, nz: NZ, x0: X0, z0: Z0 }; }

function corridas(s: string, n: number): Uint8Array {
  const r = lector(s), a = new Uint8Array(n);
  for (let i = 0; i < n;) { const v = r.byte(), k = r.num(); a.fill(v, i, i + k); i += k; }
  return a;
}

let lista = false;
/** Rellena el relieve y los choques (una sola vez). */
export function llena(d: Datos) {
  if (lista) return;
  lista = true;
  NX = d.nx; NZ = d.nz; X0 = d.x0; Z0 = d.z0;
  const r = lector(d.h), q = new Int32Array(NX * NZ);
  H = new Float32Array(NX * NZ);
  for (let j = 0, k = 0; j < NZ; j++) for (let i = 0; i < NX; i++, k++) {
    q[k] = r.num() + (j ? (i ? q[k - 1] + q[k - NX] - q[k - NX - 1] : q[k - NX]) : i ? q[k - 1] : 0);
    H[k] = q[k] / 50;
  }
  AX = Math.ceil(NX / 2); AZ = Math.ceil(NZ / 2);
  AGUA = corridas(d.agua, AX * AZ);
  CAMINO = corridas(d.camino, AX * AZ);
  const c = RELIEVE.coarse;
  c.x0 = X0; c.z0 = Z0; c.nx = Math.ceil((NX - 1) / GRUESO); c.nz = Math.ceil((NZ - 1) / GRUESO);
  c.max = new Float32Array(c.nx * c.nz).fill(-Infinity);
  for (let j = 0; j < c.nz; j++) for (let i = 0; i < c.nx; i++) for (let b = 0; b <= GRUESO; b++) for (let a = 0; a <= GRUESO; a++) {
    const h = H[Math.min(NZ - 1, j * GRUESO + b) * NX + Math.min(NX - 1, i * GRUESO + a)];
    if (h > c.max[j * c.nx + i]) c.max[j * c.nx + i] = h;
  }
  const s = lector(d.ch);
  for (let k = 0; k < d.n; k++) {
    const t = s.num(), m = s.num(), v: number[] = [s.num(), s.num()];
    for (let i = 1; i < m; i++) { v.push(v[i * 2 - 2] + s.num(), v[i * 2 - 1] + s.num()); }
    const alt = (inclinada: number): Altura => {
      if (!inclinada) return s.num() / 100;
      const y: number[] = [];
      for (let i = 0; i < m; i++) y.push(s.num() / 100);
      return plano(v, y);
    };
    const lo = alt(t & 16), hi = alt(t & 32);
    BOXES.push(prisma(v.map((a) => a / 100), lo, hi, KINDS[t & 7], !!(t & 8)));
  }
  for (const p of [...SPAWNS, ...PICKUPS]) p.y = apoyo(p.x, p.z);
}
/** Altura a la que se apoya algo en (x, z): la plataforma o, si no hay, el suelo. */
function apoyo(x: number, z: number): number {
  const en = ZONAS.find((q) => Math.hypot(q.x - x, q.z - z) < q.r);
  return Math.max(alturaSelva(x, z), en ? en.y : -Infinity);
}
/** Plano a·x + b·z + c que mejor pasa por las alturas de los vértices (la planta viene en centímetros). */
function plano(v: number[], y: number[]): [number, number, number] {
  const n = y.length;
  let mx = 0, mz = 0, my = 0;
  for (let i = 0; i < n; i++) { mx += v[i * 2] / 100 / n; mz += v[i * 2 + 1] / 100 / n; my += y[i] / n; }
  let xx = 0, xz = 0, zz = 0, xy = 0, zy = 0;
  for (let i = 0; i < n; i++) { const a = v[i * 2] / 100 - mx, b = v[i * 2 + 1] / 100 - mz, c = y[i] - my; xx += a * a; xz += a * b; zz += b * b; xy += a * c; zy += b * c; }
  const det = xx * zz - xz * xz, a = (xy * zz - zy * xz) / det, b = (zy * xx - xy * xz) / det;
  return [a, b, my - a * mx - b * mz];
}

export async function carga() {
  const m = await import("./maps/selva.json");
  llena(((m as { default?: unknown }).default ?? m) as Datos);
}
