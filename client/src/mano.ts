// Una mano que se cierra sobre un arma: mide la mano con su propia malla, apoya la palma en el borde del
// guardamanos y dobla cada dedo, falange por falange, hasta que toca el arma. Así agarra cualquier modelo
// sin atravesarlo ni quedarse en el aire. Se resuelve una vez por arma, al cargarla.
import * as THREE from "three";

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), Q = () => new THREE.Quaternion();
const RAD = Math.PI / 180;
const DEDO = ["Thumb", "Index", "Middle", "Ring", "Pinky"];
/** Hasta dónde dobla cada articulación (grados) y cuánto puede abrirse hacia atrás. */
const DOBLA = [[40, 25, 25], [80, 95, 60], [80, 95, 60], [80, 95, 60], [80, 95, 60]], ABRE = [30, 18, 18, 18, 18];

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
  return { nud, pul, palma, centro, dedos: dedos.map((D, i) => ({ base: i ? Q() : Q().setFromAxisAngle(V().crossVectors(D.p[1], nud).normalize(), 4 * RAD), p: D.p, eje: D.eje, r: D.r.map((s, f) => (D.n[f] ? s / D.n[f] : 0.009)), punta: D.p[2].clone().normalize().multiplyScalar(Math.max(0.012, D.largo - 0.006)) })) };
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
      const m = x as THREE.Mesh, at = m.isMesh ? m.geometry.getAttribute("position") : null, ix = m.isMesh ? m.geometry.index : null;
      if (!at) return;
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
  en(p: THREE.Vector3) {
    const [nx, ny, nz] = this.n, x = (p.x - this.min.x) / this.paso, y = (p.y - this.min.y) / this.paso, z = (p.z - this.min.z) / this.paso;
    const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z);
    if (X < 0 || Y < 0 || Z < 0 || X + 1 >= nx || Y + 1 >= ny || Z + 1 >= nz) return 1;
    let r = 0;
    for (let i = 0; i < 8; i++) {
      const a = i & 1, b = (i >> 1) & 1, c = i >> 2;
      r += this.d[X + a + nx * (Y + b + ny * (Z + c))] * (a ? x - X : 1 - x + X) * (b ? y - Y : 1 - y + Y) * (c ? z - Z : 1 - z + Z);
    }
    return r;
  }
}

/**
 * Dedos cerrados sobre el arma: giros de las 15 falanges (pulgar a meñique) con la mano en `p`, `q`. Con `aparta`,
 * antes lleva la palma hasta el arma viniendo desde ese lado (cambia `p`). Con `tope`, el pulgar se recuesta hacia
 * los nudillos hasta quedar por debajo de esa altura del arma, para no tapar la mira.
 */
export function cierra(o: THREE.Object3D, m: Medida, p: THREE.Vector3, q: THREE.Quaternion, escala: number, aparta?: THREE.Vector3, tope = Infinity): THREE.Quaternion[] {
  const r = 0.14 * escala, a = V(), b = V(), x = V(), g = Q(), giro = Q(), out: THREE.Quaternion[] = [];
  x.copy(m.nud).multiplyScalar(0.09 * escala).applyQuaternion(q).add(p);
  const bases = m.dedos.map((D) => D.base.clone());
  const campo = new Campo(o, V(x.x - r, x.y - r, x.z - r), V(x.x + r, x.y + r, x.z + r));
  /** Si el dedo `i` doblado `ang` toca el arma con la falange `desde` o las siguientes. */
  const choca = (i: number, ang: number[], desde = 0) => {
    const D = m.dedos[i];
    a.copy(D.p[0]); g.copy(bases[i]);
    for (let f = 0; f < 3; f++) {
      g.multiply(giro.setFromAxisAngle(D.eje, ang[f] * RAD)); // todas doblan alrededor del mismo eje
      b.copy(f < 2 ? D.p[f + 1] : D.punta).applyQuaternion(g).add(a);
      for (let k = f ? 1 : 2; f >= desde && k <= 4; k++) if (campo.en(x.lerpVectors(a, b, k / 4).multiplyScalar(escala).applyQuaternion(q).add(p)) < D.r[f] * escala * 0.85) return true;
      a.copy(b);
    }
    return false;
  };
  /** Altura a la que llega el dedo `i`. */
  const llega = (i: number, ang: number[]) => {
    const D = m.dedos[i]; let y = -Infinity;
    a.copy(D.p[0]); g.copy(bases[i]);
    for (let f = 0; f < 3; f++) {
      g.multiply(giro.setFromAxisAngle(D.eje, ang[f] * RAD));
      a.add(b.copy(f < 2 ? D.p[f + 1] : D.punta).applyQuaternion(g));
      y = Math.max(y, x.copy(a).multiplyScalar(escala).applyQuaternion(q).add(p).y + D.r[f] * escala * 0.7);
    }
    return y;
  };
  if (aparta) {
    // la palma se acerca desde fuera hasta que el borde del arma toca su línea central
    const toca = () => [-0.02, 0, 0.02].some((k) => campo.en(x.copy(m.centro).addScaledVector(m.nud, k).multiplyScalar(escala).applyQuaternion(q).add(p)) < 0.003);
    p.addScaledVector(aparta, 0.05);
    for (let k = 0; k < 40 && !toca(); k++) p.addScaledVector(aparta, -0.002);
  }
  const dobla = (i: number) => {
    const ang = [-ABRE[i], 0, 0], fijo = [false, false, false];
    while (ang[0] > -ABRE[i] - 8 && choca(i, ang)) ang[0] -= 2;
    for (let paso = 0; paso < 70 && fijo.includes(false); paso++) for (let f = 0; f < 3; f++) {
      if (fijo[f]) continue;
      const antes = ang[f]; ang[f] = Math.min(DOBLA[i][f], ang[f] + DOBLA[i][f] / 40);
      if (ang[f] === antes) fijo[f] = true;
      else if (choca(i, ang, f)) { ang[f] = antes; fijo[f] = true; }
    }
    return ang;
  };
  m.dedos.forEach((D, i) => {
    let ang = dobla(i);
    if (!i) for (let k = 1; k <= 9 && llega(0, ang) > tope; k++) {
      bases[0].setFromAxisAngle(V().crossVectors(D.p[1], m.nud).normalize(), (4 + k * 8) * RAD);
      ang = dobla(0);
    }
    for (let f = 0; f < 3; f++) out.push((f ? Q() : bases[i].clone()).multiply(giro.setFromAxisAngle(D.eje, ang[f] * RAD)));
  });
  return out;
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
    const m = n as THREE.Mesh, at = m.isMesh ? m.geometry.getAttribute("position") : null, ix = m.isMesh ? m.geometry.index : null;
    if (!at) return;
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
