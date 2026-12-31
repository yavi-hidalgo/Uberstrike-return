// Una mano que se cierra sobre un arma: mide la mano con su propia malla, apoya la palma en el borde del
// guardamanos y dobla cada dedo, falange por falange, hasta que toca el arma. Así agarra cualquier modelo
// sin atravesarlo ni quedarse en el aire. Se resuelve una vez por arma, al cargarla.
import * as THREE from "three";
import { deMano } from "./agarre";

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), Q = () => new THREE.Quaternion();
const RAD = Math.PI / 180;
const limita = THREE.MathUtils.clamp;
const DEDO = ["Thumb", "Index", "Middle", "Ring", "Pinky"];

/** Lo que dobla una muñeca sin forzarla (grados): hacia el dorso, la palma, el pulgar y el meñique. */
export const MUNECA = { dorso: 38, palma: 25, pulgar: 14, menique: 30 };
/** Limita un ángulo de la muñeca con suavidad (radianes; límites en grados a cada lado). */
export function comodo(x: number, mas: number, menos: number) {
  const L = ((x > 0 ? mas : menos) * Math.PI) / 180, k = Math.abs(x) / L, y = k < 0.6 ? k : 0.6 + 0.4 * (1 - Math.exp(-(k - 0.6) / 0.4));
  return Math.sign(x) * y * L;
}

export interface Medida {
  /** Ejes de la mano en reposo: hacia los nudillos, hacia el pulgar y hacia la palma. */
  nud: THREE.Vector3; pul: THREE.Vector3; palma: THREE.Vector3;
  /** Hacia qué lado gira el pulgar sobre sí mismo para oponerse a los dedos (1 o -1). */
  opone: number;
  /** Centro de la palma, sobre la piel. */
  centro: THREE.Vector3;
  /** Por dedo y falange: dónde empieza (respecto a la anterior), eje de giro y grosor; `punta`, su última falange; `base`, giro previo (el pulgar se recuesta hacia los nudillos). */
  dedos: { base: THREE.Quaternion; p: THREE.Vector3[]; eje: THREE.Vector3; r: number[]; punta: THREE.Vector3 }[];
}

/** Mide la mano: `pos` son los huesos en reposo; la malla da el grosor de los dedos y de la palma. */
export function mide(geo: THREE.BufferGeometry, caja: THREE.Matrix4, orden: string[], pos: Map<string, THREE.Vector3>): Medida {
  const M = pos.get("Mano")!, de = (n: string) => pos.get(n)!.clone().sub(M);
  const nudillos = ["Index1", "Middle1", "Ring1", "Pinky1"].map(de), medio = nudillos.reduce((a, b) => a.add(b), V()).divideScalar(4);
  const nud = medio.clone().normalize(), pul = de("Index1").sub(de("Pinky1"));
  pul.addScaledVector(nud, -pul.dot(nud)).normalize();
  // la palma queda del lado hacia el que se doblan los dedos en reposo
  const palma = V().crossVectors(pul, nud).normalize(), curva = V();
  for (const d of DEDO.slice(1)) { const a = de(d + 2).sub(de(d + 1)).normalize(), b = de(d + 3).sub(de(d + 2)).normalize(); curva.add(b.sub(a)); }
  if (curva.dot(palma) < 0) palma.negate();
  const dedos = DEDO.map((d) => {
    const p = [de(d + 1), de(d + 2).sub(de(d + 1)), de(d + 3).sub(de(d + 2))], eje = V().crossVectors(p[1].clone().normalize(), palma).normalize();
    return { p, eje, r: [0, 0, 0], n: [0, 0, 0], punta: V(), largo: 0 };
  });
  const centro = medio.clone().multiplyScalar(0.62), at = geo.getAttribute("position"), si = geo.getAttribute("skinIndex"), sw = geo.getAttribute("skinWeight"), v = V(), alto: number[] = [];
  for (let i = 0; i < at.count; i++) {
    let k = 0; for (let j = 1; j < 4; j++) if (sw.getComponent(i, j) > sw.getComponent(i, k)) k = j;
    const n = orden[si.getComponent(i, k)];
    v.fromBufferAttribute(at, i).applyMatrix4(caja).sub(M);
    if (n === "Mano") {
      const x = v.clone().sub(centro), h = x.dot(palma); x.addScaledVector(palma, -h);
      if (x.length() < 0.016 && h > 0) alto.push(h);
      continue;
    }
    const di = DEDO.findIndex((d) => n.startsWith(d)); if (di < 0) continue;
    const f = +n.slice(-1) - 1, D = dedos[di], b = de(n), dir = f < 2 ? D.p[f + 1].clone().normalize() : D.p[2].clone().normalize();
    v.sub(b); const l = v.dot(dir);
    if (f === 2) D.largo = Math.max(D.largo, l);
    D.r[f] += v.addScaledVector(dir, -l).length(); D.n[f]++;
  }
  alto.sort((a, b) => a - b);
  centro.addScaledVector(palma, alto.length ? alto[Math.floor(alto.length * 0.8)] : 0.02);
  // en reposo los dedos van abiertos en abanico; agarrando, juntos y casi paralelos
  const abanico = dedos.map((D) => { const d = D.p[1].clone().addScaledVector(palma, -D.p[1].dot(palma)); return Math.atan2(d.dot(pul), d.dot(nud)); }), centroA = abanico[2] * 0.6 + abanico[3] * 0.4;
  const lado = V().crossVectors(palma, nud).dot(pul) > 0 ? -1 : 1, largo = dedos[0].p[1].clone().normalize();
  return {
    nud, pul, palma, centro, opone: V().crossVectors(largo, palma).dot(pul) < 0 ? 1 : -1,
    dedos: dedos.map((D, i) => ({
      base: i ? Q().setFromAxisAngle(palma, lado * (abanico[i] - centroA) * 0.75) : Q(),
      p: D.p, eje: D.eje, r: D.r.map((s, f) => (D.n[f] ? s / D.n[f] : 0.009)), punta: D.p[2].clone().normalize().multiplyScalar(Math.max(0.012, D.largo - 0.006)),
    })),
  };
}

/** Giro que lleva los ejes de la mano a los nudillos y la palma pedidos. */
export function orienta(m: Medida, nudillos: THREE.Vector3, palma: THREE.Vector3): THREE.Quaternion {
  const base = (n: THREE.Vector3, p: THREE.Vector3) => { const z = V().crossVectors(n, p).normalize(); return new THREE.Matrix4().makeBasis(n, V().crossVectors(z, n), z); };
  const a = base(m.nud, m.palma), b = base(nudillos.clone().normalize(), palma);
  return Q().setFromRotationMatrix(b.multiply(a.transpose()));
}

/** Distancia a la superficie del arma en una caja alrededor de la mano. */
class Campo {
  private n: number[]; private d: Float32Array;
  constructor(o: THREE.Object3D, private min: THREE.Vector3, max: THREE.Vector3, private paso = 0.005) {
    this.n = max.clone().sub(min).divideScalar(paso).toArray().map((x) => Math.ceil(x) + 1);
    const [nx, ny, nz] = this.n, d = (this.d = new Float32Array(nx * ny * nz).fill(1e3));
    const a = V(), b = V(), c = V(), p = V(), lado = V(), caja = new THREE.Box3(min, max), tri = new THREE.Box3();
    o.updateMatrixWorld(true);
    o.traverse((x) => {
      const m = deMano(x), at = m ? m.geometry.getAttribute("position") : null, ix = m ? m.geometry.index : null;
      if (!m || !at) return;
      for (let t = 0, T = (ix ? ix.count : at.count) - 2; t < T; t += 3) {
        [a, b, c].forEach((q, k) => q.fromBufferAttribute(at, ix ? ix.getX(t + k) : t + k).applyMatrix4(m.matrixWorld));
        if (!tri.setFromPoints([a, b, c]).intersectsBox(caja)) continue;
        const N = Math.min(160, Math.max(1, Math.ceil(tri.getSize(lado).length() / (paso * 0.7))));
        for (let i = 0; i <= N; i++) for (let j = 0; j <= N - i; j++) {
          p.copy(a).multiplyScalar(1 - (i + j) / N).addScaledVector(b, i / N).addScaledVector(c, j / N).sub(min).divideScalar(paso);
          const X = Math.round(p.x), Y = Math.round(p.y), Z = Math.round(p.z);
          if (X < 0 || Y < 0 || Z < 0 || X >= nx || Y >= ny || Z >= nz) continue;
          const k = X + nx * (Y + ny * Z), e = Math.hypot(p.x - X, p.y - Y, p.z - Z) * paso; if (e < d[k]) d[k] = e;
        }
      }
    });
    // se propaga a los vecinos, ida y vuelta (el borde de la caja queda sin propagar: ahí no llega la mano)
    const salto: number[] = [], suma: number[] = [];
    for (let z = -1; z <= 0; z++) for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) if (z < 0 || y < 0 || (y === 0 && x < 0)) { salto.push(x + nx * (y + ny * z)); suma.push(Math.hypot(x, y, z) * paso); }
    const V13 = salto.length;
    for (let s = 1; s >= -1; s -= 2) for (let c = 1; c < nz - 1; c++) for (let b = 1; b < ny - 1; b++) {
      let k = (s > 0 ? 1 : nx - 2) + nx * ((s > 0 ? b : ny - 1 - b) + ny * (s > 0 ? c : nz - 1 - c));
      for (let a = 1; a < nx - 1; a++, k += s) {
        let m = d[k];
        for (let v = 0; v < V13; v++) { const e = d[k + s * salto[v]] + suma[v]; if (e < m) m = e; }
        d[k] = m;
      }
    }
  }
  /** Vuelve negativa la distancia dentro del arma: todo lo que no se alcanza desde `fuera` (un punto al aire libre). */
  rellena(fuera: THREE.Vector3) {
    const [nx, ny, nz] = this.n, d = this.d, N = d.length, visto = new Uint8Array(N), cola = new Int32Array(N), muro = this.paso * 0.75;
    const c = [fuera.x - this.min.x, fuera.y - this.min.y, fuera.z - this.min.z].map((v, i) => Math.min(this.n[i] - 2, Math.max(1, Math.round(v / this.paso))));
    let n = 0, i = 0; const k0 = c[0] + nx * (c[1] + ny * c[2]);
    if (d[k0] <= muro) return;
    visto[k0] = 1; cola[n++] = k0;
    const pasos = [1, -1, nx, -nx, nx * ny, -nx * ny];
    while (i < n) {
      const k = cola[i++], x = k % nx, y = Math.floor(k / nx) % ny, z = Math.floor(k / (nx * ny));
      if (x < 1 || y < 1 || z < 1 || x > nx - 2 || y > ny - 2 || z > nz - 2) continue;
      for (const s of pasos) if (!visto[k + s] && d[k + s] > muro) { visto[k + s] = 1; cola[n++] = k + s; }
    }
    for (let k = nx * ny; k < N - nx * ny; k++) if (!visto[k] && !(d[k] <= muro && pasos.some((s) => visto[k + s]))) d[k] = -d[k];
  }
  en(p: THREE.Vector3) { return this.a(p.x, p.y, p.z); }
  a(px: number, py: number, pz: number) {
    const n = this.n, nx = n[0], ny = n[1], nz = n[2], x = (px - this.min.x) / this.paso, y = (py - this.min.y) / this.paso, z = (pz - this.min.z) / this.paso;
    const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z);
    if (X < 0 || Y < 0 || Z < 0 || X + 1 >= nx || Y + 1 >= ny || Z + 1 >= nz) return 1;
    const d = this.d, k = X + nx * (Y + ny * Z), u = x - X, v = y - Y, w = z - Z, ny2 = nx * ny;
    const a = d[k] + (d[k + 1] - d[k]) * u, b = d[k + nx] + (d[k + nx + 1] - d[k + nx]) * u;
    const c = d[k + ny2] + (d[k + ny2 + 1] - d[k + ny2]) * u, e = d[k + ny2 + nx] + (d[k + ny2 + nx + 1] - d[k + ny2 + nx]) * u;
    const f = a + (b - a) * v, g = c + (e - c) * v;
    return f + (g - f) * w;
  }
}

/** Cómo se quiere cerrar una mano. */
export interface Cierre {
  /** Lleva antes la palma hasta el arma viniendo desde este lado (cambia `p`), empezando a `desde` metros y sin pasar de `hasta`. */
  aparta?: THREE.Vector3; desde?: number; hasta?: number;
  /** Hacia dónde (y cuánto, a cada lado) puede correrse la mano sobre el arma buscando cómo abrazarla mejor. */
  corre?: [THREE.Vector3, THREE.Vector3 | null];
  /** Cuánto puede girar la mano sobre su eje (grados) para que del índice al meñique quede pegada al arma (cambia `q`). */
  rueda?: number;
  /** Hacia dónde apunta la punta del pulgar (hacia los nudillos si no se dice). */
  pulgar?: THREE.Vector3;
  /** La base del pulgar también se apoya (empuñaduras y mangos). */
  palma?: boolean;
  /** Altura del arma que el pulgar no rebasa, para no tapar la mira. */
  tope?: number;
  /** Finura con que se mide el arma (m): más grueso, más rápido. */
  paso?: number;
  /** Empuñadura: el índice busca el hueco del gatillo junto a ella (o va tendido a lo largo del arma si no lo hay). */
  gatillo?: THREE.Vector3;
  /** Centro del hueco del gatillo, si ya se sabe. */
  hueco?: THREE.Vector3 | null;
}

/** Hacia dónde apuntan los pulgares en las armas largas (derecho e izquierdo): al frente, el derecho bajando por la empuñadura. */
export const PULGAR = [V(0.1, -0.3, -1), V(0.12, 0.3, -1)];
/** Postura de una mano relajada que rodea algo (grados por articulación): de ahí parte la búsqueda. */
const SUELTA = [38, 48, 26], TENDIDO = [18, 26, 12], TRAMOS = 4;

/**
 * Dedos cerrados sobre el arma: giros de las 15 falanges (pulgar a meñique) con la mano en `p`, `q`. Cada dedo busca la
 * postura que abraza el arma con todas sus falanges sin atravesarla, doblando como una mano de verdad (la punta
 * acompaña a la falange del medio) y parecido a su vecino.
 */
export function cierra(o: THREE.Object3D, m: Medida, p: THREE.Vector3, q: THREE.Quaternion, escala: number, c: Cierre = {}): THREE.Quaternion[] {
  const r = 0.14 * escala, x = V();
  x.copy(m.nud).multiplyScalar(0.09 * escala).applyQuaternion(q).add(p);
  // (la caja llega hasta el gatillo, que puede quedar lejos de la mano)
  const campo = new Campo(o, V(x.x - r, x.y - r, Math.min(x.z - r, c.gatillo ? c.gatillo.z - 0.26 : Infinity)), V(x.x + r, x.y + r, x.z + r), c.paso);
  // el dorso de la mano está al aire: desde ahí se sabe qué queda dentro del arma
  campo.rellena(x.copy(m.centro).addScaledVector(m.palma, -0.075).addScaledVector(m.nud, -0.01).multiplyScalar(escala).applyQuaternion(q).add(p));
  /** La palma se acerca desde fuera hasta que el arma toca su línea central; si no la encuentra, se queda donde estaba. */
  const apoya = () => {
    if (!c.aparta) return;
    const T = m.dedos[0], toca = () => [-0.02, 0, 0.02].some((k) => campo.en(x.copy(m.centro).addScaledVector(m.nud, k).multiplyScalar(escala).applyQuaternion(q).add(p)) < 0.003)
      || (!!c.palma && campo.en(x.copy(T.p[0]).addScaledVector(T.p[1], 0.5).multiplyScalar(escala).applyQuaternion(q).add(p)) < T.r[0] * escala * 0.6);
    const desde = c.desde ?? 0.05, n = Math.round((desde + (c.hasta ?? 0.03)) / 0.002), p0 = p.clone();
    p.addScaledVector(c.aparta, desde);
    let k = 0; while (k < n && !toca()) { p.addScaledVector(c.aparta, -0.002); k++; }
    if (k === n) p.copy(p0);
  };

  // --- un dedo: sus tres tramos como sumas de senos y cosenos alrededor del eje ---
  const K = new Float64Array(27), P = new Float64Array(12), g = Q(), e = V(), v = V(), w = V();
  /** Prepara el dedo `i` con el giro previo `base`. */
  const prepara = (i: number, base: THREE.Quaternion) => {
    const D = m.dedos[i];
    v.copy(D.p[0]).multiplyScalar(escala).applyQuaternion(q).add(p); P[0] = v.x; P[1] = v.y; P[2] = v.z;
    g.copy(q).multiply(base); e.copy(D.eje).applyQuaternion(g);
    for (let f = 0; f < 3; f++) {
      v.copy(f < 2 ? D.p[f + 1] : D.punta).multiplyScalar(escala).applyQuaternion(g);
      const l = v.dot(e); w.crossVectors(e, v);
      for (let k = 0; k < 3; k++) { const ek = e.getComponent(k) * l; K[f * 9 + k] = ek; K[f * 9 + 3 + k] = v.getComponent(k) - ek; K[f * 9 + 6 + k] = w.getComponent(k); }
    }
  };
  const lleva = (ang: number[]) => {
    let t = 0;
    for (let f = 0; f < 3; f++) {
      t += ang[f] * RAD; suma[f] = t; const C = Math.cos(t), S = Math.sin(t);
      for (let k = 0; k < 3; k++) P[f * 3 + 3 + k] = P[f * 3 + k] + K[f * 9 + k] + C * K[f * 9 + 3 + k] + S * K[f * 9 + 6 + k];
    }
  };
  const suma = [0, 0, 0];
  /** De -1 a 1: si el arma queda del lado de la yema (-1) o del dorso (1) en la falange `f`. */
  const yema = (f: number) => {
    const C = Math.cos(suma[f]), S = Math.sin(suma[f]), a = f * 3, b = f * 9;
    let x = C * K[b + 6] - S * K[b + 3], y = C * K[b + 7] - S * K[b + 4], z = C * K[b + 8] - S * K[b + 5];
    const l = 0.012 / Math.hypot(x, y, z), X = (P[a] + P[a + 3]) / 2, Y = (P[a + 1] + P[a + 4]) / 2, Z = (P[a + 2] + P[a + 5]) / 2; x *= l; y *= l; z *= l;
    return Math.max(-1, Math.min(1, (campo.a(X + x, Y + y, Z + z) - campo.a(X - x, Y - y, Z - z)) / 0.016));
  };
  /** Tramos de los dedos ya cerrados: el pulgar no los atraviesa. */
  const puestos: number[][] = [];
  /** Lo que cuesta la postura en que quedó `P`: atravesar el arma, dejar las falanges en el aire o chocar con otro dedo. */
  const cuesta = (i: number, peso: number[]) => {
    const D = m.dedos[i]; let t = 0;
    for (let f = 0; f < 3; f++) {
      const rf = D.r[f] * escala * 0.9; let cerca = 0, n = 0, hondo = 0;
      for (let k = f ? 1 : 2; k <= TRAMOS; k++) {
        const u = k / TRAMOS, a = f * 3, X = P[a] + (P[a + 3] - P[a]) * u, Y = P[a + 1] + (P[a + 4] - P[a + 1]) * u, Z = P[a + 2] + (P[a + 5] - P[a + 2]) * u;
        const h = campo.a(X, Y, Z) - rf;
        cerca += Math.max(0, h); n++;
        if (h < -0.0015) hondo += (-h - 0.0015) / 0.002;
        if (i === 0 && f) for (const s of puestos) { const y = junto(X, Y, Z, s) - rf * 0.92 - s[6]; if (y < 0) hondo += -y / 0.003; }
      }
      cerca /= n;
      t += hondo * hondo * 0.5 + hondo * 2 + (cerca > 0.024 ? 4 + (cerca - 0.024) / 0.12 : cerca / 0.006) * peso[f];
      if (f) t += yema(f) * peso[f] * 0.5;
    }
    return t;
  };
  /** Baja por el camino más corto desde varias posturas de partida. */
  const busca = (partidas: number[][], min: number[], max: number[], valor: (a: number[]) => number, fin = 2) => {
    let mejor = partidas[0], vm = Infinity;
    for (const ini of partidas) {
      const a = ini.map((z, k) => Math.min(max[k], Math.max(min[k], z))); let va = valor(a);
      for (let paso = 16; paso >= fin; paso /= 2) for (let sigue = true, n = 0; sigue && n < 12; n++) {
        sigue = false;
        for (let k = 0; k < a.length; k++) for (const s of [paso, -paso]) {
          const antes = a[k], z = Math.min(max[k], Math.max(min[k], antes + s));
          if (z === antes) continue;
          a[k] = z; const vn = valor(a);
          if (vn < va - 1e-4) { va = vn; sigue = true; } else a[k] = antes;
        }
      }
      if (va < vm) { vm = va; mejor = a.slice(); }
    }
    return { a: mejor, v: vm };
  };
  const cuadra = (z: number) => z * z, out: THREE.Quaternion[] = new Array(15);
  const guarda = (i: number, base: THREE.Quaternion, a: number[]) => {
    const D = m.dedos[i];
    for (let f = 0; f < 3; f++) { const t = Q().setFromAxisAngle(D.eje, a[f] * RAD); out[i * 3 + f] = f ? t : base.clone().multiply(t); }
  };

  // hueco del gatillo: aire en el plano central, delante de la empuñadura, con arma arriba, abajo, delante y detrás
  let hueco = c.hueco ?? null;
  if (c.gatillo && !hueco) {
    const G = c.gatillo, tapa = (y: number, z: number, dy: number, dz: number, n: number) => { for (let k = 1; k <= n; k++) if (campo.a(0, y + dy * k, z + dz * k) < 0.003) return true; return false; };
    let top = 0.005;
    for (let z = G.z - 0.15; z < G.z - 0.005; z += 0.004) for (let y = G.y - 0.02; y < G.y + 0.08; y += 0.004) {
      const h = Math.min(campo.a(0, y, z), 0.012) - Math.abs(z - G.z + 0.05) * 0.03;
      if (h > top && tapa(y, z, -0.004, 0, 11) && tapa(y, z, 0.004, 0, 12) && tapa(y, z, 0, -0.004, 14) && tapa(y, z, 0, 0.004, 14)) { top = h; hueco = V(0, y, z); }
    }
  }
  // la mano se acomoda a él: los nudillos del índice quedan a su altura y un poco detrás
  if (c.hueco && hueco) {
    const u = V().copy(m.pul).applyQuaternion(q), n = V().copy(m.nud).applyQuaternion(q), d = V().copy(m.dedos[1].p[0]).multiplyScalar(escala).applyQuaternion(q).add(p).sub(hueco).negate();
    const alto = d.dot(u), largo = d.dot(n);
    p.addScaledVector(u, limita(alto - limita(alto, -0.012, 0.008), -0.035, 0.035)).addScaledVector(n, limita(largo - 0.042, -0.05, 0));
  }
  // --- del dedo medio hacia los lados, cada uno mirando al anterior ---
  const listo: number[][] = [], bases = m.dedos.map((D) => D.base), alPulgar = V().crossVectors(m.palma, m.nud).dot(m.pul) > 0 ? RAD : -RAD;
  const dedo = (i: number, vecino: number, fino: boolean) => {
    if (!fino || i !== 1 || !c.gatillo || !hueco) return dobla(i, vecino, fino);
    // el índice también se ladea un poco, como el de verdad, para entrar en el hueco del gatillo
    let mejor = Infinity, a = listo[1], b = bases[1];
    for (const g of [0, 7, 14, 21, -7]) {
      bases[1] = Q().setFromAxisAngle(m.palma, g * alPulgar).multiply(m.dedos[1].base);
      const v = dobla(1, vecino, true) + cuadra(g / 12) * 0.4;
      if (v < mejor - 0.05) { mejor = v; a = listo[1]; b = bases[1]; }
    }
    listo[1] = a; bases[1] = b;
    return mejor;
  };
  const dobla = (i: number, vecino: number, fino: boolean) => {
    const extendido = i === 1 && !!c.gatillo, gat = extendido ? hueco : null, ref = extendido ? TENDIDO : SUELTA, cerca = extendido ? null : listo[vecino];
    prepara(i, bases[i]);
    const peso = extendido ? [0.2, 0.3, 0.5] : [0.5, 1, 1.4], de = [ref, [65, 85, 50], ...(fino ? [[10, 20, 10], ...(cerca ? [cerca] : [])] : [])];
    const { a, v } = busca(de, [-12, 0, 0], [85, 105, 65], (z) => {
      lleva(z);
      let t = cuesta(i, peso) + cuadra((z[2] - z[1] * 0.58) / 22) * 0.6 + (cuadra((z[0] - ref[0]) / 60) + cuadra((z[1] - ref[1]) / 60)) * (extendido ? 1.5 : 0.3);
      if (cerca) t += cuadra((z[0] - cerca[0]) / 16) + cuadra((z[1] - cerca[1]) / 22);
      if (extendido) t += Math.max(0, 0.003 - Math.min(P[6], P[9])) / 0.004; // no cruza al otro lado del arma
      if (gat) t += Math.min(9, Math.hypot(P[9] - gat.x, P[10] - gat.y, P[11] - gat.z) / 0.01);
      return t;
    }, fino ? 2 : 8);
    listo[i] = a;
    return v;
  };
  // --- el pulgar: se abre hacia los nudillos, sale de la palma y gira sobre sí mismo para oponerse a los dedos ---
  const T = m.dedos[0], eje = V().crossVectors(T.p[1], m.nud).normalize(), largo = T.p[1].clone().normalize(), base = Q(), otro = Q(), dob = [0, 0, 0], mira = (c.pulgar ?? m.nud.clone().applyQuaternion(q)).clone().normalize();
  const gira = (z: number[]) => { base.setFromAxisAngle(eje, z[0] * RAD).multiply(otro.setFromAxisAngle(T.eje, z[1] * RAD)).multiply(otro.setFromAxisAngle(largo, z[2] * RAD * m.opone)); dob[1] = z[3]; dob[2] = z[4]; };
  const pulgar = (fino: boolean) => busca(fino ? [[10, 0, 0, 12, 12], [30, 35, 40, 25, 25], [0, 60, 70, 30, 30], [45, 65, 90, 20, 20], [40, -20, 0, 10, 10], [40, 20, 80, 40, 40], [55, 30, 20, 5, 30], [20, -35, 0, 20, 30]] : [[10, 0, 0, 12, 12], [30, 45, 60, 25, 25]], [-15, -45, 0, 0, 0], [60, 80, 95, 55, 65], (z) => {
    gira(z); prepara(0, base); lleva(dob);
    let t = cuesta(0, [0, 1, 1.4]) + cuadra((z[4] - z[3]) / 30) * 0.4 + cuadra((z[0] - 14) / 45) * 0.5 + cuadra((z[2] - Math.max(0, z[1])) / 35) * 0.5 + cuadra(z[1] / 70) * 0.3;
    for (const f of [3, 6]) t += (1 - v.set(P[f + 3] - P[f], P[f + 4] - P[f + 1], P[f + 5] - P[f + 2]).normalize().dot(mira)) * f * 0.5;
    if (c.tope !== undefined) for (const k of [7, 10]) t += Math.max(0, P[k] + T.r[2] * escala * 0.8 - c.tope) / 0.004;
    return t;
  }, fino ? 2 : 8);
  // dónde cae el arma en la mano: se prueba un poco más hacia los nudillos o la muñeca, y luego hacia el meñique o el
  // pulgar; queda el sitio que mejor abraza
  if (c.corre) {
    const [U, W] = c.corre, p0 = p.clone(), q0 = q.clone(), pm = p.clone(), qm = q.clone(), palma = V(), giro = Q(); let mejor = Infinity, su = 0, sw = 0, sr = 0, lejos = 0;
    const prueba = (u: number, w: number, r: number) => {
      p.copy(p0).addScaledVector(U, u); p.z += lejos; if (W) p.addScaledVector(W, w);
      q.copy(q0);
      if (r) { palma.copy(m.centro).multiplyScalar(escala).applyQuaternion(q0).add(p); giro.setFromAxisAngle(v.copy(m.nud).applyQuaternion(q0), r * RAD); q.premultiply(giro); p.sub(palma).applyQuaternion(giro).add(palma); }
      apoya();
      const t = dedo(2, -1, false) + dedo(4, 2, false) + dedo(1, 2, false) + pulgar(false).v + Math.abs(u) * 0.5 + Math.abs(w) * 0.5 + Math.abs(r) / 20 + p.distanceTo(p0) / 0.03;
      if (t < mejor) { mejor = t; pm.copy(p); qm.copy(q); su = u; sw = w; sr = r; }
    };
    const R = c.rueda ?? 0;
    for (const u of hueco ? [0, -0.5, 0.5, -1, 1, 1.5, 2, 3] : [0, -0.5, 0.5, -1, 1]) prueba(u, 0, 0);
    if (R) for (const r of [-R / 2, R / 2, -R, R]) prueba(su, 0, r);
    if (W) for (const w of c.gatillo ? [-0.5, 0.5, -1, 1, 1.5, 2] : [-0.5, 0.5, -1, 1]) prueba(su, w, sr);
    if (sw || sr) for (const u of [-0.5, 0.5]) prueba(su + u, sw, sr);
    // mano vacía (los dedos no encuentran nada que apretar): la empuñadura del modelo está más adelante
    const vacia = () => { let t = 0; for (const i of [2, 3, 4]) { dedo(i, -1, false); prepara(i, m.dedos[i].base); lleva(listo[i]); if (Math.min(campo.a(P[6], P[7], P[8]), campo.a(P[9], P[10], P[11])) > m.dedos[i].r[2] * escala + 0.014) t++; } return t; };
    if (c.gatillo) {
      p.copy(pm); q.copy(qm);
      if (vacia() > 1) {
        const ini = pm.clone(), u0 = su, w0 = sw, r0 = sr; let fin = Infinity, desde = 0;
        for (const k of [-0.025, -0.05, -0.075, -0.1, -0.125]) {
          lejos = k; mejor = Infinity; prueba(u0, w0, r0); p.copy(pm); q.copy(qm);
          if (vacia()) { if (desde) break; continue; }
          mejor -= k / 0.01;
          if (mejor < fin) { fin = mejor; ini.copy(pm); }
          if (++desde === 2) break;
        }
        pm.copy(ini);
      }
    }
    p.copy(pm); q.copy(qm); listo.length = 0;
  } else apoya();
  for (const [i, vecino] of [[2, -1], [3, 2], [4, 3], [1, 2]]) {
    const D = m.dedos[i];
    dedo(i, vecino, true); prepara(i, bases[i]); lleva(listo[i]); guarda(i, bases[i], listo[i]);
    for (let f = 1; f < 3; f++) puestos.push([P[f * 3], P[f * 3 + 1], P[f * 3 + 2], P[f * 3 + 3], P[f * 3 + 4], P[f * 3 + 5], D.r[f] * escala]);
  }

  const { a: am } = pulgar(true);
  gira(am); guarda(0, base, dob);
  return out;
}

/** Distancia de un punto al tramo `s` (dos puntos). */
function junto(x: number, y: number, z: number, s: number[]) {
  const ux = s[3] - s[0], uy = s[4] - s[1], uz = s[5] - s[2], vx = x - s[0], vy = y - s[1], vz = z - s[2];
  const t = Math.min(1, Math.max(0, (vx * ux + vy * uy + vz * uz) / (ux * ux + uy * uy + uz * uz)));
  return Math.hypot(vx - ux * t, vy - uy * t, vz - uz * t);
}

/**
 * Borde del arma donde se apoya la palma: el punto más saliente hacia `hacia` en una franja alrededor de `z`,
 * sin contar lo que cuelga por debajo de `piso` (cargador, bípode). `tope`: hasta dónde sube el arma ahí.
 */
export function borde(o: THREE.Object3D, z: number, piso: number, hacia: THREE.Vector3): { p: THREE.Vector3; tope: number } {
  let tope = piso;
  const c = V(0, piso, z), p = V(), lista: { d: number; x: number; y: number }[] = [];
  o.updateMatrixWorld(true);
  const a = V(), b = V(), t = V();
  o.traverse((n) => {
    const m = deMano(n), at = m ? m.geometry.getAttribute("position") : null, ix = m ? m.geometry.index : null;
    if (!m || !at) return;
    for (let k = 0, T = (ix ? ix.count : at.count) - 2; k < T; k += 3) {
      [a, b, t].forEach((q, j) => q.fromBufferAttribute(at, ix ? ix.getX(k + j) : k + j).applyMatrix4(m.matrixWorld));
      const lo = Math.min(a.z, b.z, t.z), hi = Math.max(a.z, b.z, t.z);
      if (hi < z - 0.03 || lo > z + 0.03) continue;
      for (const [u, w] of [[a, b], [b, t], [t, a]] as const) for (let s = 0; s <= 6; s++) {
        p.lerpVectors(u, w, s / 6);
        if (Math.abs(p.z - z) < 0.03 && p.y > piso - 0.006) { lista.push({ d: p.x * hacia.x + p.y * hacia.y, x: p.x, y: p.y }); tope = Math.max(tope, p.y); }
      }
    }
  });
  if (!lista.length) return { p: c, tope };
  lista.sort((l, r) => r.d - l.d);
  const e = lista[Math.floor(lista.length * 0.02)]; // sin contar tornillos sueltos
  c.set(e.x + Math.min(0.014, Math.max(0, -e.x) * 0.5), e.y, z); // un poco hacia el centro: los dedos llegan al otro lado
  return { p: c, tope };
}
