// Reglas y tipos del juego en línea que usan el servidor y el cliente: cuentas, salas privadas,
// estadísticas, ranking y amigos.

import type { ModoId } from "./modos";

/** Usuario: 3 a 16 letras (sin tildes), números o guion bajo. Es también el nombre en las partidas. */
export const USER_RE = /^[A-Za-z0-9_]{3,16}$/;
/** Nombres que parecen de bot («BOT Rayo», «bot_1»): ni cuentas ni invitados pueden usarlos. */
export const BOT_NAME_RE = /^bot(?![a-z])/i;
export const PASS_MIN = 8;
export const PASS_MAX = 128;

/** Códigos de sala: 6 letras y números sin los que se confunden (0/O, 1/I/L). */
export const ROOM_CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const ROOM_CODE_LEN = 6;
export const ROOM_CODE_RE = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/;
/** Duración de las partidas de una sala privada, en minutos (0 = sin límite: gana quien llegue a las bajas). */
export const ROOM_MINUTES = [0, 5, 10, 15, 20];
export const DEFAULT_ROOM_MINUTES = 10;
/** Bots que puede elegir quien crea la sala. */
export const ROOM_BOTS_MAX = 8;

/** Puntos del ranking: solo cuentan bajas a personas y victorias con al menos otra persona en la sala. */
export const POINTS_PER_KILL = 10;
export const POINTS_PER_WIN = 50;
/** Experiencia de cada partida: por jugarla, por baja (también a bots) y por ganar. */
export const XP_PER_GAME = 20;
export const XP_PER_KILL = 10;
export const XP_PER_WIN = 100;

/** Experiencia total para llegar al nivel `n` (el 1 empieza en 0; 2 → 100, 3 → 300, 4 → 600…). */
export function xpForLevel(n: number): number {
  return 50 * (n - 1) * n;
}

export function levelOf(xp: number): number {
  let n = 1;
  while (n < 999 && xp >= xpForLevel(n + 1)) n++;
  return n;
}

export function normCode(raw: unknown): string {
  return typeof raw === "string" ? raw.toUpperCase().replace(/[^A-Z0-9]/g, "") : "";
}

// ---------- Respuestas de la API (/api/...) ----------

/** Adónde lleva un «Unirse»: una partida (por su id) o una sala privada (por su código). */
export type Destino =
  | { tipo: "partida"; roomId: string; map: string; code?: string }
  | { tipo: "sala"; roomId: string; map: string; code: string };

export interface Sesion { token: string; name: string; level: number }
export interface Registro extends Sesion { codigo: string }

export interface Yo {
  name: string; level: number;
  /** Experiencia ganada en este nivel y la que pide el nivel entero. */
  xp?: number; xpMax?: number;
}

export interface Invitacion { id: string; from: string; map: string; code?: string; roomId?: string; at: number }

/** Lo que el cliente consulta cada pocos segundos (también en plena partida). */
export interface Estado {
  online: number;
  me: Yo | null;
  amigos: number;
  solicitudes: number;
  invitaciones: Invitacion[];
}

export interface Partida {
  roomId: string;
  map: string;
  players: number;
  max: number;
  bots: number;
  modo: ModoId;
  /** "juego": en curso; "fin": pantalla de fin de partida */
  state: "juego" | "fin";
  /** segundos desde que empezó la partida en curso */
  elapsed: number;
}

export interface Partidas { rooms: Partida[]; playing: number }

export interface Reciente { map: string; place: number; players: number; kills: number; deaths: number; xp: number; won: boolean; at: number }

export interface Perfil {
  name: string;
  level: number;
  xp: number;
  /** experiencia en la que empieza el nivel actual y la que hace falta para el siguiente */
  xpLevel: number;
  xpNext: number;
  kills: number;
  deaths: number;
  wins: number;
  games: number;
  timeMs: number;
  bestStreak: number;
  favWeapon: string | null;
  recent: Reciente[];
}

export interface FilaRanking { pos: number; name: string; level: number; points: number; wins: number; kills: number; kd: number }
export interface Ranking { rows: FilaRanking[]; me: FilaRanking | null }

export interface Amigo {
  name: string;
  level: number;
  /** "play": en una partida o sala; "on": en el menú; "off": desconectado */
  state: "play" | "on" | "off";
  /** dónde está (si juega): mapa y cómo unirse */
  map?: string;
  sala?: boolean;
  join?: { roomId?: string; code?: string };
  /** última vez que se le vio (ms) */
  seen: number;
}

export interface Amigos { friends: Amigo[]; requests: string[]; sent: string[] }

// ---------- Sala privada (mensajes de la sala de espera) ----------

export interface MiembroSala { sid: string; name: string; level: number | null }

export interface EstadoSala {
  code: string;
  host: string;
  map: string;
  modo: ModoId;
  bots: number;
  minutes: number;
  max: number;
  members: MiembroSala[];
}

/** La sala empezó: cada uno entra a la partida (recargando si su mapa es otro). */
export interface EmpezarSala { roomId: string; map: string; code: string }
