// Dibuja un mapa de bloques (shared/src/maps/cubes.ts).
//  - Texturas pixeladas de 16×16 generadas por código (diseño propio), nítidas de cerca.
//  - Solo se dibujan las caras que dan al aire, y las caras iguales y contiguas se funden en
//    rectángulos grandes (la textura se repite), así hay pocas: un puñado de mallas para todo el valle.
//  - Sombreado en las esquinas (oclusión ambiental por vértice): las juntas entre bloques se oscurecen.
//  - El paisaje de fuera del área de juego no proyecta sombras (no hace falta y ahorra trabajo).
import * as THREE from "three";
import { BLOCK, BLOCK_INFO, PLAY_HALF, WATER_LEVEL, type VoxelGrid } from "../../shared/src/maps/cubes";

// ---------- Texturas ----------

type Px = (x: number, y: number, c: number) => void;

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Cambia el brillo de un color 0xRRGGBB en `d` (-1..1). */
function shade(c: number, d: number): number {
  const f = (v: number) => Math.max(0, Math.min(255, Math.round(v + d * 255)));
  return (f(c >> 16) << 16) | (f((c >> 8) & 255) << 8) | f(c & 255);
}

function canvasTexture(draw: (px: Px, r: () => number) => void, seed: number): THREE.CanvasTexture {
  const cv = document.createElement("canvas");
  cv.width = cv.height = 16;
  const ctx = cv.getContext("2d")!;
  const img = ctx.createImageData(16, 16);
  const px: Px = (x, y, c) => {
    if (x < 0 || y < 0 || x > 15 || y > 15) return;
    const i = (y * 16 + x) * 4;
    img.data[i] = c >> 16; img.data[i + 1] = (c >> 8) & 255; img.data[i + 2] = c & 255; img.data[i + 3] = 255;
  };
  draw(px, rng(seed));
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

/** Ruido de color: cada píxel con un poco más o menos de brillo. */
const noisy = (px: Px, r: () => number, base: number, amt: number) => {
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) px(x, y, shade(base, (r() - 0.5) * amt));
};
const speckle = (px: Px, r: () => number, color: number, p: number, amt = 0.06) => {
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) if (r() < p) px(x, y, shade(color, (r() - 0.5) * amt));
};
/** Piedras irregulares con juntas (adoquín): celdas de Voronoi. */
const cobbles = (px: Px, r: () => number, tones: number[], mortar: number) => {
  const pts: [number, number, number][] = [];
  for (let i = 0; i < 9; i++) pts.push([r() * 16, r() * 16, tones[Math.floor(r() * tones.length)]]);
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    let d1 = 1e9, d2 = 1e9, c = 0;
    for (const [px0, py0, col] of pts) for (const ox of [-16, 0, 16]) for (const oy of [-16, 0, 16]) {
      const d = Math.hypot(x + 0.5 - px0 - ox, y + 0.5 - py0 - oy);
      if (d < d1) { d2 = d1; d1 = d; c = col; } else if (d < d2) d2 = d;
    }
    px(x, y, d2 - d1 < 1.1 ? shade(mortar, (r() - 0.5) * 0.06) : shade(c, (r() - 0.5) * 0.08 + (d1 < 2 ? 0.04 : 0)));
  }
};
const dirt = (px: Px, r: () => number) => { noisy(px, r, 0x86593a, 0.12); speckle(px, r, 0x6a4329, 0.18); speckle(px, r, 0x9c6c47, 0.1); };
const bricks = (px: Px, r: () => number, color: number, mortar: number, bw: number, bh: number, var_: number) => {
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    const row = Math.floor(y / bh), off = row % 2 ? bw / 2 : 0;
    const bx = Math.floor((x + off) / bw);
    const edge = y % bh === bh - 1 || (x + off) % bw === bw - 1;
    const tone = shade(color, (((bx * 7 + row * 13) % 5) - 2) * var_);
    px(x, y, edge ? shade(mortar, (r() - 0.5) * 0.05) : shade(tone, (r() - 0.5) * 0.07 + (y % bh === 0 ? 0.05 : 0)));
  }
};

/** Texturas por nombre. */
const TEXTURES: Record<string, (px: Px, r: () => number) => void> = {
  grass: (px, r) => { noisy(px, r, 0x5da23a, 0.14); speckle(px, r, 0x4a8a2c, 0.2); speckle(px, r, 0x7bbf4c, 0.12); },
  grass_side: (px, r) => {
    dirt(px, r);
    for (let x = 0; x < 16; x++) {
      const drip = 3 + (r() < 0.5 ? 1 : 0) + (r() < 0.25 ? 1 : 0);
      for (let y = 0; y < drip; y++) px(x, y, shade(0x5da23a, (r() - 0.5) * 0.14 - y * 0.015));
    }
  },
  dirt,
  stone: (px, r) => {
    noisy(px, r, 0x8b8b8b, 0.1);
    for (let k = 0; k < 3; k++) { let x = Math.floor(r() * 16), y = Math.floor(r() * 16); for (let i = 0; i < 6; i++) { px(x, y, 0x6c6c6c); x += r() < 0.5 ? 1 : 0; y += r() < 0.6 ? 1 : -1; } }
    speckle(px, r, 0xa2a2a2, 0.06);
  },
  cobble: (px, r) => cobbles(px, r, [0x7c7c7c, 0x8e8e8e, 0x9d9d9d, 0x727272], 0x4c4c4c),
  mossy: (px, r) => {
    cobbles(px, r, [0x7a7d74, 0x8b8e84, 0x6f736a], 0x474a42);
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) if (r() < 0.22 + (y < 5 ? 0.2 : 0)) px(x, y, shade(0x557d36, (r() - 0.5) * 0.12));
  },
  stonebrick: (px, r) => bricks(px, r, 0x8f8f8c, 0x5c5c5a, 8, 4, 0.025),
  brick: (px, r) => bricks(px, r, 0xa04a39, 0xc4bcae, 8, 4, 0.03),
  planks: (px, r) => {
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
      const board = Math.floor(y / 4), joint = (x + board * 5) % 16 === 0;
      const seam = y % 4 === 3 || joint;
      const grain = (Math.sin((x + board * 3) * 1.7) > 0.85 ? -0.05 : 0) + (r() - 0.5) * 0.06;
      px(x, y, seam ? 0x6f5230 : shade(board % 2 ? 0xb08a55 : 0xa67f4c, grain));
    }
  },
  log: (px, r) => {
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
      const stripe = (x * 5 + Math.floor(y / 5) * 3) % 7 < 2;
      px(x, y, shade(stripe ? 0x4f3620 : 0x6b4a2c, (r() - 0.5) * 0.08));
    }
  },
  log_top: (px, r) => {
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
      const d = Math.hypot(x - 7.5, y - 7.5);
      const c = d > 6.6 ? 0x5a3e24 : Math.floor(d) % 2 ? 0xb3905a : 0x9a7646;
      px(x, y, shade(c, (r() - 0.5) * 0.05));
    }
  },
  leaves: (px, r) => { noisy(px, r, 0x3d8529, 0.18); speckle(px, r, 0x2b6a1d, 0.3); speckle(px, r, 0x5aa83c, 0.1); speckle(px, r, 0x1d4512, 0.08); },
  sand: (px, r) => { noisy(px, r, 0xdbcd94, 0.07); speckle(px, r, 0xc6b67a, 0.16); speckle(px, r, 0xe9dfae, 0.08); },
  gravel: (px, r) => {
    noisy(px, r, 0x847f7a, 0.1);
    for (let k = 0; k < 18; k++) { const x = Math.floor(r() * 16), y = Math.floor(r() * 16), c = [0x6c6763, 0x9f9a94, 0x77716c][k % 3]; px(x, y, c); px(x + 1, y, shade(c, -0.04)); }
  },
  glow: (px, r) => {
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
      const frame = x < 2 || y < 2 || x > 13 || y > 13 || x === 7 || x === 8 || y === 7 || y === 8;
      const d = Math.hypot(x - 7.5, y - 7.5);
      px(x, y, frame ? shade(0x7d5f33, (r() - 0.5) * 0.08) : shade(d < 4 ? 0xfff2c4 : 0xffd77a, (r() - 0.5) * 0.06));
    }
  },
  ore: (px, r) => {
    TEXTURES.stone(px, r);
    for (let k = 0; k < 5; k++) {
      const x = 2 + Math.floor(r() * 12), y = 2 + Math.floor(r() * 12);
      px(x, y, 0x5ff0e6); px(x + 1, y, 0x2fb6c4); px(x, y + 1, 0x2fb6c4); px(x + 1, y + 1, 0x1f8a98);
    }
  },
  ore_glow: (px, r) => {
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) px(x, y, 0);
    TEXTURES.stone(() => {}, r); // misma secuencia aleatoria que «ore»: las gemas caen en el mismo sitio
    for (let k = 0; k < 5; k++) {
      const x = 2 + Math.floor(r() * 12), y = 2 + Math.floor(r() * 12);
      px(x, y, 0x5ff0e6); px(x + 1, y, 0x2fb6c4); px(x, y + 1, 0x2fb6c4); px(x + 1, y + 1, 0x1f8a98);
    }
  },
  red: (px, r) => { for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) px(x, y, shade(0xb3302c, ((x + y) % 2 ? 0.03 : -0.03) + (r() - 0.5) * 0.06)); },
  blue: (px, r) => { for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) px(x, y, shade(0x2d55b5, ((x + y) % 2 ? 0.03 : -0.03) + (r() - 0.5) * 0.06)); },
  snow: (px, r) => { noisy(px, r, 0xeef3f8, 0.05); speckle(px, r, 0xd8e4f0, 0.15); },
  snow_side: (px, r) => {
    dirt(px, r);
    for (let x = 0; x < 16; x++) { const drip = 3 + (r() < 0.5 ? 1 : 0); for (let y = 0; y < drip; y++) px(x, y, shade(0xeef3f8, (r() - 0.5) * 0.05)); }
  },
  water: (px, r) => {
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
      const w = Math.sin((x + Math.sin(y * 0.8) * 2) * 0.8) * 0.5 + 0.5;
      px(x, y, shade(0x3b7ccc, (w - 0.5) * 0.12 + (r() - 0.5) * 0.04));
    }
  },
};

/** Textura de cada cara: [lados, arriba, abajo]. */
function faceTexture(b: number, dir: number): string {
  const B = BLOCK;
  const up = dir === 2, down = dir === 3;
  switch (b) {
    case B.GRASS: return up ? "grass" : down ? "dirt" : "grass_side";
    case B.SNOW: return up ? "snow" : down ? "dirt" : "snow_side";
    case B.LOG: return up || down ? "log_top" : "log";
    case B.DIRT: return "dirt";
    case B.STONE: return "stone";
    case B.COBBLE: return "cobble";
    case B.MOSSY: return "mossy";
    case B.STONEBRICK: case B.SLAB_STONE: return "stonebrick";
    case B.PLANKS: case B.SLAB_PLANKS: return "planks";
    case B.LEAVES: return "leaves";
    case B.SAND: return "sand";
    case B.GRAVEL: return "gravel";
    case B.BRICK: return "brick";
    case B.GLOW: return "glow";
    case B.ORE: return "ore";
    case B.RED: return "red";
    case B.BLUE: return "blue";
    default: return "stone";
  }
}

function makeMaterial(key: string, seed: number): THREE.MeshStandardMaterial {
  const map = canvasTexture(TEXTURES[key], seed);
  const m = new THREE.MeshStandardMaterial({ map, vertexColors: true, roughness: key === "glow" ? 0.6 : 0.93, metalness: 0 });
  if (key === "glow") { m.emissive.set(0xffffff); m.emissiveMap = map; m.emissiveIntensity = 1.4; }
  if (key === "ore") { m.emissive.set(0xffffff); m.emissiveMap = canvasTexture(TEXTURES.ore_glow, seed); m.emissiveIntensity = 0.9; }
  if (key === "leaves") m.roughness = 0.85;
  m.name = `voxel_${key}`;
  return m;
}

// ---------- Malla ----------

const AO_LEVELS = [0.5, 0.68, 0.84, 1];

class Buffers {
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];
  col: number[] = [];
  idx: number[] = [];
  quad(p: number[][], n: number[], uv: number[][], ao: number[]) {
    const base = this.pos.length / 3;
    for (let i = 0; i < 4; i++) {
      this.pos.push(p[i][0], p[i][1], p[i][2]);
      this.nor.push(n[0], n[1], n[2]);
      this.uv.push(uv[i][0], uv[i][1]);
      const a = AO_LEVELS[ao[i]];
      this.col.push(a, a, a);
    }
    // diagonal según la oclusión, para que el sombreado no se vea torcido
    if (ao[0] + ao[2] < ao[1] + ao[3]) this.idx.push(base + 1, base + 2, base + 3, base + 1, base + 3, base);
    else this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.pos.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

export interface VoxelVisuals {
  group: THREE.Group;
  update(time: number): void;
  /** Cuántas caras (rectángulos) se dibujan. */
  quads: number;
}

/** Construye las mallas del mapa de bloques. */
export function buildVoxels(g: VoxelGrid, quality: "low" | "medium" | "high"): VoxelVisuals {
  const B = BLOCK;
  const { x0, y0, z0, nx, ny, nz } = g;
  const data = g.data;
  const dims = [nx, ny, nz];
  const org = [x0, y0, z0];
  // Bloque que tapa por completo: sólido, entero (no losa). Fuera de la rejilla cuenta como tapado
  // por los lados y por debajo (no se ve), y como aire por arriba.
  const opaqueTable = BLOCK_INFO.map((i, b) => i.solid && !i.half && b !== B.WATER);
  const at = (i: number, j: number, k: number): number => {
    if (j >= ny) return B.AIR;
    if (i < 0 || j < 0 || k < 0 || i >= nx || k >= nz) return -1;
    return data[(j * nz + k) * nx + i];
  };
  const opaque = (i: number, j: number, k: number) => { const b = at(i, j, k); return b < 0 || opaqueTable[b]; };

  const keys: string[] = [];
  const keyIndex = new Map<string, number>();
  const keyOf = (name: string) => {
    let k = keyIndex.get(name);
    if (k === undefined) { k = keys.length; keys.push(name); keyIndex.set(name, k); }
    return k;
  };
  const buffers = new Map<string, Buffers>();
  const buf = (key: string, inner: boolean) => {
    const id = `${key}|${inner ? 1 : 0}`;
    let b = buffers.get(id);
    if (!b) { b = new Buffers(); buffers.set(id, b); }
    return b;
  };
  const innerLimit = PLAY_HALF + 8;
  let quads = 0;

  // Caras de bloques enteros, fundidas por plano (mallado codicioso)
  const mask = new Int32Array(Math.max(nx * ny, ny * nz, nx * nz));
  const q = [0, 0, 0];
  for (let d = 0; d < 3; d++) {
    const u = (d + 1) % 3, v = (d + 2) % 3;
    const du = [0, 0, 0], dv = [0, 0, 0];
    du[u] = 1; dv[v] = 1;
    for (const sgn of [1, -1]) {
      const dir = d * 2 + (sgn > 0 ? 0 : 1); // 0 +x, 1 -x, 2 +y, 3 -y, 4 +z, 5 -z
      for (let s = 0; s < dims[d]; s++) {
        // máscara de caras del plano: textura + oclusión de las 4 esquinas
        let n = 0;
        for (let b2 = 0; b2 < dims[v]; b2++) for (let a = 0; a < dims[u]; a++, n++) {
          q[d] = s; q[u] = a; q[v] = b2;
          const blk = at(q[0], q[1], q[2]);
          mask[n] = 0;
          if (blk <= 0 || !opaqueTable[blk]) continue;
          const f0 = q[0] + (d === 0 ? sgn : 0), f1 = q[1] + (d === 1 ? sgn : 0), f2 = q[2] + (d === 2 ? sgn : 0);
          if (opaque(f0, f1, f2)) continue;
          // oclusión en las esquinas (0,0) (1,0) (1,1) (0,1) del plano u-v
          const occ = (ou: number, ov: number) => opaque(f0 + du[0] * ou + dv[0] * ov, f1 + du[1] * ou + dv[1] * ov, f2 + du[2] * ou + dv[2] * ov) ? 1 : 0;
          const ao = (su: number, sv: number) => { const s1 = occ(su, 0), s2 = occ(0, sv), c = occ(su, sv); return s1 && s2 ? 0 : 3 - (s1 + s2 + c); };
          const a0 = ao(-1, -1), a1 = ao(1, -1), a2 = ao(1, 1), a3 = ao(-1, 1);
          mask[n] = 1 + keyOf(faceTexture(blk, dir)) + (a0 << 8) + (a1 << 10) + (a2 << 12) + (a3 << 14);
        }
        // rectángulos
        n = 0;
        for (let b2 = 0; b2 < dims[v]; b2++) for (let a = 0; a < dims[u];) {
          const m = mask[n];
          if (!m) { a++; n++; continue; }
          let w = 1;
          while (a + w < dims[u] && mask[n + w] === m) w++;
          let h = 1;
          grow: for (; b2 + h < dims[v]; h++) for (let k = 0; k < w; k++) if (mask[n + k + h * dims[u]] !== m) break grow;
          for (let hh = 0; hh < h; hh++) for (let k = 0; k < w; k++) mask[n + k + hh * dims[u]] = 0;
          // esquinas en coordenadas del mundo
          const plane = org[d] + s + (sgn > 0 ? 1 : 0);
          const corner = (ca: number, cb: number) => { const p = [0, 0, 0]; p[d] = plane; p[u] = org[u] + a + ca; p[v] = org[v] + b2 + cb; return p; };
          const P = [corner(0, 0), corner(w, 0), corner(w, h), corner(0, h)];
          const aoC = [(m >> 8) & 3, (m >> 10) & 3, (m >> 12) & 3, (m >> 14) & 3];
          const key = keys[(m & 255) - 1];
          const normal = [0, 0, 0]; normal[d] = sgn;
          const UV = P.map((p) => faceUV(p, dir));
          const cx = (P[0][0] + P[2][0]) / 2, cz = (P[0][2] + P[2][2]) / 2;
          const inner = Math.abs(cx) < innerLimit && Math.abs(cz) < innerLimit;
          if (sgn > 0) buf(key, inner).quad(P, normal, UV, aoC);
          else buf(key, inner).quad([P[0], P[3], P[2], P[1]], normal, [UV[0], UV[3], UV[2], UV[1]], [aoC[0], aoC[3], aoC[2], aoC[1]]);
          quads++;
          a += w; n += w;
        }
      }
    }
  }

  // Losas (medio bloque): una caja baja por losa, sin las caras tapadas
  for (let j = 0; j < ny; j++) for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) {
    const blk = data[(j * nz + k) * nx + i];
    if (!BLOCK_INFO[blk].half) continue;
    const x = x0 + i, y = y0 + j, z = z0 + k;
    const inner = Math.abs(x) < innerLimit && Math.abs(z) < innerLimit;
    const faces: [number, number[][], number[]][] = [
      [2, [[x, y + 0.5, z], [x, y + 0.5, z + 1], [x + 1, y + 0.5, z + 1], [x + 1, y + 0.5, z]], [0, 1, 0]],
      [0, [[x + 1, y, z], [x + 1, y + 0.5, z], [x + 1, y + 0.5, z + 1], [x + 1, y, z + 1]], [1, 0, 0]],
      [1, [[x, y, z], [x, y, z + 1], [x, y + 0.5, z + 1], [x, y + 0.5, z]], [-1, 0, 0]],
      [4, [[x, y, z + 1], [x + 1, y, z + 1], [x + 1, y + 0.5, z + 1], [x, y + 0.5, z + 1]], [0, 0, 1]],
      [5, [[x, y, z], [x, y + 0.5, z], [x + 1, y + 0.5, z], [x + 1, y, z]], [0, 0, -1]],
    ];
    for (const [dir, P, nrm] of faces) {
      if (dir !== 2 && opaque(i + nrm[0], j, k + nrm[2])) continue;
      buf(faceTexture(blk, dir), inner).quad(P, nrm, P.map((p) => faceUV(p, dir)), [3, 3, 3, 3]);
      quads++;
    }
  }

  // Agua: superficie un poco por debajo del borde, fundida en rectángulos
  const water = new Buffers();
  {
    const wm = new Uint8Array(nx * nz);
    for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) {
      for (let j = 0; j < ny; j++) if (data[(j * nz + k) * nx + i] === B.WATER && at(i, j + 1, k) !== B.WATER) { wm[k * nx + i] = j + 1; break; }
    }
    for (let k = 0; k < nz; k++) for (let i = 0; i < nx;) {
      const m = wm[k * nx + i];
      if (!m) { i++; continue; }
      let w = 1;
      while (i + w < nx && wm[k * nx + i + w] === m) w++;
      let h = 1;
      grow: for (; k + h < nz; h++) for (let t = 0; t < w; t++) if (wm[(k + h) * nx + i + t] !== m) break grow;
      for (let hh = 0; hh < h; hh++) for (let t = 0; t < w; t++) wm[(k + hh) * nx + i + t] = 0;
      const y = y0 + m - 1 + WATER_LEVEL, xa = x0 + i, za = z0 + k;
      const P = [[xa, y, za], [xa, y, za + h], [xa + w, y, za + h], [xa + w, y, za]];
      water.quad(P, [0, 1, 0], P.map((p) => [p[0] / 4, p[2] / 4]), [3, 3, 3, 3]);
      i += w;
    }
  }

  const group = new THREE.Group();
  group.name = "bloques";
  const materials = new Map<string, THREE.MeshStandardMaterial>();
  const shadows = quality !== "low";
  let seed = 1;
  for (const [id, b] of buffers) {
    const [key, inner] = id.split("|");
    let mat = materials.get(key);
    if (!mat) { mat = makeMaterial(key, 1000 + seed++ * 77); materials.set(key, mat); }
    const mesh = new THREE.Mesh(b.geometry(), mat);
    mesh.castShadow = shadows && inner === "1";
    mesh.receiveShadow = shadows;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    group.add(mesh);
  }
  const waterTex = canvasTexture(TEXTURES.water, 99);
  waterTex.magFilter = THREE.LinearFilter;
  const waterMat = new THREE.MeshStandardMaterial({ map: waterTex, color: 0xffffff, transparent: true, opacity: 0.78, roughness: 0.12, metalness: 0.05, depthWrite: false });
  const waterMesh = new THREE.Mesh(water.geometry(), waterMat);
  waterMesh.receiveShadow = shadows;
  waterMesh.renderOrder = 1;
  group.add(waterMesh);

  return {
    group,
    quads,
    update(time: number) {
      waterTex.offset.set(time * 0.03, time * 0.012);
    },
  };
}

/** Coordenadas de textura (1 bloque = 1 repetición), con la textura derecha en las paredes. */
function faceUV(p: number[], dir: number): number[] {
  switch (dir) {
    case 0: return [-p[2], p[1]];
    case 1: return [p[2], p[1]];
    case 4: return [p[0], p[1]];
    case 5: return [-p[0], p[1]];
    default: return [p[0], p[2]];
  }
}
