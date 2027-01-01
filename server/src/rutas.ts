// Rutas para los bots en mapas con plataformas, puentes y edificios (Orbital Frontier), donde ir en línea recta no
// sirve. Al crear la sala se recorre el piso desde las apariciones y queda una rejilla de celdas por las que se
// camina; para cada destino se calcula una vez la distancia desde todas las celdas ("campo de flujo"), así que en
// la partida cada bot solo mira qué celda vecina queda más cerca. Hay variantes de cada destino (con otros caminos
// preferidos) para que no vayan todos por el mismo puente.
import { PLAYER_HEIGHT, PLAYER_RADIUS } from "../../shared/src/constants";
import type { Box } from "../../shared/src/map";
import type { MapDef } from "../../shared/src/maps";
import { STEP_UP, boxesNear } from "../../shared/src/physics";
import { base, enPlanta, techo } from "../../shared/src/prismas";

const C = 0.75;
/** Holgura alrededor del cuerpo al caminar (m). */
const R = PLAYER_RADIUS + 0.06;
/** Altura que un bot se deja caer. */
const CAIDA = 1.3;
const D8: [number, number][] = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
export const VARIANTES = 4;

export class Rutas {
  readonly nx: number;
  readonly nz: number;
  private x0: number;
  private z0: number;
  /** Altura del piso de cada celda (NaN: no se camina por ella). */
  readonly y: Float32Array;
  /** Vecinas a las que se puede pasar desde cada celda (un bit por dirección de D8). */
  private paso: Uint8Array;
  /** Cercanía a paredes y coberturas: encarece la celda para no ir rozándolas. */
  private roce: Uint8Array;
  private campos = new Map<string, Float32Array>();

  constructor(private map: MapDef) {
    const b = map.bounds;
    this.x0 = b.minX; this.z0 = b.minZ;
    this.nx = Math.ceil((b.maxX - b.minX) / C); this.nz = Math.ceil((b.maxZ - b.minZ) / C);
    const n = this.nx * this.nz;
    this.y = new Float32Array(n).fill(NaN);
    this.paso = new Uint8Array(n);
    this.roce = new Uint8Array(n);
    this.inunda();
  }

  /** ¿Cuántas celdas se caminan? */
  get celdas() { let k = 0; for (const v of this.y) if (v === v) k++; return k; }
  celda(x: number, z: number) {
    const i = Math.floor((x - this.x0) / C), j = Math.floor((z - this.z0) / C);
    return i < 0 || j < 0 || i >= this.nx || j >= this.nz ? -1 : j * this.nx + i;
  }
  centro(c: number): [number, number] { return [this.x0 + ((c % this.nx) + 0.5) * C, this.z0 + (Math.floor(c / this.nx) + 0.5) * C]; }

  /** Piso al que se llega en (x, z) viniendo de la altura `y` (NaN si hay pared, hueco o no cabe). */
  private piso(x: number, z: number, y: number, near: Box[]): number {
    boxesNear(this.map.boxes, x - R, x + R, z - R, z + R, near);
    let f = NaN;
    for (const b of near) {
      if (b.walkOnly || !enPlanta(b, x, z, 0.02)) continue;
      const t = techo(b, x, z);
      if (t <= y + STEP_UP && t >= y - CAIDA && !(t <= f)) f = t;
    }
    if (f !== f) return NaN;
    // todo lo que asome por encima de un escalón dentro de la huella estorba
    for (const b of near) {
      if (base(b, x, z) >= f + PLAYER_HEIGHT || techo(b, x, z) <= f + STEP_UP) continue;
      if (enPlanta(b, x, z, R)) return NaN;
    }
    return f;
  }

  private inunda() {
    const near: Box[] = [], cola: number[] = [];
    for (const s of this.map.spawns) {
      const c = this.celda(s.x, s.z);
      if (c < 0 || this.y[c] === this.y[c]) continue;
      const [x, z] = this.centro(c), f = this.piso(x, z, (s.y ?? 0) + 0.3, near);
      if (f === f) { this.y[c] = f; cola.push(c); }
    }
    for (let q = 0; q < cola.length; q++) {
      const c = cola[q], i = c % this.nx, j = Math.floor(c / this.nx), y = this.y[c], [x, z] = this.centro(c);
      for (let d = 0; d < 8; d++) {
        const ii = i + D8[d][0], jj = j + D8[d][1];
        if (ii < 0 || jj < 0 || ii >= this.nx || jj >= this.nz) continue;
        const v = jj * this.nx + ii, [vx, vz] = this.centro(v);
        // a medio camino también tiene que caber (muros finos, jambas)
        const medio = this.piso((x + vx) / 2, (z + vz) / 2, y, near);
        if (medio !== medio) { this.roce[c] = Math.min(4, this.roce[c] + 1); continue; }
        const f = this.piso(vx, vz, medio, near);
        if (f !== f) { this.roce[c] = Math.min(4, this.roce[c] + 1); continue; }
        if (this.y[v] !== this.y[v]) { this.y[v] = f; cola.push(v); }
        if (Math.abs(this.y[v] - f) < 0.3) this.paso[c] |= 1 << d;
      }
    }
  }

  /** Distancia al destino desde cada celda. */
  private campo(x: number, z: number, variante: number): Float32Array {
    const meta = this.cerca(x, z), k = `${meta}:${variante}`;
    let f = this.campos.get(k);
    if (f) return f;
    f = new Float32Array(this.y.length).fill(Infinity);
    // gusto de cada variante: unas partes del mapa le parecen más largas que otras
    const gusto = (c: number) => {
      const [px, pz] = this.centro(c);
      const a = Math.sin(px * 0.031 + variante * 2.4) + Math.sin(pz * 0.043 + variante * 4.1) + Math.sin((px + pz) * 0.022 + variante * 1.3);
      return variante ? 1 + 0.28 * (a + 1.5) : 1;
    };
    const costo = new Float32Array(this.y.length);
    for (let c = 0; c < costo.length; c++) if (this.y[c] === this.y[c]) costo[c] = gusto(c) * (1 + this.roce[c] * 0.35);
    // montículo binario [distancia, celda]
    const hd: number[] = [], hc: number[] = [];
    const mete = (d: number, c: number) => {
      let i = hd.length; hd.push(d); hc.push(c);
      while (i) { const p = (i - 1) >> 1; if (hd[p] <= d) break; hd[i] = hd[p]; hc[i] = hc[p]; i = p; }
      hd[i] = d; hc[i] = c;
    };
    const saca = (): [number, number] => {
      const d = hd[0], c = hc[0], ld = hd.pop()!, lc = hc.pop()!, n = hd.length;
      if (n) {
        let i = 0;
        for (;;) { let q = i * 2 + 1; if (q >= n) break; if (q + 1 < n && hd[q + 1] < hd[q]) q++; if (hd[q] >= ld) break; hd[i] = hd[q]; hc[i] = hc[q]; i = q; }
        hd[i] = ld; hc[i] = lc;
      }
      return [d, c];
    };
    f[meta] = 0; mete(0, meta);
    while (hd.length) {
      const [d, c] = saca();
      if (d > f[c]) continue;
      const i = c % this.nx, j = Math.floor(c / this.nx);
      for (let q = 0; q < 8; q++) {
        // desde la vecina `v` se pasa a `c` si la vecina tiene el paso en la dirección contraria
        const ii = i + D8[q][0], jj = j + D8[q][1];
        if (ii < 0 || jj < 0 || ii >= this.nx || jj >= this.nz) continue;
        const v = jj * this.nx + ii;
        if (!(this.paso[v] & (1 << ((q + 4) & 7)))) continue;
        const nd = Math.fround(d + ((q & 1 ? Math.SQRT2 : 1) * C * (costo[c] + costo[v])) / 2); // misma precisión que el campo
        if (nd < f[v]) { f[v] = nd; mete(nd, v); }
      }
    }
    this.campos.set(k, f);
    return f;
  }

  /** Deja listas las rutas hacia estos sitios (al crear la sala, para que no haya un tirón en la partida). */
  prepara(sitios: { x: number; z: number }[], variantes: number) {
    for (const s of sitios) for (let v = 0; v < variantes; v++) this.campo(s.x, s.z, v);
  }

  /** Celda por la que se camina más cercana a (x, z). */
  cerca(x: number, z: number, alcance = 8): number {
    const c0 = this.celda(x, z);
    if (c0 >= 0 && this.y[c0] === this.y[c0]) return c0;
    const i = Math.floor((x - this.x0) / C), j = Math.floor((z - this.z0) / C);
    let best = -1, bd = Infinity;
    for (let b = -alcance; b <= alcance; b++) for (let a = -alcance; a <= alcance; a++) {
      const ii = i + a, jj = j + b;
      if (ii < 0 || jj < 0 || ii >= this.nx || jj >= this.nz) continue;
      const c = jj * this.nx + ii;
      if (this.y[c] !== this.y[c]) continue;
      if (a * a + b * b < bd) { bd = a * a + b * b; best = c; }
    }
    return best;
  }

  /** Metros que faltan para llegar (Infinity si no hay camino). */
  distancia(x: number, z: number, mx: number, mz: number): number {
    const c = this.cerca(x, z);
    return c < 0 ? Infinity : this.campo(mx, mz, 0)[c];
  }

  /** ¿Se puede ir en línea recta entre dos celdas sin salirse del camino? */
  private recto(a: number, b: number): boolean {
    const [ax, az] = this.centro(a), [bx, bz] = this.centro(b), L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(L / (C * 0.5)));
    let c = a;
    for (let k = 1; k <= n; k++) {
      const v = this.celda(ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n);
      if (v === c) continue;
      const di = (v % this.nx) - (c % this.nx), dj = Math.floor(v / this.nx) - Math.floor(c / this.nx);
      const q = D8.findIndex(([p, r]) => p === di && r === dj);
      if (q < 0 || !(this.paso[c] & (1 << q)) || this.roce[v] > 2) return false;
      c = v;
    }
    return true;
  }

  /** Hacia dónde caminar ahora para llegar a (mx, mz): un punto cercano sin obstáculos por medio (null: ya está o no hay camino). */
  siguiente(x: number, z: number, mx: number, mz: number, variante = 0): { x: number; z: number } | null {
    const f = this.campo(mx, mz, variante), a = this.cerca(x, z);
    if (a < 0 || !(f[a] < Infinity)) return null;
    let c = a, mejor = a;
    for (let k = 0; k < 14; k++) {
      let q = -1, d = f[c];
      const i = c % this.nx, j = Math.floor(c / this.nx);
      for (let e = 0; e < 8; e++) {
        if (!(this.paso[c] & (1 << e))) continue;
        const v = (j + D8[e][1]) * this.nx + i + D8[e][0];
        if (f[v] < d) { d = f[v]; q = v; }
      }
      if (q < 0) break;
      c = q;
      if (k < 2 || this.recto(a, c)) mejor = c; else break;
    }
    if (mejor === a) return null;
    const [tx, tz] = this.centro(mejor);
    return { x: tx, z: tz };
  }
}
