// Mensajes entre cliente y servidor.
import type { Look } from "./gear";
import type { Equipo } from "./map";
import type { ModoId } from "./modos";

/** Cliente -> servidor, ~30 por segundo. */
export interface InputMsg {
  seq: number;
  keys: number;
  yaw: number;
  pitch: number;
}

/** Estado propio que el servidor manda a cada jugador. */
export interface SelfSnapshot {
  x: number; y: number; z: number; vy: number; g: boolean;
  vx: number; vz: number; // velocidad horizontal (para repetir la predicción)
  sl: number; sc: number; sk: boolean; // deslizamiento: tiempo que queda, espera y tecla pulsada (para repetir la predicción)
  st: number; stc: number; sp: boolean; spl: boolean; // energía para correr, espera antes de recargarse y si estaba corriendo
  pd?: number; // vuela lanzado por un trampolín (número + 1; 0: no)
  ai?: number; // segundos de aire bajo el agua (Tres Islas)
  cl?: number; // trepando del agua a un borde a esta altura (0: no)
  yaw: number; // solo lo usa el cliente al reaparecer
  seq: number; // último input procesado
  hp: number;
  maxHp: number; // 100 + lo que suma el equipo
  alive: boolean;
  ammo: number; // del arma en mano (-1 con la hoja: no gasta munición)
  weapon: number; // ranura en mano: 0 y 1, las armas; 2, la hoja
  switching: boolean;
  reloading: boolean;
  respawnIn: number; // ms, 0 si está vivo
  ping: number; // ms, medido por el servidor
}

/** Otro jugador: [id, x, y, z, yaw, pitch, hp, arma en mano (0-3), pisa suelo (1/0), se desliza (1) o nada (2) (0: ninguna)]. Solo se envían los que puedes ver. */
export type OtherSnapshot = [number, number, number, number, number, number, number, number, number, number];

export interface SnapshotMsg {
  tick: number;
  you: SelfSnapshot;
  others: OtherSnapshot[];
}

export interface RosterEntry {
  id: number;
  name: string;
  kills: number;
  deaths: number;
  alive: boolean;
  loadout: [string, string]; // ids de las dos armas
  look: Look; // qué dios es
  maxHp: number;
  /** Jugador controlado por el servidor (no cuenta para «Jugar otra vez»). */
  bot: boolean;
  // Estadísticas de la partida en curso (o de la que acaba de terminar, durante la pantalla final)
  /** Bajas con disparo a la cabeza. */
  headshots: number;
  /** Daño causado a otros jugadores. */
  damage: number;
  /** Disparos y cuántos alcanzaron a alguien. */
  shots: number;
  hits: number;
  /** Mayor número de bajas seguidas sin morir. */
  bestStreak: number;
  /** Pidió «Jugar otra vez» en la pantalla final. */
  rematch: boolean;
  /** Dominio de Zonas: equipo (0 rojo, 1 azul) y zonas que ayudó a tomar. */
  equipo?: Equipo;
  capturas?: number;
}

export interface RosterMsg {
  players: RosterEntry[];
  modo: ModoId;
  /** Bajas para ganar (0: la partida no termina). */
  fragLimit: number;
  /** Colaborativo: bajas del equipo de personas y de los bots. */
  equipos?: { personas: number; bots: number };
  /** Colaborativo, en la pantalla final: qué equipo ganó. */
  gana?: "personas" | "bots";
  /** Dominio de Zonas: puntos del equipo rojo y del azul. */
  puntos?: [number, number];
  /** Dominio de Zonas, en la pantalla final: equipo que ganó, o -1 si empataron. */
  ganaEquipo?: Equipo | -1;
  /** ms restantes de la pantalla de fin de ronda, 0 si se está jugando */
  intermission: number;
  winner: string | null;
  winnerId: number | null;
  /** ms que quedan de partida si la sala tiene duración (partidas privadas); 0 = sin límite */
  timeLeft?: number;
}

export interface WelcomeMsg {
  id: number;
  tickRate: number;
  map: string; // id del mapa de esta sala
  modo: ModoId;
  /** código de la sala privada (solo en partidas privadas) */
  code?: string;
}

/** Trazadora de un disparo (solo si ves al tirador o eres la víctima). */
export interface ShotMsg {
  id: number;
  from: [number, number, number];
  to: [number, number, number];
  /** Ranura con la que disparó: define el efecto visual. */
  slot: number;
}

export interface KillMsg {
  killer: number;
  victim: number;
  headshot: boolean;
  /** Empujón del golpe que lo mató (m/s, dirección y fuerza): hacia dónde cae el cuerpo. */
  push: [number, number, number];
  /** Altura del impacto sobre los pies (m). */
  at: number;
}

export interface HitMsg {
  /** A quién le diste (para mostrar el número de daño sobre él). */
  victim: number;
  damage: number;
  headshot: boolean;
  kill: boolean;
}

export interface DamagedMsg {
  /** dirección horizontal desde la que vino el disparo (radianes) */
  fromAngle: number;
  /** Quién te dio (falta si fue daño propio). Solo lo recibe quien recibe el daño: el radar lo marca 3 s. */
  by?: number;
  /** Dónde estaba (pies) al disparar: [x, y, z]. */
  from?: [number, number, number];
}

/** Otro jugador empieza un ataque con la hoja (para la animación y el sonido). `n`: cuál, de `GOLPES`. */
export interface SwingMsg {
  id: number;
  n: number;
}

/** Estado de los botiquines: ids de los que están disponibles ahora. */
export interface PickupsMsg {
  active: number[];
}

/** Al jugador que recoge un objeto. */
export interface PickedMsg {
  id: number;
  amount: number;
}

/** Dominio de Zonas, unas cinco veces por segundo mientras algo cambie. */
export interface ZonasMsg {
  /** Cada zona, en el orden del mapa: [dueño (0 rojo, 1 azul, -1 nadie), avance (−1 rojo … +1 azul), rojos dentro, azules dentro]. */
  z: [number, number, number, number][];
  /** Puntos del equipo rojo y del azul. */
  p: [number, number];
}

/** Una zona cambió de manos. */
export interface ZonaMsg {
  /** Posición de la zona en el mapa. */
  zona: number;
  /** Nuevo dueño (-1: acaba de quedarse sin dueño). */
  dueno: Equipo | -1;
  antes: Equipo | -1;
  /** Jugadores que la tomaron. */
  quien: number[];
}
