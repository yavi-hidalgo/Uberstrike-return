// Formas de atacar de las armas blancas: la trayectoria del golpe, cuadro a cuadro.
//
// Cada estilo es una lista de poses clave en el espacio de la cámara (X derecha, Y arriba, -Z al frente):
// `b` hacia dónde apunta la hoja, `p` dónde está la mano (el arma en primera persona la saca de la
// pantalla si haría falta) y `t` en qué momento del golpe (0 = empieza, 1 = vuelve al reposo). Varios
// estilos alternan dos variantes (por ejemplo, el bate golpea de derecha a izquierda y luego de revés).
// Las mismas poses sirven para el personaje que ven los demás (en el espacio del modelo).
import * as THREE from "three";
import type { MeleeStyle } from "../../shared/src/weapons";

/** Cómo se llega a una pose: frenando al armar, acelerando y frenando en el corte, etc. */
export type Ease = "wind" | "cut" | "acc" | "dec" | "out" | "lin";

export interface MotionKey {
  t: number;
  /** Dirección de la hoja. */
  b: THREE.Vector3;
  /** Posición de la mano. */
  p: THREE.Vector3;
  /** Hacia dónde mira el filo (normalmente, hacia donde corre la hoja en el corte). */
  cut: THREE.Vector3;
  /** Curva para llegar a esta pose desde la anterior. */
  ease: Ease;
}

export interface StyleMotion {
  /** Variantes que se alternan golpe a golpe (todas empiezan y terminan en el reposo). */
  variants: MotionKey[][];
  /** Momentos (0..1) en los que la hoja corta el aire: ahí suena el golpe de aire, en cada variante. */
  whoosh: number[][];
  /** Duración relativa del golpe (1 = el tiempo entre golpes del arma). */
  dur: number;
}

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const n = (x: number, y: number, z: number) => v(x, y, z).normalize();

/** Reposo común a todos los estilos: la hoja hacia arriba y adelante, la mano abajo a la derecha. */
export const IDLE_B = n(-0.14, 0.84, -0.52);
export const IDLE_P = v(0.36, -0.42, -0.36);

/** Pose de un corte: el filo mira hacia donde corre la hoja (de `from` a `to`). */
const cutDir = (from: THREE.Vector3, to: THREE.Vector3) => to.clone().sub(from).normalize();

interface Pose { b: THREE.Vector3; p: THREE.Vector3 }

/** Mitad del campo de visión del arma en primera persona (su cámara es de 60°) y proporción de referencia. */
export const VIEW_TAN = Math.tan((60 * Math.PI) / 360);
const ASPECT = 16 / 9;

/**
 * Pose dada por dónde está la mano y dónde se ve la punta de la hoja en la pantalla (`sx`, `sy`: -1..1
 * de borde a borde; fuera de ese rango, fuera de la pantalla) para una hoja de largo `L`.
 */
function A(p: [number, number, number], sx: number, sy: number, L: number): Pose {
  const hand = v(...p);
  const r = v(sx * VIEW_TAN * ASPECT, sy * VIEW_TAN, -1);
  // punta = r·t con |punta − mano| = L (la solución más lejana)
  const a = r.lengthSq(), b = -2 * r.dot(hand), c = hand.lengthSq() - L * L;
  const t = (-b + Math.sqrt(Math.max(0, b * b - 4 * a * c))) / (2 * a);
  return { b: r.multiplyScalar(t).sub(hand).normalize(), p: hand };
}

// Poses del tajo (armar arriba a la derecha, cruzar por el centro, terminar abajo a la izquierda)
const SLASH_W = A([0.42, 0.08, -0.12], 1.2, 1.6, 0.85);
const SLASH_M = A([0.44, -0.2, -0.3], 0.05, 0.15, 0.85);
const SLASH_S = A([0.32, -0.46, -0.42], -1.4, -1.0, 0.85);
/** En reposo el filo mira siempre igual (así no salta al cambiar de variante). */
const IDLE_CUT = cutDir(SLASH_W.b, SLASH_S.b);

/**
 * Un golpe: reposo → armar → (puntos intermedios) → final del corte → reposo.
 * `times` son los momentos de cada pose (sin contar el reposo inicial y final).
 */
function strike(poses: Pose[], times: number[], opts: { hold?: number; edge?: THREE.Vector3 } = {}): MotionKey[] {
  const first = poses[0], last = poses[poses.length - 1];
  const cut = opts.edge ?? cutDir(first.b, last.b);
  const keys: MotionKey[] = [{ t: 0, b: IDLE_B, p: IDLE_P, cut: IDLE_CUT, ease: "lin" }];
  poses.forEach((ps, i) => {
    const ease: Ease = i === 0 ? "wind" : poses.length === 2 ? "cut" : i === 1 ? "acc" : i === poses.length - 1 ? "dec" : "lin";
    keys.push({ t: times[i], b: ps.b, p: ps.p, cut, ease });
  });
  if (opts.hold) keys.push({ t: opts.hold, b: last.b, p: last.p, cut, ease: "lin" });
  keys.push({ t: 1, b: IDLE_B, p: IDLE_P, cut: IDLE_CUT, ease: "out" });
  return keys;
}

export const MELEE_MOTIONS: Record<MeleeStyle, StyleMotion> = {
  // Katana / espada: tajo en diagonal hacia abajo y, el siguiente, uno ascendente de revés
  slash: {
    dur: 1,
    variants: [
      strike([SLASH_W, SLASH_M, SLASH_S], [0.18, 0.34, 0.5]),
      strike([A([0.36, -0.5, -0.32], -1.4, -0.8, 0.85), A([0.44, -0.3, -0.34], -0.05, 0, 0.85), A([0.46, -0.02, -0.2], 1.3, 1.5, 0.85)], [0.2, 0.36, 0.52]),
    ],
    whoosh: [[0.18], [0.2]],
  },
  // Machete / palanca: hachazo corto y seco de arriba abajo, cada vez con un ángulo algo distinto
  chop: {
    dur: 0.85,
    variants: [
      strike([A([0.4, 0.15, -0.12], 0.55, 1.6, 0.5), A([0.42, -0.12, -0.3], 0.22, 0.1, 0.5), A([0.34, -0.42, -0.4], 0, -1.4, 0.5)], [0.16, 0.28, 0.4]),
      strike([A([0.42, 0.12, -0.1], 0.95, 1.5, 0.5), A([0.42, -0.14, -0.3], 0.08, 0.05, 0.5), A([0.3, -0.44, -0.4], -0.5, -1.4, 0.5)], [0.16, 0.28, 0.4]),
    ],
    whoosh: [[0.16], [0.16]],
  },
  // Bate / espadón: barrido horizontal de derecha a izquierda y luego de revés
  sweep: {
    dur: 1,
    variants: [
      strike([A([0.46, -0.2, -0.05], 2.2, -0.1, 0.75), A([0.44, -0.32, -0.36], 0, -0.1, 0.75), A([0.3, -0.4, -0.42], -1.8, -0.2, 0.75)], [0.22, 0.38, 0.54]),
      strike([A([0.3, -0.42, -0.36], -1.8, 0, 0.75), A([0.44, -0.32, -0.38], 0, 0, 0.75), A([0.48, -0.15, -0.1], 2.2, 0.1, 0.75)], [0.22, 0.38, 0.54]),
    ],
    whoosh: [[0.22], [0.22]],
  },
  // Bate con clavos / pala: se levanta por encima de la cabeza y cae de golpe en el centro
  smash: {
    dur: 1.08,
    variants: [
      strike([A([0.4, 0.15, -0.05], -0.1, 2.5, 0.9), A([0.42, -0.05, -0.25], -0.38, 0.7, 0.9), A([0.36, -0.45, -0.42], -0.4, -1.4, 0.9)], [0.3, 0.42, 0.54], { hold: 0.64 }),
      strike([A([0.4, 0.15, -0.05], 0.3, 2.5, 0.9), A([0.42, -0.05, -0.25], -0.12, 0.7, 0.9), A([0.36, -0.45, -0.42], -0.7, -1.4, 0.9)], [0.3, 0.42, 0.54], { hold: 0.64 }),
    ],
    whoosh: [[0.3], [0.3]],
  },
  // Espada / pala: se recoge y clava la punta en la mira
  thrust: {
    dur: 0.8,
    variants: [
      strike([A([0.4, -0.42, -0.02], 0.3, -0.45, 0.9), A([0.36, -0.34, -0.52], 0, 0, 0.9)], [0.24, 0.42], { hold: 0.6, edge: v(-0.3, -1, 0) }),
      strike([A([0.42, -0.44, -0.02], 0.25, -0.3, 0.9), A([0.36, -0.36, -0.52], -0.05, 0.18, 0.9)], [0.24, 0.42], { hold: 0.6, edge: v(-0.3, -1, 0) }),
    ],
    whoosh: [[0.24], [0.24]],
  },
  // Espadón pesado: tajo enorme desde muy arriba que acompaña con el cuerpo
  cleave: {
    dur: 1.1,
    variants: [
      strike([A([0.42, 0.2, -0.02], 1.0, 2.6, 1.1), A([0.44, -0.15, -0.3], -0.05, 0.35, 1.1), A([0.3, -0.48, -0.42], -1.6, -1.4, 1.1)], [0.3, 0.44, 0.58], { hold: 0.7 }),
      strike([A([0.36, 0.1, -0.08], -1.2, 2.2, 1.1), A([0.44, -0.15, -0.32], 0.1, 0.3, 1.1), A([0.44, -0.48, -0.3], 1.4, -1.6, 1.1)], [0.3, 0.44, 0.58], { hold: 0.7 }),
    ],
    whoosh: [[0.3], [0.3]],
  },
  // Katanas ligeras: dos cortes seguidos que dibujan una X
  flurry: {
    dur: 1,
    variants: [[
      ...strike([SLASH_W, SLASH_M, SLASH_S], [0.1, 0.2, 0.3]).slice(0, 4),
      ...strike([A([0.4, 0.05, -0.14], -1.3, 1.4, 0.85), A([0.44, -0.2, -0.3], 0, 0, 0.85), A([0.44, -0.45, -0.3], 1.5, -1.4, 0.85)], [0.44, 0.54, 0.66]).slice(1),
    ]],
    whoosh: [[0.1, 0.44]],
  },
  // Khopesh: gancho de revés, de izquierda a derecha, tirando hacia el cuerpo
  hook: {
    dur: 1,
    variants: [
      strike([A([0.34, -0.38, -0.35], -1.6, 0.4, 0.7), A([0.44, -0.28, -0.36], 0, 0.05, 0.7), A([0.48, -0.18, -0.12], 1.8, -0.3, 0.7)], [0.24, 0.4, 0.56]),
      strike([A([0.34, -0.34, -0.35], -1.5, 0.8, 0.7), A([0.44, -0.26, -0.36], 0, 0.3, 0.7), A([0.48, -0.2, -0.12], 1.8, -0.6, 0.7)], [0.24, 0.4, 0.56]),
    ],
    whoosh: [[0.24], [0.24]],
  },
};

export function easeAt(e: Ease, u: number): number {
  switch (e) {
    case "wind": return 1 - (1 - u) ** 2;
    case "cut": return 0.6 * u + 0.4 * (0.5 - 0.5 * Math.cos(Math.PI * u));
    case "acc": return 0.5 * u + 0.5 * u * u;
    case "dec": return 1 - (0.5 * (1 - u) + 0.5 * (1 - u) ** 2);
    case "out": return u * u * (3 - 2 * u);
    default: return u;
  }
}

const quats = new WeakMap<MotionKey, THREE.Quaternion>();
/** Orientación de la hoja en una pose: la hoja hacia `b` (eje Y) y el filo hacia `cut` (eje X). */
export function bladeQuat(k: MotionKey): THREE.Quaternion {
  let q = quats.get(k);
  if (q) return q;
  let e = k.cut.clone().addScaledVector(k.b, -k.cut.dot(k.b));
  if (e.lengthSq() < 1e-4) e = new THREE.Vector3(1, 0, 0).addScaledVector(k.b, -k.b.x);
  e.normalize();
  q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(e, k.b, e.clone().cross(k.b)));
  quats.set(k, q);
  return q;
}

/** Segmento del golpe en la fase `ph` (0..1): las dos poses y cuánto se ha avanzado entre ellas. */
export function motionAt(keys: MotionKey[], ph: number): { a: MotionKey; b: MotionKey; t: number } {
  if (ph >= 1) return { a: keys[keys.length - 1], b: keys[keys.length - 1], t: 0 };
  let i = 0;
  while (i < keys.length - 2 && ph >= keys[i + 1].t) i++;
  const a = keys[i], b = keys[i + 1];
  const u = Math.max(0, Math.min(1, (ph - a.t) / Math.max(1e-4, b.t - a.t)));
  return { a, b, t: easeAt(b.ease, u) };
}

/** Estilo de un arma blanca (las que no lo tienen definido dan tajos). */
export const styleOf = (s: MeleeStyle | undefined): StyleMotion => MELEE_MOTIONS[s ?? "slash"];

/** Duración de un golpe en segundos, según el tiempo entre golpes del arma. */
export const swingSeconds = (interval: number, style: MeleeStyle | undefined) =>
  Math.max(0.3, Math.min(0.68, interval * 0.9 * styleOf(style).dur));
