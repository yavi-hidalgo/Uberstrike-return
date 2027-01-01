import { Room, type Client } from "@colyseus/core";
import {
  DT, IDLE_INPUT_MS, KEY, KEY_MASK, MAX_ABUSE_STRIKES, MAX_HP,
  MAX_INPUT_CREDITS, MAX_MESSAGES_PER_SECOND, MAX_PITCH, MAX_PLAYERS,
  MAX_QUEUED_INPUTS, NAME_MAX_LEN, PLAYER_HEIGHT, RESPAWN_MS, TICK_RATE,
  STAMINA_MAX, SWITCH_TICKS, VISIBILITY_GRACE_MS, wantedSlot, AIR_MAX, DROWN_DAMAGE,
} from "../../shared/src/constants";
import { mapById, type MapDef } from "../../shared/src/maps";
import { EQUIPOS, cupo, modoDe, modoEn, topeBots, type Modo } from "../../shared/src/modos";
import type { Equipo } from "../../shared/src/map";
import { BLOOM_RECOVERY, damageFalloff, Combo, effectiveSpread, GOLPES, HOJA_ID, moveKeysFor, slotStatsOf, validLoadout, type Golpe, type Loadout, type WeaponStats } from "../../shared/src/weapons";
import { lookFor, validLook, type Look } from "../../shared/src/gear";
import { BOT_NAMES, BotBrain, randomBotPrimary } from "./bots";
import { Dominio } from "./dominio";
import { Tactica } from "./tactica";
import { BOT_NAME_RE, ROOM_MINUTES } from "../../shared/src/online";
import { cuentas, type MatchResult } from "./cuentas";
import { pasesSala, presencia, salas } from "./online";
import {
  aimDirection, eyeHeight, hitboxes, lineOfSight, rayBox, rayMap, stepMove,
  type InputCmd, type MoveState,
} from "../../shared/src/physics";
import type {
  DamagedMsg, HitMsg, KillMsg, OtherSnapshot, PickedMsg, PickupsMsg, RosterMsg, ShotMsg, SwingMsg,
  SnapshotMsg, WelcomeMsg, ZonaMsg,
} from "../../shared/src/protocol";

/** Pantalla de fin de partida (estadísticas): se acorta si todas las personas piden jugar otra vez. */
export const INTERMISSION_MS = 30000;
/** Espera tras el último «Jugar otra vez», para que se vea que todos están listos. */
export const REMATCH_DELAY_MS = 3000;
/** Retraso con el que el cliente dibuja a los demás jugadores (interpolación). */
export const CLIENT_INTERP_MS = 100;
const HISTORY_TICKS = 15; // 0.5 s de historial para compensar la latencia
const MAX_REWIND_TICKS = 9; // nunca se retrocede más de ~300 ms

interface PastPos { tick: number; x: number; y: number; z: number; alive: boolean; /** deslizándose (más bajo) */ low?: boolean }
/** Empujón del golpe que mata (para la caída del cuerpo en los clientes). */
interface Push { v: [number, number, number]; at: number }
/** El vector con la longitud dada (cero si no tiene dirección). */
function scaled(v: [number, number, number], len: number): [number, number, number] {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l > 1e-6 ? [v[0] / l * len, v[1] / l * len, v[2] / l * len] : [0, 0, 0];
}

class Player {
  readonly move: MoveState = { x: 0, y: 0, z: 0, vy: 0, onGround: true };
  yaw = 0;
  pitch = 0;
  hp = MAX_HP;
  alive = false;
  respawnAt = 0;
  weapon = 0; // ranura en mano: 0 y 1, las armas; 2, la hoja
  loadout: Loadout;
  stats: WeaponStats[];
  /** Vida máxima: 100 más lo que suma el equipo. */
  maxHp: number;
  ammo: number[];
  reloadTicks = 0;
  fireCooldown = 0;
  switchTicks = 0;
  prevFire = false;
  /** Secuencia de golpes con la hoja. */
  readonly combo = new Combo();
  /** Apertura de la mira por disparos seguidos (0..1). */
  bloom = 0;

  queue: InputCmd[] = [];
  lastSeq = 0;
  credits = 1;
  lastInputAt = Date.now();

  kills = 0;
  deaths = 0;
  // Estadísticas de la partida (se reinician al empezar la siguiente)
  headshots = 0;
  damageDealt = 0;
  /** Disparos y cuántos dieron a alguien. */
  shots = 0;
  hits = 0;
  streak = 0;
  /** Ticks seguidos sin aire bajo el agua (cada segundo, daño por ahogo). */
  drownTicks = 0;
  bestStreak = 0;
  /** Pidió «Jugar otra vez» en la pantalla de fin de partida. */
  rematch = false;
  // Para las estadísticas de la cuenta (solo personas con sesión iniciada)
  /** id de la cuenta (null: invitado o bot) */
  uid: string | null = null;
  joinedAt = Date.now();
  /** Esta partida ya se sumó a su cuenta (al terminar): no se vuelve a sumar si se va en la pantalla final. */
  recorded = false;
  botKills = 0;
  humanDeaths = 0;
  weaponKills: Record<string, number> = {};

  msgCount = 0;
  msgWindowStart = Date.now();
  strikes = 0;

  rttMs = 100;
  /** Dominio de Zonas: su equipo (null en los demás modos) y las zonas que ayudó a tomar. */
  equipo: Equipo | null = null;
  capturas = 0;
  /** Cerebro del bot (null en jugadores de verdad). */
  bot: BotBrain | null = null;
  /** id de jugador -> última vez (ms) que este jugador lo vio */
  lastSeen = new Map<number, number>();
  history: PastPos[] = [];

  constructor(
    readonly id: number,
    readonly client: Client,
    readonly name: string,
    loadout: Loadout,
    readonly look: Look,
  ) {
    this.loadout = loadout;
    this.stats = slotStatsOf(loadout);
    this.maxHp = MAX_HP;
    this.ammo = this.stats.map((w) => w.magazine);
  }
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

export function sanitizeName(raw: unknown, fallback: string): string {
  if (typeof raw !== "string") return fallback;
  const clean = raw
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N} _\-.]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, NAME_MAX_LEN);
  return clean.length > 0 ? clean : fallback;
}

/** Normaliza un ángulo a (-PI, PI]. */
function wrapAngle(a: number): number {
  a = a % (Math.PI * 2);
  if (a > Math.PI) a -= Math.PI * 2;
  if (a <= -Math.PI) a += Math.PI * 2;
  return a;
}

/** "Cliente" de un bot: no tiene conexión, así que lo que se le envía se descarta. */
function botClient(sessionId: string): Client {
  return { sessionId, send() {}, leave() {} } as unknown as Client;
}

export class ArenaRoom extends Room {
  maxClients = MAX_PLAYERS;

  private players = new Map<string, Player>(); // sessionId -> Player
  private nextId = 1;
  private tick = 0;
  private intermissionUntil = 0;
  private winner: string | null = null;
  private winnerId: number | null = null;
  /** id del botiquín -> momento (ms) en que vuelve a aparecer; 0 = disponible */
  private map: MapDef = mapById(undefined);
  private modo: Modo = modoDe(undefined);
  /** Colaborativo: bajas de cada equipo (siguen contando aunque se vaya quien las hizo). */
  private equipos = { personas: 0, bots: 0 };
  private gana: "personas" | "bots" | null = null;
  /** Dominio de Zonas: el estado de las zonas y las órdenes de los bots (null en los demás modos). */
  private dominio: Dominio | null = null;
  private tactica: Tactica | null = null;
  private zonasEnviadas = "";
  private ganaEquipo: Equipo | -1 | null = null;
  private pickupRespawn = new Map<number, number>();
  /** Cuántos bots quiere la sala (lo elige en el menú la última persona que entró). */
  private botTarget = 0;
  /** Partida privada (creada desde una sala de espera): su código, o null si es pública. */
  private code: string | null = null;
  /** Duración de la partida (0 = sin límite: termina al llegar a las bajas). */
  private timeLimitMs = 0;
  private roundStartedAt = Date.now();

  async onCreate(options: { map?: unknown; modo?: unknown; pase?: unknown; bots?: unknown; minutes?: unknown } = {}) {
    this.map = mapById(options?.map);
    await this.map.carga?.();
    this.modo = modoEn(options?.modo, this.map); // hay mapas con su propio modo
    if (this.modo.zonas && this.map.zonas) {
      this.dominio = new Dominio(this.map.zonas);
      this.tactica = new Tactica(this.map, this.dominio);
    }
    this.timeLimitMs = (this.modo.minutos ?? 0) * 60_000;
    this.maxClients = cupo(this.modo, this.map);
    this.pickupRespawn = new Map(this.map.pickups.map((p) => [p.id, 0]));
    // Partida de una sala privada: solo con el pase que da la sala de espera (no se puede pedir a mano)
    const pase = pasesSala.usar(options?.pase);
    if (pase) {
      this.code = pase.code;
      void this.setPrivate(true);
      this.botTarget = this.botsPedidos(options.bots, topeBots(this.modo, this.map));
      const min = isFiniteNumber(options.minutes) && ROOM_MINUTES.includes(options.minutes) ? options.minutes : 0;
      this.timeLimitMs = min * 60_000;
      // se espera a que lleguen todos (algunos recargan la página para cargar el mapa) y se cierra
      // un minuto después de que se vaya el último
      this.autoDispose = false;
      this.clock.setTimeout(() => this.closeIfEmpty(), 120_000);
    }
    // un entrenamiento es de una sola persona: no sale en la lista de partidas
    if (this.solo) void this.setPrivate(true);
    this.updateMetadata();
    this.startLoop();

    this.onMessage("input", (client, msg: unknown) => {
      const p = this.players.get(client.sessionId);
      if (!p || !this.countMessage(p)) return;
      const cmd = this.validateInput(p, msg);
      if (!cmd) return;
      if (p.queue.length >= MAX_QUEUED_INPUTS) return; // demasiados: se descarta
      p.queue.push(cmd);
      p.lastInputAt = Date.now();
    });

    this.onMessage("pong", (client, msg: unknown) => {
      const p = this.players.get(client.sessionId);
      if (!p || !this.countMessage(p)) return;
      const t = (msg as { t?: unknown })?.t;
      if (!isFiniteNumber(t)) return this.strike(p, "pong inválido");
      const rtt = Date.now() - t;
      if (rtt >= 0 && rtt < 5000) p.rttMs = p.rttMs * 0.7 + rtt * 0.3;
    });

    // «Jugar otra vez» en la pantalla de fin de partida
    this.onMessage("rematch", (client) => {
      const p = this.players.get(client.sessionId);
      if (!p || !this.countMessage(p) || !this.intermissionUntil || p.rematch) return;
      p.rematch = true;
      this.checkRematch();
      this.sendRoster();
    });

    this.onMessage("*", (client) => {
      const p = this.players.get(client.sessionId);
      if (p) this.strike(p, "tipo de mensaje desconocido");
    });

    // Medimos la latencia nosotros: nunca confiamos en lo que diga el cliente.
    this.clock.setInterval(() => {
      const t = Date.now();
      for (const p of this.players.values()) p.client.send("ping", { t });
    }, 1000);
  }

  onJoin(client: Client, options: { name?: unknown; token?: unknown; primary?: unknown; primary2?: unknown; skin?: unknown; bots?: unknown } = {}) {
    const id = this.nextId++;
    // Con sesión iniciada se juega con el nombre de la cuenta; un invitado no puede usar el de otra cuenta
    const acct = cuentas().session(options?.token);
    let name = acct ? acct.name : sanitizeName(options?.name, `Jugador${id}`);
    if (!acct && (cuentas().nameTaken(name) || BOT_NAME_RE.test(name))) name = `Invitado${id}`;
    const p = new Player(id, client, name, validLoadout(options?.primary, options?.primary2), validLook(options));
    p.uid = acct?.id ?? null;
    if (this.dominio) p.equipo = this.equipoNuevo();
    this.players.set(client.sessionId, p);
    this.respawn(p);
    client.send("welcome", { id, tickRate: TICK_RATE, map: this.map.id, modo: this.modo.id, ...(this.code ? { code: this.code } : {}) } satisfies WelcomeMsg);
    client.send("pickups", this.pickupsMsg());
    if (this.dominio) client.send("zonas", this.dominio.mensaje());
    // en una partida privada los bots los eligió quien creó la sala
    // en Dominio de Zonas los bots completan siempre los equipos
    if (!this.code && this.dominio) this.botTarget = topeBots(this.modo, this.map);
    else if (!this.code && isFiniteNumber(options?.bots)) this.botTarget = this.botsPedidos(options.bots, topeBots(this.modo, this.map));
    if (p.uid) presencia.entrar(p.uid, { tipo: "partida", roomId: this.roomId, map: this.map.id, privada: !!this.code, ...(this.solo ? { solo: true } : {}), ...(this.code ? { code: this.code } : {}) });
    this.syncBots();
    this.sendRoster();
  }

  onLeave(client: Client) {
    const p = this.players.get(client.sessionId);
    // quien se va a mitad de partida también suma lo que lleva (sin victoria)
    if (p && !this.intermissionUntil) this.record(p, null, true);
    if (p?.uid) presencia.salir(p.uid, this.roomId);
    this.players.delete(client.sessionId);
    this.syncBots();
    if (this.intermissionUntil) this.checkRematch(); // quizá solo faltaba el que se fue
    this.sendRoster();
    if (this.code && this.clients.length === 0) this.clock.setTimeout(() => this.closeIfEmpty(), 60_000);
  }

  /** Partida privada sin nadie: se cierra y su código deja de valer. */
  private closeIfEmpty() {
    // nadie dentro ni entrando (un asiento reservado es alguien que está cargando el mapa)
    if (this.clients.length === 0 && Object.keys(this.reservedSeats).length === 0 && !this.disposed) void this.disconnect();
    else if (this.clients.length === 0 && !this.disposed) this.clock.setTimeout(() => this.closeIfEmpty(), 60_000);
  }

  /** Datos para la lista de partidas: mapa, bots y desde cuándo se juega. */
  private updateMetadata() {
    const bots = [...this.players.values()].filter((p) => p.bot).length;
    void this.setMetadata({ map: this.map.id, modo: this.modo.id, bots, inicio: this.roundStartedAt, fin: this.intermissionUntil > 0, privada: !!this.code || this.solo });
  }

  // ---------- Modo de juego ----------

  /** Entrenamiento: una persona sola, sin final, y los bots no atacan. */
  private get solo(): boolean { return this.modo.personas === 1; }

  /** ¿`a` y `b` son del mismo equipo? En Colaborativo, las personas por un lado y los bots por otro; en Dominio de Zonas, el rojo y el azul. */
  private aliados(a: Player, b: Player): boolean {
    if (a === b) return false;
    return this.dominio ? a.equipo === b.equipo : this.modo.id === "junto" && !a.bot === !b.bot;
  }

  private delEquipo(e: Equipo, bots?: boolean): number {
    let n = 0;
    for (const p of this.players.values()) if (p.equipo === e && (bots === undefined || !!p.bot === bots)) n++;
    return n;
  }

  /** Equipo para quien entra: el que tenga menos personas (si hay las mismas, el que vaya perdiendo). */
  private equipoNuevo(): Equipo {
    const d = this.delEquipo(0, false) - this.delEquipo(1, false);
    if (d) return d < 0 ? 0 : 1;
    const l = this.dominio!.lider();
    return l === null ? (Math.random() < 0.5 ? 0 : 1) : l === 0 ? 1 : 0;
  }

  /** Dominio de Zonas: el equipo que termina con más puntos gana la partida. */
  private ganaZonas() {
    const e = this.dominio!.lider();
    this.ganaEquipo = e ?? -1;
    this.endRound(null);
    this.sendRoster();
  }

  /** Suma (o resta) una baja al equipo de `p`. */
  private anota(p: Player, n: number) {
    if (this.modo.id !== "junto") return;
    const e = p.bot ? "bots" : "personas";
    this.equipos[e] = Math.max(0, this.equipos[e] + n);
  }

  /** Bots que se piden, dentro de lo que admite el modo. */
  private botsPedidos(n: unknown, max: number): number {
    return Math.max(this.modo.minBots, Math.min(max, isFiniteNumber(n) ? Math.round(n) : 0));
  }

  // ---------- Bots ----------

  /** Ajusta los bots: tantos como pidió la sala mientras haya alguna persona jugando, y ninguno si no. */
  private syncBots() {
    const all = [...this.players.entries()];
    const humans = all.filter(([, p]) => !p.bot).length;
    const bots = all.filter(([, p]) => p.bot);
    const want = humans > 0 ? Math.min(this.botTarget, (this.map.maxPlayers ?? MAX_PLAYERS) - humans) : 0;
    // Dominio de Zonas: cuántos bots lleva cada equipo para que queden parejos
    const faltan: [number, number] = [0, 0];
    if (this.dominio) {
      const h0 = this.delEquipo(0, false), b0 = this.delEquipo(0, true), t = humans + want;
      const meta0 = Math.max(0, Math.min(want, b0 + h0 === Math.ceil(t / 2) ? b0 : Math.floor(t / 2) - h0));
      for (const [e, meta] of [[0, meta0], [1, want - meta0]] as [Equipo, number][]) {
        const suyos = bots.filter(([, p]) => p.equipo === e);
        for (const [sid, p] of suyos.slice(meta)) { this.players.delete(sid); this.tactica!.olvida(p.id); bots.splice(bots.findIndex(([s]) => s === sid), 1); }
        faltan[e] = Math.max(0, meta - suyos.length);
      }
    }
    for (let i = bots.length; i < want; i++) {
      const id = this.nextId++;
      const used = new Set(bots.map(([, p]) => p.name));
      const name = `BOT ${BOT_NAMES.find((n) => !used.has(`BOT ${n}`)) ?? id}`;
      const sid = `bot-${id}`;
      const p = new Player(id, botClient(sid), name, validLoadout(randomBotPrimary(), randomBotPrimary()), lookFor(id));
      p.bot = new BotBrain();
      if (this.dominio) {
        p.equipo = faltan[0] > 0 ? 0 : 1;
        faltan[p.equipo]--;
        p.bot.atascado = () => this.tactica!.otroCamino(id);
      }
      this.players.set(sid, p);
      bots.push([sid, p]);
      this.respawn(p);
    }
    for (const [sid] of bots.slice(want)) this.players.delete(sid);
    this.updateMetadata();
  }

  // ---------- Validación y anti-abuso ----------

  /** Cuenta mensajes por segundo. Devuelve false si el mensaje debe ignorarse. */
  private countMessage(p: Player): boolean {
    const now = Date.now();
    if (now - p.msgWindowStart >= 1000) {
      p.msgWindowStart = now;
      p.msgCount = 0;
    }
    p.msgCount++;
    if (p.msgCount === MAX_MESSAGES_PER_SECOND + 1) {
      this.strike(p, "demasiados mensajes por segundo");
    }
    return p.msgCount <= MAX_MESSAGES_PER_SECOND;
  }

  private strike(p: Player, reason: string) {
    p.strikes++;
    if (p.strikes >= MAX_ABUSE_STRIKES) {
      console.warn(`[anti-abuso] expulsando a ${p.name} (#${p.id}): ${reason}`);
      p.client.leave(4001, "comportamiento sospechoso");
    }
  }

  private validateInput(p: Player, msg: unknown): InputCmd | null {
    const m = msg as Partial<InputCmd> | null;
    if (
      !m || typeof m !== "object" ||
      !Number.isInteger(m.seq) || !Number.isInteger(m.keys) ||
      !isFiniteNumber(m.yaw) || !isFiniteNumber(m.pitch)
    ) {
      this.strike(p, "input con formato inválido");
      return null;
    }
    const seq = m.seq as number;
    // Los inputs deben llegar en orden; los repetidos o viejos se ignoran.
    const lastQueued = p.queue.length ? p.queue[p.queue.length - 1].seq : p.lastSeq;
    if (seq <= lastQueued) return null;
    return {
      seq,
      keys: (m.keys as number) & KEY_MASK,
      yaw: wrapAngle(m.yaw as number),
      pitch: Math.max(-MAX_PITCH, Math.min(MAX_PITCH, m.pitch as number)),
    };
  }

  // ---------- Simulación ----------

  private loopTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  /**
   * Ciclo de simulación a 30 ticks por segundo exactos. No se usa setInterval: en Windows los temporizadores
   * avanzan de 15,6 en 15,6 ms y un intervalo de 33 ms dura 47 (21 ticks/s). El servidor simulaba más lento
   * que los jugadores: correcciones constantes, controles acumulados en cola y algunos descartados. Aquí
   * cada vuelta hace los ticks que tocan según el reloj real y, si se atrasó, se pone al día.
   */
  private startLoop() {
    const step = 1000 / TICK_RATE;
    let next = performance.now() + step;
    const run = () => {
      this.loopTimer = null;
      if (this.disposed) return;
      const now = performance.now();
      if (now - next > 250) next = now; // el PC estuvo parado: no se simula todo ese tiempo de golpe
      for (let n = 0; now >= next && n < 5; n++) {
        try { this.update(); } catch (e) { console.error("[sala] error en el tick", e); }
        next += step;
      }
      this.loopTimer = setTimeout(run, Math.max(0, next - performance.now()));
    };
    this.loopTimer = setTimeout(run, step);
  }

  onDispose() {
    this.disposed = true;
    if (this.loopTimer) clearTimeout(this.loopTimer);
    if (this.code) salas.quitar(this.code, this.roomId);
  }

  private update() {
    this.tick++;
    const now = Date.now();

    if (this.intermissionUntil && now >= this.intermissionUntil) this.startRound();
    // Partida con tiempo: al acabarse gana quien lleve más bajas
    if (this.timeLimitMs && !this.intermissionUntil && now - this.roundStartedAt >= this.timeLimitMs) {
      const top = this.ranked()[0];
      const { personas, bots } = this.equipos;
      if (this.dominio) this.ganaZonas();
      else if (this.modo.id === "junto") this.endRound(null, personas >= bots ? "personas" : "bots");
      else if (top) this.endRound(top);
      else this.roundStartedAt = now;
    }

    // Los bots deciden su input de este tick con lo que ven ahora
    const everyone = [...this.players.values()];
    for (const p of everyone) {
      if (!p.bot) continue;
      p.queue.length = 0;
      // en el entrenamiento no ven a nadie: caminan por el mapa y se dejan disparar
      const rivales = this.solo ? [] : everyone.filter((q) => !this.aliados(p, q));
      const plan = this.tactica?.plan(p, everyone, (id) => this.pickupRespawn.get(id) === 0, now);
      p.queue.push(p.bot.think(p, rivales, this.map.boxes, this.map.spawns, now, plan));
      p.lastInputAt = now;
    }

    for (const p of this.players.values()) {
      // Cada tick da 1 "crédito" para procesar 1 input. Así, aunque un tramposo
      // envíe 300 inputs por segundo, nunca se mueve ni dispara más rápido de lo normal.
      p.credits = Math.min(p.credits + 1, MAX_INPUT_CREDITS);
      let processed = 0;
      while (p.queue.length > 0 && p.credits >= 1) {
        const cmd = p.queue.shift()!;
        p.credits--;
        this.simulate(p, cmd);
        processed++;
      }
      // Si deja de enviar inputs (lag switch), no se queda flotando: cae y se detiene.
      if (processed === 0 && now - p.lastInputAt > IDLE_INPUT_MS) {
        this.simulate(p, { seq: p.lastSeq, keys: 0, yaw: p.yaw, pitch: p.pitch });
      }

      if (!p.alive && !this.intermissionUntil && now >= p.respawnAt) {
        this.respawn(p);
        this.sendRoster();
      }

      p.history.push({ tick: this.tick, x: p.move.x, y: p.move.y, z: p.move.z, alive: p.alive, low: !!p.move.slide });
      if (p.history.length > HISTORY_TICKS) p.history.shift();
    }

    this.updatePickups(now);
    if (this.dominio) this.updateZonas();

    this.sendSnapshots(now);
  }

  /** Dominio de Zonas: capturas, puntos y final de la partida. */
  private updateZonas() {
    const d = this.dominio!;
    if (!this.intermissionUntil) {
      for (const c of d.avanza(DT, this.players.values())) {
        if (c.dueno !== null) for (const p of this.players.values()) if (p.equipo === c.dueno && c.quien.includes(p.id)) p.capturas++;
        this.broadcast("zona", { zona: c.zona, dueno: c.dueno ?? -1, antes: c.antes ?? -1, quien: c.quien } satisfies ZonaMsg);
        this.sendRoster();
      }
      if (Math.max(...d.puntos) >= this.modo.limite) this.ganaZonas();
    }
    if (this.tick % 6) return;
    const m = d.mensaje(), k = JSON.stringify(m);
    if (k !== this.zonasEnviadas) { this.zonasEnviadas = k; this.broadcast("zonas", m); }
  }

  private simulate(p: Player, cmd: InputCmd) {
    p.lastSeq = cmd.seq;
    p.yaw = cmd.yaw;
    p.pitch = cmd.pitch;
    if (!p.alive) return;

    stepMove(p.move, moveKeysFor(cmd.keys, p.weapon), cmd.yaw, DT, this.map.boxes, p.stats[p.weapon].speedK, cmd.pitch);
    // Mapas suspendidos en el vacío: los bordes están cerrados, pero si alguien llegara a caerse muere
    if (this.map.vacio !== undefined && p.move.y < this.map.vacio) {
      this.applyDamage(p, p, 9999, false, { v: [0, 0, 0], at: 1 });
      if (!p.alive) return;
    }
    // Sin aire bajo el agua se pierde vida cada segundo
    if (p.move.air === 0) {
      p.drownTicks++;
      if (p.drownTicks >= TICK_RATE) {
        p.drownTicks = 0;
        this.applyDamage(p, p, DROWN_DAMAGE, false, { v: [0, 0.5, 0], at: 1.2 });
        if (!p.alive) return;
      }
    } else p.drownTicks = 0;

    const w = p.stats[p.weapon];
    if (p.fireCooldown > 0) p.fireCooldown--;
    p.bloom = Math.max(0, p.bloom - BLOOM_RECOVERY);
    if (p.switchTicks > 0) p.switchTicks--;
    if (p.reloadTicks > 0) {
      p.reloadTicks--;
      if (p.reloadTicks === 0) p.ammo[p.weapon] = w.magazine;
    }
    // Cambio de arma: cancela la recarga y tarda un momento en estar lista
    const want = wantedSlot(cmd.keys, p.weapon);
    if (want !== p.weapon) {
      p.combo.corta();
      p.weapon = want;
      p.reloadTicks = 0;
      p.switchTicks = SWITCH_TICKS;
      p.prevFire = (cmd.keys & KEY.FIRE) !== 0;
      return;
    }
    const firing = (cmd.keys & KEY.FIRE) !== 0;
    const trigger = w.semiAuto ? firing && !p.prevFire : firing;
    p.prevFire = firing;
    // La hoja: sin munición ni recarga
    if (w.melee) {
      const golpe = p.combo.tick();
      if (golpe) this.slash(p, golpe, w.melee.cone);
      if (trigger && p.fireCooldown === 0 && p.switchTicks === 0) {
        const n = p.combo.ataca();
        p.fireCooldown = GOLPES[n].ticks;
        this.swing(p, n);
      }
      return;
    }
    if ((cmd.keys & KEY.RELOAD) && p.ammo[p.weapon] < w.magazine && p.reloadTicks === 0 && p.switchTicks === 0) {
      p.reloadTicks = w.reloadTicks;
    }
    if (trigger && p.fireCooldown === 0 && p.reloadTicks === 0 && p.switchTicks === 0 && p.ammo[p.weapon] > 0) {
      p.ammo[p.weapon]--;
      p.fireCooldown = w.fireIntervalTicks;
      this.fire(p, (cmd.keys & KEY.AIM) !== 0);
      p.bloom = Math.min(1, p.bloom + w.bloom);
      if (p.ammo[p.weapon] === 0) p.reloadTicks = w.reloadTicks;
    }
  }

  /** Posición de un jugador en el pasado, para la compensación de latencia. */
  private pastPosition(q: Player, ticksAgo: number): PastPos {
    const target = this.tick - ticksAgo;
    for (let i = q.history.length - 1; i >= 0; i--) {
      if (q.history[i].tick <= target) return q.history[i];
    }
    return q.history[0] ?? { tick: this.tick, x: q.move.x, y: q.move.y, z: q.move.z, alive: q.alive, low: !!q.move.slide };
  }

  private fire(p: Player, aiming: boolean) {
    const ox = p.move.x, oy = p.move.y + eyeHeight(p.move), oz = p.move.z;
    if (!this.intermissionUntil) p.shots++;
    const [adx, ady, adz] = aimDirection(p.yaw, p.pitch);
    const w = p.stats[p.weapon];

    // El tirador vio a los demás con retraso (su ping + interpolación), así que
    // comprobamos el impacto contra donde estaban en ese momento, con un límite.
    const rewind = Math.min(
      MAX_REWIND_TICKS,
      Math.round((p.rttMs / 2 + CLIENT_INTERP_MS) / (DT * 1000)),
    );
    const targets = this.intermissionUntil ? [] : [...this.players.values()]
      .filter((q) => q !== p && q.alive && !this.aliados(p, q))
      .map((q) => ({ q, past: this.pastPosition(q, rewind) }))
      .filter((t) => t.past.alive);

    // Daño acumulado por víctima (una escopeta lanza varios perdigones)
    const damageTo = new Map<Player, { damage: number; headshot: boolean; dir: [number, number, number]; at: number }>();
    // Dispersión según el arma y la situación: apuntar la cierra; correr, saltar y las ráfagas la abren
    const spread = effectiveSpread(w, { aiming, bloom: p.bloom, speed: Math.hypot(p.move.vx ?? 0, p.move.vz ?? 0), onGround: p.move.onGround });
    for (let k = 0; k < w.pellets; k++) {
      // Dispersión calculada en el servidor: el cliente no la puede "corregir"
      const yawJ = (Math.random() * 2 - 1) * spread, pitchJ = (Math.random() * 2 - 1) * spread;
      const [dx, dy, dz] = spread > 0 ? aimDirection(p.yaw + yawJ, p.pitch + pitchJ) : [adx, ady, adz];
      let best = rayMap(ox, oy, oz, dx, dy, dz, w.range, this.map.boxes);
      let victim: Player | null = null;
      let victimY = 0;
      let headshot = false;
      for (const { q, past } of targets) {
        const hb = hitboxes(past.x, past.y, past.z, past.low);
        const tHead = rayBox(ox, oy, oz, dx, dy, dz, hb.head.min, hb.head.max);
        const tBody = rayBox(ox, oy, oz, dx, dy, dz, hb.body.min, hb.body.max);
        const t = Math.min(tHead, tBody);
        if (t < best) { best = t; victim = q; victimY = past.y; headshot = tHead <= tBody; }
      }
      const from: [number, number, number] = [ox, oy - 0.15, oz];
      const to: [number, number, number] = [ox + dx * best, oy + dy * best, oz + dz * best];
      const shot: ShotMsg = { id: p.id, from, to, slot: p.weapon };
      for (const r of this.players.values()) {
        if (r === p) continue; // el tirador dibuja su propia trazadora al instante
        const canSee = (r.lastSeen.get(p.id) ?? 0) > Date.now() - VISIBILITY_GRACE_MS;
        if (canSee || r === victim) r.client.send("shot", shot);
      }
      if (victim) {
        const prev = damageTo.get(victim) ?? { damage: 0, headshot: false, dir: [0, 0, 0], at: oy + dy * best - victimY };
        prev.dir[0] += dx; prev.dir[1] += dy; prev.dir[2] += dz;
        // El daño baja con la distancia según el tipo de arma
        prev.damage += (headshot ? w.headshotDamage : w.damage) * damageFalloff(w, best);
        prev.headshot ||= headshot;
        damageTo.set(victim, prev);
      }
    }

    if (damageTo.size) p.hits++;
    for (const [victim, { damage, headshot, dir, at }] of damageTo) {
      // cuanto más daño, más fuerte el empujón (escopeta y francotirador tiran el cuerpo hacia atrás)
      const force = Math.min(8, 1.6 + damage * 0.045);
      this.applyDamage(p, victim, damage, headshot, { v: scaled(dir, force), at });
    }
  }

  /** Aplica daño de `p` a `victim` (él mismo si se ahoga): avisa a ambos y, si muere, cuenta la baja; ahogarse solo cuenta como muerte. */
  private applyDamage(p: Player, victim: Player, rawDamage: number, headshot: boolean, push?: Push) {
    if (!victim.alive || this.intermissionUntil) return;
    const damage = Math.max(1, Math.round(rawDamage));
    if (victim !== p) p.damageDealt += Math.min(victim.hp, damage);
    victim.hp = Math.max(0, victim.hp - damage);
    const killed = victim.hp === 0;
    if (victim !== p) {
      p.client.send("hit", { victim: victim.id, damage, headshot, kill: killed } satisfies HitMsg);
      victim.client.send("damaged", {
        fromAngle: Math.atan2(p.move.x - victim.move.x, p.move.z - victim.move.z),
        by: p.id,
        from: [round1(p.move.x), round1(p.move.y), round1(p.move.z)],
      } satisfies DamagedMsg);
    } else {
      victim.client.send("damaged", { fromAngle: victim.yaw + Math.PI } satisfies DamagedMsg);
    }
    if (killed) {
      victim.alive = false;
      victim.deaths++;
      victim.respawnAt = Date.now() + RESPAWN_MS;
      victim.streak = 0;
      if (victim !== p) {
        p.kills++;
        this.anota(p, 1);
        p.streak++;
        p.bestStreak = Math.max(p.bestStreak, p.streak);
        if (headshot) p.headshots++;
        if (victim.bot) p.botKills++;
        if (!p.bot) victim.humanDeaths++;
        const w = p.loadout[p.weapon] ?? HOJA_ID;
        p.weaponKills[w] = (p.weaponKills[w] ?? 0) + 1;
      }
      const pu = push ?? { v: scaled([victim.move.x - p.move.x, 0, victim.move.z - p.move.z], 2.5), at: 1.1 };
      this.broadcast("kill", {
        killer: p.id, victim: victim.id, headshot,
        push: [round2(pu.v[0]), round2(pu.v[1]), round2(pu.v[2])], at: round2(pu.at),
      } satisfies KillMsg);
      if (this.modo.id === "junto") {
        const e = p.bot ? "bots" : "personas";
        if (this.equipos[e] >= this.modo.limite) this.endRound(null, e);
      } else if (!this.dominio && this.modo.limite && p.kills >= this.modo.limite) this.endRound(p);
      this.sendRoster();
    }
  }

  /** Empieza un ataque con la hoja: quienes lo ven lo saben ya, y el corte llega unos ticks después. */
  private swing(p: Player, n: number) {
    for (const r of this.players.values()) {
      if (r !== p && (r.lastSeen.get(p.id) ?? 0) > Date.now() - VISIBILITY_GRACE_MS) r.client.send("swing", { id: p.id, n } satisfies SwingMsg);
    }
  }

  /** Corte de la hoja: acierta al rival más cercano dentro del alcance y delante del jugador. */
  private slash(p: Player, { range, damage }: Golpe, cone: number) {
    const ox = p.move.x, oy = p.move.y + eyeHeight(p.move), oz = p.move.z;
    const [dx, dy, dz] = aimDirection(p.yaw, p.pitch);
    const rewind = Math.min(MAX_REWIND_TICKS, Math.round((p.rttMs / 2 + CLIENT_INTERP_MS) / (DT * 1000)));
    let best: Player | null = null, bestD = Infinity;
    for (const q of this.players.values()) {
      if (q === p || !q.alive || this.intermissionUntil || this.aliados(p, q)) continue;
      const past = this.pastPosition(q, rewind);
      if (!past.alive) continue;
      // punto del cuerpo del rival más cercano a la altura de los ojos del atacante
      const ty = Math.min(past.y + PLAYER_HEIGHT - 0.1, Math.max(past.y + 0.3, oy));
      const vx = past.x - ox, vy = ty - oy, vz = past.z - oz;
      const d = Math.hypot(vx, vy, vz);
      if (d > range + 0.45 || d >= bestD) continue;
      // dentro del ancho del golpe (más abierto si está pegado)
      const cos = d > 0.01 ? (vx * dx + vy * dy + vz * dz) / d : 1;
      if (cos < (d < 1.2 ? 0.3 : cone)) continue;
      if (!lineOfSight(ox, oy, oz, past.x, ty, past.z, this.map.boxes)) continue;
      best = q; bestD = d;
    }
    if (best) this.applyDamage(p, best, damage, false, { v: scaled([dx, Math.max(dy, 0) + 0.15, dz], 3.5), at: Math.min(1.5, Math.max(0.6, oy - best.move.y)) });
  }

  // ---------- Botiquines ----------

  private pickupsMsg(): PickupsMsg {
    return { active: this.map.pickups.filter((k) => this.pickupRespawn.get(k.id) === 0).map((k) => k.id) };
  }

  /** El servidor decide quién recoge un botiquín: basta con estar encima. */
  private updatePickups(now: number) {
    let changed = false;
    for (const k of this.map.pickups) {
      const at = this.pickupRespawn.get(k.id)!;
      if (at !== 0) {
        if (now >= at) { this.pickupRespawn.set(k.id, 0); changed = true; }
        continue;
      }
      for (const p of this.players.values()) {
        if (!p.alive || p.hp >= p.maxHp) continue;
        const dx = p.move.x - k.x, dz = p.move.z - k.z, dy = p.move.y - k.y;
        if (dx * dx + dz * dz < 1.1 * 1.1 && dy > -0.5 && dy < 1.5) {
          const before = p.hp;
          p.hp = Math.min(p.maxHp, p.hp + k.amount);
          p.client.send("picked", { id: k.id, amount: p.hp - before } satisfies PickedMsg);
          this.pickupRespawn.set(k.id, now + k.respawnMs);
          changed = true;
          break;
        }
      }
    }
    if (changed) this.broadcast("pickups", this.pickupsMsg());
  }

  private respawn(p: Player) {
    const others = [...this.players.values()].filter((q) => q !== p && q.alive && !this.aliados(p, q));
    // Elegimos el punto de aparición más lejano a los rivales vivos.
    let bestSpawn = this.map.spawns[0];
    let bestScore = -Infinity;
    for (const s of this.map.spawns) {
      if (p.equipo !== null && s.equipo !== undefined) {
        // por equipos: en el cuartel propio, donde no haya otro compañero
        if (s.equipo !== p.equipo) continue;
        const libre = Math.min(6, ...[...this.players.values()].filter((q) => q !== p && q.alive).map((q) => Math.hypot(q.move.x - s.x, q.move.z - s.z)));
        const score = libre + Math.random() * 2;
        if (score > bestScore) { bestScore = score; bestSpawn = s; }
        continue;
      }
      const minDist = others.length
        ? Math.min(...others.map((q) => Math.hypot(q.move.x - s.x, q.move.z - s.z)))
        : 1000;
      const score = minDist + Math.random() * 3;
      if (score > bestScore) {
        bestScore = score;
        bestSpawn = s;
      }
    }
    Object.assign(p.move, { x: bestSpawn.x, y: bestSpawn.y ?? 0, z: bestSpawn.z, vy: 0, onGround: true, stamina: STAMINA_MAX, staminaCd: 0, sprinting: false, sprintLock: false, slide: 0, pad: 0, air: AIR_MAX, swim: false, climb: 0 });
    p.drownTicks = 0;
    p.yaw = bestSpawn.yaw;
    p.pitch = 0;
    p.hp = p.maxHp;
    p.alive = true;
    p.ammo = p.stats.map((x) => x.magazine);
    p.weapon = 0;
    p.switchTicks = 0;
    p.reloadTicks = 0;
    p.fireCooldown = 0;
    p.combo.corta();
    p.bloom = 0;
    p.move.vx = 0;
    p.move.vz = 0;
    p.history = [];
  }

  /** Jugadores en orden de la tabla: más bajas, menos muertes, más daño. */
  private ranked(): Player[] {
    if (this.dominio) return [...this.players.values()].sort((a, b) => b.kills + b.capturas * 2 - a.kills - a.capturas * 2 || a.deaths - b.deaths || b.damageDealt - a.damageDealt);
    return [...this.players.values()].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || b.damageDealt - a.damageDealt);
  }

  /** Termina la partida: gana un jugador o, en Colaborativo, un equipo. */
  private endRound(winner: Player | null, equipo: "personas" | "bots" | null = null) {
    this.gana = equipo;
    this.winner = winner ? winner.name
      : this.dominio ? (this.ganaEquipo === 0 || this.ganaEquipo === 1 ? `Equipo ${EQUIPOS[this.ganaEquipo]}` : "Empate")
      : equipo === "bots" ? "Los bots" : "Tu equipo";
    this.winnerId = winner?.id ?? null;
    this.intermissionUntil = Date.now() + INTERMISSION_MS;
    for (const p of this.players.values()) p.rematch = false;
    for (const p of this.players.values()) this.record(p, winner, false);
    this.updateMetadata();
  }

  /**
   * Suma la partida a la cuenta del jugador (si tiene sesión iniciada). `left`: se fue a mitad de partida
   * (solo cuenta si jugó un poco). La victoria solo suma al ranking si había al menos otra persona.
   */
  private record(p: Player, winner: Player | null, left: boolean) {
    if (!p.uid || p.recorded || this.solo) return; // los entrenamientos no cuentan
    const now = Date.now();
    const timeMs = now - Math.max(this.roundStartedAt, p.joinedAt);
    if (left && timeMs < 20_000 && p.kills === 0 && p.deaths === 0) return;
    p.recorded = true;
    const order = this.ranked();
    const humans = order.filter((q) => !q.bot).length;
    // en Colaborativo se gana o se pierde en equipo y contra bots: no suma puntos de ranking
    const zonas = !!this.dominio, equipo = this.modo.id === "junto" || zonas;
    const won = zonas ? this.ganaEquipo === p.equipo && !left : equipo ? this.gana === "personas" && !left : winner === p;
    // en Dominio de Zonas sí suma, si en el otro equipo había al menos una persona
    const rivales = zonas && p.equipo !== null && this.delEquipo(p.equipo === 0 ? 1 : 0, false) > 0;
    const r: MatchResult = {
      map: this.map.id, place: equipo ? (won ? 1 : 2) : order.indexOf(p) + 1, players: equipo ? 2 : order.length,
      kills: p.kills, botKills: Math.min(p.botKills, p.kills), deaths: p.deaths, humanDeaths: p.humanDeaths,
      headshots: p.headshots, bestStreak: p.bestStreak, won, rankedWin: won && (zonas ? rivales : !equipo && humans >= 2),
      timeMs, weapons: { ...p.weaponKills },
    };
    try { cuentas().recordMatch(p.uid, r); } catch (e) { console.error("[cuentas] no se pudo guardar la partida", e); }
  }

  /** Si todas las personas (no los bots) pidieron jugar otra vez, la siguiente partida empieza ya. */
  private checkRematch() {
    const humans = [...this.players.values()].filter((p) => !p.bot);
    if (humans.length && humans.every((p) => p.rematch)) {
      this.intermissionUntil = Math.min(this.intermissionUntil, Date.now() + REMATCH_DELAY_MS);
    }
  }

  private startRound() {
    this.intermissionUntil = 0;
    this.winner = null;
    this.winnerId = null;
    this.gana = null;
    this.ganaEquipo = null;
    this.equipos = { personas: 0, bots: 0 };
    this.roundStartedAt = Date.now();
    if (this.dominio) {
      this.dominio.reinicia();
      // si se fue gente de un equipo, los últimos en llegar del otro lo completan
      for (const e of [0, 1] as Equipo[]) {
        const otro: Equipo = e === 0 ? 1 : 0;
        while (this.delEquipo(e, false) - this.delEquipo(otro, false) > 1) [...this.players.values()].filter((p) => !p.bot && p.equipo === e).pop()!.equipo = otro;
      }
      this.syncBots();
    }
    for (const p of this.players.values()) {
      p.capturas = 0;
      p.recorded = false;
      p.botKills = 0;
      p.humanDeaths = 0;
      p.weaponKills = {};
      p.kills = 0;
      p.deaths = 0;
      p.headshots = 0;
      p.damageDealt = 0;
      p.shots = 0;
      p.hits = 0;
      p.streak = 0;
      p.bestStreak = 0;
      p.rematch = false;
      this.respawn(p);
    }
    this.updateMetadata();
    this.sendRoster();
  }

  // ---------- Envío de estado ----------

  private sendRoster() {
    const msg: RosterMsg = {
      players: [...this.players.values()].map((p) => ({
        id: p.id, name: p.name, kills: p.kills, deaths: p.deaths, alive: p.alive, loadout: p.loadout, look: p.look, maxHp: p.maxHp,
        bot: !!p.bot, headshots: p.headshots, damage: p.damageDealt, shots: p.shots, hits: p.hits, bestStreak: p.bestStreak, rematch: p.rematch,
        ...(p.equipo !== null ? { equipo: p.equipo, capturas: p.capturas } : {}),
      })),
      modo: this.modo.id,
      fragLimit: this.modo.limite,
      ...(this.modo.id === "junto" ? { equipos: { ...this.equipos }, ...(this.gana ? { gana: this.gana } : {}) } : {}),
      ...(this.dominio ? { puntos: this.dominio.enteros, ...(this.ganaEquipo !== null ? { ganaEquipo: this.ganaEquipo } : {}) } : {}),
      intermission: this.intermissionUntil ? Math.max(0, this.intermissionUntil - Date.now()) : 0,
      winner: this.winner,
      winnerId: this.winnerId,
      timeLeft: this.timeLimitMs && !this.intermissionUntil ? Math.max(0, this.timeLimitMs - (Date.now() - this.roundStartedAt)) : 0,
    };
    this.broadcast("roster", msg);
  }

  /**
   * Cada jugador recibe SOLO la posición de los enemigos que puede ver.
   * Así un "wallhack" no tiene nada que mostrar: el dato nunca llega al navegador.
   */
  /**
   * ¿Se ve algo del cuerpo de `q` desde alguno de los ojos? Cabeza, pecho, pies y los dos hombros
   * (lo que asoma primero por el borde de una cobertura).
   */
  private canSee(eyes: [number, number, number][], q: Player): boolean {
    const boxes = this.map.boxes;
    for (const [ex, ey, ez] of eyes) {
      const dx = q.move.x - ex, dz = q.move.z - ez, d = Math.hypot(dx, dz) || 1;
      const sx = (-dz / d) * 0.38, sz = (dx / d) * 0.38; // hacia los costados, vistos desde el ojo
      const pts: [number, number, number][] = [
        [q.move.x, q.move.y + PLAYER_HEIGHT - 0.1, q.move.z],
        [q.move.x, q.move.y + 0.9, q.move.z],
        [q.move.x + sx, q.move.y + 1.35, q.move.z + sz],
        [q.move.x - sx, q.move.y + 1.35, q.move.z - sz],
        [q.move.x, q.move.y + 0.2, q.move.z],
      ];
      for (const [x, y, z] of pts) if (lineOfSight(ex, ey, ez, x, y, z, boxes)) return true;
    }
    return false;
  }

  private sendSnapshots(now: number) {
    const all = [...this.players.values()];
    for (const r of all) {
      if (r.bot) continue; // los bots no tienen pantalla: no necesitan snapshot
      const ex = r.move.x, ey = r.move.y + eyeHeight(r.move), ez = r.move.z;
      // También desde donde estará en un instante: el cliente se ve un poco adelantado (predicción y ping),
      // así un rival no "aparece de golpe" al asomarse por una esquina.
      const lead = 0.15;
      const eyes: [number, number, number][] = [[ex, ey, ez], [ex + (r.move.vx ?? 0) * lead, ey + Math.max(0, r.move.vy) * lead, ez + (r.move.vz ?? 0) * lead]];
      const others: OtherSnapshot[] = [];
      for (const q of all) {
        if (q === r || !q.alive) continue;
        // a los compañeros de equipo se les ve siempre (también en el radar)
        const close = this.aliados(r, q) || Math.hypot(q.move.x - ex, q.move.z - ez) < 3;
        const visible = close || this.canSee(eyes, q);
        if (visible) r.lastSeen.set(q.id, now);
        if (now - (r.lastSeen.get(q.id) ?? 0) <= VISIBILITY_GRACE_MS) {
          others.push([
            q.id,
            round2(q.move.x), round2(q.move.y), round2(q.move.z),
            round3(q.yaw), round3(q.pitch), q.hp, q.weapon, q.move.onGround ? 1 : 0, q.move.slide ? 1 : q.move.swim ? 2 : 0,
          ]);
        }
      }
      const snap: SnapshotMsg = {
        tick: this.tick,
        you: {
          x: r.move.x, y: r.move.y, z: r.move.z, vy: r.move.vy, g: r.move.onGround,
          vx: r.move.vx ?? 0, vz: r.move.vz ?? 0,
          sl: r.move.slide ?? 0, sc: r.move.slideCd ?? 0, sk: !!r.move.slideKey,
          st: r.move.stamina ?? STAMINA_MAX, stc: r.move.staminaCd ?? 0, sp: !!r.move.sprinting, spl: !!r.move.sprintLock, pd: r.move.pad ?? 0,
          ai: r.move.air ?? AIR_MAX, cl: r.move.climb ?? 0,
          yaw: r.yaw,
          seq: r.lastSeq,
          hp: r.hp,
          maxHp: r.maxHp,
          alive: r.alive,
          ammo: r.stats[r.weapon].melee ? -1 : r.ammo[r.weapon],
          weapon: r.weapon,
          switching: r.switchTicks > 0,
          reloading: r.reloadTicks > 0,
          respawnIn: r.alive ? 0 : Math.max(0, r.respawnAt - now),
          ping: Math.round(r.rttMs),
        },
        others,
      };
      r.client.send("snap", snap);
    }
  }
}

const round1 = (v: number) => Math.round(v * 10) / 10;
const round2 = (v: number) => Math.round(v * 100) / 100;
const round3 = (v: number) => Math.round(v * 1000) / 1000;
