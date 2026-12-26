// Los brazos del jugador en primera persona: son los del dios que eligió.
//
// Cada dios tiene su archivo (assets/dioses/brazos-<id>.glb) con el brazo derecho, fino y con textura
// propia para verse de cerca; el izquierdo es su espejo. Las manos agarran igual que en el personaje que
// ven los demás: la derecha en la empuñadura y la izquierda bajo el guardamanos de cada arma. Desde ahí se
// acomodan el antebrazo y el codo, que siguen al arma en cada cuadro (balanceo, retroceso, golpes, recarga).
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { DEFAULT_SKIN, SKINS } from "../../shared/src/gear";
import { gripPoints, meleeGeometry, puntoBajo, type WeaponHold } from "./agarre";
import { REF, cierre, tipoAgarre, type TipoArma } from "./dioses";
import { ktx2Loader } from "./ktx";

type Tipo = Exclude<TipoArma, "nada">;
interface Crudo { huesos: [string, number[]][]; agarres: Record<Tipo, { e: number; dedos: [number[], number[]]; brazos: number[]; arma: number[]; izq?: number[] }> }

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), Q = () => new THREE.Quaternion();
const DEDOS = ["Thumb", "Index", "Middle", "Ring", "Pinky"].flatMap((d) => [1, 2, 3].map((i) => d + i));
/** Dónde quedan codos y hombros respecto a la cámara (fuera de la vista): derecho; el izquierdo es su espejo. */
const CODO = { larga: [V(0.34, -0.46, 0.06), V(-0.24, -0.95, -0.24)], corta: [V(0.3, -0.5, 0.04), V(-0.3, -0.62, -0.05)] };
const HOMBRO = [V(0.3, -0.62, 0.3), V(-0.32, -0.95, 0)];

/** Cómo agarra una mano un arma: sitio y giro de la muñeca en el espacio del arma. */
interface Mano { p: THREE.Vector3; q: THREE.Quaternion }
/** Agarre de un arma ya resuelto (ver `Brazos.agarre`). */
export interface Agarre {
  tipo: Tipo; escala: number; der: Mano;
  /** Mano izquierda: en reposo (solo armas largas) y donde toma el cargador al recargar. */
  izq: Mano | null; cargador: Mano | null;
  /** Cuánto cierra los dedos la izquierda (cañones finos). */
  puno: number;
}

class Brazo {
  readonly malla: THREE.SkinnedMesh;
  private h: Record<string, THREE.Bone> = {};
  private B: THREE.Bone; private E: THREE.Bone; private M: THREE.Bone;
  // relación muñeca–antebrazo–brazo de la postura de apuntar aprobada
  private qE = Q(); private qM = Q(); private ante = V(); private sup = V();

  constructor(geo: THREE.BufferGeometry, mat: THREE.Material, caja: THREE.Matrix4, private crudo: Crudo, private lado: 0 | 1) {
    const m = lado ? -1 : 1, huesos: THREE.Bone[] = [], pos = new Map(crudo.huesos.map(([n, p]) => [n.slice(0, -1), V(p[0] * m, p[1], p[2])]));
    for (const [nd] of crudo.huesos) {
      const n = nd.slice(0, -1), o = new THREE.Bone(), i = +n.slice(-1);
      const padre = n === "Brazo" ? null : n === "Ante" ? "Brazo" : n === "Mano" ? "Ante" : i === 1 ? "Mano" : n.slice(0, -1) + (i - 1);
      if (padre) { o.position.copy(pos.get(n)!).sub(pos.get(padre)!); this.h[padre].add(o); }
      this.h[n] = o; huesos.push(o);
    }
    this.B = this.h.Brazo; this.E = this.h.Ante; this.M = this.h.Mano;
    this.sup.copy(this.E.position); this.ante.copy(this.M.position);
    const inv = crudo.huesos.map(([n]) => { const p = pos.get(n.slice(0, -1))!; return new THREE.Matrix4().makeTranslation(-p.x, -p.y, -p.z); });
    this.malla = new THREE.SkinnedMesh(geo, mat);
    this.malla.bind(new THREE.Skeleton(huesos, inv), caja);
    this.malla.frustumCulled = false;
    this.malla.add(this.B);
  }

  /** Cierra los dedos como pide el arma y toma la relación natural de muñeca y codo de ese agarre. */
  agarra(t: Tipo, puno = 0) {
    const a = this.crudo.agarres[t], o = this.lado * 15;
    DEDOS.forEach((n, i) => this.h[n].quaternion.fromArray(a.dedos[this.lado], i * 4).normalize());
    if (puno > 0) { const c = this.crudo.agarres.hoja.dedos[0], m = this.lado ? -1 : 1; DEDOS.forEach((n, i) => this.h[n].quaternion.slerp(q1.set(c[i * 4], m * c[i * 4 + 1], m * c[i * 4 + 2], c[i * 4 + 3]).normalize(), puno)); }
    this.qE.fromArray(a.brazos, o + 7).normalize(); this.qM.fromArray(a.brazos, o + 11).normalize();
  }

  /** Dirección natural de la muñeca al codo en el espacio de la mano. */
  natural(out: THREE.Vector3) { return out.copy(this.ante).negate().normalize().applyQuaternion(q1.copy(this.qM).invert()); }

  /**
   * Lleva la mano a `p` con el giro `q` (en espacio de la cámara, ya sin escala). El antebrazo sale por donde
   * pide la muñeca, llevado hacia `codo`; el brazo sigue hacia `hombro`. Los giros salen de la mano, así que
   * la muñeca nunca se retuerce y el codo dobla siempre hacia su lado.
   */
  pon(p: THREE.Vector3, q: THREE.Quaternion, codo: THREE.Vector3, hombro: THREE.Vector3, tira: number) {
    qA.copy(q).multiply(q1.copy(this.qM).invert()); // antebrazo natural
    d1.copy(this.ante).normalize().applyQuaternion(qA); // codo → muñeca
    d2.copy(p).sub(codo).normalize().lerp(d1, 1 - tira).normalize();
    qA.premultiply(q1.setFromUnitVectors(d1, d2));
    e1.copy(p).addScaledVector(d2, -this.ante.length()); // codo
    qS.copy(qA).multiply(q1.copy(this.qE).invert());
    d1.copy(this.sup).normalize().applyQuaternion(qS); 
    d2.multiplyScalar(0.65).add(e2.copy(e1).sub(hombro).normalize().multiplyScalar(0.35)).normalize(); // casi derecho
    qS.premultiply(q1.setFromUnitVectors(d1, d2));
    this.B.position.copy(e1).addScaledVector(d2, -this.sup.length());
    this.B.quaternion.copy(qS);
    this.E.quaternion.copy(qS.invert()).multiply(qA);
    this.M.quaternion.copy(qA.invert()).multiply(q);
  }
}

const cache = new Map<string, Promise<Brazos | null>>();
let cargador: GLTFLoader | null = null;

/** Carga los brazos de un dios (una sola vez). */
export function loadBrazos(quien: string): Promise<Brazos | null> {
  const id = SKINS.some((s) => s.id === quien) ? quien : DEFAULT_SKIN;
  let p = cache.get(id);
  if (!p) cache.set(id, (p = carga(id).catch((e) => { console.warn(`No se pudieron cargar los brazos de ${id}`, e); cache.delete(id); return null; })));
  return p;
}

async function carga(id: string): Promise<Brazos> {
  if (!cargador) { cargador = new GLTFLoader(); cargador.setMeshoptDecoder(MeshoptDecoder); cargador.setKTX2Loader(ktx2Loader); }
  const g = await cargador.loadAsync(`${import.meta.env.BASE_URL}assets/dioses/brazos-${id}.glb`);
  const m = g.scene.getObjectByName("n0") as THREE.Mesh, mat = m.material as THREE.MeshStandardMaterial;
  m.updateMatrix();
  mat.normalScale.set(1, 1); // igual que en el cuerpo: el relieve se horneó sin tangentes
  for (const t of [mat.map, mat.normalMap, mat.roughnessMap, mat.emissiveMap]) if (t) t.anisotropy = 8;
  return new Brazos(m.geometry, mat, m.matrix, g.scene.userData.mov as Crudo);
}

/** El mismo brazo para el otro lado. */
function espejo(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const o = g.clone(), i = o.index!;
  for (const n of ["position", "normal"]) { const a = o.getAttribute(n); for (let k = 0; k < a.count; k++) a.setX(k, -a.getX(k)); }
  for (let k = 0; k < i.count; k += 3) { const a = i.getX(k); i.setX(k, i.getX(k + 1)); i.setX(k + 1, a); }
  return o;
}

const suave = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export class Brazos {
  /** Va en el espacio de la cámara del arma (junto al arma, no dentro de ella). */
  readonly group = new THREE.Group();
  private der: Brazo; private izq: Brazo;
  private actual: Agarre | null = null;
  /** Giro de la mano alrededor del mango en las armas blancas (la muñeca busca lo cómodo). */
  private rueda = 0; private nueva = true;

  constructor(geo: THREE.BufferGeometry, mat: THREE.Material, caja: THREE.Matrix4, private crudo: Crudo) {
    const e = caja.clone(); e.elements[12] *= -1;
    this.der = new Brazo(geo, mat, caja, crudo, 0);
    this.izq = new Brazo(espejo(geo), mat, e, crudo, 1);
    this.group.add(this.der.malla, this.izq.malla);
  }

  /** Resuelve dónde va cada mano en un arma (modelo con el cañón o la punta hacia -Z). */
  agarre(o: THREE.Object3D, kind: WeaponHold): Agarre {
    const pts = gripPoints(o, kind), tipo = tipoAgarre(kind, pts), A = this.crudo.agarres[tipo], ref = REF[tipo], e = A.e;
    // en el personaje el arma cuelga de la mano; aquí al revés: la mano respecto al arma
    const qa = Q().fromArray(A.arma, 3).normalize(), inv = qa.clone().invert(), suelta = pts.grip.clone().sub(ref.grip);
    const der: Mano = { p: V().fromArray(A.arma).divideScalar(-1e4 * e).applyQuaternion(inv).add(suelta), q: inv };
    if (kind === "melee") {
      // al espacio del pivote de la mano: la hoja hacia +Y y el filo hacia +X
      const g = meleeGeometry(o), a = V(0, 0, -1), base = (f: THREE.Vector3) => Q().setFromRotationMatrix(new THREE.Matrix4().makeBasis(f, a, f.clone().cross(a))).invert();
      der.p.sub(pts.grip).applyQuaternion(base(FILO)); der.q.premultiply(base(FILO));
      return { tipo, escala: 1 / e, der, izq: null, cargador: null, puno: 0 };
    }
    const largo = this.crudo.agarres.ak, izqDe = (A.izq ?? largo.izq)!, qi = Q().fromArray(izqDe, 3).normalize();
    let izq: Mano | null = null, puno = 0;
    if (A.izq) {
      const s = puntoBajo(o, pts.grip.z + ref.palma, pts.grip, tipo);
      izq = { p: V().fromArray(A.izq).divideScalar(1e4 * e).add(suelta).add(V(0, s.y - pts.grip.y - ref.y, s.z - pts.grip.z - ref.z)), q: qi };
      puno = cierre(s.alto);
    }
    // el cargador: lo que cuelga delante de la empuñadura; en las pistolas, la base de la empuñadura
    const c = kind === "pistol" ? { y: pts.gripLow - 0.01, z: pts.grip.z + 0.01 } : bajoDe(o, pts.grip.z - 0.27, pts.grip.z - 0.07);
    const de = kind === "pistol" ? REF.ak : ref; // agarre del que sale la mano izquierda: de la palma a la muñeca
    const palma = V().fromArray(izqDe).divideScalar(1e4).sub(de.grip).sub(V(0, de.y, de.z)).divideScalar(e);
    return { tipo, escala: 1 / e, der, izq, cargador: { p: palma.add(V(0, c.y, c.z)), q: qi }, puno };
  }

  /**
   * Coloca los brazos para este cuadro. `arma`: matriz del arma (o del pivote de la hoja) en el espacio de la
   * cámara. `recarga`: 0..1 mientras recarga; -1 si no.
   */
  coloca(arma: THREE.Matrix4, a: Agarre, recarga: number, dt: number) {
    if (a !== this.actual) {
      this.actual = a; this.nueva = true;
      this.der.agarra(a.tipo); this.izq.agarra(a.tipo === "rail" ? "rail" : "ak", a.puno);
    }
    this.group.scale.setScalar(a.escala);
    const s = 1 / a.escala, larga = a.tipo === "ak" || a.tipo === "rail", codo = larga ? CODO.larga : CODO.corta;
    arma.decompose(pW, qW, sW);
    p1.copy(a.der.p); qH.copy(a.der.q);
    if (a.tipo === "hoja") {
      // la mano gira alrededor del mango hasta que el antebrazo sale hacia su codo sin forzar la muñeca
      this.der.natural(d1).applyQuaternion(qH);
      d2.copy(codo[0]).sub(pW).applyQuaternion(q2.copy(qW).invert());
      const peso = Math.hypot(d2.x, d2.z) / d2.length();
      let meta = Math.atan2(d2.x, d2.z) - Math.atan2(d1.x, d1.z) - this.rueda;
      meta = Math.atan2(Math.sin(meta), Math.cos(meta));
      this.rueda += this.nueva ? meta : meta * (1 - Math.exp(-dt * 26 * peso));
      q2.setFromAxisAngle(EJE_Y, this.rueda); p1.applyQuaternion(q2); qH.premultiply(q2);
    }
    this.nueva = false;
    p1.applyMatrix4(arma); qH.premultiply(qW);
    this.der.pon(p1.multiplyScalar(s), qH, c1.copy(codo[0]).multiplyScalar(s), c2.copy(HOMBRO[0]).multiplyScalar(s), larga ? 0.55 : 0.6);

    // mano izquierda: en el guardamanos; al recargar baja por un cargador, lo mete y vuelve
    const u = recarga, metida = a.cargador && u >= 0;
    const ver = !!a.izq || !!metida;
    this.izq.malla.visible = ver;
    if (!ver) return;
    p1.copy(a.izq?.p ?? a.cargador!.p); qH.copy(a.izq?.q ?? a.cargador!.q);
    p1.applyMatrix4(arma); qH.premultiply(qW);
    if (metida) {
      p2.copy(a.cargador!.p).applyMatrix4(arma);
      const va = a.izq ? suave(0, 0.16, u) * (1 - suave(0.86, 1, u)) : 1;
      p1.lerp(p2, va);
      // baja fuera de la vista y sube con el cargador nuevo; al final empuja un poco
      const baja = (a.izq ? suave(0.2, 0.38, u) : 1) * (1 - suave(0.52, 0.72, u)) + (a.izq ? 0 : suave(0.84, 1, u));
      p1.addScaledVector(BAJA, baja); p1.y += 0.012 * Math.sin(Math.PI * Math.min(1, Math.max(0, (u - 0.74) / 0.1)));
      q2.setFromAxisAngle(EJE_Z, -0.35 * va); qH.premultiply(q2);
    }
    this.izq.pon(p1.multiplyScalar(s), qH, c1.copy(codo[1]).multiplyScalar(s), c2.copy(HOMBRO[1]).multiplyScalar(s), 0.9);
  }
}

/** Lo más bajo del arma entre dos puntos de su largo: ahí está el cargador. */
function bajoDe(o: THREE.Object3D, z0: number, z1: number): { y: number; z: number } {
  o.updateMatrixWorld(true);
  const p = V(); let y = Infinity, z = (z0 + z1) / 2;
  o.traverse((c) => {
    const m = c as THREE.Mesh, pos = m.isMesh ? m.geometry.getAttribute("position") : null;
    if (!pos) return;
    for (let i = 0, paso = Math.max(1, Math.floor(pos.count / 5000)); i < pos.count; i += paso) {
      p.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
      if (p.z > z0 && p.z < z1 && p.y < y) { y = p.y; z = p.z; }
    }
  });
  return { y: Number.isFinite(y) ? y : 0, z };
}

/** Lado del filo de la espada con la que se resolvió el agarre de las hojas. */
const FILO = V(0, -1, 0);
const EJE_Y = V(0, 1, 0), EJE_Z = V(0, 0, 1), BAJA = V(-0.12, -0.42, 0.1);
const q1 = Q(), q2 = Q(), qA = Q(), qS = Q(), qH = Q(), qW = Q(), d1 = V(), d2 = V(), e1 = V(), e2 = V(), p1 = V(), p2 = V(), c1 = V(), c2 = V(), pW = V(), sW = V();
