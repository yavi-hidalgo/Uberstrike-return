// Bots para probar el juego sin otros jugadores. Viven en el servidor y juegan con las mismas reglas
// que una persona: cada tick generan un input (teclas + hacia dónde miran) que pasa por la misma
// simulación, así que no pueden moverse ni disparar más rápido que nadie.
//
// Comportamiento:
//  - Sin enemigos a la vista: caminan hacia puntos de aparición al azar y, si se atascan, saltan y cambian de rumbo.
//  - Con un enemigo a la vista: tardan un poco en reaccionar, giran hacia él con un error de puntería
//    que se va corrigiendo, disparan cuando lo tienen más o menos centrado y se mueven de lado a lado.
//  - En Dominio de Zonas siguen un plan (tactica.ts): van a una zona por puentes y túneles, y pelean sin dejar de avanzar.
//  - Si se quedan sin balas con el rival encima, sacan la hoja y van a por él.
import { EYE_HEIGHT, KEY, MAX_PITCH, WEAPON_KEYS } from "../../shared/src/constants";
import { lineOfSight, terrainFor, type InputCmd } from "../../shared/src/physics";
import type { Box } from "../../shared/src/map";
import { HOJA, HOJA_SLOT, ZODIACO } from "../../shared/src/weapons";
import type { Plan } from "./tactica";

export const BOT_NAMES = ["Vega", "Orión", "Nova", "Kilo", "Raptor", "Cobalto", "Sombra", "Atlas", "Lince", "Zafiro", "Halcón"];

/** Arma principal al azar para cada bot: un rifle o una escopeta de la colección zodiacal. */
export function randomBotPrimary(): string {
  const pool = ZODIACO.filter((w) => w.category !== "sniper");
  return pool[Math.floor(Math.random() * pool.length)]?.id ?? "";
}

export interface BotSelf {
  id: number;
  alive: boolean;
  hp: number;
  yaw: number;
  pitch: number;
  move: { x: number; y: number; z: number; air?: number; swim?: boolean };
  ammo: number[];
  weapon: number;
}
/** Lo que un bot sabe de cada rival. */
export interface BotOther { id: number; alive: boolean; move: { x: number; y: number; z: number } }

const TICK_S = 1 / 30;
const SIGHT = 55; // metros
/** Lo que alcanza a ver entre las plantas de la selva (fuera de los caminos). */
const SIGHT_MATAS = 26;
const TURN_RATE = 5.5; // rad/s
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const rand = (a: number, b: number) => a + Math.random() * (b - a);

/** Teclas para caminar hacia (dx, dz) sin dejar de mirar hacia `yaw`. */
function teclasHacia(yaw: number, dx: number, dz: number): number {
  const l = Math.hypot(dx, dz);
  if (l < 0.2) return 0;
  const ade = (-Math.sin(yaw) * dx - Math.cos(yaw) * dz) / l, der = (Math.cos(yaw) * dx - Math.sin(yaw) * dz) / l;
  return (ade > 0.38 ? KEY.FORWARD : ade < -0.38 ? KEY.BACK : 0) | (der > 0.38 ? KEY.RIGHT : der < -0.38 ? KEY.LEFT : 0);
}

export class BotBrain {
  private seq = 0;
  private target = -1;
  private reactUntil = 0;
  private errYaw = 0;
  private errPitch = 0;
  private strafe: 0 | 4 | 8 = 0;
  private strafeUntil = 0;
  private waypoint: { x: number; z: number } | null = null;
  private stuckCheckAt = 0;
  private stuckFrom = { x: 0, z: 0 };
  private jumpUntil = 0;
  private lastHp = 0;
  private lookAroundUntil = 0;
  private lookAroundYaw = 0;
  /** Peleando con la hoja. */
  private hoja = false;

  constructor(private readonly skill = rand(0.55, 0.85)) {}
  /** Lo llama cuando se atasca siguiendo un plan. */
  atascado: (() => void) | null = null;

  think(me: BotSelf, others: BotOther[], boxes: Box[], spawns: { x: number; z: number }[], now: number, plan?: Plan): InputCmd {
    this.seq++;
    let keys = 0;
    let yaw = me.yaw, pitch = me.pitch;
    if (!me.alive) { this.target = -1; this.waypoint = null; this.lastHp = 0; this.hoja = false; return { seq: this.seq, keys, yaw, pitch }; }

    // ¿A quién veo? El más cercano con línea de visión
    const ex = me.move.x, ey = me.move.y + EYE_HEIGHT, ez = me.move.z;
    let best: BotOther | null = null, bestD = SIGHT;
    const camino = terrainFor(boxes)?.camino, yoClaro = camino?.(ex, ez);
    for (const o of others) {
      if (!o.alive || o.id === me.id) continue;
      const d = Math.hypot(o.move.x - ex, o.move.z - ez);
      if (d >= bestD) continue;
      if (camino && d > SIGHT_MATAS && !(yoClaro && camino(o.move.x, o.move.z))) continue;
      if (!lineOfSight(ex, ey, ez, o.move.x, o.move.y + 1.2, o.move.z, boxes)) continue;
      best = o; bestD = d;
    }

    // Si me dispararon y no veo a nadie, miro alrededor un momento
    if (this.lastHp && me.hp < this.lastHp && !best && now > this.lookAroundUntil) {
      this.lookAroundUntil = now + 900;
      this.lookAroundYaw = me.yaw + Math.PI + rand(-0.6, 0.6);
    }
    this.lastHp = me.hp;

    if (best) {
      if (best.id !== this.target) {
        // nuevo objetivo: tiempo de reacción y error inicial de puntería
        this.target = best.id;
        this.reactUntil = now + rand(280, 620) / this.skill;
        this.errYaw = rand(-0.35, 0.35);
        this.errPitch = rand(-0.12, 0.12);
      }
      // el error se corrige poco a poco, más rápido cuanto más hábil es el bot
      const fix = 1 - 0.06 * this.skill;
      this.errYaw = this.errYaw * fix + rand(-0.012, 0.012);
      this.errPitch = this.errPitch * fix + rand(-0.006, 0.006);
      const dx = best.move.x - ex, dz = best.move.z - ez;
      const aimY = best.move.y + 1.15 + (Math.random() < 0.15 * this.skill ? 0.45 : 0); // a veces a la cabeza
      const wantYaw = Math.atan2(-dx, -dz) + this.errYaw;
      const wantPitch = Math.atan2(aimY - ey, Math.hypot(dx, dz)) + this.errPitch;
      yaw = this.turn(me.yaw, wantYaw);
      pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, me.pitch + (wantPitch - me.pitch) * 0.35));
      const off = Math.abs(wrap(wantYaw - this.errYaw - yaw));
      this.hoja = this.hoja ? bestD < 7 : bestD < 4.5 && me.weapon === 0 && me.ammo[0] === 0;
      const alcanza = this.hoja ? bestD < HOJA.range && off < 0.5 : off < 0.12 + 1.5 / Math.max(bestD, 4) * 0.1;
      if (now > this.reactUntil && alcanza) keys |= KEY.FIRE;
      // distancia: acercarse si está lejos, retroceder si está muy cerca (con la hoja, siempre encima)
      if (this.hoja) { if (bestD > 1.4) keys |= KEY.FORWARD; }
      else if (plan?.paso && (bestD > 13 || plan.enZona)) keys |= teclasHacia(yaw, plan.paso.x - me.move.x, plan.paso.z - me.move.z); // no deja de ir a su zona
      else if (bestD > 20) keys |= KEY.FORWARD;
      else if (bestD < 6) keys |= KEY.BACK;
      // esquivar de lado a lado
      if (now > this.strafeUntil) {
        this.strafe = Math.random() < 0.15 ? 0 : Math.random() < 0.5 ? KEY.LEFT : KEY.RIGHT;
        this.strafeUntil = now + rand(500, 1300);
      }
      if (!(keys & (KEY.LEFT | KEY.RIGHT))) keys |= this.strafe;
      this.waypoint = null;
    } else {
      this.target = -1; this.hoja = false;
      if (now < this.lookAroundUntil) {
        yaw = this.turn(me.yaw, this.lookAroundYaw);
        if (plan?.paso) keys |= teclasHacia(yaw, plan.paso.x - me.move.x, plan.paso.z - me.move.z);
      } else if (plan) {
        if (plan.paso) {
          const dx = plan.paso.x - me.move.x, dz = plan.paso.z - me.move.z, want = Math.atan2(-dx, -dz);
          // en la zona mira alrededor; de camino, hacia donde va
          yaw = this.turn(me.yaw, plan.enZona ? me.yaw + 0.6 : want);
          keys |= teclasHacia(yaw, dx, dz);
          if (!plan.enZona && Math.abs(wrap(want - yaw)) < 0.5) keys |= KEY.SPRINT;
        }
        pitch = me.pitch * 0.9;
      } else {
        // deambular hacia un punto de aparición al azar
        if (!this.waypoint || Math.hypot(this.waypoint.x - me.move.x, this.waypoint.z - me.move.z) < 3) {
          const s = spawns[Math.floor(Math.random() * spawns.length)];
          this.waypoint = s ? { x: s.x + rand(-4, 4), z: s.z + rand(-4, 4) } : null;
        }
        if (this.waypoint) {
          const want = Math.atan2(-(this.waypoint.x - me.move.x), -(this.waypoint.z - me.move.z));
          yaw = this.turn(me.yaw, want);
          if (Math.abs(wrap(want - yaw)) < 0.6) keys |= KEY.FORWARD | (Math.random() < 0.5 ? KEY.SPRINT : 0);
        }
        pitch = me.pitch * 0.9;
      }
      // recargar con calma si el cargador está a medias
      if (me.ammo[me.weapon] !== undefined && me.ammo[me.weapon] < 6) keys |= KEY.RELOAD;
    }

    // ¿atascado contra algo? saltar y buscar otro rumbo
    if (now > this.stuckCheckAt) {
      const moved = Math.hypot(me.move.x - this.stuckFrom.x, me.move.z - this.stuckFrom.z);
      if ((keys & KEY.FORWARD) && moved < 0.6) {
        this.jumpUntil = now + 250;
        this.waypoint = null;
        this.atascado?.();
      }
      this.stuckFrom = { x: me.move.x, z: me.move.z };
      this.stuckCheckAt = now + 1000;
    }
    if (now < this.jumpUntil) keys |= KEY.JUMP;
    // Nadando: con poco aire sube a respirar (Espacio) mirando hacia arriba
    if (me.move.swim && (me.move.air ?? 99) < 7) {
      keys |= KEY.JUMP;
      keys &= ~KEY.FIRE;
      pitch = Math.max(pitch, 0.5);
    }
    const arma = this.hoja ? HOJA_SLOT : 0;
    if (me.weapon !== arma) keys |= WEAPON_KEYS[arma];
    else if (me.ammo[me.weapon] === 0) keys |= KEY.RELOAD; // volvió de la hoja con el cargador vacío

    return { seq: this.seq, keys, yaw: wrap(yaw), pitch };
  }

  /** Gira hacia `want` sin pasar de la velocidad máxima de giro. */
  private turn(from: number, want: number): number {
    const d = wrap(want - from);
    const max = TURN_RATE * TICK_S * (0.7 + this.skill * 0.5);
    return from + Math.max(-max, Math.min(max, d));
  }
}
