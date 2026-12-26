// Los personajes del juego: los dioses de Fuego, Aire, Agua y Tierra (diseño y modelos propios).
//
// Cada dios es un solo archivo (assets/dioses/<id>.glb): una malla con tres niveles de detalle, cuatro
// texturas y sus movimientos (correr, quieto, apuntar, en el aire, deslizarse y nadar) resueltos de
// antemano, con las hojas del faldón ya acomodadas a las piernas en cada postura. Aquí se mezclan esas
// posturas, se pone el arma en las manos y se dan los golpes de las armas blancas.
//
// Ejes: el personaje mira a -Z, su derecha es +X y el piso está en y = 0.
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { cierra, comodo, mide, MUNECA, PULGAR, type Medida } from "./mano";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { DEFAULT_SKIN, SKINS } from "../../shared/src/gear";
import type { MeleeStyle } from "../../shared/src/weapons";
import { gripPoints, puntoBajo, type WeaponHold } from "./agarre";
import { RELOJ, efectosDios, type Efectos } from "./halos";
import { ktx2Loader } from "./ktx";
import { motionAt, styleOf, type MotionKey } from "./meleestyles";
import { Ragdoll, type RagdollPush } from "./ragdoll";

export type { WeaponHold } from "./agarre";

export interface Character {
  /** Cuerpo del personaje, mirando hacia -Z (como el resto del juego). */
  body: THREE.Group;
  /** Avanza la animación según lo que hace el jugador. */
  update(dt: number, m: Movimiento): void;
  /** Pone el arma en las manos (o la quita). El arma debe venir con el cañón o la punta hacia -Z. */
  holdWeapon(o: THREE.Object3D | null, kind: WeaponHold): void;
  /** Pasa a la postura de tiro durante unos segundos (por ejemplo, al disparar). */
  aim(seconds?: number): void;
  /** Golpe con el arma blanca: su forma de atacar, cuánto dura y qué variante (golpe, revés...). */
  swing(style: MeleeStyle | undefined, seconds: number, variant: number): void;
  /** Al morir: el cuerpo cae por física y el arma se suelta. */
  ragdoll(push: RagdollPush): boolean;
  /** Avanza la caída. */
  ragdollUpdate(dt: number): void;
  /** Vuelve a la pose de antes de morir (al reaparecer). */
  ragdollEnd(): void;
  /** Libera lo propio de este personaje (la textura de sus huesos). */
  dispose(): void;
}
export interface Movimiento {
  /** Velocidad horizontal (m/s) y hacia dónde va respecto a donde mira (0 = al frente, + = a su izquierda). */
  speed: number; dir?: number;
  /** Saltando o cayendo. */
  airborne?: boolean;
  /** Deslizándose y nadando (0..1). */
  slide?: number; swim?: number;
}

// ---------- Datos de cada dios ----------
export type TipoArma = "nada" | "ak" | "rail" | "revolver" | "hoja";
type Conjunto = "corre" | "quieto" | "apunta";
interface CrudoArriba { dur: number; vel: number; e: number; dedos: [number[], number[]]; corre: number[]; quieto: number[]; apunta?: number[]; arma?: Partial<Record<Conjunto, number[]>>; izq?: Partial<Record<Conjunto, number[]>>; tronco?: number[] }
interface Crudo {
  abajo: Record<string, { n: number; d: number[]; f: number[] }>;
  arriba: Record<TipoArma, CrudoArriba>;
  faldas: [number[], number[], number[], number[], number[][]][][]; clavesFalda: string[];
  hombro: number[]; hunde: number[] | null; nucleoPecho: number[]; llamas: number[][] | null; huesos: [string, number, number[]][];
}
interface Ciclo { n: number; d: Float32Array; f: Float32Array }
interface Arriba { dur: number; vel: number; e: number; dedos: [Float32Array, Float32Array]; corre: Float32Array; quieto: Float32Array; apunta: Float32Array; arma: Record<Conjunto, Float32Array> | null; izq: Record<Conjunto, Float32Array> | null; tronco: Float32Array | null }
interface Plantilla {
  id: string; niveles: THREE.BufferGeometry[]; caja: THREE.Matrix4; material: THREE.MeshStandardMaterial; corona: THREE.BufferGeometry | null;
  abajo: Record<string, Ciclo>; arriba: Record<TipoArma, Arriba>; crudo: Crudo;
  /** Huesos de verdad (los primeros) y hojas del faldón (los demás, calculadas a mano). */
  nucleo: number; reposo: Float32Array; columnas: Float32Array;
}

/** Números por cuadro de la parte de abajo (cadera, tronco, cabeza y piernas) y de los brazos. */
const NA = 43, NB = 30;
/** Dónde empiezan los giros dentro de cada cuadro. */
const GA = [3, 7, 11, 15, 19, 23, 27, 31, 35, 39], GB = [3, 7, 11, 18, 22, 26];
/**
 * Armas con las que se resolvieron los agarres: su empuñadura y, desde ella, dónde apoya la palma izquierda
 * (`palma`: a qué distancia hacia la boca se busca; `y`, `z`: el apoyo encontrado en esa arma).
 */
export const REF: Record<Exclude<TipoArma, "nada">, { grip: THREE.Vector3; palma: number; y: number; z: number }> = {
  ak: { grip: new THREE.Vector3(0, -0.0297, 0.1781), palma: -0.3563, y: 0.0685, z: -0.3602 },
  rail: { grip: new THREE.Vector3(0, -0.0631, 0.1094), palma: -0.375, y: 0.0116, z: -0.3698 },
  revolver: { grip: new THREE.Vector3(0, -0.019, 0.0371), palma: 0, y: 0, z: 0 },
  hoja: { grip: new THREE.Vector3(0, -0.0129, 0.3375), palma: 0, y: 0, z: 0 },
};

/** Con qué agarre se lleva un arma: las largas con la empuñadura adelantada y sin gatillo a la vista (cañones) van como el fusil de riel. */
export function tipoAgarre(kind: WeaponHold, pts: { grip: THREE.Vector3; stock: THREE.Vector3; hueco: THREE.Vector3 | null }): Exclude<TipoArma, "nada"> {
  if (kind === "melee") return "hoja";
  if (kind === "pistol") return "revolver";
  return !pts.hueco && pts.stock.z - pts.grip.z > 0.4 ? "rail" : "ak";
}

/** Cuánto se cierran los dedos de la mano izquierda según lo grueso que es el guardamanos (0 = como en el fusil, 1 = puño). */
export const cierre = (alto: number) => Math.min(1, Math.max(0, (0.075 - alto) / 0.04));

const f32 = (a: number[], e: number) => Float32Array.from(a, (x) => x / e);
const plantillas = new Map<string, Promise<Plantilla | null>>();
const listas = new Map<string, Plantilla>();
let cargador: GLTFLoader | null = null;

/** Dios que corresponde a un aspecto (los nombres de antes caen en el de siempre). */
const idDios = (id: string) => (SKINS.some((s) => s.id === id) ? id : DEFAULT_SKIN);

/** Carga un dios (una sola vez). */
export function loadSkin(quien: string): Promise<unknown> {
  const id = idDios(quien);
  let p = plantillas.get(id);
  if (!p) plantillas.set(id, (p = carga(id).catch((e) => { console.warn(`No se pudo cargar el personaje ${id}`, e); plantillas.delete(id); return null; })));
  return p;
}

async function carga(id: string): Promise<Plantilla> {
  if (!cargador) { cargador = new GLTFLoader(); cargador.setMeshoptDecoder(MeshoptDecoder); cargador.setKTX2Loader(ktx2Loader); }
  const g = await cargador.loadAsync(`${import.meta.env.BASE_URL}assets/dioses/${id}.glb`);
  const malla = (n: string) => g.scene.getObjectByName(n) as THREE.Mesh | undefined;
  const m0 = malla("n0")!, crudo = g.scene.userData.mov as Crudo;
  m0.updateMatrix();
  const material = m0.material as THREE.MeshStandardMaterial;
  // el relieve se horneó con la misma base que usa three.js sin tangentes: el cargador le da la vuelta a la Y
  material.normalScale.set(1, 1);
  for (const t of [material.map, material.normalMap, material.roughnessMap, material.emissiveMap]) if (t) t.anisotropy = 4;
  const niveles = ["n0", "n1", "n2"].map((n) => malla(n)!.geometry);
  const H = crudo.huesos, nucleo = H.findIndex(([n]) => n.includes(":")), reposo = Float32Array.from(H.flatMap((h) => h[2]));
  // hojas del faldón: por columna p0, dn, en, eje y los tres pivotes (abajo, fuera, a lo largo del eje)
  const columnas = Float32Array.from(crudo.faldas.flatMap((f) => f.flatMap(([p0, dn, en, eje, piv]) => [...p0, ...dn, ...en, ...eje, ...piv.flat()])));
  const abajo: Record<string, Ciclo> = {};
  for (const [k, c] of Object.entries(crudo.abajo)) abajo[k] = { n: c.n, d: f32(c.d, 1e4), f: f32(c.f, 1e3) };
  const arriba = {} as Plantilla["arriba"];
  for (const [k, a] of Object.entries(crudo.arriba) as [TipoArma, CrudoArriba][]) {
    const tres = (o?: Partial<Record<Conjunto, number[]>>) => (o ? { corre: f32(o.corre!, 1e4), quieto: f32(o.quieto!, 1e4), apunta: f32((o.apunta ?? o.quieto)!, 1e4) } : null);
    arriba[k] = { dur: a.dur, vel: a.vel, e: a.e, dedos: [f32(a.dedos[0], 1e4), f32(a.dedos[1], 1e4)], corre: f32(a.corre, 1e4), quieto: f32(a.quieto, 1e4), apunta: f32(a.apunta ?? a.quieto, 1e4), arma: tres(a.arma), izq: tres(a.izq), tronco: a.tronco ? f32(a.tronco, 1e4) : null };
  }
  const p: Plantilla = { id, niveles, caja: m0.matrix.clone(), material, corona: malla("corona")?.geometry ?? null, abajo, arriba, crudo, nucleo, reposo, columnas };
  naturales(p);
  listas.set(id, p);
  return p;
}

/**
 * Muñecas de las armas largas: donde la pose las dobla más de lo cómodo, la mano gira sobre el sitio que agarra
 * y el brazo la sigue. El arma se queda donde estaba.
 */
function naturales(p: Plantilla) {
  const H = p.crudo.huesos, sitio = (n: string) => { const h = H.find((x) => x[0] === n)!, q = H[h[1]][2]; return V().set(h[2][0] - q[0], h[2][1] - q[1], h[2][2] - q[2]); };
  const lados = ["D", "I"].map((l) => {
    const de = (n: string) => sitio(n + l), nud = V(), pul = de("Index1").sub(de("Pinky1")), curva = V();
    for (const d of ["Index", "Middle", "Ring", "Pinky"]) { nud.add(de(d + 1)); curva.add(de(d + 3).normalize()).sub(de(d + 2).normalize()); }
    const eje = nud.multiplyScalar(0.7 / 4).clone(); nud.normalize();
    pul.addScaledVector(nud, -pul.dot(nud)).normalize();
    const palma = V().crossVectors(pul, nud); if (curva.dot(palma) < 0) palma.negate();
    const B = new THREE.Object3D(), E = new THREE.Object3D(), M = new THREE.Object3D(), q0 = Q(), p0 = V();
    E.position.copy(de("Ante")); M.position.copy(de("Mano"));
    return { nud, pul, palma, eje: eje.addScaledVector(palma, 0.035), B, E, M, q0, p0 };
  });
  type Lado = (typeof lados)[number];
  const lee = (L: Lado, a: Arr, i: number) => {
    L.B.position.fromArray(a, i); L.B.quaternion.fromArray(a, i + 3); L.E.quaternion.fromArray(a, i + 7); L.M.quaternion.fromArray(a, i + 11);
    L.q0.copy(L.B.quaternion).multiply(L.E.quaternion); L.p0.copy(L.E.position).applyQuaternion(L.B.quaternion).add(L.B.position).add(q3V.copy(L.M.position).applyQuaternion(L.q0)); L.q0.multiply(L.M.quaternion);
  };
  /** Suma a `d` por dónde le llega el antebrazo a la mano, visto desde ella. */
  const llega = (L: Lado, d: THREE.Vector3) => d.add(q3V.copy(L.M.position).normalize().applyQuaternion(q3.copy(L.M.quaternion).invert()));
  /** Giro de la mano sobre el arma que deja la muñeca dentro de lo cómodo. */
  const alivia = (L: Lado, d: THREE.Vector3) => {
    d.normalize();
    const n = d.dot(L.nud), a = comodo(Math.atan2(d.dot(L.palma), n), MUNECA.dorso, MUNECA.palma), b = comodo(Math.atan2(-d.dot(L.pul), n), MUNECA.pulgar, MUNECA.menique);
    return Q().setFromUnitVectors(L.nud.clone().addScaledVector(L.palma, Math.tan(a)).addScaledVector(L.pul, -Math.tan(b)).normalize(), d);
  };
  for (const t of ["ak", "rail"] as const) for (const c of ["quieto", "corre", "apunta"] as const) {
    const A = p.arriba[t], b = A[c], arma = A.arma![c], izq = A.izq![c], [D, I] = lados, N = b.length / NB;
    // al sostener el arma el codo derecho no pasa de la altura de la muñeca (tapaba la cara)
    if (c !== "corre") {
      lee(D, b, 0);
      const s = D.B.position, w = D.p0.clone().sub(s), e = D.E.position.clone().applyQuaternion(D.B.quaternion), eje = w.clone().normalize(), al = e.dot(eje), radio = e.clone().addScaledVector(eje, -al);
      const abajo = V().set(0, -1, 0).addScaledVector(eje, eje.y), tope = w.y - 0.01;
      const gira = V().crossVectors(radio, abajo).dot(eje) < 0 ? -1 : 1;
      let an = 0; while (an < 2 && q3V.copy(e).applyAxisAngle(eje, gira * an).y > tope) an += 0.02;
      if (an) { D.B.quaternion.premultiply(Q().setFromAxisAngle(eje, gira * an)); alcanza(D.B, D.E, D.M, D.p0, D.q0); D.B.quaternion.toArray(b, 3); D.E.quaternion.toArray(b, 7); D.M.quaternion.toArray(b, 11); }
    }
    for (let vez = 0; vez < 3; vez++) {
      const d = V();
      for (let k = 0; k < N; k++) { lee(D, b, k * NB); llega(D, d); }
      let R = alivia(D, d), corre = D.eje.clone().sub(D.eje.clone().applyQuaternion(R));
      for (let k = 0; k < N; k++) {
        const i = k * NB; lee(D, b, i);
        alcanza(D.B, D.E, D.M, D.p0.add(q3V.copy(corre).applyQuaternion(D.q0)), D.q0.multiply(R));
        D.B.quaternion.toArray(b, i + 3); D.E.quaternion.toArray(b, i + 7); D.M.quaternion.toArray(b, i + 11);
      }
      // el arma, vista desde la mano ya girada, sigue en su sitio
      const inv = R.clone().invert();
      q3V.fromArray(arma, 0).sub(corre).applyQuaternion(inv).toArray(arma, 0); q3.fromArray(arma, 3).premultiply(inv).toArray(arma, 3);
      // la izquierda va donde la lleva el arma
      const pose = (k: number) => {
        lee(D, b, k * NB); lee(I, b, k * NB + 15);
        q3V.fromArray(arma, 0).applyQuaternion(D.q0).add(D.p0); q3.fromArray(arma, 3).premultiply(D.q0);
        alcanza(I.B, I.E, I.M, V().fromArray(izq, 0).applyQuaternion(q3).add(q3V), Q().fromArray(izq, 3).premultiply(q3));
      };
      d.set(0, 0, 0);
      for (let k = 0; k < N; k++) { pose(k); llega(I, d); }
      R = alivia(I, d); corre = I.eje.clone().sub(I.eje.clone().applyQuaternion(R));
      q3.fromArray(izq, 3); q3V.fromArray(izq, 0).add(corre.applyQuaternion(q3)).toArray(izq, 0); q3.multiply(R).toArray(izq, 3);
    }
  }
}

// ---------- Cuentas con giros sueltos dentro de arreglos (sin crear basura en cada cuadro) ----------
type Arr = Float32Array;
/** out = a·(1−t) + b·t, con los giros (`G`, dónde empieza cada uno) por el camino corto y normalizados. */
function mezcla(out: Arr, a: Arr, ia: number, b: Arr, ib: number, t: number, n: number, G: number[]) {
  for (let i = 0, k = 0; i < n;) {
    if (G[k] !== i) { out[i] = a[ia + i] + (b[ib + i] - a[ia + i]) * t; i++; continue; }
    const x = ia + i, y = ib + i, s = a[x] * b[y] + a[x + 1] * b[y + 1] + a[x + 2] * b[y + 2] + a[x + 3] * b[y + 3] < 0 ? -t : t, r = 1 - t;
    const q0 = a[x] * r + b[y] * s, q1 = a[x + 1] * r + b[y + 1] * s, q2 = a[x + 2] * r + b[y + 2] * s, q3 = a[x + 3] * r + b[y + 3] * s, l = 1 / Math.hypot(q0, q1, q2, q3);
    out[i] = q0 * l; out[i + 1] = q1 * l; out[i + 2] = q2 * l; out[i + 3] = q3 * l;
    i += 4; k++;
  }
}
const suave = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const Q = () => new THREE.Quaternion(), V = () => new THREE.Vector3();
const UNO = Q(), EJE_X = new THREE.Vector3(1, 0, 0), EJE_Y = new THREE.Vector3(0, 1, 0), MEDIA = Q().setFromAxisAngle(EJE_Y, Math.PI);

/** Esqueleto que calcula él mismo las hojas del faldón (dos columnas de tres tramos por hoja). */
class Esqueleto extends THREE.Skeleton {
  readonly giros: Arr;
  constructor(huesos: THREE.Bone[], private p: Plantilla, private cadera: THREE.Bone) {
    super(huesos, huesos.map(() => IDENT));
    this.giros = new Float32Array(p.columnas.length / 21 * 3);
  }
  override update() {
    const { nucleo, reposo: r, columnas: c } = this.p, m = this.boneMatrices as unknown as Arr;
    if (!m) return;
    for (let i = 0; i < nucleo; i++) escribe(m, i * 16, this.bones[i].matrixWorld.elements, r[i * 3], r[i * 3 + 1], r[i * 3 + 2]);
    const w = this.cadera.matrixWorld.elements;
    for (let k = 0, o = 0, h = nucleo; o < c.length; o += 21) {
      const ex = c[o + 9], ey = c[o + 10], ez = c[o + 11];
      let x = 0, y = 0;
      for (let j = 0; j < 3; j++, h++, k++) {
        const an = this.giros[k], s = Math.sin(an), q = Math.cos(an), t = 1 - q, pj = o + 12 + j * 3, z = c[pj + 2], L = LOCAL;
        L[0] = t * ex * ex + q; L[1] = t * ex * ey + s * ez; L[2] = t * ex * ez - s * ey;
        L[4] = t * ex * ey - s * ez; L[5] = t * ey * ey + q; L[6] = t * ey * ez + s * ex;
        L[8] = t * ex * ez + s * ey; L[9] = t * ey * ez - s * ex; L[10] = t * ez * ez + q;
        for (let i = 0; i < 3; i++) L[12 + i] = c[o + i] + c[o + 3 + i] * x + c[o + 6 + i] * y + c[o + 9 + i] * z;
        // mundo = cadera · local
        for (let a = 0; a < 4; a++) for (let b = 0; b < 3; b++) MUNDO[a * 4 + b] = w[b] * L[a * 4] + w[4 + b] * L[a * 4 + 1] + w[8 + b] * L[a * 4 + 2] + (a === 3 ? w[12 + b] : 0);
        escribe(m, h * 16, MUNDO, r[h * 3], r[h * 3 + 1], r[h * 3 + 2]);
        if (j < 2) { const u = c[pj + 3] - c[pj], v = c[pj + 4] - c[pj + 1]; x += u * q - v * s; y += u * s + v * q; }
      }
    }
    if (this.boneTexture) this.boneTexture.needsUpdate = true;
  }
}
const IDENT = new THREE.Matrix4(), LOCAL = new Array<number>(16).fill(0), MUNDO = new Array<number>(16).fill(0);
/** m[o..] = M · trasladar(−reposo). */
function escribe(m: Arr, o: number, M: ArrayLike<number>, x: number, y: number, z: number) {
  for (let i = 0; i < 3; i++) { m[o + i] = M[i]; m[o + 4 + i] = M[4 + i]; m[o + 8 + i] = M[8 + i]; m[o + 12 + i] = M[12 + i] - M[i] * x - M[4 + i] * y - M[8 + i] * z; }
  m[o + 3] = m[o + 7] = m[o + 11] = 0; m[o + 15] = 1;
}

/** Muestra un nivel de detalle según lo grande que se ve (cuenta el aumento de la mira). */
class Niveles extends THREE.Object3D {
  readonly isLOD = true; readonly autoUpdate = true;
  constructor(private mallas: THREE.SkinnedMesh[], private efectos: Efectos) { super(); this.add(...mallas); }
  update(cam: THREE.Camera) {
    const e = this.matrixWorld.elements, c = cam.matrixWorld.elements;
    const fov = (cam as THREE.PerspectiveCamera).fov ?? 60, d = Math.hypot(e[12] - c[12], e[13] - c[13], e[14] - c[14]) * Math.tan((fov * Math.PI) / 360) / 0.7265;
    const n = d < 8 ? 0 : d < 24 ? 1 : 2;
    this.mallas.forEach((m, i) => { m.visible = i === n; });
    for (const o of this.efectos.menudos) o.visible = d < 16;
  }
}

/** Construye un personaje con el dios dado (debe estar cargado con `loadSkin`). */
export function buildCharacter(quien: string): Character | null {
  const p = listas.get(idDios(quien));
  return p ? new Dios(p) : null;
}

// ---------- Dedos a la medida de cada arma ----------
/** Cómo cierra un dios las manos sobre un arma: giros de los dedos y lo que se corre el arma en la mano (y la mano izquierda en el arma). */
interface Ajuste { der: THREE.Quaternion[]; izq: THREE.Quaternion[] | null; mueve: THREE.Vector3; izqMueve: THREE.Vector3 }
const ajustes = new Map<string, Ajuste>(), manos = new Map<string, Medida[]>(), cola: (() => void)[] = [];
let turno = false;
/** Hace una tarea corta cuando el navegador está libre, de a una por vez, para no trabar el juego. */
function enRatos(tarea: () => void) {
  cola.push(tarea);
  if (turno) return;
  turno = true;
  const libre = (f: () => void) => (window.requestIdleCallback ? window.requestIdleCallback(f, { timeout: 400 }) : setTimeout(f, 30));
  const sigue = () => { cola.shift()?.(); if (cola.length) libre(sigue); else turno = false; };
  libre(sigue);
}
/** Las dos manos de un dios (derecha e izquierda), medidas en su malla. */
function manosDe(p: Plantilla): Medida[] {
  let m = manos.get(p.id);
  if (!m) manos.set(p.id, (m = ["D", "I"].map((l) => {
    const H = p.crudo.huesos, pos = new Map(H.filter(([n]) => n.endsWith(l)).map(([n, , r]) => [n.slice(0, -1), V().fromArray(r)]));
    return mide(p.niveles[0], p.caja, H.map(([n]) => (n.endsWith(l) ? n.slice(0, -1) : "")), pos);
  })));
  return m;
}
const pedidos = new Map<string, ((a: Ajuste) => void)[]>();
/** Resuelve en dos ratos (derecha e izquierda) cómo cierra las manos este dios sobre el arma `o`, y avisa. */
function ajuste(clave: string, p: Plantilla, tipo: Exclude<TipoArma, "nada">, o: THREE.Object3D, izqMueve: THREE.Vector3, hueco: THREE.Vector3 | null, listo: (a: Ajuste) => void) {
  const ya = pedidos.get(clave);
  if (ya) { ya.push(listo); return; }
  pedidos.set(clave, [listo]);
  const A = p.arriba[tipo], arma = A.arma!.quieto, larga = tipo !== "hoja", escala = 1 / A.e, paso = 0.007, a: Ajuste = { der: [], izq: null, mueve: V(), izqMueve };
  const eje = (v: THREE.Vector3, k: number, q: THREE.Quaternion) => v.clone().multiplyScalar(k).applyQuaternion(q);
  const fin = () => { ajustes.set(clave, a); pedidos.get(clave)!.forEach((f) => f(a)); pedidos.delete(clave); };
  enRatos(() => {
    // la mano vista desde el arma
    const m = manosDe(p)[0], q = Q().fromArray(arma, 3).normalize().invert(), w = V().fromArray(arma).multiplyScalar(-escala).applyQuaternion(q), w0 = w.clone();
    a.der = cierra(o, m, w, q, escala, { aparta: eje(m.palma, -1, q), desde: 0.03, hasta: 0.03, palma: true, paso, ...(larga ? { corre: [eje(m.nud, 0.02, q), eje(m.pul, 0.02, q)], pulgar: PULGAR[0], gatillo: REF[tipo].grip, hueco: hueco && hueco.clone().add(REF[tipo].grip) } : { corre: [eje(m.nud, 0.03, q), null] }) });
    a.mueve.copy(w).sub(w0); o.position.sub(a.mueve);
    if (!larga || !A.izq) { fin(); return; }
    izqMueve.addScaledVector(a.mueve, -A.e);
    enRatos(() => {
      const izq = A.izq!.quieto, m = manosDe(p)[1], q = Q().fromArray(izq, 3).normalize(), w = V().fromArray(izq).add(izqMueve).multiplyScalar(escala), w0 = w.clone();
      a.izq = cierra(o, m, w, q, escala, { aparta: eje(m.palma, -1, q), corre: [eje(m.nud, 0.014, q), V().set(0, 0, 0.028)], pulgar: PULGAR[1], paso });
      izqMueve.addScaledVector(w.sub(w0), A.e);
      fin();
    });
  });
}

const ESFERA = new THREE.Sphere(new THREE.Vector3(0, 0.95, 0), 1.35);
/** Teclas de un golpe ya resueltas para este cuerpo: giro del pecho y de la cabeza, y brazos. */
interface Tecla { tronco: Arr; brazos: Arr }

class Dios implements Character {
  readonly body = new THREE.Group();
  private h: Record<string, THREE.Bone> = {};
  private esq: Esqueleto;
  // postura de este cuadro
  private a = new Float32Array(NA); private a2 = new Float32Array(NA); private b = new Float32Array(NB); private b2 = new Float32Array(NB);
  private f: Arr; private f2: Arr;
  private tronco = new Float32Array(8);
  // pesos suavizados
  private wCorre = 0; private wAire = 0; private wApunta = 0; private rumbo = 0;
  private fase = Math.random(); private reloj = Math.random() * 10; private apuntaHasta = 0;
  // arma en la mano
  private tipo: TipoArma = "nada";
  private sujeta: THREE.Group | null = null; private izqMueve = V();
  private golpe: { teclas: MotionKey[]; ini: number; dur: number } | null = null;
  private resueltas = new Map<MotionKey, Tecla>();
  private rag: Ragdoll | null = null;

  constructor(private p: Plantilla) {
    const H = p.crudo.huesos, falda = new THREE.Bone(), lista: THREE.Bone[] = [];
    H.forEach(([n, padre, r], i) => {
      if (i >= p.nucleo) { lista.push(falda); return; }
      const o = new THREE.Bone(); o.name = n; this.h[n] = o; lista.push(o);
      if (padre >= 0) { const q = H[padre][2]; o.position.set(r[0] - q[0], r[1] - q[1], r[2] - q[2]); lista[padre].add(o); }
    });
    this.esq = new Esqueleto(lista, p, this.h.Cadera);
    this.f = new Float32Array(this.esq.giros.length); this.f2 = new Float32Array(this.esq.giros.length);
    const mallas = p.niveles.map((g) => {
      const m = new THREE.SkinnedMesh(g, p.material);
      m.bind(this.esq, p.caja); // la matriz de la caja deshace la compresión de las posiciones
      m.castShadow = m.receiveShadow = true; m.boundingSphere = ESFERA.clone();
      return m;
    });
    const ef = efectosDios(p.id, { llamas: p.crudo.llamas, nucleo: p.crudo.nucleoPecho, corona: p.corona });
    if (ef.cabeza.length) this.h.Cabeza.add(...ef.cabeza);
    if (ef.pecho.length) this.h.Pecho.add(...ef.pecho);
    this.mallas = mallas;
    this.body.add(this.h.Cadera, new Niveles(mallas, ef));
    this.dedos();
    this.update(0, { speed: 0 });
    this.esq.giros.set(this.f);
  }
  private mallas: THREE.SkinnedMesh[];

  /** Postura de los dedos con el arma actual; `puno` cierra más la izquierda sobre los cañones finos. */
  private dedos(puno = 0) {
    this.p.arriba[this.tipo].dedos.forEach((d, l) => DEDOS.forEach((n, i) => this.h[n + "DI"[l]].quaternion.fromArray(d, i * 4)));
    if (puno > 0) { const c = this.p.arriba.hoja.dedos[0]; DEDOS.forEach((n, i) => this.h[n + "I"].quaternion.slerp(q1.set(c[i * 4], -c[i * 4 + 1], -c[i * 4 + 2], c[i * 4 + 3]).normalize(), puno)); }
  }

  dispose() { this.esq.dispose(); }
  aim(seconds = 1.6) { this.apuntaHasta = this.reloj + seconds; }

  // ---------- Cada cuadro ----------
  update(dt: number, m: Movimiento) {
    if (this.rag) return;
    this.reloj += dt; RELOJ.value = (performance.now() / 1000) % 3600;
    const { a, a2, f, f2, p } = this, A = p.arriba[this.tipo], ir = (x: number, a: number, sube: number, baja = sube) => x + (a - x) * (1 - Math.exp(-dt * (a > x ? sube : baja)));
    const des = m.slide ?? 0, nado = m.swim ?? 0, vel = m.speed;
    this.wCorre = ir(this.wCorre, suave(0.25, 3, vel), 12, 9);
    this.wAire = ir(this.wAire, m.airborne && nado < 0.5 ? 1 : 0, 14, 11);
    // al ir de lado la cadera gira hacia donde va; hacia atrás, las piernas corren al revés
    const dir = m.dir ?? 0, atras = Math.abs(dir) > 1.75, lado = atras ? dir - Math.sign(dir) * Math.PI : dir;
    this.rumbo = ir(this.rumbo, vel > 0.6 && des < 0.5 ? Math.max(-0.95, Math.min(0.95, lado)) : 0, 9);
    const ritmo = Math.min(1.5, Math.max(0.55, Math.pow(Math.max(vel, 0.01) / A.vel, 0.62)));
    this.fase = (this.fase + (dt / A.dur) * ritmo * (atras ? -1 : 1) + 1) % 1;

    // --- cadera, tronco, cabeza, piernas y faldón ---
    const C = p.abajo.corre, x = this.fase * C.n, i0 = Math.floor(x) % C.n, i1 = (i0 + 1) % C.n, t = x - Math.floor(x), nf = f.length;
    const base = p.abajo[this.tipo === "nada" ? "quieto" : "guardia"];
    mezcla(a, C.d, i0 * NA, C.d, i1 * NA, t, NA, GA);
    for (let i = 0; i < nf; i++) f[i] = C.f[i0 * nf + i] + (C.f[i1 * nf + i] - C.f[i0 * nf + i]) * t;
    const pon = (c: Ciclo, k: number, w: number) => {
      if (w < 0.002) return;
      mezcla(a, a, 0, c.d, k * NA, w, NA, GA);
      for (let i = 0; i < nf; i++) f[i] += (c.f[k * nf + i] - f[i]) * w;
    };
    pon(base, 0, 1 - this.wCorre);
    pon(p.abajo.aire, 0, this.wAire * (1 - des));
    pon(p.abajo.desliza, 0, des);
    if (nado > 0.002) {
      const N = p.abajo.nada, y = ((this.reloj / 1.15) % 1) * N.n, n0 = Math.floor(y) % N.n, n1 = (n0 + 1) % N.n, u = y - Math.floor(y);
      mezcla(a2, N.d, n0 * NA, N.d, n1 * NA, u, NA, GA);
      for (let i = 0; i < nf; i++) f2[i] = N.f[n0 * nf + i] + (N.f[n1 * nf + i] - N.f[n0 * nf + i]) * u;
      mezcla(a, a, 0, a2, 0, nado, NA, GA);
      for (let i = 0; i < nf; i++) f[i] += (f2[i] - f[i]) * nado;
    }
    const g = this.esq.giros; // las hojas se abren enseguida y caen con más calma
    for (let i = 0; i < nf; i++) g[i] += (f[i] - g[i]) * (1 - Math.exp(-dt * (f[i] > g[i] ? 60 : 13)));

    // --- brazos: corriendo, quieto o apuntando ---
    const apunta = this.reloj < this.apuntaHasta || des > 0.5;
    this.wApunta = ir(this.wApunta, apunta && this.tipo !== "nada" ? 1 : 0, 14, 4.5);
    const wc = this.wCorre * (1 - this.wAire * 0.6) * (1 - nado), wa = this.wApunta, b = this.b, K = A.corre.length / NB, z = this.fase * K, j0 = Math.floor(z) % K, j1 = (j0 + 1) % K;
    mezcla(b, A.corre, j0 * NB, A.corre, j1 * NB, z - Math.floor(z), NB, GB);
    mezcla(b, b, 0, A.quieto, 0, 1 - wc, NB, GB);
    if (wa > 0.002) mezcla(b, b, 0, A.apunta, 0, wa, NB, GB);
    // pecho y cabeza (respecto al cuerpo): al apuntar miran al frente aunque las piernas corran
    const T = this.tronco, G = p.abajo.guardia.d;
    for (let i = 0; i < 8; i++) T[i] = a[11 + i];
    const obj = A.tronco ?? null;
    if (wa > 0.002) mezcla(T, T, 0, obj ?? G, obj ? 0 : 11, wa * (1 - nado), 8, [0, 4]);
    if (this.golpe) this.golpea(T, b);

    // --- a los huesos ---
    const h = this.h, aliento = Math.sin(this.reloj * 1.7) * (1 - this.wCorre) * (1 - des);
    q1.setFromAxisAngle(EJE_Y, this.rumbo);
    h.Cadera.position.set(a[0], a[1] - 0.0022 * (1 + aliento), a[2]);
    qCad.fromArray(a, 3).premultiply(q1); h.Cadera.quaternion.copy(qCad);
    q1.setFromAxisAngle(EJE_Y, this.rumbo * 0.45);
    qCin.fromArray(a, 7).premultiply(q1); h.Cintura.quaternion.copy(q2.copy(qCad).invert().multiply(qCin));
    qPec.fromArray(T, 0).multiply(q1.setFromAxisAngle(EJE_X, 0.012 * aliento)); h.Pecho.quaternion.copy(q2.copy(qCin).invert().multiply(qPec));
    h.Cabeza.quaternion.copy(q2.copy(qPec).invert().multiply(q1.fromArray(T, 4)));
    for (let l = 0; l < 2; l++) {
      const s = "DI"[l], o = 19 + l * 12, w = l * 15, pierna = h["Pierna" + s].quaternion.fromArray(a, o + 4);
      h["Muslo" + s].quaternion.fromArray(a, o); h["Pie" + s].quaternion.fromArray(a, o + 8);
      this.rodilla(s, pierna);
      h["Brazo" + s].position.fromArray(b, w); h["Brazo" + s].quaternion.fromArray(b, w + 3);
      h["Ante" + s].quaternion.fromArray(b, w + 7); h["Mano" + s].quaternion.fromArray(b, w + 11);
    }
    this.arma(wc, wa);
    this.hombreras();
  }

  private rodilla(s: string, pierna: THREE.Quaternion) {
    const r = this.h["Rodilla" + s], hu = this.p.crudo.hunde;
    r.quaternion.slerpQuaternions(UNO, pierna, 0.5);
    r.position.copy(this.h["Pierna" + s].position);
    if (hu) { const an = 2 * Math.acos(Math.min(1, Math.abs(pierna.w))), k = Math.min(1, (an / Math.PI) * 2); r.position.add(v1.set(hu[0], hu[1], hu[2]).multiplyScalar(k).applyQuaternion(r.quaternion)); }
  }
  /** Las hombreras acompañan al brazo solo en parte. */
  private hombreras() {
    const o = this.p.crudo.hombro;
    for (let l = 0; l < 2; l++) {
      const s = "DI"[l], m = l ? -1 : 1, br = this.h["Brazo" + s];
      v1.set((m * o[0]) / 1e5, o[1] / 1e5, o[2] / 1e5); v2.set((m * o[3]) / 1e5, o[4] / 1e5, o[5] / 1e5).applyQuaternion(br.quaternion);
      q1.setFromUnitVectors(v1.normalize(), v2.normalize());
      for (const [n, k] of HOMBRERAS) { const g = this.h[n + s]; g.position.copy(br.position); g.quaternion.slerpQuaternions(UNO, q1, k); }
    }
  }

  // ---------- Arma en las manos ----------
  holdWeapon(o: THREE.Object3D | null, kind: WeaponHold) {
    this.sujeta?.removeFromParent();
    this.sujeta = null; this.golpe = null; this.resueltas.clear();
    if (!o) { this.tipo = "nada"; this.dedos(); return; }
    const pts = gripPoints(o, kind);
    const tipo = tipoAgarre(kind, pts);
    this.tipo = tipo; this.dedos();
    const A = this.p.arriba[tipo], ref = REF[tipo];
    // la palma izquierda va bajo el guardamanos de esta arma (sin meterse en el cargador)
    this.izqMueve.set(0, 0, 0);
    if (A.izq) {
      const s = puntoBajo(o, pts.grip.z + ref.palma, pts.grip, tipo, 0.09);
      this.izqMueve.set(0, s.y - pts.grip.y - ref.y, s.z - pts.grip.z - ref.z).multiplyScalar(A.e);
      this.dedos(cierre(s.alto));
    }
    // `sujeta` mira a +Z (así espera el arma la caída por física); dentro, el arma con su cañón a -Z
    const g = new THREE.Group(), vuelta = new THREE.Group();
    vuelta.quaternion.copy(MEDIA); g.scale.setScalar(A.e);
    o.position.copy(ref.grip).sub(pts.grip);
    o.traverse((c) => { const m = c as THREE.Mesh; if (m.isMesh) { m.castShadow = true; m.frustumCulled = true; } });
    // los dedos, a la medida de esta arma (la pistola ya viene ajustada): la primera vez se calcula en un rato libre
    const id = o.userData.weaponId as string | undefined;
    if (id && tipo !== "revolver") {
      const clave = `${this.p.id}|${id}`, listo = ajustes.get(clave);
      if (listo) this.ajusta(listo, o);
      else ajuste(clave, this.p, tipo, o.clone(), this.izqMueve.clone(), pts.hueco && pts.hueco.sub(pts.grip), (a) => { if (this.sujeta === g && !this.rag) this.ajusta(a, o); });
    }
    vuelta.add(o); g.add(vuelta); this.h.ManoD.add(g); this.sujeta = g;
  }
  private ajusta(a: Ajuste, o: THREE.Object3D) {
    o.position.sub(a.mueve);
    DEDOS.forEach((n, i) => { this.h[n + "D"].quaternion.copy(a.der[i]); if (a.izq) this.h[n + "I"].quaternion.copy(a.izq[i]); });
    if (a.izq) this.izqMueve.copy(a.izqMueve);
  }

  /** Coloca el arma en la mano derecha y lleva la izquierda al guardamanos. */
  private arma(wc: number, wa: number) {
    const A = this.p.arriba[this.tipo], g = this.sujeta, h = this.h;
    if (!g || !A.arma) return;
    mezcla(MZ, A.arma.quieto, 0, A.arma.corre, 0, wc, 7, G7); mezcla(MZ, MZ, 0, A.arma.apunta, 0, wa, 7, G7);
    pArma.fromArray(MZ, 0); qArma.fromArray(MZ, 3);
    g.position.copy(pArma); g.quaternion.copy(qArma).multiply(MEDIA);
    if (!A.izq || this.golpe) return;
    mezcla(MZ, A.izq.quieto, 0, A.izq.corre, 0, wc, 7, G7); mezcla(MZ, MZ, 0, A.izq.apunta, 0, wa, 7, G7);
    // todo respecto al pecho: hombro → codo → mano derecha → arma → mano izquierda
    const D = h.BrazoD, E = h.AnteD, M = h.ManoD;
    q1.copy(D.quaternion); v1.copy(E.position).applyQuaternion(q1).add(D.position);
    q1.multiply(E.quaternion); v1.add(v2.copy(M.position).applyQuaternion(q1)); q1.multiply(M.quaternion);
    v1.add(v2.copy(pArma).applyQuaternion(q1)); q1.multiply(qArma);
    v3.fromArray(MZ, 0).add(this.izqMueve).applyQuaternion(q1).add(v1); // muñeca izquierda
    q2.copy(q1).multiply(q3.fromArray(MZ, 3)); // y su giro
    alcanza(h.BrazoI, h.AnteI, h.ManoI, v3, q2);
  }

  // ---------- Golpes con arma blanca ----------
  swing(style: MeleeStyle | undefined, seconds: number, variant: number) {
    if (this.tipo !== "hoja" || this.rag) return;
    const m = styleOf(style);
    this.golpe = { teclas: m.variants[variant % m.variants.length], ini: this.reloj, dur: Math.max(0.2, seconds) };
    for (const k of this.golpe.teclas) if (k.t > 0 && k.t < 1) this.tecla(k);
  }

  /** De pose en pose según la forma de atacar; el principio y el final son la postura que ya tenía. */
  private golpea(T: Arr, b: Arr) {
    const G = this.golpe!, ph = (this.reloj - G.ini) / G.dur;
    if (ph >= 1) { this.golpe = null; return; }
    const { a, b: s, t } = motionAt(G.teclas, ph), viva = (k: MotionKey) => k.t <= 0 || k.t >= 1;
    const A = viva(a) ? null : this.tecla(a), B = viva(s) ? null : this.tecla(s), b0 = this.b2, t0 = TR;
    b0.set(b); t0.set(T);
    mezcla(b, A?.brazos ?? b0, 0, B?.brazos ?? b0, 0, t, NB, GB);
    mezcla(T, A?.tronco ?? t0, 0, B?.tronco ?? t0, 0, t, 8, [0, 4]);
  }

  /** Resuelve una pose del golpe: la mano y la hoja van adonde se ven en primera persona. */
  private tecla(k: MotionKey): Tecla {
    let r = this.resueltas.get(k);
    if (r) return r;
    const G = this.p.abajo.guardia.d, A = this.p.arriba.hoja, brazos = A.quieto.slice(), tronco = G.slice(11, 19), h = this.h;
    const punta = V().copy(k.p).addScaledVector(k.b, 0.9).add(V().set(0, 1.62, -0.08));
    const giro = Math.max(-0.55, Math.min(0.55, -Math.atan2(punta.x, 1.4) * 0.75));
    const pecho = Q().fromArray(tronco, 0).premultiply(Q().setFromAxisAngle(EJE_Y, giro)), inv = pecho.clone().invert();
    pecho.toArray(tronco, 0);
    // pecho en el cuerpo: cadera + cintura (la postura de guardia)
    const cad = Q().fromArray(G, 3), cin = Q().fromArray(G, 7);
    const sitio = V().fromArray(G, 0).add(h.Cintura.position.clone().applyQuaternion(cad)).add(h.Pecho.position.clone().applyQuaternion(cin));
    const hombro = V().fromArray(brazos, 0), meta = punta.sub(sitio).applyQuaternion(inv), dir = meta.clone().sub(hombro);
    const la = h.AnteD.position.length(), lb = h.ManoD.position.length();
    const mano = hombro.clone().addScaledVector(dir.clone().normalize(), (la + lb) * 0.74), hoja = meta.sub(mano).normalize();
    // el brazo llega a ese punto con el codo donde estaba; la muñeca gira lo justo para llevar la hoja
    const B = new THREE.Object3D(), E = new THREE.Object3D(), M = new THREE.Object3D();
    B.position.copy(hombro); B.quaternion.fromArray(brazos, 3); E.position.copy(h.AnteD.position); E.quaternion.fromArray(brazos, 7); M.position.copy(h.ManoD.position);
    const q0 = Q().fromArray(brazos, 11);
    alcanza(B, E, M, mano, UNO);
    const ante = B.quaternion.clone().multiply(E.quaternion), natural = ante.clone().multiply(q0), arma = Q().fromArray(A.arma!.quieto, 3);
    const ahora = V().set(0, 0, -1).applyQuaternion(arma).applyQuaternion(natural), lleva = Q().setFromUnitVectors(ahora, hoja);
    const tope = 1.25, an = 2 * Math.acos(Math.min(1, Math.abs(lleva.w)));
    if (an > tope) lleva.slerpQuaternions(UNO, lleva.clone(), tope / an);
    B.quaternion.toArray(brazos, 3); E.quaternion.toArray(brazos, 7); ante.invert().multiply(lleva.multiply(natural)).toArray(brazos, 11);
    this.resueltas.set(k, (r = { tronco, brazos }));
    return r;
  }

  // ---------- Muerte ----------
  ragdoll(push: RagdollPush): boolean {
    if (this.rag) return true;
    const h = this.h;
    this.body.updateWorldMatrix(true, true);
    if (this.sujeta) this.body.attach(this.sujeta);
    this.rag = new Ragdoll({
      hips: h.Cadera, chest: h.Pecho, head: h.Cabeza, upR: h.BrazoD, foreR: h.AnteD, handR: h.ManoD, upL: h.BrazoI, foreL: h.AnteI, handL: h.ManoI,
      thighR: h.MusloD, calfR: h.PiernaD, footR: h.PieD, thighL: h.MusloI, calfL: h.PiernaI, footL: h.PieI,
    }, this.sujeta, push);
    return true;
  }
  ragdollUpdate(dt: number) {
    if (!this.rag) return;
    RELOJ.value = (performance.now() / 1000) % 3600;
    this.rag.update(dt);
    this.hombreras();
    for (const s of "DI") this.rodilla(s, this.h["Pierna" + s].quaternion);
    // el faldón cae sobre las piernas y solo se abre lo que ellas piden al doblarse
    const g = this.esq.giros, f = this.p.abajo.guardia.f, h = this.p.abajo.aire.f, dobla = Math.max(this.h.MusloD.quaternion.angleTo(UNO), this.h.MusloI.quaternion.angleTo(UNO)), t = suave(0.35, 1.3, dobla);
    for (let i = 0; i < g.length; i++) g[i] += (f[i] + (h[i] - f[i]) * t - g[i]) * (1 - Math.exp(-dt * 7));
    // el cuerpo se aleja de su sitio: la esfera con la que se decide si se ve lo sigue
    for (const m of this.mallas) m.boundingSphere!.center.copy(this.h.Cadera.position);
  }
  ragdollEnd() {
    if (!this.rag) return;
    this.rag = null;
    if (this.sujeta) { this.h.ManoD.add(this.sujeta); this.sujeta.scale.setScalar(this.p.arriba[this.tipo].e); }
    for (const m of this.mallas) m.boundingSphere!.copy(ESFERA);
    this.golpe = null; this.wApunta = this.wAire = this.wCorre = this.rumbo = 0;
    this.update(0, { speed: 0 });
    this.esq.giros.set(this.f);
  }
}

const DEDOS = ["Thumb", "Index", "Middle", "Ring", "Pinky"].flatMap((d) => [1, 2, 3].map((i) => d + i));
const HOMBRERAS = [["Hombro", 0.55], ["Bajo", 0.72]] as const;
const G7 = [3], MZ = new Float32Array(7), TR = new Float32Array(8);
const q1 = Q(), q2 = Q(), q3 = Q(), qCad = Q(), qCin = Q(), qPec = Q(), qArma = Q(), v1 = V(), v2 = V(), v3 = V(), pArma = V();
const kS = V(), kE = V(), kW = V(), kD = V(), kN = V(), kA = V(), kQ = Q(), kR = Q();

/**
 * Lleva la muñeca `M` a `meta` con el giro `giro` (todo en el espacio del padre del brazo): el codo se queda
 * del lado en que estaba y cada tramo gira lo mínimo. Si ya está ahí, no cambia nada.
 */
function alcanza(B: THREE.Object3D, E: THREE.Object3D, M: THREE.Object3D, meta: THREE.Vector3, giro: THREE.Quaternion) {
  kS.copy(B.position); kE.copy(E.position).applyQuaternion(B.quaternion); // hombro → codo
  kQ.copy(B.quaternion).multiply(E.quaternion); kW.copy(M.position).applyQuaternion(kQ); // codo → muñeca
  const la = E.position.length(), lb = M.position.length();
  kD.copy(meta).sub(kS);
  const d = Math.min((la + lb) * 0.997, Math.max(Math.abs(la - lb) + 0.02, kD.length()));
  kD.normalize();
  kN.copy(kE).addScaledVector(kD, -kE.dot(kD)).normalize();
  const ca = Math.min(1, Math.max(-1, (la * la + d * d - lb * lb) / (2 * la * d)));
  kA.copy(kD).multiplyScalar(ca * la).addScaledVector(kN, Math.sqrt(1 - ca * ca) * la); // codo nuevo
  B.quaternion.premultiply(kR.setFromUnitVectors(kE.normalize(), kE2.copy(kA).normalize()));
  kQ.copy(B.quaternion).multiply(E.quaternion); kW.copy(M.position).applyQuaternion(kQ).normalize();
  kD.multiplyScalar(d).sub(kA).normalize();
  kQ.premultiply(kR.setFromUnitVectors(kW, kD));
  E.quaternion.copy(kR.copy(B.quaternion).invert().multiply(kQ));
  M.quaternion.copy(kQ.invert().multiply(giro));
}
const kE2 = V(), q3V = V();
