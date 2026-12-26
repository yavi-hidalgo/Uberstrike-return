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
  if (kind === "melee") return { ...gripFromPoints(surfacePoints(o).all, kind), hueco: null };
  o.updateMatrixWorld(true);
  const pts: THREE.Vector3[] = [];
  o.traverse((c) => {
    const m = c as THREE.Mesh;
    const pos = m.isMesh ? m.geometry.getAttribute("position") : null;
    if (!pos) return;
    const step = Math.max(1, Math.floor(pos.count / 6000));
    for (let i = 0; i < pos.count; i += step) pts.push(new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld));
  });
  const g = gripFromPoints(pts, kind), e = kind === "rifle" ? trasGatillo(o, pts) : null;
  if (e) { g.grip.y = e.y; g.grip.z = e.z; }
  return { ...g, hueco: e && e.hueco };
}

/**
 * Empuñadura de un arma larga: lo que queda justo detrás del hueco del gatillo en su silueta de lado (lo más bajo del
 * arma suele ser el cargador). Devuelve null si no hay un hueco claro.
 */
function trasGatillo(o: THREE.Object3D, pts: THREE.Vector3[]): { y: number; z: number; hueco: THREE.Vector3 } | null {
  const h = 0.004, b = new THREE.Box3().setFromPoints(pts), L = b.max.z - b.min.z, nz = Math.ceil(L / h) + 5, ny = Math.ceil((b.max.y - b.min.y) / h) + 5;
  const lleno = new Uint8Array(nz * ny), v = new THREE.Vector3(), t = [0, 0, 0, 0, 0, 0];
  const pinta = (z: number, y: number) => { if (z >= 0 && y >= 0 && z < nz && y < ny) lleno[y * nz + z] = 1; };
  o.traverse((c) => {
    const m = c as THREE.Mesh, pos = m.isMesh ? m.geometry.getAttribute("position") : null;
    if (!pos) return;
    const q = new Float32Array(pos.count * 2), idx = m.geometry.index, n = idx ? idx.count : pos.count;
    for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld); q[i * 2] = (v.z - b.min.z) / h + 2; q[i * 2 + 1] = (v.y - b.min.y) / h + 2; }
    for (let i = 0; i + 2 < n; i += 3) {
      for (let j = 0; j < 3; j++) { const k = idx ? idx.getX(i + j) : i + j; t[j * 2] = q[k * 2]; t[j * 2 + 1] = q[k * 2 + 1]; }
      const [az, ay, bz, by, cz, cy] = t, area = (bz - az) * (cy - ay) - (cz - az) * (by - ay), s = Math.sign(area);
      // los bordes siempre se marcan (hay piezas más finas que una casilla); el interior, por filas
      for (let j = 0; j < 3; j++) {
        const z0 = t[j * 2], y0 = t[j * 2 + 1], z1 = t[(j * 2 + 2) % 6], y1 = t[(j * 2 + 3) % 6], pasos = Math.ceil(Math.max(Math.abs(z1 - z0), Math.abs(y1 - y0)));
        for (let k = 0; k <= pasos; k++) { const f = pasos ? k / pasos : 0; pinta(Math.round(z0 + (z1 - z0) * f), Math.round(y0 + (y1 - y0) * f)); }
      }
      if (!s) continue;
      const zm = Math.ceil(Math.min(az, bz, cz)), zM = Math.max(az, bz, cz), yM = Math.max(ay, by, cy);
      for (let y = Math.ceil(Math.min(ay, by, cy)); y <= yM; y++) for (let z = zm; z <= zM; z++) {
        if (((bz - az) * (y - ay) - (z - az) * (by - ay)) * s >= 0 && ((cz - bz) * (y - by) - (z - bz) * (cy - by)) * s >= 0 && ((az - cz) * (y - cy) - (z - cz) * (ay - cy)) * s >= 0) pinta(z, y);
      }
    }
  });
  // huecos cerrados: lo que el aire de afuera no alcanza
  const zona = new Uint8Array(nz * ny);
  const inunda = (de: number, marca: number) => {
    const r = { n: 0, z0: nz, z1: -1, y0: ny, y1: -1, casillas: [de] };
    zona[de] = marca;
    for (let i = 0; i < r.casillas.length; i++) {
      const k = r.casillas[i], z = k % nz, y = (k - z) / nz;
      r.n++; r.z0 = Math.min(r.z0, z); r.z1 = Math.max(r.z1, z); r.y0 = Math.min(r.y0, y); r.y1 = Math.max(r.y1, y);
      const mira = (q: number) => { if (!lleno[q] && !zona[q]) { zona[q] = marca; r.casillas.push(q); } };
      if (z) mira(k - 1); if (z < nz - 1) mira(k + 1); if (y) mira(k - nz); if (y < ny - 1) mira(k + nz);
    }
    return r;
  };
  type Hueco = ReturnType<typeof inunda>;
  inunda(0, 1);
  const huecos: Hueco[] = [];
  for (let k = 0; k < lleno.length; k++) if (!lleno[k] && !zona[k]) { const r = inunda(k, 2); if (r.n >= 6) huecos.push(r); }
  huecos.sort((a, c) => a.z0 - c.z0);
  // el gatillo parte su hueco en dos: se juntan si en alguna fila solo los separa algo fino
  const pegados = (a: Hueco, c: Hueco) => {
    if (c.z0 - a.z1 > 4 || Math.min(a.y1, c.y1) - Math.max(a.y0, c.y0) < 2) return false;
    const fin = new Map<number, number>();
    for (const k of a.casillas) { const z = k % nz, y = (k - z) / nz; fin.set(y, Math.max(fin.get(y) ?? -1, z)); }
    let mayor = 0;
    for (const [y, z] of fin) if (y >= c.y0 && y <= c.y1) { let n = 1; while (z + n < nz && lleno[y * nz + z + n]) n++; mayor = Math.max(mayor, n - 1); }
    return mayor <= 6;
  };
  for (let i = 0; i + 1 < huecos.length; i++) for (let j = i + 1; j < huecos.length; j++) {
    const a = huecos[i], c = huecos[j];
    if (!pegados(a, c)) continue;
    a.casillas.push(...c.casillas); a.n += c.n; a.z1 = Math.max(a.z1, c.z1); a.y0 = Math.min(a.y0, c.y0); a.y1 = Math.max(a.y1, c.y1); huecos.splice(j--, 1);
  }
  const fondo = (z: number) => { for (let y = 0; y < ny; y++) if (lleno[y * nz + z]) return y; return ny; };
  huecos.sort((a, c) => a.z1 - c.z1);
  for (const r of huecos) {
    if (r.n < 22 || r.y1 - r.y0 < 3 || r.z1 / nz < 0.34 || r.z1 / nz > 0.86) continue;
    // sobre el hueco va el cuerpo del arma y debajo solo el guardamonte
    const zc = Math.round((r.z0 + r.z1) / 2), yc = Math.round((r.y0 + r.y1) / 2);
    if (yc / ny > 0.68) continue;
    const grueso = (z: number, y: number, paso: number) => { let n = 0; while (y >= 0 && y < ny && !lleno[y * nz + z]) y += paso; while (y >= 0 && y < ny && lleno[y * nz + z]) { n++; y += paso; } return n; };
    const arriba = grueso(zc, yc, 1); let abajo = Infinity;
    for (let z = zc; z < r.z1; z++) abajo = Math.min(abajo, grueso(z, yc, -1));
    // a la altura del índice: hasta dónde llega el hueco y cuánto mide lo que hay detrás
    const y = Math.max(yc, r.y1 - 5); let ini = nz, fin = -1;
    for (const k of r.casillas) { const z = k % nz, f = (k - z) / nz; if (Math.abs(f - y) < 2) { ini = Math.min(ini, z); fin = Math.max(fin, z); } }
    let hondo = 0;
    const mide = () => { hondo = 0; while (hondo < 15 && lleno[y * nz + fin + 1 + hondo]) hondo++; };
    const aire = () => [0, 1].some((k) => zona[y * nz + fin + 1 + hondo + k] === 1);
    mide();
    // el gatillo y otras piezas finas dentro del hueco no cuentan
    for (let k = 0; k < 3 && fin >= 0 && hondo < 3 && !aire(); k++) { fin += hondo + 1; mide(); }
    if (abajo > 6 || abajo >= arriba || fin < 0 || (fin - ini) * h > 0.11) continue;
    let alza = 0.005;
    if (hondo < 8 && aire()) {
      // detrás del guardamonte hay aire: es una culata de escopeta, que nace más arriba y baja
      let baja = false; for (let z = fin + 6; z < Math.min(nz, fin + 25); z++) if (fondo(z) < r.y0) baja = true;
      if (!baja) continue;
      alza = -0.015; hondo = 15; for (let k = 0; k < 16 && fondo(fin + 9 + k) > r.y1 - 2; k++) hondo += 1 / 0.58;
    } else if (hondo < 3) continue;
    const z = fin - 2 + hondo * 0.58, borde = Math.max(...r.casillas.filter((k) => Math.abs((k - (k % nz)) / nz - y) < 2).map((k) => k % nz));
    return { hueco: new THREE.Vector3(0, b.min.y + (y - 2) * h, b.min.z + (Math.max((r.z0 + r.z1) / 2, borde - 5) - 2) * h), z: b.min.z + z * h, y: b.min.y + Math.max((y - 2) * h - 0.039, (fondo(Math.round(z + 2)) - 2) * h + alza) };
  }
  return null;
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
  // la hoja: desde un poco antes de la empuñadura hasta casi la punta
  const blade = pts.filter((p) => p.z < grip.z - 0.12 * L && p.z > box.min.z + 0.03 * L);
  const edge = new THREE.Vector3(0, 1, 0);
  if (blade.length < 20) return { grip, edge, length: L };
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
    if (Math.abs(dev) > 0.01 * L) return { grip, edge: w.clone().multiplyScalar(Math.sign(dev)), length: L };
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
  return { grip, edge, length: L };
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
 * el cargador o una empuñadura delantera, busca el tramo liso más cercano; nunca pasa de la boca. Evita el
 * cañón pelado si cerca hay guardamanos. Con `delante`, pide además que en ese tramo hacia la boca quepan los dedos:
 * que nada sobresalga por debajo y que no asomen por la punta. `alto`: cuánto mide el arma de abajo arriba en ese punto.
 */
export function puntoBajo(o: THREE.Object3D, z: number, grip: THREE.Vector3, tag: string, delante = 0): { y: number; z: number; alto: number } {
  return cached(o, `palma:${tag}:${delante}`, () => {
    const pts = surfacePoints(o).all;
    const box = new THREE.Box3().setFromPoints(pts), N = 60, L = box.max.z - box.min.z, low = new Array<number>(N).fill(Infinity), high = new Array<number>(N).fill(-Infinity);
    for (const p of pts) { const k = Math.min(N - 1, Math.max(0, Math.floor(((p.z - box.min.z) / L) * N))); if (p.y < low[k]) low[k] = p.y; if (p.y > high[k]) high[k] = p.y; }
    const alto = box.max.y - box.min.y, z0 = Math.min(grip.z - 0.12, Math.max(box.min.z + Math.min(0.1, L * 0.12), z));
    let mejor = { y: grip.y + 0.06, z: z0, alto: 0.08 }, coste = Infinity;
    for (let k = 0; k < N; k++) {
      const zk = box.min.z + ((k + 0.5) / N) * L, y = low[k];
      if (!Number.isFinite(y) || zk > grip.z - 0.1 || zk < box.min.z + 0.05) continue;
      // cuesta alejarse del sitio de siempre, que cuelgue algo (cuanto más bajo respecto a lo alto del arma) y lo delgado
      let sale = 0;
      for (let j = k; j >= 0 && (k - j) * (L / N) < delante; j--) if (Number.isFinite(low[j])) sale = Math.max(sale, y - low[j]);
      const c = Math.abs(zk - z0) + Math.min(0.2, sale * 7) + Math.max(0, box.min.z + delante - zk) * 3 + Math.max(0, (box.max.y - y) / alto - 0.55) * 0.5 + Math.max(0, 0.05 - (high[k] - y)) * 5;
      if (c < coste) { coste = c; mejor = { y, z: zk, alto: high[k] - y }; }
    }
    return mejor;
  });
}
