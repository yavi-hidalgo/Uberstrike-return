// Cómo se corre con la hoja: a fondo, los dos brazos empujan y la hoja sube y baja con cada zancada. Aquí están la
// zancada, el tronco y los brazos de un ciclo completo (dos pasos), y la mano en primera persona.
//
// La fase va de 0 a 1: en 0 pisa el pie derecho y en 0,5 el izquierdo. Direcciones en el espacio del pecho:
// X derecha, Y arriba, -Z al frente. Ángulos en grados y medidas en metros.

type V3 = [number, number, number];
/** La zancada. */
const PASO = {
  /** Ciclos por segundo y parte del ciclo que cada pie está en el suelo. */ hz: 1.72, apoyo: 0.3,
  /** Dónde pisa por delante de la cadera, dónde despega por detrás y con qué ángulo del pie (+ punta arriba). */ ade: 0.32, atr: 0.5, pisa: -6, punta: 56,
  /** En el aire: cuánto sube el talón atrás, cuánto el pie al pasar la rodilla y cuánto se adelanta antes de pisar. */ talon: 0.45, rodilla: 0.36, frente: 0.08,
  /** Cadera: altura, cuánto bota y se mece, y cuánto gira y cae a los lados. */ alto: 0.8, bota: 0.032, meneo: 0.012, cadera: 10, cae: 4,
  /** Pecho: giro contra la cadera, inclinación y cabeceo. */ pecho: 16, inclina: 20, cabeceo: 2,
  /** Pies: separación al centro. */ via: 0.09,
};
/** Mano en primera persona: centro del puño, punta de la hoja, palma y codo. */
type Mano = [V3, V3, V3, V3];

const G = Math.PI / 180, sen = (f: number, a = 0) => Math.sin(2 * Math.PI * (f + a)), cos = (f: number, a = 0) => Math.cos(2 * Math.PI * (f + a));
const uno = (v: V3): V3 => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const cruz = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], pun = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const gira = (v: V3, e: V3, an: number): V3 => { const c = Math.cos(an), s = Math.sin(an), x = cruz(e, v), d = pun(e, v) * (1 - c); return [v[0] * c + x[0] * s + e[0] * d, v[1] * c + x[1] * s + e[1] * d, v[2] * c + x[2] * s + e[2] * d]; };
const giraX = (v: V3, an: number) => gira(v, [1, 0, 0], an);
/** Entre dos direcciones, por el camino corto. */
const entre = (a: V3, b: V3, t: number): V3 => { const x = uno(a), y = uno(b), an = Math.acos(Math.min(1, Math.max(-1, pun(x, y)))); if (an < 1e-3) return x; const s = Math.sin(an), p = Math.sin((1 - t) * an) / s, q = Math.sin(t * an) / s; return [x[0] * p + y[0] * q, x[1] * p + y[1] * q, x[2] * p + y[2] * q]; };
/** Hacia dónde dobla el codo con el brazo hacia `u` (`m`: 1 derecho, −1 izquierdo): al frente si cuelga, hacia arriba si va adelante y hacia abajo si va atrás. */
export const pliegue = (u: V3, m: number): V3 => { const e = cruz([0, -1, 0], u), l = Math.hypot(...e), n: V3 = [-0.35 * m, 0, -0.94], q = l < 1e-4 ? n : gira(n, uno(e), Math.atan2(l, -u[1])), d = pun(q, u); return uno([q[0] - u[0] * d, q[1] - u[1] * d, q[2] - u[2] * d]); };

/** Brazo que bombea desde el hombro: a dónde apunta en promedio (+ adelante), cuánto se mece, apertura, codo y cuánto se dobla más al frente, y cuánto entra hacia el centro. */
interface Bombeo { h: number; va: number; ab: number; codo: number; vc: number; dentro: number }
const bombea = (f: number, m: 1 | -1, { h, va, ab, codo, vc, dentro }: Bombeo): { u: V3; f: V3; eje: V3 } => {
  const sw = -cos(m > 0 ? f : f + 0.5, 0.02), hf = (h + va * sw) * G, u = giraX([Math.sin(ab * G), -Math.cos(ab * G), 0], hf);
  let e = giraX([Math.cos(dentro * G), 0, -Math.sin(dentro * G)], hf); const d = pun(e, u); e = uno([e[0] - u[0] * d, e[1] - u[1] * d, e[2] - u[2] * d]);
  const a = gira(u, e, (codo + vc * sw) * G);
  return m > 0 ? { u, f: a, eje: e } : { u: [-u[0], u[1], u[2]], f: [-a[0], a[1], a[2]], eje: e };
};

// ---------- La mano en primera persona ----------
/** La hoja atrás y abajo, y al frente y arriba. */
const mATRAS: Mano = [[0.34, -0.36, -0.36], [0.02, 0.32, -0.95], [-0.98, 0.05, 0], [0.4, -0.62, -0.06]], mFRENTE: Mano = [[0.2, -0.13, -0.52], [-0.06, 0.86, -0.5], [-0.98, 0.02, 0.12], [0.3, -0.42, -0.36]];
/** La mano con el vaivén `s` (−1..1) de los pasos y lo que bota el cuerpo `b` (0..2). */
export function manoCorre(s: number, b: number): Mano {
  const t = 0.5 + 0.5 * s, y = 0.012 * b, sitio = (i: 0 | 3): V3 => { const p = mATRAS[i], q = mFRENTE[i]; return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t + y, p[2] + (q[2] - p[2]) * t]; };
  return [sitio(0), entre(mATRAS[1], mFRENTE[1], t), entre(mATRAS[2], mFRENTE[2], t), sitio(3)];
}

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
function camino(p: typeof PASO, alto: number, punta: number) {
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
/** Todo el ciclo muestreado. `alto`: tobillo sobre el suelo; `punta`: del tobillo a la punta del pie. */
export function cicloCorre(alto: number, punta: number) {
  const p = PASO, pie = camino(p, alto, punta), d = p.apoyo, o = new Float32Array(MUESTRAS * NR);
  for (let i = 0; i < MUESTRAS; i++) {
    const f = i / MUESTRAS, bote = Math.cos(4 * Math.PI * (f - d / 2)), rp = p.cae * cos(f, -d / 2), mece = p.meneo * cos(f, -d / 2);
    const inc = p.inclina + p.cabeceo * Math.cos(4 * Math.PI * (f - d / 2 - 0.04)), yc = -p.pecho * cos(f);
    const D = bombea(f, 1, { h: -2, va: 40, ab: 20, codo: 82, vc: 18, dentro: -6 }), I = bombea(f, -1, { h: -4, va: 42, ab: 24, codo: 106, vc: 8, dentro: 12 });
    // la hoja sigue al antebrazo, con la palma hacia dentro
    const v = [...D.u, ...D.f, ...D.f, -D.eje[0], -D.eje[1], -D.eje[2], ...I.u, ...I.f];
    v.push(mece, p.alto - p.bota * bote, 0, p.cadera * cos(f, 0.03) * G, inc * 0.45 * G, -rp * G, yc * G, inc * G, rp * 0.6 * G, yc * 0.2 * G, inc * 0.16 * G, 0);
    for (const [k, l] of [[1, 0], [-1, 0.5]]) { const [z, y, th] = pie(f + l); v.push(k * p.via + mece * 0.5, y, z, th * G); }
    o.set(v, i * NR);
  }
  return o;
}
/** Lo que dura un ciclo y los metros por segundo a los que el pie de apoyo no patina. */
export const DURA = 1 / PASO.hz, VELOCIDAD = ((PASO.ade + PASO.atr) / PASO.apoyo) * PASO.hz;
