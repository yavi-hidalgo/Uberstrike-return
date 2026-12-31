// Arma en primera persona, la hoja de energía y efectos de disparo.
import * as THREE from "three";
import { bulletHoleSprite, flashSprite, softSprite } from "./textures";
import { ParticlePool } from "./billboards";
import type { Agarre, Brazos } from "./brazos";
import { manoCorre } from "./carrera";
import { HOJA_SLOT } from "../../shared/src/weapons";
import { Estela, type Filo } from "./filo";
import { ATAQUES, corte, curvasDe, NM, REPOSO as MANO_REPOSO, type Ataque } from "./golpes";
import { RELOJ } from "./halos";

/** Efectos de disparo en el mundo: quemaduras, chispas y salpicaduras. */
// Todo se dibuja en pocas llamadas: las marcas de los disparos son un InstancedMesh y las
// partículas, dos grupos (brillo aditivo y sangre) en vez de un Sprite por chispa.
export class ShotEffects {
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
    const tex = softSprite("rgba(255,255,255,1)");
    this.glow = new ParticlePool(tex, true, 320);
    this.dust = new ParticlePool(tex, false, 240);
    scene.add(this.glow.mesh, this.dust.mesh);
  }

  /** Impacto en el escenario: una quemadura que brilla y chispas del color del arma, más grande cuanto más potente. */
  impact(point: THREE.Vector3, normal: THREE.Vector3, kind: string | null, fx: { color: number; impact: number }) {
    const k = fx.impact;
    // Marca en la superficie (no en el suelo abierto ni en personajes)
    if (kind && kind !== "ground" && kind !== "player") {
      const d = this.tmp;
      d.position.copy(point).addScaledVector(normal, 0.004);
      d.rotation.set(0, 0, 0);
      d.lookAt(this.v.copy(point).add(normal));
      d.rotateZ(Math.random() * Math.PI * 2);
      d.scale.setScalar(1.8 * (0.7 + 0.5 * k));
      d.updateMatrix();
      this.decalMesh.setMatrixAt(this.decalIdx, d.matrix);
      this.decalIdx = (this.decalIdx + 1) % this.maxDecals;
      this.decalCount = Math.min(this.maxDecals, this.decalCount + 1);
      this.decalMesh.count = this.decalCount;
      this.decalMesh.instanceMatrix.needsUpdate = true;
    }
    const v = this.v;
    // Resplandor que se apaga y chispas del color del arma
    this.glow.spawn(v.copy(point).addScaledVector(normal, 0.03), ZERO, 0.35 + 0.15 * k, 0.5 * k, -1.5, 0, 0.9 * DUST_A, fx.color);
    for (let i = 0; i < Math.round(7 * k); i++) {
      v.copy(normal).multiplyScalar(1.5 + Math.random() * 3).add(rnd(-0.5, 0.5, -0.3, 0.7, -0.5, 0.5).multiplyScalar(5));
      this.glow.spawn(point, v, 0.18 + Math.random() * 0.2, 0.07, 0, 5, 1, fx.color, false);
    }
  }

  /** Salpicadura al acertarle a un jugador. */
  bodyHit(point: THREE.Vector3, headshot: boolean) {
    for (let i = 0; i < (headshot ? 7 : 4); i++) {
      const v = rnd(-0.5, 0.5, 0, 0.8, -0.5, 0.5).multiplyScalar(2.2);
      this.dust.spawn(point, v, 0.3 + Math.random() * 0.2, 0.1, 1.2, 5, 0.8 * DUST_A, headshot ? 0xff5a4a : 0xb02a22);
    }
  }

  update(dt: number) {
    this.glow.update(dt);
    this.dust.update(dt);
  }
}

const ZERO = new THREE.Vector3();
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
const rampa = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const hP = new THREE.Vector3(), hC = new THREE.Vector3(), hQ = new THREE.Quaternion(), gP = new THREE.Vector3(), gC = new THREE.Vector3(), gQ = new THREE.Quaternion(), hG = new THREE.Quaternion(), hE = new THREE.Euler(), hA = new THREE.Vector3(), hB = new THREE.Vector3();

/** Arma en primera persona: balanceo al caminar, inercia, retroceso, recarga, cambio de arma y fogonazo. */
export class ViewWeapon {
  readonly root = new THREE.Group(); // colgado de la cámara
  private slots: ({ group: THREE.Group; muzzle: THREE.Object3D; base: THREE.Vector3; kick: number; agarre?: Agarre } | null)[] = [null, null];
  /** Segundos que lleva recargando (-1 si no). */
  private recargaT = -1;
  /** Brazos del dios elegido: se dibujan junto al arma y la siguen. */
  readonly manos = new THREE.Group();
  private brazos: Brazos | null = null;
  private filo: Filo | null = null;
  private estela: Estela | null = null;
  private giroReposo = new THREE.Quaternion();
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
    this.filo = f; this.ataque = null; b.giro(REPOSO.punta, REPOSO.palma, this.giroReposo);
    this.estela = new Estela(f.color); this.manos.add(this.estela.malla);
    if (this.current === HOJA_SLOT) this.attachFlash();
  }

  /**
   * Coloca un modelo de arma (normalizado: cañón hacia -Z, centrado, tamaño real) en una ranura.
   * La posición se calcula con su tamaño para que cualquier arma quede bien encuadrada.
   */
  setSlotModel(slot: number, model: THREE.Object3D, anchors: { size: THREE.Vector3; box: THREE.Box3; muzzle: THREE.Vector3 }) {
    const old = this.slots[slot];
    if (old) this.root.remove(old.group);
    model.traverse((o) => { o.castShadow = false; o.receiveShadow = false; });
    const group = new THREE.Group();
    group.add(model);
    const muzzle = new THREE.Object3D();
    muzzle.position.copy(anchors.muzzle);
    group.add(muzzle);
    const len = anchors.size.z, agarre = this.brazos?.agarre(model);
    // Encuadre: la parte trasera del arma cerca de la cámara, el borde superior un poco por debajo
    // del centro de la pantalla y girada unos grados hacia dentro para que se vea su costado. Queda lo
    // bastante lejos para que se vean las dos manos.
    const base = new THREE.Vector3(0.15, -0.05 - anchors.box.max.y, -(0.16 + len / 2));
    group.visible = slot === this.current;
    this.root.add(group);
    this.slots[slot] = { group, muzzle, base, kick: len > 1.05 ? 0.1 : 0.06, agarre };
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

  /** Retroceso del arma en este cuadro (0 = quieta), para la vista por la mira. */
  get golpe() { return this.recoil * 0.55; }

  /** Fogonazo y golpe del arma, según su perfil de efectos. */
  fire(fx: { flashSize: number; flashLight: number; flashTime: number; color: number; kick: number }) {
    this.recoil = Math.min(2.2, fx.kick);
    this.flashTime = fx.flashTime;
    this.flash.visible = true;
    this.flash.rotation.z = Math.random() * Math.PI;
    this.flash.scale.setScalar(fx.flashSize * (0.8 + Math.random() * 0.5));
    this.flashMat.color.set(fx.color);
    this.flashLight.color.set(fx.color);
    this.flashLight.intensity = fx.flashLight;
  }

  /** Ataque `n` con la hoja (los de `GOLPES`, en el mismo orden). */
  swing(n: number) { this.attack(ATAQUES[n] ?? ATAQUES[0]); }
  attack(a: Ataque) {
    this.encadena = !!this.ataque;
    if (this.encadena) { this.dP.copy(this.antes.p); this.dQ.copy(this.antes.q); this.dC.copy(this.antes.c); }
    this.ataque = a; this.golpeT = 0;
  }

  update(dt: number, opts: { speed: number; onGround: boolean; lookDX: number; lookDY: number; reloading: boolean; visible: boolean; aiming: boolean; sprinting?: boolean; sliding?: number; reloadSeconds?: number }) {
    const a = this.active();
    this.recargaT = opts.reloading ? Math.max(0, this.recargaT) + dt : -1;
    // Al apuntar, el arma deja paso a la vista por su mira
    this.aimT += ((opts.aiming ? 1 : 0) - this.aimT) * Math.min(1, dt * 14);
    this.root.visible = this.manos.visible = opts.visible && this.aimT < 0.9;
    // al correr se baja y se cruza
    this.sprintT += ((opts.sprinting ? 1 : 0) - this.sprintT) * Math.min(1, dt * 8);
    this.slideT = opts.sliding ?? 0;
    const moving = opts.onGround ? Math.min(1, opts.speed / 7) : 0;
    this.bobT += dt * (6 + moving * 5) * (moving > 0.05 ? 1 : 0.2);
    const bobAmp = 0.012 * (1 + this.sprintT * 0.8);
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
    const run = this.sprintT;
    // Al correr el arma se mece al ritmo de los pasos: de lado a lado, arriba y abajo y girando un poco
    // (un ciclo de bobT son dos pasos). Al deslizarse se ladea y baja.
    const sb = this.sprintT * moving;
    const sw = Math.sin(this.bobT), up = Math.abs(Math.cos(this.bobT));
    const runX = sw * 0.03 * sb, runY = (up - 0.6) * 0.035 * sb;
    const runPitch = (up - 0.6) * 0.07 * sb, runYaw = sw * 0.06 * sb, runRoll = sw * 0.1 * sb;
    const sl = this.slideT;
    this.root.position.set(
      b.x * (1 - this.aimT) + bobX + this.sway.x - this.reloadT * 0.05 + run * 0.03 + runX - sl * 0.025,
      b.y - bobY + this.sway.y - this.reloadT * 0.01 - this.switchT * 0.25 - this.aimT * 0.1 + (opts.onGround ? 0 : -0.015) - run * 0.05 + runY - sl * 0.035,
      b.z + Math.min(1.4, k) * 0.045,
    );
    const aimK = 1 - this.aimT;
    this.root.rotation.set(
      k * a.kick + this.reloadT * 0.3 - this.switchT * 0.8 + PITCH * aimK - run * 0.18 + runPitch + sl * 0.05,
      this.sway.x * 1.5 + YAW * aimK + run * 0.5 + runYaw,
      this.reloadT * -0.4 + bobX * 2 + ROLL * aimK - run * 0.25 + runRoll + sl * 0.35,
    );

    this.sostiene(a, this.recargaT < 0 ? -1 : Math.min(1, this.recargaT / (opts.reloadSeconds ?? 1.5)));
    this.flashTime -= dt;
    if (this.flashTime <= 0) {
      this.flash.visible = false;
      this.flashLight.intensity = 0;
    }
  }

  /** La hoja en este cuadro: en reposo, subiendo y bajando si corre, o en pleno golpe. */
  private lleva(dt: number, moving: number, bobX: number, bobY: number, enSuelo: boolean) {
    const f = this.filo, b = this.brazos;
    this.manos.visible = this.root.visible && !!f;
    if (!f || !b || !this.manos.visible) return;
    RELOJ.value = (performance.now() / 1000) % 3600;
    if (this.ataque && (this.golpeT += dt / this.ataque.dura) >= 1) this.ataque = null;
    const g = this.ataque, t = this.golpeT, w = g ? rampa(0, 0.12, t) * (1 - rampa(0.85, 1, t)) : 0;
    // corriendo, el brazo se mece con los pasos; quieto, respira
    const run = rampa(0, 1, this.sprintT), s = Math.sin(this.bobT), sube = Math.abs(Math.cos(this.bobT)), paso = run * moving, aire = Math.sin(RELOJ.value * 1.5) * (1 - moving);
    hP.copy(REPOSO.p); hC.copy(REPOSO.codo); hQ.copy(this.giroReposo);
    if (run > 0) {
      const [p, h, m, c] = manoCorre(s, 2 * sube * sube * (moving > 0.05 ? 1 : 0));
      hP.lerp(gP.fromArray(p), run); hC.lerp(gC.fromArray(c), run); hQ.slerp(b.giro(hA.fromArray(h).normalize(), hB.fromArray(m).normalize(), gQ), run);
    }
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
