// Puntos de agarre de las armas: dónde va cada mano y, en las blancas, hacia dónde mira el filo.
// Se calculan a partir de la forma del modelo (cañón hacia -Z, arriba +Y) y se guardan por modelo.
import * as THREE from "three";

export type WeaponHold = "rifle" | "pistol" | "melee";

/**
 * Puntos de agarre de un arma (en su propio espacio: cañón o punta hacia -Z), medidos sobre su malla:
 *  - grip: empuñadura (la parte que sobresale hacia abajo detrás del cargador, o el mango);
 *  - fore: guardamanos, donde va la mano izquierda;
 *  - stock: final de la culata, que se apoya en el hombro;
 *  - grip2: segunda mano en armas blancas largas.
 */
// ---- Caché de los análisis de cada arma (todas las copias de un modelo comparten su geometría) ----
const analysisCache = new WeakMap<object, Map<string, unknown>>();
function firstGeometry(o: THREE.Object3D): object | null {
  let g: object | null = null;
  o.traverse((c) => { const m = c as THREE.Mesh; if (!g && m.isMesh) g = m.geometry; });
  return g;
}
/** Copia profunda de un resultado (sus vectores se pueden modificar sin tocar el guardado). */
function cloneResult<T>(r: T): T {
  if (r instanceof THREE.Vector3) return r.clone() as T;
  if (r && typeof r === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(r)) out[k] = cloneResult(v);
    return out as T;
  }
  return r;
}
function cached<T>(o: THREE.Object3D, tag: string, compute: () => T): T {
  const g = firstGeometry(o);
  if (!g) return compute();
  let m = analysisCache.get(g);
  if (!m) analysisCache.set(g, (m = new Map()));
  if (!m.has(tag)) m.set(tag, compute());
  return cloneResult(m.get(tag) as T);
}

/** Puntos de agarre (se calculan una vez por modelo de arma: cada cambio de arma de un bot era un tirón). */
export function gripPoints(o: THREE.Object3D, kind: WeaponHold) {
  return cached(o, `grip:${kind}`, () => gripPointsRaw(o, kind));
}

function gripPointsRaw(o: THREE.Object3D, kind: WeaponHold) {
  if (kind === "melee") return gripFromPoints(surfacePoints(o).all, kind);
  o.updateMatrixWorld(true);
  const pts: THREE.Vector3[] = [];
  o.traverse((c) => {
    const m = c as THREE.Mesh;
    const pos = m.isMesh ? m.geometry.getAttribute("position") : null;
    if (!pos) return;
    const step = Math.max(1, Math.floor(pos.count / 6000));
    for (let i = 0; i < pos.count; i += step) pts.push(new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld));
  });
  return gripFromPoints(pts, kind);
}

/**
 * Vértices del modelo (en coordenadas del mundo) más puntos a lo largo de las aristas largas: un mango
 * cilíndrico de pocos polígonos sólo tiene vértices en sus extremos, y sin estos puntos su tramo
 * central parecería vacío.
 */
function surfacePoints(o: THREE.Object3D, budget = 8000) {
  o.updateMatrixWorld(true);
  const meshes: THREE.Mesh[] = [];
  o.traverse((c) => { const m = c as THREE.Mesh; if (m.isMesh && m.geometry.getAttribute("position")) meshes.push(m); });
  const pts: THREE.Vector3[] = [];
  for (const m of meshes) {
    const pos = m.geometry.getAttribute("position");
    const step = Math.max(1, Math.floor(pos.count / budget));
    for (let i = 0; i < pos.count; i += step) pts.push(new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld));
  }
  const verts = pts.length;
  const seg = new THREE.Box3().setFromPoints(pts).getSize(new THREE.Vector3()).length() / 50;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const along = (p: THREE.Vector3, q: THREE.Vector3) => {
    const d = p.distanceTo(q);
    if (d <= seg) return;
    const n = Math.min(40, Math.ceil(d / seg));
    for (let j = 1; j < n; j++) pts.push(p.clone().lerp(q, j / n));
  };
  for (const m of meshes) {
    const pos = m.geometry.getAttribute("position"), idx = m.geometry.index;
    const tris = Math.floor((idx ? idx.count : pos.count) / 3);
    const at = (k: number) => (idx ? idx.getX(k) : k);
    for (let t = 0; t < tris; t++) {
      a.fromBufferAttribute(pos, at(3 * t)).applyMatrix4(m.matrixWorld);
      b.fromBufferAttribute(pos, at(3 * t + 1)).applyMatrix4(m.matrixWorld);
      c.fromBufferAttribute(pos, at(3 * t + 2)).applyMatrix4(m.matrixWorld);
      along(a, b); along(b, c); along(c, a);
    }
  }
  return { verts: pts.slice(0, verts), all: pts };
}

/**
 * Geometría de un arma blanca (punta hacia -Z, mango hacia +Z): empuñadura, largo y hacia qué lado
 * está el filo (vector perpendicular a la hoja). En hojas curvas (katana, khopesh) el filo es el lado
 * convexo; en hojas rectas, el lado más delgado (el lomo es más grueso). Si da igual (doble filo o
 * arma roma), devuelve el lado ancho de la hoja.
 */
export function meleeGeometry(o: THREE.Object3D) {
  return cached(o, "melee", () => meleeGeometryRaw(o));
}

function meleeGeometryRaw(o: THREE.Object3D) {
  const { verts: pts, all } = surfacePoints(o);
  const box = new THREE.Box3().setFromPoints(pts), L = box.max.z - box.min.z;
  const grip = gripFromPoints(all, "melee").grip;
  const { hilt, guardR } = hiltLength(all, grip, L);
  // la hoja: desde un poco antes de la empuñadura hasta casi la punta
  const blade = pts.filter((p) => p.z < grip.z - 0.12 * L && p.z > box.min.z + 0.03 * L);
  const edge = new THREE.Vector3(0, 1, 0);
  if (blade.length < 20) return { grip, edge, length: L, hilt, guardR };
  // ejes de la sección (plano XY): el ancho de la hoja y su grosor
  let cx = 0, cy = 0;
  for (const p of blade) { cx += p.x; cy += p.y; }
  cx /= blade.length; cy /= blade.length;
  let xx = 0, xy = 0, yy = 0;
  for (const p of blade) { const x = p.x - cx, y = p.y - cy; xx += x * x; xy += x * y; yy += y * y; }
  const ang = 0.5 * Math.atan2(2 * xy, xx - yy);
  const w = new THREE.Vector3(Math.cos(ang), Math.sin(ang), 0); // ancho
  const t = new THREE.Vector3(-w.y, w.x, 0); // grosor
  // centro de cada tramo a lo largo del ancho: una hoja curva se aparta de la cuerda hacia el lado convexo
  const N = 14, z0 = Math.min(...blade.map((p) => p.z)), z1 = Math.max(...blade.map((p) => p.z));
  const lo = new Array<number>(N).fill(Infinity), hi = new Array<number>(N).fill(-Infinity);
  for (const p of blade) {
    const k = Math.min(N - 1, Math.max(0, Math.floor(((p.z - z0) / (z1 - z0 || 1)) * N)));
    const u = p.x * w.x + p.y * w.y;
    lo[k] = Math.min(lo[k], u); hi[k] = Math.max(hi[k], u);
  }
  const mid = lo.map((v, k) => (Number.isFinite(v) ? (v + hi[k]) / 2 : NaN));
  const ks = mid.map((v, k) => [k, v] as const).filter(([, v]) => !Number.isNaN(v));
  if (ks.length >= 4) {
    const [k0, v0] = ks[0], [k1, v1] = ks[ks.length - 1];
    let dev = 0, n = 0;
    for (const [k, v] of ks.slice(1, -1)) { dev += v - (v0 + ((v1 - v0) * (k - k0)) / (k1 - k0)); n++; }
    dev /= Math.max(1, n);
    if (Math.abs(dev) > 0.01 * L) return { grip, edge: w.clone().multiplyScalar(Math.sign(dev)), length: L, hilt, guardR };
  }
  // hoja recta: el lado más delgado es el filo
  let thickPos = 0, nPos = 0, thickNeg = 0, nNeg = 0;
  for (const p of blade) {
    const k = Math.min(N - 1, Math.max(0, Math.floor(((p.z - z0) / (z1 - z0 || 1)) * N)));
    const half = (hi[k] - lo[k]) / 2 || 1, u = (p.x * w.x + p.y * w.y - mid[k]) / half;
    const th = Math.abs(p.x * t.x + p.y * t.y - (cx * t.x + cy * t.y));
    if (u > 0.55) { thickPos += th; nPos++; } else if (u < -0.55) { thickNeg += th; nNeg++; }
  }
  const tp = thickPos / Math.max(1, nPos), tn = thickNeg / Math.max(1, nNeg);
  if (Math.abs(tp - tn) > 0.12 * Math.max(tp, tn)) edge.copy(w).multiplyScalar(tp < tn ? 1 : -1);
  else edge.copy(w);
  return { grip, edge, length: L, hilt, guardR };
}

/**
 * Distancia desde la mano hasta donde termina el mango (la guarda, o donde el arma se ensancha) a lo
 * largo del arma, para que en primera persona esa parte nunca entre en la vista.
 */
function hiltLength(pts: THREE.Vector3[], grip: THREE.Vector3, L: number) {
  const N = 80, bin = L / N, zTop = grip.z + 0.05 * L;
  const lo = Array.from({ length: N }, () => [Infinity, Infinity]), hi = Array.from({ length: N }, () => [-Infinity, -Infinity]);
  for (const p of pts) {
    const k = Math.floor((zTop - p.z) / bin);
    if (k < 0 || k >= N) continue;
    lo[k][0] = Math.min(lo[k][0], p.x); lo[k][1] = Math.min(lo[k][1], p.y);
    hi[k][0] = Math.max(hi[k][0], p.x); hi[k][1] = Math.max(hi[k][1], p.y);
  }
  const span = lo.map((l, k) => (Number.isFinite(l[0]) ? Math.max(hi[k][0] - l[0], hi[k][1] - l[1]) : 0));
  // ancho del mango alrededor de la mano (tramos con vértices dentro de ±5 % del largo)
  const near = span.slice(0, Math.ceil((0.1 * L) / bin)).filter((v) => v > 0).sort((a, b) => a - b);
  const gripW = near.length ? near[Math.floor(near.length / 2)] : 0.04;
  const start = Math.ceil((0.05 * L) / bin);
  let end = Math.floor((0.4 * L) / bin);
  for (let k = start; k < N && k <= end; k++) if (span[k] > 1.7 * gripW) { end = k; break; }
  const d = (end + 1) * bin - 0.05 * L; // desde la mano hasta el borde lejano de ese tramo
  // radio de la guarda (lo más ancho del mango), para el margen con el borde de la pantalla
  const guardR = Math.min(0.2, Math.max(0.03, Math.max(...span.slice(0, end + 1)) / 2));
  return { hilt: Math.min(0.55, Math.max(0.16, d + 0.04 * L)), guardR };
}

/** Lo mismo que `gripPoints`, a partir de los vértices del arma (cañón hacia -Z, arriba +Y). */
export function gripFromPoints(pts: THREE.Vector3[], kind: WeaponHold) {
  const box = new THREE.Box3().setFromPoints(pts), size = box.getSize(new THREE.Vector3());
  const N = 40, low = new Array<number>(N).fill(Infinity), high = new Array<number>(N).fill(-Infinity);
  const left = new Array<number>(N).fill(Infinity), right = new Array<number>(N).fill(-Infinity);
  for (const v of pts) {
    const k = Math.min(N - 1, Math.max(0, Math.floor(((v.z - box.min.z) / size.z) * N)));
    if (v.y < low[k]) low[k] = v.y;
    if (v.y > high[k]) high[k] = v.y;
    if (v.x < left[k]) left[k] = v.x;
    if (v.x > right[k]) right[k] = v.x;
  }
  const zAt = (k: number) => box.min.z + ((k + 0.5) / N) * size.z; // k = 0 en la boca del cañón
  const kOf = (f: number) => Math.min(N - 1, Math.max(0, Math.floor(f * N)));
  const midY = (k: number) => (Number.isFinite(low[k]) ? (low[k] + high[k]) / 2 : box.min.y + size.y / 2);
  const midX = (k: number) => (Number.isFinite(left[k]) ? (left[k] + right[k]) / 2 : 0);
  const lowest = (f0: number, f1: number) => {
    let best = -1;
    for (let k = kOf(f0); k <= kOf(f1); k++) if (Number.isFinite(low[k]) && (best < 0 || low[k] < low[best] - 1e-4)) best = k;
    return best < 0 ? kOf((f0 + f1) / 2) : best;
  };
  const body = box.min.y + size.y * 0.62; // altura del cajón del arma
  if (kind === "melee") {
    const long = size.z > 0.75;
    const kG = kOf(1 - (long ? 0.17 : Math.max(0.06, 0.1 * size.z)) / size.z);
    // en el centro del mango (algunas armas no están centradas en X: el mango va de lado)
    const grip = new THREE.Vector3(midX(kG), midY(kG), zAt(kG));
    const kG2 = kOf(1 - 0.06 / size.z);
    return { grip, grip2: long ? new THREE.Vector3(midX(kG2), midY(kG2), zAt(kG2)) : null, fore: null, stock: grip, gripLow: grip.y };
  }
  if (kind === "pistol") {
    const kG = lowest(0.55, 0.97);
    const grip = new THREE.Vector3(0, (low[kG] + body) / 2, zAt(kG));
    return { grip, grip2: null, fore: null, stock: grip, gripLow: low[kG] };
  }
  // rifle: la empuñadura es lo más bajo entre el 55 % y el 86 % del largo (desde la boca)
  const kG = lowest(0.55, 0.86);
  const grip = new THREE.Vector3(0, (low[kG] + body) / 2, zAt(kG));
  const kF = Math.max(kOf(0.12), kOf((grip.z - box.min.z - Math.min(0.36, size.z * 0.42)) / size.z));
  const fore = new THREE.Vector3(0, (Number.isFinite(low[kF]) ? low[kF] : box.min.y + size.y * 0.4) + 0.012, zAt(kF));
  let kS = N - 1;
  while (kS > 0 && !Number.isFinite(low[kS])) kS--;
  const stock = new THREE.Vector3(0, midY(kS), box.max.z - 0.01);
  return { grip, grip2: null, fore, stock, gripLow: low[kG] };
}

/**
 * Dónde apoya la palma izquierda en un arma larga: la altura de la parte de abajo cerca de `z`. Si ahí está
 * el cargador o una empuñadura delantera, busca el tramo liso más cercano; nunca pasa de la boca.
 */
export function puntoBajo(o: THREE.Object3D, z: number, grip: THREE.Vector3, tag: string): { y: number; z: number } {
  return cached(o, `palma:${tag}`, () => {
    const pts = surfacePoints(o).all;
    const box = new THREE.Box3().setFromPoints(pts), N = 60, L = box.max.z - box.min.z, low = new Array<number>(N).fill(Infinity);
    for (const p of pts) { const k = Math.min(N - 1, Math.max(0, Math.floor(((p.z - box.min.z) / L) * N))); if (p.y < low[k]) low[k] = p.y; }
    const alto = box.max.y - box.min.y, z0 = Math.min(grip.z - 0.12, Math.max(box.min.z + Math.min(0.1, L * 0.12), z));
    let mejor = { y: grip.y + 0.06, z: z0 }, coste = Infinity;
    for (let k = 0; k < N; k++) {
      const zk = box.min.z + ((k + 0.5) / N) * L, y = low[k];
      if (!Number.isFinite(y) || zk > grip.z - 0.1 || zk < box.min.z + 0.05) continue;
      // cuesta alejarse del sitio de siempre y que cuelgue algo (cuanto más bajo respecto a lo alto del arma)
      const c = Math.abs(zk - z0) + Math.max(0, (box.max.y - y) / alto - 0.55) * 0.5;
      if (c < coste) { coste = c; mejor = { y, z: zk }; }
    }
    return mejor;
  });
}
