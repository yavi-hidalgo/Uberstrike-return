// Personajes: skins con esqueleto y equipo (casco, chaleco, mochila) colocado sobre sus huesos.
//
// Las skins nuevas vienen en pose de descanso (brazos abiertos) y casi nunca traen animaciones útiles,
// así que se posan por código: los brazos se llevan a sujetar el arma y las piernas dan el paso.
// Todo se calcula en el espacio del modelo (mirando hacia +Z) a partir de la dirección real de cada
// hueso, por lo que funciona con cualquier esqueleto humanoide sin depender de sus ejes locales.
import * as THREE from "three";
import { ktx2Loader } from "./ktx";
import { GLTFLoader, type GLTF } from "three/addons/loaders/GLTFLoader.js";
import { fixLoader } from "./gltffix";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { Ragdoll, type RagdollPush } from "./ragdoll";
import * as SkeletonUtils from "three/addons/utils/SkeletonUtils.js";
import { PLAYER_HEIGHT } from "../../shared/src/constants";
import { gearItem, type Look } from "../../shared/src/gear";
import type { MeleeStyle } from "../../shared/src/weapons";
import { GUN_FITS } from "./gunfit";
import { motionAt, styleOf, type MotionKey } from "./meleestyles";

const loader = fixLoader(new GLTFLoader());
loader.setMeshoptDecoder(MeshoptDecoder);
loader.setKTX2Loader(ktx2Loader);

interface SkinTemplate { gltf: GLTF; scale: number; offset: THREE.Vector3 }
const skins = new Map<string, Promise<SkinTemplate | null>>();
const ready = new Map<string, SkinTemplate>();
const gearCache = new Map<string, Promise<THREE.Object3D | null>>();

/** Skins que son los soldados con equipo modelado (están en assets/soldiers). */
const SOLDIER_SKINS = ["swat", "operator", "tactical"];

/** Ajustes por skin: `yaw` si el modelo no mira hacia +Z; `noGear` para piezas que no le calzan. */
const SKIN_FIX: Record<string, { yaw?: number; head?: number; chest?: number; gun?: string }> = {
  // soldiers con una animación de artista sosteniendo su propio rifle: `gun` es el nodo animado de ese rifle
  swat: { gun: "part_2_low_101" },
  operator: { gun: "Gun_99" },
};

/** Centro y ejes principales (el más largo primero) de una nube de puntos. */
function principalAxes(pts: THREE.Vector3[]) {
  const c = new THREE.Vector3();
  for (const p of pts) c.add(p);
  c.divideScalar(Math.max(1, pts.length));
  const m = [0, 0, 0, 0, 0, 0]; // xx xy xz yy yz zz
  for (const p of pts) {
    const x = p.x - c.x, y = p.y - c.y, z = p.z - c.z;
    m[0] += x * x; m[1] += x * y; m[2] += x * z; m[3] += y * y; m[4] += y * z; m[5] += z * z;
  }
  const mul = (v: THREE.Vector3, k: number[]) => new THREE.Vector3(
    k[0] * v.x + k[1] * v.y + k[2] * v.z, k[1] * v.x + k[3] * v.y + k[4] * v.z, k[2] * v.x + k[4] * v.y + k[5] * v.z);
  const power = (k: number[], seed: THREE.Vector3) => { let v = seed.clone(); for (let i = 0; i < 60; i++) v = mul(v, k).normalize(); return v; };
  const a1 = power(m, new THREE.Vector3(1, 0.3, 0.2));
  const l1 = mul(a1, m).dot(a1);
  const d = [m[0] - l1 * a1.x * a1.x, m[1] - l1 * a1.x * a1.y, m[2] - l1 * a1.x * a1.z, m[3] - l1 * a1.y * a1.y, m[4] - l1 * a1.y * a1.z, m[5] - l1 * a1.z * a1.z];
  const a2 = power(d, new THREE.Vector3(0.2, 1, 0.3));
  a2.addScaledVector(a1, -a2.dot(a1)).normalize();
  return { c, a1, a2 };
}

/**
 * Ajustes por pieza de equipo. Por defecto se asume que mira hacia +Z y se escala por su ancho.
 *  - yaw: giro para que mire al frente; scale: corrección de tamaño; dy/dz: desplazamiento (en "cabezas").
 *  - hide: partes que se ocultan (maniquíes); first: quedarse solo con las primeras n mallas.
 */
const GEAR_FIX: Record<string, { yaw?: number; scale?: number; dy?: number; dz?: number; hide?: RegExp; first?: number }> = {
  cc510a8975: { hide: /head_low/, dy: 0.25 },
  b0431f9c3c: { scale: 1.75, dy: 0.1 },
  "06be5c0f15": { yaw: Math.PI },
  "8d4ac12671": { first: 3, scale: 0.7, dy: -0.22, dz: 0.3 },
  b0b2ea8152: { hide: /Object_9/ },
  "10c5c86971": { scale: 0.62, dy: 0.02, dz: 0.5 },
  "94701874d8": { yaw: Math.PI },
};

export function loadSkin(id: string): Promise<SkinTemplate | null> {
  let p = skins.get(id);
  if (!p) {
    // los soldados (SWAT, Operador, Soldado táctico) viven en su propia carpeta
    const dir = SOLDIER_SKINS.includes(id) ? "soldiers" : "skins";
    p = loader.loadAsync(`${import.meta.env.BASE_URL}assets/${dir}/${id}.glb`).then((gltf) => {
      // Tamaño en la pose de descanso, con los huesos aplicados
      gltf.scene.updateMatrixWorld(true);
      unifySkeletons(gltf.scene);
      gltf.scene.updateMatrixWorld(true); // bind() deja la inversa de enlace desactualizada hasta aquí
      const box = new THREE.Box3();
      gltf.scene.traverse((o) => {
        const sm = o as THREE.SkinnedMesh;
        if (sm.isSkinnedMesh) { sm.computeBoundingBox(); box.union(sm.boundingBox!.clone().applyMatrix4(sm.matrixWorld)); }
        else if ((o as THREE.Mesh).isMesh) box.expandByObject(o);
      });
      const h = box.max.y - box.min.y || 1;
      const scale = PLAYER_HEIGHT / h;
      const offset = new THREE.Vector3(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2).multiplyScalar(scale);
      const t = { gltf, scale, offset };
      ready.set(id, t);
      return t;
    }).catch((e) => { console.warn(`No se pudo cargar la skin ${id}`, e); return null; });
    skins.set(id, p);
  }
  return p;
}

export function skinReady(id: string): boolean { return ready.has(id); }

export function loadGearModel(id: string): Promise<THREE.Object3D | null> { return loadGear(id); }

function loadGear(id: string): Promise<THREE.Object3D | null> {
  let p = gearCache.get(id);
  if (!p) {
    p = loader.loadAsync(`${import.meta.env.BASE_URL}assets/gear/${id}.glb`).then((g) => {
      const fix = GEAR_FIX[id] ?? {};
      let n = 0;
      g.scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        n++;
        if ((fix.hide && fix.hide.test(m.name)) || (fix.first && n > fix.first)) m.visible = false;
      });
      // se quitan las partes ocultas para que no cuenten en el tamaño
      const gone: THREE.Object3D[] = [];
      g.scene.traverse((o) => { if ((o as THREE.Mesh).isMesh && !o.visible) gone.push(o); });
      gone.forEach((o) => o.removeFromParent());
      return g.scene;
    }).catch((e) => { console.warn(`No se pudo cargar el equipo ${id}`, e); return null; });
    gearCache.set(id, p);
  }
  return p;
}

export interface Character {
  /** Cuerpo del personaje, mirando hacia -Z (como el resto del juego). */
  body: THREE.Group;
  /**
   * Avanza la animación de piernas. `speed` en m/s; `airborne` si está saltando o cayendo;
   * `slide` (0..1): deslizándose (recostado hacia atrás, una pierna estirada y la otra doblada).
   */
  update(dt: number, speed: number, airborne: boolean, slide?: number): void;
  /** Quita el equipo actual y pone el del aspecto dado. */
  setGear(look: Look): Promise<void>;
  /**
   * Pone el arma en las manos: la mano derecha en la empuñadura y la izquierda en el guardamanos
   * (o junto a la derecha en pistolas y armas blancas). El arma debe venir con el cañón hacia -Z.
   */
  holdWeapon(o: THREE.Object3D | null, kind: WeaponHold): void;
  /** Pasa a la postura de tiro durante unos segundos (por ejemplo, al disparar). */
  aim(seconds?: number): void;
  /** Golpe con el arma blanca en la mano: su forma de atacar, cuánto dura y qué variante (golpe, revés...). */
  swing(style: MeleeStyle | undefined, seconds: number, variant: number): void;
  /** Al morir: el cuerpo cae por física y el arma se suelta. `false` si este esqueleto no lo permite. */
  ragdoll(push: RagdollPush): boolean;
  /** Avanza la caída. */
  ragdollUpdate(dt: number): void;
  /** Vuelve a la pose de antes de morir (al reaparecer). */
  ragdollEnd(): void;
}

export type WeaponHold = "rifle" | "pistol" | "melee";

/** Solo para herramientas de desarrollo: resultados de los ajustes de armas en soldados animados. */
let dbgFit: Record<string, number>[] | null = null;
export function debugGunFit(on: boolean) { dbgFit = on ? [] : null; return () => dbgFit; }

const find = (root: THREE.Object3D, re: RegExp, not?: RegExp): THREE.Bone | null => {
  let f: THREE.Bone | null = null;
  root.traverse((o) => { if (!f && (o as THREE.Bone).isBone && re.test(o.name) && !(not && not.test(o.name))) f = o as THREE.Bone; });
  return f;
};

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

/** Pasa posiciones, normales y tangentes a Float32 (vienen cuantizadas: no se pueden transformar así). */
function floatAttributes(g: THREE.BufferGeometry) {
  for (const name of ["position", "normal", "tangent"]) {
    const a = g.getAttribute(name) as THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined;
    if (!a) continue;
    if (!(a as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute && a.array instanceof Float32Array && !a.normalized) continue;
    const get = [a.getX, a.getY, a.getZ, a.getW];
    const arr = new Float32Array(a.count * a.itemSize);
    for (let i = 0; i < a.count; i++) for (let k = 0; k < a.itemSize; k++) arr[i * a.itemSize + k] = get[k].call(a, i);
    g.setAttribute(name, new THREE.BufferAttribute(arr, a.itemSize));
  }
}

/**
 * Las piezas de un modelo usan los mismos huesos pero cada una con su propia pose de enlace (sus vértices
 * están en otro espacio). Si la diferencia es la misma transformación para todos los huesos que usa la
 * pieza, se llevan sus vértices al espacio de la primera y se enlazan a su esqueleto: así todas las
 * copias del personaje pueden compartir un solo esqueleto. Se hace una vez, sobre la plantilla.
 */
function unifySkeletons(root: THREE.Object3D): number {
  const meshes: THREE.SkinnedMesh[] = [];
  root.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) meshes.push(o as THREE.SkinnedMesh); });
  if (meshes.length < 2) return 0;
  const base = meshes[0].skeleton;
  const done = new Set<THREE.BufferGeometry>([meshes[0].geometry]);
  let n = 0;
  for (const m of meshes.slice(1)) {
    const sk = m.skeleton;
    if (sk === base || done.has(m.geometry)) continue;
    if (sk.bones.length !== base.bones.length || sk.bones.some((b, i) => b !== base.bones[i])) continue;
    const si = m.geometry.getAttribute("skinIndex"), sw = m.geometry.getAttribute("skinWeight");
    if (!si || !sw) continue;
    const used = new Set<number>();
    for (let i = 0; i < si.count; i++) for (let k = 0; k < 4; k++) if (sw.getComponent(i, k) > 0) used.add(si.getComponent(i, k));
    let C: THREE.Matrix4 | null = null, ok = true;
    for (const j of used) {
      const Cj = base.boneInverses[j].clone().invert().multiply(sk.boneInverses[j]);
      if (!C) { C = Cj; continue; }
      const tol = 1e-4 * (1 + Math.max(...C.elements.map(Math.abs)));
      if (C.elements.some((v, k) => Math.abs(v - Cj.elements[k]) > tol)) { ok = false; break; }
    }
    if (!ok || !C) continue;
    // v' = B⁻¹ · C · B · v  (B: matriz de enlace de la pieza; bindMatrixInverse no sirve: three.js la
    // recalcula en cada cuadro con la posición actual de la pieza)
    floatAttributes(m.geometry);
    const B = m.bindMatrix;
    m.geometry.applyMatrix4(B.clone().invert().multiply(C).multiply(B));
    m.bind(base, m.bindMatrix);
    done.add(m.geometry);
    n++;
  }
  return n;
}

/**
 * Muchos modelos traen un esqueleto por cada pieza (el soldado: 27 piezas, 27 esqueletos con los mismos
 * 66 huesos). Cada esqueleto se recalcula y se sube a la tarjeta gráfica en cada cuadro; si usan los
 * mismos huesos con la misma pose de enlace, se deja uno solo compartido.
 */
export function shareSkeletons(root: THREE.Object3D): number {
  const groups: THREE.Skeleton[] = [];
  let shared = 0;
  const same = (a: THREE.Skeleton, b: THREE.Skeleton) => {
    if (a.bones.length !== b.bones.length) return false;
    for (let i = 0; i < a.bones.length; i++) {
      if (a.bones[i] !== b.bones[i]) return false;
      const x = a.boneInverses[i].elements, y = b.boneInverses[i].elements;
      for (let k = 0; k < 16; k++) if (Math.abs(x[k] - y[k]) > 1e-5) return false;
    }
    return true;
  };
  root.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (!m.isSkinnedMesh) return;
    const g = groups.find((sk) => sk === m.skeleton || same(sk, m.skeleton));
    if (!g) { groups.push(m.skeleton); return; }
    if (g !== m.skeleton) { m.bind(g, m.bindMatrix); shared++; }
  });
  return shared;
}

/** Construye un personaje con la skin dada (debe estar cargada con `loadSkin`). */
export function buildCharacter(skinId: string): Character | null {
  const t = ready.get(skinId);
  if (!t) return null;
  const model = SkeletonUtils.clone(t.gltf.scene) as THREE.Object3D;
  shareSkeletons(model);
  model.scale.multiplyScalar(t.scale);
  model.position.copy(t.offset);
  // `inner` es el espacio del modelo: +Z al frente, +Y arriba, en metros
  const inner = new THREE.Group();
  inner.add(model);
  inner.rotation.y = SKIN_FIX[skinId]?.yaw ?? 0;
  const body = new THREE.Group();
  const facing = new THREE.Group();
  facing.rotation.y = Math.PI; // el juego mira hacia -Z
  // para deslizarse: el cuerpo se recuesta hacia atrás girando sobre los pies (en `facing`, +Z es el frente)
  const lean = new THREE.Group();
  facing.add(lean);
  lean.add(inner);
  body.add(facing);
  model.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.castShadow = true;
    m.receiveShadow = true;
    m.frustumCulled = false; // la caja de los modelos con esqueleto no se actualiza al animar
  });
  body.updateMatrixWorld(true);

  // Soldados con animación de artista: se reproduce para los rifles y su rifle se cambia por el elegido
  const fixA = SKIN_FIX[skinId] ?? {};
  const clip = t.gltf.animations[0];
  const gunNode = fixA.gun ? model.getObjectByName(fixA.gun) ?? null : null;
  const mixer = gunNode && clip ? new THREE.AnimationMixer(model) : null;
  const action = mixer && clip ? mixer.clipAction(clip) : null;
  const bindPose = new Map<THREE.Object3D, [THREE.Vector3, THREE.Quaternion, THREE.Vector3]>();
  model.traverse((o) => bindPose.set(o, [o.position.clone(), o.quaternion.clone(), o.scale.clone()]));
  const restoreBind = () => { for (const [o, [p, q, sc]] of bindPose) { o.position.copy(p); o.quaternion.copy(q); o.scale.copy(sc); } };
  if (gunNode) gunNode.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.visible = false; });
  let animMode = false;

  // Posición y giro de un objeto en el espacio del modelo (`inner`), esté o no el personaje en la escena
  const wp = (o: THREE.Object3D) => inner.worldToLocal(o.getWorldPosition(new THREE.Vector3()));
  const wq = (o: THREE.Object3D) => inner.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(o.getWorldQuaternion(new THREE.Quaternion()));

  // ---- Huesos (los nombres varían entre esqueletos; GLTFLoader quita puntos y dos puntos) ----
  const SEG = /segment|twist|roll|_ik|ik[LR_]|end|top|handle|bag/i;
  const side = (re: RegExp): [THREE.Bone | null, THREE.Bone | null] => {
    const all: THREE.Bone[] = [];
    model.traverse((o) => { if ((o as THREE.Bone).isBone && re.test(o.name) && !SEG.test(o.name)) all.push(o as THREE.Bone); });
    const x = (b: THREE.Bone) => wp(b).x;
    // derecha del personaje = -X (mira hacia +Z)
    const r = all.filter((b) => x(b) < 0).sort((a, b) => depth(a) - depth(b))[0] ?? null;
    const l = all.filter((b) => x(b) >= 0).sort((a, b) => depth(a) - depth(b))[0] ?? null;
    return [r, l];
  };
  const depth = (b: THREE.Object3D) => { let d = 0; for (let p = b.parent; p; p = p.parent) d++; return d; };
  const [upR, upL] = side(/(Left|Right)Arm$|(Left|Right)Arm_|[LR]_Arm|arm1[LR]|upper_?arm/i);
  const [foreR, foreL] = side(/ForeArm|[LR]_Elbow|arm2[LR]|lower_?arm|forearm/i);
  const [handR, handL] = side(/(Left|Right)Hand(?!.*(Thumb|Index|Middle|Ring|Pinky))|[LR]_Hand(?!.*(Thumb|Index|Mid|Ring|Pinky))|[LR]_Wrist|^wrist[LR]|hand[LR]/i);
  const [thighR, thighL] = side(/UpLeg|[LR]_Thigh|leg1[LR]|thigh/i);
  const [calfR, calfL] = side(/(Left|Right)Leg|[LR]_Knee|leg2[LR]|calf|shin/i);
  const head = find(model, /head/i, SEG);
  const chest = find(model, /Spine2|Spine_3|spine3/i) ?? find(model, /Spine1|Spine_2|spine2/i) ?? find(model, /spine|chest/i);

  /** Lleva un hueso a apuntar hacia `dir` (espacio del modelo), girando lo mínimo desde donde está. */
  const aim = (bone: THREE.Bone | null, child: THREE.Object3D | null, dir: THREE.Vector3) => {
    if (!bone || !child) return;
    body.updateMatrixWorld(true);
    const cur = wp(child).sub(wp(bone)).normalize();
    const delta = new THREE.Quaternion().setFromUnitVectors(cur, dir.clone().normalize());
    const target = delta.multiply(wq(bone));
    bone.quaternion.copy(wq(bone.parent!).invert().multiply(target));
  };
  /** Gira un hueso alrededor de un eje del espacio del modelo. */
  const turnBone = (bone: THREE.Object3D | null, axis: THREE.Vector3, angle: number) => {
    if (!bone || !angle) return;
    body.updateMatrixWorld(true);
    const target = new THREE.Quaternion().setFromAxisAngle(axis.clone().normalize(), angle).multiply(wq(bone));
    bone.quaternion.copy(wq(bone.parent!).invert().multiply(target));
  };
  const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);

  // Postura de combate: el torso un poco inclinado hacia delante
  turnBone(chest, X, 0.07);

  // Dedos de cada mano: cadenas de falanges (pulgar, índice, medio, anular, meñique)
  type Fingers = Partial<Record<"thumb" | "index" | "middle" | "ring" | "pinky", THREE.Bone[]>>;
  const fingersOf = (hand: THREE.Bone | null): Fingers => {
    const res: Fingers = {};
    if (!hand) return res;
    for (const c of hand.children) {
      const m = /thumb|index|middle|mid|ring|pinky/i.exec(c.name);
      if (!(c as THREE.Bone).isBone || !m) continue;
      const chain: THREE.Bone[] = [];
      let b: THREE.Object3D | undefined = c;
      while (b && (b as THREE.Bone).isBone && chain.length < 4) {
        chain.push(b as THREE.Bone);
        b = b.children.find((x) => (x as THREE.Bone).isBone && !SEG.test(x.name));
      }
      const key = m[0].toLowerCase() === "mid" ? "middle" : m[0].toLowerCase();
      res[key as keyof Fingers] = chain;
    }
    return res;
  };
  const fingR = fingersOf(handR), fingL = fingersOf(handL);

  // Pose de descanso de brazos, manos, dedos y cabeza: cada agarre parte siempre de ella
  const posed = [chest, upR, foreR, handR, upL, foreL, handL, head, ...Object.values(fingR).flat(), ...Object.values(fingL).flat()]
    .filter((b): b is THREE.Bone => !!b);
  const rest = new Map(posed.map((b) => [b, b.quaternion.clone()]));
  const resetPose = () => { for (const [b, q] of rest) b.quaternion.copy(q); };

  // ---- Brazos: cinemática inversa de dos huesos (hombro, codo, muñeca) ----
  const armLen = (up: THREE.Bone | null, fore: THREE.Bone | null, hand: THREE.Bone | null) =>
    up && fore && hand ? [wp(fore).distanceTo(wp(up)), wp(hand).distanceTo(wp(fore))] : [0, 0];
  const lenR = armLen(upR, foreR, handR), lenL = armLen(upL, foreL, handL);
  /** Lleva la muñeca a `target` doblando el codo hacia `pole` (todo en el espacio del modelo). */
  const reach = (up: THREE.Bone | null, fore: THREE.Bone | null, hand: THREE.Bone | null, [a, b]: number[], target: THREE.Vector3, pole: THREE.Vector3) => {
    if (!up || !fore || !hand || !a || !b) return;
    body.updateMatrixWorld(true);
    const S = wp(up);
    const toT = target.clone().sub(S);
    const d = THREE.MathUtils.clamp(toT.length(), Math.abs(a - b) + 1e-3, a + b - 1e-3);
    const u = toT.normalize();
    const cosA = THREE.MathUtils.clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1);
    const perp = pole.clone().addScaledVector(u, -pole.dot(u)).normalize();
    const elbow = S.clone().addScaledVector(u, a * cosA).addScaledVector(perp, a * Math.sqrt(1 - cosA * cosA));
    aim(up, fore, elbow.clone().sub(S));
    aim(fore, hand, S.addScaledVector(u, d).sub(elbow));
  };

  /** Orienta la mano: `f` hacia donde apuntan los nudillos (muñeca → dedo medio) y `s` del índice al meñique. */
  const orientHand = (hand: THREE.Bone | null, fg: Fingers, f: THREE.Vector3, sdir: THREE.Vector3) => {
    const mid = fg.middle?.[0] ?? fg.ring?.[0], ix = fg.index?.[0], pk = fg.pinky?.[0] ?? fg.ring?.[0];
    if (!hand || !mid || !ix || !pk) return;
    body.updateMatrixWorld(true);
    const H = wp(hand);
    const cf = wp(mid).sub(H).normalize();
    const cs = wp(pk).sub(wp(ix)); cs.addScaledVector(cf, -cs.dot(cf)).normalize();
    const tf = f.clone().normalize();
    const ts = sdir.clone().addScaledVector(tf, -sdir.dot(tf)).normalize();
    const mC = new THREE.Matrix4().makeBasis(cf, cs, cf.clone().cross(cs));
    const mT = new THREE.Matrix4().makeBasis(tf, ts, tf.clone().cross(ts));
    const delta = new THREE.Quaternion().setFromRotationMatrix(mT.multiply(mC.transpose()));
    const target = delta.multiply(wq(hand));
    hand.quaternion.copy(wq(hand.parent!).invert().multiply(target));
  };

  /** Cierra los dedos hacia la palma: ángulos (rad) por falange; `rest` para los dedos no nombrados. */
  const curl = (fg: Fingers, palm: THREE.Vector3, k: Partial<Record<keyof Fingers | "rest", number[]>>) => {
    for (const [name, chain] of Object.entries(fg) as [keyof Fingers, THREE.Bone[]][]) {
      const ang = k[name] ?? k.rest ?? [];
      chain.forEach((b, j) => {
        body.updateMatrixWorld(true);
        const next = chain[j + 1];
        const d = next ? wp(next).sub(wp(b)) : wp(b).sub(wp(chain[j - 1] ?? b.parent!));
        const axis = d.normalize().cross(palm);
        if (axis.lengthSq() > 1e-6) turnBone(b, axis, ang[j] ?? 0);
      });
    }
  };

  /** Brazos de reposo sin arma. */
  const defaultArms = () => {
    aim(upR, foreR, new THREE.Vector3(-0.2, -0.9, 0.34));
    aim(foreR, handR, new THREE.Vector3(0.12, -0.25, 0.96));
    aim(upL, foreL, new THREE.Vector3(-0.22, -0.6, 0.77));
    aim(foreL, handL, new THREE.Vector3(-0.5, -0.02, 0.86));
  };
  defaultArms();
  body.updateMatrixWorld(true);

  // ---- Arma en las manos: dos posturas que se mezclan ----
  //  - "carry": de pie y relajado, el arma cruzada delante del cuerpo (culata junto a la cadera derecha,
  //    mano izquierda en el guardamanos frente al pecho, cañón hacia delante y a la izquierda);
  //  - "aim": al disparar, culata al hombro y torso de perfil.
  type PoseSnap = { q: Map<THREE.Bone, THREE.Quaternion>; gp: THREE.Vector3; gq: THREE.Quaternion };
  let held: THREE.Group | null = null;
  let snaps: { carry: PoseSnap; aim: PoseSnap } | null = null;
  /** Lado del filo del arma blanca en la mano (en su propio espacio). */
  let meleeEdge: THREE.Vector3 | null = null;
  let aimT = 0, aimUntil = 0, clock = 0;

  /** Base ortonormal del arma: cañón hacia `fw`, parte de arriba lo más cerca posible de `upHint`. */
  const weaponQuat = (fw: THREE.Vector3, upHint: THREE.Vector3) => {
    const f = fw.clone().normalize();
    const u = upHint.clone().addScaledVector(f, -upHint.dot(f)).normalize();
    return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(u.clone().cross(f), u, f));
  };

  /** Coloca el arma y resuelve brazos, manos, dedos, torso y cabeza para una postura. */
  const solvePose = (o: THREE.Object3D, g: THREE.Group, pts: ReturnType<typeof gripPoints>, kind: WeaponHold, mode: "carry" | "aim", key?: MotionKey): PoseSnap => {
    resetPose();
    const carry = mode === "carry";
    // pose de un golpe de arma blanca (de meleestyles.ts, en el espacio de la cámara: X derecha, -Z al
    // frente) pasada al espacio del modelo (X izquierda, Z al frente)
    // la punta del arma va adonde se ve en primera persona; el brazo se estira hacia ella
    const tipCam = key ? key.p.clone().addScaledVector(key.b, 0.9) : null;
    let kb = tipCam ? new THREE.Vector3(-tipCam.x, tipCam.y, -tipCam.z).normalize() : null;
    const kc = key ? new THREE.Vector3(-key.cut.x, key.cut.y, -key.cut.z) : null;
    // torso de perfil al apuntar con rifle (el hombro izquierdo adelante); de frente al llevarla; en un
    // golpe, el torso acompaña a la hoja (gira a la derecha al armar y a la izquierda al cortar)
    const twist = kb ? THREE.MathUtils.clamp(kb.x * 0.42, -0.42, 0.42)
      : carry ? (kind === "rifle" ? -0.08 : 0) : kind === "rifle" ? -0.3 : kind === "melee" ? -0.15 : 0;
    turnBone(chest, Y, twist);
    const shoulder = upR ? wp(upR) : new THREE.Vector3(-0.19, 1.42, 0);
    if (kind === "rifle" && carry) {
      // empuñadura junto a la cadera derecha, el arma cruzada en diagonal hacia arriba y a la izquierda
      o.position.copy(pts.grip).negate();
      g.position.set(shoulder.x + 0.05, shoulder.y - 0.43, 0.2);
      g.quaternion.copy(weaponQuat(new THREE.Vector3(0.62, 0.3, 0.73), new THREE.Vector3(-0.25, 1, -0.15)));
    } else if (kind === "rifle") {
      o.position.copy(pts.stock).negate();
      g.position.copy(shoulder).add(new THREE.Vector3(0.07, -0.07, 0.15));
      g.quaternion.setFromEuler(new THREE.Euler(0.07, 0.06, 0, "YXZ"));
    } else if (kind === "pistol") {
      o.position.copy(pts.grip).negate();
      if (carry) { g.position.set(-0.06, shoulder.y - 0.4, 0.3); g.quaternion.setFromEuler(new THREE.Euler(0.55, 0.12, 0, "YXZ")); }
      else { g.position.set(-0.05, shoulder.y - 0.25, 0.42); g.quaternion.setFromEuler(new THREE.Euler(0.12, 0.05, 0, "YXZ")); }
    } else if (key && kb) {
      // golpe: la mano donde la pone la pose (desde los ojos, sin pasar del largo del brazo) y la hoja
      // hacia donde apunta la pose
      o.position.copy(pts.grip).negate();
      const eye = new THREE.Vector3(0, shoulder.y + 0.22, 0.08);
      const tip = eye.add(new THREE.Vector3(-tipCam!.x, tipCam!.y, -tipCam!.z));
      const arm = lenR[0] + lenR[1] > 0 ? lenR[0] + lenR[1] : 0.55;
      g.position.copy(shoulder).add(tip.clone().sub(shoulder).setLength(arm * 0.72));
      kb = tip.sub(g.position).normalize();
      const upHint = Math.abs(kb.y) > 0.9 ? Z : Y;
      g.quaternion.copy(weaponQuat(kb, upHint));
      if (meleeEdge) {
        // el filo hacia donde corre la hoja
        const full = g.quaternion.clone().multiply(new THREE.Quaternion().setFromAxisAngle(Y, Math.PI));
        const blade = new THREE.Vector3(0, 0, -1).applyQuaternion(full);
        const e = meleeEdge.clone().applyQuaternion(full);
        e.addScaledVector(blade, -e.dot(blade)).normalize();
        const want = kc!.clone().addScaledVector(blade, -blade.dot(kc!));
        if (want.lengthSq() < 1e-4) want.copy(Y).addScaledVector(blade, -blade.y);
        want.normalize();
        const ang = Math.atan2(blade.dot(e.clone().cross(want)), e.dot(want));
        g.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(blade, ang));
      }
    } else {
      o.position.copy(pts.grip).negate();
      g.position.set(-0.17, shoulder.y - 0.42, 0.27);
      g.quaternion.setFromEuler(new THREE.Euler(-1.0, 0.12, 0, "YXZ")); // la hoja hacia arriba y adelante
      if (meleeEdge) {
        // girar el arma sobre su hoja para que el filo mire al frente (golpea con el filo, no con el lomo)
        const full = g.quaternion.clone().multiply(new THREE.Quaternion().setFromAxisAngle(Y, Math.PI));
        const blade = new THREE.Vector3(0, 0, -1).applyQuaternion(full);
        const e = meleeEdge.clone().applyQuaternion(full);
        e.addScaledVector(blade, -e.dot(blade)).normalize();
        const want = Z.clone().addScaledVector(blade, -blade.dot(Z)).normalize();
        const ang = Math.atan2(blade.dot(e.clone().cross(want)), e.dot(want));
        g.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(blade, ang));
      }
    }
    inner.updateMatrixWorld(true);
    const toModel = (p: THREE.Vector3) => inner.worldToLocal(o.localToWorld(p.clone())); // p en el espacio propio del arma
    // ejes del arma en el espacio del modelo
    const fw = Z.clone().applyQuaternion(g.quaternion);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(g.quaternion);
    const rw = fw.clone().cross(up).normalize(); // a la derecha del arma
    const lw = rw.clone().negate();
    const v = (a: THREE.Vector3, ka: number, b: THREE.Vector3, kb: number, c?: THREE.Vector3, kc = 0) =>
      a.clone().multiplyScalar(ka).addScaledVector(b, kb).addScaledVector(c ?? a, c ? kc : 0).normalize();
    const gripM = toModel(pts.grip);
    // mano derecha: nudillos hacia delante y abajo, del índice (gatillo) al meñique hacia abajo
    const fR = kind === "melee" ? v(Z.clone().addScaledVector(fw, -Z.dot(fw)), 1, lw, 0.3) : v(fw, 0.88, up, -0.42, lw, 0.15);
    const sR = kind === "melee" ? fw.clone().negate() : v(up, -0.95, fw, -0.3);
    const palmR = fR.clone().cross(sR).normalize();
    const poleR = carry ? new THREE.Vector3(-0.45, -1, -0.55) : kind === "rifle" ? new THREE.Vector3(-0.5, -1, -0.05) : new THREE.Vector3(-0.6, -1, -0.2);
    reach(upR, foreR, handR, lenR, gripM.clone().addScaledVector(fR, -0.08).addScaledVector(palmR, -0.03), poleR);
    orientHand(handR, fingR, fR, sR);
    curl(fingR, palmR, kind === "melee"
      ? { thumb: [0.5, 0.45, 0.3], rest: [1.35, 1.45, 1.0] }
      : { thumb: [0.35, 0.3, 0.2], index: [0.25, 0.45, 0.35], rest: [1.3, 1.4, 0.9] });
    // mano izquierda
    let fL: THREE.Vector3, sL: THREE.Vector3, at: THREE.Vector3 | null = null, poleL = new THREE.Vector3(0.4, -1, 0.05);
    if (kind === "rifle") {
      // bajo el guardamanos, con la palma hacia arriba
      fL = v(fw, 0.8, rw, 0.55, up, 0.15); sL = fw.clone().negate();
      at = toModel(pts.fore!);
      if (carry) poleL = new THREE.Vector3(0.6, -1, -0.3);
      // si el brazo no llega, la mano se desliza por el guardamanos hacia la empuñadura
      if (upL && lenL[0]) {
        const sh = wp(upL), max = (lenL[0] + lenL[1]) * 0.94;
        const back = Math.max(0, at.distanceTo(gripM) - 0.13);
        for (let t = 0; t < back && at.clone().addScaledVector(fw, -t).addScaledVector(fL, -0.075).distanceTo(sh) > max; t += 0.01) at.addScaledVector(fw, -0.01);
      }
    } else if (kind === "pistol") {
      // envuelve la mano derecha desde la izquierda
      fL = v(fw, 0.6, rw, 0.6, up, -0.35); sL = v(up, -0.9, fw, -0.3);
      at = gripM.clone().addScaledVector(lw, 0.035).addScaledVector(up, -0.025);
      poleL = new THREE.Vector3(0.6, -1, carry ? -0.3 : 0);
    } else {
      fL = v(Z.clone().addScaledVector(fw, -Z.dot(fw)), 1, rw, 0.3); sL = fw.clone().negate();
      if (pts.grip2) at = toModel(pts.grip2);
      poleL = new THREE.Vector3(0.6, -1, -0.2);
    }
    const palmL = sL.clone().cross(fL).normalize();
    if (at) {
      reach(upL, foreL, handL, lenL, at.addScaledVector(fL, -0.075).addScaledVector(palmL, -0.035), poleL);
      orientHand(handL, fingL, fL, sL);
      curl(fingL, palmL, kind === "melee" ? { thumb: [0.5, 0.45, 0.3], rest: [1.35, 1.45, 1.0] } : kind === "pistol" ? { thumb: [0.3, 0.2, 0.1], rest: [1.2, 1.2, 0.8] } : { thumb: [0.4, 0.2, 0.1], rest: [1.0, 1.1, 0.8] });
    } else {
      // arma blanca de una mano: el brazo izquierdo suelto, un poco adelantado
      reach(upL, foreL, handL, lenL, new THREE.Vector3(0.24, shoulder.y - 0.55, 0.1), new THREE.Vector3(0.3, -0.2, -1));
      curl(fingL, new THREE.Vector3(-1, 0, 0.3).normalize(), { thumb: [0.2, 0.2, 0.1], rest: [0.45, 0.55, 0.4] });
    }
    // la cabeza sigue mirando al frente aunque el torso gire; al apuntar baja hacia la mira
    turnBone(head, Y, -twist);
    turnBone(head, X, carry ? 0.04 : kind === "rifle" ? 0.13 : key ? 0.04 : 0.08);
    if (!carry && kind === "rifle") turnBone(head, Z, 0.07);
    return { q: new Map(posed.map((b) => [b, b.quaternion.clone()])), gp: g.position.clone(), gq: g.quaternion.clone() };
  };

  /** Mezcla dos posturas (`t` = 0 la primera, 1 la segunda). */
  const blendSnaps = (from: PoseSnap, to: PoseSnap, t: number) => {
    if (!held) return;
    for (const b of posed) {
      const a = from.q.get(b), c = to.q.get(b);
      if (a && c) b.quaternion.slerpQuaternions(a, c, t);
    }
    held.position.lerpVectors(from.gp, to.gp, t);
    held.quaternion.slerpQuaternions(from.gq, to.gq, t);
  };
  const applyBlend = (t: number) => { if (snaps) blendSnaps(snaps.carry, snaps.aim, t); };

  // ---- Golpes de arma blanca: las poses de cada golpe se calculan la primera vez que hacen falta ----
  let meleeHold: { o: THREE.Object3D; g: THREE.Group; pts: ReturnType<typeof gripPoints> } | null = null;
  let swingSnaps = new WeakMap<MotionKey, PoseSnap>();
  let swingKeys: MotionKey[] | null = null, swingStart = 0, swingDur = 0.4;
  const snapFor = (k: MotionKey): PoseSnap => {
    if (!snaps || !meleeHold || k.t <= 0 || k.t >= 1) return snaps!.aim; // reposo = postura de guardia
    let sn = swingSnaps.get(k);
    if (!sn) {
      const keepO = meleeHold.o.position.clone();
      sn = solvePose(meleeHold.o, meleeHold.g, meleeHold.pts, "melee", "aim", k);
      meleeHold.o.position.copy(keepO);
      swingSnaps.set(k, sn);
    }
    return sn;
  };
  const swing = (style: MeleeStyle | undefined, seconds: number, variant: number) => {
    if (!snaps || !meleeHold || animMode) return;
    const m = styleOf(style);
    swingKeys = m.variants[variant % m.variants.length];
    swingStart = clock; swingDur = Math.max(0.2, seconds);
    for (const k of swingKeys) snapFor(k);
    aimUntil = clock + seconds + 1.2;
  };

  // ---- Soldado animado con otra arma: que no le atraviese los brazos ni el cuerpo ----
  // La animación se hizo con otro rifle; un arma más gruesa o más larga se metería en el bíceps, el
  // antebrazo o el torso. Se busca el giro más pequeño del arma alrededor de la muñeca derecha que la
  // saque del cuerpo sin alejar el guardamanos de la mano izquierda. La mano derecha gira lo mismo (sigue
  // cerrada sobre la empuñadura) y la izquierda se lleva al guardamanos del arma nueva.
  type GunFit = { rot: THREE.Vector3; move: THREE.Vector3; fore: THREE.Vector3 };
  /**
   * `node`: matriz del espacio del arma al del nodo del rifle original; `wp`: sus puntos de agarre.
   * Además del giro, la mano puede agarrar un poco más abajo (o más adelante o atrás) en la empuñadura,
   * sin salirse de ella: así un cajón grueso no se le mete en la mano ni en el antebrazo.
   */
  const fitGun = (o: THREE.Object3D, node: THREE.Matrix4, wpts: { grip: THREE.Vector3; gripLow: number }): GunFit => {
    const A = gunAlign!;
    const k = A.scale; // metros → unidades del nodo
    // la palma izquierda de la animación: se mueve con el arma (mismo giro y desplazamiento)
    const fore0 = A.palmL.clone();
    // puntos del arma en su espacio y en el del nodo
    o.updateMatrixWorld(true);
    const inv = o.matrixWorld.clone().invert();
    const all: { p: THREE.Vector3; handle: boolean }[] = [];
    o.traverse((c) => {
      const m = c as THREE.Mesh;
      const pos = m.isMesh ? m.geometry.getAttribute("position") : null;
      if (!pos) return;
      const local = inv.clone().multiply(m.matrixWorld);
      const step = Math.max(1, Math.floor(pos.count / 600));
      for (let i = 0; i < pos.count; i += step) {
        const po = new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(local);
        // la empuñadura misma (los puntos de agarre están en el mismo espacio): la mano la rodea
        const handle = Math.abs(po.z - wpts.grip.z) < 0.045 && po.y < wpts.grip.y + 0.03;
        all.push({ p: po.applyMatrix4(node), handle });
      }
    });
    const W = A.wrist, grip0 = A.grip;
    const MAX = 0.45; // giro máximo ~26°
    const maxLift = THREE.MathUtils.clamp(wpts.grip.y - wpts.gripLow - 0.04, 0, 0.05);
    const tmp = new THREE.Vector3();
    // cerca de la mano: solo para la mano; lejos: para brazos y cuerpo (si algún giro los puede acercar)
    const near = all.filter(({ p, handle }) => !handle && p.distanceTo(grip0) < 0.14 * k).map(({ p }) => p);
    const pts = all.filter(({ p }) => p.distanceTo(grip0) >= 0.1 * k).map(({ p }) => p).filter((p) => {
      const reachR = p.distanceTo(W) * MAX + 0.06 * k;
      return A.samples.some((sm) => sm.caps.some(([a, b, r]) => segDist(p, a, b, tmp) < r + reachR));
    });
    const thin = (arr: THREE.Vector3[], n: number) => { if (arr.length <= n) return arr; const st = arr.length / n, out: THREE.Vector3[] = []; for (let i = 0; i < arr.length; i += st) out.push(arr[Math.floor(i)]); return out; };
    const P = thin(pts, 1000), Nr = thin(near, 400);
    const ax = new THREE.Vector3(1, 0, 0).applyQuaternion(A.q), ay = new THREE.Vector3(0, 1, 0).applyQuaternion(A.q), az = new THREE.Vector3(0, 0, 1).applyQuaternion(A.q);
    const q = new THREE.Quaternion(), qa = new THREE.Quaternion(), qb = new THREE.Quaternion();
    const rp = new THREE.Vector3(), f1 = new THREE.Vector3(), T = new THREE.Vector3(), ha = new THREE.Vector3(), hb = new THREE.Vector3();
    const HAND_R = 0.042 * k;
    const setPose = (x: number[]) => {
      q.setFromAxisAngle(ay, x[0]).multiply(qa.setFromAxisAngle(ax, x[1])).multiply(qb.setFromAxisAngle(az, x[2]));
      // subir el arma respecto a la mano = agarrar más abajo; adelante/atrás = a lo largo de la empuñadura
      T.copy(ay).multiplyScalar(x[3] * k).addScaledVector(az, x[4] * k).applyQuaternion(q);
    };
    const place = (p: THREE.Vector3, out: THREE.Vector3) => out.copy(p).sub(W).applyQuaternion(q).add(W).add(T);
    const parts = (x: number[]) => {
      setPose(x);
      place(fore0, f1);
      let pen = 0, hand = 0;
      for (const sm of A.samples) {
        for (const p of P) {
          place(p, rp);
          for (let c = 0; c < sm.caps.length; c++) {
            const [a, b, r, w] = sm.caps[c];
            if (c === 3 && rp.distanceTo(f1) < 0.1 * k) continue; // el antebrazo izquierdo llega al guardamanos
            const d = segDist(rp, a, b, tmp);
            if (d < r) pen += w * (r - d) * (r - d);
          }
        }
        if (sm.hand) {
          // la mano gira con el arma: se compara en el espacio ya girado
          ha.copy(sm.hand[0]).sub(W).applyQuaternion(q).add(W);
          hb.copy(sm.hand[1]).sub(W).applyQuaternion(q).add(W);
          for (const p of Nr) { place(p, rp); const d = segDist(rp, ha, hb, tmp); if (d < HAND_R) hand += (HAND_R - d) * (HAND_R - d); }
        }
      }
      const n = A.samples.length * k * k;
      return { pen: pen / n, hand: hand / n };
    };
    const cost = (x: number[]) => {
      const { pen, hand } = parts(x);
      // la mano izquierda: que el guardamanos no se aleje de donde la pone la animación ni quede fuera de su alcance
      let reachCost = 0;
      for (const sm of A.samples) {
        if (!sm.foreL || !sm.shoulderL) continue;
        reachCost += Math.max(0, f1.distanceTo(A.palmL) / k - 0.06) ** 2;
        const far = f1.distanceTo(sm.shoulderL) / k - (lenL[0] + lenL[1]) * 0.92;
        if (far > 0) reachCost += 20 * far * far;
      }
      reachCost /= A.samples.length;
      return pen + 3 * hand + 0.5 * reachCost + 0.004 * (x[0] * x[0] + x[1] * x[1] + 0.5 * x[2] * x[2]) + 2 * (x[3] * x[3] + x[4] * x[4]);
    };
    let best = [0, 0, 0, 0, 0], bestC = cost(best);
    const base = bestC;
    const tryX = (x: number[]) => {
      if (Math.abs(x[0]) > MAX || Math.abs(x[1]) > MAX || Math.abs(x[2]) > MAX * 0.6 || x[3] < -0.01 || x[3] > maxLift || Math.abs(x[4]) > 0.015) return;
      const c = cost(x);
      if (c < bestC - 1e-9) { bestC = c; best = x; }
    };
    const scanMove = () => { const b = best; for (let l = -0.01; l <= maxLift + 1e-6; l += 0.01) for (const sl of [-0.015, 0, 0.015]) tryX([b[0], b[1], b[2], l, sl]); };
    const scanRot = (step: number, n: number, nr: number) => {
      const b = best;
      for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) for (let m = -nr; m <= nr; m++) tryX([b[0] + i * step, b[1] + j * step, b[2] + m * step, b[3], b[4]]);
    };
    // dónde agarra, luego el giro (de grueso a fino) y otra vez dónde agarra
    scanMove();
    scanRot(0.175, 3, 1);
    scanRot(0.052, 2, 1);
    scanMove();
    if (dbgFit) {
      const b0 = parts([0, 0, 0, 0, 0]), b1 = parts(best);
      dbgFit.push({ base, best: bestC, yaw: best[0], pitch: best[1], roll: best[2], lift: best[3], slide: best[4], maxLift,
        penBase: b0.pen, penBest: b1.pen, handBase: b0.hand, handBest: b1.hand, pts: P.length, near: Nr.length });
    }
    setPose(best);
    const rot = new THREE.Vector3();
    const ang = 2 * Math.acos(THREE.MathUtils.clamp(q.w, -1, 1));
    if (ang > 1e-4) rot.set(q.x, q.y, q.z).normalize().multiplyScalar(ang);
    // la palma se apoya en el arma: si el guardamanos nuevo es más delgado (o más grueso), se acerca
    // (o se aparta) hasta quedar a ~3 cm de su superficie
    const palm = place(fore0, new THREE.Vector3());
    let nearest: THREE.Vector3 | null = null, nd = 0.15 * k;
    for (const { p } of all) { place(p, rp); const d = rp.distanceTo(palm); if (d < nd) { nd = d; nearest = rp.clone(); } }
    if (nearest) palm.copy(nearest).add(palm.clone().sub(nearest).setLength(0.03 * k));
    return { rot, move: T.clone(), fore: palm };
  };
  /** Giro del arma (en el espacio del nodo) y dónde queda su guardamanos; null si no hace falta. */
  let gunFit: { q: THREE.Quaternion; fore: THREE.Vector3 } | null = null;
  // reutilizados en cada cuadro
  const qT = new THREE.Quaternion(), qU = new THREE.Quaternion(), qV = new THREE.Quaternion(), qW = new THREE.Quaternion();
  const vS = new THREE.Vector3(), vE = new THREE.Vector3(), vH = new THREE.Vector3(), vT = new THREE.Vector3(), vU = new THREE.Vector3(), vP = new THREE.Vector3();
  /** Gira `bone` (en el mundo) lo mínimo para que el tramo `from`→`to` pase a apuntar hacia `dir`. */
  const turnTowards = (bone: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3, dir: THREE.Vector3) => {
    const delta = qU.setFromUnitVectors(vU.subVectors(to, from).normalize(), vP.copy(dir).normalize());
    const world = qV.copy(delta).multiply(bone.getWorldQuaternion(qW));
    bone.quaternion.copy(bone.parent!.getWorldQuaternion(qW).invert().multiply(world));
  };
  /**
   * Tras cada cuadro de la animación: la mano derecha gira con el arma y la izquierda va a su guardamanos.
   * Todo en el mundo y actualizando solo las cadenas de huesos que hacen falta (es barato: se hace en cada
   * cuadro por cada soldado visible).
   */
  const applyGunFit = () => {
    if (!gunFit || !gunNode || !gunAlign) return;
    const nq = gunNode.getWorldQuaternion(qT);
    if (handR && handR.parent && gunFit.q.w < 0.99999) {
      // giro en el mundo = giro del nodo · ajuste · giro del nodo⁻¹, aplicado sobre la mano
      const rw = qU.copy(nq).multiply(gunFit.q).multiply(qV.copy(nq).invert());
      rw.multiply(handR.getWorldQuaternion(qW));
      handR.quaternion.copy(handR.parent.getWorldQuaternion(qV).invert().multiply(rw));
    }
    if (handL && upL && foreL) {
      // la muñeca izquierda se desplaza lo mismo que la palma (de la animación al arma nueva)
      const nm = gunNode.matrixWorld;
      const shift = vT.copy(gunFit.fore).applyMatrix4(nm).sub(vU.copy(gunAlign.palmL).applyMatrix4(nm));
      if (shift.lengthSq() < 1e-6) return;
      const S = upL.getWorldPosition(vS), E = foreL.getWorldPosition(vE), H = handL.getWorldPosition(vH);
      const a = S.distanceTo(E), b = E.distanceTo(H);
      const target = H.clone().add(shift);
      // codo: en el mismo plano que en la animación
      const pole = E.clone().sub(S.clone().add(H).multiplyScalar(0.5));
      const toT = target.clone().sub(S);
      const d = THREE.MathUtils.clamp(toT.length(), Math.abs(a - b) + 1e-4, a + b - 1e-4);
      const u = toT.normalize();
      const cosA = THREE.MathUtils.clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1);
      const perp = pole.addScaledVector(u, -pole.dot(u)).normalize();
      const elbow = S.clone().addScaledVector(u, a * cosA).addScaledVector(perp, a * Math.sqrt(1 - cosA * cosA));
      turnTowards(upL, S, E, elbow.clone().sub(S));
      const E2 = foreL.getWorldPosition(new THREE.Vector3()), H2 = handL.getWorldPosition(new THREE.Vector3());
      turnTowards(foreL, E2, H2, S.addScaledVector(u, d).sub(E2));
    }
  };

  const holdWeapon = (o: THREE.Object3D | null, kind: WeaponHold) => {
    held?.removeFromParent();
    held = null; snaps = null; animMode = false; gunFit = null;
    meleeHold = null; swingKeys = null; swingSnaps = new WeakMap();
    if (action) { action.stop(); restoreBind(); }
    resetPose();
    if (!o) { defaultArms(); return; }
    const pts = gripPoints(o, kind);
    meleeEdge = kind === "melee" ? meleeGeometry(o).edge : null;
    if (gunAlign && action && mixer && gunNode && kind === "rifle") {
      // animación de artista: el arma ocupa el lugar exacto del rifle original y sigue a las manos
      const g = new THREE.Group();
      const turn = new THREE.Group();
      turn.rotation.y = Math.PI;
      o.position.copy(pts.grip).negate();
      o.traverse((c) => { const m = c as THREE.Mesh; if (m.isMesh) { m.castShadow = true; m.frustumCulled = false; } });
      turn.add(o);
      g.add(turn);
      g.position.copy(gunAlign.grip);
      g.quaternion.copy(gunAlign.q);
      g.scale.setScalar(gunAlign.scale);
      gunNode.add(g);
      held = g;
      animMode = true;
      if (!(globalThis as { __noGunFit?: boolean }).__noGunFit) {
        g.updateMatrix(); turn.updateMatrix(); o.updateMatrix();
        const node = g.matrix.clone().multiply(turn.matrix).multiply(o.matrix);
        // ajuste precalculado (gunfit.ts) o, si el arma es nueva, calculado ahora (una vez por modelo)
        const id = o.userData.weaponId as string | undefined;
        const pre = id && !(globalThis as { __gunFitRecompute?: boolean }).__gunFitRecompute ? GUN_FITS[skinId]?.[id] : undefined;
        const fit = pre
          ? { rot: new THREE.Vector3(pre[0], pre[1], pre[2]), move: new THREE.Vector3(pre[3], pre[4], pre[5]), fore: new THREE.Vector3(pre[6], pre[7], pre[8]) }
          : cached(o, `fit:${skinId}`, () => fitGun(o, node, { grip: pts.grip, gripLow: pts.gripLow }));
        if (!pre && dbgFit && id) dbgFit.push({ id, packed: [...fit.rot.toArray(), ...fit.move.toArray(), ...fit.fore.toArray()].map((x) => Math.round(x * 1e5) / 1e5) } as unknown as Record<string, number>);
        const q = fit.rot.lengthSq() > 1e-8 ? new THREE.Quaternion().setFromAxisAngle(fit.rot.clone().normalize(), fit.rot.length()) : new THREE.Quaternion();
        // gira alrededor de la muñeca derecha (la mano lo acompaña y no suelta la empuñadura) y se desliza
        // un poco en la mano
        g.position.sub(gunAlign.wrist).applyQuaternion(q).add(gunAlign.wrist).add(fit.move);
        g.quaternion.premultiply(q);
        gunFit = { q, fore: fit.fore };
      }
      action.reset().play();
      mixer.update(Math.random() * 3); // cada soldado en un momento distinto de la animación
      applyGunFit();
      return;
    }
    const g = new THREE.Group();
    const turn = new THREE.Group();
    turn.rotation.y = Math.PI; // el cañón pasa de -Z a +Z (el frente del modelo)
    o.traverse((c) => { const m = c as THREE.Mesh; if (m.isMesh) { m.castShadow = true; m.frustumCulled = false; } });
    turn.add(o);
    g.add(turn);
    inner.add(g);
    held = g;
    const aimSnap = solvePose(o, g, pts, kind, "aim");
    const carrySnap = solvePose(o, g, pts, kind, "carry");
    // las dos posturas deben colocar el arma igual respecto al modelo (misma referencia)
    const oCarry = o.position.clone();
    snaps = { carry: carrySnap, aim: aimSnap };
    // el arma se ancla de forma distinta en cada postura: se expresa todo respecto a la misma referencia
    if (kind === "rifle") {
      // al apuntar se usó la culata como ancla; se convierte a la referencia de la empuñadura
      const shift = pts.grip.clone().sub(pts.stock).applyQuaternion(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI, 0))).applyQuaternion(aimSnap.gq);
      aimSnap.gp.add(shift);
    }
    o.position.copy(oCarry);
    if (kind === "melee") meleeHold = { o, g, pts };
    aimT = 0;
    applyBlend(0);
  };

  /** El personaje apunta durante `seconds` (luego vuelve a la postura relajada). */
  const aimFor = (seconds = 1.6) => { aimUntil = clock + seconds; };

  // ---- Piernas: giro alrededor del eje X del modelo sobre la pose de descanso ----
  const legs = [thighR, thighL].map((thigh, i) => {
    const calf = i === 0 ? calfR : calfL;
    if (!thigh) return null;
    return {
      thigh, calf,
      thighRest: wq(thigh), thighParentInv: wq(thigh.parent!).invert(),
      calfRest: calf ? wq(calf) : null,
    };
  });
  // reutilizados en cada cuadro (sin crear basura para el recolector)
  const qA = new THREE.Quaternion(), qB = new THREE.Quaternion(), qC = new THREE.Quaternion();
  let stride = Math.random() * 2;
  const update = (dt: number, speed: number, airborne: boolean, slide = 0) => {
    clock += dt;
    // Deslizándose: recostado ~40° hacia atrás y bajado hasta casi tocar el suelo con la cadera
    // (al girar sobre los pies la cadera se iría hacia atrás: se adelanta el mismo trecho)
    lean.rotation.x = -0.7 * slide;
    lean.position.set(0, -0.36 * slide, 0.58 * slide);
    if (animMode && mixer) { mixer.update(dt); applyGunFit(); }
    if (snaps && swingKeys) {
      // golpe en curso: de pose en pose según la forma de atacar del arma
      const ph = (clock - swingStart) / swingDur;
      if (ph >= 1) { swingKeys = null; aimT = 1; applyBlend(1); }
      else { const { a, b, t } = motionAt(swingKeys, ph); blendSnaps(snapFor(a), snapFor(b), t); }
    } else if (snaps) {
      const target = clock < aimUntil ? 1 : 0;
      if (Math.abs(target - aimT) > 1e-3) {
        aimT += (target - aimT) * Math.min(1, dt * (target > aimT ? 12 : 4));
        applyBlend(aimT);
      }
    }
    const sp = Math.min(speed, 9);
    stride += dt * (2 + sp * 1.1);
    const amp = airborne ? 0 : Math.min(0.62, sp * 0.085);
    const s = Math.sin(stride * Math.PI);
    // quieto con animación de artista: las piernas las mueve la animación
    if (animMode && amp < 0.05 && !airborne && slide < 0.01) { inner.position.y = 0; return; }
    legs.forEach((leg, i) => {
      if (!leg) return;
      const sg = i === 0 ? 1 : -1;
      const tuck = airborne ? (i === 0 ? 0.5 : 0.3) : 0;
      // en guardia: pierna derecha un poco atrás, izquierda adelante y rodillas flexionadas
      // (al correr la zancada manda y la guardia desaparece)
      const guard = airborne || animMode ? 0 : 1 - Math.min(1, amp * 2.2);
      // ángulo positivo alrededor de X lleva la pierna hacia atrás; negativo, hacia delante
      let a = -(s * sg * amp + tuck) + (i === 0 ? 0.1 : -0.14) * guard;
      // deslizándose: la pierna derecha estirada hacia delante y la izquierda doblada debajo
      // (respecto al torso, que va recostado: por eso los ángulos son grandes)
      if (slide > 0) a = a * (1 - slide) - (i === 0 ? 2.05 : 1.55) * slide;
      const thighW = qA.setFromAxisAngle(X, a).multiply(leg.thighRest);
      leg.thigh.quaternion.copy(leg.thighParentInv).multiply(thighW);
      if (leg.calf && leg.calfRest) {
        let bend = Math.max(0, s * sg) * amp * 1.5 + tuck * 1.6 + 0.22 * guard;
        if (slide > 0) bend = bend * (1 - slide) + (i === 0 ? 0.15 : 1.75) * slide;
        const calfW = qB.setFromAxisAngle(X, a + bend).multiply(leg.calfRest);
        leg.calf.quaternion.copy(qC.copy(thighW).invert()).multiply(calfW);
      }
    });
    inner.position.y = (-Math.abs(Math.cos(stride * Math.PI)) * amp * 0.05 - (animMode ? 0 : 0.02 * (airborne ? 0 : 1 - Math.min(1, amp * 2.2)))) * (1 - slide);
  };

  // ---- Equipo ----
  // Medidas del cuerpo en la pose final, en el espacio del modelo
  const headPos = head ? wp(head) : new THREE.Vector3(0, PLAYER_HEIGHT - 0.22, 0);
  // alto de la cabeza; se acota porque algunas skins ya traen casco y su "cabeza" mide de más
  const headH = Math.min(0.25, Math.max(0.16, (PLAYER_HEIGHT - headPos.y) * (SKIN_FIX[skinId]?.head ?? 1)));
  const chestPos = chest ? wp(chest) : new THREE.Vector3(0, 1.25, 0);
  const shoulders = upR && upL ? Math.abs(wp(upL).x - wp(upR).x) : 0.38;
  const chestW = Math.max(0.3, shoulders * (SKIN_FIX[skinId]?.chest ?? 1));
  const holders: THREE.Object3D[] = [];
  let gearToken = 0;

  const place = async (id: string) => {
    const item = gearItem(id);
    const tpl = item ? await loadGear(id) : null;
    if (!item || !tpl) return null;
    const fix = GEAR_FIX[id] ?? {};
    const obj = tpl.clone(true);
    obj.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
    const pivot = new THREE.Group();
    pivot.add(obj);
    pivot.rotation.y = fix.yaw ?? 0;
    pivot.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(pivot), size = box.getSize(new THREE.Vector3()), ctr = box.getCenter(new THREE.Vector3());
    const holder = new THREE.Group();
    holder.add(pivot);
    let k = 1; const at = new THREE.Vector3();
    if (item.slot === "helmet") {
      // el casco cubre la cabeza: se escala por el alto de la cabeza
      k = (headH * 1.62) / Math.max(size.y, size.x * 0.9) * (fix.scale ?? 1);
      at.set(headPos.x, headPos.y + headH * (0.56 + (fix.dy ?? 0)), headPos.z + headH * (0.08 + (fix.dz ?? 0)));
    } else if (item.slot === "vest") {
      k = (chestW * 1.42) / size.x * (fix.scale ?? 1);
      at.set(chestPos.x, chestPos.y - 0.03 + headH * (fix.dy ?? 0), chestPos.z + 0.02 + headH * (fix.dz ?? 0));
    } else {
      k = (chestW * 0.85) / size.x * (fix.scale ?? 1);
      at.set(chestPos.x, chestPos.y - 0.1 + headH * (fix.dy ?? 0), chestPos.z - 0.04 - (size.z * k) / 2 + headH * (fix.dz ?? 0));
    }
    pivot.scale.setScalar(k);
    pivot.position.copy(ctr).multiplyScalar(-k);
    holder.position.copy(at);
    // se cuelga del hueso conservando su posición en el mundo, para que acompañe al cuerpo
    inner.add(holder);
    inner.updateMatrixWorld(true);
    const bone = item.slot === "helmet" ? head : chest;
    if (bone) bone.attach(holder);
    return holder;
  };

  const setGear = async (look: Look) => {
    const token = ++gearToken;
    const made = await Promise.all([look.helmet, look.vest, look.pack].filter(Boolean).map(place));
    if (token !== gearToken) { made.forEach((h) => h?.removeFromParent()); return; }
    holders.splice(0).forEach((h) => h.removeFromParent());
    for (const h of made) if (h) holders.push(h);
  };

  // ---- Rifle original del soldado animado: dónde está la empuñadura y hacia dónde apunta ----
  let gunAlign: GunAlign | null = null;
  if (mixer && action && gunNode && handR) {
    action.play();
    mixer.setTime(0.5);
    body.updateMatrixWorld(true);
    const inv = gunNode.matrixWorld.clone().invert();
    const pts: THREE.Vector3[] = [];
    gunNode.traverse((m) => {
      const mesh = m as THREE.Mesh;
      const pos = mesh.isMesh ? mesh.geometry.getAttribute("position") : null;
      if (!pos) return;
      const step = Math.max(1, Math.floor(pos.count / 3000));
      for (let i = 0; i < pos.count; i += step) pts.push(new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld).applyMatrix4(inv));
    });
    if (pts.length > 10) {
      // escala del nodo del rifle respecto al espacio del modelo (metros)
      const sGun = new THREE.Vector3().setFromMatrixScale(gunNode.matrixWorld).x / new THREE.Vector3().setFromMatrixScale(inner.matrixWorld).x;
      const { c, a1, a2 } = principalAxes(pts);
      // la palma de la mano derecha, en el espacio del rifle
      const mid = fingR.middle?.[0] ?? fingR.index?.[0];
      const hw = handR.getWorldPosition(new THREE.Vector3());
      const palm = (mid ? hw.clone().lerp(mid.getWorldPosition(new THREE.Vector3()), 0.6) : hw).applyMatrix4(inv);
      const r = 0.09 / sGun;
      const near = pts.filter((p) => p.distanceTo(palm) < r);
      const grip = near.length
        ? near.reduce((acc, p) => acc.add(p), new THREE.Vector3()).divideScalar(near.length)
        : pts.reduce((best, p) => (p.distanceTo(palm) < best.distanceTo(palm) ? p : best), pts[0]).clone();
      // el cañón apunta hacia el extremo más lejano de la mano derecha
      let maxP = -Infinity, minP = Infinity;
      for (const p of pts) { const d = p.clone().sub(grip).dot(a1); maxP = Math.max(maxP, d); minP = Math.min(minP, d); }
      const fwd = -minP > maxP ? a1.clone().negate() : a1.clone();
      // arriba: al sujetar un rifle, las dos muñecas quedan por debajo del eje del cañón (la derecha en
      // la empuñadura y la izquierda bajo el guardamanos)
      const below = (b: THREE.Bone | null) => {
        if (!b) return new THREE.Vector3();
        const d = b.getWorldPosition(new THREE.Vector3()).applyMatrix4(inv).sub(c);
        return d.addScaledVector(fwd, -d.dot(fwd)).normalize();
      };
      const down = below(handR).add(below(handL));
      const up = a2.dot(down) > 0 ? a2.clone().negate() : a2.clone();
      up.addScaledVector(fwd, -up.dot(fwd)).normalize();
      // la empuñadura real del rifle original, con el mismo análisis que las armas del juego
      const side = fwd.clone().cross(up); // X del espacio canónico (cañón -Z, arriba +Y)
      const back = fwd.clone().negate();
      const canon = pts.map((p) => new THREE.Vector3(p.dot(side), p.dot(up), p.dot(back)));
      const gc = gripFromPoints(canon, "rifle").grip;
      grip.copy(side).multiplyScalar(gc.x).addScaledVector(up, gc.y).addScaledVector(back, gc.z);
      const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(up.clone().cross(fwd), up, fwd));
      // el cuerpo en varios momentos de la animación, en el espacio del nodo del rifle: cápsulas (eje y
      // radio) de brazos, torso y piernas, la mano izquierda y el hombro izquierdo
      const k = 1 / sGun; // metros → unidades del nodo
      const hipsB = find(model, /hips|pelvis/i), neckB = find(model, /neck/i);
      // cápsulas: hueso inicial, hueso final, grosor por defecto (m), peso (los brazos cuentan más)
      const capDefs: [THREE.Object3D | null, THREE.Object3D | null, number, number][] = [
        [upR, foreR, 0.07, 1], [foreR, handR, 0.055, 1], [upL, foreL, 0.07, 1], [foreL, handL, 0.055, 1],
        [hipsB, chest, 0.15, 0.5], [chest, neckB, 0.15, 0.5], [thighR, calfR, 0.09, 0.3], [thighL, calfL, 0.09, 0.3],
      ];
      const samples: GunAlign["samples"] = [];
      const wrist = new THREE.Vector3(), palmL = new THREE.Vector3();
      const midL = fingL.middle?.[0] ?? fingL.index?.[0] ?? null;
      const T = clip.duration;
      for (let i = 0; i < 4; i++) {
        mixer.setTime(T * (0.1 + i * 0.22));
        body.updateMatrixWorld(true);
        if (!bodyRadii.has(skinId)) bodyRadii.set(skinId, measureRadii(model, capDefs));
        const radii = bodyRadii.get(skinId)!;
        const ninv = gunNode.matrixWorld.clone().invert();
        const at = (b: THREE.Object3D | null) => (b ? b.getWorldPosition(new THREE.Vector3()).applyMatrix4(ninv) : null);
        const caps: GunAlign["samples"][number]["caps"] = [];
        // el torso es ancho y plano: dos cápsulas lado a lado (de grosor = medio fondo del torso)
        const side = new THREE.Vector3(1, 0, 0).applyQuaternion(inner.getWorldQuaternion(new THREE.Quaternion())).transformDirection(ninv);
        capDefs.forEach(([a, b], j) => {
          const pa = at(a), pb = at(b);
          if (!pa || !pb) return;
          if (j === 4 || j === 5) {
            const off = Math.max(0, radii[j + 4] - radii[j]) * k;
            for (const sg of [-1, 1]) caps.push([pa.clone().addScaledVector(side, sg * off), pb.clone().addScaledVector(side, sg * off), radii[j] * k, capDefs[j][3]]);
          } else caps.push([pa, pb, radii[j] * k, capDefs[j][3]]);
        });
        wrist.add(at(handR)!);
        palmL.add(midL ? at(handL)!.lerp(at(midL)!, 0.6) : at(handL)!);
        const knuckle = at(fingR.middle?.[0] ?? fingR.index?.[0] ?? null);
        samples.push({ caps, hand: knuckle ? [at(handR)!, knuckle] : null, foreL: at(handL), shoulderL: at(upL) });
      }
      wrist.divideScalar(samples.length);
      palmL.divideScalar(samples.length);
      gunAlign = { grip, q, scale: k, wrist, palmL, samples };
    }
    action.stop();
    restoreBind();
    resetPose();
    defaultArms();
  }

  // ---- Caída por física al morir ----
  const isAncestor = (a: THREE.Object3D, b: THREE.Object3D) => { for (let o = b.parent; o; o = o.parent) if (o === a) return true; return false; };
  // la pelvis que mueve todo: el primer hueso por encima del pecho que también lleva las piernas
  let hips: THREE.Bone | null = null;
  if (thighR && chest) for (let o: THREE.Object3D | null = chest.parent; o; o = o.parent) if ((o as THREE.Bone).isBone && isAncestor(o, thighR)) { hips = o as THREE.Bone; break; }
  const [footR, footL] = side(/(Left|Right)Foot|[LR]_Foot|[LR]_Ankle|^leg3[LR]|foot/i);
  // Piezas rígidas que la animación movía sin colgar de ningún hueso (en el Operador: cargadores,
  // bolsillos y parches del chaleco). Al caer el cuerpo se quedarían flotando: se pegan al hueso más cercano.
  let looseParts: THREE.Object3D[] | null = null;
  const findLooseParts = () => {
    const parts: THREE.Object3D[] = [];
    const hasRig = (o: THREE.Object3D) => { let f = false; o.traverse((c) => { if ((c as THREE.Bone).isBone || (c as THREE.SkinnedMesh).isSkinnedMesh) f = true; }); return f; };
    const underBone = (o: THREE.Object3D) => { for (let p = o.parent; p; p = p.parent) if ((p as THREE.Bone).isBone) return true; return false; };
    model.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || (m as THREE.SkinnedMesh).isSkinnedMesh || underBone(m)) return;
      if (gunNode && (m === gunNode || isAncestor(gunNode, m))) return;
      let top: THREE.Object3D = m;
      while (top.parent && top.parent !== model && !hasRig(top.parent)) top = top.parent;
      if (!parts.includes(top)) parts.push(top);
    });
    return parts;
  };
  let rag: Ragdoll | null = null;
  let ragPose: [THREE.Object3D, THREE.Vector3, THREE.Quaternion, THREE.Vector3][] = [];
  let ragMoved: [THREE.Object3D, THREE.Object3D][] = [];
  const ragdoll = (push: RagdollPush): boolean => {
    if (!hips || !chest || !head || !upR || !foreR || !handR || !upL || !foreL || !handL || !thighR || !calfR || !thighL || !calfL) return false;
    if (rag) return true;
    body.updateMatrixWorld(true);
    // pose de vida (y lugar del arma), para volver a ella al reaparecer
    ragPose = [];
    model.traverse((o) => { if ((o as THREE.Bone).isBone) ragPose.push([o, o.position.clone(), o.quaternion.clone(), o.scale.clone()]); });
    if (held) ragPose.push([held, held.position.clone(), held.quaternion.clone(), held.scale.clone()]);
    ragMoved = [];
    looseParts ??= findLooseParts();
    const anchors = [hips, chest, head, upR, foreR, upL, foreL, thighR, calfR, thighL, calfL];
    const anchorPos = anchors.map((b) => b.getWorldPosition(new THREE.Vector3()));
    for (const part of looseParts) {
      if (!part.parent) continue;
      const c = new THREE.Box3().setFromObject(part).getCenter(new THREE.Vector3());
      let best = 0;
      anchorPos.forEach((p, i) => { if (p.distanceToSquared(c) < anchorPos[best].distanceToSquared(c)) best = i; });
      ragPose.push([part, part.position.clone(), part.quaternion.clone(), part.scale.clone()]);
      ragMoved.push([part, part.parent]);
      anchors[best].attach(part);
    }
    // en algunos esqueletos la mano o el pie cuelgan de un control aparte: se enganchan a su brazo o pierna
    for (const [end, limb] of [[handR, foreR], [handL, foreL], [footR, calfR], [footL, calfL]] as const) {
      if (end && !isAncestor(limb, end) && end.parent) { ragMoved.push([end, end.parent]); limb.attach(end); }
    }
    if (held && held.parent !== inner) { ragMoved.push([held, held.parent!]); inner.attach(held); }
    rag = new Ragdoll({ hips, chest, head, upR, foreR, handR, upL, foreL, handL, thighR, calfR, thighL, calfL,
      footR: footR && footR !== calfR ? footR : null, footL: footL && footL !== calfL ? footL : null }, held, push);
    return true;
  };
  const ragdollEnd = () => {
    if (!rag) return;
    rag = null;
    for (const [o, parent] of ragMoved) parent.add(o);
    for (const [o, p, q, sc] of ragPose) { o.position.copy(p); o.quaternion.copy(q); o.scale.copy(sc); }
    ragMoved = []; ragPose = [];
    body.updateMatrixWorld(true);
  };

  return { body, update, setGear, holdWeapon, aim: aimFor, swing, ragdoll, ragdollUpdate: (dt: number) => rag?.update(dt), ragdollEnd };
}

/**
 * Lugar del rifle original de un soldado animado, en el espacio de su nodo: empuñadura y orientación; `wrist` es la muñeca derecha y `samples`, el cuerpo en varios momentos de la animación
 * (cápsulas de brazos, torso y piernas), para encajar armas de otra forma sin que atraviesen al soldado.
 */
interface GunAlign {
  grip: THREE.Vector3; q: THREE.Quaternion; scale: number;
  wrist: THREE.Vector3;
  /** Palma izquierda en la animación (sobre el rifle original), promedio de las muestras. */
  palmL: THREE.Vector3;
  samples: { caps: [THREE.Vector3, THREE.Vector3, number, number][]; hand: [THREE.Vector3, THREE.Vector3] | null; foreL: THREE.Vector3 | null; shoulderL: THREE.Vector3 | null }[];
}
/** Grosor medido (m) de brazos, torso y piernas de cada skin animada (se mide una vez sobre su malla). */
const bodyRadii = new Map<string, number[]>();

/**
 * Grosor de cada cápsula medido sobre la malla con esqueleto en su pose actual: distancia al eje de los
 * vértices que mueve sobre todo el hueso inicial de la cápsula (percentil 85, sin las articulaciones).
 * Si un hueso no tiene vértices propios se deja el grosor por defecto.
 */
function measureRadii(model: THREE.Object3D, defs: [THREE.Object3D | null, THREE.Object3D | null, number, number][]): number[] {
  const dists: number[][] = defs.map(() => []);
  const widths: number[][] = defs.map(() => []);
  // ejes del modelo en el mundo: al frente (+Z) y a un lado (+X)
  const pq = model.parent ? model.parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
  const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(pq), lat = new THREE.Vector3(1, 0, 0).applyQuaternion(pq);
  const seg = defs.map(([a, b]) => (a && b ? [a.getWorldPosition(new THREE.Vector3()), b.getWorldPosition(new THREE.Vector3())] : null));
  const v = new THREE.Vector3(), d = new THREE.Vector3(), tmp = new THREE.Vector3();
  model.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (!m.isSkinnedMesh) return;
    const pos = m.geometry.getAttribute("position"), si = m.geometry.getAttribute("skinIndex"), sw = m.geometry.getAttribute("skinWeight");
    if (!pos || !si || !sw) return;
    const bones = m.skeleton.bones;
    const step = Math.max(1, Math.floor(pos.count / 12000));
    for (let i = 0; i < pos.count; i += step) {
      let best = 0, bw = -1;
      for (let c = 0; c < 4; c++) { const w = sw.getComponent(i, c); if (w > bw) { bw = w; best = si.getComponent(i, c); } }
      const bone = bones[best];
      // el hueso de la cápsula (o, en el torso, cualquier hueso de la columna entre sus extremos)
      let j = defs.findIndex(([a]) => a === bone);
      if (j < 0 && /spine|hips|pelvis/i.test(bone?.name ?? "")) j = defs.findIndex(([a], k) => k === 4 && a);
      if (j < 0 || !seg[j]) continue;
      m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld);
      // en el torso se elige el tramo más cercano (cadera-pecho o pecho-cuello)
      if (j === 4 && seg[5] && segDist(v, seg[5]![0], seg[5]![1], tmp) < segDist(v, seg[4]![0], seg[4]![1], tmp)) j = 5;
      const [a, b] = seg[j]!;
      d.subVectors(b, a);
      const t = v.clone().sub(a).dot(d) / Math.max(1e-9, d.lengthSq());
      if (t < 0.15 || t > 0.85) continue;
      if (j === 4 || j === 5) {
        // torso: fondo (hacia delante) y medio ancho por separado
        const off = v.clone().sub(a.clone().addScaledVector(d, t));
        const f = off.dot(fwd);
        if (f > 0) dists[j].push(f);
        widths[j].push(Math.abs(off.dot(lat)));
      } else dists[j].push(segDist(v, a, b, tmp));
    }
  });
  const parent = model.parent;
  // de unidades del mundo a metros del modelo: el modelo está dentro de `inner` (metros)
  const unit = parent ? parent.getWorldScale(new THREE.Vector3()).x : 1;
  const pct = (arr: number[], q: number, r0: number) => {
    const ds = arr.sort((x, y) => x - y);
    return ds.length < 30 ? r0 : THREE.MathUtils.clamp(ds[Math.floor(ds.length * q)] / unit, r0 * 0.5, r0 * 2.2);
  };
  const out = defs.map(([, , r0], j) => pct(dists[j], 0.85, r0));
  // detrás: medio ancho del torso (cadera-pecho y pecho-cuello)
  out.push(pct(widths[4], 0.9, 0.2), pct(widths[5], 0.9, 0.2));
  return out;
}

/** Distancia de un punto al segmento a-b. */
function segDist(p: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3, tmp: THREE.Vector3): number {
  tmp.subVectors(b, a);
  const l2 = tmp.lengthSq();
  const t = l2 > 0 ? THREE.MathUtils.clamp((p.x - a.x) * tmp.x + (p.y - a.y) * tmp.y + (p.z - a.z) * tmp.z, 0, l2) / l2 : 0;
  const dx = a.x + tmp.x * t - p.x, dy = a.y + tmp.y * t - p.y, dz = a.z + tmp.z * t - p.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

