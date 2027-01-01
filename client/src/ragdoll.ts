// Caída por física al morir ("ragdoll"). El cuerpo se reduce a 16 puntos (cadera, pecho, cuello,
// cabeza, hombros, codos, muñecas, caderas, rodillas y tobillos) unidos por varillas. Los puntos caen
// con la gravedad (integración de Verlet), chocan con el suelo y las cajas del mapa, y cada cuadro
// se orientan los huesos del personaje para que sigan a los puntos. El arma cae aparte.
import * as THREE from "three";
import type { Box, Terrain } from "../../shared/src/map";
import { boxesNear, sinSuelo, terrainFor } from "../../shared/src/physics";
import { esferaEnPrisma } from "../../shared/src/prismas";

let mapBoxes: Box[] = [];
/** Hay suelo en y = 0 (los mapas suspendidos en el vacío no lo tienen). */
let piso = true;
/** Suelo con alturas (Tres Islas, Selva Profunda). */
let relieve: Terrain | undefined;
/** Cajas del mapa con las que chocan los cuerpos. */
export function setRagdollWorld(boxes: Box[]) { mapBoxes = boxes; relieve = terrainFor(boxes); piso = !relieve && !sinSuelo(boxes); }

export interface RagdollBones {
  hips: THREE.Bone; chest: THREE.Bone; head: THREE.Bone;
  upR: THREE.Bone; foreR: THREE.Bone; handR: THREE.Bone;
  upL: THREE.Bone; foreL: THREE.Bone; handL: THREE.Bone;
  thighR: THREE.Bone; calfR: THREE.Bone; footR: THREE.Object3D | null;
  thighL: THREE.Bone; calfL: THREE.Bone; footL: THREE.Object3D | null;
}

export interface RagdollPush {
  /** Empujón del golpe (m/s, en el mundo). */
  push: THREE.Vector3;
  /** Altura del impacto sobre los pies (m). */
  at: number;
  /** Velocidad que llevaba el jugador (m/s). */
  vel: THREE.Vector3;
}

// Índices de los puntos
const HIPS = 0, CHEST = 1, NECK = 2, TOP = 3;
const SH_R = 4, EL_R = 5, WR_R = 6, SH_L = 7, EL_L = 8, WR_L = 9;
const HIP_R = 10, KN_R = 11, AN_R = 12, HIP_L = 13, KN_L = 14, AN_L = 15;
const N = 16;
const RADIUS = [0.13, 0.14, 0.08, 0.11, 0.08, 0.06, 0.05, 0.08, 0.06, 0.05, 0.09, 0.07, 0.06, 0.09, 0.07, 0.06];
const MASS = [4, 4, 1.5, 1.5, 2, 1, 0.6, 2, 1, 0.6, 2.5, 1.5, 1, 2.5, 1.5, 1];

const GRAVITY = 13;
const STEP = 1 / 120;
const ITER = 6;
const FRICTION = 0.25; // parte de la velocidad a lo largo del suelo que se pierde en cada paso con contacto
const GUN_R = 0.045;

/** Varilla entre dos puntos: mantiene la distancia entre `min` y `max`. */
interface Link { a: number; b: number; min: number; max: number }
/** Hueso que se orienta para apuntar del punto `a` al `b`, girando lo mínimo desde su pose al morir. */
interface Swing { bone: THREE.Bone; a: number; b: number; local0: THREE.Quaternion; dir: THREE.Vector3 }

// Reutilizados (sin basura por cuadro)
const vA = new THREE.Vector3(), vB = new THREE.Vector3(), vC = new THREE.Vector3(), vD = new THREE.Vector3();
const qA = new THREE.Quaternion(), qB = new THREE.Quaternion(), qC = new THREE.Quaternion();
const mA = new THREE.Matrix4();
const near: Box[] = [];
const sale: [number, number, number] = [0, 0, 0];

/** Giro de una base hecha con un eje principal y otro secundario (lo que define el giro de un tramo). */
function frame(primary: THREE.Vector3, secondary: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
  const x = vC.copy(primary).normalize();
  const z = vD.crossVectors(x, secondary).normalize();
  const y = vB.crossVectors(z, x);
  return out.setFromRotationMatrix(mA.makeBasis(x, y, z));
}

export class Ragdoll {
  private pos = new Float64Array(N * 3);
  private prev = new Float64Array(N * 3);
  private inv = MASS.map((m) => 1 / m);
  private links: Link[] = [];
  private swings: Swing[] = [];
  private hipsRel = new THREE.Quaternion();
  private chestRel = new THREE.Quaternion();
  private acc = 0;
  /** Cajas en las que cada punto ya estaba metido al morir (una mano en la pared): no chocan hasta salir. */
  private skip: Box[][] = [];
  private still = 0;
  private age = 0;
  private asleep = false;
  /** Velocidad máxima de un punto (m por paso): evita tirones y que algo atraviese una pared. */
  private vmax = 0;
  // arma suelta: empuñadura y boca del cañón
  private gun: THREE.Object3D | null;
  private gpos = new Float64Array(6);
  private gprev = new Float64Array(6);
  private gunLen = 0.5;
  private gunDir0 = new THREE.Vector3();
  private gunQ0 = new THREE.Quaternion();

  constructor(private b: RagdollBones, gun: THREE.Object3D | null, push: RagdollPush) {
    const P = (i: number) => vA.fromArray(this.pos, i * 3);
    const set = (i: number, v: THREE.Vector3) => v.toArray(this.pos, i * 3);
    const wpos = (o: THREE.Object3D) => o.getWorldPosition(new THREE.Vector3());
    b.hips.updateWorldMatrix(true, true);

    // ---- Puntos en la pose del momento de morir ----
    set(HIPS, wpos(b.hips));
    set(CHEST, wpos(b.chest));
    const neck = wpos(b.head);
    set(NECK, neck);
    set(TOP, neck.clone().add(neck.clone().sub(wpos(b.chest)).normalize().multiplyScalar(0.2)));
    set(SH_R, wpos(b.upR)); set(EL_R, wpos(b.foreR)); set(WR_R, wpos(b.handR));
    set(SH_L, wpos(b.upL)); set(EL_L, wpos(b.foreL)); set(WR_L, wpos(b.handL));
    const ankle = (thigh: THREE.Bone, calf: THREE.Bone, foot: THREE.Object3D | null) => {
      if (foot) return wpos(foot);
      const k = wpos(calf);
      return k.clone().add(k.clone().sub(wpos(thigh)));
    };
    set(HIP_R, wpos(b.thighR)); set(KN_R, wpos(b.calfR)); set(AN_R, ankle(b.thighR, b.calfR, b.footR));
    set(HIP_L, wpos(b.thighL)); set(KN_L, wpos(b.calfL)); set(AN_L, ankle(b.thighL, b.calfL, b.footL));

    // ---- Lo que ya atravesaba una pared al morir no choca con ella hasta salir ----
    const inside = (x: number, y: number, z: number, r: number) =>
      boxesNear(mapBoxes, x - r, x + r, z - r, z + r, near).filter((bx) => sphereHits(bx, x, y, z, r));
    for (let i = 0; i < N; i++) this.skip.push(inside(this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2], RADIUS[i]));

    // ---- Varillas ----
    const dist = (a: number, c: number) => P(a).distanceTo(vB.fromArray(this.pos, c * 3));
    const rigid = (a: number, c: number) => { const d = dist(a, c); this.links.push({ a, b: c, min: d, max: d }); };
    const range = (a: number, c: number, lo: number, hi: number) => { const d = dist(a, c); this.links.push({ a, b: c, min: d * lo, max: d * hi }); };
    // (si al morir ya estaban más cerca, no se separan de golpe)
    const apart = (a: number, c: number, min: number) => this.links.push({ a, b: c, min: Math.min(min, dist(a, c) * 0.9), max: Infinity });
    // pelvis y pecho rígidos; entre ellos la columna se dobla un poco
    for (const [a, c] of [[HIPS, HIP_R], [HIPS, HIP_L], [HIP_R, HIP_L], [CHEST, SH_R], [CHEST, SH_L], [SH_R, SH_L], [NECK, CHEST], [NECK, SH_R], [NECK, SH_L], [TOP, NECK]]) rigid(a, c);
    rigid(HIPS, CHEST);
    for (const [a, c] of [[HIP_R, SH_R], [HIP_L, SH_L], [HIP_R, SH_L], [HIP_L, SH_R], [HIPS, SH_R], [HIPS, SH_L], [HIP_R, CHEST], [HIP_L, CHEST]]) range(a, c, 0.9, 1.08);
    // la cabeza cabecea un poco
    range(TOP, SH_R, 0.85, 1.12); range(TOP, SH_L, 0.85, 1.12); range(TOP, CHEST, 0.9, 1.05);
    // brazos y piernas: huesos rígidos; codo y rodilla se doblan hasta cierto punto
    for (const [s, e, w] of [[SH_R, EL_R, WR_R], [SH_L, EL_L, WR_L]]) {
      rigid(s, e); rigid(e, w);
      this.links.push({ a: s, b: w, min: (dist(s, e) + dist(e, w)) * 0.3, max: dist(s, e) + dist(e, w) });
    }
    for (const [h, k, a] of [[HIP_R, KN_R, AN_R], [HIP_L, KN_L, AN_L]]) {
      rigid(h, k); rigid(k, a);
      this.links.push({ a: h, b: a, min: (dist(h, k) + dist(k, a)) * 0.45, max: dist(h, k) + dist(k, a) });
    }
    // que brazos y piernas no atraviesen el cuerpo ni se crucen
    apart(KN_R, CHEST, 0.42); apart(KN_L, CHEST, 0.42); apart(AN_R, HIPS, 0.35); apart(AN_L, HIPS, 0.35);
    apart(KN_R, KN_L, 0.13); apart(AN_R, AN_L, 0.12);
    apart(EL_R, HIP_R, 0.12); apart(EL_L, HIP_L, 0.12); apart(WR_R, CHEST, 0.12); apart(WR_L, CHEST, 0.12);
    apart(EL_R, SH_L, 0.2); apart(EL_L, SH_R, 0.2); apart(TOP, HIPS, 0.55);

    // ---- Relación huesos ↔ puntos al morir ----
    const wq = (o: THREE.Object3D) => o.getWorldQuaternion(new THREE.Quaternion());
    frame(this.v(CHEST).sub(this.v(HIPS)), this.v(HIP_L).sub(this.v(HIP_R)), qA);
    this.hipsRel.copy(qA.invert()).multiply(wq(b.hips));
    frame(this.v(NECK).sub(this.v(CHEST)), this.v(SH_L).sub(this.v(SH_R)), qA);
    this.chestRel.copy(qA.invert()).multiply(wq(b.chest));
    const swing = (bone: THREE.Bone, a: number, c: number) => {
      const dir = this.v(c).sub(this.v(a)).normalize().applyQuaternion(wq(bone).invert());
      this.swings.push({ bone, a, b: c, local0: bone.quaternion.clone(), dir });
    };
    swing(b.head, NECK, TOP);
    swing(b.upR, SH_R, EL_R); swing(b.foreR, EL_R, WR_R);
    swing(b.upL, SH_L, EL_L); swing(b.foreL, EL_L, WR_L);
    swing(b.thighR, HIP_R, KN_R); swing(b.calfR, KN_R, AN_R);
    swing(b.thighL, HIP_L, KN_L); swing(b.calfL, KN_L, AN_L);

    // ---- Velocidad inicial: la que llevaba más el golpe ----
    const fwd = this.forward(new THREE.Vector3());
    const feet = Math.min(this.v(AN_R).y, this.v(AN_L).y);
    const vel = push.vel.clone();
    vel.y = Math.max(-6, Math.min(6, vel.y));
    if (Math.hypot(vel.x, vel.z) > 8) vel.multiplyScalar(8 / Math.hypot(vel.x, vel.z));
    const v = new THREE.Vector3();
    for (let i = 0; i < N; i++) {
      const h = this.v(i).y - feet;
      v.copy(vel);
      // empuja sobre todo la zona donde dio
      const k = Math.exp(-(((h - push.at) / 0.45) ** 2));
      v.addScaledVector(push.push, 0.25 + 0.95 * k);
      // un poco de azar para que no caigan todos igual
      v.x += (Math.random() - 0.5) * 0.3; v.z += (Math.random() - 0.5) * 0.3;
      // las rodillas ceden hacia delante: el cuerpo se desploma en vez de caer rígido como una tabla
      if (i === KN_R || i === KN_L) v.addScaledVector(fwd, 0.9 + Math.random() * 0.4);
      this.setVel(i, v);
    }

    this.vmax = Math.max(9, push.push.length() + vel.length() + 3) * STEP;

    // ---- El arma se suelta y cae aparte ----
    this.gun = gun;
    if (gun) {
      gun.updateWorldMatrix(true, false);
      const g0 = wpos(gun);
      this.gunQ0.copy(wq(gun));
      this.gunDir0.set(0, 0, 1).applyQuaternion(this.gunQ0);
      const box = new THREE.Box3().setFromObject(gun);
      this.gunLen = Math.max(0.25, Math.min(0.9, box.getSize(vB).length() * 0.6));
      g0.toArray(this.gpos, 0);
      g0.clone().addScaledVector(this.gunDir0, this.gunLen).toArray(this.gpos, 3);
      for (let j = 0; j < 2; j++) this.skip.push(inside(this.gpos[j * 3], this.gpos[j * 3 + 1], this.gpos[j * 3 + 2], GUN_R));
      const hv = this.velOf(WR_R, new THREE.Vector3());
      for (let j = 0; j < 2; j++) {
        const sv = hv.clone();
        sv.x += (Math.random() - 0.5) * 1.5; sv.y += Math.random() * 1.2; sv.z += (Math.random() - 0.5) * 1.5;
        for (let c = 0; c < 3; c++) this.gprev[j * 3 + c] = this.gpos[j * 3 + c] - sv.getComponent(c) * STEP;
      }
    }
  }

  private v(i: number) { return new THREE.Vector3().fromArray(this.pos, i * 3); }
  private velOf(i: number, out: THREE.Vector3) {
    return out.set(this.pos[i * 3] - this.prev[i * 3], this.pos[i * 3 + 1] - this.prev[i * 3 + 1], this.pos[i * 3 + 2] - this.prev[i * 3 + 2]).divideScalar(STEP);
  }
  private setVel(i: number, v: THREE.Vector3) {
    for (let c = 0; c < 3; c++) this.prev[i * 3 + c] = this.pos[i * 3 + c] - v.getComponent(c) * STEP;
  }
  /** Frente del torso (de la pelvis y la columna). */
  private forward(out: THREE.Vector3) {
    const side = vA.fromArray(this.pos, HIP_L * 3).sub(vB.fromArray(this.pos, HIP_R * 3));
    const up = vC.fromArray(this.pos, CHEST * 3).sub(vD.fromArray(this.pos, HIPS * 3));
    return out.crossVectors(side, up).normalize();
  }

  /** Avanza la simulación y coloca los huesos. */
  update(dt: number) {
    if (this.asleep) return;
    this.acc += Math.min(dt, 0.1);
    let steps = 0;
    while (this.acc >= STEP && steps < 10) {
      this.acc -= STEP;
      steps++;
      this.step();
    }
    if (steps) this.pose();
  }

  private step() {
    this.age += STEP;
    const p = this.pos, q = this.prev;
    // cajas cercanas a todo el cuerpo (y al arma)
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < N; i++) { x0 = Math.min(x0, p[i * 3]); x1 = Math.max(x1, p[i * 3]); z0 = Math.min(z0, p[i * 3 + 2]); z1 = Math.max(z1, p[i * 3 + 2]); }
    if (this.gun) for (let j = 0; j < 2; j++) { x0 = Math.min(x0, this.gpos[j * 3]); x1 = Math.max(x1, this.gpos[j * 3]); z0 = Math.min(z0, this.gpos[j * 3 + 2]); z1 = Math.max(z1, this.gpos[j * 3 + 2]); }
    boxesNear(mapBoxes, x0 - 0.5, x1 + 0.5, z0 - 0.5, z1 + 0.5, near);

    // integración de Verlet (con un poco de rozamiento con el aire)
    let moved = 0;
    const g = GRAVITY * STEP * STEP;
    const integrate = (P: Float64Array, Q: Float64Array, n: number) => {
      for (let i = 0; i < n; i++) {
        for (let c = 0; c < 3; c++) {
          const k = i * 3 + c;
          const cur = P[k];
          P[k] += (cur - Q[k]) * 0.995 - (c === 1 ? g : 0);
          Q[k] = cur;
          moved = Math.max(moved, Math.abs(P[k] - cur));
        }
      }
    };
    integrate(p, q, N);
    if (this.gun) integrate(this.gpos, this.gprev, 2);

    for (let it = 0; it < ITER; it++) {
      for (const l of this.links) this.solve(p, l.a, l.b, l.min, l.max, this.inv[l.a], this.inv[l.b]);
      this.joints();
      const last = it === ITER - 1;
      for (let i = 0; i < N; i++) collide(p, q, i, RADIUS[i], last, this.skip[i]);
      if (this.gun) {
        this.solve(this.gpos, 0, 1, this.gunLen, this.gunLen, 1, 1);
        collide(this.gpos, this.gprev, 0, GUN_R, last, this.skip[N]);
        collide(this.gpos, this.gprev, 1, GUN_R, last, this.skip[N + 1]);
      }
    }

    // tope de velocidad
    const vm = this.vmax;
    for (let i = 0; i < N; i++) {
      const k = i * 3;
      const vx = p[k] - q[k], vy = p[k + 1] - q[k + 1], vz = p[k + 2] - q[k + 2];
      const v2 = vx * vx + vy * vy + vz * vz;
      if (v2 > vm * vm) { const f = vm / Math.sqrt(v2); q[k] = p[k] - vx * f; q[k + 1] = p[k + 1] - vy * f; q[k + 2] = p[k + 2] - vz * f; }
    }
    // se duerme cuando lleva un rato quieto (deja de gastar)
    this.still = moved < 0.0012 ? this.still + STEP : 0;
    if (this.still > 0.6 || this.age > 8) this.asleep = true;
  }

  private solve(p: Float64Array, a: number, b: number, min: number, max: number, wa: number, wb: number) {
    const dx = p[b * 3] - p[a * 3], dy = p[b * 3 + 1] - p[a * 3 + 1], dz = p[b * 3 + 2] - p[a * 3 + 2];
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (d < 1e-6) return;
    const target = d < min ? min : d > max ? max : d;
    if (target === d) return;
    const k = (d - target) / d / (wa + wb);
    p[a * 3] += dx * k * wa; p[a * 3 + 1] += dy * k * wa; p[a * 3 + 2] += dz * k * wa;
    p[b * 3] -= dx * k * wb; p[b * 3 + 1] -= dy * k * wb; p[b * 3 + 2] -= dz * k * wb;
  }

  /**
   * Rodillas que no se doblan hacia delante (y codos, más suave, hacia atrás). Se corrige poco a poco
   * y repartiendo entre los tres puntos, para no meter energía (si no, el cuerpo podría salir volando).
   */
  private joints() {
    const fwd = this.forward(new THREE.Vector3());
    const pos = this.pos, inv = this.inv;
    const bend = (top: number, mid: number, end: number, sign: number, k: number) => {
      const a = vA.fromArray(pos, top * 3);
      const axis = vB.fromArray(pos, end * 3).sub(a);
      const len = axis.length();
      if (len < 1e-4) return;
      axis.divideScalar(len);
      const m = vC.fromArray(pos, mid * 3).sub(a);
      const perp = m.addScaledVector(axis, -m.dot(axis));
      const f = vD.copy(fwd).addScaledVector(axis, -fwd.dot(axis));
      if (f.lengthSq() < 0.09) return; // el miembro apunta casi hacia delante: no se sabe hacia dónde dobla
      f.normalize();
      const d = perp.dot(f) * sign; // > 0: dobla hacia el lado correcto
      if (d >= 0) return;
      // el punto medio va hacia el lado bueno y los extremos al contrario (sin mover el conjunto)
      const wm = inv[mid], c = -d * k / (wm + (inv[top] + inv[end]) / 4);
      for (let i = 0; i < 3; i++) {
        const fi = f.getComponent(i) * sign * c;
        pos[mid * 3 + i] += fi * wm;
        pos[top * 3 + i] -= fi * 0.5 * inv[top];
        pos[end * 3 + i] -= fi * 0.5 * inv[end];
      }
    };
    bend(HIP_R, KN_R, AN_R, 1, 0.25); bend(HIP_L, KN_L, AN_L, 1, 0.25);
    bend(SH_R, EL_R, WR_R, -1, 0.15); bend(SH_L, EL_L, WR_L, -1, 0.15);
  }

  /** Orienta los huesos para que sigan a los puntos. */
  private pose() {
    const b = this.b;
    const p = (i: number, out: THREE.Vector3) => out.fromArray(this.pos, i * 3);
    const setWorld = (bone: THREE.Object3D, q: THREE.Quaternion) => {
      bone.parent!.getWorldQuaternion(qC);
      bone.quaternion.copy(qC.invert().multiply(q));
    };
    // pelvis: posición y giro
    frame(p(CHEST, vA).sub(p(HIPS, vB)), p(HIP_L, new THREE.Vector3()).sub(p(HIP_R, new THREE.Vector3())), qA);
    setWorld(b.hips, qA.multiply(this.hipsRel));
    b.hips.parent!.updateWorldMatrix(true, false);
    b.hips.position.copy(b.hips.parent!.worldToLocal(p(HIPS, vA)));
    b.hips.updateMatrixWorld(true);
    // pecho
    frame(p(NECK, vA).sub(p(CHEST, vB)), p(SH_L, new THREE.Vector3()).sub(p(SH_R, new THREE.Vector3())), qA);
    setWorld(b.chest, qA.multiply(this.chestRel));
    b.chest.updateMatrixWorld(true);
    // cabeza, brazos y piernas: el menor giro que lleva cada hueso hacia su punto
    for (const s of this.swings) {
      s.bone.parent!.getWorldQuaternion(qB);
      const follow = qA.copy(qB).multiply(s.local0);
      const from = vA.copy(s.dir).applyQuaternion(follow);
      const to = p(s.b, vB).sub(p(s.a, vC)).normalize();
      const world = qC.setFromUnitVectors(from, to).multiply(follow);
      s.bone.quaternion.copy(qB.invert().multiply(world));
      s.bone.updateMatrixWorld(true);
    }
    // arma (si mientras tanto le cambiaron el arma, la vieja ya no está en la escena)
    if (this.gun && !this.gun.parent) this.gun = null;
    if (this.gun) {
      const gun = this.gun;
      const dir = vA.fromArray(this.gpos, 3).sub(vB.fromArray(this.gpos, 0)).normalize();
      const world = qA.setFromUnitVectors(this.gunDir0, dir).multiply(this.gunQ0);
      gun.parent!.updateWorldMatrix(true, false);
      setWorld(gun, world);
      gun.position.copy(gun.parent!.worldToLocal(vC.fromArray(this.gpos, 0)));
      gun.updateMatrixWorld(true);
    }
  }
}

/**
 * Saca el punto `i` del suelo y de las cajas. Sacarlo no le da velocidad (si no, una mano que empieza
 * metida en una pared saldría disparada): solo se pierde la que llevaba contra la superficie, y en la
 * última pasada, parte de la que lleva al arrastrarse.
 */
function collide(p: Float64Array, q: Float64Array, i: number, r: number, friction: boolean, skip: Box[]) {
  const k = i * 3;
  let nx = 0, ny = 0, nz = 0, hit = false;
  const x0 = p[k], y0 = p[k + 1], z0 = p[k + 2];
  if (piso && p[k + 1] < r) { p[k + 1] = r; ny = 1; hit = true; }
  if (relieve) {
    const h = relieve.floor(p[k], p[k + 2], p[k + 1]);
    if (p[k + 1] < h + r * 1.5) {
      const n = relieve.normal(p[k], p[k + 2]), m = (h - p[k + 1]) * n[1] + r;
      if (m > 0) { nx = n[0]; ny = n[1]; nz = n[2]; p[k] += nx * m; p[k + 1] += ny * m; p[k + 2] += nz * m; hit = true; }
    }
  }
  for (const bx of near) {
    if (bx.walkOnly) continue;
    const x = p[k], y = p[k + 1], z = p[k + 2];
    if (skip.length) {
      const j = skip.indexOf(bx);
      if (j >= 0) { if (sphereHits(bx, x, y, z, r)) continue; skip.splice(j, 1); }
    }
    if (bx.poly) {
      const m = esferaEnPrisma(bx, x, y, z, r, sale);
      if (m <= 0) continue;
      hit = true;
      nx = sale[0]; ny = sale[1]; nz = sale[2];
      p[k] += nx * m; p[k + 1] += ny * m; p[k + 2] += nz * m;
      continue;
    }
    const cx = x < bx.min[0] ? bx.min[0] : x > bx.max[0] ? bx.max[0] : x;
    const cy = y < bx.min[1] ? bx.min[1] : y > bx.max[1] ? bx.max[1] : y;
    const cz = z < bx.min[2] ? bx.min[2] : z > bx.max[2] ? bx.max[2] : z;
    const dx = x - cx, dy = y - cy, dz = z - cz;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 >= r * r) continue;
    hit = true;
    if (d2 > 1e-10) {
      const d = Math.sqrt(d2), s = (r - d) / d;
      p[k] += dx * s; p[k + 1] += dy * s; p[k + 2] += dz * s;
      nx = dx / d; ny = dy / d; nz = dz / d;
    } else {
      // el centro quedó dentro: sale por la cara más cercana
      const faces = [x - bx.min[0], bx.max[0] - x, y - bx.min[1], bx.max[1] - y, z - bx.min[2], bx.max[2] - z];
      let f = 0;
      for (let j = 1; j < 6; j++) if (faces[j] < faces[f]) f = j;
      const axis = f >> 1, sgn = f & 1 ? 1 : -1;
      p[k + axis] = (sgn > 0 ? bx.max[axis] : bx.min[axis]) + sgn * r;
      nx = axis === 0 ? sgn : 0; ny = axis === 1 ? sgn : 0; nz = axis === 2 ? sgn : 0;
    }
  }
  if (!hit) return;
  q[k] += p[k] - x0; q[k + 1] += p[k + 1] - y0; q[k + 2] += p[k + 2] - z0;
  const vx = p[k] - q[k], vy = p[k + 1] - q[k + 1], vz = p[k + 2] - q[k + 2];
  const vn = vx * nx + vy * ny + vz * nz;
  if (vn < 0) { q[k] += nx * vn; q[k + 1] += ny * vn; q[k + 2] += nz * vn; }
  if (!friction) return;
  // rozamiento: se pierde parte de la velocidad a lo largo de la superficie
  const tx = vx - vn * nx, ty = vy - vn * ny, tz = vz - vn * nz;
  q[k] += tx * FRICTION; q[k + 1] += ty * FRICTION; q[k + 2] += tz * FRICTION;
}

function sphereHits(bx: Box, x: number, y: number, z: number, r: number): boolean {
  if (bx.poly) return esferaEnPrisma(bx, x, y, z, r, sale) > 0;
  const dx = x - Math.max(bx.min[0], Math.min(x, bx.max[0]));
  const dy = y - Math.max(bx.min[1], Math.min(y, bx.max[1]));
  const dz = z - Math.max(bx.min[2], Math.min(z, bx.max[2]));
  return dx * dx + dy * dy + dz * dz < r * r;
}
