// Modos de juego. Los conocen igual el servidor (reglas) y el cliente (menú y marcador).
import { MAX_PLAYERS } from "./constants";
import type { MapDef } from "./maps";

export type ModoId = "todos" | "junto" | "entrena";

export interface Modo {
  id: ModoId;
  nombre: string;
  /** Una línea para la tarjeta del menú. */
  texto: string;
  /** Bajas que terminan la partida (0: no termina). En Colaborativo cuentan las del equipo entero. */
  limite: number;
  /** Personas que caben, o 0 si son las que admita el mapa. */
  personas: number;
  /** Bots que hacen falta como mínimo. */
  minBots: number;
  /** Se puede elegir en el menú. Si no, al pulsarlo sale el aviso «En desarrollo» (el servidor ya sabe jugarlo). */
  listo: boolean;
}

export const MODOS: Modo[] = [
  { id: "todos", nombre: "Todos contra todos", texto: "Cada quien por su cuenta", limite: 20, personas: 0, minBots: 0, listo: true },
  // las personas forman un equipo contra los bots: entre compañeros no se hacen daño
  { id: "junto", nombre: "Colaborativo", texto: "Tu equipo contra los bots", limite: 30, personas: 4, minBots: 1, listo: false },
  // una persona sola, sin límite de bajas ni de tiempo, con bots que se mueven pero no atacan
  { id: "entrena", nombre: "Entrenamiento", texto: "Practica a tu ritmo", limite: 0, personas: 1, minBots: 0, listo: false },
];

/** El modo con ese id (si no existe, el de siempre). */
export function modoDe(id: unknown): Modo {
  return MODOS.find((m) => m.id === id) ?? MODOS[0];
}

/** Cuántas personas caben en una partida de ese modo en ese mapa. */
export function cupo(modo: Modo, map: Pick<MapDef, "maxPlayers"> | undefined): number {
  const n = map?.maxPlayers ?? MAX_PLAYERS;
  return modo.personas ? Math.min(modo.personas, n) : n;
}
