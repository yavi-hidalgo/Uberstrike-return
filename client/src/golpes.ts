// Ataques con la hoja: posturas clave del cuerpo entero (para los demás) y del brazo (en primera persona).
//
// Cada ataque es una lista de momentos `t` (0 = empieza en guardia, 1 = vuelve a ella) con lo que cambia
// respecto al anterior; entre uno y otro se pasa por curvas suaves que no se pasan de largo. Direcciones y
// sitios van en el espacio del cuerpo (o de la cámara): X derecha, Y arriba, -Z al frente. Giros en radianes
// (+ gira a su izquierda, se inclina adelante, ladea a su derecha).

type V3 = [number, number, number];
/** Pie: a la derecha, hacia atrás y giro respecto a estar parado; cuánto se levanta y cuánto sube el talón. */
type Pie = [number, number, number, number, number];
/** Brazo derecho: hacia dónde van el brazo, el antebrazo y la punta de la hoja, y hacia dónde mira la palma. */
type Brazo = [V3, V3, V3, V3];
interface Cuerpo {
  a?: Brazo; i?: [V3, V3]; /** Cadera: sitio y giros. */ c?: V3; g?: V3; /** Giros del pecho. */ p?: V3; d?: Pie; z?: Pie; /** Vuelta entera del cuerpo. */ v?: number;
}
/** En primera persona: centro del puño, punta de la hoja, palma y codo. */
type Mano = [V3, V3, V3, V3];
export interface Ataque {
  id: string; /** Segundos que dura. */ dura: number;
  /** Entre qué momentos corta (ahí deja estela). */ corta: [number, number][];
  cuerpo: [number, Cuerpo][]; mano: [number, Mano][];
}

const cruz = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** Palma de un corte en el que la hoja `h` va hacia `m` con el filo del meñique por delante, o con el del pulgar. */
const men = (h: V3, m: V3) => cruz(h, m), pul = (h: V3, m: V3) => cruz(m, h);
/** Brazo derecho en un corte: hoja `h` que avanza hacia `m`. */
const C = (u: V3, f: V3, h: V3, m: V3): Brazo => [u, f, h, men(h, m)], P = (u: V3, f: V3, h: V3, m: V3): Brazo => [u, f, h, pul(h, m)];

/** De pie y listo para golpear: el pie izquierdo delante y la hoja al frente. */
export const GUARDIA: Required<Cuerpo> = {
  a: [[0.55, -0.72, -0.42], [-0.32, 0.32, -0.89], [-0.42, 0.42, -0.8], [-0.35, -0.85, -0.35]], i: [[-0.5, -0.84, -0.12], [0.3, 0.4, -0.87]],
  c: [0, -0.06, 0.03], g: [-0.3, 0.04, 0], p: [-0.35, 0.1, 0], d: [0.06, 0.2, -0.6, 0, 0.12], z: [-0.03, -0.18, 0.05, 0, 0], v: 0,
};
/** La mano en primera persona, en reposo. */
export const REPOSO: Mano = [[0.12, -0.2, -0.5], [-0.74, 0.4, -0.55], [-0.38, -0.8, -0.35], [0.317, -0.307, -0.353]];
const VUELVE: Pie = [0.06, -0.02, -0.4, 0.1, 0.05];

// ---------- Los ataques ----------
// Como un puñetazo de gancho: codo a la altura del hombro y doblado, la cadera y el pecho giran primero y arrastran
// el puño; la hoja, que sigue al antebrazo, barre el frente. La izquierda cubre la cara y el pie de atrás pivota.
const CUBRE: [V3, V3] = [[-0.45, -0.76, -0.47], [0.34, 0.76, -0.55]], RECOGE: [V3, V3] = [[-0.62, -0.74, 0.26], [0.1, 0.6, -0.79]];
/** Cargado atrás a la derecha, impacto al frente y final cruzado a la izquierda. */
const CARGA = P([0.86, -0.2, 0.46], [0.24, 0.16, -0.96], [0.4, 0.17, -0.9], [-0.9, 0, -0.4]), IMPACTO = P([0.74, -0.08, -0.66], [-0.72, 0.05, -0.69], [-0.68, 0.04, -0.73], [-0.75, 0, 0.66]), FINAL = P([0.22, -0.14, -0.96], [-0.97, -0.04, 0.2], [-0.98, -0.05, 0.14], [-0.15, 0, 0.98]);
/** De vuelta, con el dorso: el codo sale primero y el antebrazo se abre como un látigo. */
const ENROSCA = C([0.24, -0.16, -0.96], [-0.96, 0.06, 0.26], [-0.97, 0.1, 0.2], [0.2, 0, -0.98]), ABRE = C([0.76, -0.1, -0.64], [-0.36, 0.08, -0.93], [-0.3, 0.08, -0.95], [0.95, 0, -0.3]), ABIERTO = C([0.92, -0.2, 0.14], [0.82, 0.12, -0.56], [0.93, 0.12, -0.35], [0.35, 0, 0.93]);
const mCARGA: Mano = [[0.31, -0.13, -0.36], [0.5, 0.24, -0.83], [-0.1, -0.96, -0.25], [0.5, -0.26, -0.12]], mIMPACTO: Mano = [[0.12, -0.19, -0.45], [-0.62, 0.28, -0.73], [-0.1, -0.95, -0.28], [0.46, -0.56, -0.08]], mFINAL: Mano = [[-0.08, -0.27, -0.37], [-0.92, 0.32, -0.22], [-0.3, -0.94, -0.1], [0.16, -0.62, -0.06]];
const mENROSCA: Mano = [[-0.06, -0.25, -0.37], [-0.9, 0.36, -0.24], [-0.36, -0.92, -0.05], [0.18, -0.62, -0.08]], mABRE: Mano = [[0.13, -0.2, -0.46], [-0.32, 0.26, -0.91], [-0.08, -0.96, -0.25], [0.44, -0.56, -0.08]], mABIERTO: Mano = [[0.34, -0.17, -0.42], [0.8, 0.06, -0.6], [0.05, -0.98, 0.1], [0.5, -0.37, -0.2]];
const ATRAS: Pie = [0.06, 0.2, -0.7, 0, 0.05], PIVOTA: Pie = [0.06, 0.12, 0.3, 0, 0.8], ENTRA: Pie = [-0.04, -0.42, 0.1, 0, 0], SALE: Pie = [-0.04, -0.3, 0.08, 0.07, 0.05];

/** Los ataques, en el mismo orden que `GOLPES` (reglas compartidas): ahí está cuándo corta cada uno. */
export const ATAQUES: Ataque[] = [
  {
    id: "largo", dura: 0.74, corta: [[0.28, 0.64]],
    cuerpo: [
      [0.24, { a: P([0.8, -0.14, 0.58], [0.76, 0.24, -0.6], [0.88, 0.26, -0.4], [-0.4, 0, -0.9]), i: [[-0.45, -0.5, -0.74], [0.25, 0.4, -0.88]], c: [0.05, -0.1, 0.09], g: [-0.65, 0.02, 0], p: [-1.2, -0.02, 0.05], d: ATRAS }],
      [0.35, { d: [0.05, -0.1, -0.2, 0.1, 0.1] }],
      [0.43, { a: P([0.62, -0.1, -0.78], [0.02, 0.04, -1], [0, 0.03, -1], [-1, 0, 0]), i: CUBRE, c: [0, -0.13, -0.1], g: [0.05, 0.08, 0], p: [0.05, 0.14, 0] }],
      [0.48, { d: [0.05, -0.44, 0.1, 0, 0], z: [-0.04, -0.12, 0.15, 0, 0.4] }],
      [0.6, { a: P([0.02, -0.2, -0.98], [-0.94, -0.12, -0.3], [-0.98, -0.12, -0.12], [-0.2, 0, 0.98]), i: RECOGE, c: [-0.02, -0.17, -0.16], g: [0.55, 0.1, 0], p: [1.1, 0.22, -0.05], z: [-0.04, -0.08, 0.4, 0, 0.7] }],
      [0.72, {}], [0.86, { d: [0.06, -0.08, -0.3, 0.1, 0.05] }],
    ],
    mano: [
      [0.22, [[0.4, -0.09, -0.35], [0.84, 0.35, -0.42], [-0.1, -0.95, -0.3], [0.55, -0.27, -0.1]]], [0.42, [[0.12, -0.19, -0.5], [-0.24, 0.26, -0.93], [-0.05, -0.96, -0.26], [0.42, -0.6, -0.08]]],
      [0.58, [[-0.12, -0.28, -0.4], [-0.9, 0.3, -0.32], [-0.28, -0.94, -0.08], [0.12, -0.64, -0.08]]], [0.68, [[-0.13, -0.29, -0.39], [-0.91, 0.3, -0.28], [-0.28, -0.94, -0.06], [0.1, -0.65, -0.07]]],
    ],
  },
  {
    id: "menton", dura: 0.62, corta: [[0.26, 0.6]],
    cuerpo: [
      [0.23, { a: P([0.55, -0.78, 0.3], [0.12, -0.12, -0.98], [0.14, -0.22, -0.96], [-0.2, 0.95, 0]), i: CUBRE, c: [0.05, -0.27, 0.03], g: [-0.5, 0.14, 0], p: [-0.85, 0.42, 0.08], d: [0.06, 0.2, -0.65, 0, 0.3] }], [0.32, { z: SALE }],
      [0.4, { a: P([0.42, -0.84, -0.34], [-0.06, 0.42, -0.9], [-0.06, 0.45, -0.89], [-0.1, 0.88, 0.45]), i: CUBRE, c: [0, -0.15, -0.12], g: [0, 0.05, 0], p: [0, 0.12, 0], z: ENTRA }],
      [0.55, { a: P([0.3, -0.2, -0.93], [-0.24, 0.96, -0.12], [-0.26, 0.96, 0.06], [-0.05, 0.05, 1]), i: RECOGE, c: [-0.02, -0.03, -0.17], g: [0.4, -0.04, 0], p: [0.62, -0.14, 0], d: [0.06, 0.12, 0.2, 0, 0.9] }], [0.68, {}], [0.86, { z: SALE }],
    ],
    mano: [
      [0.2, [[0.2, -0.33, -0.4], [0.12, -0.2, -0.97], [-0.96, -0.2, -0.05], [0.31, -0.47, -0.16]]], [0.37, [[0.1, -0.2, -0.5], [-0.08, 0.45, -0.89], [-0.98, -0.1, 0.03], [0.24, -0.43, -0.36]]],
      [0.53, [[0.04, 0, -0.5], [-0.26, 0.96, -0.08], [-0.95, -0.27, 0.08], [0.16, -0.27, -0.39]]], [0.63, [[0.04, 0.01, -0.5], [-0.28, 0.96, 0], [-0.95, -0.28, 0.08], [0.16, -0.26, -0.39]]],
    ],
  },
  {
    id: "dos", dura: 0.92, corta: [[0.15, 0.4], [0.43, 0.68]],
    cuerpo: [
      [0.13, { a: CARGA, i: CUBRE, c: [0.05, -0.1, 0.06], g: [-0.6, 0.03, 0], p: [-1.05, 0.04, 0], d: ATRAS }], [0.19, { z: SALE }],
      [0.25, { a: IMPACTO, i: CUBRE, c: [-0.01, -0.13, -0.12], g: [0.05, 0.06, 0], p: [0.05, 0.1, 0], z: ENTRA }],
      [0.36, { a: FINAL, i: RECOGE, c: [-0.03, -0.15, -0.14], g: [0.42, 0.07, 0], p: [0.9, 0.12, 0], d: PIVOTA }], [0.44, { d: [0.05, -0.1, -0.1, 0.09, 0.1], a: ENROSCA, p: [0.88, 0.12, 0] }],
      [0.53, { a: ABRE, i: RECOGE, c: [0.02, -0.13, -0.2], g: [-0.05, 0.05, 0], p: [0.05, 0.1, 0], d: [0.05, -0.34, -0.25, 0, 0] }],
      [0.65, { a: ABIERTO, i: CUBRE, c: [0.04, -0.13, -0.2], g: [-0.5, 0.04, 0], p: [-0.9, 0.06, 0] }], [0.75, {}], [0.88, { d: VUELVE, z: SALE }],
    ],
    mano: [[0.12, mCARGA], [0.24, mIMPACTO], [0.34, mFINAL], [0.42, mENROSCA], [0.52, mABRE], [0.63, mABIERTO], [0.72, mABIERTO]],
  },
];

// ---------- Curvas ----------
/** Curva por los momentos clave de muchos números a la vez: suave y sin pasarse de ninguno. */
export class Curva {
  private m: Float32Array[];
  constructor(private t: number[], private y: number[][]) {
    const n = t.length, k = y[0].length;
    this.m = t.map(() => new Float32Array(k));
    for (let j = 0; j < k; j++) for (let i = 1; i < n - 1; i++) {
      const h0 = t[i] - t[i - 1], h1 = t[i + 1] - t[i], a = (y[i][j] - y[i - 1][j]) / h0, b = (y[i + 1][j] - y[i][j]) / h1;
      this.m[i][j] = a * b <= 0 ? 0 : (3 * (h0 + h1)) / ((2 * h1 + h0) / a + (h1 + 2 * h0) / b);
    }
  }
  en(x: number, out: Float32Array) {
    const { t, y, m } = this, n = t.length; let i = 0;
    while (i < n - 2 && x > t[i + 1]) i++;
    const h = t[i + 1] - t[i], u = Math.min(1, Math.max(0, (x - t[i]) / h)), a = u * u * (3 - 2 * u), b = u * (1 - u) * (1 - u) * h, c = -u * u * (1 - u) * h;
    for (let j = 0; j < out.length; j++) out[j] = y[i][j] + (y[i + 1][j] - y[i][j]) * a + m[i][j] * b + m[i + 1][j] * c;
    return out;
  }
}
/** Números de una postura del cuerpo: brazo derecho 0–11, izquierdo 12–17, cadera 18–23, pecho 24–26, pies 27–36 y vuelta 37. */
export const NC = 38, NM = 12;
const uno = (v: V3): V3 => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
/** Los trozos de una postura, en orden. */
const TROZOS = ["a", "i", "c", "g", "p", "d", "z", "v"] as const;
const trozo = (c: Required<Cuerpo>, k: (typeof TROZOS)[number]): number[] => (k === "a" || k === "i" ? (c[k] as V3[]).flatMap(uno) : k === "v" ? [c.v] : [...c[k]]);
const manoPlana = ([p, h, pal, codo]: Mano) => [...p, ...uno(h), ...uno(pal), ...codo];
export const GUARDIA_PLANA = Float32Array.from(TROZOS.flatMap((k) => trozo(GUARDIA, k)));

/** Cada parte del cuerpo pasa solo por los momentos en los que se la nombra; un momento vacío las detiene a todas. */
class CurvaCuerpo {
  private partes: { c: Curva; de: number; v: Float32Array }[] = [];
  constructor(a: Ataque) {
    let de = 0;
    for (const k of TROZOS) {
      const ini = trozo(GUARDIA, k), t = [0], y = [ini];
      for (const [m, d] of a.cuerpo) {
        if (k in d) { t.push(m); y.push(trozo({ ...GUARDIA, ...d }, k)); }
        else if (!Object.keys(d).length) { t.push(m); y.push(y[y.length - 1]); }
      }
      t.push(1); y.push(k === "v" ? y[y.length - 1] : ini);
      this.partes.push({ c: new Curva(t, y), de, v: new Float32Array(ini.length) });
      de += ini.length;
    }
  }
  en(x: number, out: Float32Array) { for (const p of this.partes) out.set(p.c.en(x, p.v), p.de); return out; }
}
const curvas = new Map<Ataque, { cuerpo: CurvaCuerpo; mano: Curva }>();
export function curvasDe(a: Ataque) {
  let c = curvas.get(a);
  if (!c) { const r = manoPlana(REPOSO); curvas.set(a, (c = { cuerpo: new CurvaCuerpo(a), mano: new Curva([0, ...a.mano.map((m) => m[0]), 1], [r, ...a.mano.map((m) => manoPlana(m[1])), r]) })); }
  return c;
}
/** Cuánto corta la hoja en este momento (0..1): la estela aparece y se apaga poco a poco. */
export function corte(a: Ataque, t: number) {
  for (const [x, y] of a.corta) if (t > x && t < y) { const u = Math.min(1, (t - x) / (0.4 * (y - x)), (y - t) / (0.2 * (y - x))); return u * u * (3 - 2 * u); }
  return 0;
}
