// Los personajes del juego: los dioses de Fuego, Aire, Agua y Tierra (diseño y modelos propios).
//
// Cada dios es un solo archivo (assets/dioses/<id>.glb): una malla con tres niveles de detalle, cuatro
// texturas y sus movimientos (correr, quieto, apuntar, en el aire, deslizarse y nadar) resueltos de
// antemano, con las hojas del faldón ya acomodadas a las piernas en cada postura. Aquí se mezclan esas
// posturas y se pone el arma en las manos.
//
// Ejes: el personaje mira a -Z, su derecha es +X y el piso está en y = 0.
import * as THREE from "three";
import type { Equipo } from "../../shared/src/map";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { cierra, comodo, mide, MUNECA, orienta, PULGAR, type Medida } from "./mano";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { DEFAULT_SKIN, SKINS } from "../../shared/src/gear";
import { puntosAgarre } from "./agarre";
import { cargaFilo, creaFilo, Estela, type Filo } from "./filo";
import { cicloCorre, DURA, MUESTRAS, NR, pliegue, VELOCIDAD } from "./carrera";
import { ATAQUES, corte, curvasDe, GUARDIA_PLANA, NC, type Ataque } from "./golpes";
import { RELOJ, efectosDios, type Efectos } from "./halos";
import { ktx2Loader } from "./ktx";
import { Ragdoll, type RagdollPush } from "./ragdoll";

export interface Character {
  /** Cuerpo del personaje, mirando hacia -Z (como el resto del juego). */
  body: THREE.Group;
  /** Avanza la animación según lo que hace el jugador. */
  update(dt: number, m: Movimiento): void;
  /** Pone el arma en las manos (o la quita). El arma debe venir con el cañón hacia -Z. */
  holdWeapon(o: THREE.Object3D | null): void;
  /** Saca la hoja de energía del dios (se carga la primera vez). */
  holdBlade(): Promise<void>;
  /** Ataque `n` con la hoja (los de `GOLPES`, en el mismo orden). */
  swing(n: number): void;
  /** Hace un ataque con la hoja; `guardia`: entre golpe y golpe se queda en guardia. */
  attack(a: Ataque | null, guardia?: boolean): void;
  /** Pasa a la postura de tiro durante unos segundos (por ejemplo, al disparar). */
  aim(seconds?: number): void;
  /** Al morir: el cuerpo cae por física y el arma se suelta. */
  ragdoll(push: RagdollPush): boolean;
  /** Avanza la caída. */
  ragdollUpdate(dt: number): void;
  /** Vuelve a la pose de antes de morir (al reaparecer). */
  ragdollEnd(): void;
  /** Filo de luz del color de su equipo (Dominio de Zonas), para distinguir de un vistazo quién es quién. */
  setTeam(equipo?: Equipo): void;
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
/** Con las manos vacías, con un arma (`ak`) o con la hoja. */
export type TipoArma = "nada" | "ak" | "hoja";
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
  /** Medidas para poner brazos y piernas con la hoja. */
  cuerpo: Cuerpo;
  /** Huesos de verdad (los primeros) y hojas del faldón (los demás, calculadas a mano). */
  nucleo: number; reposo: Float32Array; columnas: Float32Array;
  /** Cómo corre con la hoja: el ciclo y el faldón de cada momento (se calcula la primera vez que la saca). */
  carrera?: { ciclo: Float32Array; falda: Float32Array };
}

/** Números por cuadro de la parte de abajo (cadera, tronco, cabeza y piernas) y de los brazos. */
const NA = 43, NB = 30;
/** Dónde empiezan los giros dentro de cada cuadro. */
const GA = [3, 7, 11, 15, 19, 23, 27, 31, 35, 39], GB = [3, 7, 11, 18, 22, 26];
/** El arma con la que se resolvió la postura de las manos: su empuñadura y, desde ella, dónde apoyaba la palma izquierda (`y`, `z`). */
export const REF = { grip: new THREE.Vector3(0, -0.0297, 0.1781), y: 0.0685, z: -0.3602 };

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
  for (const k of ["nada", "ak", "hoja"] as const) {
    const a = crudo.arriba[k];
    const tres = (o?: Partial<Record<Conjunto, number[]>>) => (o ? { corre: f32(o.corre!, 1e4), quieto: f32(o.quieto!, 1e4), apunta: f32((o.apunta ?? o.quieto)!, 1e4) } : null);
    arriba[k] = { dur: a.dur, vel: a.vel, e: a.e, dedos: [f32(a.dedos[0], 1e4), f32(a.dedos[1], 1e4)], corre: f32(a.corre, 1e4), quieto: f32(a.quieto, 1e4), apunta: f32(a.apunta ?? a.quieto, 1e4), arma: tres(a.arma), izq: tres(a.izq), tronco: a.tronco ? f32(a.tronco, 1e4) : null };
  }
  const p: Plantilla = { id, niveles, caja: m0.matrix.clone(), material, corona: malla("corona")?.geometry ?? null, abajo, arriba, cuerpo: null as unknown as Cuerpo, crudo, nucleo, reposo, columnas };
  naturales(p);
  empuna(p);
  codos(p);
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
  for (const c of ["quieto", "corre", "apunta"] as const) {
    const A = p.arriba.ak, b = A[c], arma = A.arma![c], izq = A.izq![c], [D, I] = lados, N = b.length / NB;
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

// ---------- La hoja de energía ----------
/** Postura del brazo derecho respecto al pecho: hacia dónde van el brazo, el antebrazo y la hoja, y hacia dónde mira la palma. */
type Postura = [brazo: number[], antebrazo: number[], hoja: number[], palma: number[]];
/** Quieto, la hoja va abajo y al frente; tras golpear, en guardia. Al correr mandan los brazos de `carrera.ts`. */
const HOJA: Record<"quieto" | "apunta", Postura> = {
  quieto: [[0.62, -0.74, -0.12], [0.5, -0.8, -0.32], [0.5, -0.8, -0.32], [0.15, 0, 1]],
  apunta: [[0.55, -0.72, -0.42], [-0.32, 0.32, -0.89], [-0.42, 0.42, -0.8], [-0.35, -0.85, -0.35]],
};
/** Huesos en reposo que hacen falta para doblar brazos y piernas: [derecha, izquierda]. */
interface Cuerpo {
  mano: Medida;
  brazos: { sup: THREE.Vector3; ante: THREE.Vector3; codo: THREE.Quaternion; codoA: THREE.Quaternion; mano: THREE.Quaternion }[];
  /** Tobillo en reposo y largos de la pierna. */
  tobillo: THREE.Vector3; muslo: number; pierna: number; cadera: number; marcoP: THREE.Quaternion[];
}
/** Ejes de la mano derecha en reposo. */
function ejesMano(p: Plantilla): Pick<Medida, "nud" | "pul" | "palma"> {
  const H = p.crudo.huesos, de = (n: string) => { const h = H.find((x) => x[0] === n + "D")!, q = H[h[1]][2]; return V().set(h[2][0] - q[0], h[2][1] - q[1], h[2][2] - q[2]); };
  const nud = V(), pul = de("Index1").sub(de("Pinky1")), curva = V();
  for (const d of ["Index", "Middle", "Ring", "Pinky"]) { nud.add(de(d + 1)); curva.add(de(d + 3).normalize()).sub(de(d + 2).normalize()); }
  nud.normalize(); pul.addScaledVector(nud, -pul.dot(nud)).normalize();
  const palma = V().crossVectors(pul, nud); if (curva.dot(palma) < 0) palma.negate();
  return { nud, pul, palma };
}
const FRENTE = new THREE.Vector3(0, 0, -1);
/** Giro cuyo eje X es `dir` y cuyo Z es lo más parecido a `n` (el eje sobre el que dobla la articulación). */
function marco(dir: THREE.Vector3, n: THREE.Vector3, out: THREE.Quaternion) {
  mZ.copy(n).addScaledVector(dir, -n.dot(dir)).normalize();
  return out.setFromRotationMatrix(mMarco.makeBasis(dir, mY.crossVectors(mZ, dir), mZ));
}
const mMarco = new THREE.Matrix4(), mZ = new THREE.Vector3(), mY = new THREE.Vector3();
/** Arma las posturas del brazo derecho con la hoja, que sale del puño en línea con el antebrazo. */
function empuna(p: Plantilla) {
  const A = p.arriba.hoja, m = ejesMano(p) as Medida, H = p.crudo.huesos, sitio = (n: string) => { const h = H.find((x) => x[0] === n)!, q = H[h[1]][2]; return V().set(h[2][0] - q[0], h[2][1] - q[1], h[2][2] - q[2]).normalize(); };
  const sup = sitio("AnteD"), ante = sitio("ManoD"), qE = Q().fromArray(A.quieto, 7).normalize(), en = (v: number[]) => V().fromArray(v).normalize();
  const pon = (b: Arr, i: number, [u, f, h, pal]: Postura) => {
    const qm = orienta(m, en(h), en(pal)), qa = qm.clone().multiply(q3.setFromUnitVectors(ante, m.nud));
    qa.premultiply(q3.setFromUnitVectors(en(h), en(f)));
    const qs = qa.clone().multiply(qE.clone().invert());
    qs.premultiply(q3.setFromUnitVectors(sup.clone().applyQuaternion(qs), en(u)));
    qs.toArray(b, i + 3); qs.clone().invert().multiply(qa).toArray(b, i + 7); qa.clone().invert().multiply(qm).toArray(b, i + 11);
  };
  A.apunta = Float32Array.from(A.quieto);
  pon(A.quieto, 0, HOJA.quieto); pon(A.apunta, 0, HOJA.apunta); A.corre = A.quieto;
  // para los ataques: el codo se dobla en su plano, siempre hacia el frente del brazo
  const lados = ["D", "I"].map((l, k) => {
    const su = sitio("Ante" + l), an = sitio("Mano" + l), n = V().crossVectors(su, FRENTE).normalize();
    return { sup: su, ante: an, codo: marco(su, n, Q()).invert(), codoA: marco(an, n, Q()).invert(), mano: Q().fromArray(A.quieto, k * 15 + 11).normalize() };
  });
  const de = (n: string) => H.find((x) => x[0] === n)![2], ca = p.abajo.guardia.d[1], mu = de("MusloD"), pi = de("PiernaD"), pe = de("PieD"), nP = V(1, 0, 0);
  p.cuerpo = {
    mano: m, brazos: lados, tobillo: V(pe[0], ca + pe[1], pe[2]), muslo: mu[1] - pi[1], pierna: Math.hypot(pi[1] - pe[1], pi[2] - pe[2]), cadera: ca,
    marcoP: [marco(V(0, -1, 0), nP, Q()).invert(), marco(V(0, pe[1] - pi[1], pe[2] - pi[2]).normalize(), nP, Q()).invert()],
  };
}

/**
 * Codos: algunas posturas traen el brazo girado media vuelta sobre sí mismo, con el codo doblando al revés. Aquí se
 * endereza: el brazo gira sobre su eje hasta que el codo dobla hacia el frente, y el antebrazo y la mano no se mueven.
 */
function codos(p: Plantilla) {
  const H = p.crudo.huesos, sitio = (n: string) => { const h = H.find((x) => x[0] === n)!, q = H[h[1]][2]; return V().set(h[2][0] - q[0], h[2][1] - q[1], h[2][2] - q[2]).normalize(); };
  const B = Q(), E = Q(), f = V();
  ["D", "I"].forEach((l, j) => {
    const su = sitio("Ante" + l), an = sitio("Mano" + l), ref = FRENTE.clone().addScaledVector(su, -FRENTE.dot(su)).normalize(), lado = V().crossVectors(su, ref);
    for (const A of Object.values(p.arriba)) for (const b of new Set([A.quieto, A.corre, A.apunta])) {
      // hacia dónde dobla, en promedio, durante toda la postura
      let x = 0, y = 0;
      for (let i = j * 15; i < b.length; i += NB) { f.copy(an).applyQuaternion(E.fromArray(b, i + 7)); x += f.dot(ref); y += f.dot(lado); }
      const giro = Math.atan2(y, x);
      if (Math.abs(giro) < 0.35) continue;
      const R = Q().setFromAxisAngle(su, giro), inv = R.clone().invert();
      for (let i = j * 15; i < b.length; i += NB) { B.fromArray(b, i + 3).multiply(R).toArray(b, i + 3); E.fromArray(b, i + 7).premultiply(inv).toArray(b, i + 7); }
    }
  });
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
const Q = () => new THREE.Quaternion(), V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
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
interface Ajuste { der: THREE.Quaternion[]; izq: THREE.Quaternion[]; mueve: THREE.Vector3; izqMueve: THREE.Vector3 }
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
function ajuste(clave: string, p: Plantilla, o: THREE.Object3D, izqMueve: THREE.Vector3, hueco: THREE.Vector3, listo: (a: Ajuste) => void) {
  const ya = pedidos.get(clave);
  if (ya) { ya.push(listo); return; }
  pedidos.set(clave, [listo]);
  const A = p.arriba.ak, arma = A.arma!.quieto, izq = A.izq!.quieto, escala = 1 / A.e, paso = 0.007, a: Ajuste = { der: [], izq: [], mueve: V(), izqMueve };
  const eje = (v: THREE.Vector3, k: number, q: THREE.Quaternion) => v.clone().multiplyScalar(k).applyQuaternion(q);
  const fin = () => { ajustes.set(clave, a); pedidos.get(clave)!.forEach((f) => f(a)); pedidos.delete(clave); };
  enRatos(() => {
    // la mano vista desde el arma
    const m = manosDe(p)[0], q = Q().fromArray(arma, 3).normalize().invert(), w = V().fromArray(arma).multiplyScalar(-escala).applyQuaternion(q), w0 = w.clone();
    a.der = cierra(o, m, w, q, escala, { aparta: eje(m.palma, -1, q), desde: 0.03, hasta: 0.03, palma: true, paso, corre: [eje(m.nud, 0.02, q), eje(m.pul, 0.02, q)], pulgar: PULGAR[0], gatillo: REF.grip, hueco: hueco.clone().add(REF.grip) });
    a.mueve.copy(w).sub(w0); o.position.sub(a.mueve);
    izqMueve.addScaledVector(a.mueve, -A.e);
    enRatos(() => {
      const m = manosDe(p)[1], q = Q().fromArray(izq, 3).normalize(), w = V().fromArray(izq).add(izqMueve).multiplyScalar(escala), w0 = w.clone();
      a.izq = cierra(o, m, w, q, escala, { aparta: eje(m.palma, -1, q), corre: [eje(m.nud, 0.014, q), V().set(0, 0, 0.028)], pulgar: PULGAR[1], paso });
      izqMueve.addScaledVector(w.sub(w0), A.e);
      fin();
    });
  });
}

const ESFERA = new THREE.Sphere(new THREE.Vector3(0, 0.95, 0), 1.35);

/** El material de un dios con el borde iluminado del color de su equipo (comparte las texturas). */
const conFilo = new Map<string, THREE.Material>();
const FILO_EQUIPO = [[1.25, 0.07, 0.04], [0.05, 0.3, 1.5]] as const;
function deEquipo(de: THREE.MeshStandardMaterial, equipo: Equipo): THREE.Material {
  const k = `${de.uuid}|${equipo}`;
  let m = conFilo.get(k);
  if (!m) {
    conFilo.set(k, m = de.clone());
    const c = { value: new THREE.Color(...FILO_EQUIPO[equipo]) };
    m.onBeforeCompile = (sh) => {
      sh.uniforms.filoEquipo = c;
      sh.fragmentShader = `uniform vec3 filoEquipo;\n${sh.fragmentShader}`.replace("#include <opaque_fragment>",
        "outgoingLight += filoEquipo * pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 4.0);\n#include <opaque_fragment>");
    };
    m.customProgramCacheKey = () => "filo-equipo";
  }
  return m;
}

class Dios implements Character {
  readonly body = new THREE.Group();
  private h: Record<string, THREE.Bone> = {};
  private esq: Esqueleto;
  // postura de este cuadro
  private a = new Float32Array(NA); private a2 = new Float32Array(NA); private b = new Float32Array(NB);
  private f: Arr; private f2: Arr;
  private tronco = new Float32Array(8);
  // pesos suavizados
  private wCorre = 0; private wAire = 0; private wApunta = 0; private rumbo = 0;
  private fase = Math.random(); private reloj = Math.random() * 10; private apuntaHasta = 0;
  // arma en la mano
  private tipo: TipoArma = "nada";
  private sujeta: THREE.Group | null = null; private izqMueve = V();
  private rag: Ragdoll | null = null;
  // la hoja: colgada del puño, su estela y el golpe en curso (segundos que lleva; -1 si no hay)
  private filo: Filo | null = null; private estela: Estela | null = null; private conHoja = false;
  private ataque: Ataque | null = null; private ataqueT = 0; private enGuardia = false;
  /** Al encadenar golpes se parte de la postura en la que iba: cuál era y cuánto mandaba. */
  private pc0 = new Float32Array(NC); private encadena = 0; private peso = 0;
  /** Cuánto manda el ataque en las piernas y cuánto se doblan (abre el faldón). */
  private wPiernas = 0; private dobla = 0; private pc = new Float32Array(NC);
  private menudos: THREE.Object3D[];
  /** Este momento de la carrera con la hoja. */
  private pr = new Float32Array(NR);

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
    this.mallas = mallas; this.menudos = ef.menudos;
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

  setTeam(equipo?: Equipo) { const m = equipo === undefined ? this.p.material : deEquipo(this.p.material, equipo); for (const k of this.mallas) k.material = m; }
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
    const est = this.tipo === "hoja" ? p.carrera : undefined;
    const ritmo = Math.min(1.5, Math.max(0.55, Math.pow(Math.max(vel, 0.01) / (est ? VELOCIDAD : A.vel), 0.62)));
    this.fase = (this.fase + (dt / (est ? DURA : A.dur)) * ritmo * (atras ? -1 : 1) + 1) % 1;

    // --- cadera, tronco, cabeza, piernas y faldón ---
    const C = p.abajo.corre, x = this.fase * C.n, i0 = Math.floor(x) % C.n, i1 = (i0 + 1) % C.n, t = x - Math.floor(x), nf = f.length;
    const base = p.abajo[this.tipo === "nada" ? "quieto" : "guardia"];
    mezcla(a, C.d, i0 * NA, C.d, i1 * NA, t, NA, GA);
    for (let i = 0; i < nf; i++) f[i] = C.f[i0 * nf + i] + (C.f[i1 * nf + i] - C.f[i0 * nf + i]) * t;
    if (est) { // el faldón de la carrera con la hoja
      const M = est.falda, y = this.fase * MUESTRAS, m0 = Math.floor(y) % MUESTRAS, m1 = (m0 + 1) % MUESTRAS, u = y - Math.floor(y);
      for (let i = 0; i < nf; i++) f[i] = M[m0 * nf + i] + (M[m1 * nf + i] - M[m0 * nf + i]) * u;
    }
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
    if (this.wPiernas > 0) { // en un ataque, el faldón se abre lo que piden las piernas
      const G = p.abajo.guardia.f, O = p.abajo.aire.f, u = suave(0.3, 1.25, this.dobla);
      for (let i = 0; i < nf; i++) f[i] += (G[i] + (O[i] - G[i]) * u - f[i]) * this.wPiernas;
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
    if (est) { const w = this.wCorre * (1 - des) * (1 - nado); this.corre(est.ciclo, w * (1 - this.wAire), w * (1 - this.wAire * 0.6) * (1 - wa)); }
    this.actua(dt, (1 - this.wCorre) * (1 - this.wAire) * (1 - des) * (1 - nado));
    this.hombreras();
    this.brilla(dt);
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

  // ---------- La hoja de energía ----------
  async holdBlade() {
    this.conHoja = true;
    await cargaFilo(this.p.id);
    if (!this.conHoja || this.filo) return;
    const f = creaFilo(this.p.id);
    if (!f) return;
    this.sujeta?.removeFromParent(); this.sujeta = null;
    this.entrena(); this.tipo = "hoja"; this.dedos();
    // x hacia los nudillos, y hacia el meñique, z hacia la palma; el origen, en el hueco de los dedos cerrados
    const M = this.h.ManoD, m = manosDe(this.p)[0];
    f.grupo.quaternion.copy(giroHoja(m)); f.grupo.position.copy(huecoPuno(M, (n) => this.h[n + "D"], m));
    M.add(f.grupo); this.filo = f; this.menudos.push(...f.menudos);
    if (this.rag) f.grupo.visible = false;
    if (!this.estela) { this.estela = new Estela(f.color); this.body.add(this.estela.malla); }
  }
  private sueltaHoja() {
    this.conHoja = false; this.ataque = null; this.wPiernas = 0;
    if (!this.filo) return;
    this.filo.grupo.removeFromParent();
    for (const o of this.filo.menudos) this.menudos.splice(this.menudos.indexOf(o), 1);
    this.filo = null; this.estela?.corta();
  }
  swing(n: number) { if (this.filo) this.attack(ATAQUES[n] ?? ATAQUES[0]); this.aim(1.4); }
  attack(a: Ataque | null, guardia = false) {
    if (this.rag) return;
    this.encadena = this.ataque && a ? this.peso : 0; if (this.encadena) this.pc0.set(this.pc);
    this.dedos(1); this.ataque = a; this.ataqueT = 0; this.enGuardia = guardia; // la izquierda, en puño
  }
  /** Postura del ataque en curso (o de guardia). `libre`: cuánto pueden moverse las piernas (0 si corre o salta). */
  private actua(dt: number, libre: number) {
    const A = this.ataque, pc = this.pc;
    this.wPiernas = 0;
    if (!A && !this.enGuardia) return;
    let w = 1;
    if (A) {
      this.ataqueT += dt / A.dura;
      const t = this.ataqueT;
      if (t >= 1) { this.ataque = null; if (!this.enGuardia) { this.dedos(); return; } }
      curvasDe(A).cuerpo.en(Math.min(1, t), pc);
      const e = this.encadena;
      if (e && t < 0.2) { const k = suave(0, 0.2, t); for (let i = 0; i < NC; i++) pc[i] = this.pc0[i] + (pc[i] - this.pc0[i]) * k; }
      if (!this.enGuardia) w = (e + (1 - e) * suave(0, 0.15, t)) * (1 - suave(0.8, 1, t));
    } else { pc.set(GUARDIA_PLANA); const s = Math.sin(this.reloj * 1.7); pc[19] += 0.004 * s; pc[25] += 0.012 * s; }
    this.peso = w;
    const h = this.h, C = this.p.cuerpo, wp = (this.wPiernas = w * libre);
    const giros = (i: number, o: THREE.Quaternion) => o.setFromEuler(eul.set(-pc[i + 1], pc[i], -pc[i + 2], "YXZ"));
    // cadera, tronco y cabeza
    giros(21, qCad); giros(24, qPec);
    aC.set(pc[18], C.cadera + pc[19], pc[20]);
    if (wp > 0) {
      this.pisa(0, 27, wp); this.pisa(1, 32, wp);
      h.Cadera.position.lerp(aC, wp); h.Cadera.quaternion.slerp(q1.copy(qCad).premultiply(q2.setFromAxisAngle(EJE_Y, pc[37])), wp);
      this.dobla = Math.max(h.MusloD.quaternion.angleTo(UNO), h.MusloI.quaternion.angleTo(UNO));
    }
    // corriendo, la cadera es la de la carrera: el pecho se mide desde ella
    q3.copy(wp > 0.5 ? qCad : h.Cadera.quaternion);
    qCin.slerpQuaternions(q3, qPec, 0.5);
    h.Cintura.quaternion.slerp(q1.copy(q3).invert().multiply(qCin), w);
    h.Pecho.quaternion.slerp(q1.copy(qCin).invert().multiply(qPec), w);
    q1.slerpQuaternions(UNO, qPec, 0.3); h.Cabeza.quaternion.slerp(q2.copy(qPec).invert().multiply(q1), w);
    this.brazos(pc, qArma.copy(qPec).invert(), w);
  }
  /** Brazos a partir de sus direcciones; `inv` las lleva al espacio del pecho. */
  private brazos(pc: Arr, inv: THREE.Quaternion, w: number, carrera = false) {
    const h = this.h, C = this.p.cuerpo, dir = (i: number, o: THREE.Vector3) => o.fromArray(pc, i).normalize();
    for (let l = 0; l < 2; l++) {
      const B = C.brazos[l], s = "DI"[l], i = l ? 12 : 0, u = dir(i, aU).applyQuaternion(inv), f = dir(i + 3, aF).applyQuaternion(inv);
      // el plano en que dobla el codo (con el brazo casi recto, el natural: el codo abajo y afuera)
      aN.copy(f).addScaledVector(u, -f.dot(u));
      if (carrera) aP.fromArray(pliegue([u.x, u.y, u.z], l ? -1 : 1)); else aP.set(l ? 0.5 : -0.5, 0.85, -0.1).applyQuaternion(inv);
      aN.addScaledVector(aP.addScaledVector(u, -aP.dot(u)), 0.12);
      aN.crossVectors(u, aN).normalize();
      marco(u, aN, qB).multiply(B.codo); marco(f, aN, qE).multiply(B.codoA);
      if (l) { // al correr, el pulgar va arriba y la palma hacia dentro: gira casi todo el antebrazo y un poco la mano
        const an = carrera ? PALMA : 0;
        qE.multiply(q3.setFromAxisAngle(B.ante, an * 0.75)); qM.setFromAxisAngle(B.ante, an * 0.25).multiply(B.mano);
      }
      else {
        // la mano manda; el antebrazo la acompaña girando sobre sí mismo casi todo
        const hoja = dir(6, aH).applyQuaternion(inv), qm = orienta(C.mano, hoja, dir(9, aP).applyQuaternion(inv));
        q1.copy(qm).multiply(q2.setFromUnitVectors(B.ante, C.mano.nud)).premultiply(q3.setFromUnitVectors(hoja, f));
        q2.copy(qE).invert().multiply(q1); // giro sobre el antebrazo
        let an = 2 * Math.atan2(q2.x * B.ante.x + q2.y * B.ante.y + q2.z * B.ante.z, q2.w); if (an > 1.05) an -= 2 * Math.PI; // en reposo la palma mira al frente: desde ahí solo gira hacia dentro
        aH.copy(C.mano.palma).applyQuaternion(q1.copy(qE).multiply(q3.setFromAxisAngle(B.ante, an))); // palma vista desde el codo
        this.torsion = Math.atan2(-aH.dot(aP.crossVectors(aN, f)), -aH.dot(aN));
        qE.multiply(q3.setFromAxisAngle(B.ante, an * 0.75)); qM.copy(qE).invert().multiply(qm);
      }
      h["Brazo" + s].quaternion.slerp(qB, w); h["Ante" + s].quaternion.slerp(q1.copy(qB).invert().multiply(qE), w); h["Mano" + s].quaternion.slerp(qM, w);
    }
  }
  /** Para revisar posturas: giro del antebrazo en radianes: 0 con el pulgar arriba, + palma abajo, - palma arriba (hasta ±1,5). */
  torsion = 0;
  /** Prepara la carrera con la hoja de este dios. */
  private entrena() {
    const p = this.p; if (p.carrera) return;
    const ciclo = cicloCorre(p.cuerpo.tobillo.y, PUNTA), nf = this.f.length, falda = new Float32Array(MUESTRAS * nf);
    // el faldón se toma de las posturas ya resueltas en las que las piernas van parecidas
    const ref: { r: number[]; f: Arr; i: number }[] = [], rasgos = (q: Arr, o: number) => [0, 12].flatMap((l) => { q1.fromArray(q, o + l); v1.set(0, -1, 0).applyQuaternion(q1); return [Math.atan2(-v1.z, -v1.y), 2 * Math.acos(Math.min(1, Math.abs(q[o + l + 7])))]; });
    for (const k of ["corre", "aire", "desliza", "guardia", "quieto"]) { const a = p.abajo[k]; for (let i = 0; i < a.n; i++) ref.push({ r: rasgos(a.d, i * NA + 19), f: a.f, i: i * nf }); }
    const q = new Float32Array(24), h = this.h, bruto = new Float32Array(falda.length);
    for (let j = 0; j < MUESTRAS; j++) {
      this.corre(ciclo.subarray(j * NR, (j + 1) * NR), 1, 0, true);
      ["D", "I"].forEach((s, l) => { h["Muslo" + s].quaternion.toArray(q, l * 12); h["Pierna" + s].quaternion.toArray(q, l * 12 + 4); });
      const r = rasgos(q, 0), d = ref.map((x) => (x.r[0] - r[0]) ** 2 + (x.r[2] - r[2]) ** 2 + 0.35 * ((x.r[1] - r[1]) ** 2 + (x.r[3] - r[3]) ** 2)), s2 = 0.012 + Math.min(...d) * 0.5;
      let t = 0; const w = d.map((x) => { const y = Math.exp(-x / (2 * s2)); t += y; return y; });
      ref.forEach((x, k) => { const y = w[k] / t; if (y > 1e-4) for (let i = 0; i < nf; i++) bruto[j * nf + i] += x.f[x.i + i] * y; });
    }
    for (let j = 0; j < MUESTRAS; j++) for (let i = 0; i < nf; i++) { const e = (k: number) => bruto[((j + k + MUESTRAS) % MUESTRAS) * nf + i]; falda[j * nf + i] = (e(-2) + 2 * e(-1) + 3 * e(0) + 2 * e(1) + e(2)) / 9; }
    p.carrera = { ciclo, falda };
  }
  /** Pone la carrera con la hoja: `w`, cuánto manda en el cuerpo; `wb`, en los brazos. `suelto`: `ciclo` es un solo momento. */
  private corre(ciclo: Arr, w: number, wb: number, suelto = false) {
    if (w < 0.002 && wb < 0.002) return;
    const R = this.pr, h = this.h, giros = (i: number, o: THREE.Quaternion) => o.setFromEuler(eul.set(-R[i + 1], R[i], -R[i + 2], "YXZ"));
    if (suelto) R.set(ciclo);
    else { const x = this.fase * MUESTRAS, a = (Math.floor(x) % MUESTRAS) * NR, b = ((Math.floor(x) + 1) % MUESTRAS) * NR, t = x - Math.floor(x); for (let i = 0; i < NR; i++) R[i] = ciclo[a + i] + (ciclo[b + i] - ciclo[a + i]) * t; }
    if (wb > 0.002) this.brazos(R, UNO, wb, true);
    if (w < 0.002) return;
    giros(21, qCad); giros(24, qPec); aC.fromArray(R, 18);
    for (let l = 0; l < 2; l++) { aP.fromArray(R, 30 + l * 4); this.pata(l, l ? ABRE : -ABRE, R[33 + l * 4], w); }
    qCin.slerpQuaternions(qCad, qPec, 0.5);
    const q = q3, cab = qArma; giros(27, cab);
    // de lado, la cadera gira hacia donde va y el pecho la sigue a medias
    qB.setFromAxisAngle(EJE_Y, this.rumbo); qE.setFromAxisAngle(EJE_Y, this.rumbo * 0.45);
    q.copy(qB).multiply(qCad); h.Cadera.position.lerp(aC, w); h.Cadera.quaternion.slerp(q, w);
    qCin.premultiply(qE); qPec.premultiply(qE);
    h.Cintura.quaternion.slerp(q1.copy(q).invert().multiply(qCin), w);
    h.Pecho.quaternion.slerp(q1.copy(qCin).invert().multiply(qPec), w);
    h.Cabeza.quaternion.slerp(q1.copy(qPec).invert().multiply(cab), w);
  }
  /** Lleva un pie a su sitio en el suelo, desde estar parado. */
  private pisa(l: number, i: number, w: number) {
    const C = this.p.cuerpo, pc = this.pc, m = l ? -1 : 1, giro = pc[i + 2], talon = pc[i + 4], alto = C.tobillo.y;
    // el talón sube apoyado en la punta del pie
    aP.set(0, alto * Math.cos(talon) + PUNTA * Math.sin(Math.abs(talon)), PUNTA * Math.cos(talon) - alto * Math.sin(talon) - PUNTA).applyAxisAngle(EJE_Y, giro);
    aP.add(aH.set(m * C.tobillo.x + pc[i], pc[i + 3], C.tobillo.z + pc[i + 1]));
    this.pata(l, giro, -talon, w);
  }
  /** Pone la pierna para que el tobillo llegue a `aP`: la rodilla dobla hacia donde miran la cadera y el pie. `aC`: cadera; `qCad`: su giro; `an`: ángulo del pie. */
  private pata(l: number, giro: number, an: number, w: number) {
    const C = this.p.cuerpo, h = this.h, s = "DI"[l], m = l ? -1 : 1;
    const cad = aU.set(m * h.MusloD.position.x, 0, 0).applyQuaternion(qCad).add(aC);
    aF.copy(aP).sub(cad);
    // casi estirada, la pierna frena poco a poco en vez de quedar recta de golpe
    const L = C.muslo + C.pierna, x = aF.length() / L, d = L * (x > 0.94 ? 0.94 + 0.058 * (1 - Math.exp((0.94 - x) / 0.058)) : x); aF.normalize();
    aN.copy(FRENTE).applyAxisAngle(EJE_Y, (eul.setFromQuaternion(qCad, "YXZ").y + giro) / 2 - m * 0.12); aN.addScaledVector(aF, -aN.dot(aF)).normalize(); // hacia dónde va la rodilla
    const ca = Math.min(1, (C.muslo ** 2 + d * d - C.pierna ** 2) / (2 * C.muslo * d));
    aH.copy(aF).multiplyScalar(ca * C.muslo).addScaledVector(aN, Math.sqrt(1 - ca * ca) * C.muslo); // rodilla
    aP.copy(aF).multiplyScalar(d).sub(aH).normalize(); aH.normalize();
    mZ2.crossVectors(aF, aN).normalize();
    marco(aH, mZ2, qB).multiply(C.marcoP[0]); marco(aP, mZ2, qE).multiply(C.marcoP[1]);
    h["Muslo" + s].quaternion.slerp(q1.copy(qCad).invert().multiply(qB), w);
    const pierna = h["Pierna" + s].quaternion.slerp(q1.copy(qB).invert().multiply(qE), w);
    h["Pie" + s].quaternion.slerp(q1.copy(qE).invert().multiply(q2.setFromEuler(eul.set(an, giro, 0, "YXZ"))), w);
    this.rodilla(s, pierna);
  }
  /** La estela sigue a la hoja mientras corta. */
  private brilla(dt: number) {
    const f = this.filo, e = this.estela;
    if (!f || !e || (!this.ataque && !e.malla.visible)) return;
    this.body.updateWorldMatrix(true, false); this.h.Cadera.updateMatrixWorld(true);
    mInv.copy(this.body.matrixWorld).invert().multiply(f.grupo.matrixWorld);
    e.sigue(dt, v1.copy(f.base).lerp(f.punta, 0.25).applyMatrix4(mInv), v2.copy(f.punta).applyMatrix4(mInv), this.ataque ? corte(this.ataque, this.ataqueT) : 0);
  }

  // ---------- Arma en las manos ----------
  holdWeapon(o: THREE.Object3D | null) {
    this.sueltaHoja();
    this.sujeta?.removeFromParent();
    this.sujeta = null;
    if (!o) { this.tipo = "nada"; this.dedos(); return; }
    const { grip, hueco, palma } = puntosAgarre(o), A = this.p.arriba.ak;
    this.tipo = "ak"; this.dedos();
    // la palma izquierda va bajo el guardamanos de esta arma
    this.izqMueve.set(0, palma.y - grip.y - REF.y, palma.z - grip.z - REF.z).multiplyScalar(A.e);
    this.dedos(cierre(palma.alto));
    // `sujeta` mira a +Z (así espera el arma la caída por física); dentro, el arma con su cañón a -Z
    const g = new THREE.Group(), vuelta = new THREE.Group();
    vuelta.quaternion.copy(MEDIA); g.scale.setScalar(A.e);
    o.position.copy(REF.grip).sub(grip);
    o.traverse((c) => { const m = c as THREE.Mesh; if (m.isMesh) { m.castShadow = true; m.frustumCulled = true; } });
    // los dedos, a la medida de esta arma: la primera vez se calcula en un rato libre
    const clave = `${this.p.id}|${o.userData.weaponId as string}`, listo = ajustes.get(clave);
    if (listo) this.ajusta(listo, o);
    else ajuste(clave, this.p, o.clone(), this.izqMueve.clone(), hueco.sub(grip), (a) => { if (this.sujeta === g && !this.rag) this.ajusta(a, o); });
    vuelta.add(o); g.add(vuelta); this.h.ManoD.add(g); this.sujeta = g;
  }
  private ajusta(a: Ajuste, o: THREE.Object3D) {
    o.position.sub(a.mueve);
    DEDOS.forEach((n, i) => { this.h[n + "D"].quaternion.copy(a.der[i]); this.h[n + "I"].quaternion.copy(a.izq[i]); });
    this.izqMueve.copy(a.izqMueve);
  }

  /** Coloca el arma en la mano derecha y lleva la izquierda al guardamanos. */
  private arma(wc: number, wa: number) {
    const A = this.p.arriba[this.tipo], g = this.sujeta, h = this.h;
    if (!g || !A.arma || !A.izq) return;
    mezcla(MZ, A.arma.quieto, 0, A.arma.corre, 0, wc, 7, G7); mezcla(MZ, MZ, 0, A.arma.apunta, 0, wa, 7, G7);
    pArma.fromArray(MZ, 0); qArma.fromArray(MZ, 3);
    g.position.copy(pArma); g.quaternion.copy(qArma).multiply(MEDIA);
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

  // ---------- Muerte ----------
  ragdoll(push: RagdollPush): boolean {
    if (this.rag) return true;
    const h = this.h;
    this.body.updateWorldMatrix(true, true);
    if (this.sujeta) this.body.attach(this.sujeta);
    // la energía se apaga: en el puño solo queda la guarda
    this.filo?.energia.forEach((e) => { e.visible = false; }); this.estela?.corta(); this.ataque = null;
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
    if (this.filo) { this.filo.grupo.visible = true; this.filo.energia.forEach((e) => { e.visible = true; }); }
    for (const m of this.mallas) m.boundingSphere!.copy(ESFERA);
    this.wApunta = this.wAire = this.wCorre = this.rumbo = 0;
    this.update(0, { speed: 0 });
    this.esq.giros.set(this.f);
  }
}

const DEDOS = ["Thumb", "Index", "Middle", "Ring", "Pinky"].flatMap((d) => [1, 2, 3].map((i) => d + i));
/** Giro de la hoja en la mano: x hacia los nudillos, y hacia el meñique, z hacia la palma. */
export function giroHoja(m: Pick<Medida, "nud" | "palma">): THREE.Quaternion {
  const z = m.palma.clone().addScaledVector(m.nud, -m.palma.dot(m.nud)).normalize();
  return Q().setFromRotationMatrix(new THREE.Matrix4().makeBasis(m.nud, V().crossVectors(z, m.nud), z));
}
/** Centro del hueco que dejan los cuatro dedos cerrados, visto desde la mano: por ahí pasa la empuñadura. */
export function huecoPuno(M: THREE.Object3D, dedo: (n: string) => THREE.Object3D, m: Medida): THREE.Vector3 {
  M.updateWorldMatrix(true, true);
  const c = V(), p = V();
  ["Index", "Middle", "Ring", "Pinky"].forEach((d, i) => { for (let k = 1; k <= 3; k++) c.add(p.setFromMatrixPosition(dedo(d + k).matrixWorld)); c.add(p.copy(m.dedos[i + 1].punta).applyMatrix4(dedo(d + 3).matrixWorld)); });
  return M.worldToLocal(c.multiplyScalar(1 / 16));
}
const mInv = new THREE.Matrix4(), eul = new THREE.Euler(), qB = Q(), qE = Q(), qM = Q(), aC = V(), aU = V(), aF = V(), aN = V(), aP = V(), aH = V(), mZ2 = V();
/** Del tobillo a la punta del pie, donde se apoya al levantar el talón (m). */
const PUNTA = 0.13;
/** Cuánto se abren las puntas de los pies al correr con la hoja. */
const ABRE = (5 * Math.PI) / 180;
/** Giro del antebrazo izquierdo al correr con la hoja, desde tener la palma al frente. */
const PALMA = 1.7;
const HOMBRERAS = [["Hombro", 0.55], ["Bajo", 0.72]] as const;
const G7 = [3], MZ = new Float32Array(7);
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
