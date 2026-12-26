// Arma en primera persona (Kestrel AR-7, diseño original), la hoja de energía y efectos de disparo.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { bulletHoleSprite, flashSprite, softSprite } from "./textures";
import { ParticlePool } from "./billboards";
import type { Agarre, Brazos } from "./brazos";
import type { Carrera } from "./carreras";
import { HOJA_SLOT } from "../../shared/src/weapons";
import { Estela, type Filo } from "./filo";
import { ATAQUES, corte, curvasDe, NM, REPOSO as MANO_REPOSO, type Ataque } from "./golpes";
import { RELOJ } from "./halos";

const gunmetal = () => new THREE.MeshStandardMaterial({ color: 0x2a2e33, metalness: 0.85, roughness: 0.36 });
const polymerTan = () => new THREE.MeshStandardMaterial({ color: 0x8a7a5e, metalness: 0, roughness: 0.72 });
const polymerDark = () => new THREE.MeshStandardMaterial({ color: 0x1c1f23, metalness: 0.05, roughness: 0.68 });
const brass = () => new THREE.MeshStandardMaterial({ color: 0xc9953f, metalness: 1, roughness: 0.28 });

function rbox(w: number, h: number, d: number, r: number, mat: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2.1, h / 2.1, d / 2.1)), mat);
  m.position.set(x, y, z);
  return m;
}

/** Modelo del rifle. Mira hacia -Z; el origen está en la empuñadura. */
export function buildKestrel(): { group: THREE.Group; muzzle: THREE.Object3D; ejector: THREE.Object3D; reticle: THREE.Mesh } {
  const g = new THREE.Group();
  const gm = gunmetal(), tan = polymerTan(), dk = polymerDark(), br = brass();

  // Cajón de mecanismos
  g.add(rbox(0.062, 0.085, 0.3, 0.012, gm, 0, 0.045, -0.06));
  // Riel superior con dientes
  g.add(rbox(0.04, 0.012, 0.36, 0.003, gm, 0, 0.094, -0.1));
  const tooth = new THREE.BoxGeometry(0.044, 0.008, 0.007);
  const teeth = new THREE.InstancedMesh(tooth, gm, 22);
  const m4 = new THREE.Matrix4();
  for (let i = 0; i < 22; i++) { m4.makeTranslation(0, 0.103, 0.07 - i * 0.016); teeth.setMatrixAt(i, m4); }
  g.add(teeth);
  // Guardamanos de polímero con ranuras de ventilación
  g.add(rbox(0.07, 0.074, 0.27, 0.014, tan, 0, 0.04, -0.34));
  for (let i = 0; i < 5; i++) {
    for (const s of [-1, 1]) {
      g.add(rbox(0.006, 0.02, 0.032, 0.003, dk, s * 0.035, 0.04, -0.25 - i * 0.045));
    }
  }
  // Cañón y bocacha con ranuras
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.2, 14), gm);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.048, -0.56);
  g.add(barrel);
  const brake = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.06, 14), gm);
  brake.rotation.x = Math.PI / 2;
  brake.position.set(0, 0.048, -0.67);
  g.add(brake);
  for (const s of [-1, 1]) g.add(rbox(0.004, 0.012, 0.03, 0.002, dk, s * 0.018, 0.048, -0.67));
  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.048, -0.71);
  g.add(muzzle);
  // Empuñadura inclinada
  const grip = rbox(0.034, 0.11, 0.045, 0.01, dk, 0, -0.04, 0.03);
  grip.rotation.x = 0.28;
  g.add(grip);
  // Guardamonte
  const guard = new THREE.Mesh(new THREE.TorusGeometry(0.03, 0.005, 6, 16, Math.PI), gm);
  guard.rotation.set(0, Math.PI / 2, Math.PI);
  guard.position.set(0, 0.005, -0.03);
  g.add(guard);
  // Cargador curvo con ventana de balas
  const mag = new THREE.Group();
  mag.add(rbox(0.032, 0.13, 0.062, 0.008, dk, 0, -0.06, 0));
  mag.add(rbox(0.034, 0.1, 0.012, 0.003, new THREE.MeshStandardMaterial({ color: 0x3a3226, roughness: 0.2, metalness: 0, transparent: true, opacity: 0.55 }), 0, -0.05, -0.026));
  for (let i = 0; i < 5; i++) {
    const round = new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.0055, 0.028, 8), br);
    round.rotation.z = Math.PI / 2;
    round.position.set(0, -0.012 - i * 0.018, -0.022);
    mag.add(round);
  }
  mag.position.set(0, 0.0, -0.13);
  mag.rotation.x = -0.14;
  g.add(mag);
  // Culata ajustable
  g.add(rbox(0.05, 0.075, 0.2, 0.014, tan, 0, 0.035, 0.18));
  g.add(rbox(0.054, 0.09, 0.025, 0.008, dk, 0, 0.03, 0.29));
  const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.14, 12), gm);
  tube.rotation.x = Math.PI / 2;
  tube.position.set(0, 0.06, 0.12);
  g.add(tube);
  // Palanca de carga y ventana de expulsión
  g.add(rbox(0.012, 0.012, 0.03, 0.003, gm, 0.034, 0.07, 0.06));
  g.add(rbox(0.004, 0.022, 0.06, 0.002, new THREE.MeshStandardMaterial({ color: 0x0c0d0f, roughness: 0.9 }), 0.032, 0.055, -0.07));
  const ejector = new THREE.Object3D();
  ejector.position.set(0.04, 0.06, -0.07);
  g.add(ejector);
  // Mira holográfica
  g.add(rbox(0.05, 0.016, 0.075, 0.004, gm, 0, 0.115, -0.02));
  for (const s of [-1, 1]) g.add(rbox(0.006, 0.055, 0.06, 0.003, gm, s * 0.026, 0.148, -0.02));
  g.add(rbox(0.058, 0.008, 0.06, 0.003, gm, 0, 0.178, -0.02));
  const glass = new THREE.Mesh(
    new THREE.PlaneGeometry(0.046, 0.05),
    new THREE.MeshPhysicalMaterial({ color: 0x9fd8ff, transparent: true, opacity: 0.18, roughness: 0.05, metalness: 0, depthWrite: false }),
  );
  glass.position.set(0, 0.148, -0.035);
  g.add(glass);
  const reticle = new THREE.Mesh(
    new THREE.RingGeometry(0.0028, 0.0042, 20),
    new THREE.MeshBasicMaterial({ color: 0xff3a2a, transparent: true, opacity: 0.95, depthWrite: false }),
  );
  reticle.position.set(0, 0.148, -0.034);
  g.add(reticle);
  // Linterna táctica bajo el guardamanos
  const torch = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.016, 0.07, 12), dk);
  torch.rotation.x = Math.PI / 2;
  torch.position.set(0.042, 0.02, -0.42);
  g.add(torch);
  return { group: g, muzzle, ejector, reticle };
}

/** Efectos de disparo en el mundo: casquillos, agujeros de bala, chispas y polvo. */
// Todo se dibuja en pocas llamadas: los agujeros y los casquillos son un InstancedMesh cada uno, y las
// partículas, dos grupos (brillo aditivo y polvo/humo/sangre) en vez de un Sprite por chispa.
export class ShotEffects {
  private shells: { pos: THREE.Vector3; rot: THREE.Euler; vel: THREE.Vector3; spin: THREE.Vector3; life: number; floor: number }[] = [];
  private shellMesh: THREE.InstancedMesh;
  private decalMesh: THREE.InstancedMesh;
  private decalIdx = 0;
  private decalCount = 0;
  private glow: ParticlePool;
  private dust: ParticlePool;
  private tmp = new THREE.Object3D();
  private v = new THREE.Vector3();

  constructor(scene: THREE.Scene, private maxDecals = 60) {
    const holeMat = new THREE.MeshBasicMaterial({
      map: bulletHoleSprite(), transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -4,
    });
    this.decalMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.09, 0.09), holeMat, maxDecals);
    this.decalMesh.count = 0;
    this.decalMesh.frustumCulled = false;
    this.decalMesh.name = "agujeros";
    scene.add(this.decalMesh);
    this.shellMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.0055, 0.0055, 0.025, 8), brass(), 30);
    this.shellMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.shellMesh.count = 0;
    this.shellMesh.frustumCulled = false;
    this.shellMesh.name = "casquillos";
    scene.add(this.shellMesh);
    const tex = softSprite("rgba(255,255,255,1)");
    this.glow = new ParticlePool(tex, true, 320);
    this.dust = new ParticlePool(tex, false, 240);
    scene.add(this.glow.mesh, this.dust.mesh);
  }

  ejectShell(pos: THREE.Vector3, right: THREE.Vector3, up: THREE.Vector3, floor: number) {
    if (this.shells.length >= 30) this.shells.shift();
    const vel = right.clone().multiplyScalar(1.6 + Math.random() * 0.8).add(up.clone().multiplyScalar(1.4 + Math.random() * 0.6));
    this.shells.push({ pos: pos.clone(), rot: new THREE.Euler(), vel, spin: new THREE.Vector3(Math.random() * 20, Math.random() * 20, Math.random() * 20), life: 2.5, floor });
  }

  /**
   * Impacto en el escenario. Depende del arma: las balas dejan agujero, chispas y polvo (más grande
   * cuanto más potente el arma); las de energía dejan una quemadura que brilla y chispas de su color.
   */
  impact(point: THREE.Vector3, normal: THREE.Vector3, kind: string | null, fx?: { energy: boolean; color: number; impact: number }) {
    const k = fx?.impact ?? 1;
    const energy = !!fx?.energy;
    // Marca en la superficie (no en el suelo abierto ni en personajes)
    if (kind && kind !== "ground" && kind !== "player") {
      const d = this.tmp;
      d.position.copy(point).addScaledVector(normal, 0.004);
      d.rotation.set(0, 0, 0);
      d.lookAt(this.v.copy(point).add(normal));
      d.rotateZ(Math.random() * Math.PI * 2);
      d.scale.setScalar((energy ? 1.8 : 1) * (0.7 + 0.5 * k));
      d.updateMatrix();
      this.decalMesh.setMatrixAt(this.decalIdx, d.matrix);
      this.decalIdx = (this.decalIdx + 1) % this.maxDecals;
      this.decalCount = Math.min(this.maxDecals, this.decalCount + 1);
      this.decalMesh.count = this.decalCount;
      this.decalMesh.instanceMatrix.needsUpdate = true;
    }
    const v = this.v;
    if (energy) {
      // Resplandor que se apaga y chispas del color del arma
      this.glow.spawn(v.copy(point).addScaledVector(normal, 0.03), ZERO, 0.35 + 0.15 * k, 0.5 * k, -1.5, 0, 0.9 * DUST_A, fx!.color);
      for (let i = 0; i < Math.round(7 * k); i++) {
        v.copy(normal).multiplyScalar(1.5 + Math.random() * 3).add(rnd(-0.5, 0.5, -0.3, 0.7, -0.5, 0.5).multiplyScalar(5));
        this.glow.spawn(point, v, 0.18 + Math.random() * 0.2, 0.07, 0, 5, 1, fx!.color, false);
      }
      return;
    }
    // Chispas en metal, polvo en hormigón/roca
    const isMetal = kind === "metal";
    const sparks = Math.round((isMetal ? 10 : 4) * Math.min(2, k));
    for (let i = 0; i < sparks; i++) {
      v.copy(normal).multiplyScalar(2 + Math.random() * 3).add(rnd(-0.5, 0.5, -0.2, 0.8, -0.5, 0.5).multiplyScalar(4));
      this.glow.spawn(point, v, 0.12 + Math.random() * 0.15, 0.06, 0, 9, 1, SPARK, false);
    }
    const dustColor = kind === "ground" ? 0xb9b2a6 : kind === "wood" || kind === "crate" ? 0x8a6a48 : 0xb8b4ac;
    for (let i = 0; i < Math.round(3 * k); i++) {
      v.copy(normal).multiplyScalar((0.6 + Math.random()) * Math.sqrt(k)).add(this.tmp.position.set((Math.random() - 0.5) * 0.6, 0.3, (Math.random() - 0.5) * 0.6));
      this.dust.spawn(point, v, 0.5 + Math.random() * 0.4 * k, 0.18 * Math.sqrt(k), 0.9, 0.6, 0.6 * DUST_A, dustColor);
    }
  }

  /** Humo que sale del cañón después de un disparo potente. */
  muzzleSmoke(pos: THREE.Vector3, dir: THREE.Vector3, count: number) {
    for (let i = 0; i < count; i++) {
      const v = this.v.copy(dir).multiplyScalar(1.5 + Math.random() * 2.5).add(rnd(-0.25, 0.25, 0.25, 0.55, -0.25, 0.25));
      this.dust.spawn(pos, v, 0.7 + Math.random() * 0.5, 0.12, 1.8, -0.2, 0.4 * DUST_A, 0xcfd2d6);
    }
  }

  /** Explosión de un proyectil: destello, bola de fuego o de plasma, chispas y humo. */
  explosion(point: THREE.Vector3, radius: number, fx: { energy: boolean; color: number }) {
    const hot = fx.energy ? fx.color : 0xffb060;
    this.glow.spawn(point, ZERO, 0.12, radius * 0.9, 6, 0, DUST_A, 0xffffff);
    for (let i = 0; i < 7; i++) {
      const v = rnd(-0.5, 0.5, 0, 0.8, -0.5, 0.5).multiplyScalar(radius * 1.4);
      this.glow.spawn(point, v, 0.3 + Math.random() * 0.25, radius * 0.45, 2.2, -1, 0.95 * DUST_A, hot);
    }
    for (let i = 0; i < 26; i++) {
      const v = rnd(-0.5, 0.5, 0, 0.9, -0.5, 0.5).normalize().multiplyScalar(radius * (2 + Math.random() * 4));
      this.glow.spawn(point, v, 0.35 + Math.random() * 0.5, 0.09, 0, 9, 1, hot, false);
    }
    if (!fx.energy) for (let i = 0; i < 8; i++) {
      const v = rnd(-0.5, 0.5, 0.5, 1.5, -0.5, 0.5).multiplyScalar(radius * 0.5);
      this.dust.spawn(point, v, 1.4 + Math.random() * 1.2, radius * 0.35, 0.9, -0.3, 0.6 * DUST_A, 0x3a3836);
    }
  }

  /** Estela de un proyectil en vuelo (humo del cohete o brillo del plasma). */
  trail(point: THREE.Vector3, fx: { energy: boolean; color: number }) {
    const v = rnd(-0.15, 0.15, 0.2, 0.2, -0.15, 0.15);
    if (fx.energy) this.glow.spawn(point, v, 0.25, 0.22, -1, 0, 0.6 * DUST_A, fx.color);
    else this.dust.spawn(point, v, 0.9, 0.18, 1.6, 0, 0.45 * DUST_A, 0xb8b4ae);
  }

  /** Salpicadura al acertarle a un jugador. */
  bodyHit(point: THREE.Vector3, headshot: boolean) {
    for (let i = 0; i < (headshot ? 7 : 4); i++) {
      const v = rnd(-0.5, 0.5, 0, 0.8, -0.5, 0.5).multiplyScalar(2.2);
      this.dust.spawn(point, v, 0.3 + Math.random() * 0.2, 0.1, 1.2, 5, 0.8 * DUST_A, headshot ? 0xff5a4a : 0xb02a22);
    }
  }

  update(dt: number) {
    const t = this.tmp;
    for (let i = this.shells.length - 1; i >= 0; i--) {
      const s = this.shells[i];
      s.life -= dt;
      if (s.life <= 0) { this.shells.splice(i, 1); continue; }
      s.vel.y -= 9.8 * dt;
      s.pos.addScaledVector(s.vel, dt);
      s.rot.x += s.spin.x * dt; s.rot.y += s.spin.y * dt; s.rot.z += s.spin.z * dt;
      if (s.pos.y < s.floor + 0.006) {
        s.pos.y = s.floor + 0.006;
        s.vel.multiplyScalar(0.35); s.vel.y = Math.abs(s.vel.y) * 0.3; s.spin.multiplyScalar(0.5);
      }
    }
    this.shells.forEach((s, i) => {
      t.position.copy(s.pos); t.rotation.copy(s.rot); t.scale.setScalar(1); t.updateMatrix();
      this.shellMesh.setMatrixAt(i, t.matrix);
    });
    this.shellMesh.count = this.shells.length;
    this.shellMesh.visible = this.shells.length > 0;
    if (this.shells.length) this.shellMesh.instanceMatrix.needsUpdate = true;
    this.glow.update(dt);
    this.dust.update(dt);
  }
}

const ZERO = new THREE.Vector3();
/** Color de las chispas de las balas. */
const SPARK = 0xffdc96;
/** La textura de polvo de antes era blanca al 80 %: se mantiene el mismo aspecto. */
const DUST_A = 0.8;
const rndV = new THREE.Vector3();
/** Vector al azar dentro de una caja (reutilizado: usarlo enseguida). */
function rnd(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): THREE.Vector3 {
  return rndV.set(x0 + Math.random() * (x1 - x0), y0 + Math.random() * (y1 - y0), z0 + Math.random() * (z1 - z0));
}

const mArma = new THREE.Matrix4();
/** Giro del arma en reposo: se ve un poco su costado. */
const YAW = 0.32, ROLL = -0.07, PITCH = -0.06;

// ---------- La hoja en la mano derecha ----------
/** Una postura: centro del puño, hacia dónde va la punta, hacia dónde mira la palma y de dónde viene el codo (espacio de la cámara). */
interface Postura { p: THREE.Vector3; punta: THREE.Vector3; palma: THREE.Vector3; codo: THREE.Vector3 }
const pos = (p: number[], punta: number[], palma: number[], codo: number[]): Postura => ({ p: new THREE.Vector3(...p), punta: new THREE.Vector3(...punta).normalize(), palma: new THREE.Vector3(...palma).normalize(), codo: new THREE.Vector3(...codo) });
const REPOSO = pos(...MANO_REPOSO);
/** Corriendo: al hombro, la hoja sale por arriba a la derecha. */
const HOMBRO = pos([0.37, -0.23, -0.47], [0.26, 0.6, 0.76], [-0.3, 0.7, -0.65], [0.42, -0.48, -0.42]);
const rampa = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const hP = new THREE.Vector3(), hC = new THREE.Vector3(), hQ = new THREE.Quaternion(), gP = new THREE.Vector3(), gC = new THREE.Vector3(), gQ = new THREE.Quaternion(), hG = new THREE.Quaternion(), hE = new THREE.Euler(), hA = new THREE.Vector3(), hB = new THREE.Vector3();

/** Arma en primera persona: balanceo al caminar, inercia, retroceso, recarga, cambio de arma y fogonazo. */
export class ViewWeapon {
  readonly root = new THREE.Group(); // colgado de la cámara
  private slots: ({ group: THREE.Group; muzzle: THREE.Object3D; ejector: THREE.Object3D; base: THREE.Vector3; kick: number; agarre?: Agarre } | null)[] = [null, null];
  /** Segundos que lleva recargando (-1 si no). */
  private recargaT = -1;
  /** Brazos del dios elegido: se dibujan junto al arma y la siguen. */
  readonly manos = new THREE.Group();
  private brazos: Brazos | null = null;
  private filo: Filo | null = null;
  private estela: Estela | null = null;
  private giros = new Map<Postura, THREE.Quaternion>();
  /** Ataque en curso y por dónde va (0..1). */
  private ataque: Ataque | null = null;
  private golpeT = 0;
  /** Postura de la mano en el último cuadro: si se encadena otro golpe, se parte de ella. */
  private antes = { p: new THREE.Vector3(), q: new THREE.Quaternion(), c: new THREE.Vector3() };
  private encadena = false; private dP = new THREE.Vector3(); private dQ = new THREE.Quaternion(); private dC = new THREE.Vector3();
  private mano = new Float32Array(NM);
  private current = 0;
  private flash: THREE.Group;
  private flashLight: THREE.PointLight;
  private flashMat!: THREE.MeshBasicMaterial;
  private flashTime = 0;
  private adsT = 0;
  private sprintT = 0;
  private slideT = 0;
  private recoil = 0;
  private bobT = 0;
  private sway = new THREE.Vector2();
  private reloadT = 0;
  private switchT = 0;
  private aimT = 0;

  constructor() {
    // Fogonazo: tres planos cruzados con brillo aditivo
    this.flash = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({ map: flashSprite(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const p1 = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.16), mat);
    const p2 = new THREE.Mesh(new THREE.PlaneGeometry(0.08, 0.22), mat);
    p2.rotation.y = Math.PI / 2;
    p2.position.z = -0.08;
    const p3 = p2.clone();
    p3.rotation.set(Math.PI / 2, 0, Math.PI / 2);
    this.flashMat = mat;
    this.flash.add(p1, p2, p3);
    this.flash.visible = false;
    this.flashLight = new THREE.PointLight(0xffb05a, 0, 6, 2);
  }

  /** Cambia los brazos que sostienen las armas (antes de poner las armas en sus ranuras). */
  setBrazos(b: Brazos | null) {
    if (this.brazos === b) return;
    this.manos.clear();
    this.brazos = b; this.filo = null; this.estela = null;
    if (b) this.manos.add(b.group);
  }

  /** Pone la hoja del dios en su ranura (después de `setBrazos`). */
  async setHoja(id: string) {
    const b = this.brazos, f = await b?.preparaHoja(id);
    if (!b || !f || this.brazos !== b) return;
    this.filo = f; this.ataque = null; this.giros.clear();
    for (const p of [REPOSO, HOMBRO]) this.giros.set(p, b.giro(p.punta, p.palma));
    this.estela = new Estela(f.color); this.manos.add(this.estela.malla);
    if (this.current === HOJA_SLOT) this.attachFlash();
  }

  /**
   * Coloca un modelo de arma (normalizado: cañón hacia -Z, centrado, tamaño real) en una ranura.
   * La posición se calcula con su tamaño para que cualquier arma quede bien encuadrada.
   */
  setSlotModel(slot: number, model: THREE.Object3D, anchors: { size: THREE.Vector3; box: THREE.Box3; muzzle: THREE.Vector3; ejector: THREE.Vector3 }) {
    const old = this.slots[slot];
    if (old) this.root.remove(old.group);
    model.traverse((o) => { o.castShadow = false; o.receiveShadow = false; });
    const group = new THREE.Group();
    group.add(model);
    const muzzle = new THREE.Object3D();
    muzzle.position.copy(anchors.muzzle);
    const ejector = new THREE.Object3D();
    ejector.position.copy(anchors.ejector);
    group.add(muzzle, ejector);
    const len = anchors.size.z, agarre = this.brazos?.agarre(model);
    // Encuadre: la parte trasera del arma cerca de la cámara, el borde superior un poco por debajo
    // del centro de la pantalla y girada unos grados hacia dentro para que se vea su costado. Queda lo
    // bastante lejos para que se vean las dos manos.
    const base = new THREE.Vector3(0.15, -0.05 - anchors.box.max.y, -(0.16 + len / 2));
    group.visible = slot === this.current;
    this.root.add(group);
    this.slots[slot] = { group, muzzle, ejector, base, kick: len > 1.05 ? 0.1 : 0.06, agarre };
    if (slot === this.current) this.attachFlash();
  }

  private active() { return this.current === HOJA_SLOT ? null : this.slots[this.current] ?? this.slots[0] ?? this.slots[1]; }

  private attachFlash() {
    const a = this.active(), l = this.flashLight, f = this.current === HOJA_SLOT ? this.filo : null;
    // la misma luz sirve de fogonazo y de resplandor de la hoja: si cambiara cuántas luces hay, se recompilarían los shaders
    if (f) { this.flashTime = 0; this.flash.visible = false; f.grupo.add(l); l.position.copy(f.luz); l.color.set(f.color); l.distance = 1.4; }
    if (!a) return;
    a.muzzle.add(this.flash);
    a.muzzle.add(l); l.position.set(0, 0, 0); l.distance = 6;
  }

  setWeapon(index: number) {
    if (index === this.current) return;
    this.current = index;
    this.switchT = 1; // el arma sube desde abajo
    this.ataque = null; this.estela?.corta();
    this.slots.forEach((s, i) => { if (s) s.group.visible = i === index; });
    this.attachFlash();
  }

  muzzleWorld(): THREE.Vector3 {
    const a = this.active();
    return a ? a.muzzle.getWorldPosition(new THREE.Vector3()) : this.root.getWorldPosition(new THREE.Vector3());
  }
  ejectorWorld(): THREE.Vector3 {
    const a = this.active();
    return a ? a.ejector.getWorldPosition(new THREE.Vector3()) : this.root.getWorldPosition(new THREE.Vector3());
  }

  /** Fogonazo y golpe del arma, según su perfil de efectos. */
  fire(fx: { flashSize: number; flashLight: number; flashTime: number; color: number; kick: number; energy: boolean }) {
    this.recoil = Math.min(2.2, fx.kick);
    if (fx.flashSize <= 0) return;
    this.flashTime = fx.flashTime;
    this.flash.visible = true;
    this.flash.rotation.z = Math.random() * Math.PI;
    this.flash.scale.setScalar(fx.flashSize * (0.8 + Math.random() * 0.5));
    this.flashMat.color.set(fx.energy ? fx.color : 0xffffff);
    this.flashLight.color.set(fx.energy ? fx.color : 0xffb05a);
    this.flashLight.intensity = fx.flashLight;
  }

  /** Manera de correr con la hoja (`null`: la de siempre). */
  estilo(c: Carrera | null) { this.carrera = c; }
  private carrera: Carrera | null = null;
  /** Ataque `n` con la hoja (los de `GOLPES`, en el mismo orden). */
  swing(n: number) { this.attack(ATAQUES[n] ?? ATAQUES[0]); }
  attack(a: Ataque) {
    this.encadena = !!this.ataque;
    if (this.encadena) { this.dP.copy(this.antes.p); this.dQ.copy(this.antes.q); this.dC.copy(this.antes.c); }
    this.ataque = a; this.golpeT = 0;
  }

  update(dt: number, opts: { speed: number; onGround: boolean; lookDX: number; lookDY: number; reloading: boolean; visible: boolean; aiming: boolean; ads?: boolean; sprinting?: boolean; sliding?: number; reloadSeconds?: number }) {
    const a = this.active();
    this.recargaT = opts.reloading ? Math.max(0, this.recargaT) + dt : -1;
    // Con la mira telescópica el arma se aparta (se ve la mira a pantalla completa)
    this.aimT += ((opts.aiming ? 1 : 0) - this.aimT) * Math.min(1, dt * 14);
    this.root.visible = this.manos.visible = opts.visible && this.aimT < 0.9;
    // Apuntar sin mira telescópica: el arma se centra y se acerca; al correr se baja y se cruza
    this.adsT += ((opts.ads ? 1 : 0) - this.adsT) * Math.min(1, dt * 12);
    this.sprintT += ((opts.sprinting ? 1 : 0) - this.sprintT) * Math.min(1, dt * 8);
    this.slideT = opts.sliding ?? 0;
    const moving = opts.onGround ? Math.min(1, opts.speed / 7) : 0;
    this.bobT += dt * (6 + moving * 5) * (moving > 0.05 ? 1 : 0.2);
    const bobAmp = 0.012 * (1 - this.adsT * 0.75) * (1 + this.sprintT * 0.8);
    const bobX = Math.sin(this.bobT) * bobAmp * moving;
    const bobY = Math.abs(Math.cos(this.bobT)) * bobAmp * moving;
    this.sway.x += (-opts.lookDX * 0.02 - this.sway.x) * Math.min(1, dt * 10);
    this.sway.y += (opts.lookDY * 0.02 - this.sway.y) * Math.min(1, dt * 10);
    this.sway.clampScalar(-0.03, 0.03);
    this.reloadT += ((opts.reloading ? 1 : 0) - this.reloadT) * Math.min(1, dt * 8);
    this.switchT = Math.max(0, this.switchT - dt * 2.8);
    this.recoil = Math.max(0, this.recoil - dt * 9);
    if (this.current === HOJA_SLOT) this.lleva(dt, moving, bobX, bobY, opts.onGround);
    if (!a) return;
    const k = this.recoil;
    const b = a.base;
    const ads = this.adsT, run = this.sprintT;
    // Al correr el arma se mece al ritmo de los pasos: de lado a lado, arriba y abajo y girando un poco
    // (un ciclo de bobT son dos pasos). Al deslizarse se ladea y baja.
    const sb = this.sprintT * moving;
    const sw = Math.sin(this.bobT), up = Math.abs(Math.cos(this.bobT));
    const runX = sw * 0.03 * sb, runY = (up - 0.6) * 0.035 * sb;
    const runPitch = (up - 0.6) * 0.07 * sb, runYaw = sw * 0.06 * sb, runRoll = sw * 0.1 * sb;
    const sl = this.slideT;
    this.root.position.set(
      b.x * (1 - this.aimT) * (1 - ads * 0.92) + bobX + this.sway.x - this.reloadT * 0.05 + run * 0.03 + runX - sl * 0.025,
      b.y - bobY + this.sway.y - this.reloadT * 0.01 - this.switchT * 0.25 - this.aimT * 0.1 + (opts.onGround ? 0 : -0.015) + ads * 0.022 - run * 0.05 + runY - sl * 0.035,
      b.z + Math.min(1.4, k) * 0.045 + ads * 0.05,
    );
    const aimK = (1 - this.aimT) * (1 - ads * 0.9);
    this.root.rotation.set(
      k * a.kick * (1 - ads * 0.4) + this.reloadT * 0.3 - this.switchT * 0.8 + PITCH * aimK - run * 0.18 + runPitch + sl * 0.05,
      this.sway.x * 1.5 + YAW * aimK + run * 0.5 + runYaw,
      this.reloadT * -0.4 + bobX * 2 + ROLL * aimK - run * 0.25 + runRoll + sl * 0.35 * (1 - ads * 0.7),
    );

    this.sostiene(a, this.recargaT < 0 ? -1 : Math.min(1, this.recargaT / (opts.reloadSeconds ?? 1.5)));
    this.flashTime -= dt;
    if (this.flashTime <= 0) {
      this.flash.visible = false;
      this.flashLight.intensity = 0;
    }
  }

  /** La hoja en este cuadro: en reposo, al hombro si corre, o en pleno golpe. */
  private lleva(dt: number, moving: number, bobX: number, bobY: number, enSuelo: boolean) {
    const f = this.filo, b = this.brazos;
    this.manos.visible = this.root.visible && !!f;
    if (!f || !b || !this.manos.visible) return;
    RELOJ.value = (performance.now() / 1000) % 3600;
    const giro = (p: Postura) => this.giros.get(p)!;
    if (this.ataque && (this.golpeT += dt / this.ataque.dura) >= 1) this.ataque = null;
    const g = this.ataque, t = this.golpeT, w = g ? rampa(0, 0.12, t) * (1 - rampa(0.85, 1, t)) : 0;
    // corriendo, el brazo se mece con los pasos; quieto, respira
    const run = rampa(0, 1, this.sprintT), s = Math.sin(this.bobT), sube = Math.abs(Math.cos(this.bobT)), paso = run * moving, aire = Math.sin(RELOJ.value * 1.5) * (1 - moving);
    if (this.carrera && run > 0) {
      const [p, h, m, c] = this.carrera.mano(s, 2 * sube * sube * (moving > 0.05 ? 1 : 0)); b.giro(hA.fromArray(h).normalize(), hB.fromArray(m).normalize(), gQ);
      hP.lerpVectors(REPOSO.p, gP.fromArray(p), run); hC.lerpVectors(REPOSO.codo, gC.fromArray(c), run); hQ.slerpQuaternions(giro(REPOSO), gQ, run);
    } else { hP.lerpVectors(REPOSO.p, HOMBRO.p, run); hC.lerpVectors(REPOSO.codo, HOMBRO.codo, run); hQ.slerpQuaternions(giro(REPOSO), giro(HOMBRO), run); }
    if (w > 0) {
      const m = curvasDe(g!).mano.en(t, this.mano);
      gP.fromArray(m, 0); gC.fromArray(m, 9); b.giro(hA.fromArray(m, 3).normalize(), hB.fromArray(m, 6).normalize(), gQ);
      hP.lerp(gP, w); hC.lerp(gC, w); hQ.slerp(gQ, w);
    }
    if (g && this.encadena) { const k = rampa(0, 0.2, t); hP.lerpVectors(this.dP, hP, k); hC.lerpVectors(this.dC, hC, k); hQ.slerpQuaternions(this.dQ, gQ.copy(hQ), k); }
    this.antes.p.copy(hP); this.antes.q.copy(hQ); this.antes.c.copy(hC);
    const q = 1 - w * 0.8, baja = this.switchT * this.switchT, sl = this.slideT * (1 - w);
    hA.set((bobX * 1.3 + s * 0.02 * paso) * q + this.sway.x * 1.4 - sl * 0.03, (-bobY * 1.2 + (sube - 0.6) * 0.045 * paso + aire * 0.005) * q + this.sway.y * 1.4 - baja * 0.3 - (enSuelo ? 0 : 0.015) - sl * 0.04, (sube - 0.6) * 0.03 * paso);
    hP.add(hA); hC.add(hA);
    hQ.premultiply(hG.setFromEuler(hE.set(this.sway.y * 1.6 + (aire * 0.012 + (sube - 0.6) * 0.1 * paso) * q - baja * 0.7, this.sway.x * 1.8 + (bobX * 1.5 + s * 0.05 * paso) * q, sl * 0.3 + s * 0.05 * paso * q)));
    b.colocaHoja(hP, hQ, hC);
    // al sacarla, la energía crece desde la guarda
    const largo = Math.max(0.001, 1 - rampa(0.05, 0.75, this.switchT));
    for (const e of f.energia) e.scale.x = largo;
    this.flashLight.intensity = (f.color === 0x7dff3a ? 0.05 : 0.1) * largo * (0.9 + 0.1 * Math.sin(RELOJ.value * 21)) * (1 + 1.5 * w);
    if (this.estela && (g || this.estela.malla.visible)) {
      this.manos.updateMatrixWorld(true);
      this.estela.sigue(dt, hA.copy(f.base).lerp(f.punta, 0.35).applyMatrix4(f.grupo.matrixWorld), hB.copy(f.punta).applyMatrix4(f.grupo.matrixWorld), g ? corte(g, t) : 0);
    }
  }

  /** Lleva las manos al arma tal como quedó en este cuadro. */
  private sostiene(a: { group: THREE.Group; agarre?: Agarre }, recarga: number) {
    this.manos.visible = this.root.visible && !!a.agarre;
    if (!this.manos.visible) return;
    this.root.updateMatrix(); a.group.updateMatrix();
    mArma.multiplyMatrices(this.root.matrix, a.group.matrix);
    this.brazos!.coloca(mArma, a.agarre!, recarga);
  }
}
