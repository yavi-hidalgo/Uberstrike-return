// Trazadoras: cada tipo de arma deja un rastro distinto.
//  - bullet / pellet: un destello corto que viaja del cañón al impacto.
//  - vapor: la bala del francotirador y, detrás, una estela pálida que tarda en disiparse.
//  - bolt: proyectil de energía de color, más lento y brillante.
//  - beam: rayo instantáneo que se apaga enseguida (escopeta de energía).
//  - rail: rayo grueso con núcleo blanco que se va afinando (cañón de riel).
import * as THREE from "three";
import type { WeaponFx } from "./fx";

interface Tracer {
  from: THREE.Vector3;
  dir: THREE.Vector3;
  quat: THREE.Quaternion;
  dist: number;
  /** Largo del destello; 0 = rayo completo fijo. */
  streak: number;
  speed: number;
  travelled: number;
  life: number;
  max: number;
  width: number;
  opacity: number;
  color: THREE.Color;
  onArrive?: () => void;
}

const UP = new THREE.Vector3(0, 0, 1);
const MAX = 96;

/**
 * Todas las trazadoras se dibujan en una sola llamada (un InstancedMesh). Son aditivas: la opacidad se
 * aplica multiplicando el color de cada copia, que da exactamente el mismo resultado.
 */
export class Tracers {
  private list: Tracer[] = [];
  private mesh: THREE.InstancedMesh;
  private m = new THREE.Matrix4();
  private s = new THREE.Vector3();
  private p = new THREE.Vector3();
  private c = new THREE.Color();

  constructor(scene: THREE.Scene) {
    // cilindro unitario a lo largo de +Z, con la base en el origen
    const geo = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true);
    geo.rotateX(Math.PI / 2);
    geo.translate(0, 0, 0.5);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.setColorAt(0, this.c.setRGB(0, 0, 0)); // crea el búfer de colores por copia
    this.mesh.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.name = "trazadoras";
    scene.add(this.mesh);
  }

  /** `onArrive` se llama cuando el proyectil llega al impacto (enseguida si el rayo es instantáneo). */
  add(from: THREE.Vector3, to: THREE.Vector3, fx: WeaponFx, onArrive?: () => void) {
    const dir = to.clone().sub(from);
    const dist = dir.length();
    if (dist < 0.05) { onArrive?.(); return; }
    dir.divideScalar(dist);
    const color = fx.energy ? fx.color : 0xffe2a8;
    const moving = (streak: number, speed: number, width: number, opacity: number, c = color, arrive = onArrive) =>
      this.push({ from, dir, dist, streak: Math.min(streak, dist), speed, width, opacity, color: c, life: dist / speed + 0.02, onArrive: arrive });
    const fixed = (life: number, width: number, opacity: number, c = color) =>
      this.push({ from, dir, dist, streak: 0, speed: 0, width, opacity, color: c, life });
    switch (fx.tracer) {
      case "bullet": moving(9, 320, fx.width, 0.9); break;
      case "pellet": moving(3.5, 210, fx.width, 0.75); break;
      case "vapor":
        moving(14, 520, fx.width, 1);
        fixed(0.75, 0.016, 0.3, 0xdde6f0);
        break;
      case "bolt":
        moving(4.5, 150, fx.width, 1);
        moving(1.2, 150, fx.width * 0.45, 1, 0xffffff, undefined); // núcleo blanco
        break;
      case "beam":
        fixed(0.16, fx.width, 0.85);
        onArrive?.();
        break;
      case "rail":
        fixed(0.7, fx.width, 0.7);
        fixed(0.35, fx.width * 0.35, 1, 0xffffff);
        onArrive?.();
        break;
    }
  }

  private push(o: { from: THREE.Vector3; dir: THREE.Vector3; dist: number; streak: number; speed: number; width: number; opacity: number; color: number; life: number; onArrive?: () => void }) {
    if (this.list.length >= MAX) this.remove(0);
    this.list.push({
      from: o.from.clone(), dir: o.dir.clone(), quat: new THREE.Quaternion().setFromUnitVectors(UP, o.dir), dist: o.dist,
      streak: o.streak, speed: o.speed, travelled: 0, life: o.life, max: o.life, width: o.width, opacity: o.opacity,
      color: new THREE.Color(o.color), onArrive: o.onArrive,
    });
  }

  private remove(i: number) {
    this.list[i].onArrive?.();
    this.list.splice(i, 1);
  }

  update(dt: number) {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const t = this.list[i];
      t.life -= dt;
      if (t.streak > 0) {
        t.travelled += t.speed * dt;
        if (t.travelled + t.streak >= t.dist && t.onArrive) { const f = t.onArrive; t.onArrive = undefined; f(); }
        if (t.travelled >= t.dist) { this.remove(i); continue; }
      } else if (t.life <= 0) { this.remove(i); continue; }
    }
    this.list.forEach((t, i) => {
      let opacity = t.opacity;
      if (t.streak > 0) {
        const head = Math.min(t.dist, t.travelled + t.streak);
        const tail = Math.max(0, head - t.streak);
        this.p.copy(t.from).addScaledVector(t.dir, tail);
        this.s.set(t.width, t.width, Math.max(0.01, head - tail));
      } else {
        const k = t.life / t.max;
        this.p.copy(t.from);
        this.s.set(t.width * (0.35 + 0.65 * k), t.width * (0.35 + 0.65 * k), t.dist);
        opacity *= k;
      }
      this.mesh.setMatrixAt(i, this.m.compose(this.p, t.quat, this.s));
      this.mesh.setColorAt(i, this.c.copy(t.color).multiplyScalar(opacity));
    });
    this.mesh.count = this.list.length;
    this.mesh.visible = this.list.length > 0;
    if (this.list.length) {
      this.mesh.instanceMatrix.needsUpdate = true;
      this.mesh.instanceColor!.needsUpdate = true;
    }
  }
}
