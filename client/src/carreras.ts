// Maneras de correr con la hoja: la zancada, el tronco y los brazos de un ciclo completo (dos pasos), y la mano
// en primera persona.
//
// La fase va de 0 a 1: en 0 pisa el pie derecho y en 0,5 el izquierdo. Direcciones en el espacio del cuerpo:
// X derecha, Y arriba, -Z al frente. Ángulos en grados y medidas en metros.

type V3 = [number, number, number];
/** Una zancada. */
export interface Paso {
  /** Ciclos por segundo y parte del ciclo que cada pie está en el suelo. */ hz: number; apoyo: number;
  /** Dónde pisa por delante de la cadera, dónde despega por detrás y con qué ángulo del pie (+ punta arriba). */ ade: number; atr: number; pisa: number; punta: number;
  /** En el aire: cuánto sube el talón atrás, cuánto el pie al pasar la rodilla y cuánto se adelanta antes de pisar. */ talon: number; rodilla: number; frente: number;
  /** Cadera: altura, cuánto bota y se mece, y cuánto gira y cae a los lados. */ alto: number; bota: number; meneo: number; cadera: number; cae: number;
  /** Pecho: giro contra la cadera, inclinación, cabeceo, perfil fijo (+ hombro derecho adelante) y ladeo fijo (+ a su derecha). */ pecho: number; inclina: number; cabeceo: number; perfil: number; ladea: number;
  /** Pies: separación al centro y cuánto se abren las puntas. */ via: number; abre: number;
}
/**
 * Brazo derecho: hacia dónde van el brazo, el antebrazo y la punta de la hoja, y hacia dónde mira la palma. En lugar
 * del antebrazo se puede dar cuánto dobla el codo (hacia su lado natural), y en lugar de la palma, cuánto gira desde
 * tener el pulgar del lado al que dobla el codo (+ hacia abajo).
 */
type Derecho = [V3, V3 | number, V3, V3 | number];
/** Mano en primera persona: centro del puño, punta de la hoja, palma y codo. */
type Mano = [V3, V3, V3, V3];
export interface Carrera {
  id: string; nombre: string; desc: string; paso: Paso;
  der(f: number): Derecho; izq(f: number): [V3, V3 | number];
  /** Cuánto acompañan los brazos al pecho: 1 van con él, 0 se quedan mirando al frente. */ sigue: [number, number];
  /** Cabeza: giro, inclinación y ladeo. */ mira?: V3;
  /** Primera persona: `s` va y viene una vez por ciclo (−1..1) y `b`, dos (0..1). */ mano(s: number, b: number): Mano;
}

const G = Math.PI / 180, sen = (f: number, a = 0) => Math.sin(2 * Math.PI * (f + a)), cos = (f: number, a = 0) => Math.cos(2 * Math.PI * (f + a));
const uno = (v: V3): V3 => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const cruz = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], pun = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const gira = (v: V3, e: V3, an: number): V3 => { const c = Math.cos(an), s = Math.sin(an), x = cruz(e, v), d = pun(e, v) * (1 - c); return [v[0] * c + x[0] * s + e[0] * d, v[1] * c + x[1] * s + e[1] * d, v[2] * c + x[2] * s + e[2] * d]; };
const giraX = (v: V3, an: number) => gira(v, [1, 0, 0], an);
/** Entre dos posturas de un brazo, por el camino corto. */
const entre = (a: V3[], b: V3[], t: number) => a.map((v, i) => { const x = uno(v), y = uno(b[i]), an = Math.acos(Math.min(1, Math.max(-1, pun(x, y)))); if (an < 1e-3) return x; const s = Math.sin(an), p = Math.sin((1 - t) * an) / s, q = Math.sin(t * an) / s; return [x[0] * p + y[0] * q, x[1] * p + y[1] * q, x[2] * p + y[2] * q] as V3; });
/** Como `entre`, pero con sitios (no direcciones) en los trozos 0 y 3: la mano en primera persona. */
const pasa = (a: Mano, b: Mano, t: number): Mano => { const l = (i: number) => a[i].map((x, k) => x + (b[i][k] - x) * t) as V3, [h, p] = entre([a[1], a[2]], [b[1], b[2]], t); return [l(0), h, p, l(3)]; };
const mueve = ([p, h, m, c]: Mano, d: V3): Mano => [[p[0] + d[0], p[1] + d[1], p[2] + d[2]], h, m, [c[0] + d[0], c[1] + d[1], c[2] + d[2]]];
/** Hacia dónde dobla el codo con el brazo hacia `u`, en el espacio del pecho (`m`: 1 derecho, −1 izquierdo): al frente si cuelga, hacia arriba si va adelante y hacia abajo si va atrás. */
export const pliegue = (u: V3, m: number): V3 => { const e = cruz([0, -1, 0], u), l = Math.hypot(...e), n: V3 = [-0.35 * m, 0, -0.94], q = l < 1e-4 ? n : gira(n, uno(e), Math.atan2(l, -u[1])), d = pun(q, u); return uno([q[0] - u[0] * d, q[1] - u[1] * d, q[2] - u[2] * d]); };
const suma = (v: V3, x: number, y: number, z: number): V3 => [v[0] + x, v[1] + y, v[2] + z];

/** Brazo que bombea desde el hombro: a dónde apunta en promedio (+ adelante), cuánto se mece, apertura, codo y cuánto se dobla más al frente, y cuánto entra hacia el centro. */
interface Bombeo { h: number; va: number; ab: number; codo: number; vc: number; dentro: number }
const bombea = (f: number, m: 1 | -1, { h, va, ab, codo, vc, dentro }: Bombeo): { u: V3; f: V3; eje: V3 } => {
  const sw = -cos(m > 0 ? f : f + 0.5, 0.02), hf = (h + va * sw) * G, u = giraX([Math.sin(ab * G), -Math.cos(ab * G), 0], hf);
  let e = giraX([Math.cos(dentro * G), 0, -Math.sin(dentro * G)], hf); const d = pun(e, u); e = uno([e[0] - u[0] * d, e[1] - u[1] * d, e[2] - u[2] * d]);
  const a = gira(u, e, (codo + vc * sw) * G);
  return m > 0 ? { u, f: a, eje: e } : { u: [-u[0], u[1], u[2]], f: [-a[0], a[1], a[2]], eje: e };
};
const izquierdo = (f: number, b: Partial<Bombeo> = {}): [V3, V3] => { const r = bombea(f, -1, { h: -4, va: 42, ab: 24, codo: 106, vc: 8, dentro: 12, ...b }); return [r.u, r.f]; };

const paso = (p: Partial<Paso>): Paso => ({ hz: 1.6, apoyo: 0.3, ade: 0.32, atr: 0.5, pisa: -6, punta: 56, talon: 0.45, rodilla: 0.36, frente: 0.08, alto: 0.8, bota: 0.032, meneo: 0.012, cadera: 10, cae: 4, pecho: 14, inclina: 18, cabeceo: 2, perfil: 0, ladea: 0, via: 0.09, abre: 5, ...p });
const BAJA: Partial<Paso> = { hz: 1.6, apoyo: 0.4, ade: 0.36, atr: 0.44, pisa: 2, punta: 46, talon: 0.2, rodilla: 0.19, alto: 0.63, bota: 0.012, via: 0.13, abre: 9 };

export const CARRERAS: Carrera[] = [
  {
    id: "fondo", nombre: "A fondo", desc: "Los dos brazos empujan con fuerza y la hoja sube y baja con cada zancada.",
    paso: paso({ hz: 1.72, inclina: 20, pecho: 16 }), sigue: [1, 1],
    der: (f) => { const b = bombea(f, 1, { h: -2, va: 40, ab: 20, codo: 82, vc: 18, dentro: -6 }); return [b.u, b.f, b.f, [-b.eje[0], -b.eje[1], -b.eje[2]]]; }, izq: (f) => izquierdo(f),
    mano: (s, b) => mueve(pasa([[0.34, -0.36, -0.36], [0.02, 0.32, -0.95], [-0.98, 0.05, 0], [0.4, -0.62, -0.06]], [[0.2, -0.13, -0.52], [-0.06, 0.86, -0.5], [-0.98, 0.02, 0.12], [0.3, -0.42, -0.36]], 0.5 + 0.5 * s), [0, 0.012 * b, 0]),
  },
  {
    id: "atras", nombre: "Hoja atrás", desc: "El brazo va extendido hacia atrás y la hoja va por detrás, apuntando al suelo. El otro brazo impulsa.",
    paso: paso({ hz: 1.64, inclina: 24, perfil: -8 }), sigue: [0.35, 1],
    der: (f) => { const s = 0.07 * cos(f), v = 0.05 * cos(2 * f, -0.3); return [[0.5, -0.5, 0.7 + s], 12 - 60 * v, [0.4, -0.4 + v, 0.83], 0]; }, izq: (f) => izquierdo(f),
    mano: (s, b) => mueve([[0.22, -0.3, -0.58], [0.93, 0.16, -0.34], [0.1, -0.98, 0.1], [0.16, -0.6, -0.12]], [0.012 * s, 0.03 * b - 0.01, 0.05 * s]),
  },
  {
    id: "lanza", nombre: "Punta al frente", desc: "Carga directa: la hoja por delante como una lanza y el otro brazo atrás.",
    paso: paso({ hz: 1.7, inclina: 26, pecho: 7, perfil: 26, cabeceo: 1.5 }), sigue: [0, 0.4], mira: [0, 4, 0],
    der: (f) => { const v = 0.04 * cos(2 * f, -0.3), s = 0.04 * cos(f); return [[0.34 + s, -0.42 + v, -0.84], [-0.16, 0.12 + v, -0.98], [-0.14, 0.02 + v * 0.5, -1], [-0.55, -0.83, 0]]; },
    izq: (f) => { const s = 0.12 * cos(f); return [[-0.55, -0.45, 0.7 + s], 26]; },
    mano: (s, b) => mueve([[0.2, -0.2, -0.53], [-0.2, 0.2, -0.96], [-0.5, -0.85, 0], [0.33, -0.46, -0.24]], [0.012 * s, 0.022 * b - 0.01, 0.03 * s]),
  },
  {
    id: "sombra", nombre: "Sombra", desc: "Cuerpo muy inclinado, los dos brazos atrás y pasos rápidos.",
    paso: paso({ hz: 1.86, apoyo: 0.3, ade: 0.3, atr: 0.5, talon: 0.34, rodilla: 0.3, alto: 0.74, bota: 0.016, inclina: 54, pecho: 5, cadera: 8, cabeceo: 1 }), sigue: [0.2, 0.2],
    der: (f) => { const s = 0.05 * cos(f); return [[0.4, -0.32 + s, 0.86], 13, [0.32, -0.26 + s, 0.91], 0]; }, izq: (f) => { const s = 0.05 * cos(f, 0.5); return [[-0.4, -0.32 + s, 0.86], 13]; },
    mano: (s, b) => mueve([[0.4, -0.31, -0.45], [0.74, 0.5, -0.44], [0.4, -0.85, -0.3], [0.2, -0.72, -0.1]], [0.01 * s, 0.022 * b - 0.01, 0.02 * s]),
  },
  {
    id: "suelo", nombre: "Rozando el suelo", desc: "Se ladea hacia la hoja, que va baja y casi toca el piso.",
    paso: paso({ hz: 1.62, apoyo: 0.36, ade: 0.34, atr: 0.46, talon: 0.3, rodilla: 0.26, alto: 0.68, bota: 0.014, inclina: 32, ladea: 22, perfil: -12, pecho: 8, via: 0.11 }), sigue: [0.15, 0.6], mira: [0, 0, 3],
    der: (f) => { const s = 0.05 * cos(f); return [[0.5, -0.76, 0.44 + s], 7, [0.34, -0.66, 0.67 + s], 0]; }, izq: (f) => { const s = 0.1 * cos(f, 0.5); return [[-0.9, -0.2, -0.3 - s], 46]; },
    mano: (s, b) => mueve([[0.3, -0.19, -0.56], [-0.08, -0.46, -0.88], [-0.9, -0.3, 0.2], [0.54, -0.12, -0.2]], [0.014 * s, 0.02 * b - 0.01, 0.02 * s]),
  },
  {
    id: "alto", nombre: "Hoja en alto", desc: "La hoja sobre la cabeza, lista para caer, con zancadas largas casi a saltos.",
    paso: paso({ hz: 1.34, apoyo: 0.24, ade: 0.32, atr: 0.5, talon: 0.32, rodilla: 0.36, alto: 0.8, bota: 0.05, inclina: 14, pecho: 9, cabeceo: 4 }), sigue: [0.8, 1],
    der: (f) => { const v = 0.06 * cos(2 * f, -0.2); return [[0.74, 0.5 + v, -0.42], [-0.12, 0.98, 0.04 + v], [-0.2, 0.88, 0.36 + v], [-0.35, 0.48, -0.8]]; }, izq: (f) => izquierdo(f, { h: 10, va: 36 }),
    mano: (s, b) => mueve([[0.3, -0.03, -0.5], [-0.4, 0.88, -0.06], [-0.5, -0.2, -0.84], [0.42, -0.42, -0.28]], [0.01 * s, 0.04 * b - 0.02, 0]),
  },
  {
    id: "escudo", nombre: "Guardia cruzada", desc: "La hoja cruza el pecho y cubre el cuerpo mientras el otro brazo impulsa.",
    paso: paso({ hz: 1.56, inclina: 15, perfil: 10, pecho: 9 }), sigue: [0.9, 1],
    der: (f) => { const v = 0.05 * cos(2 * f, -0.3), s = 0.05 * cos(f); return [[0.42, -0.74 + v, -0.52], [-0.8, 0.34 + v, -0.5 + s], [-0.86, 0.42 + v, -0.28 + s], -120]; }, izq: (f) => izquierdo(f, { h: -26, va: 26, codo: 78, ab: 20, dentro: 4 }),
    mano: (s, b) => mueve([[0.16, -0.2, -0.52], [-0.95, 0.3, -0.1], [-0.05, -0.25, 0.96], [0.42, -0.5, -0.28]], [0.02 * s, 0.024 * b - 0.012, 0.01 * s]),
  },
  {
    id: "alas", nombre: "Alas abiertas", desc: "Los dos brazos abiertos a los lados, planeando sobre cada paso.",
    paso: paso({ hz: 1.6, inclina: 26, pecho: 7, cae: 6, talon: 0.4, rodilla: 0.32 }), sigue: [0.45, 0.45],
    der: (f) => { const s = 0.09 * cos(f), v = 0.05 * cos(2 * f, -0.3); return [[0.88, -0.14 + v, 0.42 + s], 14, [0.88, -0.02 + v, 0.42 + s], 10]; }, izq: (f) => { const s = 0.09 * cos(f, 0.5), v = 0.05 * cos(2 * f, -0.3); return [[-0.88, -0.14 + v, 0.42 + s], 14]; },
    mano: (s, b) => mueve([[0.33, -0.17, -0.56], [0.86, 0.22, -0.42], [0.15, -0.95, -0.2], [0.12, -0.52, -0.38]], [0.014 * s, 0.03 * b - 0.015, 0.01 * s]),
  },
  {
    id: "acecho", nombre: "Acecho", desc: "Muy agachado, con la hoja baja al frente y la mano libre por delante.",
    paso: paso({ ...BAJA, inclina: 44, perfil: -14, pecho: 9, cabeceo: 2 }), sigue: [0.15, 0.15], mira: [0, 2, 0],
    der: (f) => { const s = 0.12 * -cos(f), v = 0.03 * cos(2 * f, -0.3); return [[0.6, -0.72, 0.36 - s], [-0.02, -0.28 + v, -0.96], [-0.1, -0.12 + v, -0.99], [-0.8, -0.6, 0]]; }, izq: (f) => { const s = 0.14 * -cos(f, 0.5); return [[-0.5, -0.66, -0.5 - s], [0.16, -0.2 + s, -0.95]]; },
    mano: (s, b) => mueve([[0.27, -0.24, -0.47], [-0.3, -0.1, -0.95], [-0.85, -0.5, 0.2], [0.42, -0.4, -0.12]], [0.03 * s, 0.014 * b - 0.007, 0.05 * s]),
  },
  {
    id: "zigzag", nombre: "Corte al paso", desc: "La hoja barre de un lado al otro, un corte con cada paso.",
    paso: paso({ hz: 1.42, inclina: 16, pecho: 24, cadera: 12, ade: 0.34, atr: 0.52 }), sigue: [0.6, 1],
    der: (f) => { const t = 0.5 - 0.5 * cos(f, 0.04), arco = 0.22 * sen(f, 0.04) * 1; const r = entre([[0.2, -0.62, -0.76], [-0.92, -0.05, -0.4], [-0.95, -0.02, -0.3], [0.1, -0.6, 0.8]], [[0.72, -0.56, 0.4], [0.5, 0.3, -0.8], [0.6, 0.35, -0.72], [-0.5, -0.75, -0.4]], t); return [r[0], suma(r[1], 0, arco, 0), suma(r[2], 0, arco * 1.2, 0), r[3]]; }, izq: (f) => izquierdo(f, { h: -26, va: 24, ab: 30, codo: 84, dentro: 0 }),
    mano: (s, b) => mueve(pasa([[-0.02, -0.24, -0.46], [-0.88, 0.34, -0.3], [-0.3, -0.94, -0.1], [0.2, -0.6, -0.1]], [[0.33, -0.17, -0.48], [0.62, 0.34, -0.7], [0.1, -0.95, -0.2], [0.46, -0.48, -0.16]], 0.5 + 0.5 * s), [0, 0.03 * Math.sin(b * Math.PI) - 0.01, 0]),
  },
];

// ---------- El ciclo, en números ----------
/** Números de un momento de la carrera: brazo derecho 0–11, izquierdo 12–17, cadera 18–23, pecho 24–26, cabeza 27–29 y tobillos 30–37 (x, y, z y ángulo). */
export const NR = 38, MUESTRAS = 64;
/** Curva cerrada y suave por los momentos `t` (0..1). */
function cerrada(t: number[], y: number[][]) {
  const n = t.length, T = (i: number) => t[((i % n) + n) % n] + Math.floor(i / n), Y = (i: number) => y[((i % n) + n) % n];
  const m = y.map((_, i) => y[0].map((_, j) => { const a = T(i) - T(i - 1), b = T(i + 1) - T(i), da = (Y(i)[j] - Y(i - 1)[j]) / a, db = (Y(i + 1)[j] - Y(i)[j]) / b; return (da * b + db * a) / (a + b); }));
  return (x: number) => {
    x -= Math.floor(x); let i = n - 1; while (i > 0 && x < t[i]) i--;
    const h = T(i + 1) - t[i], u = (x - t[i]) / h, u2 = u * u, u3 = u2 * u, a = Y(i), b = Y(i + 1), p = m[i], q = m[(i + 1) % n];
    return a.map((v, j) => (2 * u3 - 3 * u2 + 1) * v + (u3 - 2 * u2 + u) * h * p[j] + (3 * u2 - 2 * u3) * b[j] + (u3 - u2) * h * q[j]);
  };
}
/** Camino del tobillo respecto a la cadera: z, y y ángulo del pie. En el apoyo va pegado al suelo, a velocidad constante. */
function camino(p: Paso, alto: number, punta: number) {
  const t: number[] = [], y: number[][] = [], talon = 0.062;
  for (let i = 0; i <= 8; i++) {
    const s = i / 8, th = p.pisa * (1 - Math.min(1, s / 0.22)) - p.punta * Math.pow(Math.max(0, (s - 0.5) / 0.5), 1.7), a = th * G, z = -p.ade + (p.ade + p.atr) * s;
    t.push(s * p.apoyo);
    y.push(th <= 0 ? [z - punta + alto * Math.sin(a) + punta * Math.cos(a), alto * Math.cos(a) - punta * Math.sin(a), th] : [z + talon + alto * Math.sin(a) - talon * Math.cos(a), alto * Math.cos(a) + talon * Math.sin(a), th]);
  }
  const w = 1 - p.apoyo;
  for (const [k, z, h, th] of [[0.2, p.atr + 0.08, alto + p.talon * 0.62, -p.punta - 10], [0.42, 0.13, alto + p.talon, -50], [0.66, -p.ade * 0.62, alto + p.rodilla, -14], [0.86, -p.ade - p.frente, alto + p.rodilla * 0.36, p.pisa + 6]]) { t.push(p.apoyo + w * k); y.push([z, h, th]); }
  return cerrada(t, y);
}
/** Rota `v` con el giro del cuerpo `g` (yaw a la izquierda, inclinación al frente, ladeo a la derecha), hacia dentro (−1) o hacia fuera (1), en parte `k`. */
function delPecho(v: V3, [y, x, z]: number[], k: number): V3 { // deshace una parte `k` del giro
  let r = gira(v, [0, 1, 0], -y * k); r = gira(r, [1, 0, 0], x * k); return gira(r, [0, 0, 1], z * k);
}
const ciclos = new Map<Carrera, Float32Array>();
/** Todo el ciclo muestreado, con los brazos ya en el espacio del pecho. `alto`: tobillo sobre el suelo; `punta`: del tobillo a la punta del pie. */
export function cicloDe(c: Carrera, alto: number, punta: number) {
  let o = ciclos.get(c);
  if (o) return o;
  const p = c.paso, pie = camino(p, alto, punta), d = p.apoyo; o = new Float32Array(MUESTRAS * NR);
  for (let i = 0; i < MUESTRAS; i++) {
    const f = i / MUESTRAS, bote = Math.cos(4 * Math.PI * (f - d / 2)), rp = p.cae * cos(f, -d / 2);
    const inc = p.inclina + p.cabeceo * Math.cos(4 * Math.PI * (f - d / 2 - 0.04)), yp = p.cadera * cos(f, 0.03) + p.perfil * 0.45, yc = -p.pecho * cos(f) + p.perfil;
    const pecho = [yc * G, inc * G, (rp * 0.6 + p.ladea) * G], m = c.mira ?? [0, 0, 0], [a, b] = c.sigue, v: number[] = [];
    const brazo = ([u, an, ...r]: (V3 | number)[], k: number, lado: number) => {
      const al = (x: V3) => delPecho(uno(x), pecho, 1 - k), U = al(u as V3), d = pliegue(U, lado);
      const F = typeof an === "number" ? uno([U[0] * Math.cos(an * G) + d[0] * Math.sin(an * G), U[1] * Math.cos(an * G) + d[1] * Math.sin(an * G), U[2] * Math.cos(an * G) + d[2] * Math.sin(an * G)]) : al(an);
      v.push(...U, ...F);
      if (r.length) { const h = al(r[0] as V3), q = r[1]; v.push(...h, ...(typeof q === "number" ? gira(uno(cruz(d, F)), F, q * G) : al(q))); }
    };
    brazo(c.der(f), a, 1); brazo(c.izq(f), b, -1);
    v.push(p.meneo * cos(f, -d / 2), p.alto - p.bota * bote, 0, yp * G, inc * 0.45 * G, (-rp + p.ladea * 0.4) * G, ...pecho, (yc * 0.2 + m[0]) * G, (inc * 0.16 - m[1]) * G, (p.ladea * 0.3 + m[2]) * G);
    for (const [k, l] of [[1, 0], [-1, 0.5]]) { const [z, y, th] = pie(f + l); v.push(k * p.via + p.meneo * 0.5 * cos(f, -d / 2), y, z, th * G); }
    o.set(v, i * NR);
  }
  ciclos.set(c, o);
  return o;
}
/** Metros por segundo a los que el pie de apoyo no patina, a ritmo normal. */
export const velocidad = (p: Paso) => ((p.ade + p.atr) / p.apoyo) * p.hz;
