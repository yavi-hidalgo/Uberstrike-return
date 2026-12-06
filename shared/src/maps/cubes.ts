// Mapa «Valle Cúbico»: un valle hecho de bloques de 1 m (estilo voxel), de día. Diseño propio:
//  - en el centro, una isla rodeada por un foso con un templo escalonado (túnel y cámara por dentro,
//    azotea y una plataforma alta encima);
//  - un río que sale del foso hacia el este y el oeste, con puentes de madera y piedras para salir del agua;
//  - dos fuertes enfrentados (rojo al norte, azul al sur) con muralla transitable, torres y torreón;
//  - colinas escalonadas con una mina por dentro y campos con ruinas y árboles;
//  - fuera del área de juego, montañas de bloques que cierran el valle.
// Es simétrico respecto al centro (girado 180°): nadie empieza con ventaja.
//
// Todo sale de una rejilla de bloques que se genera igual en el servidor y en el cliente:
//  - el servidor solo usa las cajas de colisión (bloques sólidos fusionados en cajas grandes);
//  - el cliente dibuja las caras visibles de los bloques, también las del paisaje de fuera.
// Un bloque (x, y, z) ocupa de x a x+1, de y a y+1 y de z a z+1 (metros). El suelo del valle es la
// capa y = 0, así que se camina a 1 m de altura; el fondo del río está en y = 0.
import type { Box, Material, Pickup, SpawnPoint } from "../map";

export const BLOCK = {
  AIR: 0, GRASS: 1, DIRT: 2, STONE: 3, COBBLE: 4, STONEBRICK: 5, PLANKS: 6, LOG: 7, LEAVES: 8,
  SAND: 9, GRAVEL: 10, BRICK: 11, GLOW: 12, ORE: 13, RED: 14, BLUE: 15, SNOW: 16, WATER: 17,
  SLAB_STONE: 18, SLAB_PLANKS: 19, MOSSY: 20,
} as const;

/** Por bloque: si choca, si es medio bloque (losa, la mitad de abajo) y qué efecto hace un disparo. */
export const BLOCK_INFO: { solid: boolean; half?: boolean; kind: Material }[] = [
  { solid: false, kind: "invisible" }, // aire
  { solid: true, kind: "ground" }, // césped
  { solid: true, kind: "ground" }, // tierra
  { solid: true, kind: "rock" }, // piedra
  { solid: true, kind: "rock" }, // adoquín
  { solid: true, kind: "concrete" }, // piedra tallada
  { solid: true, kind: "wood" }, // tablones
  { solid: true, kind: "wood" }, // tronco
  { solid: true, kind: "wood" }, // hojas
  { solid: true, kind: "ground" }, // arena
  { solid: true, kind: "ground" }, // grava
  { solid: true, kind: "concrete" }, // ladrillo
  { solid: true, kind: "concrete" }, // lámpara
  { solid: true, kind: "rock" }, // mineral
  { solid: true, kind: "crate" }, // tela roja
  { solid: true, kind: "crate" }, // tela azul
  { solid: true, kind: "ground" }, // nieve
  { solid: false, kind: "invisible" }, // agua
  { solid: true, half: true, kind: "rock" }, // losa de piedra
  { solid: true, half: true, kind: "wood" }, // losa de madera
  { solid: true, kind: "rock" }, // piedra con musgo
];

/** Medio lado del área de juego (m): se juega de -36 a 36 en x y en z. */
export const PLAY_HALF = 36;
/** Altura de la superficie del agua (el bloque de agua va de 0 a 1, pero se ve un poco más bajo). */
export const WATER_LEVEL = 0.82;

export class VoxelGrid {
  readonly data: Uint8Array;
  constructor(readonly x0: number, readonly y0: number, readonly z0: number, readonly nx: number, readonly ny: number, readonly nz: number) {
    this.data = new Uint8Array(nx * ny * nz);
  }
  inside(x: number, y: number, z: number): boolean {
    return x >= this.x0 && x < this.x0 + this.nx && y >= this.y0 && y < this.y0 + this.ny && z >= this.z0 && z < this.z0 + this.nz;
  }
  index(x: number, y: number, z: number): number {
    return ((y - this.y0) * this.nz + (z - this.z0)) * this.nx + (x - this.x0);
  }
  get(x: number, y: number, z: number): number {
    return this.inside(x, y, z) ? this.data[this.index(x, y, z)] : BLOCK.AIR;
  }
  set(x: number, y: number, z: number, b: number) {
    if (this.inside(x, y, z)) this.data[this.index(x, y, z)] = b;
  }
}

// ---------- Ruido determinista (para las montañas de fuera) ----------

function hash2(x: number, z: number): number {
  let h = Math.imul(x | 0, 374761393) + Math.imul(z | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function noise2(x: number, z: number): number {
  const xi = Math.floor(x), zi = Math.floor(z);
  const fx = x - xi, fz = z - zi;
  const sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz);
  const a = hash2(xi, zi), b = hash2(xi + 1, zi), c = hash2(xi, zi + 1), d = hash2(xi + 1, zi + 1);
  return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz;
}
function fbm(x: number, z: number): number {
  return noise2(x, z) * 0.55 + noise2(x * 2.1 + 17, z * 2.1 - 9) * 0.3 + noise2(x * 4.3 - 31, z * 4.3 + 5) * 0.15;
}

// ---------- Río ----------

/** Centro del cauce en z para la columna de centro cx (serpentea fuera del foso; simétrico respecto al centro). */
function riverOffset(cx: number): number {
  const a = Math.abs(cx);
  return a < 16 ? 0 : Math.sign(cx) * Math.round(2 * Math.sin((a - 16) * 0.15));
}
/** ¿Hay agua en la columna (x, z)? Foso de 3 bloques alrededor de la isla y cauce de 4 hacia el este y el oeste. */
function isWater(x: number, z: number): boolean {
  const cx = x + 0.5, cz = z + 0.5;
  const c = Math.max(Math.abs(cx), Math.abs(cz));
  if (c > 10 && c < 13) return true;
  return Math.abs(cx) > 13 && Math.abs(cz - riverOffset(cx)) < 2;
}
/** Distancia (en bloques) del borde del cauce, para el valle del río fuera del área de juego. */
function riverBankDist(x: number, z: number): number {
  return Math.abs(z + 0.5 - riverOffset(x + 0.5)) - 2;
}

// ---------- Construcción ----------

type Painter = {
  set(x: number, y: number, z: number, b: number): void;
  fill(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, b: number): void;
  get(x: number, y: number, z: number): number;
  /** Coordenadas reales de un bloque (para puntos de aparición y botiquines). */
  at(x: number, z: number): [number, number];
};

/** Pinta en la rejilla con la simetría de la mitad: s = 1 tal cual, s = -1 girado 180° (x → -x-1, z → -z-1). */
function painter(g: VoxelGrid, s: 1 | -1): Painter {
  const t = (v: number) => (s === 1 ? v : -v - 1);
  return {
    set: (x, y, z, b) => g.set(t(x), y, t(z), b),
    get: (x, y, z) => g.get(t(x), y, t(z)),
    fill(x0, y0, z0, x1, y1, z1, b) {
      const ax = Math.min(t(x0), t(x1)), bx = Math.max(t(x0), t(x1));
      const az = Math.min(t(z0), t(z1)), bz = Math.max(t(z0), t(z1));
      for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++)
        for (let z = az; z <= bz; z++) for (let x = ax; x <= bx; x++) g.set(x, y, z, b);
    },
    at: (x, z) => [t(x) + 0.5, t(z) + 0.5],
  };
}

/** Árbol: tronco de `h` bloques desde el suelo `gy` y copa redondeada (deja 2 m libres debajo). */
function tree(g: VoxelGrid, x: number, z: number, gy: number, h = 4) {
  for (let y = gy; y < gy + h; y++) g.set(x, y, z, BLOCK.LOG);
  const leaf = (lx: number, ly: number, lz: number) => { if (g.get(lx, ly, lz) === BLOCK.AIR) g.set(lx, ly, lz, BLOCK.LEAVES); };
  for (let dy = 0; dy < 2; dy++) {
    const y = gy + h - 2 + dy;
    for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) {
      const corner = Math.abs(dx) === 2 && Math.abs(dz) === 2;
      if (corner && (dy === 0 || hash2(x * 7 + dx, z * 13 + dz) < 0.6)) continue;
      leaf(x + dx, y, z + dz);
    }
  }
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) leaf(x + dx, gy + h, z + dz);
  for (const [dx, dz] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) leaf(x + dx, gy + h + 1, z + dz);
}

/** Suelo y montañas: el valle (césped a 1 m), el río y, fuera del área de juego, laderas que suben. */
function terrain(g: VoxelGrid) {
  const B = BLOCK;
  for (let z = g.z0; z < g.z0 + g.nz; z++) for (let x = g.x0; x < g.x0 + g.nx; x++) {
    const cx = x + 0.5, cz = z + 0.5;
    const d = Math.max(Math.abs(cx), Math.abs(cz)) - PLAY_HALF; // > 0: fuera del área de juego
    g.set(x, -2, z, B.STONE);
    if (isWater(x, z)) {
      g.set(x, -1, z, B.SAND);
      g.set(x, 0, z, B.WATER);
      continue;
    }
    g.set(x, -1, z, B.DIRT);
    let h = 1; // alto de la columna en bloques (la cima está en y = h)
    if (d > 0) {
      h = Math.round(3 + d * 0.62 + (fbm(x * 0.07, z * 0.07) - 0.5) * 7);
      if (d < 3) h = Math.max(h, 3); // borde claro: un escalón alto donde termina el valle
      const bank = riverBankDist(x, z);
      if (Math.abs(x + 0.5) > PLAY_HALF && bank < 9) h = Math.min(h, 1 + Math.floor(bank * 0.8)); // el río sale por un valle
      h = Math.max(1, Math.min(21, h));
    }
    for (let y = 0; y < h; y++) {
      const top = y === h - 1;
      g.set(x, y, z, top ? (h >= 16 ? B.SNOW : B.GRASS) : y >= h - 3 ? B.DIRT : B.STONE);
    }
  }
  // Árboles sueltos en las laderas de fuera (solo donde el terreno es suave)
  for (let z = g.z0 + 3; z < g.z0 + g.nz - 3; z += 1) for (let x = g.x0 + 3; x < g.x0 + g.nx - 3; x += 1) {
    const d = Math.max(Math.abs(x + 0.5), Math.abs(z + 0.5)) - PLAY_HALF;
    if (d < 4 || hash2(x * 3 + 11, z * 5 - 7) > 0.03) continue;
    const top = columnTop(g, x, z);
    if (top < 2 || top > 13 || g.get(x, top - 1, z) !== BLOCK.GRASS) continue;
    if ([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => Math.abs(columnTop(g, x + dx, z + dz) - top) > 1)) continue;
    tree(g, x, z, top, 4 + Math.floor(hash2(x, z) * 2));
  }
}

/** Altura de la cima de una columna (primer hueco desde arriba). */
function columnTop(g: VoxelGrid, x: number, z: number): number {
  for (let y = g.y0 + g.ny - 1; y >= g.y0; y--) {
    const b = g.get(x, y, z);
    if (b !== BLOCK.AIR && b !== BLOCK.LEAVES && b !== BLOCK.LOG) return y + 1;
  }
  return g.y0;
}

/** Templo escalonado en la isla: base de 3 m con túnel y cámara, azotea almenada y plataforma alta. */
function temple(g: VoxelGrid) {
  const B = BLOCK;
  const p = painter(g, 1);
  p.fill(-6, 1, -6, 5, 3, 5, B.STONEBRICK);
  p.fill(-6, 1, -1, 5, 2, 0, B.AIR); // túnel este-oeste
  p.fill(-2, 1, -2, 1, 2, 1, B.AIR); // cámara central
  p.fill(-1, 3, -1, 0, 3, 0, B.GLOW); // lámpara en el techo de la cámara
  // Almenas en el borde de la azotea
  for (let i = -6; i <= 5; i++) for (const [x, z] of [[i, -6], [i, 5], [-6, i], [5, i]]) {
    if ((x + z) % 2 === 0 && !(x >= -1 && x <= 0)) p.set(x, 4, z, B.STONEBRICK);
  }
  // Plataforma alta con pilares (lámpara encima)
  p.fill(-3, 4, -3, 2, 4, 2, B.STONEBRICK);
  for (const [x, z] of [[-3, -3], [2, -3], [-3, 2], [2, 2]]) { p.fill(x, 5, z, x, 6, z, B.STONEBRICK); p.set(x, 7, z, B.GLOW); }
  for (const s of [1, -1] as const) {
    const q = painter(g, s);
    // Escalera norte (y la sur, girada): de la isla (1 m) a la azotea (4 m), medio metro por escalón
    q.fill(-1, 1, -10, 0, 1, -10, B.SLAB_STONE);
    q.fill(-1, 1, -9, 0, 1, -9, B.STONEBRICK);
    q.fill(-1, 1, -8, 0, 1, -8, B.STONEBRICK); q.fill(-1, 2, -8, 0, 2, -8, B.SLAB_STONE);
    q.fill(-1, 1, -7, 0, 2, -7, B.STONEBRICK);
    q.fill(-1, 3, -6, 0, 3, -6, B.SLAB_STONE); // el primer escalón dentro de la base
    q.fill(-1, 4, -4, 0, 4, -4, B.SLAB_STONE); // y uno para subir a la plataforma alta
  }
}

/** Fuerte (norte con s = 1, sur con s = -1): muralla con adarve, torres, torreón y estandartes. */
function fort(g: VoxelGrid, s: 1 | -1, banner: number) {
  const B = BLOCK;
  const p = painter(g, s);
  p.fill(-11, 0, -35, 10, 0, -26, B.GRAVEL); // patio
  // Muralla delantera de 2 de grosor (se camina por encima) con puerta y almenas
  p.fill(-12, 1, -25, 11, 3, -24, B.COBBLE);
  p.fill(-2, 1, -25, 1, 2, -24, B.AIR);
  for (let x = -12; x <= 11; x++) if (x % 2 === 0) p.set(x, 4, -24, B.COBBLE);
  // Laterales y trasera, con puertas laterales
  p.fill(-12, 1, -36, -12, 3, -26, B.COBBLE);
  p.fill(11, 1, -36, 11, 3, -26, B.COBBLE);
  p.fill(-12, 1, -36, 11, 3, -36, B.COBBLE);
  p.fill(-12, 1, -31, -12, 2, -30, B.AIR);
  p.fill(11, 1, -31, 11, 2, -30, B.AIR);
  // Escaleras de madera por dentro de la muralla delantera (medio metro por escalón)
  for (const dir of [1, -1]) {
    const x = (k: number) => (dir === 1 ? -11 + k : 10 - k);
    p.set(x(0), 1, -26, B.SLAB_PLANKS);
    p.set(x(1), 1, -26, B.PLANKS);
    p.set(x(2), 1, -26, B.PLANKS); p.set(x(2), 2, -26, B.SLAB_PLANKS);
    p.fill(x(3), 1, -26, x(3), 2, -26, B.PLANKS);
    p.fill(x(4), 1, -26, x(4), 2, -26, B.PLANKS); p.set(x(4), 3, -26, B.SLAB_PLANKS);
    p.fill(x(5), 1, -26, x(5), 3, -26, B.PLANKS);
  }
  // Torres en las esquinas delanteras (se sube desde el adarve con un escalón)
  for (const [x0, step, outerX] of [[-13, -10, -13], [10, 9, 12]]) {
    p.fill(x0, 1, -26, x0 + 2, 4, -24, B.COBBLE);
    p.set(step, 4, -25, B.SLAB_STONE);
    for (let i = 0; i < 3; i++) {
      if (i % 2 === 0) p.set(x0 + i, 5, -24, B.COBBLE);
      if (i % 2 === 0) p.set(outerX, 5, -26 + i, B.COBBLE);
    }
    p.set(outerX, 5, -24, B.GLOW); // farol en la esquina
  }
  // Estandartes del color del fuerte en la cara de fuera de la muralla
  p.fill(-7, 2, -24, -6, 3, -24, banner);
  p.fill(5, 2, -24, 6, 3, -24, banner);
  // Torreón de ladrillo contra la muralla trasera: puerta, ventanas, techo de madera y lámpara
  p.fill(-5, 1, -35, 4, 3, -31, B.BRICK);
  p.fill(-4, 1, -34, 3, 3, -32, B.AIR);
  p.fill(-5, 4, -35, 4, 4, -31, B.PLANKS);
  p.fill(-1, 4, -33, 0, 4, -33, B.GLOW);
  p.fill(-1, 1, -31, 0, 2, -31, B.AIR);
  p.set(-4, 2, -31, B.AIR); p.set(3, 2, -31, B.AIR);
  p.fill(-5, 1, -31, -5, 3, -31, B.LOG); p.fill(4, 1, -31, 4, 3, -31, B.LOG);
  // Cajas en el patio
  p.fill(-9, 1, -28, -8, 1, -28, B.PLANKS); p.set(-9, 2, -28, B.PLANKS);
  p.fill(6, 1, -34, 7, 1, -33, B.PLANKS);
  p.set(-10, 1, -34, B.PLANKS);
}

/** Colina escalonada (noroeste; la del sureste es la misma girada) con una mina dentro. */
function hill(g: VoxelGrid, s: 1 | -1) {
  const B = BLOCK;
  const p = painter(g, s);
  const level = (x0: number, z0: number, x1: number, z1: number, top: number) => {
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      const corner = (x === x0 || x === x1) && (z === z0 || z === z1);
      if (corner && top === 2) continue; // esquinas redondeadas abajo
      for (let y = 1; y < top; y++) p.set(x, y, z, y === top - 1 ? B.GRASS : y >= top - 2 ? B.DIRT : B.STONE);
    }
  };
  level(-36, -21, -20, -8, 2);
  level(-36, -20, -24, -10, 4);
  level(-36, -19, -28, -12, 5);
  // Rampa de escalones: suelo → nivel 1 → nivel 2 → cima
  p.fill(-19, 1, -19, -19, 1, -18, B.SLAB_STONE);
  p.fill(-21, 2, -19, -21, 2, -18, B.SLAB_STONE);
  p.fill(-22, 2, -19, -22, 2, -18, B.COBBLE);
  p.fill(-23, 2, -19, -23, 2, -18, B.COBBLE); p.fill(-23, 3, -19, -23, 3, -18, B.SLAB_STONE);
  p.fill(-27, 4, -19, -27, 4, -18, B.SLAB_STONE);
  // Mina: sala bajo la cima, galería hacia el este (sale en una trinchera) y otra hacia el norte
  p.fill(-34, 1, -18, -29, 3, -13, B.AIR);
  p.fill(-28, 1, -14, -20, 2, -13, B.AIR);
  p.fill(-32, 1, -22, -31, 2, -19, B.AIR);
  // Vigas de madera en el techo de las galerías y lámparas
  p.fill(-26, 3, -14, -26, 3, -13, B.PLANKS);
  p.fill(-32, 3, -20, -31, 3, -20, B.PLANKS);
  p.set(-32, 4, -16, B.GLOW); p.set(-31, 4, -15, B.GLOW);
  p.fill(-28, 3, -14, -28, 3, -13, B.GLOW);
  // Vetas de mineral en las paredes de la sala
  for (const [x, y, z] of [[-35, 2, -16], [-35, 1, -14], [-33, 3, -19], [-30, 2, -19], [-34, 2, -12], [-29, 1, -12], [-28, 2, -17]]) {
    if (p.get(x, y, z) !== B.AIR) p.set(x, y, z, B.ORE);
  }
  // Pilares de tronco en las esquinas de la sala
  for (const [x, z] of [[-34, -18], [-29, -18], [-34, -13]]) p.fill(x, 1, z, x, 3, z, B.LOG);
}

/** Campo del noreste (y suroeste): ruinas, muretes, cajas y árboles. */
function field(g: VoxelGrid, s: 1 | -1) {
  const B = BLOCK;
  const p = painter(g, s);
  // Casa en ruinas sin techo
  p.fill(26, 1, -20, 31, 2, -15, B.MOSSY);
  p.fill(27, 1, -19, 30, 2, -16, B.AIR);
  p.fill(28, 1, -15, 29, 2, -15, B.AIR); // puerta
  for (const [x, y, z] of [[31, 2, -18], [26, 2, -17], [30, 2, -20], [27, 2, -15]]) p.set(x, y, z, B.AIR);
  for (const [x, z] of [[26, -20], [31, -20], [26, -15]]) p.set(x, 3, z, B.COBBLE);
  // Murete en L
  p.fill(17, 1, -12, 21, 2, -12, B.COBBLE);
  p.set(19, 2, -12, B.AIR);
  p.fill(21, 1, -16, 21, 1, -13, B.COBBLE);
  p.set(21, 2, -14, B.MOSSY);
  // Cajas
  p.fill(32, 1, -9, 33, 1, -9, B.PLANKS); p.set(33, 2, -9, B.PLANKS);
  p.set(16, 1, -21, B.PLANKS); p.set(16, 2, -21, B.PLANKS); p.set(17, 1, -21, B.PLANKS);
  // Muretes bajos entre el fuerte y el foso, y camino de grava del portón al puente
  p.fill(-9, 1, -18, -6, 1, -18, B.STONEBRICK);
  p.fill(5, 1, -20, 8, 1, -20, B.STONEBRICK);
  p.fill(-2, 0, -23, 1, 0, -14, B.GRAVEL);
}

/** Puentes y salidas del agua de una mitad. */
function crossings(g: VoxelGrid, s: 1 | -1) {
  const B = BLOCK;
  const p = painter(g, s);
  // Puente norte a la isla (tablones a ras del suelo)
  p.fill(-2, 0, -13, 1, 0, -11, B.PLANKS);
  for (const x of [-3, 2]) { p.set(x, 1, -14, B.LOG); p.set(x, 1, -10, B.LOG); }
  // Puente sobre el río del oeste
  let zMin = 99, zMax = -99;
  for (let x = -26; x <= -23; x++) for (let z = -10; z <= 6; z++) {
    if (p.get(x, 0, z) === B.WATER) { p.set(x, 0, z, B.PLANKS); zMin = Math.min(zMin, z); zMax = Math.max(zMax, z); }
  }
  for (const x of [-27, -22]) { p.set(x, 1, zMin - 1, B.LOG); p.set(x, 1, zMax + 1, B.LOG); }
  // Piedras para salir del foso hacia el oeste
  p.fill(-13, 0, -6, -13, 0, -5, B.SLAB_STONE);
  p.fill(-11, 0, -6, -11, 0, -5, B.SLAB_STONE);
  // Escalones de piedra en la orilla norte del río, cada pocos metros
  for (let x = -34; x <= -15; x += 6) {
    if (x >= -27 && x <= -22) continue;
    for (let z = -10; z <= 4; z++) if (p.get(x, 0, z) === B.WATER) { p.set(x, 0, z, B.SLAB_STONE); break; }
  }
  // Rejas de troncos donde el río sale del valle
  for (let z = -10; z <= 6; z++) if (p.get(-36, 0, z) === B.WATER && z % 2 === 0) p.set(-36, 0, z, B.LOG);
}

/** Arena en las orillas y tierra debajo de lo construido. */
function finish(g: VoxelGrid) {
  const B = BLOCK;
  for (let z = g.z0; z < g.z0 + g.nz; z++) for (let x = g.x0; x < g.x0 + g.nx; x++) {
    for (let y = 0; y < g.y0 + g.ny - 1; y++) {
      const b = g.get(x, y, z);
      if (b !== B.GRASS && b !== B.SNOW) continue;
      const above = g.get(x, y + 1, z);
      if (above !== B.AIR && above !== B.LEAVES && BLOCK_INFO[above].solid) { g.set(x, y, z, B.DIRT); continue; }
      if (y === 0 && b === B.GRASS && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => g.get(x + dx, 0, z + dz) === B.WATER)) g.set(x, y, z, B.SAND);
    }
  }
}

// ---------- Colisiones ----------

/** Funde los bloques sólidos del área de juego en cajas grandes (mismo tipo de choque y de efecto). */
function mergeBoxes(g: VoxelGrid): Box[] {
  const x0 = -PLAY_HALF, x1 = PLAY_HALF - 1, z0 = -PLAY_HALF, z1 = PLAY_HALF - 1, y0 = 0, y1 = g.y0 + g.ny - 1;
  const used = new Uint8Array(g.data.length);
  const key = (x: number, y: number, z: number) => {
    const info = BLOCK_INFO[g.get(x, y, z)];
    return info.solid ? (info.half ? "h" : "f") + info.kind : "";
  };
  const free = (x: number, y: number, z: number, k: string) => !used[g.index(x, y, z)] && key(x, y, z) === k;
  const out: Box[] = [];
  for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
    const k = key(x, y, z);
    if (!k || used[g.index(x, y, z)]) continue;
    let xe = x;
    while (xe + 1 <= x1 && free(xe + 1, y, z, k)) xe++;
    let ze = z;
    grow: while (ze + 1 <= z1) {
      for (let xx = x; xx <= xe; xx++) if (!free(xx, y, ze + 1, k)) break grow;
      ze++;
    }
    let ye = y;
    const half = k[0] === "h";
    if (!half) {
      up: while (ye + 1 <= y1) {
        for (let zz = z; zz <= ze; zz++) for (let xx = x; xx <= xe; xx++) if (!free(xx, ye + 1, zz, k)) break up;
        ye++;
      }
    }
    for (let yy = y; yy <= ye; yy++) for (let zz = z; zz <= ze; zz++) for (let xx = x; xx <= xe; xx++) used[g.index(xx, yy, zz)] = 1;
    out.push({ min: [x, y, z], max: [xe + 1, half ? y + 0.5 : ye + 1, ze + 1], kind: k.slice(1) as Material, hidden: true });
  }
  return out;
}

// ---------- Mapa ----------

function build() {
  const g = new VoxelGrid(-64, -2, -64, 128, 26, 128);
  terrain(g);
  temple(g);
  fort(g, 1, BLOCK.RED);
  fort(g, -1, BLOCK.BLUE);
  for (const s of [1, -1] as const) { hill(g, s); field(g, s); crossings(g, s); }
  // Árboles del valle: [x, z, alto] de la mitad norte (la sur es la misma girada)
  const trees: [number, number, number][] = [
    [-15, -20, 4], [-22, -11, 4], [-33, -10, 5], [-30, -21, 4], [24, -9, 5], [15, -16, 4],
    [33, -23, 4], [9, -16, 4], [-16, -30, 5], [18, -31, 4], [30, -30, 5],
  ];
  for (const s of [1, -1] as const) {
    const p = painter(g, s);
    for (const [x, z, h] of trees) {
      const [wx, wz] = p.at(x, z);
      tree(g, wx - 0.5, wz - 0.5, columnTop(g, wx - 0.5, wz - 0.5), h);
    }
  }
  finish(g);

  // Puntos de aparición y botiquines de la mitad norte: [x, z, suelo]
  const spawnsN: [number, number, number][] = [
    [-8, -30, 1], [7, -28, 1], [2, -33, 1], [-33, -18, 5], [-30, -14, 1], [20, -10, 1], [28, -17, 1], [-12, -15, 1],
  ];
  const spawns: SpawnPoint[] = [];
  for (const s of [1, -1] as const) {
    const p = painter(g, s);
    for (const [x, z, y] of spawnsN) {
      const [wx, wz] = p.at(x, z);
      spawns.push({ x: wx, z: wz, y, yaw: Math.atan2(wx, wz) }); // mirando al centro
    }
  }
  const pickups: Pickup[] = [];
  const pick = (x: number, y: number, z: number, amount: number, respawnMs: number) =>
    pickups.push({ id: pickups.length + 1, type: "health", x, y, z, amount, respawnMs });
  pick(0, 5, 0, 50, 20000); // plataforma alta del templo
  pick(0, 1, 0, 30, 15000); // cámara del templo
  for (const s of [1, -1] as const) {
    const p = painter(g, s);
    for (const [x, z] of [[-3, -33], [-32, -16], [28, -18]]) { const [wx, wz] = p.at(x, z); pick(wx, 1, wz, 30, 15000); }
  }

  const H = PLAY_HALF;
  const wall = (ax: number, az: number, bx: number, bz: number): Box => ({ min: [ax, 0, az], max: [bx, 16, bz], kind: "invisible", hidden: true });
  const boxes = [
    ...mergeBoxes(g),
    wall(-H - 1, -H - 1, H + 1, -H), wall(-H - 1, H, H + 1, H + 1), wall(-H - 1, -H, -H, H), wall(H, -H, H + 1, H),
  ];
  return { grid: g, boxes, spawns, pickups, bounds: { minX: -H, maxX: H, minZ: -H, maxZ: H } };
}

export const CUBES = build();
