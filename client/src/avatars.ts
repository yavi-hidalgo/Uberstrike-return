// Jugadores remotos: el dios que eligió cada uno (dioses.ts), con su arma, su nombre y su vida.
import * as THREE from "three";
import { MAX_HP, PLAYER_HEIGHT, RESPAWN_MS } from "../../shared/src/constants";
import { validLook, type Look } from "../../shared/src/gear";
import type { Equipo } from "../../shared/src/map";
import { buildCharacter, loadSkin, type Character } from "./dioses";
import type { RagdollPush } from "./ragdoll";
import { softSprite } from "./textures";
import { TONO_CLARO } from "./zonas";

function makeTag(name: string, hp: number, color = "#ffffff"): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 72;
  const ctx = c.getContext("2d")!;
  ctx.font = "600 30px 'Saira Condensed', 'Arial Narrow', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineWidth = 5;
  ctx.strokeStyle = "rgba(0,0,0,0.75)";
  ctx.strokeText(name, 128, 24);
  ctx.fillStyle = color;
  ctx.fillText(name, 128, 24);
  const w = 150, x = 128 - w / 2, y = 50;
  ctx.fillStyle = "rgba(0,0,0,0.6)";
  ctx.fillRect(x - 2, y - 2, w + 4, 12);
  const f = Math.max(0, Math.min(1, hp / MAX_HP));
  ctx.fillStyle = f > 0.6 ? "#4ade80" : f > 0.3 ? "#facc15" : "#ef4444";
  ctx.fillRect(x, y, w * f, 8);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class Avatar {
  readonly group = new THREE.Group();
  /** Dios de este jugador. */
  readonly skin: string;
  private body = new THREE.Group();
  private char: Character | null = null;
  private tag: THREE.Sprite;
  private ally = false;
  private equipo: Equipo | undefined;
  private tagColor = "#ffffff";
  private tagHp = -1;
  private blob: THREE.Mesh;
  private last = new THREE.Vector3();
  private yaw = 0;
  private speed = 0;
  /** Velocidad horizontal suavizada (m/s), para que el cuerpo siga su impulso al morir. */
  private vel = new THREE.Vector3();
  private vy = 0;
  private hasPose = false;
  /** Altura que se dibuja: sube y baja los escalones con suavidad. */
  private shownY = 0;
  private airborne = false;
  /** El cuerpo está cayendo por física. */
  private ragdolling = false;
  private fallT = 0;
  /** Deslizándose o nadando (el servidor lo dice) y cada pose, suavizada (0..1). */
  private sliding = false; private slideT = 0;
  private swimming = false; private swimT = 0;
  /** Lo que llevará en la mano en cuanto cargue el personaje. */
  private pendingWeapon: THREE.Object3D | "hoja" | null = null;
  dyingUntil = 0;
  name: string;
  weaponId = "";
  /** Se cumple cuando el personaje ya está armado. */
  ready: Promise<void>;
  /** Última vez (ms) que llegó en un snapshot: si deja de llegar un instante, se sigue viendo. */
  lastSeenAt = 0;

  constructor(readonly id: number, name: string, lookIn?: Look) {
    this.name = name;
    this.skin = (lookIn ?? validLook()).skin;
    this.group.add(this.body);
    // el modelo se carga en segundo plano y aparece al estar listo
    this.ready = loadSkin(this.skin).then(() => {
      const ch = this.char = buildCharacter(this.skin);
      if (!ch) return;
      ch.setTeam(this.equipo);
      this.body.add(ch.body);
      if (this.pendingWeapon === "hoja") void ch.holdBlade(); else if (this.pendingWeapon) ch.holdWeapon(this.pendingWeapon);
      this.pendingWeapon = null;
    });
    // Sombra de contacto suave
    const blob = this.blob = new THREE.Mesh(
      new THREE.CircleGeometry(0.5, 24),
      new THREE.MeshBasicMaterial({ map: softSprite("rgba(0,0,0,0.5)"), transparent: true, depthWrite: false }),
    );
    blob.rotation.x = -Math.PI / 2;
    blob.position.y = 0.02;
    this.group.add(blob);
    this.tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: makeTag(name, MAX_HP), depthTest: true, transparent: true }));
    this.tag.scale.set(1.5, 0.42, 1);
    this.tag.position.y = PLAYER_HEIGHT + 0.52; // por encima de coronas y halos
    this.group.add(this.tag);
  }

  /** Pone el arma en sus manos (si el personaje aún no cargó, al estar listo). */
  setWeaponModel(o: THREE.Object3D) {
    if (this.char) this.char.holdWeapon(o);
    else this.pendingWeapon = o;
  }

  /** Saca la hoja de su dios. */
  setBlade() {
    if (this.char) void this.char.holdBlade();
    else this.pendingWeapon = "hoja";
  }
  /** Ataca con la hoja (`n`: cuál, de `GOLPES`). */
  swing(n: number) { if (!this.dyingUntil) this.char?.swing(n); }

  /** Disparó: pasa un momento a la postura de tiro (culata al hombro). */
  aimPulse() { this.char?.aim(1.8); }

  setName(name: string) {
    if (name === this.name) return;
    this.name = name;
    this.tagHp = -1;
  }

  /**
   * Es de tu equipo: su nombre se ve a través de las paredes (en Colaborativo, en verde). En Dominio de Zonas el
   * nombre y el filo de luz del cuerpo llevan el color de su equipo, sea el tuyo o el rival.
   */
  setTeam(ally: boolean, equipo?: Equipo) {
    if (ally === this.ally && equipo === this.equipo) return;
    this.ally = ally;
    this.equipo = equipo;
    this.tagColor = equipo !== undefined ? TONO_CLARO[equipo] : ally ? "#7ff0ad" : "#ffffff";
    this.tagHp = -1;
    this.tag.material.depthTest = !ally;
    this.char?.setTeam(equipo);
  }

  setHp(hp: number) {
    const bucket = Math.round(hp / 5) * 5;
    if (bucket === this.tagHp) return;
    this.tagHp = bucket;
    const mat = this.tag.material;
    mat.map?.dispose();
    mat.map = makeTag(this.name, hp, this.tagColor);
    mat.needsUpdate = true;
  }

  setPose(x: number, y: number, z: number, yaw: number, dt: number, ground?: boolean) {
    if (this.hasPose && dt > 0) {
      const sp = Math.hypot(x - this.last.x, z - this.last.z) / dt;
      this.speed += (sp - this.speed) * Math.min(1, dt * 10);
      const k = Math.min(1, dt * 10);
      this.vel.x += ((x - this.last.x) / dt - this.vel.x) * k;
      this.vel.z += ((z - this.last.z) / dt - this.vel.z) * k;
      this.vy += ((y - this.last.y) / dt - this.vy) * Math.min(1, dt * 12);
    }
    // En el suelo (escalones, bordillos) la altura se suaviza; en el aire va exacta
    if (!this.hasPose || ground === false || Math.abs(y - this.shownY) > 0.9) this.shownY = y;
    else this.shownY += (y - this.shownY) * (1 - Math.exp(-dt * 14));
    // Si el servidor dice si pisa suelo, se usa eso (subir escaleras no es saltar)
    this.airborne = ground === undefined ? Math.abs(this.vy) > 1.2 : !ground;
    this.hasPose = true;
    this.last.set(x, y, z);
    this.group.position.set(x, this.shownY, z);
    this.group.rotation.y = this.yaw = yaw;
  }

  /** Muere: con `push` el cuerpo cae por física empujado por el golpe; si no, se inclina y cae. */
  die(push?: { push: THREE.Vector3; at: number }) {
    // el cuerpo queda en el suelo hasta que reaparece
    this.dyingUntil = performance.now() + RESPAWN_MS + 1500;
    this.tag.visible = false;
    if (this.char && push && this.group.visible) {
      const vel = new THREE.Vector3(this.vel.x, this.airborne ? this.vy : 0, this.vel.z);
      if (Math.hypot(vel.x, vel.z) > 12) vel.set(0, 0, 0); // un salto de posición no es velocidad
      const p: RagdollPush = { ...push, vel };
      if (this.char.ragdoll(p)) { this.ragdolling = true; this.blob.visible = false; return; }
    }
    this.fallT = 0.0001;
  }

  /** Caída al morir sin empujón: el cuerpo se inclina hacia atrás y cae al suelo. */
  private animateFall(dt: number) {
    if (this.fallT <= 0) return;
    this.fallT = Math.min(1, this.fallT + dt * 2.2);
    const e = this.fallT * this.fallT;
    this.body.rotation.x = e * (Math.PI / 2 - 0.1);
    this.body.position.y = -e * 0.15;
  }

  setSliding(on: boolean) { this.sliding = on; }
  setSwimming(on: boolean) { this.swimming = on; }

  update(dt: number) {
    if (!this.group.visible && !this.dyingUntil) return; // oculto: nada que mover
    if (this.ragdolling) { this.char?.ragdollUpdate(dt); return; }
    if (this.dyingUntil) { this.animateFall(dt); return; }
    this.tag.visible = true;
    this.slideT += ((this.sliding ? 1 : 0) - this.slideT) * Math.min(1, dt * 12);
    this.swimT += ((this.swimming ? 1 : 0) - this.swimT) * Math.min(1, dt * 6);
    // hacia dónde va respecto a donde mira (0 = al frente, + = a su izquierda)
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw), { x, z } = this.vel;
    const dir = this.speed > 0.4 ? Math.atan2(-x * c + z * s, -x * s - z * c) : 0;
    this.char?.update(dt, { speed: this.speed, dir, airborne: this.airborne, slide: this.slideT, swim: this.swimT });
    this.blob.visible = this.swimT < 0.5;
  }

  /** Libera lo propio de este jugador. Modelos y materiales se comparten. */
  dispose() {
    this.tag.material.map?.dispose();
    this.tag.material.dispose();
    this.char?.dispose();
  }

  revive() {
    this.dyingUntil = 0;
    this.hasPose = false;
    this.fallT = 0;
    this.vel.set(0, 0, 0);
    if (this.ragdolling) { this.ragdolling = false; this.char?.ragdollEnd(); this.blob.visible = true; }
    this.body.rotation.x = 0;
    this.body.position.y = 0;
  }
}
